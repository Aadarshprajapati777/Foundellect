import assert from "node:assert/strict";
import test from "node:test";
import { assess, issue } from "../src/domain";
import { projectPage, summarize } from "../src/overview";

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
