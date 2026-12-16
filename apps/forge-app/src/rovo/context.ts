import { z } from "zod";

const accountId = z.string().trim().min(1);
const actor = z.object({
  accountId: accountId.optional(),
  cloudId: z.uuid().optional(),
  principal: z.object({accountId}).optional()
}).passthrough();

export class IdentityError extends Error {}

// Action inputs can come from the model. Resolve identity and site only from Forge execution context.
export function actionIdentity(context:unknown, installations:{cloudId?:string}[]) {
  const parsed = actor.safeParse(context);
  const value = parsed.success ? (parsed.data.accountId ?? parsed.data.principal?.accountId) : undefined;
  const cloudId = parsed.success ? parsed.data.cloudId : undefined;
  if (!value) throw new IdentityError("Missing user identity");
  const sites = new Set(installations.flatMap(({cloudId})=>cloudId ? [cloudId] : []));
  if (cloudId && sites.size && !sites.has(cloudId)) throw new IdentityError("Site mismatch");
  if (!cloudId && sites.size !== 1) throw new IdentityError("No unambiguous Jira site");
  return {accountId:value, cloudId:z.uuid().parse(cloudId ?? [...sites][0])};
}
