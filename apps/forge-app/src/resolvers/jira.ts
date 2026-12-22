import api, { route, type APIResponse } from "@forge/api";
import { z } from "zod";
import { assess, buildFounderReport, childWork, deliveryBrief, issue, issueId, issueKey, projectKey, recommend, type FounderReport, type Report } from "../domain";
import { blockers, pullRequests } from "../teamwork-graph/blockers";
import { issueBlockers, withDependencies } from "../teamwork-graph/links";
import { projectPage, summarize } from "../overview";
import { execution, reference, type Reference } from "../execution";
import { githubEvidence } from "./github";

const fields = ["summary", "status", "assignee", "priority", "duedate", "updated", "issuetype"];
export class AccessError extends Error {}

async function read(response: APIResponse) {
  if ([401,403,404].includes(response.status)) throw new AccessError();
  if (!response.ok) throw new Error("Jira unavailable");
  return response.json();
}

async function readIssue(key: string, includeLinks: boolean) {
  const requested = includeLinks ? [...fields,"issuelinks","subtasks"] : fields;
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${z.union([issueKey,issueId]).parse(key)}?fields=${requested.join(",")}`
  );
  const raw = await read(response);
  return {item:issue.parse(raw), links:raw.fields.issuelinks,
    children:z.array(childWork).safeParse(raw.fields.subtasks).data};
}

export async function loadIssue(key: string) {
  return (await readIssue(key,false)).item;
}

export async function canComment(key: string) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?issueKey=${issueKey.parse(key)}&permissions=ADD_COMMENTS`
  );
  if ((await read(response)).permissions?.ADD_COMMENTS?.havePermission !== true) throw new AccessError();
}

async function serviceRequests(key:string) {
  try {
    const response=await api.asUser().requestJira(route`/rest/api/3/search/jql`,{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({fields:["project","status"],maxResults:50,
        jql:`issue in linkedIssues("${issueKey.parse(key)}") ORDER BY updated DESC`})
    });
    const result=z.object({issues:z.array(z.object({key:issueKey,fields:z.object({
      project:z.object({projectTypeKey:z.string()}),status:z.object({name:z.string()})
    })})),isLast:z.boolean().optional(),nextPageToken:z.string().optional()}).parse(await read(response));
    return {items:result.issues.filter(row=>row.fields.project.projectTypeKey==="service_desk")
      .map(row=>({key:row.key,status:row.fields.status.name})),
      warning:result.nextPageToken || result.isLast===false ? "Checked the first 50 linked issues." : undefined};
  } catch {
    return {items:[],warning:"Linked service issues could not be checked."};
  }
}

async function confluenceMeta(ref:Reference) {
  const id = ref.url.match(/\/pages\/(\d+)/)?.[1] ?? ref.url.match(/pageId=(\d+)/)?.[1];
  if (!id) return;
  try {
    const response = await api.asUser().requestConfluence(route`/wiki/rest/api/content/${id}`);
    if (!response.ok) return;
    const page = z.object({title:z.string(),status:z.string()}).parse(await response.json());
    return {title:page.title,status:page.status};
  } catch { return; }
}

async function references(id:string) {
  try {
    const response=await api.asUser().requestJira(route`/rest/api/3/issue/${id}/remotelink`);
    const rows=z.array(z.unknown()).parse(await read(response));
    const links=new Map<string,Reference>();
    for (const row of rows) {
      const parsed=z.object({object:z.object({url:z.string()})}).safeParse(row);
      const ref=parsed.success && reference(parsed.data.object.url);
      if (ref) links.set(ref.url,ref);
    }
    const items=[...links.values()].slice(0,15);
    await Promise.all(items.map(async ref=>{
      if (ref.kind==="Confluence") Object.assign(ref,await confluenceMeta(ref));
    }));
    return {items,warning:links.size>15 ? "Showing the first 15 references." : undefined};
  } catch {
    return {items:[],warning:"Jira remote links unavailable."};
  }
}

export async function inspect(key: string, cloud: string, context: {invocationId?:string; operation?:string} = {}): Promise<Report> {
  const checked = new Date().toISOString();
  const today = checked.slice(0,10);
  if (key.includes("-") || /^\d+$/.test(key)) {
    const {item,links,children} = await readIssue(key,true);
    const readGraph = (query:string, variables?:{id:string;after?:string|null}) =>
      api.asUser().requestTeamworkGraph(query, variables);
    const graphContext = {invocationId: context.invocationId, operation: context.operation, target: item.key};
    const [graph, changes, linksOut, requests, development] = await Promise.all([
      issueBlockers(item.id, links, () => blockers(readGraph, cloud, item.id, graphContext)),
      pullRequests(readGraph, cloud, item.id, graphContext),
      references(item.id),
      Array.isArray(links) && links.length===0 ? {items:[]} : serviceRequests(item.key),
      githubEvidence(item.key)
    ]);
    console.info(JSON.stringify({source:"teamwork-graph",query:"issueBlockers",target:item.key,
      evidence:graph.source ?? "Teamwork Graph",resultCount:graph.items.length,warning:Boolean(graph.warning)}));
    const work = withDependencies(assess(item,today),links);
    return {target:item.key, checked, work:[work], more:false,
      graph, changes, children, requests,references:linksOut,development,
      execution:execution(work,graph,changes,checked,development),
      recommendation:recommend(work,graph)};
  }
  const open = await openWork([key],today);
  return {target:key,checked,...open,brief:deliveryBrief(open.work,open.more)};
}

async function openWork(keys:string[],today:string) {
  const projects = keys.map(key=>`"${projectKey.parse(key)}"`).join(",");
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({fields:[...fields,"issuelinks"], maxResults:50,
      jql:`project IN (${projects}) AND statusCategory != Done ORDER BY duedate ASC, key ASC`})
  });
  const result = z.object({issues:z.array(issue), isLast:z.boolean().optional(),
    nextPageToken:z.string().optional()}).parse(await read(response));
  const work = result.issues.map(item => withDependencies(assess(item,today),item.fields.issuelinks))
    .sort((a,b) => b.signals.length - a.signals.length);
  return {work, more:Boolean(result.nextPageToken || result.isLast === false)};
}

export async function overview(input:unknown) {
  const {startAt} = z.object({startAt:z.number().int().min(0).max(100000)}).parse(input);
  const response = await api.asUser().requestJira(
    route`/rest/api/3/project/search?startAt=${startAt}&maxResults=10&orderBy=name`
  );
  const page = projectPage.parse(await read(response));
  if (!page.values.length) return summarize(page,null);
  const work = await openWork(page.values.map(p=>p.key),new Date().toISOString().slice(0,10))
    .catch(()=>null);
  return summarize(page,work);
}

export async function founderReport(input:unknown): Promise<FounderReport> {
  const {project, window} = z.object({
    project: projectKey,
    window: z.enum(["daily","weekly"]).default("weekly")
  }).parse(input);
  const checked = new Date().toISOString();
  const today = checked.slice(0,10);
  const days = window === "daily" ? "1d" : "7d";
  const [open, done] = await Promise.all([
    openWork([project], today),
    doneWork(project, days, today)
  ]);
  return buildFounderReport(project, window, open.work, done.work, open.more || done.more, checked);
}

async function doneWork(project:string, days:string, today:string) {
  const key = projectKey.parse(project);
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({fields, maxResults:25,
      jql:`project = "${key}" AND statusCategory = Done AND statusCategoryChangedDate >= -${days} ORDER BY statusCategoryChangedDate DESC`})
  });
  const result = z.object({issues:z.array(issue), isLast:z.boolean().optional(),
    nextPageToken:z.string().optional()}).parse(await read(response));
  return {work: result.issues.map(item => assess(item,today)), more:Boolean(result.nextPageToken || result.isLast === false)};
}
