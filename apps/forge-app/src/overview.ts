import { z } from "zod";
import { deliveryBrief, isBlocked, projectKey, type Work } from "./domain";

export const projectPage = z.object({
  startAt:z.number().int().nonnegative(),
  isLast:z.boolean(),
  values:z.array(z.object({key:projectKey,name:z.string()}))
});

export function summarize(page:z.infer<typeof projectPage>, result:{work:Work[]; more:boolean}|null) {
  const risks = result?.work.filter(item=>item.signals.length) ?? [];
  const next = !page.isLast && page.values.length ? page.startAt + page.values.length : null;
  return {
    checked:new Date().toISOString(),
    projects:page.values,
    work:result?.work ?? [],
    brief:result && deliveryBrief(result.work,result.more),
    next,
    delivery:result && {
      inspected:result.work.length,
      more:result.more,
      risks,
      overdue:risks.filter(item=>item.signals.includes("Past due")).length,
      blocked:risks.filter(isBlocked).length
    }
  };
}

export type Overview = ReturnType<typeof summarize>;
