import { useEffect, useState } from "react";
import type { Work } from "../../../src/domain";
import type { reviewQueue } from "../../../src/resolvers/memory";
import { request } from "./bridge";

export function ReviewQueue({work,offset,resume}:{work:Work[];offset:number;resume:(id:string)=>void}) {
  const [rows,setRows]=useState<Awaited<ReturnType<typeof reviewQueue>>>();
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let current=true;
    setError("");setRows(undefined);
    request<Awaited<ReturnType<typeof reviewQueue>>>("reviewQueue",{startAt:offset}).then(result=>{
      if (!current) return;
      if ("error" in result) setError(result.error);
      else setRows(result.data.filter(row=>work.some(w=>w.id===row.issue_id && w.key===row.issue)));
    }).catch(()=>{if(current) setError("Review queue unavailable. Try refreshing.");});
    return ()=>{current=false;};
  },[offset,revision,work]);
  return <section className="panel">
    <div className="panelTitle"><h2>Private drafts awaiting review</h2>
      <button className="link" onClick={()=>setRevision(n=>n+1)}>Refresh drafts</button></div>
    <small>Meeting and conversation excerpts for visible open tasks on this page. Nothing is shared until you confirm.</small>
    <p role="status">{error || (!rows ? "Checking your drafts..." : !rows.length ? "No pending drafts here." : "")}</p>
    {rows?.map(row=><button key={row.issue_id} className="workLine" onClick={()=>resume(row.issue_id)}>
      <span className="dot warn"/><span>{row.issue} &middot; {work.find(w=>w.id===row.issue_id)?.title}</span>
      <span className="chip">{row.pending} to review</span><span>&rsaquo;</span>
    </button>)}
  </section>;
}
