import {z} from "zod";
import {issueKey, type Development} from "../domain";
import {invokeRemote} from "./remote";

const evidence = z.object({
  configured:z.boolean(),
  commits:z.array(z.object({sha:z.string(),message:z.string(),
    date:z.string().nullish(),url:z.string()})).max(10),
  pulls:z.array(z.object({number:z.number().int(),title:z.string(),state:z.string(),
    merged:z.boolean(),url:z.string(),updated:z.string().nullish()})).max(10),
  checks:z.object({total:z.number(),passed:z.number(),failed:z.number(),pending:z.number()}).nullable(),
  warning:z.string().optional()
});

// Development evidence is additive. An unreachable backend must not fail the delivery review.
export async function githubEvidence(key:string):Promise<Development|undefined> {
  try {
    const response = await invokeRemote("foundellect",
      {path:"/api/v1/github/issue?key="+issueKey.parse(key),method:"GET"});
    if (response.status===403) return {configured:false,commits:[],pulls:[],checks:null};
    if (!response.ok) return {configured:true,commits:[],pulls:[],checks:null,
      warning:"Development evidence could not be confirmed."};
    return evidence.parse(await response.json());
  } catch {
    return undefined;
  }
}
