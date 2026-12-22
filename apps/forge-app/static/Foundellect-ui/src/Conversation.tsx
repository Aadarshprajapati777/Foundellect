import Button from "@atlaskit/button/new";
import { useState } from "react";
import { request } from "./bridge";

const topics = {product:"Product", users:"First users", milestone:"Next milestone", success:"Success criteria"};
type Topic = keyof typeof topics;
const keys = Object.keys(topics) as Topic[];
type Chat = {
  version:number; seed:number; available:boolean; published:boolean;
  answers:Partial<Record<Topic,string>>;
  turns:{message:string; reply:string; mode:"local"|"ai"|"fallback"}[];
};

export function Conversation() {
  const [chat,setChat] = useState<Chat>();
  const [message,setMessage] = useState("");
  const [target,setTarget] = useState("");
  const [ai,setAi] = useState(false);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState("");
  const [review,setReview] = useState(false);
  const [published,setPublished] = useState(false);
  const last = chat?.turns.at(-1);
  const complete = chat && (chat.version > 0 || chat.seed > 0) && keys.every(k=>chat.answers[k]);

  async function run(action:"readChat"|"sendChat"|"publishChat") {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setReview(false);
    const revision = {version:chat?.version,seed:chat?.seed};
    try {
      if (action === "publishChat") {
        if (!review || !complete || message.trim()) return;
        const result = await request<{published:number}>(action,{...revision,answers:chat.answers,confirmed:true});
        if ("error" in result) return setNotice(result.error);
        if (result.data.published !== chat.version) throw Error();
        setPublished(true);
        setNotice("The four answers were saved to workspace memory. Your conversation stays private.");
        return;
      }
      const result = await request<Chat>(action,action === "readChat" ? {} :
        {...revision,message:message.trim(),target:target || null,use_ai:ai && !target});
      if ("error" in result) return setNotice(result.error);
      setChat(result.data);
      setPublished(result.data.published);
      if (action === "sendChat") {
        setMessage("");
        setTarget("");
      }
    } catch {
      setNotice("Could not confirm the result. Reload to check your saved conversation.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="conversation">
    {!chat && <Button appearance="primary" isDisabled={busy} onClick={()=>run("readChat")}>Start or resume conversation</Button>}
    {chat && <>
      <div className="controls"><strong>Founder conversation</strong>
        <button className="link" disabled={busy} onClick={()=>run("readChat")}>Reload</button>
      </div>
      {published && <small>These answers have already been shared with the workspace.</small>}
      {chat.turns.length>1 && <details><summary>Earlier messages ({chat.turns.length-1})</summary>
        {chat.turns.slice(0,-1).map((turn,i)=><div key={i}><p><strong>You</strong> · {turn.message}</p><p>{turn.reply}</p></div>)}
      </details>}
      {last && <p className="myMessage">{last.message}</p>}
      <p aria-live="polite">{last?.reply ?? (chat.seed ? "Your form answers are below. What would you like to add or change?" :
        "Tell me what you are building, who it helps and what you want to achieve next.")}</p>
      {last?.mode === "fallback" && <p role="alert">AI was unavailable. Local rules processed this message.</p>}
      {Object.keys(chat.answers).length > 0 && <div className="quotes">
        <strong>Answers in your own words</strong>
        {keys.map(key=>chat.answers[key] && <div key={key}>
          <div className="controls"><small>{topics[key]}</small>
            <button className="link" disabled={busy || !!message} onClick={()=>{
              setReview(false); setTarget(key); setMessage(chat.answers[key]!);
            }}>Edit {topics[key].toLowerCase()}</button></div>
          <p>{chat.answers[key]}</p>
        </div>)}
      </div>}
      {!review && <form onSubmit={e=>{e.preventDefault(); if (message.trim()) void run("sendChat");}}>
        <label>Answer format{" "}
          <select disabled={busy} value={target} onChange={e=>setTarget(e.target.value)}>
            <option value="">Free text</option>
            {keys.map(k=><option key={k} value={k}>{topics[k]} · exact answer</option>)}
          </select>
        </label>
        {!target && chat.available && <p><label><input type="checkbox" checked={ai} disabled={busy}
          onChange={e=>setAi(e.target.checked)}/> Send this message, current answers and previous question to the configured AI provider (Cerebras or Groq).</label></p>}
        {!target && !(ai && chat.available) && <p>Local mode. Use labels such as “Product: digital menus” or choose a field above.</p>}
        <textarea aria-label="Your message" value={message} rows={3} maxLength={2000} disabled={busy}
          onChange={e=>setMessage(e.target.value)}/>
        <div className="controls">
          <Button type="submit" appearance="primary" isDisabled={busy || !message.trim()}>{target ? "Save answer" : "Send"}</Button>
          {target && <Button type="button" isDisabled={busy} onClick={()=>{setMessage("");setTarget("");}}>Cancel</Button>}
          {complete && !published && <Button type="button" isDisabled={busy || !!message}
            onClick={()=>setReview(true)}>Review for sharing</Button>}
        </div>
      </form>}
      {review && <div className="notice">
        <p>Share all four answers above with this workspace? This updates your previous shared brief. Earlier versions remain in memory history.</p>
        <div className="controls"><Button appearance="primary" onClick={()=>run("publishChat")}>Confirm and share</Button>
          <Button onClick={()=>setReview(false)}>Keep private</Button></div>
      </div>}
    </>}
    <p role="status">{busy ? "Checking workspace…" : notice}</p>
  </div>;
}
