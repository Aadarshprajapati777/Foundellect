import Button from "@atlaskit/button/new";
import { useEffect, useState } from "react";
import type { FounderReport, Work } from "../../../src/domain";
import { request } from "./bridge";

const label = { daily: "Daily", weekly: "Weekly" } as const;

function Item({work,onOpen}:{work:Work;onOpen:(key:string)=>void}) {
  return <button className="row" onClick={()=>onOpen(work.key)}>
    <small>{work.key} &middot; {work.owner ?? "No owner shown"}</small>
    <strong>{work.title}</strong>
    <span>{work.status}{work.due ? ` · Due ${work.due}` : ""}</span>
  </button>;
}

function Section({title,items,empty,onOpen}:{title:string;items:Work[];empty:string;onOpen:(key:string)=>void}) {
  return <div>
    <h4>{title} ({items.length})</h4>
    {items.length ? items.map(w => <Item key={w.id} work={w} onOpen={onOpen}/>) : <p>{empty}</p>}
  </div>;
}

export function FounderReportCard({project,review}:{project:string;review:(key:string)=>void}) {
  const [windowMode,setWindowMode] = useState<"daily"|"weekly">("weekly");
  const [data,setData] = useState<FounderReport>();
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);

  useEffect(()=>{
    let current = true;
    setLoading(true);
    setError("");
    request<FounderReport>("founderReport",{project, window:windowMode}).then(result=>{
      if (!current) return;
      if ("error" in result) setError(result.error);
      else setData(result.data);
    }).catch(()=>{ if (current) setError("Could not load founder report."); })
      .finally(()=>{ if (current) setLoading(false); });
    return ()=>{ current=false; };
  },[project, windowMode]);

  return <section>
    <div className="eyebrow">Founder report · Real Jira data</div>
    <h3>{label[windowMode]} report</h3>
    <p>Plain-English view of what shipped, slipped, is blocked, needs attention, and can be ignored. Based on visible Jira work{data ? ` (checked ${new Date(data.checked).toLocaleString()})` : ""}.</p>
    <div className="controls">
      <Button appearance={windowMode==="daily"?"primary":"default"} onClick={()=>setWindowMode("daily")}>Daily</Button>
      <Button appearance={windowMode==="weekly"?"primary":"default"} onClick={()=>setWindowMode("weekly")}>Weekly</Button>
    </div>
    {loading && <p role="status">Building report...</p>}
    {!loading && error && <p className="notice" role="alert">{error}</p>}
    {!loading && data && <>
      {data.more && <strong>Some work was not included (first page limit). Treat this report as partial.</strong>}
      <dl>
        <div><dt>Shipped</dt><dd>{data.shipped.length}</dd></div>
        <div><dt>Slipped</dt><dd>{data.slipped.length}</dd></div>
        <div><dt>Blocked</dt><dd>{data.blocked.length}</dd></div>
        <div><dt>Needs attention</dt><dd>{data.needsAttention.length}</dd></div>
        <div><dt>On track</dt><dd>{data.onTrack.length}</dd></div>
      </dl>
      <Section title="Shipped" items={data.shipped} empty="No completed issues updated in this window." onOpen={review}/>
      <Section title="Slipped (past due)" items={data.slipped} empty="No overdue open issues found." onOpen={review}/>
      <Section title="Blocked" items={data.blocked} empty="No issues marked Blocked." onOpen={review}/>
      <Section title="Needs attention" items={data.needsAttention} empty="No urgent delivery risks found in this review." onOpen={review}/>
      <Section title="Can ignore for now (on track)" items={data.onTrack} empty="No open on-track issues in this page." onOpen={review}/>
      <small>Evidence: Jira issue status, assignee, due date (UTC), and updated time. “Shipped” means status category Done and updated in the selected window.</small>
    </>}
  </section>;
}
