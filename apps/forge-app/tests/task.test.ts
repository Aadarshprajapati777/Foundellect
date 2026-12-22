import assert from "node:assert/strict";
import test from "node:test";
import { childWork, issue } from "../src/domain";
import { confirmedTask, preview, resolveOwner, taskFields, taskProposal } from "../src/task";

const plan = preview.parse({
  id:"094c43cf-df5c-44c1-85f2-431153d63943",fact_id:"b822ec40-ce25-427a-8d53-31c684e8a774",
  issue:"WEB-1",issue_id:"11",updated:"2026-12-22",type_id:"13",type_name:"Subtask",
  summary:"Check checkout",criteria:"Payment confirmation shows the order number."
});
const child = {key:"WEB-2",id:"12"};
const fields = {...taskFields(plan),creator:{accountId:"actor"},parent:{id:"11",key:"WEB-1"},
  issuetype:{id:"13",subtask:true}};

test("approval binds the exact Jira payload without retaining meeting text in audit storage",()=>{
  const proposal = taskProposal(plan);
  assert.ok(!JSON.stringify(proposal).includes(plan.summary));
  for (const field of ["criteria","summary","type_name"] as const) {
    assert.notEqual(taskProposal({...plan,[field]:"Changed"}).content_digest,proposal.content_digest);
  }
  assert.equal(taskFields(plan).project.key,"WEB");
  assert.equal(preview.safeParse({...plan,criteria:"  "}).success,false);
});

test("only exact parent, type, author, content and Jira receipt confirm a task",()=>{
  const raw = {...child,fields};
  assert.ok(confirmedTask(raw,child,plan,"actor"));
  assert.ok(!confirmedTask(raw,child,plan,"other"));
  assert.ok(!confirmedTask(raw,{...child,id:"13"},plan,"actor"));
  for (const change of [{summary:"changed"},{parent:{id:"22",key:"WEB-3"}},
    {description:null},{issuetype:{id:"13",subtask:false}}]) {
    assert.ok(!confirmedTask({...child,fields:{...fields,...change}},child,plan,"actor"));
  }
});

test("subtask completion uses Jira status category, not display name",()=>{
  const status = {name:"Released",statusCategory:{key:"done"}};
  assert.ok(childWork.parse({...child,fields:{...fields,status}}).done);
  assert.ok(!childWork.safeParse({...child,fields}).success);
});

test("assignment comes from the authenticated actor or current parent, never the transcript",()=>{
  const parent=issue.parse({id:"11",key:"WEB-1",fields:{summary:"Parent",updated:"now",
    status:{name:"Open",statusCategory:{key:"new"}}}});
  assert.equal(resolveOwner("parent",parent,"actor"),null);
  assert.equal(resolveOwner("self",parent,"actor")?.assignee,"actor");
  parent.fields.assignee={accountId:"owner",displayName:"Alex"};
  assert.deepEqual(resolveOwner("parent",parent,"actor"),{assignee:"owner",ownerLabel:"Alex"});
});

test("approved date and owner must match the Jira receipt and cannot be edited after preview",()=>{
  const planned=preview.parse({...plan,assignment:"self",assignee:"actor",ownerLabel:"You",due:"2027-01-02"});
  const raw={...child,fields:{...fields,...taskFields(planned),parent:fields.parent,issuetype:fields.issuetype}};
  assert.ok(confirmedTask(raw,child,planned,"actor"));
  for (const change of [{assignee:"other"},{due:"2027-01-03"}]) {
    const altered={...planned,...change};
    assert.notEqual(taskProposal(altered).content_digest,taskProposal(planned).content_digest);
    assert.ok(!confirmedTask(raw,child,altered,"actor"));
  }
  assert.ok(!preview.safeParse({...plan,due:"2027-02-30"}).success);
  assert.ok(!("assignee" in taskFields(plan)));
});
