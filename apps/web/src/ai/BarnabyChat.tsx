import { Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BarnabyAvatar } from "../brand/Barnaby";
import { requestsApi } from "../requests/api";
import { aiApi, type AiMessage, type AiMissingRequest, type AiSource, type AiStatus } from "./api";

const KID_STARTERS = [
  "Find me a funny book 😂",
  "Tell me a dinosaur fact 🦖",
  "What does “enormous” mean?",
  "What should I read next? 📚",
];
const ADULT_STARTERS = [
  "What should I read next?",
  "Something cozy for a rainy evening",
  "Which books here are good for a 9 year old?",
  "Find me a short mystery",
];
/** The first book starter asks for the "story so far" recap (a whole-book, spoiler-free summary and who's who). */
const RECAP_KID = "📜 What's happened so far?";
const RECAP = "📜 Story so far, and who's who";
const BOOK_STARTERS_KID = [RECAP_KID, "What does a hard word mean?"];
const BOOK_STARTERS = [RECAP, "Explain the last chapter", "What themes are showing up?"];

export interface BarnabyChatProps {
  status: AiStatus;
  name: string;
  kid: boolean;
  /** Spoiler-free chat about this book. */
  book?: { id: string; title: string } | null;
  conversationId?: string | null;
  onConversation?: (id: string) => void;
  /** Read-only view (parent log). */
  messages?: AiMessage[];
  readOnly?: boolean;
}

export function BarnabyChat({
  status,
  name,
  kid,
  book,
  conversationId,
  onConversation,
  messages: given,
  readOnly,
}: BarnabyChatProps) {
  const [messages, setMessages] = useState<AiMessage[]>(given ?? []);
  const [convId, setConvId] = useState<string | null>(conversationId ?? null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  /** The reply so far, while Barnaby is writing it (grown-ups' chats stream; kids' arrive whole). */
  const [partial, setPartial] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [web, setWeb] = useState(false);
  const [remaining, setRemaining] = useState(status.remainingToday);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (given) return setMessages(given);
    setConvId(conversationId ?? null);
    if (!conversationId) return setMessages([]);
    aiApi.conversation(conversationId).then(
      (c) => setMessages(c.messages),
      () => setMessages([]),
    );
  }, [conversationId, given]);

  useEffect(() => {
    if (readOnly) return;
    end.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [messages, sending, partial, readOnly]);

  async function send(message: string, opts: { recap?: boolean } = {}) {
    const trimmed = message.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    const pending: AiMessage = {
      id: "pending",
      role: "user",
      content: trimmed,
      moderation: null,
      createdAt: Date.now(),
      sources: [],
    };
    setMessages((m) => [...m, pending]);
    setText("");
    setPartial("");
    try {
      const r =
        opts.recap && book
          ? await aiApi.storySoFar(book.id)
          : await aiApi.chatStream(
              {
                message: trimmed,
                conversationId: convId ?? undefined,
                bookId: convId ? undefined : book?.id,
                webSearch: web || undefined,
              },
              (piece) => setPartial((p) => p + piece),
            );
      setPartial("");
      setMessages((m) => [...m.filter((x) => x !== pending), r.message, r.reply]);
      setRemaining(r.remainingToday);
      if (r.conversationId !== convId) {
        setConvId(r.conversationId);
        onConversation?.(r.conversationId);
      }
      if (r.searchError) setError(kid ? "Barnaby couldn't search the web just now." : `Web search failed: ${r.searchError}`);
    } catch (e) {
      setMessages((m) => m.filter((x) => x !== pending));
      setPartial("");
      setText(trimmed);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send(text);
  };

  const starters = book ? (kid ? BOOK_STARTERS_KID : BOOK_STARTERS) : kid ? KID_STARTERS : ADULT_STARTERS;
  const greeting = book
    ? kid
      ? `Let's talk about “${book.title}”! I only know the story up to where you are, so no spoilers. 🤫`
      : `Ask me anything about “${book.title}”. I only use the pages you've already read, so no spoilers.`
    : kid
      ? `Hi ${name}! I'm Barnaby. 🦝 Ask me about books, words or fun facts!`
      : `Hi ${name}, I'm Barnaby. I can find books in your library, answer questions${status.webSearch ? " (with the web if you like)" : ""}, and chat about what you're reading.`;

  return (
    <div className={`bb-chat${kid ? " is-kid" : ""}`}>
      <div className="bb-chat-log" role="log" aria-live="polite" aria-label="Chat with Barnaby">
        {!readOnly && (
          <BarnabyRow>
            <p>{greeting}</p>
          </BarnabyRow>
        )}
        {messages.map((m) =>
          m.role === "assistant" ? (
            <BarnabyRow key={m.id} note={readOnly ? m.moderation : null}>
              <MessageText text={m.content} sources={m.sources} />
              <SourceList sources={m.sources} kid={kid} />
              <MissingBooks sources={m.sources} kid={kid} readOnly={!!readOnly} />
            </BarnabyRow>
          ) : (
            <div key={m.id} className="bb-chat-me">
              <div className="bb-chat-me-bubble">
                {m.content}
                {readOnly && m.moderation && <ModerationTag note={m.moderation} />}
              </div>
            </div>
          ),
        )}
        {sending && partial && (
          <BarnabyRow>
            <p className="bb-chat-streaming">{withoutTags(partial)}</p>
          </BarnabyRow>
        )}
        {sending && !partial && (
          <div className="bb-chat-row">
            <BarnabyAvatar size={kid ? 52 : 40} thinking />
            <div className="bb-chat-bubble">
              <span className="bb-dots" aria-label="Barnaby is thinking">
                <i />
                <i />
                <i />
              </span>
            </div>
          </div>
        )}
        {!readOnly && messages.length === 0 && !sending && (
          <div className="bb-chat-starters">
            {starters.map((s) => (
              <button
                key={s}
                type="button"
                className={`bb-chip${s === RECAP || s === RECAP_KID ? " is-recap" : ""}`}
                onClick={() => void send(s, { recap: s === RECAP || s === RECAP_KID })}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        <div ref={end} />
      </div>
      {error && (
        <p className="bb-chat-error" role="alert">
          {error}
        </p>
      )}
      {!readOnly && (
        <form className="bb-chat-form" onSubmit={onSubmit}>
          {status.webSearch && !book && (
            <label className="bb-chat-web" title="Look things up on the web">
              <input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} />
              <span aria-hidden>🌐</span> {kid ? "Look it up" : "Search the web"}
            </label>
          )}
          <div className="bb-chat-input">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(text);
                }
              }}
              rows={1}
              maxLength={kid ? 500 : 4000}
              placeholder={kid ? "Ask Barnaby…" : book ? "Ask about this book…" : "Ask Barnaby anything…"}
              aria-label="Message to Barnaby"
              disabled={sending}
            />
            <button
              className="bb-btn bb-btn-primary bb-chat-send"
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send"
            >
              {kid ? "Send 🚀" : "Send"}
            </button>
          </div>
          {kid && remaining != null && (
            <p className="bb-chat-left" aria-live="polite">
              ⭐ {remaining} {remaining === 1 ? "question" : "questions"} left today
            </p>
          )}
        </form>
      )}
    </div>
  );
}

function BarnabyRow({ children, note }: { children: ReactNode; note?: string | null }) {
  return (
    <div className="bb-chat-row">
      <BarnabyAvatar size={40} />
      <div className="bb-chat-bubble">
        {children}
        {note && <ModerationTag note={note} />}
      </div>
    </div>
  );
}

/** Plain text with paragraphs, simple "- " lists and [n] citations linked to their source. */
function MessageText({ text, sources }: { text: string; sources: AiSource[] }) {
  const web = sources.filter((s) => s.kind === "web");
  const blocks = text.split(/\n{2,}/);
  const inline = (line: string) =>
    line.split(/(\[\d+\])/g).map((part, i) => {
      const m = /^\[(\d+)\]$/.exec(part);
      const src = m ? web[Number(m[1]) - 1] : undefined;
      return src?.url ? (
        <sup key={i}>
          <a href={src.url} target="_blank" rel="noreferrer noopener" title={src.title}>
            {m![1]}
          </a>
        </sup>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      );
    });
  return (
    <>
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        const isItem = (l: string) => /^\s*([-*•]|\d+\.)\s+/.test(l);
        // "Who's who:" followed by a list: a heading line, then the list.
        if (lines.length > 2 && !isItem(lines[0]!) && lines.slice(1).every(isItem))
          return (
            <Fragment key={i}>
              <p>{inline(lines[0]!)}</p>
              <ul>
                {lines.slice(1).map((l, j) => (
                  <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""))}</li>
                ))}
              </ul>
            </Fragment>
          );
        if (lines.every(isItem))
          return (
            <ul key={i}>
              {lines.map((l, j) => (
                <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""))}</li>
              ))}
            </ul>
          );
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        );
      })}
    </>
  );
}

function SourceList({ sources, kid }: { sources: AiSource[]; kid: boolean }) {
  const books = sources.filter((s) => s.kind === "book" && s.bookId);
  const web = sources.filter((s) => s.kind === "web" && s.url);
  if (!books.length && !web.length) return null;
  return (
    <div className="bb-chat-sources">
      {books.map((b) => (
        <Link key={b.bookId} className="bb-chip is-book" to={kid ? `/read/${b.bookId}` : `/book/${b.bookId}`}>
          <span aria-hidden>📖</span> {b.title}
        </Link>
      ))}
      {web.length > 0 && (
        <ol className="bb-chat-web-sources">
          {web.map((w) => (
            <li key={w.url}>
              <a href={w.url!} target="_blank" rel="noreferrer noopener">
                {w.title}
              </a>{" "}
              <span className="bb-muted">{hostOf(w.url!)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Barnaby's book tags ([[missing: …]]) while a reply is still streaming in; the server strips them from the saved reply. */
function withoutTags(text: string) {
  return text.replace(/\[\[[^\]]*(\]\]?|$)/g, "").replace(/\n{3,}/g, "\n\n");
}

type MissingStatus = AiMissingRequest["status"];

/** What a request's status looks like on the chip, for kids and grown-ups. */
function missingLabel(r: AiMissingRequest, kid: boolean): { icon: string; text: string } {
  const s: MissingStatus = r.status;
  if (s === "done") return r.book ? { icon: "📖", text: kid ? "It's here!" : "In the library" } : { icon: "📥", text: kid ? "Almost here" : "In the Inbox" };
  if (s === "pending") return { icon: "⏳", text: kid ? "Asked! A grown-up will check" : "Requested, waiting for approval" };
  if (s === "approved" || s === "downloading") return { icon: "🚚", text: kid ? "On its way!" : s === "downloading" ? "Downloading" : "Approved" };
  if (s === "declined") return { icon: "✋", text: kid ? "Not this time" : "Declined" };
  return { icon: "🔎", text: kid ? "A grown-up is looking for it" : "Download failed" };
}

/** Books Barnaby named that aren't in the library, with their request or an "Ask for this book" button. */
function MissingBooks({ sources, kid, readOnly }: { sources: AiSource[]; kid: boolean; readOnly: boolean }) {
  const missing = sources.filter((s) => s.kind === "missing");
  const [asked, setAsked] = useState<Record<string, AiMissingRequest | { owned: { id: string; title: string } }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!missing.length) return null;

  async function ask(b: AiSource) {
    setBusy(b.title);
    setError(null);
    try {
      const r = await requestsApi.create({ title: b.title, author: b.author ?? undefined, note: kid ? "Barnaby suggested this one." : undefined });
      setAsked((a) => ({
        ...a,
        [b.title]:
          r.kind === "owned"
            ? { owned: r.book }
            : { id: r.request.id, status: r.request.status, note: r.request.note, book: r.request.book, waitingForReview: r.request.waitingForReview },
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="bb-chat-missing">
      <p className="bb-chat-missing-head">{kid ? "Not in our library yet" : "Not in the library yet"}</p>
      <ul>
        {missing.map((b) => {
          const local = asked[b.title];
          const owned = local && "owned" in local ? local.owned : null;
          const req = local && !("owned" in local) ? local : (b.request ?? null);
          const label = req ? missingLabel(req, kid) : null;
          return (
            <li key={b.title}>
              <span className="bb-chat-missing-title">
                <b>{b.title}</b>
                {b.author && <span className="bb-muted"> · {b.author}</span>}
              </span>
              {owned ? (
                <Link className="bb-chip is-book" to={kid ? `/read/${owned.id}` : `/book/${owned.id}`}>
                  <span aria-hidden>📖</span> {kid ? "We have it!" : "Already in the library"}
                </Link>
              ) : req?.book ? (
                <Link className="bb-chip is-book" to={kid ? `/read/${req.book.id}` : `/book/${req.book.id}`}>
                  <span aria-hidden>{label!.icon}</span> {label!.text}
                </Link>
              ) : label ? (
                <span className={`bb-chat-missing-status is-${req!.status}`} title={req!.note ?? undefined}>
                  <span aria-hidden>{label.icon}</span> {label.text}
                </span>
              ) : readOnly ? (
                <span className="bb-muted">Not requested</span>
              ) : (
                <button type="button" className="bb-chip is-ask" disabled={busy === b.title} onClick={() => void ask(b)}>
                  <span aria-hidden>🙋</span> {busy === b.title ? "Asking…" : kid ? "Ask for this book" : "Request this book"}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="bb-chat-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const NOTE_LABELS: Record<string, string> = {
  blocked: "Blocked",
  rewritten: "Answer replaced",
  redacted: "Personal details removed",
  canned: "Safety reply",
};

export function ModerationTag({ note }: { note: string }) {
  const [kind, detail] = note.split(":");
  return (
    <span className={`bb-mod-tag is-${kind}`}>
      {NOTE_LABELS[kind ?? ""] ?? kind}
      {detail ? `: ${detail.replace(/_/g, " ").replace(/,/g, ", ")}` : ""}
    </span>
  );
}
