import {lazy,Suspense,useEffect,useState} from "react";
import Button from "@atlaskit/button/new";
import type {Preview,MemoryFact} from "../../../src/resolvers/memory";
import {request} from "./bridge";

const Connectors=lazy(()=>import("./Connectors").then(module=>({default:module.Connectors})));

export function MemoryReview({context,refresh,items,capture,resume=false}:{context:{key:string;id:string;updated:string};refresh:()=>void;items:MemoryFact[];capture:boolean;resume?:boolean}) {
  const [replace,setReplace] = useState<Record<string,string>>({});
  const [text,setText] = useState("");
  const [source,setSource] = useState("meeting");
  const [reference,setReference] = useState("");
  const [ai,setAi] = useState(false);
  const [pending,setPending] = useState<Preview[]>([]);
  const [selected,setSelected] = useState<number[]>([]);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const current = pending[0];
  useEffect(()=>{if(resume) void run("list");},[resume]);
  async function run(action:string, discard=false) {
    setBusy(true);
    setNotice("");
    try {
      const result = await request<Preview[]>("reviewMemory",{...context,action,
        ...(action==="preview" ? {text,source,reference,ai,requestId:crypto.randomUUID()} : {}),
        ...(action==="decide" ? {review:current.id,selected:discard ? [] : selected,
          replacements:discard ? {} : Object.fromEntries(selected.filter(i=>replace[i]).map(i=>[i,replace[i]]))} : {})});
      if ("error" in result) {setPending([]);setNotice(result.error);return;}
      setPending(result.data);
      if (action==="preview") {setText("");setReference("");}
      if (action==="decide" && !discard) refresh();
      setNotice(action==="decide" ? (discard ? "Draft discarded." : "Selected facts saved.") :
        !result.data.length ? "No pending drafts." : "");
    } catch {setPending([]);setNotice("Could not verify the result. Reload pending drafts.");}
    finally {setBusy(false);setSelected([]);setReplace({});}
  }
  return <details className="memoryReview" open={capture}>
    <summary>Review a conversation or meeting</summary>
    <p>Paste a permitted excerpt. Drafts are private for 30 days. Only the quotes you select and their metadata will be shared with this issue.</p>
    <fieldset disabled={busy}>
      {!current && <>
        <Suspense fallback={<small>Loading connectors...</small>}><Connectors key={context.id+":"+context.updated} context={context} hasDraft={!!text || !!reference} onImport={(data,ref)=>{
          setSource(data.kind);setReference(ref);setText(data.text);setAi(false);
        }}/></Suspense>
        <label>Source <select value={source} onChange={e=>setSource(e.target.value)}>
          <option value="meeting">Meeting</option><option value="slack">Slack</option><option value="founder_chat">Founder chat</option>
        </select></label>
        <label>Source reference <input value={reference} maxLength={200} onChange={e=>setReference(e.target.value)} placeholder="Sprint review, 21 Dec"/></label>
        <label>Excerpt (up to 20 sentences)<textarea maxLength={6000} rows={4} value={text} onChange={e=>setText(e.target.value)}/></label>
        <label><input type="checkbox" checked={ai} onChange={e=>setAi(e.target.checked)}/> Send this excerpt to the configured AI provider (Cerebras or Groq) for extraction</label>
        <div className="controls">
          <Button isDisabled={busy || !text.trim() || !reference.trim()} onClick={()=>run("preview")}>Extract for review</Button>
          <Button isDisabled={busy} onClick={()=>run("list")}>Resume pending drafts</Button>
        </div>
      </>}
      {current && <>
        <p>Pending draft · {current.mode === "fallback" ? "AI unavailable, local extraction used" : current.mode} · {current.candidates[0]?.fact.source_type} · {current.candidates[0]?.fact.source_id} &middot; Expires {new Date(current.expires_at).toLocaleString()}</p>
        {current.candidates.map(({fact:f,similar},i)=><label key={i} className="row">
          <span><input type="checkbox" checked={selected.includes(i)} onChange={e=>setSelected(e.target.checked ? [...selected,i] : selected.filter(n=>n!==i))}/>
          {f.fact_kind} · {Math.round(f.confidence*100)}% {similar && "· Possible duplicate"}</span>
          <strong>{f.value}</strong>
          <small>{[f.owner,f.source_ref.due,f.sentiment,...f.topics].filter(Boolean).join(" · ")}</small>
        </label>)}
        {selected.map(i=>{
          const candidate = current.candidates[i].fact;
          const choices = items.filter(f=>f.mine && f.status==="active" && f.predicate===candidate.fact_kind);
          return choices.length || replace[i] ? <label key={i}>For “{candidate.value.slice(0,60)}”{" "}
            <select style={{maxWidth:"100%"}} value={replace[i] || ""} onChange={e=>setReplace({...replace,[i]:e.target.value})}>
              <option value="">Keep as an independent fact</option>
              {choices.map(f=><option key={f.id} value={f.id}>Replace “{f.value.slice(0,90)}”</option>)}
              {replace[i] && !choices.some(f=>f.id===replace[i]) && <option value={replace[i]}>Previous choice hidden · reset before sharing</option>}
            </select></label> : null;
        })}
        <p>Sharing closes this draft and discards the unchecked quotes.</p>
        <div className="controls">
          <Button appearance="primary" isDisabled={busy || !selected.length || selected.some(i=>replace[i] && !items.some(f=>f.id===replace[i] && f.status==="active"))} onClick={()=>run("decide")}>Share selected ({selected.length})</Button>
          <Button isDisabled={busy} onClick={()=>run("decide",true)}>Discard draft</Button>
        </div>
      </>}
    </fieldset>
    <p role="status">{busy ? "Checking memory…" : notice}</p>
  </details>;
}
