import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { Page } from "playwright-core";
import { z } from "zod";
import { confirm, type Item } from "./ftest";

const endpoint = new URL("https://mcp.atlassian.com/forge/c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c");
const scope = "read:me read:jira-work";
const report = z.object({target:z.string(),checked:z.iso.datetime(),work:z.array(z.object({
  key:z.string(),id:z.string(),title:z.string(),status:z.string()
}))});

export function matchesToolResult(value:unknown,target:string,item:Item) {
  if (target===item.key) {
    const scored=z.object({execution:z.object({score:z.number().int().min(0).max(100),
      possible:z.number().positive(),factors:z.array(z.object({points:z.number().nonnegative()})).nonempty()})}).safeParse(value);
    if (!scored.success) return false;
    const {score,possible,factors}=scored.data.execution;
    if (Math.round(100*factors.reduce((total,f)=>total+f.points,0)/possible)!==score) return false;
  }
  const parsed=report.safeParse(value);
  return parsed.success && parsed.data.target===target && parsed.data.work.some(w=>
    w.key===item.key && w.id===item.id && w.title===item.fields.summary && w.status===item.fields.status.name);
}

async function authorize(page:Page) {
  const state=randomUUID();
  const server=createServer();
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const address=server.address();
    if (!address || typeof address==="string") throw new Error("Loopback unavailable");
    const redirectUrl=`http://127.0.0.1:${address.port}/callback`;
    let verifier:string|undefined;
    let registration:OAuthClientInformationMixed|undefined;
    let tokens:OAuthTokens|undefined;
    let login:URL|undefined;
    const provider:OAuthClientProvider={
      redirectUrl, state:()=>state,
      clientMetadata:{client_name:"Foundellect development checks",redirect_uris:[redirectUrl],
        grant_types:["authorization_code"],response_types:["code"],token_endpoint_auth_method:"none",scope},
      clientInformation:()=>registration, saveClientInformation:value=>{registration=value;},
      tokens:()=>tokens, saveTokens:value=>{tokens=value;},
      saveCodeVerifier:value=>{verifier=value;},
      codeVerifier:()=>{if (!verifier) throw new Error("Missing PKCE verifier");return verifier;},
      redirectToAuthorization:url=>{login=url;}
    };
    const options={serverUrl:endpoint,scope};
    if (await auth(provider,options)!=="REDIRECT" || !login || login.origin!=="https://auth.atlassian.com") {
      throw new Error("Unexpected authorization endpoint");
    }
    const code = new Promise<string>(resolve=>{
      server.on("request",(req,res)=>{
        const url=new URL(req.url ?? "/",redirectUrl);
        const valid=req.method==="GET" && req.headers.host===`127.0.0.1:${address.port}` &&
          url.origin===new URL(redirectUrl).origin && url.pathname==="/callback" &&
          url.searchParams.get("state")===state;
        res.setHeader("Cache-Control","no-store");
        res.setHeader("Referrer-Policy","no-referrer");
        if (!valid) {res.writeHead(400).end("Invalid callback.");return;}
        const value=url.searchParams.get("code");
        res.end(value ? "Consent received. Return to the terminal." : "Consent not granted.");
        resolve(value ?? "");
      });
    });
    const tab=await page.context().newPage();
    console.log("Review read-only OAuth access for geekaadarshdev.atlassian.net in the new browser tab.");
    await tab.goto(login.toString(),{waitUntil:"commit"});
    let timer:NodeJS.Timeout|undefined;
    const authorizationCode=await Promise.race([code,new Promise<string>(resolve=>{
      timer=setTimeout(()=>resolve(""),300000);
    })]);
    clearTimeout(timer);
    await tab.close();
    if (!authorizationCode || await auth(provider,{...options,authorizationCode})!=="AUTHORIZED" || !tokens) {
      throw new Error("OAuth not completed");
    }
    return tokens;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function verifyMcp(page:Page,item:Item|undefined,result:(name:string,ok:boolean)=>void) {
  if (!await confirm("Register a read-only MCP OAuth client with Atlassian and open consent?")) {
    result("MCP OAuth skipped",false);
    return;
  }
  const tokens=await authorize(page);
  const client=new Client({name:"foundellect-development-checks",version:"1.0.0"});
  try {
    const transport=new StreamableHTTPClientTransport(endpoint,{
      requestInit:{headers:{Authorization:`Bearer ${tokens.access_token}`},redirect:"error"}
    });
    await client.connect(transport);
    const {tools}=await client.listTools();
    result("MCP OAuth, initialize and tools/list completed",true);
    for (const [name,field,target] of [
      ["get-project-health","projectKey","FTEST"],["get-issue-context","issueKey",item?.key]
    ] as const) {
      const matches=tools.filter(tool=>tool.name.replaceAll("_","-").endsWith(name) &&
        Object.hasOwn(tool.inputSchema.properties ?? {},field));
      if (matches.length!==1 || !item || !target) {
        result(`${name} discovery and FTEST comparison`,false);
        continue;
      }
      try {
        const response=await client.callTool({name:matches[0].name,arguments:{[field]:target}});
        const content=Array.isArray(response.content) ? response.content : [];
        const values:unknown[]=[response.structuredContent];
        for (const part of content) {
          if (part.type==="text") {
            try { values.push(JSON.parse(part.text)); } catch { /* Not a structured report. */ }
          }
        }
        if (response.isError || !values.some(v=>matchesToolResult(v,target,item))) throw new Error();
        result(`${name} matched Jira FTEST evidence`,true);
      } catch {
        result(`${name} matched Jira FTEST evidence`,false);
      }
    }
  } finally {
    await client.close();
  }
}
