import {useEffect,useState} from "react";
import Button from "@atlaskit/button/new";
import {request} from "./bridge";
import type {approvalHistory} from "../../../src/resolvers/approval";

export function ApprovalHistory({id,review,expanded=false}:{id:string;review:(key:string)=>void;expanded?:boolean}) {
  const [events,setEvents] = useState<Awaited<ReturnType<typeof approvalHistory>>>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function refresh() {
    setBusy(true);setEvents([]);setError("");
    try {
      const result = await request<typeof events>("approvalHistory",{id});
      if ("error" in result) setError(result.error);
      else setEvents(result.data);
    } catch {setError("Could not check approval history.");}
    finally {setBusy(false);}
  }
  useEffect(()=>{if (expanded) void refresh();},[expanded,id]);
  return <details open={expanded} onToggle={e=>{if(!expanded && e.currentTarget.open && !busy) void refresh();}}>
    <summary>My follow-up history and tasks</summary>
    <p>Latest 30 events. Check Jira before retrying an uncertain or unfinished post.</p>
    <Button isDisabled={busy} onClick={refresh}>Refresh history</Button>
    <p role="status">{busy ? "Checking history…" : error || (!events.length ? "No follow-up events yet." : "")}</p>
    {events.map(e=><p key={e.approval_id+e.action}>
      {e.fact_id ? "Subtask" : "Comment"} &middot; <strong>{e.action === "pending" ? "Preview created" : e.action}</strong>
      {" · "}{new Date(e.occurred_at).toLocaleString()} · {e.approval_id.slice(0,8)}
      {e.comment_id && " · Jira comment "+e.comment_id}
      {e.created_issue && <> &middot; <button className="link" onClick={()=>review(e.created_issue!)}>Review {e.created_issue}</button></>}
    </p>)}
  </details>;
}
