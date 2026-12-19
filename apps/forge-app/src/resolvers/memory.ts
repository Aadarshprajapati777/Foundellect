import { invokeRemote } from "@forge/api";
import { z } from "zod";
import { issueId, issueKey, matchesReview } from "../domain";
import { StaleReview } from "./approval";
import { AccessError, loadIssue } from "./jira";

const base = "/api/v1/memory";
const fact = z.object({
  id: z.uuid(),
  subject: z.string(),
  predicate: z.string(),
  value: z.string(),
  fact_kind: z.enum(["fact", "decision", "commitment", "risk", "status", "preference"]),
  entity_type: z.string().nullable().optional(),
  entity_key: z.string().nullable().optional(),
  topics: z.array(z.string()).default([]),
  source_type: z.string(),
  source_id: z.string(),
  confidence: z.number(),
  status: z.string(),
  recorded_at: z.string(),
  observed_at: z.string().nullable().optional(),
  score: z.number().nullable().optional()
});
export type MemoryFact = z.infer<typeof fact>;
const ingestResult = z.object({
  items: z.array(fact),
  inserted: z.number(),
  superseded: z.number(),
  deduped: z.number()
});

export async function memoryFacts(input: unknown) {
  const { key } = z.object({ key: issueKey }).parse(input);
  const item = await loadIssue(key);
  const response = await invokeRemote("foundellect", {
    path: `${base}/facts?entity_type=jira_issue&entity_key=${encodeURIComponent(item.key)}&status=active&limit=20`,
    method: "GET"
  });
  if (!response.ok) throw new Error("Memory unavailable");
  const items = z.array(fact).max(50).parse(await response.json());
  if (items.some(i => i.entity_key && i.entity_key !== item.key)) throw new AccessError();
  return items;
}

export async function saveMemoryFact(input: unknown) {
  const { requestId, key, updated, value, factKind, predicate } = z.object({
    requestId: z.uuid(),
    key: issueKey,
    id: issueId,
    updated: z.string().min(1),
    value: z.string().trim().min(1).max(2000),
    factKind: z.enum(["fact", "decision", "commitment", "risk", "status", "preference"]).default("fact"),
    predicate: z.string().trim().min(1).max(120).default("note")
  }).parse(input);
  const item = await loadIssue(key);
  if (!matchesReview({ id: item.id, key: item.key, updated }, item)) throw new StaleReview();
  const body = {
    facts: [{
      subject: item.key,
      predicate,
      value,
      fact_kind: factKind,
      entity_type: "jira_issue",
      entity_key: item.key,
      topics: [item.key.split("-")[0]].filter(Boolean),
      entities: [{ type: "jira_issue", key: item.key, name: item.key }],
      source_type: "jira_issue",
      source_id: item.id,
      source_ref: { issueKey: item.key, issueId: item.id, updated: item.fields.updated },
      confidence: 0.9
    }]
  };
  const response = await invokeRemote("foundellect", {
    path: `${base}/facts`,
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": requestId },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error("Memory unavailable");
  return ingestResult.parse(await response.json());
}
