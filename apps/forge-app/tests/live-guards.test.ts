import assert from "node:assert/strict";
import test from "node:test";
import { blocker, issue, launch, missingItems } from "./live/ftest";
import { matchesToolResult } from "./live/mcp";

const item = issue.parse({
  id:"100",key:"FTEST-1",fields:{summary:launch,status:{name:"Open"}}
});

test("the setup guard rejects other projects, unrelated work and duplicate names",()=>{
  assert.equal(issue.safeParse({...item,key:"WEB-1"}).success,false);
  assert.deepEqual(missingItems([item]),[blocker]);
  assert.deepEqual(missingItems([item,{...item,fields:{...item.fields,summary:blocker}}]),[]);
  assert.throws(()=>missingItems([item,item]));
  assert.throws(()=>missingItems([{...item,fields:{...item.fields,summary:"Other work"}}]));
});

test("MCP evidence needs the right target, issue ID, key, title and status",()=>{
  const report={target:"FTEST",checked:"2026-12-16T00:00:00Z",
    work:[{key:item.key,id:item.id,title:launch,status:"Open"}]};
  assert.equal(matchesToolResult(report,"FTEST",item),true);
  assert.equal(matchesToolResult(report,item.key,item),false);
  const scored={...report,target:item.key,execution:{score:45,possible:100,factors:[{points:20},{points:25}]}};
  assert.equal(matchesToolResult(scored,item.key,item),true);
  assert.equal(matchesToolResult({...scored,execution:{...scored.execution,score:90}},item.key,item),false);
  assert.equal(matchesToolResult({...report,work:[]},"FTEST",item),false);
  for (const change of [{id:"101"},{key:"FTEST-9"},{title:blocker},{status:"Done"}]) {
    assert.equal(matchesToolResult({...report,work:[{...report.work[0],...change}]},"FTEST",item),false);
  }
});
