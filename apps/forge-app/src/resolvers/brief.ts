import { invokeRemote } from "./remote";
import { z } from "zod";

const brief = z.object({
  version: z.number().int().nonnegative(),
  answers: z.array(z.string().trim().min(1).max(2000)).max(4)
}).strict();

export class BriefConflict extends Error {}
export class SharingDenied extends Error {}

async function remote(body?:string, suffix="") {
  const path = "/api/v1/brief" + suffix;
  const response = await invokeRemote("foundellect", body
    ? {path, method:"POST", headers:{"Content-Type":"application/json"}, body}
    : {path, method:"GET"});
  if (response.status === 409) throw new BriefConflict();
  if (suffix === "/chat/publish" && response.status === 403) throw new SharingDenied();
  if (!response.ok) throw new Error("Brief unavailable");
  return response.json();
}

export const readBrief = async () => brief.parse(await remote());
export const saveBrief = async (input:unknown) => brief.parse(await remote(JSON.stringify(brief.parse(input))));

const topic = z.enum(["product","users","milestone","success"]);
const version = z.number().int().nonnegative();
const revision = {version, seed:version};
const answer = z.string().trim().min(1).max(2000);
const chat = z.object({...revision, available:z.boolean(), published:z.boolean().default(false), answers:z.partialRecord(topic,answer),
  turns:z.array(z.object({message:answer,reply:z.string(),mode:z.enum(["ai","local","fallback"])})).max(10)});
const message = z.object({...revision,message:answer,target:topic.nullable(),use_ai:z.boolean()}).strict();
const confirmation = z.object({...revision,answers:z.record(topic,answer),confirmed:z.literal(true)}).strict();
export const readChat = async () => chat.parse(await remote(undefined,"/chat"));
export const sendChat = async (input:unknown) =>
  chat.parse(await remote(JSON.stringify(message.parse(input)),"/chat"));
export const publishChat = async (input:unknown) =>
  z.object({published:version}).parse(await remote(JSON.stringify(confirmation.parse(input)),"/chat/publish"));

