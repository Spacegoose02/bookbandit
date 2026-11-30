/** Small, DOM-free helpers for the reader's highlights, notes, time-left label and tap zones. */
import type { Bookmark } from "../api/types";

export const HIGHLIGHT_COLORS = [
  { id: "yellow", label: "Yellow", css: "#ffd43b" },
  { id: "green", label: "Green", css: "#69db7c" },
  { id: "blue", label: "Blue", css: "#74c0fc" },
  { id: "pink", label: "Pink", css: "#f783ac" },
] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number]["id"];

/** CSS color for a stored highlight color. Unknown or missing colors fall back to yellow. */
export function highlightCss(color: string | null | undefined): string {
  const named = HIGHLIGHT_COLORS.find((c) => c.id === color);
  if (named) return named.css;
  if (color && /^#[0-9a-fA-F]{3,8}$/.test(color)) return color;
  return HIGHLIGHT_COLORS[0].css;
}

/** Highlighted passages are stored as kind "highlight" with an EPUB range CFI. */
export function isHighlight(b: Bookmark): b is Bookmark & { locator: { kind: "epub"; cfi: string; percent: number } } {
  return b.kind === "highlight" && b.locator.kind === "epub" && !!b.locator.cfi;
}

/** Highlights are capped at what the sync API accepts. */
export function clipHighlightText(text: string, max = 5000): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** "less than a minute", "12 min", "3 h 5 min". */
export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) return "less than a minute";
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

export type FooterMode = "chapter" | "book" | "location";
export const FOOTER_MODES: FooterMode[] = ["chapter", "book", "location"];

export interface FooterLoc {
  fraction?: number;
  location?: { current: number; total: number };
  time?: { section: number; total: number };
}

/** The reading-position label under the slider. Click cycles chapter time → book time → location. */
export function footerLabel(mode: FooterMode, loc: FooterLoc | null | undefined): string {
  const pct = `${Math.round((loc?.fraction ?? 0) * 100)}%`;
  if (!loc) return pct;
  if (mode === "chapter" && loc.time) return `${pct} · ${formatMinutes(loc.time.section)} left in chapter`;
  if (mode === "book" && loc.time) return `${pct} · ${formatMinutes(loc.time.total)} left in book`;
  if (loc.location) return `${pct} · loc ${loc.location.current + 1} of ${loc.location.total}`;
  return pct;
}

export function nextFooterMode(mode: FooterMode): FooterMode {
  return FOOTER_MODES[(FOOTER_MODES.indexOf(mode) + 1) % FOOTER_MODES.length]!;
}

/**
 * Where a tap on the page landed, by its x position across the reading area.
 * The middle 40% shows or hides the toolbars; the outer parts turn the page.
 */
export function tapZone(x: number, left: number, width: number): "prev" | "middle" | "next" {
  if (width <= 0) return "middle";
  const f = (x - left) / width;
  if (f < 0.3) return "prev";
  if (f > 0.7) return "next";
  return "middle";
}
