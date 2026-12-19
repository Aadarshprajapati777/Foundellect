import { getAppContext } from "@forge/api";
import Resolver from "@forge/resolver";
import { z } from "zod";
import { issueKey, lookup, projectKey } from "./domain";
import { decide, prepare, StaleReview } from "./resolvers/approval";
import { Conflict, decisionHistory, saveDecision } from "./resolvers/decisions";
import { AccessError, founderReport, inspect, overview } from "./resolvers/jira";
import { memoryFacts, saveMemoryFact } from "./resolvers/memory";
import { actionIdentity, IdentityError } from "./rovo/context";

const identity = z.object({cloudId:z.uuid(),accountId:z.string().min(1)});
const resolver = new Resolver();
const operations = {
  overview,
  founderReport,
  decisionHistory,
  saveDecision,
  memoryFacts,
  saveMemoryFact,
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

export async function health(input:unknown,context:unknown) {
  return runAction("get-project-health", input, context, (value) =>
    z.object({projectKey}).parse(value).projectKey);
}

export async function issueContext(input:unknown,context:unknown) {
  return runAction("get-issue-context", input, context, (value) =>
    z.object({issueKey}).parse(value).issueKey);
}

async function runAction(tool:string, input:unknown, context:unknown, readKey:(value:unknown)=>string) {
  try {
    const key = readKey(input);
    return await readTool(tool, key, context);
  } catch (error) {
    if (error instanceof z.ZodError) return {error:"A valid Jira key is required."};
    if (error instanceof IdentityError) return {error:"Could not confirm the Jira user for this request."};
    if (error instanceof AccessError) return {error:"Check the Jira key and your permissions for this action."};
    return {error:"Could not read Jira. Check the key, permissions, and connection."};
  }
}

async function readTool(tool:string,key:string,context:unknown) {
  const {installation,invocationId} = getAppContext();
  const {cloudId,accountId} = actionIdentity(context,installation?.contexts ?? []);
  let outcome = "failed";
  try {
    const report = await inspect(key,cloudId,{invocationId,operation:tool});
    outcome = "read";
    return report;
  } finally {
    console.info(JSON.stringify({tool,cloudId,accountId,target:key,outcome,invocationId}));
  }
}
