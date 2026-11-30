/** The bell in the top bar and the /notifications page. */
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { personalApi } from "./api";
import type { AppNotification } from "./types";
import "./personal.css";

const POLL_MS = 120_000;
const ICON: Record<AppNotification["kind"], string> = {
  "request-approved": "👍",
  "request-declined": "✋",
  "request-ready": "📗",
  "series-next": "📚",
  "author-new": "✍️",
};

export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const location = useLocation();
  useEffect(() => {
    let alive = true;
    const check = () => personalApi.unreadCount().then((n) => alive && setUnread(n), () => undefined);
    void check();
    const t = window.setInterval(check, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [location.pathname]);
  return (
    <Link to="/notifications" className="bb-my-bell" aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}>
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      {unread > 0 && <span className="bb-my-bell-count">{unread > 9 ? "9+" : unread}</span>}
    </Link>
  );
}

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} ${d === 1 ? "day" : "days"} ago`;
  return new Date(ms).toLocaleDateString();
}

export function NotificationsPage() {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const navigate = useNavigate();
  const load = useCallback(() => personalApi.notifications().then((r) => setItems(r.items), () => setItems([])), []);
  useEffect(() => {
    void load();
  }, [load]);

  const unread = items?.filter((n) => !n.read).length ?? 0;
  return (
    <div className="bb-page bb-my-page">
      <div className="bb-my-row bb-my-spread">
        <h1 className="bb-h1">Notifications</h1>
        {unread > 0 && (
          <button className="bb-btn" onClick={() => void personalApi.markRead().then(load)}>
            Mark all read
          </button>
        )}
      </div>
      {!items ? (
        <p className="bb-muted">Loading…</p>
      ) : !items.length ? (
        <p className="bb-muted">
          Nothing yet. You'll hear here when a request is answered, the next book in a series you read arrives, or an author you follow has a new book.
        </p>
      ) : (
        <ul className="bb-my-notes">
          {items.map((n) => (
            <li key={n.id} className={`bb-my-note${n.read ? "" : " is-unread"}`}>
              {n.coverPath ? <img className="bb-my-note-cover" src={n.coverPath} alt="" /> : <span className="bb-my-note-icon" aria-hidden>{ICON[n.kind]}</span>}
              <button
                type="button"
                className="bb-my-note-main"
                onClick={() => {
                  if (!n.read) void personalApi.markRead([n.id]);
                  if (n.link) navigate(n.link);
                  else setItems(items.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
                }}
              >
                <span className="bb-my-note-title">
                  {!n.read && <span className="bb-sr-only">New: </span>}
                  {n.title}
                </span>
                {n.body && <span className="bb-muted bb-small">{n.body}</span>}
                <span className="bb-muted bb-small">{ago(n.createdAt)}</span>
              </button>
              <button
                type="button"
                className="bb-link-btn bb-small"
                aria-label={`Dismiss: ${n.title}`}
                onClick={() => void personalApi.dismiss(n.id).then(() => setItems(items.filter((x) => x.id !== n.id)))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
