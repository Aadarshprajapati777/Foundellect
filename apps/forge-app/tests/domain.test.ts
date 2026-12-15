import assert from "node:assert/strict";
import test from "node:test";
import { assess, issue, projectKey, target } from "../src/domain";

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
