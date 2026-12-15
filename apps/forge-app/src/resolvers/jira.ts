import api, { route, type APIResponse } from "@forge/api";
import { z } from "zod";
import { assess, issue, issueId, issueKey, projectKey, recommend, type Report } from "../domain";
import { blockers, pullRequests } from "../teamwork-graph/blockers";

const fields = ["summary", "status", "assignee", "priority", "duedate", "updated"];
export class AccessError extends Error {}

async function read(response: APIResponse) {
  if ([401,403,404].includes(response.status)) throw new AccessError();
  if (!response.ok) throw new Error("Jira unavailable");
  return response.json();
}

export async function loadIssue(key: string) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/issue/${z.union([issueKey,issueId]).parse(key)}?fields=${fields.join(",")}`
  );
  return issue.parse(await read(response));
}

export async function canComment(key: string) {
  const response = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?issueKey=${issueKey.parse(key)}&permissions=ADD_COMMENTS`
  );
  if ((await read(response)).permissions?.ADD_COMMENTS?.havePermission !== true) throw new AccessError();
}

export async function inspect(key: string, cloud: string): Promise<Report> {
  const checked = new Date().toISOString();
  const today = checked.slice(0,10);
  if (key.includes("-") || /^\d+$/.test(key)) {
    const item = await loadIssue(key);
    const readGraph = api.asUser().requestTeamworkGraph;
    const [graph, changes] = await Promise.all([
      blockers(readGraph,cloud,item.id), pullRequests(readGraph,cloud,item.id)
    ]);
    const work = assess(item,today);
    return {target:item.key, checked, work:[work], more:false,
      graph, changes, recommendation:recommend(work,graph)};
  }
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({fields, maxResults:50,
      jql:`project = "${projectKey.parse(key)}" AND statusCategory != Done ORDER BY duedate ASC`})
  });
  const result = z.object({issues:z.array(issue), isLast:z.boolean().optional(),
    nextPageToken:z.string().optional()}).parse(await read(response));
  const work = result.issues.map(item => assess(item,today))
    .sort((a,b) => b.signals.length - a.signals.length);
  return {target:key, checked, work, more:Boolean(result.nextPageToken || result.isLast === false)};
}
