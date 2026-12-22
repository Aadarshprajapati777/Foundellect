import Button from "@atlaskit/button/new";
import {useEffect,useState} from "react";
import type {readWorkspace} from "../../../src/resolvers/workspace";
import {request} from "./bridge";

type Profile = Awaited<ReturnType<typeof readWorkspace>>;
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const zones = Array.from(new Set(["UTC",localZone,"Asia/Kolkata",...(Intl.supportedValuesOf?.("timeZone") ?? [])]));

export function Workspace({review}:{review:(key:string)=>void}) {
  const [data,setData] = useState<Profile>();
  const [busy,setBusy] = useState(true);
  const [notice,setNotice] = useState("");
  const [company,setCompany] = useState("");
  const [zone,setZone] = useState(localZone);
  const [project,setProject] = useState("");
  const [account,setAccount] = useState("");
  const [role,setRole] = useState("member");
  const [remove,setRemove] = useState("");
  const [replace,setReplace] = useState(false);

  async function sync(action?:string,fields:Record<string,unknown>={}) {
    setBusy(true);
    setNotice("");
    try {
      const result = await request<Profile>(action ? "changeWorkspace" : "readWorkspace",
        action ? {action,version:data?.version,...fields} : {});
      if ("error" in result) {
        if (!action) setData(undefined);
        return setNotice(result.error);
      }
      const next = result.data;
      setData(next);
      if (!action || action === "save") {
        setCompany(next.company ?? "");
        setZone(next.timezone ?? localZone);
        setProject(next.project ?? "");
        setReplace(false);
      }
      setRemove("");
      if (action === "invite") {setAccount(""); setRole("member");}
      if (action) setNotice(action === "invite" ? "Invitation created. The recipient can respond on Founder home." : "Workspace updated.");
    } catch {
      if (!action) setData(undefined);
      setNotice("Unable to confirm workspace state. Refresh before trying again.");
    } finally {setBusy(false);}
  }
  useEffect(()=>{void sync();},[]);
  const manage = data?.role === "owner" || data?.role === "admin";
  const inaccessible = data?.mapped && !data.project;

  return <section className="workspace" aria-label="Workspace settings">
    <div className="controls">
      <strong>{data?.company || "Workspace setup"}</strong>
      <button disabled={busy} className="link" onClick={()=>sync()}>Refresh</button>
    </div>
    {(busy || notice) && <p role="status">{busy ? "Checking workspace…" : notice}</p>}
    {data && <>
      {data.invitation && <div className="notice">
        <p>You have an invitation to join as {data.invitation.role}. It expires {new Date(data.invitation.expires_at).toLocaleString()}.</p>
        <div className="controls">
          <Button appearance="primary" isDisabled={busy} onClick={()=>sync("accept")}>Accept invitation</Button>
          <Button isDisabled={busy} onClick={()=>sync("decline")}>Decline</Button>
        </div>
      </div>}
      {data.role !== "guest" && <div className="controls">
        <small>{data.role} · {data.timezone || "Set company and timezone to begin"}</small>
        {data.project && <button className="link" disabled={busy} onClick={()=>review(data.project!)}>Review {data.project}</button>}
        {!data.mapped && data.version>0 && <small>Next step · Map a Jira project</small>}
        {inaccessible && <small>Mapped project unavailable to this account</small>}
      </div>}
      <details open={manage && !data.version}>
        <summary>Settings, team and connections</summary>
        <p>Account ID · {data.account}<br/>Site ID · {data.cloud}</p>
        {data.role === "guest" && data.version === 0 && <div>
          <label>First owner configuration for this account
            <input readOnly value={`WORKSPACE_OWNERS=${data.cloud}=${data.account}`} onFocus={e=>e.target.select()}/>
          </label>
          <small>Use this line in the backend .env only if this account should own the workspace. Restart the backend and refresh here.</small>
        </div>}
        <p>Workspace API and database connected · Jira {data.jira ? "read verified" : "read unavailable"} · Groq {data.ai_configured ? "configured, untested" : "not configured"}</p>
        {data.role==="guest" && !data.invitation && <p>{data.version ?
          "Give the workspace owner your account ID to request an invitation." :
          "Only the backend operator can enable initial setup. Verify the intended owner before configuring access."}</p>}
        {manage && <fieldset disabled={busy}>
          <legend>Company profile</legend>
          <form onSubmit={e=>{e.preventDefault(); void sync("save",{company,timezone:zone,project:project.trim().toUpperCase() || null});}}>
            <label>Company name<input required maxLength={120} value={company} onChange={e=>setCompany(e.target.value)}/></label>
            <label>Workspace timezone<select value={zone} onChange={e=>setZone(e.target.value)}>
              {Array.from(new Set([zone,...zones])).map(z=><option key={z}>{z}</option>)}
            </select></label>
            <label>Jira project key (optional)<input value={project} placeholder="APP" maxLength={100}
              onChange={e=>setProject(e.target.value)}/></label>
            {inaccessible && <label><input type="checkbox" checked={replace} onChange={e=>setReplace(e.target.checked)}/>
              Replace or clear the inaccessible mapping</label>}
            {!data.version && <p>Activating membership limits shared memory to you and accepted members. Existing private drafts stay private.</p>}
            <Button appearance="primary" type="submit" isDisabled={busy || !company.trim() || !!(inaccessible && !replace)}>
              {data.version ? "Save settings" : "Activate workspace"}</Button>
          </form>
          {data.version>0 && <>
            <h3>Team access</h3>
            <p>Use the account ID shown in the recipient’s settings. Invitations appear here in Jira for seven days.</p>
            <form onSubmit={e=>{e.preventDefault();void sync("invite",{account:account.trim(),role});}}>
              <label>Atlassian account ID<input required maxLength={200} value={account} onChange={e=>setAccount(e.target.value)}/></label>
              <label>Role<select value={role} onChange={e=>setRole(e.target.value)}>
                <option value="member">Member</option>
                {data.role==="owner" && <option value="admin">Admin</option>}
              </select></label>
              <Button type="submit" isDisabled={busy || !account.trim()}>Create invitation</Button>
            </form>
            {data.team.map(person=><div className="controls" key={person.account}>
              <span>{person.account} · {person.role} · {person.state}</span>
              {(person.role==="member" || data.role==="owner") && (remove===person.account ?
                <><Button appearance="danger" isDisabled={busy} onClick={()=>sync("revoke",{account:person.account})}>Confirm removal</Button>
                  <Button onClick={()=>setRemove("")}>Cancel</Button></> :
                <button className="link" onClick={()=>setRemove(person.account)}>Remove</button>)}
            </div>)}
          </>}
        </fieldset>}
      </details>
    </>}
  </section>;
}

