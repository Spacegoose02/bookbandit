/**
 * Comic and manga page layout, kept free of React and the DOM so it can be tested:
 * which pages share a two-page spread, which way the pages run, and what a tap, swipe or
 * arrow key means in left-to-right comics and right-to-left manga.
 */

export type Direction = "ltr" | "rtl";
/** "auto" shows two pages side by side on a wide (landscape) screen, one on a tall one. */
export type Layout = "auto" | "single" | "double" | "webtoon";
export type Fit = "screen" | "width" | "height" | "original";

export interface ComicPrefs {
  layout: Layout;
  fit: Fit;
  /** In two-page view, show the cover on its own so the spreads that follow pair up as printed. */
  coverAlone: boolean;
}

export const DEFAULT_COMIC_PREFS: ComicPrefs = { layout: "auto", fit: "screen", coverAlone: true };

const LAYOUTS: Layout[] = ["auto", "single", "double", "webtoon"];
const FITS: Fit[] = ["screen", "width", "height", "original"];

export function clampComicPrefs(raw: Partial<ComicPrefs> | null | undefined): ComicPrefs {
  return {
    layout: LAYOUTS.includes(raw?.layout as Layout) ? (raw!.layout as Layout) : DEFAULT_COMIC_PREFS.layout,
    fit: FITS.includes(raw?.fit as Fit) ? (raw!.fit as Fit) : DEFAULT_COMIC_PREFS.fit,
    coverAlone: typeof raw?.coverAlone === "boolean" ? raw.coverAlone : DEFAULT_COMIC_PREFS.coverAlone,
  };
}

/** Two pages side by side only when the screen is clearly wider than tall and big enough. */
export function showsTwoPages(layout: Layout, width: number, height: number): boolean {
  if (layout === "double") return true;
  if (layout !== "auto") return false;
  return width >= 700 && width > height * 1.15;
}

/**
 * Groups pages into what's on screen at once. In two-page view the cover (optionally) and any
 * wide page (already a double-page scan) stand alone; everything else pairs up in order.
 * Returns page indexes in reading order (not screen order).
 */
export function buildSpreads(count: number, opts: { twoPages: boolean; coverAlone: boolean; wide?: ReadonlySet<number> }): number[][] {
  const out: number[][] = [];
  if (count <= 0) return out;
  if (!opts.twoPages) {
    for (let i = 0; i < count; i++) out.push([i]);
    return out;
  }
  const wide = opts.wide ?? new Set<number>();
  let i = 0;
  if (opts.coverAlone) out.push([i++]);
  while (i < count) {
    if (wide.has(i) || i === count - 1 || wide.has(i + 1)) {
      out.push([i]);
      i += 1;
    } else {
      out.push([i, i + 1]);
      i += 2;
    }
  }
  return out;
}

/** The spread holding `page` (0 when out of range). */
export function spreadIndexOf(spreads: number[][], page: number): number {
  const i = spreads.findIndex((s) => s.includes(page));
  if (i >= 0) return i;
  return page > 0 ? Math.max(0, spreads.length - 1) : 0;
}

/** Pages of a spread in the order they sit on screen, left to right: manga puts the first page on the right. */
export function screenOrder(spread: number[], dir: Direction): number[] {
  return dir === "rtl" ? [...spread].reverse() : spread;
}

/** What a tap does, by where it lands across the page (0 = left edge, 1 = right edge). */
export function tapAction(x: number, dir: Direction): "next" | "prev" | "menu" {
  if (x < 0.3) return dir === "rtl" ? "next" : "prev";
  if (x > 0.7) return dir === "rtl" ? "prev" : "next";
  return "menu";
}

/** A horizontal swipe: finger moving left drags the next page in for left-to-right comics. */
export function swipeAction(dx: number, dy: number, dir: Direction): "next" | "prev" | null {
  if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return null;
  const towardLeft = dx < 0;
  return towardLeft === (dir === "ltr") ? "next" : "prev";
}

export type KeyAction = "next" | "prev" | "first" | "last" | "zoomIn" | "zoomOut" | "zoomReset" | null;

/** Arrow keys follow the page direction: in manga, ← goes forward. */
export function keyAction(key: string, dir: Direction): KeyAction {
  switch (key) {
    case "ArrowLeft":
      return dir === "rtl" ? "next" : "prev";
    case "ArrowRight":
      return dir === "rtl" ? "prev" : "next";
    case "PageDown":
    case " ":
      return "next";
    case "PageUp":
      return "prev";
    case "Home":
      return "first";
    case "End":
      return "last";
    case "+":
    case "=":
      return "zoomIn";
    case "-":
      return "zoomOut";
    case "0":
      return "zoomReset";
    default:
      return null;
  }
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;

export function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100));
}

/** "Page 3 of 20" or "Pages 4–5 of 20". */
export function pageLabel(spread: number[] | undefined, count: number): string {
  if (!spread?.length) return "";
  const a = Math.min(...spread) + 1;
  const b = Math.max(...spread) + 1;
  return a === b ? `Page ${a} of ${count}` : `Pages ${a}–${b} of ${count}`;
}
