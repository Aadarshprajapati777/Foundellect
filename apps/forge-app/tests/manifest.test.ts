import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";
import { questionFor } from "../static/Foundellect-ui/src/copilot";

const {app,modules,permissions,remotes} = parse(readFileSync("manifest.yml","utf8"));

test("the installation requests only the reviewed Jira and Graph scopes and remote",()=>{
  assert.deepEqual([...permissions.scopes].sort(),[
    "read:content:confluence","read:graph:issue-status:jira","read:graph:issue:jira",
    "read:graph:pull-request:external","read:jira-work","write:jira-work"
  ]);
  assert.deepEqual(permissions.external,{fetch:{backend:[{remote:"foundellect"}]}});
  assert.deepEqual(remotes,[{key:"foundellect",baseUrl:"${FOUNDELLECT_REMOTE}",
    operations:["compute","storage"],storage:{inScopeEUD:true}}]);
});

test("the development remote targets the registered Forge app",()=>{
  const example = readFileSync("../../.env.example","utf8");
  const id = /^ari:cloud:ecosystem::app\/([0-9a-f-]{36})$/.exec(app.id)?.[1];
  assert.ok(id);
  assert.equal(example.match(/^FORGE_APP_ID=(.+)$/m)?.[1],app.id);
  assert.equal(example.match(/^FORGE_ENVIRONMENT_ID=(.+)$/m)?.[1],
    `ari:cloud:ecosystem::environment/${id}/4816c450-c4a0-428d-a610-22ae668bb06a`);
});

test("the question opens this app's agent for the reviewed target",()=>{
  const {agentKey,agentName,prompt} = questionFor("WEB-1","Why is launch at risk?");
  const agent = modules["rovo:agent"].find((a:{key:string})=>a.key===agentKey);
  assert.equal(agent.name,agentName);
  assert.ok(agent.skills.includes("project-health-review"));
  assert.match(prompt,/issue WEB-1/);
  assert.match(questionFor("WEB","What is delayed?").prompt,/project WEB\./);
  assert.throws(()=>questionFor("WEB"," "));
  assert.throws(()=>questionFor("WEB","x".repeat(501)));
});

test("Rovo discovery metadata fits Atlassian's documented limits",()=>{
  const {tag,description,keywords} = app.rovo;
  assert.ok(tag.trim().length && tag.length <= 8);
  assert.ok(description.trim().length && description.length <= 100);
  assert.ok(keywords.length && keywords.every((s:string)=>s.trim()) && keywords.join("").length <= 50);
});

test("only read tools are exposed and skill dependencies match the manifest",()=>{
  const actions = modules.action.map((a:{key:string})=>a.key);
  assert.equal(modules["rovo:mcp"].length,1);
  assert.deepEqual(modules["rovo:mcp"][0].tools,["get-project-health","get-issue-context"]);
  for (const key of modules["rovo:mcp"][0].tools) {
    assert.equal(modules.action.find((a:{key:string})=>a.key===key)?.actionVerb,"GET");
  }
  for (const skill of modules["rovo:skill"]) {
    const file = readFileSync(`${skill.source.dir}/SKILL.md`,"utf8");
    const front = parse(file.split(/^---\r?$/m)[1]);
    assert.equal(front.name,skill.key);
    assert.ok(front.name.length <= 55);
    assert.deepEqual(front["allowed-tools"].split(/\s+/),skill.dependencies.tools);
    for (const key of skill.dependencies.tools) assert.ok(actions.includes(key));
  }
});
