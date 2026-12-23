/** Settings → AI assistants: the address to give an assistant, and the ones you let in. Hidden while an admin has it off. */
import { useState } from "react";
import { ErrorNote, timeAgo, useAction, useLoad } from "../admin/ui";
import { useSession } from "../app/session";
import { assistantsApi, type Assistant } from "./api";

export function AssistantSettings() {
  const { me } = useSession();
  return me && !me.isKid ? <Mine /> : null;
}

function Mine() {
  const loaded = useLoad(() => assistantsApi.mine());
  const action = useAction();
  const mine = loaded.data;
  if (!mine?.enabled) return null;

  const disconnect = (a: Assistant) => {
    if (!window.confirm(`Disconnect ${a.name}? It loses access right away.`)) return;
    void action.run(async () => {
      await assistantsApi.disconnect(a.id);
      loaded.setData({ ...mine, items: mine.items.filter((x) => x.id !== a.id) });
    });
  };

  return (
    <section className="bb-settings-section bb-assistants">
      <h2>AI assistants</h2>
      <p className="bb-muted">
        Let an assistant like Claude search the library and see your reading, highlights and shelves. It can't change anything. In
        Claude, add a custom connector with this address, then sign in here when it asks.
      </p>
      <AddressRow url={mine.url} />
      {mine.items.length > 0 && (
        <ul className="bb-assistant-list" aria-label="Connected assistants">
          {mine.items.map((a) => (
            <li key={a.id}>
              <div>
                <strong>{a.name}</strong>
                <div className="bb-muted bb-small">
                  {a.host} · connected {timeAgo(a.createdAt)} · {a.lastUsedAt ? `last used ${timeAgo(a.lastUsedAt)}` : "not used yet"}
                </div>
              </div>
              <button type="button" className="bb-btn" disabled={action.busy} onClick={() => disconnect(a)}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote error={action.error} />
    </section>
  );
}

export function AddressRow({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bb-copy-row">
      <code className="bb-copy-value">{url}</code>
      <button
        type="button"
        className="bb-btn"
        onClick={() => {
          void navigator.clipboard?.writeText(url).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
