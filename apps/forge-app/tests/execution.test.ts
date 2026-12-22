import assert from "node:assert/strict";
import test from "node:test";
import { execution, reference } from "../src/execution";

const work={key:"DEV-1",id:"1",status:"Open",updated:"2026-12-01",title:"Launch",signals:[]};
const checked="2026-12-22T00:00:00Z";

test("source buttons only open recognized product records and drop credentials in query strings",()=>{
  for (const [url,kind] of [
    ["https://bitbucket.org/acme/api/pull-requests/4","Bitbucket"],
    ["https://github.com/acme/api/pull/5","GitHub"],
    ["https://acme.atlassian.net/wiki/spaces/A/pages/321/Launch","Confluence"],
    ["https://acme.atlassian.net/servicedesk/customer/portal/1/HELP-2","Jira Service Management"]
  ]) assert.deepEqual(reference(url+"?private=1#fragment"),{url,kind});
  for (const url of ["javascript:alert(1)","https://github.com.example.org/a/b/pull/1",
    "https://a@github.com/a/b/pull/1","https://example.org/wiki/pages/viewpage.action?pageId=12"])
    assert.equal(reference(url),undefined);
});

test("missing code evidence stays unknown; a fresh merge contributes without proving delivery",()=>{
  const base=execution(work,{items:[]},{items:[],warning:"Access denied"},checked);
  assert.ok(base.unknown.includes("Access denied"));
  const merged=execution(work,{items:[]},{items:[{id:"1",title:"Launch",status:"MERGED",lastUpdatedAt:checked}]},checked);
  assert.equal(merged.score-base.score,20);
  assert.match(merged.meaning,/does not prove deployment/);
  const done=execution({...work,done:true,owner:"Sam",updated:checked},{items:[]},
    {items:[{id:"1",title:"Launch",status:"MERGED"}]},checked);
  assert.equal(done.score,100);
});
