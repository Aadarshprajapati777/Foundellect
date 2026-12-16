import { createInterface } from "node:readline/promises";
import type { Page } from "playwright-core";
import { z } from "zod";

export const site = "https://geekaadarshdev.atlassian.net";
export const launch = "Website launch readiness";
export const blocker = "Payment integration blocker";
const projectName = "Foundellect Integration Tests";
const id = z.string().regex(/^[1-9]\d*$/);
const key = z.string().regex(/^FTEST-[1-9]\d*$/);
export const issue = z.object({
  key, id,
  fields:z.object({summary:z.string(),status:z.object({name:z.string()})})
});
export type Item = z.infer<typeof issue>;

export async function confirm(description:string) {
  if (!process.stdin.isTTY) return false;
  const input = createInterface({input:process.stdin,output:process.stdout});
  try {
    return (await input.question(`${description} Type FTEST to confirm, or Enter to skip: `)).trim()==="FTEST";
  } finally {
    input.close();
  }
}

// This test runs only on the selected Jira origin. Never export the browser login.
async function jira(page:Page,path:string,body?:object) {
  return page.evaluate(async ({site,path,body})=>{
    if (location.origin !== site) throw new Error("Not on the test site");
    const response = await fetch(`/rest/api/3/${path}`,{
      method:body ? "POST" : "GET",redirect:"error",
      headers:body ? {Accept:"application/json","Content-Type":"application/json"} : {Accept:"application/json"},
      body:body ? JSON.stringify(body) : undefined,signal:AbortSignal.timeout(15000)
    });
    return {status:response.status, data:response.ok ? await response.json().catch(()=>null) as unknown : null};
  },{site,path,body});
}

export async function read(page:Page,path:string) {
  return (await jira(page,path)).data;
}

const project = z.object({
  id,key:z.literal("FTEST"),name:z.literal(projectName),projectTypeKey:z.enum(["software","business"])
});
const validation = z.object({
  errors:z.record(z.string(),z.unknown()).refine(errors=>Object.keys(errors).length===0),
  errorMessages:z.array(z.string()).length(0)
});

export function missingItems(items:Item[]) {
  const titles = items.map(i=>i.fields.summary);
  if (titles.some(t=>t!==launch && t!==blocker) || new Set(titles).size!==titles.length) {
    throw new Error("Unexpected or duplicate FTEST work");
  }
  return [launch,blocker].filter(t=>!titles.includes(t));
}

export async function prepareTests(page:Page) {
  const found = await jira(page,"project/FTEST");
  if (found.status===404) {
    // Jira can also return 404 for a hidden project. Check key availability separately.
    validation.parse(await read(page,"projectvalidate/key?key=FTEST"));
    const me=z.object({accountId:z.string().min(1)}).parse(await read(page,"myself"));
    if (!await confirm(`Create "${projectName}" (FTEST), software Kanban, on ${site}?`)) return;
    const created=await jira(page,"project",{
      key:"FTEST",name:projectName,projectTypeKey:"software",leadAccountId:me.accountId,
      projectTemplateKey:"com.pyxis.greenhopper.jira:gh-simplified-kanban-classic"
    });
    if (created.status!==201) throw new Error("Project creation not confirmed");
  } else if (found.status!==200) throw new Error("Cannot check FTEST");

  const target=project.parse(await read(page,"project/FTEST"));
  const query=new URLSearchParams({jql:"project = FTEST ORDER BY key",fields:"summary,status",maxResults:"10"});
  const pageData=z.object({issues:z.array(issue),isLast:z.literal(true)}).parse(await read(page,`search/jql?${query}`));
  const items=pageData.issues;
  const missing=missingItems(items);
  if (missing.length) {
    const types=z.object({issueTypes:z.array(z.object({id,name:z.string(),subtask:z.boolean()}))})
      .parse(await read(page,"issue/createmeta/FTEST/issuetypes"));
    const task=types.issueTypes.find(t=>!t.subtask && t.name==="Task");
    if (!task) throw new Error("Task type unavailable");
    if (!await confirm(`Create only these missing FTEST tasks: ${missing.join("; ")}?`)) return;
    for (const summary of missing) {
      const created=await jira(page,"issue",{fields:{project:{id:target.id},issuetype:{id:task.id},summary}});
      if (created.status!==201) throw new Error("Task creation not confirmed");
      const createdKey=z.object({key}).parse(created.data).key;
      const current=issue.parse(await read(page,`issue/${createdKey}?fields=summary,status`));
      if (current.fields.summary!==summary) throw new Error("Unexpected created task");
      items.push(current);
    }
  }
  const release=items.find(i=>i.fields.summary===launch)!;
  const prerequisite=items.find(i=>i.fields.summary===blocker)!;
  const links=z.object({fields:z.object({issuelinks:z.array(z.object({
    type:z.object({name:z.string()}),inwardIssue:z.object({key:z.string()}).optional(),
    outwardIssue:z.object({key:z.string()}).optional()
  }))})});
  const getLinks=async()=>links.parse(await read(page,`issue/${release.key}?fields=issuelinks`)).fields.issuelinks;
  const connected=await getLinks();
  const correct=(link:typeof connected[number])=>link.type.name==="Blocks" && link.inwardIssue?.key===prerequisite.key;
  if (connected.some(correct)) return;
  if (connected.some(l=>l.outwardIssue?.key===prerequisite.key || l.inwardIssue?.key===prerequisite.key)) {
    throw new Error("Review existing issue relationship");
  }
  if (!await confirm(`Link ${prerequisite.key} blocks ${release.key}?`)) return;
  const response=await jira(page,"issueLink",{
    type:{name:"Blocks"},inwardIssue:{key:prerequisite.key},outwardIssue:{key:release.key}
  });
  if (response.status!==201 || !(await getLinks()).some(correct)) throw new Error("Check relationship in Jira");
  console.log("PASS: Jira readback confirms the FTEST blocking relationship.");
}
