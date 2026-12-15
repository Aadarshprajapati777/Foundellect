import Button from "@atlaskit/button/new";
import { useState } from "react";
import type { Work } from "../../../src/domain";
import type { DecisionVersion } from "../../../src/resolvers/decisions";
import { request } from "./bridge";

function Entry({value}:{value:DecisionVersion}) {
  return <article>
    <strong>{value.statement}</strong>
    <p>{value.rationale}</p>
    <small>Recorded by you &middot; {new Date(value.recorded_at).toLocaleString()}</small>
    <small>Jira {value.issue_key} &middot; Source updated {new Date(value.source_updated).toLocaleString()}</small>
  </article>;
}

export function Decisions({work}:{work:Work}) {
  const [versions,setVersions] = useState<DecisionVersion[]>();
  const [busy,setBusy] = useState(false);
  const [more,setMore] = useState(false);
  const [error,setError] = useState("");
  const [statement,setStatement] = useState("");
  const [rationale,setRationale] = useState("");
  const [saved,setSaved] = useState(false);

  async function load(offset=0) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const result = await request<DecisionVersion[]>("decisionHistory",{id:work.id,offset});
      if ("error" in result) {
        setVersions(undefined);
        setError(result.error);
        return;
      }
      setMore(result.data.length===20);
      setVersions(previous=>offset ? [...(previous ?? []),...result.data] : result.data);
    } catch {
      setVersions(undefined);
      setError("History unavailable. Check your connection.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!versions || busy || error) return;
    setBusy(true);
    setSaved(false);
    try {
      const result = await request<DecisionVersion>("saveDecision",{
        id:work.id,key:work.key,updated:work.updated,requestId:crypto.randomUUID(),
        statement,rationale,supersedes:versions[0]?.id ?? null
      });
      if ("error" in result) return setError(result.error);
      setVersions([result.data,...versions]);
      setStatement("");
      setRationale("");
      setSaved(true);
    } catch {
      setError("Save not confirmed. Reload before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return <details className="decisions" onToggle={event=>{
    if (event.currentTarget.open && !versions && !busy) void load();
  }}>
    <summary>Company Brain &middot; My decision history</summary>
    <p>Private to you in Foundellect. These notes do not change Jira.</p>
    <div role="status">{busy ? "Checking history…" : saved ? "Decision saved." : error}</div>
    {error && <Button isDisabled={busy} onClick={()=>load()}>Reload history</Button>}
    {versions && <>
      {versions.length ? <><h3>Current decision</h3><Entry value={versions[0]}/></> :
        <p>No decision recorded for {work.key} yet.</p>}
      <form onSubmit={event=>{event.preventDefault();void save();}}>
        <label>What did you decide?
          <textarea required rows={2} maxLength={500} disabled={busy} value={statement}
            onChange={event=>setStatement(event.target.value)}/>
        </label>
        <label>Why?
          <textarea required rows={3} maxLength={2000} disabled={busy} value={rationale}
            onChange={event=>setRationale(event.target.value)}/>
        </label>
        {!!versions.length && <p>This replaces the current decision and keeps earlier versions.</p>}
        <Button type="submit" isDisabled={busy || !!error || !statement.trim() || !rationale.trim()}>
          {versions.length ? "Save new version" : "Record decision"}
        </Button>
      </form>
      {versions.length>1 && <details>
        <summary>Previous decisions</summary>
        {versions.slice(1).map(value=><Entry key={value.id} value={value}/>)}
        {more && <Button isDisabled={busy} onClick={()=>load(versions.length)}>Load older decisions</Button>}
      </details>}
    </>}
  </details>;
}
