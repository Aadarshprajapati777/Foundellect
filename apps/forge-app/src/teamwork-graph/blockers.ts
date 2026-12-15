import { z } from "zod";
import { issueId, type Blockers, type PullRequests } from "../domain";

const query = `query Foundellect_blockersV1($id: ID!, $after: String) {
  jiraWorkItemHierarchy(id: $id, kinds: [BLOCKED_BY], first: 20, after: $after) {
    edges { node { ... on JiraWorkItem { id title status { name } } } }
    pageInfo { hasNextPage endCursor }
  }
}`;
const pullQuery = `query Foundellect_pullRequestsV1($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 10) {
    edges { node { ... on ExternalPullRequest { id title } } }
    pageInfo { hasNextPage }
  }
}`;
const page = z.object({
  edges: z.array(z.object({ node: z.object({
    id: z.string(), title: z.string(), status: z.object({name:z.string()}).nullish()
  }) })),
  pageInfo: z.object({hasNextPage: z.boolean(), endCursor: z.string().nullable()})
});

type ReadGraph = (query:string, variables:{id:string;after?:string|null}) =>
  Promise<{status:number;ok:boolean;json():Promise<unknown>}>;
const envelope = z.object({
  data:z.record(z.string(),z.unknown()),
  errors:z.array(z.unknown()).nullish()
});
const limited = "Graph rate limit reached. Try again later.";

export async function pullRequests(read:ReadGraph, cloud:string, id:string): Promise<PullRequests> {
  try {
    const res = await read(pullQuery,{id:`ari:cloud:jira:${cloud}:issue/${id}`});
    if (res.status === 429) return {items:[],warning:limited};
    if (!res.ok) throw new Error();
    const body = envelope.parse(await res.json());
    const data = z.object({
      edges:z.array(z.object({node:z.object({id:z.string(),title:z.string()})})),
      pageInfo:z.object({hasNextPage:z.boolean()})
    }).parse(body.data.jiraWorkItemLinkedExternalPullRequests);
    const items = data.edges.map(edge=>edge.node);
    if (body.errors?.length) return {items,warning:"Some code changes are unavailable."};
    return data.pageInfo.hasNextPage ? {items,warning:"Showing the first 10 changes."} : {items};
  } catch {
    return {items:[],warning:"Code changes unavailable. Check connected tools and Graph permissions."};
  }
}

export async function blockers(read:ReadGraph, cloud: string, id: string): Promise<Blockers> {
  const prefix = `ari:cloud:jira:${cloud}:issue/`;
  const items: Blockers["items"] = [];
  let after: string | null = null;
  try {
    for (let n = 0; n < 2; n++) {
      const res = await read(query, { id: prefix + id, after });
      if (res.status === 429) return {items, warning: limited};
      if (!res.ok) throw new Error();
      const body = envelope.parse(await res.json());
      const data = page.parse(body.data?.jiraWorkItemHierarchy);
      for (const { node } of data.edges) {
        const number = node.id.slice(prefix.length);
        if (!node.id.startsWith(prefix)) throw new Error();
        items.push({ id: issueId.parse(number), title: node.title, status: node.status?.name });
      }
      if (body.errors?.length) throw new Error();
      if (!data.pageInfo.hasNextPage) return {items};
      after = data.pageInfo.endCursor;
      if (!after) throw new Error();
    }
    return {items, warning: "Only the first 40 relationships were checked."};
  } catch {
    return {items, warning: "Graph results incomplete. Check the connection and graph permissions."};
  }
}
