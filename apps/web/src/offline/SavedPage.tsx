import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../app/session";
import { BarnabyEmpty } from "../brand/Barnaby";
import { Cover } from "../library/BookCard";
import { useInstall, useOnline } from "./register";
import { listSaved, recheckSaved, removeSaved, sizeLabel, webOfflineSupported, type SavedBook } from "./saved";
import "./offline.css";

/** /saved: the books kept on this device for reading without the internet, and how to install the app. */
export function SavedPage() {
  const { me } = useSession();
  const online = useOnline();
  const [books, setBooks] = useState<SavedBook[] | null>(null);
  const [space, setSpace] = useState<{ used: number; quota: number } | null>(null);
  const userId = me?.id ?? null;

  const load = useCallback(async () => {
    if (!userId) return;
    const list = await listSaved(userId).catch(() => []);
    setBooks(list);
    const est = await navigator.storage?.estimate?.().catch(() => null);
    if (est?.usage != null && est.quota) setSpace({ used: est.usage, quota: est.quota });
    return list;
  }, [userId]);

  useEffect(() => {
    void load().then((list) => {
      // Online: books this person can no longer see (a new rating, removed) leave the device too.
      if (userId && list?.length && navigator.onLine) void recheckSaved(userId, list).then((gone) => {
          if (gone.length) void load();
        });
    });
  }, [load, userId]);

  if (!me) return null;
  const kid = me.isKid;

  return (
    <div className="bb-page bb-saved">
      <h1 className="bb-h1">{kid ? "My saved books" : "Saved on this device"}</h1>
      <p className={`bb-offline-state${online ? "" : " is-offline"}`} role="status">
        <span className="bb-offline-dot" aria-hidden />
        {online
          ? "You're online. Save a book from its page to read it without the internet."
          : "You're offline. These books open anyway, and your place syncs when you're back online."}
      </p>

      {!webOfflineSupported() ? (
        <p className="bb-muted">This browser can't keep books for offline reading. Try Chrome, Edge, Firefox or Safari over https.</p>
      ) : books === null ? (
        <p className="bb-muted">Loading…</p>
      ) : books.length === 0 ? (
        <BarnabyEmpty title={kid ? "No saved books yet" : "Nothing saved yet"} size={140}>
          <p className="bb-muted">Open a book and choose “Save for offline” to take it with you.</p>
          <Link className="bb-btn" to={kid ? "/" : "/browse"}>
            {kid ? "Find a book" : "Go to the library"}
          </Link>
        </BarnabyEmpty>
      ) : (
        <ul className="bb-saved-list">
          {books.map((b) => (
            <li key={b.id} className="bb-saved-row">
              <Link to={`/read/${b.id}`} className="bb-saved-cover" aria-hidden tabIndex={-1}>
                <Cover book={b} />
              </Link>
              <div className="bb-saved-info">
                <strong>{b.title}</strong>
                {b.authors && <span className="bb-muted">{b.authors}</span>}
                <span className="bb-muted bb-small">
                  {b.format.toUpperCase()} · {sizeLabel(b.bytes)}
                </span>
              </div>
              <div className="bb-saved-actions">
                <Link className="bb-btn bb-btn-primary" to={`/read/${b.id}`}>
                  Read
                </Link>
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  aria-label={`Remove ${b.title} from this device`}
                  onClick={() => void removeSaved(me.id, b.id).then(load)}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {space && books && books.length > 0 && (
        <p className="bb-muted bb-small">
          Using {sizeLabel(space.used)} of this device's storage for BookBandit.
        </p>
      )}

      {!kid && <InstallCard />}
    </div>
  );
}

function InstallCard() {
  const { how, install } = useInstall();
  if (!how) return null;
  return (
    <section className="bb-install">
      <h2>{how === "installed" ? "BookBandit is installed" : "Put BookBandit on your home screen"}</h2>
      {how === "prompt" && (
        <>
          <p className="bb-muted">It opens full screen like an app, and your saved books stay put.</p>
          <button type="button" className="bb-btn bb-btn-primary" onClick={() => void install()}>
            Install BookBandit
          </button>
        </>
      )}
      {how === "ios" && (
        <p className="bb-muted">
          In Safari, tap Share, then <strong>Add to Home Screen</strong>. On iPhone and iPad,
          books saved from the home-screen app are kept; ones saved in a Safari tab can be cleared after a few weeks without a
          visit.
        </p>
      )}
      {how === "installed" && <p className="bb-muted">You're using the installed app. Saved books open even with no signal.</p>}
    </section>
  );
}
