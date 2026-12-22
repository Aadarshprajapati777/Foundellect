import Button from "@atlaskit/button/new";
import { router, view } from "@forge/bridge";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Preview, Report, Work } from "../../../src/domain";
import { Ask } from "./Ask";
import { Home } from "./Home";
import { ApprovalHistory } from "./ApprovalHistory";
import { Decisions } from "./Decisions";
import { FounderReportCard } from "./FounderReport";
import { MemoryFacts } from "./MemoryFacts";
import { request } from "./bridge";
import { withDeadline } from "./deadline";
import "./style.css";
import "./studio.css";

const time = (iso:string) => new Date(iso).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
const outcomes:Record<string,string> = {
  expired:"This review expired or the work changed. Refresh before preparing a new comment.",
  rejected:"Discarded. No comment was posted.",
  succeeded:"Comment posted in Jira.",
  failed:"Jira declined the comment. Check your permissions.",
  uncertain:"The result is unconfirmed. Check Jira before trying again."
};

function Source({work}:{work:Work}) {
  return <button className="link" onClick={() => router.open(`/browse/${work.key}`)}>
    {work.key} ↗
  </button>;
}

function App() {
  const [key,setKey] = useState("");
  const [report,setReport] = useState<Report>();
  const [preview,setPreview] = useState<Preview>();
  const [busy,setBusy] = useState(true);
  const [notice,setNotice] = useState("");
  const [project,setProject] = useState("");
  const [connected,setConnected] = useState(false);
  const [globalPage,setGlobalPage] = useState(false);

  async function run<T>(name:string, payload:Record<string,unknown>, apply:(data:T)=>void) {
    setBusy(true);
    setNotice("");
    try {
      const result = await request<T>(name,payload);
      if ("error" in result) setNotice(result.error);
      else apply(result.data);
    } catch {
      setNotice(name === "decide" ? outcomes.uncertain : "Connection lost. Reopen Foundellect in Jira.");
    } finally {
      setBusy(false);
    }
  }

  function review(value:string) {
    setReport(undefined);
    setKey(value);
    return run<Report>("inspect",{key:value},data => {
      setReport(data);
      setKey(data.target);
      setProject(data.target.split("-")[0]);
    });
  }

  useEffect(() => {
    async function start() {
      try {
        if (window.parent === window) throw new Error();
        const {extension} = await withDeadline(view.getContext(),15000);
        const initial = extension.issue?.key ?? extension.project?.key;
        setConnected(true);
        if (extension.project?.key) setProject(extension.project.key);
        if (initial) return review(initial);
        setGlobalPage(true);
        setBusy(false);
      } catch {
        setBusy(false);
        setNotice("Could not connect to Jira. Open Foundellect from Jira's Apps menu and check for a consent prompt.");
      }
    }
    void start();
  },[]);

  function decide(action:"approve"|"reject") {
    const request = {...preview,action};
    setPreview(undefined);
    void run<{status:string;comment_id?:string}>("decide",request,({status,comment_id}) =>
      setNotice(status === "succeeded" && comment_id
        ? `Jira confirmed comment ${comment_id} on ${request.issue}.`
        : outcomes[status] ?? outcomes.uncertain));
  }

  const work = report?.work[0];
  const locked = busy || !!preview;
  return <>
  {globalPage && <main hidden={!!report} className="studio">
    <Home review={review} busy={busy} notice={notice}/>
  </main>}
  {(!globalPage || report) && <main className={globalPage ? "studio detail" : undefined}>
    <header><img width="32" height="32" alt="" src="./mark.svg"/>Foundellect</header>
    {globalPage && report && <button className="link" disabled={locked} onClick={()=>{
      setKey(""); setReport(undefined); setNotice(""); setProject("");
    }}>&larr; Founder home</button>}
    <h1>Delivery review</h1>
    {connected && <form onSubmit={event => {event.preventDefault(); if (!locked) void review(key)}}>
      <label htmlFor="key">Jira project or issue key</label>
      <div className="controls">
        <input id="key" required maxLength={100} disabled={locked} value={key}
          placeholder="Enter a key" onChange={event => setKey(event.target.value.toUpperCase())}/>
        <Button type="submit" appearance="primary" isDisabled={locked || !key.trim()}>Review</Button>
      </div>
    </form>}
    <div role="status">{busy ? "Working..." : notice && <p className="notice">{notice}</p>}</div>
    {!busy && !connected && <Button onClick={()=>window.location.reload()}>Reload Foundellect</Button>}
    {report && <>
      <Ask target={report.target} disabled={locked}/>
      <div className="meta">Jira &middot; Checked {time(report.checked)}</div>
      {!report.graph ? <>
        <section>
          <div className="eyebrow">{report.target} / Open work</div>
          <h2>{report.work.filter(w=>w.signals.length).length} of {report.work.length} need attention</h2>
          <p>Checks past due dates (UTC), Blocked status and visible open Jira dependencies.</p>
          {report.brief && <p>{report.brief.next} {report.brief.partial && "Coverage is partial."}</p>}
          {report.more && <strong>Limited to the first page of visible work.</strong>}
          {!work && <p>No open work visible. Check your project access.</p>}
        </section>
        {report.work.map(w => <button className="row" key={w.id} disabled={locked} onClick={()=>review(w.key)}>
          <small>{w.key} &middot; {w.status}</small>
          <strong>{w.title}</strong>
          {w.signals.length > 0 && <span>{w.signals.join(" / ")}</span>}
        </button>)}
        <FounderReportCard project={report.target} review={review}/>
      </> : work && <>
        {project && <button className="link" disabled={locked} onClick={()=>review(project)}>View {project} project</button>}
        <section>
          <Source work={work}/>
          <h2>{work.title}</h2>
          <p>{work.status} &middot; {work.owner ?? "No owner shown"} &middot; {work.due ? `Due ${work.due}` : "No due date shown"}</p>
          {work.signals.length > 0 && <strong className="risk">{work.signals.join(" / ")}</strong>}
          <details><summary>Jira evidence</summary>
            <p>Updated {time(work.updated)}. Priority: {work.priority ?? "Unknown"}. Due dates checked in UTC.</p>
          </details>
        </section>
        {report.execution && <section>
          <div className="eyebrow">Execution evidence</div>
          <h2>{report.execution.score} / 100</h2>
          <progress aria-label="Execution evidence score" max={100} value={report.execution.score}/>
          <p>{report.execution.meaning}</p>
          <details><summary>Score breakdown &middot; {report.execution.possible} possible points</summary>
            {report.execution.factors.map(f=><p key={f.label}>+{f.points} &middot; {f.label}</p>)}
            {report.execution.unknown.map(reason=><p key={reason}>Unknown &middot; {reason}</p>)}
          </details>
        </section>}
        {!!report.children?.length && <section>
          <div className="eyebrow">Delivery progress</div>
          <h3>{report.children.filter(item=>item.done).length} of {report.children.length} visible subtasks done</h3>
          {report.children.map(item=><button className="row" key={item.id} disabled={locked} onClick={()=>review(item.key)}>
            <small>{item.key} &middot; {item.status}</small><strong>{item.title}</strong>
          </button>)}
        </section>}
        <h3>What could hold this up?</h3>
        <div className="meta">{report.graph.source ?? "Teamwork Graph"} &middot; Linked as blocking {work.key}</div>
        {report.graph.source && !report.graph.items.length &&
          <p>No visible Jira links labeled “blocked by”. Other dependencies may exist.</p>}
        {report.graph.warning && <p className="notice">{report.graph.warning}</p>}
        {!report.graph.source && !report.graph.items.length && !report.graph.warning &&
          <p>No visible blocking links. Some relationships may be hidden by permissions.</p>}
        {report.graph.items.map(item => <p key={item.id}>
            <button className="link" disabled={locked} onClick={()=>review(item.id)}>{item.key && item.key+" · "}{item.title}</button>
          {" "}&middot; {item.status ?? "Status unknown"} (Jira ID {item.id})
          {item.open===true ? " · Open dependency" : item.open===false ? " · Done category" : " · Verify impact"}
        </p>)}
        {report.requests && (!!report.requests.items.length || report.requests.warning) && <section>
          <div className="eyebrow">Jira Service Management</div>
          <h3>Linked service work</h3>
          {report.requests.warning && <p>{report.requests.warning}</p>}
          {report.requests.items.map(item=><p key={item.key}>
            <button className="link" disabled={locked} onClick={()=>review(item.key)}>{item.key}</button>
            {" "}&middot; {item.status}
          </p>)}
        </section>}
        {report.references && (!!report.references.items.length || report.references.warning) && <section>
          <div className="eyebrow">Linked sources in Jira</div>
          <p>These are references, not verified page contents or release evidence.</p>
          {report.references.warning && <p>{report.references.warning}</p>}
          {report.references.items.map(ref=><p key={ref.url}>
            <button className="link" onClick={()=>router.open(ref.url)}>{ref.kind} &middot; {ref.title || ref.url}</button>
            {ref.status && <small> ({ref.status})</small>}
          </p>)}
        </section>}
        {report.changes && <details open={!!report.changes.items.length}>
          <summary>Related code changes ({report.changes.items.length} visible)</summary>
          {report.changes.items.length > 0 && <p>Teamwork Graph links these changes to {work.key}. Release status is not verified.</p>}
          {!report.changes.items.length && !report.changes.warning && <p>No linked pull requests visible in Teamwork Graph.</p>}
          {report.changes.warning && <p className="notice">{report.changes.warning}</p>}
          {report.changes.items.map(change => <p key={change.id}>
            {change.link ? <button className="link" onClick={()=>router.open(change.link!.url)}>{change.link.kind} / {change.title}</button> : change.title}
            <small>{change.status || "Status unavailable"} {change.lastUpdatedAt && ` / Updated ${time(change.lastUpdatedAt)}`}</small>
            {!!change.reviewers?.length && <small>Reviews: {change.reviewers.map(r=>r.approvalStatus || "Unknown").join(", ")}</small>}
            <small>{change.id}</small>
          </p>)}
        </details>}
        {report.development?.configured && <section>
          <div className="eyebrow">Development activity</div>
          {report.development.warning && <p className="notice">{report.development.warning}</p>}
          {report.development.pulls.map(p => <p key={p.number}>
            <button className="link" onClick={()=>router.open(p.url)}>#{p.number} {p.title}</button>
            {" "}&middot; {p.merged ? "Merged" : p.state} {p.updated && `/ Updated ${time(p.updated)}`}
          </p>)}
          {report.development.commits.map(c => <p key={c.url}>
            <button className="link" onClick={()=>router.open(c.url)}>{c.sha}</button> {c.message}
          </p>)}
          {!!report.development.checks?.total && <p>
            CI &middot; {report.development.checks.passed}/{report.development.checks.total} passing
            {report.development.checks.failed ? `, ${report.development.checks.failed} failed` : ""}
            {report.development.checks.pending ? `, ${report.development.checks.pending} pending` : ""}
          </p>}
        </section>}
        <h3>Suggested next step</h3>
        <p>{report.recommendation}</p>
        {preview ? <section>
          <h3>Post a comment on {preview.issue}?</h3>
          <blockquote>{preview.comment}</blockquote>
          <p>Posted as you, visible to people with access to this issue. Requires Add comments. Review expires in 10 minutes.</p>
          <div className="controls">
            <Button appearance="primary" onClick={()=>decide("approve")}>Approve and post</Button>
            <Button onClick={()=>decide("reject")}>Discard</Button>
          </div>
        </section> : <Button isDisabled={busy} onClick={()=>run<Preview>("prepare",
          {key:work.key,id:work.id,updated:work.updated,requestId:crypto.randomUUID()},setPreview)}>Preview a follow-up</Button>}
        <ApprovalHistory key={"audit-"+work.id} id={work.id} review={review}/>
        <Decisions key={work.id} work={work}/>
        <MemoryFacts key={work.id+work.updated} issueKey={work.key} issueId={work.id} updated={work.updated} review={review}/>
      </>}
    </>}
  </main>}
  </>;
}

createRoot(document.getElementById("root")!).render(<App/>);
