import { invokeRemote } from "./remote";
import { z } from "zod";
import { issueId, issueKey, matchesReview } from "../domain";
import { eventsForVisibleIssue, StaleReview } from "./approval";
import { AccessError, loadIssue, overview } from "./jira";

const base = "/api/v1/memory";
const fact = z.object({
  mine:z.boolean().optional(),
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
  supersedes:z.uuid().nullable().optional(),
  source_ref:z.object({start:z.number().optional(),end:z.number().optional(),due:z.string().nullable().optional()}).passthrough().optional(),
  owner:z.string().nullable().optional(),
  related_via:z.array(z.string()).optional(),
  score: z.number().nullable().optional()
});
export type MemoryFact = z.infer<typeof fact> & {createdIssue?:string;checkExecution?:boolean};
const ingestResult = z.object({
  items: z.array(fact),
  inserted: z.number(),
  superseded: z.number(),
  deduped: z.number()
});

export async function memoryFacts(input: unknown) {
  const { key, q, history } = z.object({ key: issueKey, q:z.string().trim().max(500).optional(),history:z.boolean().optional() }).parse(input);
  const item = await loadIssue(key);
  const response = await invokeRemote("foundellect", {
    path: `${base}/${q ? "search" : "facts"}?entity_type=jira_issue&issue_id=${item.id}&entity_key=${encodeURIComponent(item.key)}&status=${history ? "all" : "active"}&limit=50${q ? "&q="+encodeURIComponent(q) : ""}`,
    method: "GET"
  });
  if (!response.ok) throw new Error("Memory unavailable");
  const items = z.array(fact).max(50).parse(await response.json());
  if (items.some(i => i.entity_type !== "jira_issue" || i.entity_key !== item.key || i.source_ref?.issueId !== item.id)) throw new AccessError();
  if (!items.length) return items;
  const events = await eventsForVisibleIssue(item).catch(()=>[]);
  return items.map(f=>{
    const claim = events.find(e=>e.fact_id===f.id &&
      ["succeeded","uncertain","executing","failed"].includes(e.action));
    if (claim?.action==="succeeded" && claim.created_issue) return {...f,createdIssue:claim.created_issue};
    if (claim?.action==="uncertain" || claim?.action==="executing") return {...f,checkExecution:true};
    return f;
  });
}

export async function saveMemoryFact(input: unknown) {
  const { requestId, key, id, updated, value, factKind, predicate, supersedes } = z.object({
    requestId: z.uuid(), supersedes:z.uuid().optional(),
    key: issueKey,
    id: issueId,
    updated: z.string().min(1),
    value: z.string().trim().min(1).max(2000),
    factKind: z.enum(["fact", "decision", "commitment", "risk", "status", "preference"]).default("fact"),
    predicate: z.string().trim().min(1).max(120).default("note")
  }).parse(input);
  const item = await loadIssue(key);
  if (!matchesReview({ id, key, updated }, item)) throw new StaleReview();
  const body = {
    facts: [{
      subject: item.key, supersedes,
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

const candidate = z.object({
  similar:z.boolean(),fact:z.object({
    value:z.string(),fact_kind:z.string(),subject:z.string(),owner:z.string().nullable(),
    confidence:z.number(),topics:z.array(z.string()),sentiment:z.string().nullable(),
    source_type:z.string(),source_id:z.string(),entity_key:z.string(),entity_type:z.literal("jira_issue"),
    source_ref:z.object({start:z.number(),end:z.number(),due:z.string().nullable(),issueId:z.string()})
  })
});
const preview = z.object({id:z.uuid(),mode:z.string(),state:z.string(),expires_at:z.string(),candidates:z.array(candidate)});
export type Preview = z.infer<typeof preview>;
export async function reviewQueue(input:unknown) {
  const page = await overview(input);
  if (page.projects.length && !page.delivery) throw new Error("Cannot verify Jira access");
  if (!page.work.length) return [];
  const response = await invokeRemote("foundellect",{path:base+"/review-counts",method:"GET"});
  if (!response.ok) throw new Error("Review queue unavailable");
  const rows = z.array(z.object({issue:issueKey,issue_id:issueId,pending:z.number().int().positive()}))
    .max(500).parse(await response.json());
  return rows.filter(row=>page.work.some(w=>w.key===row.issue && w.id===row.issue_id));
}
const context = {key:issueKey,id:issueId,updated:z.string().min(1)};
export async function personalMemory(input:unknown) {
  const cmd = z.discriminatedUnion("action",[
    z.object({...context,action:z.literal("export"),offset:z.number().int().nonnegative()}),
    z.object({...context,action:z.literal("remove"),factId:z.uuid(),confirmed:z.literal(true)})
  ]).parse(input);
  const item = await loadIssue(cmd.key);
  if (!matchesReview(cmd,item)) throw new StaleReview();
  if (cmd.action==="export") {
    const response = await invokeRemote("foundellect",{
      path:base+"/export?issue="+item.key+"&issue_id="+item.id+"&limit=20&offset="+cmd.offset,method:"GET"
    });
    if (!response.ok) throw new AccessError();
    const rows = z.array(fact.passthrough()).max(20).parse(await response.json());
    if (rows.some(r=>!r.mine || r.entity_key!==item.key || r.source_ref?.issueId!==item.id ||
      r.entity_type!=="jira_issue")) throw new AccessError();
    return {rows};
  }
  const response = await invokeRemote("foundellect",{
    path:base+"/facts/"+cmd.factId+"/remove",method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({issue:item.key,issue_id:item.id,confirmed:true})
  });
  if (!response.ok) throw new AccessError();
  return z.object({removed:z.literal(cmd.factId)}).parse(await response.json());
}
const command = z.discriminatedUnion("action",[
  z.object({...context,action:z.literal("list")}),
  z.object({...context,action:z.literal("preview"),requestId:z.uuid(),text:z.string().trim().min(1).max(6000),
    source:z.enum(["meeting","slack","founder_chat"]),reference:z.string().trim().min(1).max(200),ai:z.boolean()}),
  z.object({...context,action:z.literal("decide"),review:z.uuid(),selected:z.array(z.number().int().min(0).max(19)).max(20),
    replacements:z.record(z.string().regex(/^\d+$/),z.uuid()).default({})})
]);

export async function reviewMemory(input:unknown) {
  const cmd = command.parse(input);
  const item = await loadIssue(cmd.key);
  if (!matchesReview(cmd,item)) throw new StaleReview();
  const headers = {"Content-Type":"application/json"};
  let preferred = cmd.action === "decide" ? cmd.review : undefined;
  if (cmd.action === "preview") {
    const response = await invokeRemote("foundellect",{
      path:base+"/extract",method:"POST",headers:{...headers,"Idempotency-Key":cmd.requestId},
      body:JSON.stringify({subject:item.key,entity_type:"jira_issue",entity_key:item.key,text:cmd.text,
        source_type:cmd.source,source_id:cmd.reference,use_ai:cmd.ai,source_ref:{issueId:item.id,updated:cmd.updated}})
    });
    if (!response.ok) throw new Error("Preview unavailable");
    const created = preview.parse(await response.json());
    if (created.state !== "pending") throw new StaleReview();
    preferred = created.id;
  }
  const response = await invokeRemote("foundellect",{
    path:base+"/reviews?issue="+encodeURIComponent(item.key)+"&issue_id="+item.id+
      (preferred ? "&preferred="+preferred : ""),method:"GET"
  });
  if (!response.ok) throw new Error("Reviews unavailable");
  const reviews = z.array(preview).parse(await response.json()).filter(r=>r.candidates.every(c=>
    c.fact.entity_key===item.key && c.fact.source_ref.issueId===item.id));
  if (preferred && reviews[0]?.id !== preferred) throw new StaleReview();
  if (cmd.action !== "decide") return reviews;
  if (!reviews.some(r=>r.id===cmd.review)) throw new AccessError();
  const result = await invokeRemote("foundellect",{
    path:base+"/reviews/"+cmd.review,method:"POST",headers,
    body:JSON.stringify({issue:item.key,issue_id:item.id,selected:cmd.selected,replacements:cmd.replacements,confirmed:true})
  });
  if (!result.ok) throw new Error("Review unavailable");
  z.object({state:z.enum(["published","discarded"])}).parse(await result.json());
  return reviews.filter(r=>r.id!==cmd.review);
}
