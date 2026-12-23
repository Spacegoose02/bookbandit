/** Admin → Connections → AI assistants: the switch, and the address assistants use. */
import { useEffect, useState } from "react";
import { Card, ErrorNote, useAction, useLoad } from "../admin/ui";
import { assistantsApi } from "./api";
import { AddressRow } from "./AssistantSettings";

export function AssistantsCard() {
  const loaded = useLoad(() => assistantsApi.settings());
  const s = loaded.data;
  const [enabled, setEnabled] = useState(false);
  const [publicUrl, setPublicUrl] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const action = useAction();

  useEffect(() => {
    if (!s) return;
    setEnabled(s.enabled);
    // Saved with the switch, so discovery gives out this address even when the proxy hides it.
    setPublicUrl(s.publicUrl || window.location.origin);
  }, [s]);

  const save = () =>
    action.run(async () => {
      setMsg(null);
      const next = await assistantsApi.saveSettings({ enabled, publicUrl: publicUrl.trim() });
      loaded.setData(next);
      setMsg(next.enabled ? "Saved. Grown-ups can now connect assistants from Settings." : "Saved. Assistants can't connect.");
    });

  return (
    <Card title="AI assistants" actions={s ? <span className={`bb-status${s.enabled ? " is-on" : ""}`}>{s.enabled ? "On" : "Off"}</span> : null}>
      <p className="bb-muted bb-small">
        Lets grown-ups connect an assistant like Claude to look things up here: books, and their own reading, highlights and
        shelves. Each connection sees only what its person can see, and can't change anything. Turning this off stops every
        connection.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="bb-field">
          BookBandit's address
          <input className="bb-input bb-mono" type="url" value={publicUrl} placeholder="https://books.example.com" onChange={(e) => setPublicUrl(e.target.value)} />
        </label>
        <p className="bb-muted bb-small bb-assistant-paths">
          The Claude apps reach this from the internet, so it has to be public and start with https://. If your proxy asks people to
          sign in first, let <code>/mcp</code>, <code>/oauth</code> and <code>/.well-known/oauth-*</code> through without that.
        </p>
        {enabled && !publicUrl.trim().startsWith("https://") && (
          <p className="bb-assistant-warn" role="status">
            This address isn't https, so the Claude apps can't use it.
          </p>
        )}
        <label className="bb-field bb-field-inline">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Let assistants connect
        </label>
        <ErrorNote error={loaded.error ?? action.error} />
        {msg && <p className="bb-ok">{msg}</p>}
        <div className="bb-form-actions">
          <button className="bb-btn bb-btn-primary" disabled={action.busy || !s}>
            Save
          </button>
        </div>
      </form>
      {s?.enabled && (
        <div className="bb-field bb-assistant-address">
          Address to give an assistant
          <AddressRow url={s.url} />
        </div>
      )}
    </Card>
  );
}
