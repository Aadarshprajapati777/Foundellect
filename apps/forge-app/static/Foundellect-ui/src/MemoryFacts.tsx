import Button from "@atlaskit/button/new";
import { useEffect, useState } from "react";
import { request } from "./bridge";

type Fact = {
  id: string; subject: string; predicate: string; value: string;
  fact_kind: string; status: string; recorded_at: string; confidence: number;
};

export function MemoryFacts({ issueKey, issueId, updated }: { issueKey: string; issueId: string; updated: string }) {
  const [items, setItems] = useState<Fact[]>([]);
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    request<Fact[]>("memoryFacts", { key: issueKey }).then(result => {
      if ("error" in result) setNotice(result.error);
      else { setItems(result.data); setNotice(""); }
    }).catch(() => setNotice("Could not load memory facts."))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [issueKey]);

  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSaving(true); setNotice("");
    try {
      const result = await request("saveMemoryFact", {
        requestId: crypto.randomUUID(), key: issueKey, id: issueId, updated,
        value: trimmed, factKind: "fact", predicate: "note"
      });
      if ("error" in result) setNotice(result.error);
      else { setValue(""); load(); }
    } catch { setNotice("Could not save memory fact."); }
    finally { setSaving(false); }
  };

  return <section>
    <div className="eyebrow">Memory graph · Per-org facts</div>
    <h3>Issue memory</h3>
    <p>Saved facts for this issue (workspace-scoped). Use for durable context the assistant can retrieve later.</p>
    {loading && <p role="status">Loading memory...</p>}
    {!loading && !items.length && <p>No saved facts for this issue yet.</p>}
    {items.map(f => <div key={f.id} className="row" style={{cursor:"default"}}>
      <small>{f.fact_kind} · {f.predicate} · {Math.round(f.confidence * 100)}% · {new Date(f.recorded_at).toLocaleString()}</small>
      <strong>{f.subject}</strong>
      <span>{f.value}</span>
    </div>)}
    <label>
      Add fact / note
      <textarea value={value} onChange={e => setValue(e.target.value)} maxLength={2000} rows={3} placeholder="e.g. Customer confirmed launch is blocked on API v2 migration." />
    </label>
    <div className="controls">
      <Button appearance="primary" onClick={save} isDisabled={saving || !value.trim()}>{saving ? "Saving..." : "Save fact"}</Button>
      <Button onClick={load} isDisabled={loading}>Refresh</Button>
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
  </section>;
}
