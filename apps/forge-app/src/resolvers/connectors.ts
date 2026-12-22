import {z} from "zod";
import {issueId, issueKey, matchesReview} from "../domain";
import {StaleReview} from "./approval";
import {loadIssue} from "./jira";
import {invokeRemote} from "./remote";

const kind=z.enum(["meeting","slack"]);
const actionId=z.uuid();
const context={key:issueKey,id:issueId,updated:z.string().min(1)};
const proposal={...context,kind,consent:z.literal(true),
  meeting_url:z.string().regex(/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/).optional()};
const command=z.discriminatedUnion("action",[
  z.object({...context,action:z.literal("status")}),
  z.object({...proposal,action:z.literal("preview")}),
  z.object({...proposal,action:z.literal("approve"),actionId}),
  z.object({...context,action:z.literal("read"),actionId})
]);
const notice=z.string().max(250).nullish();
const status=z.object({meeting:z.string().nullable(),slack:z.string().nullable(),
  history:z.array(z.object({id:actionId,kind,state:z.string(),sent_at:z.string(),notice})).max(10)});
const preview=z.object({id:actionId,target:z.string(),message:z.string()});
const imported=z.object({text:z.string().max(12000).refine(s=>Array.from(s).length<=6000),truncated:z.boolean(),kind,notice});
export type ConnectorStatus=z.infer<typeof status>;
export type ConnectorPreview=z.infer<typeof preview>;
export type Imported=z.infer<typeof imported>;
export class ConnectorError extends Error {}

export async function connector(input:unknown) {
  const cmd=command.parse(input);
  const item=await loadIssue(cmd.key);
  if (!matchesReview(cmd,item)) throw new StaleReview();
  const path=cmd.action+("actionId" in cmd ? "/"+cmd.actionId : "");
  const response=await invokeRemote("foundellect",{
    path:"/api/v1/connectors/"+path,method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({issue:item.key,issue_id:item.id,updated:item.fields.updated,
      owner:item.fields.assignee?.accountId ?? null,
      ...("kind" in cmd ? {kind:cmd.kind,consent:cmd.consent,meeting_url:cmd.meeting_url} : {})})
  });
  if (response.status===403) throw new ConnectorError("Requires the configured workspace owner, site and mapped Jira project.");
  if (response.status===424 && cmd.action==="preview" && cmd.kind==="meeting") {
    const error=z.object({detail:z.string()}).safeParse(await response.json());
    const code=error.success ? error.data.detail : "";
    throw new ConnectorError(code==="recall_auth"
      ? "Recall.ai denied access. Check that the API key belongs to the displayed region. No bot was sent."
      : code==="recall_limit" ? "Recall.ai is rate limited. Wait before previewing again. No bot was sent."
      : "The backend could not verify Recall.ai access. Check connectivity and try again. No bot was sent.");
  }
  if (response.status===409) throw new ConnectorError("Check the provider, assignee and recent requests. Approvals expire in 10 minutes; one send per target per UTC day.");
  if (!response.ok) throw new ConnectorError("Cannot confirm this connector request. Check recent activity before retrying.");
  const result=await response.json();
  if (cmd.action==="status") return status.parse(result);
  if (cmd.action==="preview") return preview.parse(result);
  if (cmd.action==="read") return imported.parse(result);
  return z.object({state:z.enum(["accepted","uncertain","declined"]),notice}).parse(result);
}
