import { createHash } from "node:crypto";
import { z } from "zod";
import { issueId, issueKey, type TaskPreview, type issue } from "./domain";

export const draft = z.object({
  issue:issueKey, issue_id:issueId, updated:z.string().min(1).max(64), fact_id:z.uuid(),
  assignment:z.enum(["default","self","parent"]).default("default"),due:z.iso.date().optional(),
  summary:z.string().trim().min(1).max(240).regex(/^[^\r\n]+$/),
  criteria:z.string().trim().min(1).max(1000).regex(/^[^\r\n]+$/)
});
export const preview = draft.extend({id:z.uuid(), type_id:issueId, type_name:z.string().min(1),
  assignee:z.string().min(1).optional(),ownerLabel:z.string().min(1).optional()});
type Plan = Omit<TaskPreview,"id">;

export function resolveOwner(choice:Plan["assignment"], parent:z.infer<typeof issue>,actor:string) {
  if (choice==="self") return {assignee:actor,ownerLabel:"You"};
  if (choice==="parent") {
    const owner=parent.fields.assignee;
    if (!owner?.accountId) return null;
    return {assignee:owner.accountId,ownerLabel:owner.displayName};
  }
  return {assignee:undefined,ownerLabel:"Jira default"};
}

export function taskProposal(plan:Plan) {
  const {issue,issue_id,updated,fact_id,type_id,type_name,summary,criteria} = plan;
  const content_digest = createHash("sha256").update(JSON.stringify([type_name,summary,criteria,
    plan.assignment,plan.assignee,plan.ownerLabel,plan.due])).digest("hex");
  return {issue,issue_id,updated,fact_id,type_id,content_digest};
}

export function taskFields(plan:Plan) {
  return {
    project:{key:plan.issue.split("-")[0]}, parent:{id:plan.issue_id},
    ...(plan.assignee ? {assignee:{accountId:plan.assignee}} : {}),
    ...(plan.due ? {duedate:plan.due} : {}),
    issuetype:{id:plan.type_id}, summary:plan.summary,
    description:{type:"doc",version:1,content:[
      {type:"paragraph",content:[{type:"text",text:plan.criteria}]}
    ]}
  };
}

export const created = z.object({id:issueId,key:issueKey});
export function confirmedTask(raw:unknown, expected:z.infer<typeof created>, plan:Plan, actor:string) {
  const result = created.extend({fields:z.object({
    assignee:z.object({accountId:z.string().optional()}).nullish(),duedate:z.iso.date().nullish(),
    parent:z.object({id:issueId,key:issueKey}), creator:z.object({accountId:z.string()}),
    issuetype:z.object({id:issueId,subtask:z.literal(true)}), summary:z.string(),
    description:z.object({type:z.literal("doc"),version:z.literal(1),content:z.tuple([
      z.object({type:z.literal("paragraph"),content:z.tuple([z.object({type:z.literal("text"),text:z.string()})])})
    ])})
  })}).safeParse(raw);
  if (!result.success) return false;
  const {fields,key,id} = result.data;
  return id===expected.id && key===expected.key && id!==plan.issue_id &&
    key.split("-")[0]===plan.issue.split("-")[0] && fields.creator.accountId===actor &&
    fields.parent.id===plan.issue_id && fields.parent.key===plan.issue &&
    (!plan.assignee || fields.assignee?.accountId===plan.assignee) &&
    (!plan.due || fields.duedate===plan.due) &&
    fields.issuetype.id===plan.type_id && fields.summary===plan.summary &&
    fields.description.content[0].content[0].text===plan.criteria;
}
