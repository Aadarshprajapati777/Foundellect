import { z } from "zod";
import { issueId, issueKey, type Blockers } from "../domain";

const linked = z.object({
  id: issueId,
  key: issueKey.optional().catch(undefined),
  fields: z.object({
    summary: z.string().trim().min(1),
    status: z.object({ name: z.string() }).nullish()
  })
});
const relation = z.object({
  type: z.object({ inward: z.string(), outward: z.string() }),
  inwardIssue: z.unknown().optional(),
  outwardIssue: z.unknown().optional()
});

// Only use links returned on the current issue by Jira as the current viewer.
export async function issueBlockers(current: string, links: unknown, fallback: () => Promise<Blockers>): Promise<Blockers> {
  if (!Array.isArray(links)) return fallback();
  const visible = new Map<string, Blockers["items"][number]>();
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
    visible.set(id, {id, key, title:fields.summary, status:fields.status?.name, source:"Jira issue links"});
  }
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
