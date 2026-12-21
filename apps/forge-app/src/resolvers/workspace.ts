import api, {route} from "@forge/api";
import {invokeRemote} from "./remote";
import {z} from "zod";
import {projectKey} from "../domain";

const version = z.number().int().nonnegative();
const account = z.string().trim().regex(/^[A-Za-z0-9:._-]{1,200}$/);
const role = z.enum(["admin","member"]);
const seat = z.object({account,role,state:z.enum(["pending","active","expired"]),expires_at:z.string()});
const state = z.object({
  account:z.string(),version,company:z.string().nullable(),timezone:z.string().nullable(),
  project:projectKey.nullable(),role:z.enum(["owner","admin","member","guest"]),
  team:z.array(seat),invitation:seat.nullable(),ai_configured:z.boolean()
});
const command = z.discriminatedUnion("action",[
  z.object({action:z.literal("save"),version,company:z.string().trim().min(1).max(120),
    timezone:z.string().trim().min(1).max(100),project:projectKey.nullable()}).strict(),
  z.object({action:z.literal("invite"),version,account,role}).strict(),
  z.object({action:z.literal("revoke"),version,account}).strict(),
  z.object({action:z.enum(["accept","decline"]),version}).strict()
]);

export class SetupError extends Error {}

async function visible(key:string) {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/project/${key}`);
    return response.ok && (await response.json()).key === key;
  } catch {return false;}
}

async function jiraAvailable() {
  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=1`);
    return response.ok && Array.isArray((await response.json()).values);
  } catch {return false;}
}

async function workspace(cloud:string, body?:z.infer<typeof command>) {
  if (body?.action === "save" && body.project && !await visible(body.project)) {
    throw new SetupError("Could not verify project access. Check the key and Jira connection.");
  }
  const path = "/api/v1/workspace";
  const [response,jira] = await Promise.all([
    invokeRemote("foundellect",body ?
      {path,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}
      : {path,method:"GET"}),
    jiraAvailable()
  ]);
  if (response.status === 403) throw new SetupError("Access denied or invitation expired. Refresh workspace settings.");
  if (response.status === 409) throw new SetupError("Workspace changed or account already invited. Refresh and check the team.");
  if (response.status === 422) throw new SetupError("Check the company, timezone, project key and account ID.");
  if (!response.ok) throw new SetupError("Workspace service unavailable. Check the backend and database migration.");
  const data = state.parse(await response.json());
  const mapped = !!data.project;
  const accessible = data.project && (body?.action === "save" || await visible(data.project));
  return {...data,cloud,jira,mapped,project:accessible ? data.project : null};
}
export const readWorkspace = (_:unknown,cloud:string) => workspace(cloud);
export const changeWorkspace = (input:unknown,cloud:string) => workspace(cloud,command.parse(input));

