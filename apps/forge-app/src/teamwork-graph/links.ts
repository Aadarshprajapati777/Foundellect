import { z } from "zod";
import { issueId, issueKey, type Blockers, type Work } from "../domain";

const linked = z.object({
  id: issueId,
  key: issueKey.optional().catch(undefined),
  fields: z.object({
    summary: z.string().trim().min(1),
    status: z.object({ name: z.string(),statusCategory:z.object({key:z.string()}).nullish() }).nullish()
  })
});
const relation = z.object({
  type: z.object({ inward: z.string(), outward: z.string() }),
  inwardIssue: z.unknown().optional(),
  outwardIssue: z.unknown().optional()
});

// Only use links returned on the current issue by Jira as the current viewer.
function visibleLinks(current:string,links:unknown) {
  const visible = new Map<string, Blockers["items"][number]>();
  if (!Array.isArray(links)) return {visible,incomplete:true};
  let incomplete = false;
  for (const raw of links) {
    const parsed = relation.safeParse(raw);
    if (!parsed.success) { incomplete = true; continue; }
    const {type, inwardIssue, outwardIssue} = parsed.data;
    if ((inwardIssue != null) === (outwardIssue != null)) { incomplete = true; continue; }
    const label = inwardIssue != null ? type.inward : type.outward;
    if (!/^(is\s+)?blocked\s+by$/i.test(label.trim())) continue;
    const target = linked.safeParse(inwardIssue ?? outwardIssue);
    if (!target.success || target.data.id === current) { incomplete = true; continue; }
    const {id, key, fields} = target.data;
    const category=fields.status?.statusCategory?.key;
    const known = category==="new" || category==="indeterminate" || category==="done";
    visible.set(id, {id, key, title:fields.summary, status:fields.status?.name,
      ...(known ? {open:category!=="done"} : {}),source:"Jira issue links"});
  }
  return {visible,incomplete};
}

export function withDependencies(work:Work,links:unknown):Work {
  const {visible,incomplete}=visibleLinks(work.id,links);
  const items=[...visible.values()];
  const waitingOn=items.filter(i=>i.open && !work.done).map(i=>i.key ?? `Jira ID ${i.id}`);
  return {...work,waitingOn,linksIncomplete:incomplete || items.some(i=>i.open===undefined),
    signals:waitingOn.length ? [...work.signals,"Open dependency"] : work.signals};
}

export async function issueBlockers(current: string, links: unknown, fallback: () => Promise<Blockers>): Promise<Blockers> {
  const {visible,incomplete}=visibleLinks(current,links);
  // The curated hierarchy filter currently fails in Atlassian's IN evaluator.
  // A valid empty Jira array is distinct from a missing or malformed field.
  if (!incomplete) return {source:"Jira issue links", items:[...visible.values()]};
  const graph = await fallback();
  if (!visible.size) return graph;
  const combined = graph.items.map(item => {
    const link = visible.get(item.id);
    visible.delete(item.id);
    return link ? {...item, ...link, key:link.key ?? item.key, status:link.status ?? item.status} : item;
  });
  return {
    items:[...combined, ...visible.values()],
    source:combined.length ? "Teamwork Graph and Jira issue links" : "Jira issue links",
    warning:graph.warning ? "Some Jira links could not be read. " + graph.warning : undefined
  };
}
