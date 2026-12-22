import assert from "node:assert/strict";
import test from "node:test";
import { blockers, pullRequests } from "../src/teamwork-graph/blockers";
import { issueBlockers } from "../src/teamwork-graph/links";

const type = {inward:"is blocked by", outward:"blocks"};
const dependency = {id:"42",fields:{summary:"Approval",status:{name:"In review"}}};
const unexpected = async ():Promise<never> => {throw new Error("Unexpected hierarchy query");};

test("Copilot receives the exact blocker key and source independently of the numeric Jira ID", async()=>{
  const inwardIssue = {...dependency,id:"10970",key:"PROC-70",fields:{summary:"Monitor",status:{name:"Rejected"}}};
  const evidence = await issueBlockers("10963",[{type,inwardIssue}],unexpected);
  assert.deepEqual(evidence.items,[{id:"10970",key:"PROC-70",title:"Monitor",status:"Rejected",source:"Jira issue links"}]);
  const unknown = await issueBlockers("10963",[{type,inwardIssue:{...inwardIssue,key:"invalid"}}],unexpected);
  assert.equal(unknown.items[0].key,undefined);
  assert.equal(unknown.items[0].id,"10970");
});

test("Jira issue links bypass the unsupported IN filter and respect direction", async()=>{
  const link = {type,inwardIssue:dependency};
  const result = await issueBlockers("1",[link,link,
    {type,outwardIssue:{...dependency,id:"3"}},
    {type:{inward:"relates to",outward:"relates to"},inwardIssue:{...dependency,id:"4"}},
    {type:{inward:"blocks",outward:"Blocked by"},outwardIssue:{...dependency,id:"5"}}
  ],unexpected);
  assert.equal(result.source,"Jira issue links");
  assert.deepEqual(result.items.map(i=>i.id),["42","5"]);
  assert.equal(result.items[0].status,"In review");
  assert.equal(result.warning,undefined);
});

test("empty visible links need no Graph call", async()=>{
  assert.deepEqual(await issueBlockers("1",[],unexpected),{items:[],source:"Jira issue links"});
});

test("missing links and the live EO-5 Graph error never produce a permission diagnosis", async()=>{
  const result = await issueBlockers("1",undefined,()=>blockers(async()=>({
    status:200,ok:true,json:async()=>({data:null,errors:[
      {message:"An operation is not implemented: In evaluation not implemented yet"},
      {message:"The field at path '/graphStore/cypherQueryV2' was declared as a non null type"}
    ]})
  }),"site","1"));
  assert.match(result.warning!,/could not evaluate/);
  assert.doesNotMatch(result.warning!,/permission/i);
});

test("redacted Jira links retain visible blockers if Graph fails", async()=>{
  const result = await issueBlockers("1",[{type,inwardIssue:dependency},{type,inwardIssue:{id:"9"}}],
    async()=>({items:[],warning:"Graph unavailable"}));
  assert.deepEqual(result.items.map(i=>i.id),["42"]);
  assert.match(result.warning!,/Some Jira links/);
});

test("a broken or foreign edge cannot hide valid Graph evidence", async()=>{
  const result = await blockers(async()=>page(["ari:cloud:jira:other:issue/4",prefix+"2",prefix+"2"]),"site","1");
  assert.deepEqual(result.items.map(i=>i.id),["2"]);
  assert.match(result.warning!,/invalid/);
});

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

test("linked pull requests use the Jira issue ARI and preserve the external ID and title", async()=>{
  const node = {id:"external-pr-17",title:"Update project report"};
  const result = await pullRequests(async(query,vars)=>{
    assert.match(query,/jiraWorkItemLinkedExternalPullRequests/);
    assert.deepEqual(vars,{id:"ari:cloud:jira:site:issue/17129"});
    return {status:200,ok:true,json:async()=>({data:{
      jiraWorkItemLinkedExternalPullRequests:{edges:[{node}],pageInfo:{hasNextPage:false}}
    }})};
  },"site","17129");
  assert.deepEqual(result,{items:[node]});
});

test("Graph links retain review evidence but never forward signed URLs", async()=>{
  const node={id:"17",title:"Checkout",status:"OPEN",lastUpdatedAt:"2026-12-22T12:00:00Z",
    url:"https://bitbucket.org/acme/site/pull-requests/17?private=1",reviewers:[{approvalStatus:"NEEDSWORK"}]};
  const result=await pullRequests(async query=>{
    assert.match(query,/reviewers \{ approvalStatus \}/);
    return {status:200,ok:true,json:async()=>({data:{
      jiraWorkItemLinkedExternalPullRequests:{edges:[{node}],pageInfo:{hasNextPage:false}}
    }})};
  },"site","17");
  assert.equal(result.items[0].link?.kind,"Bitbucket");
  assert.equal(result.items[0].reviewers?.[0].approvalStatus,"NEEDSWORK");
  assert.ok(!JSON.stringify(result).includes("private="));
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
