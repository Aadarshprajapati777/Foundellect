import { setTimeout as wait } from "node:timers/promises";
import { chromium, type Page, type Frame } from "playwright-core";
import { z } from "zod";

const site = "https://geekaadarshdev.atlassian.net";
const app = "c85cbfe3-0d31-4c7c-b3bf-fc6090c4ab0c/4816c450-c4a0-428d-a610-22ae668bb06a";
const launch = "Website launch readiness";
const blocker = "Payment integration blocker";
const key = z.string().regex(/^FTEST-[1-9]\d*$/);
const issue = z.object({
  key, id:z.string().regex(/^\d+$/),
  fields:z.object({summary:z.string(),status:z.object({name:z.string()})})
});

// Use the browser's normal same-origin access. Never export its login state.
async function read(page:Page,path:string) {
  return page.evaluate(async ({site,path})=>{
    if (location.origin !== site) return null;
    const response = await fetch(`/rest/api/3/${path}`,{
      method:"GET",redirect:"error",headers:{Accept:"application/json"},
      signal:AbortSignal.timeout(10000)
    });
    return response.ok ? await response.json() as unknown : null;
  },{site,path});
}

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
  console.log(`${ok ? "PASS" : "PENDING"}: ${label}`);
  if (!ok) process.exitCode=2;
}

async function verifyIssue(frame:Frame, item:z.infer<typeof issue>, dependency?:z.infer<typeof issue>) {
  const card=frame.locator("section").filter({has:frame.getByRole("heading",{name:launch,exact:true})});
  const content=await card.first().innerText({timeout:10000});
  result("Issue panel matches Jira key, summary and status",
    content.includes(item.key) && content.includes(item.fields.status.name));
  const link=frame.getByRole("button",{name:blocker,exact:true});
  result("Graph returned the expected blocker title and Jira ID",
    !!dependency && await link.isVisible() &&
    (await link.locator("..").innerText()).includes(`Jira ID ${dependency.id}`));
  result("Graph returned visible linked code changes",
    await frame.locator("summary").filter({hasText:/Related code changes \([1-9]\d* visible\)/}).isVisible());
}

async function verify(page:Page) {
  console.log("Sign in to Jira in the new window. Review any consent prompt yourself.");
  await page.goto(`${site}/jira/apps/${app}`,{waitUntil:"domcontentloaded"});
  const signedIn = await until(async()=>{
    if (!page.url().startsWith(`${site}/jira/`)) return;
    if (z.object({accountId:z.string().min(1)}).safeParse(await read(page,"myself")).success) return true;
  },300);
  result("Jira sign-in confirmed by /rest/api/3/myself",!!signedIn);
  if (!signedIn) return;

  const home=await surface(page,".home .meta, .home .controls small",90);
  result("Global page rendered a completed Foundellect overview",!!home);
  const project=z.object({key:z.literal("FTEST"),projectTypeKey:z.enum(["software","business"])})
    .safeParse(await read(page,"project/FTEST"));
  result("Jira returned accessible FTEST software or business project",project.success);
  if (!project.success) return;

  const query=new URLSearchParams({
    jql:'project = FTEST AND (summary ~ "\\"Website launch readiness\\"" OR summary ~ "\\"Payment integration blocker\\"")',
    fields:"summary,status",maxResults:"20"
  });
  const search=z.object({issues:z.array(issue)}).safeParse(await read(page,`search/jql?${query}`));
  const matches=search.success ? search.data.issues : [];
  const launches=matches.filter(i=>i.fields.summary===launch);
  const blockers=matches.filter(i=>i.fields.summary===blocker);
  result("Unique FTEST launch issue",launches.length===1);
  result("Unique FTEST blocker issue",blockers.length===1);

  await page.goto(`${site}/jira/${project.data.projectTypeKey}/projects/FTEST/apps/${app}`,{waitUntil:"domcontentloaded"});
  const projectFrame=await surface(page,".eyebrow",60);
  result("Project page rendered FTEST open work",
    !!projectFrame && (await projectFrame.locator(".eyebrow").innerText()).includes("FTEST"));
  if (launches.length!==1) return;
  const item=launches[0];
  result("Project page shows the matching open issue",!!projectFrame &&
    await projectFrame.locator("button.row").filter({hasText:item.key}).filter({hasText:launch}).first().isVisible());
  console.log(`Open the Foundellect panel in ${item.key} if it is collapsed. Do not post a comment.`);
  await page.goto(`${site}/browse/${item.key}`,{waitUntil:"domcontentloaded"});
  const panel=await surface(page,"main section h2",120);
  result("Issue panel rendered",!!panel);
  if (panel) await verifyIssue(panel,item,blockers.length===1 ? blockers[0] : undefined);
}

async function main() {
  const browser=await chromium.launch({channel:"msedge",headless:false});
  try {
    const page=await browser.newPage();
    await verify(page);
  } finally {
    await browser.close();
  }
}

main().catch(()=>{
  console.error("PENDING: Browser check interrupted or Jira unavailable. No authenticated result inferred.");
  process.exitCode=2;
});
