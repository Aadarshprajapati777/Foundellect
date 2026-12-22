import Button from "@atlaskit/button/new";
import {useEffect,useState,useRef} from "react";
import {request} from "./bridge";
import type {MemoryFact as Fact} from "../../../src/resolvers/memory";
import {MemoryReview} from "./MemoryReview";
import {TaskReview} from "./TaskReview";

export function MemoryFacts({issueKey,issueId,updated,review,capture=false,resume=false}:{issueKey:string;issueId:string;updated:string;review:(key:string)=>void;capture?:boolean;resume?:boolean}) {
  const context = {key:issueKey,id:issueId,updated};
  const [items,setItems] = useState<Fact[]>([]);
  const [history,setHistory] = useState(false);
  const [query,setQuery] = useState("");
  const [edit,setEdit] = useState<Fact>();
  const [removing,setRemoving] = useState("");
  const [exportText,setExportText] = useState("");
  const [value,setValue] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const serial = useRef(0);

  async function load(q=query,all=history) {
    const n = ++serial.current;
    setBusy(true); setItems([]); setNotice(""); setRemoving("");setExportText("");
    try {
      const result = await request<Fact[]>("memoryFacts",{key:issueKey,q,history:all});
      if (n !== serial.current) return;
      if ("error" in result) setNotice(result.error);
      else setItems(result.data);
    } catch {if (n===serial.current) setNotice("Could not read memory.");}
    finally {if (n===serial.current) setBusy(false);}
  }
  useEffect(()=>{void load();},[issueKey]);
  function refresh() {setQuery("");setHistory(false);void load("",false);}
  async function personal(factId?:string) {
    if (busy) return;
    setBusy(true);setNotice("");setExportText("");
    try {
      if (factId) {
        const result = await request<{removed:string}>("personalMemory",{...context,action:"remove",factId,confirmed:true});
        if ("error" in result) return setNotice(result.error);
        if (result.data.removed!==factId) throw new Error();
        await load();
        return;
      }
      const rows:Fact[] = [];
      for (;;) {
        const result = await request<{rows:Fact[]}>("personalMemory",{...context,action:"export",offset:rows.length});
        if ("error" in result) return setNotice(result.error);
        rows.push(...result.data.rows);
        if (result.data.rows.length<20) break;
      }
      if (!rows.length) return setNotice("You have no facts to export on this issue.");
      setExportText(JSON.stringify(rows,null,2));
    } catch {setNotice("Could not confirm the operation. Refresh to check the current state.");}
    finally {setBusy(false);setRemoving("");}
  }
  async function save() {
    setBusy(true);
    try {
      const result = await request("saveMemoryFact",{...context,requestId:crypto.randomUUID(),
        value:value.trim(),predicate:"note",factKind:"fact",supersedes:edit?.id});
      if ("error" in result) {setNotice(result.error);setBusy(false);return;}
      setValue("");setEdit(undefined);refresh();
    } catch {setBusy(false);setNotice("Could not confirm the save. Refresh before retrying.");}
  }

  return <section>
    <h3>{capture ? "Meeting notes for "+issueKey : "Issue memory"}</h3>
    <p>Review a meeting or customer request, share the relevant quotes, then plan a Jira subtask from a saved fact.</p>
    <MemoryReview context={context} refresh={refresh} items={items} capture={capture} resume={resume}/>
    <p>Search up to 1,000 recent records. The first 50 matches are shown.</p>
    <form className="controls" onSubmit={e=>{e.preventDefault();void load();}}>
      <input aria-label="Search memory" placeholder="Decision, owner or deadline" maxLength={500} value={query}
        onChange={e=>setQuery(e.target.value)}/>
      <label className="memoryHistory"><input type="checkbox" disabled={busy} checked={history}
        onChange={e=>{setHistory(e.target.checked);void load(query,e.target.checked);}}/> Include history</label>
      <Button type="submit" isDisabled={busy}>Search</Button>
    </form>
    <p role="status">{busy ? "Checking memory..." : notice || (!items.length ? "No matching facts in this view." : "")}</p>
    {items.map(f=><div key={f.id} className="row" style={{cursor:"default"}}>
      <small>{f.fact_kind} · {f.status} · {Math.round(f.confidence*100)}% · {new Date(f.recorded_at).toLocaleString()}</small>
      {Boolean(f.related_via?.length) && <small>Related through {f.related_via?.join(" / ")}</small>}
      <strong>{f.value}</strong>
      {f.topics.length > 0 && <small>Topics {f.topics.join(", ")}</small>}
      <small>{f.source_type} · {f.source_id} {f.supersedes && " · Revised"}
        {f.source_ref?.start != null && " · Characters "+f.source_ref.start+"–"+f.source_ref.end}
        {f.owner && " · "+f.owner} {f.source_ref?.due && " · Due "+f.source_ref.due}</small>
      {f.createdIssue ? <button className="link" onClick={()=>review(f.createdIssue!)}>Track your Jira subtask {f.createdIssue} &rarr;</button>
        : f.checkExecution ? <p role="status">Creation not confirmed. Check Jira and approval history before continuing.</p>
        : f.status==="active" && <TaskReview context={context} fact={f} review={review}/>}
      {f.mine && f.status==="active" && f.predicate==="note" && <button className="link" disabled={!!value || busy || !!removing}
        onClick={()=>{setEdit(f);setValue(f.value);}}>Revise note</button>}
      {f.mine && (removing===f.id ? <div className="notice">
        <p>Permanently remove this version from shared memory? The source and other versions stay intact. This cannot be undone.</p>
        <Button appearance="danger" isDisabled={busy} onClick={()=>personal(f.id)}>Confirm removal</Button>
        <Button isDisabled={busy} onClick={()=>setRemoving("")}>Cancel</Button>
      </div> : <button className="link" disabled={busy || !!edit} onClick={()=>setRemoving(f.id)}>Remove my fact</button>)}
    </div>)}
    <label>{edit ? "Revise your note" : "Add independent note"}
      <textarea value={value} onChange={e=>setValue(e.target.value)} maxLength={2000} rows={3}/>
    </label>
    <div className="controls">
      <Button appearance="primary" onClick={save} isDisabled={busy || !value.trim()}>Save note</Button>
      {edit && <Button isDisabled={busy} onClick={()=>{setEdit(undefined);setValue("");}}>Cancel</Button>}
      <Button onClick={refresh} isDisabled={busy}>Refresh</Button>
      <Button onClick={()=>personal()} isDisabled={busy}>Export my issue facts</Button>
    </div>
    {exportText && <div>
      <label>My facts and revisions · JSON
        <textarea readOnly rows={6} value={exportText} onFocus={e=>e.target.select()}/>
      </label>
      <Button onClick={()=>setExportText("")}>Close export</Button>
    </div>}
  </section>;
}
