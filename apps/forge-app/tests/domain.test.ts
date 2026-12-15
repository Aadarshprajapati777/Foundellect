import assert from "node:assert/strict";
import test from "node:test";
import { assess, issue, matchesReview, projectKey, target } from "../src/domain";
import { actionIdentity } from "../src/rovo/context";

test("a preview cannot silently switch to newer work or a reused key",()=>{
  const current = issue.parse({key:"WEB-1",id:"10",fields:{updated:"now",
    summary:"Release",status:{name:"Ready",statusCategory:{key:"new"}}}});
  const review = assess(current,"2026-12-16");
  assert.equal(matchesReview(review,current),true);
  for (const change of [{key:"WEB-2"},{id:"11"},{updated:"yesterday"}]) {
    assert.equal(matchesReview({...review,...change},current),false);
  }
});

test("Rovo needs a trusted actor and unambiguous installation site",()=>{
  const a = "73ed1161-60d4-4f88-bf91-fca09221e41d";
  const b = "5d4ac9de-0853-400b-906b-cf8e72af3dd2";
  const actor = {accountId:"person"};
  assert.equal(actionIdentity(actor,[{cloudId:a},{cloudId:a}]).cloudId,a);
  assert.throws(()=>actionIdentity(actor,[]));
  assert.throws(()=>actionIdentity({},[{cloudId:a}]));
  assert.throws(()=>actionIdentity(actor,[{cloudId:a},{cloudId:b}]));
  assert.throws(()=>actionIdentity({...actor,cloudId:b},[{cloudId:a}]));
});

test("Jira due dates are inclusive and completed work cannot be overdue", () => {
  const item = issue.parse({key:"WEB-3",id:"3",fields:{summary:"Publish", updated:"2026-12-15",
    duedate:"2026-12-15",status:{name:"Blocked",statusCategory:{key:"indeterminate"}}}});
  assert.deepEqual(assess(item,"2026-12-15").signals, ["Marked blocked"]);
  assert.deepEqual(assess(item,"2026-12-16").signals, ["Past due","Marked blocked"]);
  item.fields.status.statusCategory.key = "done";
  assert.deepEqual(assess(item,"2026-12-16").signals, []);
});

test("project tools accept a key, not a JQL expression or issue", () => {
  assert.equal(projectKey.parse(" web "), "WEB");
  assert.equal(target.parse("web-123"), "WEB-123");
  for (const value of ['WEB" OR project="OTHER', "WEB-2", "../path", "", 1, null]) {
    assert.equal(projectKey.safeParse(value).success, false);
  }
});
