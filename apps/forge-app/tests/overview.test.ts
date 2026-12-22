import assert from "node:assert/strict";
import test from "node:test";
import { assess, issue } from "../src/domain";
import { projectPage, summarize } from "../src/overview";
import { withDependencies } from "../src/teamwork-graph/links";

const page = projectPage.parse({startAt:10,isLast:false,values:[{key:"WEB",name:"Website"}]});

test("one late blocker appears once in attention and counts toward both indicators",()=>{
  const work = assess(issue.parse({key:"WEB-1",id:"1",fields:{
    summary:"Checkout",updated:"2026-11-01",duedate:"2026-11-02",
    status:{name:"Blocked",statusCategory:{key:"new"}}
  }}),"2026-12-16");
  const result = summarize(page,{work:[work],more:true});
  assert.equal(result.next,11);
  assert.deepEqual(result.work,[work]);
  assert.deepEqual(result.delivery,{inspected:1,more:true,risks:[work],blocked:1,overdue:1});
});

test("failed delivery queries never become a healthy zero",()=>{
  assert.equal(summarize(page,null).delivery,null);
  assert.deepEqual(summarize(page,null).work,[]);
  assert.equal(summarize({...page,isLast:true},{work:[],more:false}).next,null);
  assert.equal(summarize({...page,values:[]},null).next,null);
});

test("project, dashboard and agent distinguish open dependencies from old links",()=>{
  const work=assess(issue.parse({key:"WEB-1",id:"1",fields:{updated:"now",
    summary:"Launch",status:{name:"Ready",statusCategory:{key:"new"}}}}),"2026-12-22");
  const link=(key:string)=>({type:{inward:"is blocked by",outward:"blocks"},
    inwardIssue:{id:"2",key:"WEB-2",fields:{summary:"Payments",status:{name:"Custom",statusCategory:{key}}}}});
  const item=withDependencies(work,[link("indeterminate"),link("indeterminate")]);
  const result=summarize(page,{work:[item],more:false});
  assert.deepEqual(item.waitingOn,["WEB-2"]);
  assert.equal(result.delivery?.blocked,1);
  assert.match(result.brief!.next,/WEB-2.*WEB-1/);
  assert.equal(withDependencies(work,[link("done")]).signals.length,0);
  assert.equal(withDependencies(work,[link("unknown")]).linksIncomplete,true);
  assert.equal(withDependencies({...work,done:true},[link("new")]).signals.length,0);
});
