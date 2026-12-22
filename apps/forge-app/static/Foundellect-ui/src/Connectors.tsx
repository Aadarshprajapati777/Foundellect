import {useRef,useState} from "react";
import Button from "@atlaskit/button/new";
import type {ConnectorPreview,ConnectorStatus,Imported} from "../../../src/resolvers/connectors";
import {request} from "./bridge";

type Props={
  context:{key:string;id:string;updated:string};
  onImport:(source:Imported,reference:string)=>void;
  hasDraft:boolean;
};

export function Connectors({context,onImport,hasDraft}:Props) {
  const [status,setStatus]=useState<ConnectorStatus>();
  const [kind,setKind]=useState<Imported["kind"]>("meeting");
  const [url,setUrl]=useState("");
  const [consent,setConsent]=useState(false);
  const [plan,setPlan]=useState<ConnectorPreview>();
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const sending=useRef(false);
  async function run(action:"preview"|"approve"|"read"|"status",actionId?:string) {
    if (sending.current) return;
    sending.current=true;setBusy(true);setNotice("");
    const payload={...context,action,actionId,...(action==="preview" || action==="approve" ?
      {kind,consent,...(kind==="meeting" ? {meeting_url:url.trim()} : {})} : {})};
    try {
      if (action==="approve") {
        if (!plan || !consent || plan.id!==actionId) return;
        setPlan(undefined);setConsent(false);setStatus(undefined);
        const res=await request<{state:string}>("connector",payload);
        if ("error" in res) return setNotice(res.error);
        setNotice(res.data.state==="accepted" ? "Request accepted. Refresh activity to check for a transcript or reply." :
          res.data.state==="declined" ? "Slack declined the request." : "Result uncertain. Do not repeat the request.");
      } else if (action==="preview") {
        const res=await request<ConnectorPreview>("connector",payload);
        if ("error" in res) return setNotice(res.error);
        setPlan(res.data);
      } else if (action==="read") {
        const res=await request<Imported>("connector",payload);
        if ("error" in res) return setNotice(res.error);
        if (!res.data.text) return setNotice("No transcript or threaded reply available yet. Check the provider status.");
        onImport(res.data,`${res.data.kind} / ${actionId}`);
        setNotice(res.data.truncated ? "Only the first 6,000 characters were imported. Select a shorter excerpt before extraction." :
          "Imported privately. Review and edit the excerpt before extraction.");
      } else {
        setStatus(undefined);
        const res=await request<ConnectorStatus>("connector",payload);
        if ("error" in res) return setNotice(res.error);
        setStatus(res.data);
        if (!res.data.meeting && res.data.slack) setKind("slack");
      }
    } catch { setNotice("Connection lost. Check provider activity before retrying."); }
    finally {sending.current=false;setBusy(false);}
  }
  return <details className="provider">
    <summary>Meeting bot &amp; Slack check-ins</summary>
    {!plan && <Button isDisabled={busy} onClick={()=>run("status")}>Refresh connections and activity</Button>}
    {status && !plan && <>
      {!!status.suggested?.length && <p className="notice">
        Scheduled check-in sweep suggests contacting the assignee — no recent check-in activity on this issue.
      </p>}
      <p>Recall.ai: {status.meeting || "not configured"} &middot; Slack: {status.slack ? `mapped to ${status.slack}` : "no configured recipient for this assignee"}</p>
      {(status.meeting || status.slack) && <>
        <label>Action <select disabled={busy} value={kind} onChange={e=>{setConsent(false);setKind(e.target.value as Imported["kind"]);}}>
          <option disabled={!status.meeting} value="meeting">Join Google Meet now</option>
          <option disabled={!status.slack} value="slack">Check in with the Jira assignee</option>
        </select></label>
        {kind==="meeting" && <label>Google Meet URL<input disabled={busy} value={url} onChange={e=>{setUrl(e.target.value);setConsent(false);}}
          placeholder="https://meet.google.com/abc-defg-hij"/></label>}
        <label><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>
          {kind==="meeting" ? " Everyone has agreed to Recall.ai recording and transcription. Provider charges and retention may apply." :
            ` ${status.slack} is the consenting assignee for ${context.key}. I checked their working hours and permission to share this issue key.`}</label>
        <Button isDisabled={busy || !consent || !status[kind] || (kind==="meeting" && !/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url.trim()))}
          onClick={()=>run("preview")}>Preview action</Button>
      </>}
      {status.history.map(h=><div key={h.id} className="controls">
        <small>{h.kind} &middot; {new Date(h.sent_at).toLocaleString()} &middot; {h.state}</small>
        {h.state==="accepted" && <Button isDisabled={busy || hasDraft} onClick={()=>run("read",h.id)}>
          {h.kind==="meeting" ? "Import transcript" : "Import thread replies"}</Button>}
      </div>)}
      {hasDraft && !!status.history.length && <small>Clear the current excerpt before importing.</small>}
    </>}
    {plan && <div className="notice">
      <strong>{kind==="meeting" ? "Recall.ai" : "Slack"} &middot; {plan.target}</strong>
      <p>{plan.message}</p><small>Expires in 10 minutes. This sends a real request.</small>
      <div className="controls"><Button isDisabled={busy} appearance="primary" onClick={()=>run("approve",plan.id)}>
        {kind==="meeting" ? "Approve and join now" : "Approve and send DM"}</Button>
        <Button isDisabled={busy} onClick={()=>{setPlan(undefined);setConsent(false);}}>Cancel</Button></div>
    </div>}
    <p role="status">{busy ? "Checking connector..." : notice}</p>
  </details>;
}
