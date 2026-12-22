import { z } from "zod";
import { issueId, issueKey, type Blockers, type PullRequests } from "../domain";
import { reference } from "../execution";

const query = `query Foundellect_blockersV1($id: ID!, $after: String) {
  jiraWorkItemHierarchy(id: $id, kinds: [BLOCKED_BY], first: 20, after: $after) {
    edges { node { ... on JiraWorkItem { id key summary status { name } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const pullQuery = `query Foundellect_pullRequestsV1($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
    edges { node { ... on ExternalPullRequest { id title status lastUpdatedAt url reviewers { approvalStatus } } } }
    pageInfo { hasNextPage }
  }
}`;
const page = z.object({
  edges: z.array(z.unknown()),
  pageInfo: z.object({hasNextPage: z.boolean(), endCursor: z.string().nullish()})
});
const blockerEdge = z.object({node:z.object({
  id:z.string(), key:issueKey.optional().catch(undefined), summary:z.string().trim().min(1), status:z.object({name:z.string()}).nullish()
})});
const pullPage = z.object({
  edges: z.array(z.object({ node: z.object({ id:z.string(),title:z.string().nullish(),status:z.string().nullish(),
    lastUpdatedAt:z.string().nullish(),url:z.string().nullish(),
    reviewers:z.array(z.object({approvalStatus:z.string().nullish()})).nullish() }) })),
  pageInfo: z.object({hasNextPage: z.boolean()})
});

type ReadGraph = (query:string, variables:{id:string;after?:string|null}) =>
  Promise<{status:number;ok:boolean;json():Promise<unknown>}>;
type GraphContext = {operation?:string; target?:string; invocationId?:string};
type GraphError = {message?:unknown; extensions?:{code?:unknown; statusCode?:unknown}};
const envelope = z.object({
  data: z.record(z.string(), z.unknown()).nullish(),
  errors: z.array(z.unknown()).nullish()
});
const limited = "Teamwork Graph is temporarily unavailable. Try again shortly.";

function asErrors(value:unknown[]):GraphError[] {
  return value.flatMap(item => item && typeof item === "object" ? [item as GraphError] : []);
}

function sanitizeErrors(errors:GraphError[]) {
  return errors.slice(0, 3).map(error => {
    const message = typeof error.message === "string" ? error.message.slice(0, 200) : "GraphQL error";
    const code = typeof error.extensions?.code === "string" ? error.extensions.code.slice(0, 80) : undefined;
    return {message, ...(code ? {code} : {})};
  });
}

function classify(status:number|undefined, errors:GraphError[], thrown?:unknown) {
  const text = errors.map(error => String(error.message ?? "")).join(" ").toLowerCase();
  const codes = errors.map(error => String(error.extensions?.code ?? "").toLowerCase()).join(" ");
  const thrownText = String(thrown instanceof Error ? thrown.message : thrown ?? "").toLowerCase();
  if (/in evaluation not implemented|operation is not implemented/.test(text)) return "unsupported" as const;
  if (status === 429 || errors.some(e=>Number(e.extensions?.statusCode)===429) ||
      /rate limit|temporarily unavailable|try again/.test(text+" "+thrownText) || /rate_limit|rate_limited|temporarily_unavailable/.test(codes)) {
    return "rate_limit" as const;
  }
  if (status === 401 || status === 403 || errors.some(e=>[401,403].includes(Number(e.extensions?.statusCode))) ||
      /permission|forbidden|unauthori[sz]ed|scope|access[ _]denied/.test([text,codes,thrownText].join(" "))) {
    return "permission" as const;
  }
  if (status === 400 || /cannot query field|validation|syntax|variable|parse|unknown argument/.test(text+" "+codes)) {
    return "invalid_query" as const;
  }
  if (/timeout|timed out|network|econn|enotfound|abort/.test(thrownText)) return "network" as const;
  return "unavailable" as const;
}

function warningFor(category:ReturnType<typeof classify> | "invalid_response", subject:string, partial:boolean) {
  if (category === "unsupported") return `Teamwork Graph could not evaluate the query for ${subject}. Check the links directly in Jira.`;
  if (category === "rate_limit") return limited;
  if (category === "permission") {
    return partial ? `Some ${subject} are unavailable because Graph permissions or access are limited.`
      : `${subject[0].toUpperCase()}${subject.slice(1)} unavailable. Check Teamwork Graph permissions and app access.`;
  }
  if (category === "invalid_query") {
    return partial ? `Some ${subject} are unavailable because the Teamwork Graph query was not accepted.`
      : `${subject[0].toUpperCase()}${subject.slice(1)} unavailable because the Teamwork Graph query was not accepted.`;
  }
  if (category === "network") {
    return partial ? `Some ${subject} are unavailable because the Teamwork Graph connection failed.`
      : `${subject[0].toUpperCase()}${subject.slice(1)} unavailable because the Teamwork Graph connection failed.`;
  }
  if (category === "invalid_response") {
    return partial ? `Some ${subject} are unavailable because the Teamwork Graph response was invalid.`
      : `${subject[0].toUpperCase()}${subject.slice(1)} unavailable because the Teamwork Graph response was invalid.`;
  }
  return partial ? `Some ${subject} are unavailable.` : `${subject[0].toUpperCase()}${subject.slice(1)} unavailable. Check Teamwork Graph connection and permissions.`;
}

function logGraph(event:Record<string,unknown>) {
  console.info(JSON.stringify({source:"teamwork-graph", ...event}));
}

async function readBody(res:{json():Promise<unknown>}) {
  try { return await res.json(); } catch { return undefined; }
}

export async function pullRequests(read:ReadGraph, cloud:string, id:string, context:GraphContext = {}): Promise<PullRequests> {
  const started = Date.now();
  const queryName = "jiraWorkItemLinkedExternalPullRequests";
  try {
    const res = await read(pullQuery,{id:`ari:cloud:jira:${cloud}:issue/${id}`});
    if (res.status === 429) {
      logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
        httpStatus:res.status, resultCount:0, partial:false, errorCategory:"rate_limit", durationMs:Date.now()-started});
      return {items:[],warning:limited};
    }
    if (!res.ok) {
      const category = classify(res.status, [], undefined);
      logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
        httpStatus:res.status, resultCount:0, partial:false, errorCategory:category, durationMs:Date.now()-started});
      return {items:[],warning:warningFor(category,"linked code changes",false)};
    }
    const body = envelope.safeParse(await readBody(res));
    if (!body.success) {
      logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
        httpStatus:res.status, resultCount:0, partial:false, errorCategory:"invalid_response", durationMs:Date.now()-started});
      return {items:[],warning:"Code changes unavailable because the Teamwork Graph response was invalid."};
    }
    const errors = asErrors(body.data.errors ?? []);
    const parsed = pullPage.safeParse(body.data.data?.[queryName]);
    const items = parsed.success ? parsed.data.edges.map(({node:{url,title,...node}})=>{
      const link=reference(url);
      return {...node,title:title || "Untitled pull request",...(link ? {link} : {})};
    }) : [];
    if (errors.length || !parsed.success) {
      const category = errors.length ? classify(res.status, errors) : "invalid_response";
      logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
        httpStatus:res.status, graphErrors:sanitizeErrors(errors), resultCount:items.length,
        partial:parsed.success && items.length > 0, errorCategory:category, durationMs:Date.now()-started});
      if (!parsed.success || !items.length) return {items:[],warning:warningFor(category,"linked code changes",false)};
      return {items,warning:warningFor(category,"linked code changes",true)};
    }
    logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
      httpStatus:res.status, resultCount:items.length, partial:false, durationMs:Date.now()-started});
    return parsed.data.pageInfo.hasNextPage ? {items,warning:"Showing the first 10 changes."} : {items};
  } catch (error) {
    const category = classify(undefined, [], error);
    logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
      resultCount:0, partial:false, errorCategory:category, durationMs:Date.now()-started,
      error: String(error instanceof Error ? error.message : error).slice(0, 200)});
    return {items:[],warning:warningFor(category,"linked code changes",false)};
  }
}

export async function blockers(read:ReadGraph, cloud: string, id: string, context:GraphContext = {}): Promise<Blockers> {
  const prefix = `ari:cloud:jira:${cloud}:issue/`;
  const items: Blockers["items"] = [];
  let after: string | null = null;
  const started = Date.now();
  const queryName = "jiraWorkItemHierarchy";
  try {
    for (let n = 0; n < 2; n++) {
      const res = await read(query, { id: prefix + id, after });
      if (res.status === 429) {
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, resultCount:items.length, partial:items.length>0, errorCategory:"rate_limit", durationMs:Date.now()-started});
        return {items, warning: limited};
      }
      if (!res.ok) {
        const category = classify(res.status, [], undefined);
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, resultCount:items.length, partial:items.length>0, errorCategory:category, durationMs:Date.now()-started});
        return {items, warning: warningFor(category,"blocking relationships",items.length>0)};
      }
      const body = envelope.safeParse(await readBody(res));
      if (!body.success) {
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, resultCount:items.length, partial:items.length>0, errorCategory:"invalid_response", durationMs:Date.now()-started});
        return {items, warning: items.length ? "Some blocking relationships are unavailable because the Teamwork Graph response was invalid."
          : "Blocking relationships unavailable because the Teamwork Graph response was invalid."};
      }
      const errors = asErrors(body.data.errors ?? []);
      const parsed = page.safeParse(body.data.data?.[queryName]);
      if (!parsed.success) {
        const category = errors.length ? classify(res.status, errors) : "invalid_response";
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, graphErrors:sanitizeErrors(errors), resultCount:items.length,
          partial:items.length>0, errorCategory:category, durationMs:Date.now()-started});
        return {items, warning: warningFor(category,"blocking relationships",items.length>0)};
      }
      let invalid = false;
      for (const edge of parsed.data.edges) {
        const parsedEdge = blockerEdge.safeParse(edge);
        if (!parsedEdge.success) { invalid=true; continue; }
        const {node} = parsedEdge.data;
        const number = node.id.slice(prefix.length);
        if (!node.id.startsWith(prefix) || !issueId.safeParse(number).success || number === id) {
          invalid=true;
          continue;
        }
        if (!items.some(item=>item.id===number)) items.push({ id:number, key:node.key, title:node.summary, status:node.status?.name, source:"Teamwork Graph" });
      }
      if (errors.length || invalid) {
        const category = errors.length ? classify(res.status, errors) : "invalid_response";
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, graphErrors:sanitizeErrors(errors), resultCount:items.length,
          partial:items.length>0, errorCategory:category, durationMs:Date.now()-started});
        return {items, warning: warningFor(category,"blocking relationships",items.length>0)};
      }
      if (!parsed.data.pageInfo.hasNextPage) {
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, resultCount:items.length, partial:false, durationMs:Date.now()-started});
        return {items};
      }
      after = parsed.data.pageInfo.endCursor ?? null;
      if (!after) {
        logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
          httpStatus:res.status, resultCount:items.length, partial:items.length>0, errorCategory:"invalid_response", durationMs:Date.now()-started});
        return {items, warning: "Some blocking relationships are unavailable because pagination was incomplete."};
      }
    }
    logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
      httpStatus:200, resultCount:items.length, partial:items.length>0, warning:"page_limit", durationMs:Date.now()-started});
    return {items, warning: "Only the first 40 relationships were checked."};
  } catch (error) {
    const category = classify(undefined, [], error);
    logGraph({operation:context.operation, query:queryName, invocationId:context.invocationId, target:context.target,
      resultCount:items.length, partial:items.length>0, errorCategory:category, durationMs:Date.now()-started,
      error: String(error instanceof Error ? error.message : error).slice(0, 200)});
    return {items, warning: warningFor(category,"blocking relationships",items.length>0)};
  }
}
