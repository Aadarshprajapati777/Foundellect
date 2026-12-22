import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Page, type Frame } from "playwright-core";
import { z } from "zod";
import { confirmedComment } from "../../src/comment";
import { followUp } from "../../src/domain";
import { blocker, confirm, issue, launch, prepareTests, read, site, type Item } from "./ftest";
import { verifyMcp } from "./mcp";

const app = "c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c/4816c450-c4a0-428d-a610-22ae668bb06a";
const guided=process.argv.includes("--guided");

async function until<T>(check:()=>Promise<T|undefined>,seconds:number) {
  const deadline = Date.now()+seconds*1000;
  while (Date.now()<deadline) {
    const result = await check().catch(()=>undefined);
    if (result !== undefined) return result;
    await wait(1500);
  }
}

async function surface(page:Page,selector:string,seconds:number) {
  return until(async()=>{
    if (new URL(page.url()).origin!==site) return;
    for (const frame of page.frames()) {
      if (frame===page.mainFrame()) continue;
      if (await frame.locator("main header").filter({hasText:/^Foundellect$/}).isVisible()
          && await frame.locator(selector).first().isVisible()) return frame;
    }
  },seconds);
}

function result(label:string,ok:boolean) {
  const line=`${ok ? "PASS" : "PENDING"}: ${label}`;
  console.log(line);
  // Only static check labels. No Jira responses, credentials, prompts or browser traces.
  if (guided && existsSync("../../.tools")) {
    appendFileSync("../../.tools/live-checks.log",`${new Date().toISOString()} ${line}\n`);
  }
  if (!ok) process.exitCode=2;
}

async function reviewComment(page:Page,panel:Frame,item:Item) {
  if (!await confirm(`Prepare a private approval preview on ${item.key}? Only you can post in Jira.`)) return;
  const current=issue.parse(await read(page,`issue/${item.key}?fields=summary,status`));
  if (current.id!==item.id || current.fields.summary!==launch) throw new Error("Test issue changed");
  const user=z.object({accountId:z.string().min(1)}).parse(await read(page,"myself"));
  await panel.getByRole("button",{name:"Preview a follow-up",exact:true}).click();
  const preview=panel.locator("section").filter({hasText:`Post a comment on ${item.key}?`});
  const ready=await until(async()=>await preview.isVisible() || undefined,35);
  if (!ready || (await preview.locator("blockquote").innerText())!==followUp) {
    result("Approval preview matches the test issue and fixed text",false);
    return;
  }
  result("Approval preview matches the test issue and fixed text",true);
  console.log("Review in Jira. Choose Discard or explicitly Approve and post. Do not retry an uncertain result.");
  // The test never presses the approval button.
  const notice=await until(async()=>{
    const text=await panel.locator("main > [role=status]").innerText();
    return text && !text.includes("Working") ? text : undefined;
  },750);
  const receipt=notice?.match(/^Jira confirmed comment ([1-9]\d*) on (FTEST-\d+)\.$/);
  if (!receipt || receipt[2]!==item.key) {
    result("Jira comment receipt (discarded, expired or not confirmed)",false);
    return;
  }
  const posted=await read(page,`issue/${item.id}/comment/${receipt[1]}`);
  result("Independent Jira GET matched approved text, comment ID and current author",
    confirmedComment(posted,receipt[1],user.accountId,followUp));
}

async function verifyIssue(frame:Frame, item:z.infer<typeof issue>, dependency?:z.infer<typeof issue>) {
  const card=frame.locator("section").filter({has:frame.getByRole("heading",{name:launch,exact:true})});
  const content=await card.first().innerText({timeout:10000});
  const matches = content.includes(`${item.key} `) && content.includes(item.fields.status.name);
  result("Issue panel matches Jira key, summary and status",matches);
  const score=await frame.getByRole("progressbar",{name:"Execution evidence score"}).getAttribute("value",{timeout:5000});
  result("Issue panel rendered a bounded execution score",score!==null && /^\d+$/.test(score) && Number(score)<=100);
  const link=frame.getByRole("button").filter({hasText:blocker}).first();
  result("Issue evidence returned the expected blocker title and Jira ID",
    !!dependency && await link.isVisible() &&
    (await link.locator("..").innerText()).includes(`Jira ID ${dependency.id}`));
  result("Graph returned visible linked code changes",
    await frame.locator("summary").filter({hasText:/Related code changes \([1-9]\d* visible\)/}).isVisible());
  return matches;
}

async function inspectSite(page:Page):Promise<Item|undefined> {
  console.log("Sign in to Jira in the new window. Review any consent prompt yourself.");
  await page.goto(`${site}/jira/apps/${app}`,{waitUntil:"domcontentloaded"});
  const signedIn = await until(async()=>{
    if (page.isClosed() || !page.url().startsWith(`${site}/`)) return;
    if (z.object({accountId:z.string().min(1)}).safeParse(await read(page,"myself")).success) return true;
  },guided ? 900 : 300);
  result("Jira sign-in confirmed by /rest/api/3/myself",!!signedIn);
  if (!signedIn) throw new Error("Sign-in required");
  if (!page.url().startsWith(`${site}/jira/apps/${app}`)) {
    await page.goto(`${site}/jira/apps/${app}`,{waitUntil:"domcontentloaded"});
  }

  const home=await surface(page,".home .meta, .home .controls small",90);
  result("Global page rendered a completed Foundellect overview",!!home);
  if (guided) {
    try { await prepareTests(page); }
    catch {
      console.log("PENDING: FTEST setup stopped. Verify project identity, permissions and existing work before retrying.");
      process.exitCode=2;
    }
  }
  const project=z.object({key:z.literal("FTEST"),name:z.literal("Foundellect Integration Tests"),
    projectTypeKey:z.enum(["software","business"])})
    .safeParse(await read(page,"project/FTEST"));
  result("Jira returned accessible FTEST software or business project",project.success);
  if (!project.success) return;

  const query=new URLSearchParams({
    jql:'project = FTEST AND (summary ~ "\\"Website launch readiness\\"" OR summary ~ "\\"Payment integration blocker\\"")',
    fields:"summary,status",maxResults:"20"
  });
  const search=z.object({issues:z.array(issue),isLast:z.literal(true)}).safeParse(await read(page,`search/jql?${query}`));
  const matches=search.success ? search.data.issues : [];
  const launches=matches.filter(i=>i.fields.summary===launch);
  const blockers=matches.filter(i=>i.fields.summary===blocker);
  result("Unique FTEST launch issue",launches.length===1);
  result("Unique FTEST blocker issue",blockers.length===1);

  await page.goto(`${site}/jira/${project.data.projectTypeKey}/projects/FTEST/apps/${app}`,{waitUntil:"domcontentloaded"});
  const projectFrame=await surface(page,".eyebrow",60);
  result("Project page rendered FTEST open work",
    !!projectFrame && (await projectFrame.locator(".eyebrow").first().innerText()).includes("FTEST"));
  if (launches.length!==1) return;
  const item=launches[0];
  result("Project page shows the matching open issue",!!projectFrame &&
    await projectFrame.locator("button.row").filter({hasText:item.key}).filter({hasText:launch}).first().isVisible());
  console.log(`Open the Foundellect panel in ${item.key} if it is collapsed. No comment is posted automatically.`);
  await page.goto(`${site}/browse/${item.key}`,{waitUntil:"domcontentloaded"});
  const panel=await surface(page,"main section h2",120);
  result("Issue panel rendered",!!panel);
  if (panel) {
    const matches=await verifyIssue(panel,item,blockers.length===1 ? blockers[0] : undefined);
    if (!matches) return;
    if (guided && await confirm("Ask Founder Copilot the reviewed launch question in Rovo?")) {
      await panel.getByRole("button",{name:"Ask in Rovo",exact:true}).click();
      const opened=await until(async()=>await panel.getByText(/Continue in Rovo/).isVisible() || undefined,20);
      result("Rovo bridge acknowledged the chat request (not proof of tool execution)",!!opened);
      if (opened) result("Operator confirmed Founder Copilot tool execution and matching citations",
        await confirm("Only confirm if Founder Copilot ran Get issue context and cited the correct blocker and source."));
    }
    if (guided) await reviewComment(page,panel,item);
  }
  return item;
}

async function main() {
  const brave=process.argv.some(arg=>arg.toLowerCase()==="--browser=brave");
  const executablePath=brave ? [process.env.ProgramFiles,process.env["ProgramFiles(x86)"],process.env.LOCALAPPDATA]
    .flatMap(root=>root ? [join(root,"BraveSoftware","Brave-Browser","Application","brave.exe")] : [])
    .find(file=>existsSync(file)) : undefined;
  if (brave && !executablePath) {
    console.error("Brave was not found in a standard Windows installation folder.");
    process.exitCode=2;
    return;
  }
  const browser=await chromium.launch({headless:false,...(brave ? {executablePath} : {channel:"msedge"})});
  try {
    const page=await browser.newPage();
    const item=await inspectSite(page);
    if (guided) {
      try { await verifyMcp(page,item,result); }
      catch {
        result("MCP authorization and discovery",false);
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(()=>{
  console.error("PENDING: Browser check interrupted or Jira unavailable. No authenticated result inferred.");
  process.exitCode=2;
});
