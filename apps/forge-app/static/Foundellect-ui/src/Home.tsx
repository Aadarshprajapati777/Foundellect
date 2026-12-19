import Button from "@atlaskit/button/new";
import { useEffect, useState } from "react";
import type { Overview } from "../../../src/overview";
import { request } from "./bridge";

export function Home({review}:{review:(key:string)=>void}) {
  const [pages,setPages] = useState([0]);
  const [reload,setReload] = useState(0);
  const [data,setData] = useState<Overview>();
  const [error,setError] = useState("");
  const offset = pages.at(-1)!;
  useEffect(()=>{
    let current = true;
    setData(undefined);
    setError("");
    request<Overview>("overview",{startAt:offset}).then(result=>{
      if (!current) return;
      if ("error" in result) setError(result.error);
      else setData(result.data);
    }).catch(()=>{if (current) setError("Could not connect to Jira.");});
    return ()=>{current=false;};
  },[offset,reload]);

  if (error) return <div className="notice" role="alert">{error} <Button onClick={()=>setReload(n=>n+1)}>Retry</Button></div>;
  if (!data) return <p role="status">Checking visible Jira projects...</p>;
  const {delivery,projects,next} = data;
  return <div className="home">
    <div className="controls">
      <small>Jira &middot; Checked {new Date(data.checked).toLocaleString()}</small>
      <button className="link" onClick={()=>setReload(n=>n+1)}>Refresh</button>
    </div>
    {delivery && <section className="brief">
      <div className="eyebrow">Delivery briefing</div>
      <h2>{delivery.risks.length
        ? `${delivery.risks.length} ${delivery.risks.length === 1 ? "item needs" : "items need"} attention`
        : "No overdue or blocked work found in this review"}</h2>
      <p>Checked {delivery.more ? "the first " : ""}{delivery.inspected} visible open items across the
        {" "}{projects.length} projects on this page. Dates use UTC.</p>
      <dl>
        <div><dt>Open items checked</dt><dd>{delivery.inspected}</dd></div>
        <div><dt>Past due</dt><dd>{delivery.overdue}</dd></div>
        <div><dt>Marked blocked</dt><dd>{delivery.blocked}</dd></div>
      </dl>
    </section>}
    {!projects.length && <p>No projects visible on this page. Check site access or enter an issue key above.</p>}
    {!!projects.length && !delivery && <p className="notice">Project list available. Delivery data could not be retrieved.</p>}
    <div className="columns">
      {!!delivery?.risks.length && <div>
        <h3>Needs your attention</h3>
        {delivery.risks.map(w=><button className="row" key={w.id} onClick={()=>review(w.key)}>
          <small>{w.key} &middot; {w.owner ?? "No owner shown"}</small>
          <strong>{w.title}</strong>
          <span>{w.signals.join(" / ")} {w.due && <> &middot; Due {w.due}</>}</span>
        </button>)}
      </div>}
      {!!projects.length && <div>
        <h3>Projects</h3>
        {projects.map(p=><button className="row" key={p.key} onClick={()=>review(p.key)}>
          <small>{p.key}</small><strong>{p.name}</strong>
        </button>)}
      </div>}
    </div>
    <div className="controls">
      {pages.length>1 && <Button onClick={()=>setPages(p=>p.slice(0,-1))}>Previous projects</Button>}
      {next!==null && <Button onClick={()=>setPages([...pages,next])}>Next projects</Button>}
    </div>
  </div>;
}
