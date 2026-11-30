/**
 * Listen and read at the same spot: map a position in the ebook (0..1, the way the web reader's
 * foliate-js counts it) to a time in the audiobook and back.
 *
 * Chapters are the landmarks. Ebook table-of-contents entries and audiobook chapters are matched
 * by title (same words, or the same chapter number), and positions between two matched chapters
 * are interpolated. With fewer than two matches, the whole book is treated as one stretch, which
 * still lands within a few pages for most books.
 */

/** A table-of-contents entry of the ebook, with where it starts (0..1). */
export interface EbookChapterMark {
  title: string;
  percent: number;
}

/** An audiobook chapter, with where it starts in seconds. */
export interface AudioChapterMark {
  title: string;
  start: number;
}

/** A pair of matching spots: this far through the ebook is this many seconds into the audio. */
export interface SyncAnchor {
  percent: number;
  seconds: number;
  /** The chapter title, when the anchor came from a matched chapter. */
  title?: string;
}

export interface SyncMap {
  anchors: SyncAnchor[];
  method: "chapters" | "proportional";
  /** How many chapters matched between the two. */
  matched: number;
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
  eighth: 8, ninth: 9, tenth: 10,
};

function romanToInt(s: string): number | null {
  if (!/^[ivxlc]+$/.test(s)) return null;
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = v[s[i]!]!;
    const next = v[s[i + 1] ?? ""] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 && total < 400 ? total : null;
}

/** "twenty one", "twenty-one", "21", "xxi" → 21. */
function parseNumber(words: string[]): { value: number; used: number } | null {
  const first = words[0];
  if (!first) return null;
  if (/^\d+$/.test(first)) return { value: Number(first), used: 1 };
  const tens = NUMBER_WORDS[first];
  if (tens != null) {
    const unit = NUMBER_WORDS[words[1] ?? ""];
    if (tens >= 20 && tens % 10 === 0 && unit != null && unit > 0 && unit < 10) return { value: tens + unit, used: 2 };
    return { value: tens, used: 1 };
  }
  const roman = romanToInt(first);
  return roman != null ? { value: roman, used: 1 } : null;
}

export interface ChapterKey {
  /** "chapter:3", "part:2" … or null when the title names no number. */
  number: string | null;
  /** The title's own words, without the "Chapter 3" part and track numbers. */
  words: string;
}

function normalize(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[-–—]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const LABELS: Record<string, string> = { chapter: "chapter", ch: "chapter", chap: "chapter", part: "part", book: "book", prologue: "prologue", epilogue: "epilogue" };

/** What a chapter title says about itself, for matching ebook and audio chapters. */
export function chapterKey(title: string): ChapterKey {
  // "03 - Chapter Three" or "03. The Storm": a leading track number before more text.
  const raw = title.replace(/^\s*\d{1,4}\s*[-._):]\s*(?=\S)/, "");
  const words = normalize(raw).split(" ").filter(Boolean);
  let number: string | null = null;
  const rest: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const label = LABELS[words[i]!];
    if (label && !number) {
      if (label === "prologue" || label === "epilogue") {
        number = label;
        continue;
      }
      const n = parseNumber(words.slice(i + 1));
      if (n) {
        number = `${label}:${n.value}`;
        i += n.used;
        continue;
      }
    }
    rest.push(words[i]!);
  }
  // A title that is only a number ("7", "VII") is a chapter number.
  if (!number && rest.length <= 2) {
    const n = parseNumber(rest);
    if (n && n.used === rest.length && /^\d+$|^[ivxlc]+$/.test(rest[0]!)) {
      return { number: `chapter:${n.value}`, words: "" };
    }
  }
  return { number, words: rest.join(" ") };
}

function sameChapter(a: ChapterKey, b: ChapterKey): boolean {
  if (a.words.length >= 3 && a.words === b.words) return true;
  return !!a.number && a.number === b.number;
}

/**
 * Matches audio chapters to ebook chapters in order (each match after the previous one in both
 * lists) and returns the anchors between them, from (0, 0) to (1, duration).
 */
export function buildSyncMap(ebook: EbookChapterMark[], audio: AudioChapterMark[], duration: number): SyncMap {
  const eKeys = ebook.map((c) => chapterKey(c.title));
  const aKeys = audio.map((c) => chapterKey(c.title));
  const pairs: SyncAnchor[] = [];
  let lastE = -1;
  for (let ai = 0; ai < audio.length; ai++) {
    // Look a limited way ahead so one odd title can't swallow the rest of the book.
    for (let ei = lastE + 1; ei < ebook.length && ei <= lastE + 12; ei++) {
      if (!sameChapter(aKeys[ai]!, eKeys[ei]!)) continue;
      pairs.push({ percent: ebook[ei]!.percent, seconds: audio[ai]!.start, title: ebook[ei]!.title });
      lastE = ei;
      break;
    }
  }
  const anchors: SyncAnchor[] = [{ percent: 0, seconds: 0 }];
  for (const p of pairs) {
    const prev = anchors[anchors.length - 1]!;
    // A first chapter at the very start of one side (after opening credits, say) replaces the origin.
    if (anchors.length === 1 && !prev.title && (p.percent === 0 || p.seconds === 0) && p.percent < 1 && p.seconds < duration) {
      anchors[0] = p;
      continue;
    }
    if (p.percent > prev.percent && p.seconds > prev.seconds && p.percent < 1 && p.seconds < duration) anchors.push(p);
  }
  const matched = anchors.filter((a) => a.title).length;
  if (matched < 2) return { anchors: [{ percent: 0, seconds: 0 }, { percent: 1, seconds: Math.max(0, duration) }], method: "proportional", matched };
  if (anchors[0]!.percent > 0 && anchors[0]!.seconds > 0) anchors.unshift({ percent: 0, seconds: 0 });
  anchors.push({ percent: 1, seconds: Math.max(duration, anchors[anchors.length - 1]!.seconds) });
  return { anchors, method: "chapters", matched };
}

function interpolate(anchors: SyncAnchor[], value: number, from: "percent" | "seconds", to: "percent" | "seconds"): number {
  if (anchors.length < 2) return 0;
  const first = anchors[0]!;
  const last = anchors[anchors.length - 1]!;
  if (value <= first[from]) return first[to];
  if (value >= last[from]) return last[to];
  for (let i = 1; i < anchors.length; i++) {
    const a = anchors[i - 1]!;
    const b = anchors[i]!;
    if (value <= b[from]) {
      const span = b[from] - a[from];
      const t = span > 0 ? (value - a[from]) / span : 0;
      return a[to] + t * (b[to] - a[to]);
    }
  }
  return last[to];
}

/** Seconds into the audiobook for a spot this far (0..1) through the ebook. */
export function percentToSeconds(map: Pick<SyncMap, "anchors">, percent: number): number {
  return interpolate(map.anchors, Math.min(1, Math.max(0, percent)), "percent", "seconds");
}

/** How far (0..1) through the ebook a time in the audiobook is. */
export function secondsToPercent(map: Pick<SyncMap, "anchors">, seconds: number): number {
  return interpolate(map.anchors, Math.max(0, seconds), "seconds", "percent");
}

/** Positions further apart than this (fraction of the book) are worth offering a jump. */
export const HANDOFF_MIN_GAP = 0.004;
