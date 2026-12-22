import assert from "node:assert/strict";
import test from "node:test";
import { withDeadline } from "../static/Foundellect-ui/src/deadline";

test("a stalled Jira read stops waiting without starting another request",async()=>{
  let attempts=0;
  const stalled = new Promise<void>(()=>{attempts++;});
  await assert.rejects(withDeadline(stalled,5),/did not respond/);
  assert.equal(attempts,1);
});

test("Jira responses and errors pass through before the deadline",async()=>{
  assert.equal(await withDeadline(Promise.resolve("ok"),100),"ok");
  await assert.rejects(withDeadline(Promise.reject(new Error("denied")),100),/denied/);
});
