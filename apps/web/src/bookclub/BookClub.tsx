/**
 * Family book club: a card on the book page, the club page (/club/:id), and the reader's 👥
 * panel with the club's margin notes and "add a note on this page".
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import type { ReadingLocator } from "@bookbandit/shared";
import { useSession } from "../app/session";
import { BarnabyEmpty } from "../brand/Barnaby";
import { clubApi, type Club, type ClubMember, type ClubNote, type ClubPerson } from "./api";
import "./bookclub.css";

const pct = (f: number) => `${Math.round(f * 100)}%`;

function Avatar({ person, size = 36 }: { person: Pick<ClubPerson, "displayName" | "avatar">; size?: number }) {
  const emoji = person.avatar && !/^https?:|^\//.test(person.avatar) ? person.avatar : null;
  return (
    <span className="bb-club-avatar" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden>
      {emoji ?? person.displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Everyone's place in the book on one track. */
export function MemberTrack({ members }: { members: ClubMember[] }) {
  return (
    <ul className="bb-club-members" aria-label="Where everyone is">
      {members.map((m) => (
        <li key={m.id} className={m.me ? "is-me" : undefined}>
          <Avatar person={m} size={32} />
          <span className="bb-club-member-name">
            {m.displayName}
            {m.me ? " (you)" : ""}
          </span>
          <span className="bb-club-bar" aria-hidden>
            <span style={{ width: pct(m.percent) }} />
          </span>
          <span className="bb-muted bb-small">{m.finished ? "Finished" : pct(m.percent)}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- book page card

/** "Book club" section on the book page: my clubs for this book, and starting one. */
export function BookClubCard({ bookId }: { bookId: string }) {
  const { me } = useSession();
  const kid = !!me?.isKid;
  const [clubs, setClubs] = useState<Club[] | null>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    clubApi.clubs(bookId).then(setClubs, () => setClubs([]));
  }, [bookId]);
  if (!clubs || (kid && clubs.length === 0)) return null;
  return (
    <section className="bb-club-card" aria-label="Book club">
      <div className="bb-club-card-head">
        <h2 className="bb-h2">{kid ? "👥 Reading together" : "👥 Book club"}</h2>
        {!kid && !starting && (
          <button className="bb-btn" onClick={() => setStarting(true)}>
            {clubs.length ? "Start another" : "Start a book club"}
          </button>
        )}
      </div>
      {clubs.length === 0 && !starting && (
        <p className="bb-muted">Read this one together: share margin notes, see where everyone is, and reply to each other. Nobody sees notes from further on until they get there.</p>
      )}
      {clubs.map((c) => (
        <Link key={c.id} to={`/club/${c.id}`} className="bb-club-link">
          <strong>{c.name}</strong>
          <span className="bb-muted bb-small">
            {c.members.map((m) => m.displayName).join(", ")} · {c.noteCount} {c.noteCount === 1 ? "note" : "notes"}
          </span>
          <MemberTrack members={c.members} />
        </Link>
      ))}
      {starting && <StartClub bookId={bookId} onDone={(c) => (setStarting(false), c && setClubs((cs) => [...(cs ?? []), c]))} />}
    </section>
  );
}

function StartClub({ bookId, onDone }: { bookId: string; onDone(c: Club | null): void }) {
  const [people, setPeople] = useState<(ClubPerson & { role: string })[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    clubApi.people(bookId).then(setPeople, () => setPeople([]));
  }, [bookId]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await clubApi.create({ bookId, name: name.trim() || undefined, memberIds: [...picked] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };
  return (
    <form className="bb-club-start" onSubmit={submit}>
      <label className="bb-field">
        <span>Name (optional)</span>
        <input className="bb-input" value={name} maxLength={80} placeholder="Bedtime book club" onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset className="bb-club-people">
        <legend>Who's reading with you?</legend>
        {people == null && <p className="bb-muted">Loading…</p>}
        {people?.length === 0 && <p className="bb-muted">Nobody else in the family can open this book.</p>}
        {people?.map((p) => (
          <label key={p.id} className="bb-club-person">
            <input
              type="checkbox"
              checked={picked.has(p.id)}
              onChange={(e) =>
                setPicked((s) => {
                  const n = new Set(s);
                  if (e.target.checked) n.add(p.id);
                  else n.delete(p.id);
                  return n;
                })
              }
            />
            <Avatar person={p} size={28} />
            {p.displayName}
            {p.role === "kid" && <span className="bb-muted bb-small">kid</span>}
          </label>
        ))}
        <p className="bb-muted bb-small">Only people who can open this book are listed. Kids can be added by their parent.</p>
      </fieldset>
      {error && <p className="bb-error">{error}</p>}
      <div className="bb-club-actions">
        <button className="bb-btn bb-btn-primary" disabled={busy}>
          Start the club
        </button>
        <button type="button" className="bb-btn bb-btn-ghost" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- notes

function readHref(bookId: string, n: ClubNote): string {
  return `/read/${bookId}?at=${n.percent.toFixed(5)}`;
}

function NoteCard({ clubId, bookId, n, kid, onChange, onReveal, compact, onOpen }: {
  clubId: string;
  bookId: string;
  n: ClubNote;
  kid: boolean;
  onChange(): void;
  onReveal(): void;
  compact?: boolean;
  /** In the reader: jump there instead of following a link. */
  onOpen?(n: ClubNote): void;
}) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  if (n.ahead && n.quote == null && n.note == null)
    return (
      <li className="bb-club-note is-ahead">
        <Avatar person={n.author} size={32} />
        <div>
          <p>
            <strong>{n.author.displayName}</strong> left a note at {pct(n.percent)}
            {n.replyCount ? ` (${n.replyCount} ${n.replyCount === 1 ? "reply" : "replies"})` : ""}.
          </p>
          <p className="bb-muted bb-small">{kid ? "Keep reading to unlock it! 🔒" : "It's further on than you are, so it's hidden."}</p>
          <button className="bb-btn bb-btn-ghost bb-btn-small" onClick={onReveal}>
            {kid ? "Peek (spoilers!)" : "Show anyway"}
          </button>
        </div>
      </li>
    );
  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!reply.trim()) return;
    setBusy(true);
    try {
      await clubApi.reply(clubId, n.id, reply.trim());
      setReply("");
      onChange();
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className={`bb-club-note${n.ahead ? " is-revealed" : ""}`}>
      <Avatar person={n.author} size={32} />
      <div className="bb-club-note-body">
        <p className="bb-club-note-head">
          <strong>{n.author.displayName}</strong>
          <span className="bb-muted bb-small">at {pct(n.percent)}</span>
          {onOpen ? (
            <button className="bb-btn bb-btn-ghost bb-btn-small" onClick={() => onOpen(n)}>
              Go there
            </button>
          ) : (
            <Link className="bb-btn bb-btn-ghost bb-btn-small" to={readHref(bookId, n)}>
              Read there
            </Link>
          )}
          {n.mine && !compact && (
            <button
              className="bb-icon-btn bb-small"
              aria-label="Remove from the club"
              onClick={() => void clubApi.removeNote(clubId, n.id).then(onChange)}
            >
              🗑
            </button>
          )}
        </p>
        {n.quote && <blockquote className={`bb-club-quote is-${n.color ?? "yellow"}`}>{n.quote}</blockquote>}
        {n.note && <p className="bb-club-note-text">{n.note}</p>}
        {n.replies.length > 0 && (
          <ul className="bb-club-replies">
            {n.replies.map((r) => (
              <li key={r.id}>
                <Avatar person={r.author} size={24} />
                <span>
                  <strong>{r.author.displayName}</strong> {r.body}
                </span>
              </li>
            ))}
          </ul>
        )}
        <form className="bb-club-reply" onSubmit={sendReply}>
          <input className="bb-input" value={reply} maxLength={2000} placeholder={kid ? "Say something back…" : "Reply…"} aria-label="Reply" onChange={(e) => setReply(e.target.value)} />
          <button className="bb-btn" disabled={busy || !reply.trim()}>
            Reply
          </button>
        </form>
      </div>
    </li>
  );
}

function useNotes(clubId: string | null) {
  const [notes, setNotes] = useState<ClubNote[] | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [revealAll, setRevealAll] = useState(false);
  const load = useCallback(() => {
    if (!clubId) return;
    clubApi.notes(clubId, revealed.size > 0 || revealAll).then(setNotes, () => setNotes([]));
  }, [clubId, revealed, revealAll]);
  useEffect(load, [load]);
  // Only the notes someone chose to peek at are shown in full.
  const shown = notes?.map((n) =>
    n.ahead && !revealAll && !revealed.has(n.id) ? { ...n, quote: null, note: null, locator: null, replies: [] } : n,
  );
  return { notes: shown ?? null, reload: load, reveal: (id: string) => setRevealed((s) => new Set(s).add(id)), revealAll, setRevealAll };
}

// ---------------------------------------------------------------- club page

export function ClubPage() {
  const { id = "" } = useParams();
  const { me } = useSession();
  const kid = !!me?.isKid;
  const [club, setClub] = useState<Club | null>(null);
  const [missing, setMissing] = useState(false);
  const { notes, reload, reveal } = useNotes(club ? club.id : null);
  useEffect(() => {
    clubApi.club(id).then(setClub, () => setMissing(true));
  }, [id]);
  if (missing)
    return (
      <BarnabyEmpty title="Barnaby can't find that book club">
        <Link className="bb-btn" to="/">
          Back to books
        </Link>
      </BarnabyEmpty>
    );
  if (!club) return <div className="bb-page bb-muted">Loading…</div>;
  const aheadCount = notes?.filter((n) => n.ahead && n.quote == null && n.note == null).length ?? 0;
  return (
    <div className="bb-page bb-club-page">
      <header className="bb-club-hero">
        {club.book.coverPath && <img className="bb-club-cover" src={club.book.coverPath} alt="" />}
        <div>
          <p className="bb-muted bb-small">{kid ? "Reading together" : "Book club"}</p>
          <h1 className="bb-h1">{club.name}</h1>
          <p>
            <Link to={`/book/${club.book.id}`}>{club.book.title}</Link>
          </p>
          <div className="bb-club-actions">
            <Link className="bb-btn bb-btn-primary" to={`/read/${club.book.id}`}>
              {kid ? "📖 Keep reading" : "📖 Open the book"}
            </Link>
            {!club.canManage && (
              <button className="bb-btn bb-btn-ghost" onClick={() => void clubApi.leave(club.id).then(() => setMissing(true))}>
                Leave
              </button>
            )}
          </div>
        </div>
      </header>

      <section aria-label="Where everyone is">
        <h2 className="bb-h2">Where everyone is</h2>
        <MemberTrack members={club.members} />
      </section>

      <section aria-label="Margin notes">
        <h2 className="bb-h2">Margin notes</h2>
        <p className="bb-muted bb-small">
          Share a highlight from the reader, or add a note with 👥 while you read.
          {aheadCount > 0 && ` ${aheadCount} ${aheadCount === 1 ? "note is" : "notes are"} further on than you, so ${aheadCount === 1 ? "it's" : "they're"} hidden.`}
        </p>
        {notes?.length === 0 && <p className="bb-muted">No notes yet. Be the first!</p>}
        <ol className="bb-club-notes">
          {notes?.map((n) => <NoteCard key={n.id} clubId={club.id} bookId={club.book.id} n={n} kid={kid} onChange={reload} onReveal={() => reveal(n.id)} />)}
        </ol>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- reader

/**
 * Reader hook: a 👥 header button when this book has a club, opening the club's notes and a box
 * to leave a note on the page on screen.
 */
export function ReaderClubButton({
  bookId,
  ready,
  kid,
  locator,
  quote,
  goTo,
}: {
  bookId: string;
  ready: boolean;
  kid: boolean;
  /** Where the reader is now. */
  locator: ReadingLocator | null;
  /** Selected text, if any, to share as a highlight. */
  quote?: string | null;
  goTo(locator: ReadingLocator, percent: number): void;
}) {
  const [clubs, setClubs] = useState<Club[]>([]);
  const [open, setOpen] = useState(false);
  const [clubId, setClubId] = useState<string | null>(null);
  const { notes, reload, reveal } = useNotes(open ? clubId : null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!ready) return;
    clubApi.clubs(bookId).then((cs) => {
      setClubs(cs);
      setClubId(cs[0]?.id ?? null);
    }, () => undefined);
  }, [bookId, ready]);
  if (!clubs.length) return null;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!clubId || !locator || !text.trim()) return;
    setBusy(true);
    try {
      await clubApi.share(clubId, { locator, note: text.trim(), ...(quote ? { text: quote } : {}) });
      setText("");
      reload();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button className="bb-icon-btn" aria-label="Book club notes" aria-pressed={open} title="Book club" onClick={() => setOpen((o) => !o)}>
        👥
      </button>
      {open && (
        <aside className="bb-panel bb-club-panel" role="dialog" aria-label="Book club">
          <button className="bb-panel-close bb-icon-btn" onClick={() => setOpen(false)} aria-label="Close">
            ✕
          </button>
          <div className="bb-panel-body">
            <h2>{kid ? "Reading together" : "Book club"}</h2>
            {clubs.length > 1 ? (
              <select className="bb-input" value={clubId ?? ""} onChange={(e) => setClubId(e.target.value)} aria-label="Club">
                {clubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <p className="bb-muted">
                <Link to={`/club/${clubs[0]!.id}`}>{clubs[0]!.name}</Link>
              </p>
            )}
            <MemberTrack members={clubs.find((c) => c.id === clubId)?.members ?? []} />
            <form className="bb-club-add" onSubmit={add}>
              <label className="bb-field">
                <span>{kid ? "Leave a note on this page" : "Note on this page"}</span>
                <textarea className="bb-input" rows={2} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} placeholder={kid ? "What do you think? 💭" : "What struck you here?"} />
              </label>
              <button className="bb-btn bb-btn-primary" disabled={busy || !text.trim() || !locator}>
                Share with the club
              </button>
            </form>
            <ol className="bb-club-notes is-compact">
              {notes?.map((n) => (
                <NoteCard
                  key={n.id}
                  clubId={clubId!}
                  bookId={bookId}
                  n={n}
                  kid={kid}
                  compact
                  onChange={reload}
                  onReveal={() => reveal(n.id)}
                  onOpen={(x) => {
                    if (x.locator) goTo(x.locator, x.percent);
                    setOpen(false);
                  }}
                />
              ))}
            </ol>
          </div>
        </aside>
      )}
    </>
  );
}

/**
 * Highlight menu action: share this highlight with the book's club ("Share to <club>" for each
 * club). Nothing shows when the book has no club.
 */
export function ShareToClubButtons({ bookId, bookmarkId, onShared }: { bookId: string; bookmarkId: string; onShared(message: string): void }) {
  const [clubs, setClubs] = useState<Club[]>([]);
  useEffect(() => {
    clubApi.clubs(bookId).then(setClubs, () => setClubs([]));
  }, [bookId]);
  return (
    <>
      {clubs.map((c) => (
        <button
          key={c.id}
          className="bb-btn"
          onClick={() =>
            void clubApi.share(c.id, { bookmarkId }).then(
              () => onShared(`Shared with ${c.name}`),
              () => onShared("Couldn't share that"),
            )
          }
        >
          👥 {clubs.length > 1 ? c.name : "Share to book club"}
        </button>
      ))}
    </>
  );
}
