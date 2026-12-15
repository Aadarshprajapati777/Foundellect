import assert from "node:assert/strict";
import test from "node:test";
import { commentId, confirmedComment } from "../src/comment";

test("confirmation requires the exact Jira comment, author and approved text",()=>{
  const paragraph = {type:"paragraph",content:[{type:"text",text:"Approved follow-up"}]};
  const record = {id:"101",author:{accountId:"actor"},
    body:{type:"doc",version:1,content:[paragraph]}};
  const verify = (value:unknown)=>confirmedComment(value,"101","actor","Approved follow-up");
  assert.ok(verify(record));
  assert.ok(!verify({...record,id:"102"}));
  assert.ok(!verify({...record,author:{accountId:"other"}}));
  assert.ok(!verify({...record,body:{...record.body,content:[paragraph,paragraph]}}));
  assert.ok(!confirmedComment(record,"101","actor","Different text"));
  assert.ok(!commentId.safeParse("101/other").success);
});
