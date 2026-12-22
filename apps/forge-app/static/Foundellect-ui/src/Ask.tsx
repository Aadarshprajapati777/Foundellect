import Button from "@atlaskit/button/new";
import { rovo } from "@forge/bridge";
import { useId, useState } from "react";
import { questionFor } from "./copilot";

export function Ask({target,disabled}:{target:string;disabled:boolean}) {
  const questionId = useId();
  const [question,setQuestion] = useState("Why is launch at risk?");
  const [opening,setOpening] = useState(false);
  const [message,setMessage] = useState("");

  async function ask() {
    setOpening(true);
    setMessage("");
    try {
      if (!await rovo.isEnabled()) {
        setMessage("Rovo is not enabled on this site. You can still review the evidence below.");
        return;
      }
      await rovo.open(questionFor(target,question));
      setMessage("Continue in Rovo. Return here to review a follow-up before posting it.");
    } catch {
      setMessage("Could not open Founder Copilot. Check Rovo access and the app installation with your admin.");
    } finally {
      setOpening(false);
    }
  }

  return <form className="ask" onSubmit={event=>{
    event.preventDefault();
    if (!disabled && !opening && question.trim()) void ask();
  }}>
    <label htmlFor={questionId}>Ask Foundellect about {target}</label>
    <textarea id={questionId} maxLength={500} required rows={2} value={question}
      disabled={opening || disabled} onChange={e=>setQuestion(e.target.value)}/>
    <div className="controls">
      <Button type="submit" isDisabled={!question.trim() || opening || disabled}>
        {opening ? "Opening Rovo..." : "Ask in Rovo"}
      </Button>
      <small>Read-only review &middot; No changes to Jira</small>
    </div>
    <div role="status">{message}</div>
  </form>;
}
