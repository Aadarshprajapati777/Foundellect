import { useEffect, useState } from "react";
import type { Overview } from "../../../src/overview";
import type { Work } from "../../../src/domain";
import { ApprovalHistory } from "./ApprovalHistory";
import { Ask } from "./Ask";
import { Brief } from "./Brief";
import { FounderReportCard } from "./FounderReport";
import { MemoryFacts } from "./MemoryFacts";
import { ReviewQueue } from "./ReviewQueue";
import { Workspace } from "./Workspace";
import { request } from "./bridge";

const views = {
  Dashboard:["Execution overview","M3 3h7v8H3z M14 3h7v5h-7z M3 15h7v6H3z M14 12h7v9h-7z"],
  Meetings:["Meeting capture","M3 6h12v12H3z M15 10l6-4v12l-6-4z"],
  Tasks:["Open tasks","M8 3h8v4H8z M8 5H4v16h16V5h-4 M8 13l3 3 5-6"],
  Approvals:["Approvals & reviews","M12 2l8 3v7q0 6-8 10-8-4-8-10V5z M8 12l3 3 5-6"],
  Team:["Team workload","M15 21v-2a6 5 0 0 0-12 0v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4q6 3 0 7 M18 15q4 1 4 6"],
  Reports:["Delivery reports","M4 20V9 M12 20V3 M20 20v-7"],
  "AI PM":["AI project manager","M10 3Q10 12 2 12Q10 12 10 21Q10 12 18 12Q10 12 10 3Z M19 2v6 M16 5h6"],
  Memory:["Company memory","M12 3L2 8l10 5 10-5z M2 12l10 5 10-5 M2 16l10 5 10-5"],
  Settings:["Workspace & connections","M4 7h6m4 0h6M4 17h10m4 0h2M10 4h4v6h-4zM14 14h4v6h-4z"]
} as const;
type Tab = keyof typeof views;
type Props = {review:(key:string)=>void;busy:boolean;notice:string};
const filters = ["All","Needs attention","Past due","Blocked","No owner"] as const;
type Filter = typeof filters[number];

function Icon({name}:{name:Tab}) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={views[name][1]}/></svg>;
}

function WorkList({items,review}:{items:Work[];review:Props["review"]}) {
  return <div className="workList">{items.map(w=>
    <button className="workLine" key={w.id} onClick={()=>review(w.key)}>
      <span className={w.signals.length ? "dot warn" : "dot"}/>
      <span><strong>{w.title}</strong><small>{w.key} &middot; {w.owner || "No owner shown"}{w.due && ` · Due ${w.due}`}</small></span>
      <span className={w.signals.length ? "chip warn" : "chip"}>{w.signals.join(" / ") || w.status}</span>
      <span aria-hidden="true">&rsaquo;</span>
    </button>)}</div>;
}

export function Home({review,busy,notice}:Props) {
  const [tab,setTab] = useState<Tab>("Dashboard");
  const [filter,setFilter] = useState<Filter>("All");
  const [pages,setPages] = useState([0]);
  const [reload,setReload] = useState(0);
  const [data,setData] = useState<Overview>();
  const [error,setError] = useState("");
  const [query,setQuery] = useState("");
  const [issue,setIssue] = useState("");
  const [resume,setResume] = useState(false);
  const [project,setProject] = useState("");
  const [search,setSearch] = useState("");
  const offset = pages.at(-1)!;
  useEffect(()=>{
    let current = true;
    setData(undefined);setError("");
    request<Overview>("overview",{startAt:offset}).then(result=>{
      if (!current) return;
      if ("error" in result) setError(result.error);
      else setData(result.data);
    }).catch(()=>{if (current) setError("Could not load Jira work. Check your access or retry.");});
    return ()=>{current=false;};
  },[offset,reload]);

  const work = data?.work ?? [];
  const delivery = data?.delivery;
  const projects = data?.projects ?? [];
  const scope = projects.find(p=>p.key===project)?.key || projects[0]?.key;
  const selected = work.find(w=>w.id===issue);
  const needsIssue = tab==="Meetings" || tab==="Approvals" || tab==="Memory";
  const people = new Map<string,Work[]>();
  for (const w of work) {
    const owner = w.owner || "No owner shown";
    people.set(owner,[...(people.get(owner) ?? []),w]);
  }
  const filtered = work.filter(w=>[w.title,w.key,w.owner,w.status].join(" ").toLowerCase().includes(search.trim().toLowerCase()) &&
    (filter==="All" || (filter==="Needs attention" && w.signals.length) || (filter==="No owner" && !w.owner)
      || (filter==="Blocked" && w.signals.includes("Open dependency"))
      || w.signals.includes(filter==="Blocked" ? "Marked blocked" : filter)));
  const stats:[string,number,Filter][] = [
    ["Open tasks",work.length,"All"],["Past due",delivery?.overdue ?? 0,"Past due"],
    ["Blocked",delivery?.blocked ?? 0,"Blocked"],["No owner shown",work.filter(w=>!w.owner).length,"No owner"]
  ];
  function navigate(next:Tab,f:Filter="All") {
    setResume(false);setFilter(f);setSearch("");setTab(next);
  }
  function open(key:string) { if (!busy) review(key); }
  const projectPicker = scope && <select aria-label="Jira project" value={scope} onChange={e=>setProject(e.target.value)}>
    {projects.map(p=><option key={p.key} value={p.key}>{p.name} ({p.key})</option>)}
  </select>;
  return <div className="shell">
    <aside>
      <header><img width="28" height="28" alt="" src="./mark.svg"/>Foundellect</header>
      <nav aria-label="Foundellect">{(Object.keys(views) as Tab[]).map(name=>
        <button key={name} aria-current={tab===name ? "page":undefined} onClick={()=>navigate(name)}>
          <Icon name={name}/>{name}
          {name==="Tasks" && !!delivery && <b>{work.length}</b>}
        </button>)}</nav>
    </aside>
    <div className="desk">
      <div className="topline">
        <span>Workspace &nbsp; / &nbsp; <strong>{tab}</strong></span>
        <form onSubmit={e=>{e.preventDefault();if(query.trim()) open(query.trim().toUpperCase());}}>
          <input aria-label="Jira project or issue key" placeholder="Project or issue key" maxLength={100}
            value={query} onChange={e=>setQuery(e.target.value)}/>
          <button disabled={busy || !query.trim()}>Review</button>
        </form>
      </div>
      <div className="home">
        <div className="heading">
          <div><div className="eyebrow">Foundellect / {tab}</div><h1>{views[tab][0]}</h1></div>
          {tab==="Dashboard" && <button className="mint" onClick={()=>navigate("Meetings")}>+ Add meeting notes</button>}
        </div>
        {busy && <p role="status">Opening Jira work...</p>}
        {!busy && notice && <p className="notice" role="alert">{notice}</p>}
        {error && <p className="notice" role="alert">{error} <button className="link" onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
        {!data && !error && <p role="status">Checking visible Jira projects...</p>}
        {data && <>
          <div className="controls sync">
            <small>Jira &middot; {projects.length} {projects.length===1 ? "project" : "projects"} on this page &middot; Checked {new Date(data.checked).toLocaleTimeString()}
              {delivery?.more && " · First 50 open tasks only"}</small>
            {tab!=="Settings" && !needsIssue && <button className="link" onClick={()=>setReload(n=>n+1)}>Refresh</button>}
          </div>
          {!delivery && <p className="notice">{projects.length ? "Open work unavailable. Try refreshing Jira." : "No visible Jira projects on this page."}</p>}
        </>}
        {tab==="Dashboard" && data && <>
          {delivery && <div className="metrics">{stats.map(([name,count,f])=>
            <button key={name} onClick={()=>navigate("Tasks",f)}>
              <span>{name}</span><strong className={count && (f==="Past due" || f==="Blocked") ? "warn":""}>{count}</strong>
            </button>)}</div>}
          {data.brief && <section className="pmStrip">
            <Icon name="AI PM"/>
            <div><div className="eyebrow">Next action</div><strong>{data.brief.next}</strong>
              <small>{data.brief.attention} with delivery risks &middot; {data.brief.unowned} without a visible owner
                {data.brief.partial && " · Partial work or dependency coverage"}</small></div>
            {data.brief.focus && <button className="mint" disabled={busy} onClick={()=>open(data.brief!.focus!)}>Review {data.brief.focus} &rarr;</button>}
          </section>}
          <div className="split">
            {delivery && <section className="panel">
              <div className="panelTitle"><h2>Needs attention</h2><button className="link" onClick={()=>navigate("Tasks","Needs attention")}>View all &rarr;</button></div>
              {!delivery.risks.length && <p>No overdue or blocked tasks in the work checked.</p>}
              <WorkList items={delivery.risks.slice(0,5)} review={open}/>
            </section>}
            <section className="panel"><h2>Projects</h2>
              {projects.map(p=><button className="projectLine" key={p.key} onClick={()=>open(p.key)}>
                <b>{p.key.slice(0,2)}</b><span>{p.name}<small>{p.key}</small></span><span>&rsaquo;</span>
              </button>)}
            </section>
          </div>
          <section className="pmStrip"><Icon name="AI PM"/><div><strong>Ask your AI project manager</strong>
            <small>Review blockers, deadlines and next steps with Rovo.</small></div>
            <button className="mint" onClick={()=>navigate("AI PM")}>Ask AI PM &rarr;</button></section>
          {delivery && <section className="panel"><div className="panelTitle"><h2>Recently updated open work</h2>
            <button className="link" onClick={()=>navigate("Tasks")}>All tasks &rarr;</button></div>
            <WorkList review={open} items={[...work].sort((a,b)=>Date.parse(b.updated)-Date.parse(a.updated)).slice(0,5)}/>
          </section>}
        </>}
        {tab==="Tasks" && delivery && <section className="panel">
          <div className="controls"><input aria-label="Find tasks" placeholder="Search title, key, owner or status" value={search} onChange={e=>setSearch(e.target.value)}/>
            <select aria-label="Task filter" value={filter} onChange={e=>setFilter(e.target.value as Filter)}>
              {filters.map(f=><option key={f}>{f}</option>)}</select></div>
          <WorkList items={filtered} review={open}/>{!filtered.length && <p>No matching open tasks.</p>}
        </section>}
        {tab==="Team" && delivery && <>
          <p>Visible open work grouped by Jira display name. This is not a capacity estimate.</p>
          {[...people].map(([name,items])=><section className="panel" key={name}><h2>{name} &middot; {items.length}</h2>
            <WorkList items={items} review={open}/></section>)}
        </>}
        {needsIssue && data && <>
          {tab==="Approvals" && delivery && <ReviewQueue work={work} offset={offset} resume={id=>{
            setIssue(id);setResume(true);setTab("Meetings");
          }}/>}
          <p>{tab==="Meetings" ? "Choose an issue to import meeting notes, request a recording bot or check in with its assignee. External actions require approval." :
            tab==="Approvals" ? "Review your comment and subtask approvals for a Jira issue." : "Find decisions and commitments attached to a Jira issue."}</p>
          <label>Choose the Jira issue for this work
            <select className="issuePick" value={selected?.id ?? ""} onChange={e=>{setResume(false);setIssue(e.target.value);}}>
              <option value="">Select an open task...</option>
              {work.map(w=><option key={w.id} value={w.id}>{w.key} / {w.title}</option>)}
            </select></label>
          {!work.length && <p>Use the key field above to review another issue directly.</p>}
          {selected && (tab==="Approvals" ? <ApprovalHistory key={selected.id} id={selected.id} review={open} expanded/> :
            <MemoryFacts key={selected.id+tab} capture={tab==="Meetings"} resume={resume} issueKey={selected.key} issueId={selected.id} updated={selected.updated} review={open}/>)}
        </>}
        {tab==="Reports" && scope && <>{projectPicker}<FounderReportCard key={scope} project={scope} review={open}/></>}
        {tab==="AI PM" && <>
          {scope && <>{projectPicker}<Ask key={scope} target={scope} disabled={busy}/></>}
          <Brief/>
        </>}
        {tab==="Settings" && <Workspace review={open}/>}
        {data && <div className="controls">
          {pages.length>1 && <button className="link" onClick={()=>setPages(p=>p.slice(0,-1))}>Previous projects</button>}
          {data.next!==null && <button className="link" onClick={()=>setPages([...pages,data.next!])}>Next projects</button>}
        </div>}
      </div>
    </div>
  </div>;
}
