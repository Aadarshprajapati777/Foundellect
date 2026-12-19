import assert from "node:assert/strict";
import test from "node:test";
import { blockers, pullRequests } from "../src/teamwork-graph/blockers";

const prefix = "ari:cloud:jira:site:issue/";
function page(ids:string[], cursor:string|null = null) {
  return {status:200,ok:true,json:async()=>({data:{jiraWorkItemHierarchy:{
    edges:ids.map(id=>({node:{id,summary:"Test dependency",status:{name:"In review"}}})),
    pageInfo:{hasNextPage:!!cursor,endCursor:cursor}
  }}})};
}

test("graph traversal uses same-site numeric IDs, cursor and BLOCKED_BY direction", async()=>{
  const cursors:(string|null|undefined)[] = [];
  const result = await blockers(async(query,variables)=>{
    assert.match(query,/kinds: \[BLOCKED_BY\]/);
    assert.equal(variables.id,prefix+"1");
    cursors.push(variables.after);
    return variables.after ? page([prefix+"3"]) : page([prefix+"2"],"next");
  },"site","1");
  assert.deepEqual(cursors,[null,"next"]);
  assert.deepEqual(result.items.map(i=>i.id),["2","3"]);
  assert.equal(result.warning,undefined);
});

test("cross-site nodes are not shown", async()=>{
  const result = await blockers(async()=>page(["ari:cloud:jira:other:issue/2"]),"site","1");
  assert.deepEqual(result.items,[]);
  assert.ok(result.warning);
});

test("partial evidence survives rate limiting", async()=>{
  const result = await blockers(async(_,v)=>v.after
    ? {...page([]),status:429,ok:false}
    : page([prefix+"2"],"more"),"site","1");
  assert.equal(result.items.length,1);
  assert.match(result.warning!,/temporarily unavailable|rate limit|try again/i);
});

test("empty Graph results stay distinct from missing or malformed responses", async()=>{
  const empty = await blockers(async()=>page([]),"site","1");
  assert.deepEqual(empty,{items:[]});
  const denied = await pullRequests(async()=>({...page([]),status:403,ok:false}),"site","1");
  assert.ok(denied.warning);
  const invalid = await pullRequests(async()=>page([]),"site","1");
  assert.ok(invalid.warning);
});

test("partial GraphQL errors keep valid blocker data and report partial status", async()=>{
  const result = await blockers(async()=>({
    status:200, ok:true,
    json:async()=>({
      data:{jiraWorkItemHierarchy:{
        edges:[{node:{id:prefix+"2",summary:"Test dependency",status:{name:"In review"}}}],
        pageInfo:{hasNextPage:false,endCursor:null}
      }},
      errors:[{message:"Some items were filtered", extensions:{code:"PARTIAL"}}]
    })
  }),"site","1");
  assert.deepEqual(result.items.map(i=>i.id),["2"]);
  assert.match(result.warning ?? "",/Some blocking relationships are unavailable/);
});

test("GraphQL permission errors return a permission warning without throwing", async()=>{
  const result = await blockers(async()=>({
    status:200, ok:true,
    json:async()=>({data:null, errors:[{message:"Forbidden", extensions:{code:"FORBIDDEN"}}]})
  }),"site","1");
  assert.deepEqual(result.items,[]);
  assert.match(result.warning ?? "",/permissions|access/i);
});

test("invalid GraphQL query errors are classified clearly", async()=>{
  const result = await pullRequests(async()=>({
    status:200, ok:true,
    json:async()=>({errors:[{message:"Cannot query field \"x\" on type Query"}]})
  }),"site","1");
  assert.deepEqual(result.items,[]);
  assert.match(result.warning ?? "",/query was not accepted/i);
});

test("network failures are reported as connection failures", async()=>{
  const result = await pullRequests(async()=>{ throw new Error("ETIMEDOUT network"); },"site","1");
  assert.deepEqual(result.items,[]);
  assert.match(result.warning ?? "",/connection failed/i);
});

test("missing linked code changes returns an empty successful result", async()=>{
  const result = await pullRequests(async()=>({
    status:200, ok:true,
    json:async()=>({data:{jiraWorkItemLinkedExternalPullRequests:{edges:[],pageInfo:{hasNextPage:false}}}})
  }),"site","1");
  assert.deepEqual(result,{items:[]});
});

test("transient Graph permission rate limits are treated as temporary unavailability", async()=>{
  const result = await blockers(async()=>({
    status:200, ok:true,
    json:async()=>({errors:[{message:"Permission checks are temporarily unavailable. Please retry after a short delay.", extensions:{code:"PERMISSION_RATE_LIMITED"}}]})
  }),"site","1");
  assert.deepEqual(result.items,[]);
  assert.match(result.warning ?? "",/temporarily unavailable|try again/i);
});
