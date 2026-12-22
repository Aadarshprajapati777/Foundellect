import api, { getAppContext, route } from "@forge/api";
import { readWorkspace, changeWorkspace, SetupError } from "./resolvers/workspace";
import { BriefConflict, SharingDenied, readBrief, saveBrief, readChat, sendChat, publishChat } from "./resolvers/brief";
import Resolver from "@forge/resolver";
import { z } from "zod";
import { issueKey, lookup, projectKey } from "./domain";
import { approvalHistory, decide, prepare, StaleReview } from "./resolvers/approval";
import { RemoteError } from "./resolvers/remote";
import { decideTask, draftTask, prepareTask, TaskError } from "./resolvers/tasks";
import { Conflict, decisionHistory, saveDecision } from "./resolvers/decisions";
import { AccessError, founderReport, inspect, overview } from "./resolvers/jira";
import { memoryFacts, saveMemoryFact, reviewMemory, reviewQueue, personalMemory } from "./resolvers/memory";
import { actionIdentity, IdentityError } from "./rovo/context";
import { connector, ConnectorError } from "./resolvers/connectors";
import { invokeRemote } from "./resolvers/remote";

const identity = z.object({cloudId:z.uuid(),accountId:z.string().min(1)});
const resolver = new Resolver();
const operations = {
  connector,
  approvalHistory,
  readWorkspace,
  changeWorkspace,
  readBrief,
  saveBrief,
  readChat,
  sendChat,
  publishChat,
  overview,
  founderReport,
  decisionHistory,
  saveDecision,
  memoryFacts,
  personalMemory,
  reviewMemory,
  reviewQueue,
  saveMemoryFact,
  inspect:(payload:unknown,cloud:string) => inspect(z.object({key:lookup}).parse(payload).key,cloud),
  prepare,
  prepareTask,
  draftTask,
  decideTask:(payload:unknown,_cloud:string,actor:string) => decideTask(payload,actor),
  decide:(payload:unknown,_cloud:string,actor:string) => decide(payload,actor)
};
for (const [name, run] of Object.entries(operations)) {
  resolver.define(name, async ({payload,context}) => {
    const who = identity.safeParse(context);
    if (!who.success) return {error:"Sign in to Jira to use Foundellect."};
    try {
      return {data:await run(payload,who.data.cloudId,who.data.accountId)};
    } catch (error) {
      if (error instanceof ConnectorError) return {error:error.message};
      if (name==="connector" && !(error instanceof StaleReview))
        return {error:"Connector request unconfirmed. Check provider activity before retrying."};
      if (error instanceof TaskError) return {error:error.message};
      if (name==="draftTask" && !(error instanceof StaleReview))
        return {error:"AI draft unavailable. Check Cerebras configuration or fill in the task manually."};
      if (name.endsWith("Task") && error instanceof AccessError) return {error:"Check parent access and Create issues permission."};
      if (name.endsWith("Task") && !(error instanceof StaleReview || error instanceof RemoteError))
        return {error:"Could not confirm this task. Check Jira and approval history for existing work before continuing."};
      if (error instanceof RemoteError) return {error:error.message};
      if (name==="reviewQueue") return {error:"Could not load your private reviews. Check Jira access and workspace membership."};
      if (error instanceof StaleReview) return {error:"This issue changed. Review it again before continuing."};
      if (error instanceof AccessError) return {error:name==="prepare" || name==="decide"
        ? "Check your Jira issue access and Add comments permission." : "Check the Jira key and your permissions for this action."};
      if (name==="approvalHistory") return {error:"Could not read approval events. Check the deployed backend version."};
      if (error instanceof SharingDenied) return {error:"Sharing requires workspace membership. Check invitations on Founder home."};
      if (["memoryFacts","saveMemoryFact","reviewMemory","personalMemory"].includes(name)) return {error:"Could not confirm memory. Refresh the issue and check workspace membership."};
      if (name.endsWith("Workspace")) return {error:error instanceof SetupError ? error.message :
        error instanceof z.ZodError ? "Check the workspace fields and account ID." :
        "Could not confirm workspace settings. Check the remote connection and refresh."};
      if (name.endsWith("Chat")) return {error: error instanceof BriefConflict
        ? "This conversation changed. Reload before continuing."
        : "Could not confirm the result. Check your connection and reload before retrying."};
      if (error instanceof BriefConflict) return {error:"A newer brief was saved. Copy any edits before reloading."};
      if (name === "saveBrief" || name === "readBrief") return {error:"Could not confirm the brief. Check the backend connection and retry."};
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

// Scheduled trigger: collect stale assigned work and let the backend queue
// private check-in suggestions. The sweep never sends; every suggestion still
// requires an explicit owner preview and approval in the issue panel.
export async function sweep() {
  let outcome = "failed";
  try {
    const response = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({fields: ["assignee", "updated"], maxResults: 50,
        jql: "statusCategory != Done AND assignee is not EMPTY ORDER BY updated ASC"})
    });
    if (!response.ok) { outcome = "jira-" + response.status; return; }
    const result = z.object({issues: z.array(z.object({
      id: z.string(), key: z.string(),
      fields: z.object({updated: z.string(),
        assignee: z.object({accountId: z.string()}).nullable()})
    }))}).parse(await response.json());
    const issues = result.issues.map(item => ({issue: item.key, issue_id: item.id,
      owner: item.fields.assignee?.accountId ?? null, updated: item.fields.updated}));
    const remote = await invokeRemote("foundellect", {
      path: "/system/sweep", method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({issues})});
    outcome = remote.ok ? "read" : "remote-" + remote.status;
  } finally {
    console.info(JSON.stringify({tool: "checkin-sweep", outcome}));
  }
}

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
  const {cloudId} = actionIdentity(context,installation?.contexts ?? []);
  let outcome = "failed";
  try {
    const report = await inspect(key,cloudId,{invocationId,operation:tool});
    outcome = "read";
    return report;
  } finally {
    console.info(JSON.stringify({tool,outcome,invocationId}));
  }
}
