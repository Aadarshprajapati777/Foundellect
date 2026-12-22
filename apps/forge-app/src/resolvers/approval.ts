import api, { route } from "@forge/api";
import {invokeRemote} from "./remote";
import { z } from "zod";
import { commentId, confirmedComment } from "../comment";
import { followUp, issueId, issueKey, matchesReview } from "../domain";
import { canComment, loadIssue } from "./jira";

const receipt = z.object({id:z.uuid(), status:z.string(),comment_id:commentId.nullish(),created_issue:issueKey.nullish()});
const proposal = z.object({
  issue:issueKey, issue_id:z.string().regex(/^\d+$/), updated:z.string().max(64),
  comment:z.literal(followUp)
});

export async function approvalRequest(path: string, body: unknown, requestId: string) {
  const response = await invokeRemote("foundellect", {
    path:`/api/v1/approvals${path}`, method:"POST",
    headers:{"Content-Type":"application/json", "Idempotency-Key":requestId},
    body:JSON.stringify(body)
  });
  if (!response.ok) throw new Error("Approval unavailable");
  return receipt.parse(await response.json());
}

export class StaleReview extends Error {}

export async function approvalHistory(input:unknown) {
  const {id} = z.object({id:issueId}).parse(input);
  const item = await loadIssue(id);
  if (item.id !== id) throw new StaleReview();
  return eventsForVisibleIssue(item);
}

export async function eventsForVisibleIssue({id}:Awaited<ReturnType<typeof loadIssue>>) {
  const res = await invokeRemote("foundellect",{path:"/api/v1/approvals/history?issue_id="+id,method:"GET"});
  if (!res.ok) throw new Error("Approval history unavailable");
  return z.array(z.object({approval_id:z.uuid(), action:z.string(),
    occurred_at:z.iso.datetime({offset:true}),comment_id:commentId.nullable(),
    created_issue:issueKey.nullish(),fact_id:z.uuid().nullish()})).max(30).parse(await res.json());
}

export async function prepare(input: unknown) {
  const review = z.object({key:issueKey,id:issueId,updated:z.string().min(1),requestId:z.uuid()}).parse(input);
  const item = await loadIssue(review.key);
  if (!matchesReview(review,item)) throw new StaleReview();
  await canComment(item.key);
  const data = {issue:item.key, issue_id:item.id, updated:item.fields.updated, comment:followUp};
  const result = await approvalRequest("",data,review.requestId);
  if (result.status !== "pending") throw new Error("Already used");
  return {...data,id:result.id};
}

export async function decide(input: unknown,actor:string) {
  const {id, action, ...data} = proposal.extend({
    id:z.uuid(), action:z.enum(["approve","reject"])
  }).parse(input);
  const change = (action:string, snapshot = data, comment_id?:string) =>
    approvalRequest(`/${id}`,{action,proposal:snapshot,comment_id},id);
  if (action === "reject") return change(action);
  const item = await loadIssue(data.issue);
  await canComment(item.key);
  const current = {...data, issue:item.key, issue_id:item.id, updated:item.fields.updated};
  const claim = await change(action,current);
  if (claim.status !== "executing" || claim.id !== id) return {status:"expired"};

  // Never retry a POST when Jira may already have accepted the comment.
  let status = "uncertain";
  let postedId:string|undefined;
  try {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${item.id}/comment`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({body:{type:"doc",version:1,content:[
        {type:"paragraph",content:[{type:"text",text:current.comment}]}
      ]}})
    });
    if (res.status === 201) {
      postedId = commentId.parse((await res.json()).id);
      const readback = await api.asUser().requestJira(
        route`/rest/api/3/issue/${item.id}/comment/${postedId}`
      );
      if (readback.ok && confirmedComment(await readback.json(),postedId,actor,current.comment)) {
        status = "succeeded";
      }
    } else if ([400,401,403,404,413].includes(res.status)) status = "failed";
  } catch {
    status = "uncertain";
  }
  try {
    const result = await change(status,current,postedId);
    if (result.id !== id || result.status !== status || result.comment_id !== (postedId ?? null)) {
      return {status:"uncertain"};
    }
    return result;
  } catch {
    return {status:"uncertain"};
  }
}
