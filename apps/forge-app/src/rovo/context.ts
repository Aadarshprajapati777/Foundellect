import { z } from "zod";

const actor = z.object({accountId:z.string().trim().min(1),cloudId:z.uuid().optional()});

// Action inputs can come from the model. Resolve tenancy only from Forge.
export function actionIdentity(context:unknown, installations:{cloudId?:string}[]) {
  const {accountId,cloudId} = actor.parse(context);
  const sites = new Set(installations.flatMap(({cloudId})=>cloudId ? [cloudId] : []));
  if (cloudId && sites.size && !sites.has(cloudId)) throw new Error("Site mismatch");
  if (!cloudId && sites.size !== 1) throw new Error("No unambiguous Jira site");
  return {accountId,cloudId:z.uuid().parse(cloudId ?? [...sites][0])};
}
