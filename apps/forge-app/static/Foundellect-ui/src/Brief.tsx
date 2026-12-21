import Button from "@atlaskit/button/new";
import { useState } from "react";
import { request } from "./bridge";
import { Conversation } from "./Conversation";

type Draft = {version:number; answers:string[]};
const questions = [
  "What are you building and what problem does it solve?",
  "Who will use it first?",
  "What is the next milestone and when do you want to reach it?",
  "How will you know the milestone is complete?"
];
const labels = ["Product", "First users", "Milestone", "Success criteria"];

export function Brief() {
  const [draft,setDraft] = useState<Draft>();
  const [index,setIndex] = useState(0);
  const [answer,setAnswer] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");

  async function sync(save:boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const answers = [...(draft?.answers ?? [])];
      if (save) answers[index] = answer.trim();
      const result = await request<Draft>(save ? "saveBrief" : "readBrief",
        save ? {version:draft?.version,answers} : {});
      if ("error" in result) return setError(result.error);
      setDraft(result.data);
      setIndex(result.data.answers.length);
      setAnswer("");
    } catch {
      setError("Could not confirm your brief. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Product brief">
    <div className="eyebrow">Private product brief</div>
    <h2>{draft?.answers.length === 4 ? "Your product and next milestone" : "What are you working toward?"}</h2>
    <p>Choose a conversation or a guided form. The four answers stay private until you confirm sharing them.</p>
    {!draft && <><Conversation/><details><summary>Prefer four guided questions?</summary>
      <p>The chat starts with saved form answers. Later changes in the form stay separate.</p>
      <Button isDisabled={busy} onClick={()=>sync(false)}>Start or resume form</Button></details></>}
    {draft && <>
      <button className="link" disabled={busy || !!answer} onClick={()=>setDraft(undefined)}>Return to conversation</button>
      {draft.answers.map((value,i)=><div key={i}>
        <div className="controls"><strong>{labels[i]}</strong>
          <button className="link" disabled={busy || !!answer || index < draft.answers.length}
            onClick={()=>{setIndex(i); setAnswer(value);}}>Edit {labels[i].toLowerCase()}</button>
        </div>
        <p style={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{value}</p>
      </div>)}
      {index < questions.length && <form onSubmit={e=>{e.preventDefault(); if (answer.trim()) void sync(true);}}>
        <label htmlFor="brief-answer">Question {index+1} of 4 · {questions[index]}</label>
        <textarea id="brief-answer" rows={3} maxLength={2000} disabled={busy}
          value={answer} onChange={e=>setAnswer(e.target.value)} />
        <div className="controls">
          <Button type="submit" appearance="primary" isDisabled={busy || !answer.trim()}>
            {index < draft.answers.length ? "Save changes" : index === 3 ? "Finish brief" : "Save and continue"}
          </Button>
          {index < draft.answers.length && <Button type="button" isDisabled={busy}
            onClick={()=>{setIndex(draft.answers.length); setAnswer("");}}>Cancel</Button>}
        </div>
      </form>}
    </>}
    {busy && <p role="status">Syncing your brief…</p>}
    {error && <div role="alert">{error} {draft && <Button isDisabled={busy}
      onClick={()=>sync(false)}>Discard unsaved answer and reload</Button>}</div>}
  </section>;
}

