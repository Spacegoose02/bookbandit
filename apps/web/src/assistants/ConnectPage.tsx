/** /connect: an AI assistant asks to look things up as the signed-in person, and they say yes or no. */
import { useState } from "react";
import { useLocation } from "react-router";
import { BarnabyLogo } from "../brand/Barnaby";
import { useAction, useLoad } from "../admin/ui";
import { useSession } from "../app/session";
import { assistantsApi } from "./api";

export function ConnectPage() {
  const { me } = useSession();
  const { search } = useLocation();
  if (me?.isKid)
    return (
      <Shell title="Ask a grown-up">
        <p>Only grown-ups can connect an assistant to BookBandit.</p>
      </Shell>
    );
  return <Ask search={search} />;
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bb-page bb-connect">
      <div className="bb-auth-card is-wide">
        <div className="bb-auth-logo">
          <BarnabyLogo size={56} />
        </div>
        <h1 className="bb-auth-title">{title}</h1>
        {children}
      </div>
    </div>
  );
}

function Ask({ search }: { search: string }) {
  const asked = useLoad(() => assistantsApi.readRequest(search), [search]);
  const action = useAction();
  const [leaving, setLeaving] = useState(false);

  if (asked.error)
    return (
      <Shell title="This assistant can't connect">
        <p role="alert">{asked.error}</p>
      </Shell>
    );
  if (!asked.data) return <div className="bb-page-loading" aria-busy="true" />;

  const { client, person } = asked.data;
  const answer = (yes: boolean) =>
    action.run(async () => {
      const { redirect } = await assistantsApi.answer(search, yes);
      setLeaving(true);
      window.location.assign(redirect);
    });

  return (
    <Shell title={`Let ${client.name} see your library?`}>
      <p className="bb-connect-from">
        {client.onThisComputer ? (
          <>
            This request comes from <b>an app on this computer</b>.
          </>
        ) : (
          <>
            This request comes from <b>{client.host}</b>.
          </>
        )}{" "}
        Only allow it if you just started this yourself.
      </p>
      <h2>As {person.displayName}, it can see</h2>
      <ul>
        <li>The books you can see, and their details</li>
        <li>What you're reading and what you've finished</li>
        <li>Your highlights, notes, star ratings and reviews</li>
        <li>Your shelves</li>
      </ul>
      <p className="bb-muted">
        It can't change anything, open the books themselves, or see anyone else's reading. What it looks up is sent to the company
        that runs the assistant. You can disconnect it any time in Settings.
      </p>
      {action.error && (
        <p className="bb-auth-error" role="alert">
          {action.error}
        </p>
      )}
      <div className="bb-connect-actions">
        <button type="button" className="bb-btn bb-btn-primary bb-btn-big" disabled={action.busy || leaving} onClick={() => void answer(true)}>
          Allow
        </button>
        <button type="button" className="bb-btn bb-btn-big" disabled={action.busy || leaving} onClick={() => void answer(false)}>
          Don't allow
        </button>
      </div>
    </Shell>
  );
}
