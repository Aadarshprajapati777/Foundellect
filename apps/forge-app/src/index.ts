import { getAppContext } from "@forge/api";
import Resolver from "@forge/resolver";
import { z } from "zod";
import { issueKey, lookup, projectKey } from "./domain";
import { decide, prepare, StaleReview } from "./resolvers/approval";
import { Conflict, decisionHistory, saveDecision } from "./resolvers/decisions";
import { AccessError, inspect, overview } from "./resolvers/jira";
import { actionIdentity } from "./rovo/context";

const identity = z.object({cloudId:z.uuid(),accountId:z.string().min(1)});
const resolver = new Resolver();
const operations = {
  overview,
  decisionHistory,
  saveDecision,
  inspect:(payload:unknown,cloud:string) => inspect(z.object({key:lookup}).parse(payload).key,cloud),
  prepare,
  decide:(payload:unknown,_cloud:string,actor:string) => decide(payload,actor)
};
for (const [name, run] of Object.entries(operations)) {
  resolver.define(name, async ({payload,context}) => {
    const who = identity.safeParse(context);
    if (!who.success) return {error:"Sign in to Jira to use Foundellect."};
    try {
      return {data:await run(payload,who.data.cloudId,who.data.accountId)};
    } catch (error) {
      if (error instanceof StaleReview) return {error:"This issue changed. Review it again before continuing."};
      if (error instanceof AccessError) return {error:"Check the Jira key and your permissions for this action."};
      if (error instanceof Conflict) return {error:"Another version was saved. Reload the history and review it before saving."};
      if (name === "decisionHistory" || name === "saveDecision") {
        return {error:"Could not confirm decision history. Check the remote connection and reload."};
      }
      if (name === "decide") return {error:"Unable to confirm the result. Check Jira before trying again."};
      return {error:name === "inspect" || name === "overview" ? "Could not read Jira. Check the key and connection." :
        "Could not prepare the comment. Check approval service access and Jira permissions."};
    }
  });
}
export const handler = resolver.getDefinitions();

export function health(input:unknown,context:unknown) {
  return readTool("get-project-health",z.object({projectKey}).parse(input).projectKey,context);
}

export function issueContext(input:unknown,context:unknown) {
  return readTool("get-issue-context",z.object({issueKey}).parse(input).issueKey,context);
}

async function readTool(tool:string,key:string,context:unknown) {
  const {installation,invocationId} = getAppContext();
  const {cloudId,accountId} = actionIdentity(context,installation?.contexts ?? []);
  let outcome = "failed";
  try {
    const report = await inspect(key,cloudId);
    outcome = "read";
    return report;
  } finally {
    console.info(JSON.stringify({tool,cloudId,accountId,target:key,outcome,invocationId}));
  }
}
