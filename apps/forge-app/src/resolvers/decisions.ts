import { invokeRemote } from "@forge/api";
import { z } from "zod";
import { issueId, issueKey, matchesReview } from "../domain";
import { StaleReview } from "./approval";
import { AccessError, loadIssue } from "./jira";

const path = "/api/v1/memory/decisions";
const content = z.object({
  statement:z.string().trim().min(1).max(500),
  rationale:z.string().trim().min(1).max(2000),
  supersedes:z.uuid().nullable()
});
const version = content.extend({
  id:z.uuid(), issue_id:issueId, issue_key:issueKey,
  source_updated:z.iso.datetime({offset:true}), recorded_at:z.iso.datetime({offset:true})
});
export type DecisionVersion = z.infer<typeof version>;
export class Conflict extends Error {}

export async function decisionHistory(input:unknown) {
  const {id,offset} = z.object({id:issueId,offset:z.number().int().min(0).max(100000)}).parse(input);
  const item = await loadIssue(id);
  if (item.id !== id) throw new AccessError();
  const response = await invokeRemote("foundellect",{path:`${path}?issue_id=${id}&offset=${offset}`,method:"GET"});
  if (!response.ok) throw new Error("History unavailable");
  const history = z.array(version).max(20).parse(await response.json());
  if (history.some(v=>v.issue_id !== id)) throw new AccessError();
  return history;
}

export async function saveDecision(input:unknown) {
  const {requestId,id,key,updated,...decision} = content.extend({
    requestId:z.uuid(),id:issueId,key:issueKey,updated:z.string().min(1)
  }).parse(input);
  const item = await loadIssue(key);
  if (!matchesReview({id,key,updated},item)) throw new StaleReview();
  const response = await invokeRemote("foundellect",{
    path,method:"POST",headers:{"Content-Type":"application/json","Idempotency-Key":requestId},
    body:JSON.stringify({...decision,issue_key:item.key,issue_id:item.id,source_updated:item.fields.updated})
  });
  if (response.status===409) throw new Conflict();
  if (!response.ok) throw new Error("Decision unavailable");
  const result = version.parse(await response.json());
  if (result.issue_id !== id) throw new AccessError();
  return result;
}
