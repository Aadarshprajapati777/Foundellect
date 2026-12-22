import { z } from "zod";

export const target = z.string().trim().toUpperCase().max(100)
  .regex(/^[A-Z][A-Z0-9_]*(?:-[1-9]\d*)?$/);
export const projectKey = target.refine(value => !value.includes("-"));
export const issueKey = target.refine(value => value.includes("-"));
export const issueId = z.string().regex(/^\d{1,30}$/);
export const lookup = z.union([target,issueId]);
export const issue = z.object({
  id: issueId, key: issueKey,
  fields: z.object({
    summary: z.string(), updated: z.string(),
    status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }) }),
    duedate: z.iso.date().nullish(),
    priority: z.object({name: z.string()}).nullish(),
    assignee: z.object({displayName: z.string()}).nullish()
  })
});

export function assess(item: z.infer<typeof issue>, today: string) {
  const { fields, key, id } = item;
  const open = fields.status.statusCategory.key !== "done";
  const signals: string[] = [];
  if (open && fields.duedate && fields.duedate < today) signals.push("Past due");
  if (open && /^blocked$/i.test(fields.status.name)) signals.push("Marked blocked");
  return { key, id, title: fields.summary, updated: fields.updated, due: fields.duedate,
    owner: fields.assignee?.displayName, priority: fields.priority?.name,
    status: fields.status.name, signals };
}

export type Work = ReturnType<typeof assess>;
export function matchesReview(review:Pick<Work,"key"|"id"|"updated">, item:z.infer<typeof issue>) {
  return item.key === review.key && item.id === review.id && item.fields.updated === review.updated;
}
export type Evidence<T> = {
  items: T[];
  warning?: string;
};
export type Blockers = Evidence<{ id: string; key?: string; title: string; status?: string; source?: "Jira issue links" | "Teamwork Graph" }> & {
  source?: "Jira issue links" | "Teamwork Graph and Jira issue links";
};
export type PullRequests = Evidence<{ id: string; title: string }>;
export const childWork = z.object({
  id:issueId,key:issueKey,fields:z.object({
    summary:z.string(),status:z.object({name:z.string(),statusCategory:z.object({key:z.string()})})
  })
}).transform(({id,key,fields})=>({id,key,title:fields.summary,status:fields.status.name,
  done:fields.status.statusCategory.key==="done"}));
export type TaskPreview = {
  issue:string;issue_id:string;updated:string;fact_id:string;summary:string;criteria:string;
  id:string;type_id:string;type_name:string;
};
export type Report = {
  target: string; checked: string; work: Work[]; more: boolean;
  children?:z.infer<typeof childWork>[];
  graph?: Blockers; changes?: PullRequests; recommendation?: string
};

export type FounderReport = {
  window: "daily" | "weekly";
  checked: string;
  project: string;
  shipped: Work[];
  slipped: Work[];
  blocked: Work[];
  needsAttention: Work[];
  onTrack: Work[];
  more: boolean;
  inspected: number;
};

export function buildFounderReport(project:string, window:"daily"|"weekly", open:Work[], done:Work[], more:boolean, checked:string): FounderReport {
  const shipped = [...done].sort((a,b)=>b.updated.localeCompare(a.updated));
  const slipped = open.filter(w=>w.signals.includes("Past due"));
  const blocked = open.filter(w=>w.signals.includes("Marked blocked"));
  const seen = new Set<string>();
  const needsAttention = [...slipped, ...blocked].filter(w => (seen.has(w.key) ? false : (seen.add(w.key), true)));
  const onTrack = open.filter(w=>w.signals.length === 0);
  return {window, checked, project, shipped, slipped, blocked, needsAttention, onTrack, more, inspected: open.length + done.length};
}

export function recommend(work:Work, graph:Blockers) {
  if (work.signals.length) {
    return "Before relying on this delivery date, ask the owner to confirm what remains and when it can ship.";
  }
  if (graph.items.length) {
    return "Check whether the linked work still needs to finish first. A blocking link can remain after work is done.";
  }
  if (graph.warning) return "The dependency check is incomplete. Confirm blockers with the owner before relying on the delivery date.";
  return "No overdue date or Blocked status found. Confirm any dependencies that are not recorded in Jira.";
}
export type Preview = { id: string; issue: string; updated: string; issue_id: string; comment: string };
export const followUp = "Can you confirm what is still needed to finish this work, who can help, and the next realistic delivery date?";
