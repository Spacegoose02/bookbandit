/**
 * Listen and read at the same spot.
 *
 * - Reader: a 🎧 "Listen from here" button, and an offer to jump to where you stopped listening
 *   when that's newer than your reading.
 * - Player: a 📖 "Read from here" button, and an offer to jump to where you stopped reading.
 * - Both pages accept `?at=` (a fraction for the reader, seconds for the player) to open there.
 */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { HANDOFF_MIN_GAP, percentToSeconds, secondsToPercent } from "@bookbandit/shared";
import { formatTime } from "../audio/timeline";
import { handoffApi, type Handoff } from "./api";
import "./handoff.css";

/** `?at=` from the URL, as a number within [min, max], or null. */
export function atParam(search: string, max = Number.POSITIVE_INFINITY): number | null {
  const raw = new URLSearchParams(search).get("at");
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null;
}

/** The chapter (by title) that holds `value` in a list of starts. */
function chapterTitle<T>(items: T[], value: number, startOf: (t: T) => number, titleOf: (t: T) => string): string | null {
  let hit: T | undefined;
  for (const it of items) if (startOf(it) <= value + 1e-6) hit = it;
  return hit ? titleOf(hit) : null;
}

export function audioChapterAt(h: Handoff, seconds: number): string | null {
  return chapterTitle(h.audioChapters, seconds, (c) => c.start, (c) => c.title);
}

export function ebookChapterAt(h: Handoff, percent: number): string | null {
  return chapterTitle(h.ebookChapters, percent, (c) => c.percent, (c) => c.title);
}

/**
 * What to offer when a book opens: the other format's position, when it's newer than this one
 * and far enough away to matter. Pure, for tests.
 */
export function pickOffer(
  h: Handoff,
  opening: "read" | "listen",
  here: { percent: number; updatedAt: number },
): { percent: number; seconds: number; device: string | null; chapter: string | null } | null {
  if (opening === "read") {
    const l = h.listening;
    if (!l || l.finished || l.clientUpdatedAt <= here.updatedAt) return null;
    const percent = secondsToPercent(h, l.seconds);
    if (Math.abs(percent - here.percent) < HANDOFF_MIN_GAP) return null;
    return { percent, seconds: l.seconds, device: l.deviceName, chapter: audioChapterAt(h, l.seconds) ?? ebookChapterAt(h, percent) };
  }
  const r = h.reading;
  if (!r || r.finished || r.clientUpdatedAt <= here.updatedAt) return null;
  if (Math.abs(r.percent - here.percent) < HANDOFF_MIN_GAP) return null;
  const seconds = percentToSeconds(h, r.percent);
  return { percent: r.percent, seconds, device: r.deviceName, chapter: ebookChapterAt(h, r.percent) ?? audioChapterAt(h, seconds) };
}

/** Header button in the reader: open the audiobook at the spot on screen. */
export function ListenHereButton({ bookId, hasAudio, fraction, kid }: { bookId: string; hasAudio: boolean; fraction: number; kid: boolean }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!hasAudio) return null;
  const go = async () => {
    setBusy(true);
    try {
      const h = await handoffApi.get(bookId);
      navigate(`/listen/${bookId}?at=${Math.floor(percentToSeconds(h, fraction))}`);
    } catch {
      navigate(`/listen/${bookId}`);
    }
  };
  return (
    <button className="bb-icon-btn" aria-label="Listen from here" title="Listen from here" disabled={busy} onClick={go}>
      {kid ? "🎧" : "🎧"}
    </button>
  );
}

/** Player button: open the ebook at the spot being heard. */
export function ReadHereButton({ handoff, seconds, onBeforeLeave }: { handoff: Handoff | null; seconds: () => number; onBeforeLeave?: () => void }) {
  const navigate = useNavigate();
  if (!handoff?.hasEbook) return null;
  return (
    <button
      className="bb-btn"
      onClick={() => {
        onBeforeLeave?.();
        navigate(`/read/${handoff.bookId}?at=${secondsToPercent(handoff, seconds()).toFixed(5)}`);
      }}
    >
      <span aria-hidden>📖</span> Read from here
    </button>
  );
}

/** Loads the handoff map once `enabled`. */
export function useHandoff(bookId: string, enabled: boolean): Handoff | null {
  const [h, setH] = useState<Handoff | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    handoffApi.get(bookId).then((x) => live && setH(x), () => undefined);
    return () => {
      live = false;
    };
  }, [bookId, enabled]);
  return h;
}

/**
 * Shown when a book opens and the other format is further along (and newer): "You listened up
 * to Chapter 7 on your phone. Jump there?"
 */
export function HandoffOffer({
  handoff,
  opening,
  here,
  kid,
  onJump,
}: {
  handoff: Handoff | null;
  opening: "read" | "listen";
  /** This format's position when the page opened, and when it was saved. */
  here: { percent: number; updatedAt: number } | null;
  kid: boolean;
  onJump(target: { percent: number; seconds: number }): void;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (!handoff || !here || dismissed) return null;
  const offer = pickOffer(handoff, opening, here);
  if (!offer) return null;
  const where = offer.chapter ? `“${offer.chapter}”` : opening === "read" ? formatTime(offer.seconds) : `${Math.round(offer.percent * 100)}%`;
  const verb = opening === "read" ? "listened" : "read";
  const text = kid
    ? opening === "read"
      ? `You were listening at ${where}. Jump there?`
      : `You were reading at ${where}. Keep going from there?`
    : `You ${verb} up to ${where}${offer.device ? ` on ${offer.device}` : ""}. Pick up there?`;
  return (
    <div className="bb-handoff-offer" role="status">
      <span aria-hidden className="bb-handoff-icon">
        {opening === "read" ? "🎧" : "📖"}
      </span>
      <span className="bb-handoff-text">{text}</span>
      <button
        className="bb-btn bb-btn-primary"
        onClick={() => {
          setDismissed(true);
          onJump(offer);
        }}
      >
        {kid ? "Yes!" : "Jump there"}
      </button>
      <button className="bb-btn bb-btn-ghost" onClick={() => setDismissed(true)}>
        {kid ? "Stay here" : "Stay"}
      </button>
    </div>
  );
}

/** Reader overlay: loads the map when the book has audio and offers the listening spot. */
export function ReaderHandoffOffer({
  bookId,
  hasAudio,
  ready,
  fraction,
  kid,
  skip,
  goToFraction,
}: {
  bookId: string;
  hasAudio: boolean;
  ready: boolean;
  fraction: number;
  kid: boolean;
  /** The page was opened at an exact spot (`?at=`): nothing to offer. */
  skip: boolean;
  goToFraction(f: number): void;
}) {
  const handoff = useHandoff(bookId, ready && hasAudio && !skip);
  const [here, setHere] = useState<{ percent: number; updatedAt: number } | null>(null);
  useEffect(() => {
    // Freeze "where the reader opened" once the map arrives, so turning pages doesn't re-offer.
    if (handoff && !here) setHere({ percent: fraction, updatedAt: handoff.reading?.clientUpdatedAt ?? 0 });
  }, [handoff, here, fraction]);
  if (skip) return null;
  return <HandoffOffer handoff={handoff} opening="read" here={here} kid={kid} onJump={(t) => goToFraction(t.percent)} />;
}
