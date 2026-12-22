import api, { route } from "@forge/api";
import { z } from "zod";
import { issueId } from "../domain";
import { confirmedTask, created, draft, preview, resolveOwner, taskFields, taskProposal } from "../task";
import { approvalRequest, StaleReview } from "./approval";
import { AccessError, loadIssue } from "./jira";
import { invokeRemote } from "./remote";

export class TaskError extends Error {}

export async function draftTask(input:unknown) {
  const {issue,issue_id,updated,fact_id,consent} = draft.omit({summary:true,criteria:true})
    .extend({consent:z.literal(true)}).parse(input);
  const parent = await loadIssue(issue);
  if (parent.id!==issue_id || parent.key!==issue || parent.fields.updated!==updated) throw new StaleReview();
  const response = await invokeRemote("foundellect",{
    path:"/api/v1/memory/task-draft",method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({issue,issue_id,fact_id,consent})
  });
  if (!response.ok) throw new TaskError("Refresh the issue and check workspace access.");
  return draft.pick({summary:true,criteria:true}).parse(await response.json());
}

async function checkParent(plan:z.infer<typeof draft>,actor:string) {
  const item = await loadIssue(plan.issue);
  if (item.id!==plan.issue_id || item.key!==plan.issue || item.fields.updated!==plan.updated)
    throw new StaleReview();
  const project = item.key.split("-")[0];
  if (item.fields.issuetype?.subtask) throw new TaskError("Choose a parent issue. Jira cannot nest another subtask here.");
  const owner=resolveOwner(plan.assignment,item,actor);
  if (!owner) throw new TaskError("The parent has no visible assignee. Choose yourself or the Jira default.");
  const required=["CREATE_ISSUES"];
  if (owner.assignee) required.push("ASSIGN_ISSUES");
  if (plan.due) required.push("SCHEDULE_ISSUES");
  const permissions = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectKey=${project}&permissions=${required.join(",")}`);
  if (!permissions.ok) throw new AccessError();
  const grants=(await permissions.json()).permissions;
  const missing=required.find(key=>grants?.[key]?.havePermission!==true);
  if (missing) throw new TaskError(`Jira permission required: ${missing.replaceAll("_"," ").toLowerCase()}.`);
  const meta = await api.asUser().requestJira(
    route`/rest/api/3/issue/createmeta/${project}/issuetypes?maxResults=100`);
  if (!meta.ok) throw new AccessError();
  const body = await meta.json();
  const types = z.array(z.object({id:issueId,name:z.string(),subtask:z.boolean()}))
    .parse(body.issueTypes ?? body.values);
  const type = types.find(t=>t.subtask);
  if (!type) throw new TaskError("No subtask type is available in this project.");
  return {type_id:type.id,type_name:type.name,...owner};
}

export async function prepareTask(input:unknown,_cloud:string,actor:string) {
  const {requestId,...data} = draft.extend({requestId:z.uuid()}).parse(input);
  const plan = {...data,...await checkParent(data,actor)};
  const result = await approvalRequest("",taskProposal(plan),requestId);
  if (result.status!=="pending") throw new StaleReview();
  return {...plan,id:result.id};
}

export async function decideTask(input:unknown,actor:string) {
  const {action,...plan} = preview.extend({action:z.enum(["approve","reject"])}).parse(input);
  const change = (action:string,created_issue?:string) => approvalRequest(`/${plan.id}`,
    {action,proposal:taskProposal(plan),created_issue},plan.id);
  if (action==="reject") return change(action);
  const type = await checkParent(plan,actor);
  if (type.type_id!==plan.type_id || type.type_name!==plan.type_name ||
    type.assignee!==plan.assignee || type.ownerLabel!==plan.ownerLabel) throw new StaleReview();
  const claim = await change(action);
  if (claim.id!==plan.id || claim.status!=="executing") return {status:"expired"};
  let status = "uncertain";
  let key:string|undefined;
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/issue`,{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({fields:taskFields(plan)})
    });
    if (response.status===201) {
      const child = created.parse(await response.json());
      key = child.key;
      const check = await api.asUser().requestJira(
        route`/rest/api/3/issue/${child.id}?fields=summary,description,issuetype,parent,creator,assignee,duedate`);
      if (check.ok && confirmedTask(await check.json(),child,plan,actor)) status="succeeded";
    } else if ([400,401,403,404,413,422].includes(response.status)) status="failed";
  } catch {
    status="uncertain";
  }
  try {
    const result = await change(status,key);
    if (result.id===plan.id && result.status===status && result.created_issue===(key ?? null)) return result;
  } catch {
    // Never repeat a Jira write when recording its receipt fails.
  }
  return {status:"uncertain"};
}
