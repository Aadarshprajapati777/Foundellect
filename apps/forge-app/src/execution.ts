import type { Blockers, Development, PullRequests, Work } from "./domain";

export type Reference = {kind:"Confluence"|"Jira Service Management"|"GitHub"|"Bitbucket";url:string;
  title?:string;status?:string};

// Jira remote links are user-supplied. Only expose canonical product paths, never URL secrets.
export function reference(raw:unknown):Reference | undefined {
  if (typeof raw!=="string") return;
  let u:URL;
  try { u=new URL(raw); } catch { return; }
  if (u.protocol!=="https:" || u.username || u.password || u.port) return;
  const {hostname,pathname:path}=u;
  const link=(kind:Reference["kind"],suffix=""):Reference=>({kind,url:u.origin+path+suffix});
  if (hostname==="github.com" && /^\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/.test(path)) return link("GitHub");
  if (hostname==="bitbucket.org" && /^\/[\w.-]+\/[\w.-]+\/pull-requests\/\d+\/?$/.test(path)) return link("Bitbucket");
  if (!/^[a-z0-9-]+\.atlassian\.net$/.test(hostname)) return;
  if (/^\/wiki\/spaces\/[^/]+\/pages\/\d+(?:\/[^/]*)?$/.test(path)) return link("Confluence");
  const pageId=u.searchParams.get("pageId");
  if (path==="/wiki/pages/viewpage.action" && pageId && /^\d+$/.test(pageId)) return link("Confluence","?pageId="+pageId);
  if (/^\/servicedesk\/customer\/portal\/\d+\/[A-Z][A-Z0-9_]*-\d+\/?$/.test(path)) return link("Jira Service Management");
}

export function execution(work:Work, blockers:Blockers, changes:PullRequests, checked:string,
    development?:Development) {
  const factors:{label:string;points:number}[]=[];
  const unknown:string[]=[];
  function add(label:string,points:number) { factors.push({label,points}); }
  if (work.done) add("Jira status category Done",40);
  else if (work.signals.includes("Marked blocked")) add("Marked blocked in Jira",0);
  else add("Open, not marked blocked",20);
  if (work.owner) add("Visible owner",10);
  else unknown.push("Owner not shown");
  if (!work.done && work.due) add(work.signals.includes("Past due") ? "Past due" : "Within due date",
    work.signals.includes("Past due") ? 0 : 15);
  else if (!work.done) unknown.push("No due date shown");
  if (work.waitingOn?.length || blockers.items.some(i=>i.open)) add("Open Jira dependency",0);
  else if (work.linksIncomplete || blockers.warning || blockers.items.some(i=>i.open===undefined))
    unknown.push("Dependency status incomplete");
  else add("No open blockers visible",15);
  const timestamps=[work.updated,...changes.items.map(c=>c.lastUpdatedAt)].flatMap(value=>{
    const time=Date.parse(value ?? "");
    return Number.isFinite(time) && time<=Date.parse(checked) ? [time] : [];
  });
  if (timestamps.length) {
    const days=Math.floor((Date.parse(checked)-Math.max(...timestamps))/86400000);
    add(`Latest visible update ${days}d ago`,days<3 ? 10 : days<7 ? 5 : 0);
  } else unknown.push("No reliable update time");
  const merged=changes.items.some(c=>c.status==="MERGED") || development?.pulls.some(p=>p.merged);
  if (merged) add("Merged pull request visible",10);
  else if (changes.items.some(c=>c.status==="OPEN") || development?.pulls.length)
    add("Open pull request visible",5);
  else unknown.push("No open or merged pull request confirmed");
  if (changes.warning) unknown.push(changes.warning);
  if (development?.checks?.total) {
    const {failed,pending,total,passed}=development.checks;
    add(failed||pending ? `CI checks incomplete (${passed}/${total} passing)` : "CI checks passing",
      failed||pending ? 0 : 10);
  } else if (development?.configured) unknown.push("CI status not confirmed");
  if (development?.warning) unknown.push(development.warning);
  const possible=(work.done ? 85 : 100)+(development?.configured ? 10 : 0);
  return {score:Math.round(100*factors.reduce((total,f)=>total+f.points,0)/possible),possible,factors,unknown,
    meaning:"Evidence score, not percent complete. Unknowns earn no points and do not prove inactivity. A merge does not prove deployment."};
}
