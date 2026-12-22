import assert from "node:assert/strict";
import test from "node:test";
import { buildFounderReport, type Work } from "../src/domain";

const work = (overrides: Partial<Work> & Pick<Work,"key"|"id"|"title"|"updated"|"status">): Work => ({
  due: null, owner: undefined, priority: undefined, signals: [], ...overrides
});

test("founder report groups shipped/slipped/blocked/needs attention/on track from real work", () => {
  const open: Work[] = [
    work({key:"EO-1",id:"1",title:"Late",updated:"2026-12-10T00:00:00Z",status:"To Do",signals:["Past due"],due:"2026-12-01"}),
    work({key:"EO-2",id:"2",title:"Blocked",updated:"2026-12-10T00:00:00Z",status:"Blocked",signals:["Marked blocked"]}),
    work({key:"EO-3",id:"3",title:"Both",updated:"2026-12-10T00:00:00Z",status:"Blocked",signals:["Past due","Marked blocked"],due:"2026-12-01"}),
    work({key:"EO-4",id:"4",title:"Fine",updated:"2026-12-10T00:00:00Z",status:"In Progress"})
  ];
  const done: Work[] = [
    work({key:"EO-9",id:"9",title:"Done",updated:"2026-12-15T00:00:00Z",status:"Done"})
  ];
  const report = buildFounderReport("EO","weekly",open,done,false,"2026-12-16T00:00:00Z");
  assert.equal(report.window,"weekly");
  assert.equal(report.project,"EO");
  assert.deepEqual(report.shipped.map(w=>w.key),["EO-9"]);
  assert.deepEqual(report.slipped.map(w=>w.key),["EO-1","EO-3"]);
  assert.deepEqual(report.blocked.map(w=>w.key),["EO-2","EO-3"]);
  assert.deepEqual(report.needsAttention.map(w=>w.key),["EO-1","EO-3","EO-2"]);
  assert.deepEqual(report.onTrack.map(w=>w.key),["EO-4"]);
  assert.equal(report.inspected,5);
  assert.equal(report.more,false);
});
