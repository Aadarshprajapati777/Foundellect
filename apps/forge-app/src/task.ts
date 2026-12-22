import { createHash } from "node:crypto";
import { z } from "zod";
import { issueId, issueKey, type TaskPreview } from "./domain";

export const draft = z.object({
  issue:issueKey, issue_id:issueId, updated:z.string().min(1).max(64), fact_id:z.uuid(),
  summary:z.string().trim().min(1).max(240).regex(/^[^\r\n]+$/),
  criteria:z.string().trim().min(1).max(1000).regex(/^[^\r\n]+$/)
});
export const preview = draft.extend({id:z.uuid(), type_id:issueId, type_name:z.string().min(1)});
type Plan = Omit<TaskPreview,"id">;

export function taskProposal(plan:Plan) {
  const {issue,issue_id,updated,fact_id,type_id,type_name,summary,criteria} = plan;
  const content_digest = createHash("sha256").update(JSON.stringify([type_name,summary,criteria])).digest("hex");
  return {issue,issue_id,updated,fact_id,type_id,content_digest};
}

export function taskFields(plan:Plan) {
  return {
    project:{key:plan.issue.split("-")[0]}, parent:{id:plan.issue_id},
    issuetype:{id:plan.type_id}, summary:plan.summary,
    description:{type:"doc",version:1,content:[
      {type:"paragraph",content:[{type:"text",text:plan.criteria}]}
    ]}
  };
}

export const created = z.object({id:issueId,key:issueKey});
export function confirmedTask(raw:unknown, expected:z.infer<typeof created>, plan:Plan, actor:string) {
  const result = created.extend({fields:z.object({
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
    fields.issuetype.id===plan.type_id && fields.summary===plan.summary &&
    fields.description.content[0].content[0].text===plan.criteria;
}
