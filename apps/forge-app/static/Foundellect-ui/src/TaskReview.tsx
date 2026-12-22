import Button from "@atlaskit/button/new";
import { useRef, useState } from "react";
import type { TaskPreview } from "../../../src/domain";
import { request } from "./bridge";

type Props = {
  context:{key:string;id:string;updated:string};
  fact:{id:string;value:string};
  review:(key:string)=>void;
};

export function TaskReview({context,fact,review}:Props) {
  const [editing,setEditing] = useState(false);
  const [summary,setSummary] = useState(fact.value.replace(/\s+/g," ").slice(0,240));
  const [criteria,setCriteria] = useState("");
  const [assignment,setAssignment] = useState("default");
  const [due,setDue] = useState("");
  const [plan,setPlan] = useState<TaskPreview>();
  const [child,setChild] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [locked,setLocked] = useState(false);
  const sending = useRef(false);
  async function submit(action:"draft"|"preview"|"approve"|"reject") {
    if (sending.current || locked) return;
    sending.current = true;
    setBusy(true);setNotice("");
    try {
      if (action==="draft") {
        const result = await request<{summary:string;criteria:string}>("draftTask",{
          issue:context.key,issue_id:context.id,updated:context.updated,fact_id:fact.id,consent:true
        });
        if ("error" in result) return setNotice(result.error);
        setSummary(result.data.summary);setCriteria(result.data.criteria);
        setNotice("AI suggestion only. Check the scope against the source before approval.");
        return;
      }
      if (action==="preview") {
        const result = await request<TaskPreview>("prepareTask",{
          issue:context.key,issue_id:context.id,updated:context.updated,fact_id:fact.id,
          summary,criteria,assignment,...(due ? {due} : {}),requestId:crypto.randomUUID()
        });
        if ("error" in result) return setNotice(result.error);
        setPlan(result.data);
        return;
      }
      if (!plan) return;
      setPlan(undefined);
      setLocked(true);
      const result = await request<{status:string;created_issue?:string}>("decideTask",{...plan,action});
      if ("error" in result) return setNotice(result.error);
      const {status,created_issue} = result.data;
      if (status==="succeeded" && created_issue) return setChild(created_issue);
      if (status==="rejected") {
        setLocked(false);setEditing(false);
      } else if (status==="failed") {
        setNotice("Jira declined the subtask. Check required project fields and permissions.");
        setLocked(false);
      } else if (status==="expired") {
        setNotice("This preview expired. Review the parent again.");
      } else setNotice("Creation unconfirmed. Check Jira before taking another action.");
    } catch {
      setNotice(action==="draft" ? "Draft unavailable. Enter a title and criteria manually." :
        "Connection lost. Check Jira and approval history before continuing.");
    } finally {
      sending.current = false;setBusy(false);
    }
  }
  if (child) return <div role="status">Created and verified under {context.key}.{" "}
    <button className="link" onClick={()=>review(child)}>Track {child}</button></div>;
  if (!editing) return <button className="link" onClick={()=>setEditing(true)}>Plan a Jira subtask</button>;
  return <div className="taskPlan">
    {!locked && (plan ? <>
      <div className="eyebrow">{plan.issue} / {plan.type_name}</div>
      <h4>{plan.summary}</h4>
      <p>{plan.criteria}</p>
      <strong>Owner: {plan.ownerLabel} &middot; {plan.due ? `Due ${plan.due}` : "No date requested"}</strong>
      <p>Creates one child as you with Jira visibility rules. Review expires in 10 minutes.</p>
      <div className="controls">
        <Button appearance="primary" isDisabled={busy} onClick={()=>submit("approve")}>Approve and create</Button>
        <Button isDisabled={busy} onClick={()=>submit("reject")}>Discard</Button>
      </div>
    </> : <form onSubmit={e=>{e.preventDefault();void submit("preview");}}>
      <div className="eyebrow">New work under {context.key}</div>
      <p>Send only this saved quote to Cerebras to draft a title and acceptance criteria, or write your own.</p>
      <Button type="button" isDisabled={busy || !!criteria || summary!==fact.value.replace(/\s+/g," ").slice(0,240)}
        onClick={()=>submit("draft")}>Draft with Cerebras</Button>
      <label>Task title<input required maxLength={240} disabled={busy} value={summary} onChange={e=>setSummary(e.target.value)}/></label>
      <label>Description and acceptance criteria<input required maxLength={1000} disabled={busy} value={criteria}
        placeholder="What must be true to call this done?" onChange={e=>setCriteria(e.target.value)}/></label>
      <div className="controls">
        <label>Assign to<select disabled={busy} value={assignment} onChange={e=>setAssignment(e.target.value)}>
          <option value="default">Jira default</option><option value="self">Me</option>
          <option value="parent">Parent issue owner</option>
        </select></label>
        <label>Due date (optional)<input type="date" disabled={busy} value={due} onChange={e=>setDue(e.target.value)}/></label>
      </div>
      <div className="controls">
        <Button type="submit" isDisabled={busy || !summary.trim() || !criteria.trim()}>Preview subtask</Button>
        <Button type="button" isDisabled={busy} onClick={()=>{setEditing(false);setNotice("");}}>Cancel</Button>
      </div>
    </form>)}
    <div role="status">{busy ? "Checking Jira..." : notice}</div>
  </div>;
}
