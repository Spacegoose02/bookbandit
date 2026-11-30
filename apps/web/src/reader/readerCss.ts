import { fontFaceCss } from "../themes/fonts";
import type { Theme } from "../themes/themes";

export interface ReaderPrefs {
  /** Percent, 100 = book default */
  fontSize: number;
  lineHeight: number;
  fontFamily: "book" | "serif" | "sans" | "dyslexic";
  flow: "paginated" | "scrolled";
  /** Space between the text and the screen edge, as a percent of the page width (0 to 15). */
  margin: number;
  /** Longest line before the text wraps: narrow, medium or wide. */
  lineWidth: "narrow" | "medium" | "wide";
  /** Even right edge instead of ragged. */
  justify: boolean;
  /** Break long words at line ends (needs the book's language). */
  hyphenate: boolean;
  /** Extra space between paragraphs, in em (0 to 1.5). */
  paragraphSpacing: number;
  /** Two pages side by side on wide screens. */
  twoColumns: boolean;
}

const LAYOUT_DEFAULTS = { margin: 6, lineWidth: "medium", justify: false, hyphenate: false, paragraphSpacing: 0, twoColumns: true } as const;
export const DEFAULT_PREFS: ReaderPrefs = { fontSize: 110, lineHeight: 1.5, fontFamily: "book", flow: "paginated", ...LAYOUT_DEFAULTS };
/** Kids get big, friendly text by default. */
export const KID_PREFS: ReaderPrefs = { fontSize: 150, lineHeight: 1.7, fontFamily: "sans", flow: "paginated", ...LAYOUT_DEFAULTS, twoColumns: false };

/** Line width in CSS pixels for each setting (kids get the wide one by default via the reader). */
export const LINE_WIDTHS: Record<ReaderPrefs["lineWidth"], number> = { narrow: 560, medium: 720, wide: 960 };

const FONTS: Record<ReaderPrefs["fontFamily"], string | null> = {
  book: null,
  serif: `Georgia, "Iowan Old Style", "Palatino Linotype", serif`,
  sans: `"Atkinson Hyperlegible", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`,
  dyslexic: `"OpenDyslexic", "Comic Neue", "Comic Sans MS", sans-serif`,
};

export function clampPrefs(p: Partial<ReaderPrefs>, base: ReaderPrefs = DEFAULT_PREFS): ReaderPrefs {
  const fontSize = Math.min(250, Math.max(70, Math.round(p.fontSize ?? base.fontSize)));
  const lineHeight = Math.min(2.4, Math.max(1, p.lineHeight ?? base.lineHeight));
  const fontFamily = p.fontFamily && p.fontFamily in FONTS ? p.fontFamily : base.fontFamily;
  const flow = p.flow === "scrolled" || p.flow === "paginated" ? p.flow : base.flow;
  const num = (v: unknown, fallback: number, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  const margin = Math.round(num(p.margin, base.margin, 0, 15));
  const lineWidth = p.lineWidth && p.lineWidth in LINE_WIDTHS ? p.lineWidth : base.lineWidth;
  const paragraphSpacing = Math.round(num(p.paragraphSpacing, base.paragraphSpacing, 0, 1.5) * 10) / 10;
  return {
    fontSize,
    lineHeight,
    fontFamily,
    flow,
    margin,
    lineWidth,
    justify: bool(p.justify, base.justify),
    hyphenate: bool(p.hyphenate, base.hyphenate),
    paragraphSpacing,
    twoColumns: bool(p.twoColumns, base.twoColumns),
  };
}

/** CSS injected into each book page so it follows the app theme and the reader's text settings. */
export function readerCss(theme: Theme, prefs: ReaderPrefs): string {
  const c = theme.colors;
  const font = FONTS[prefs.fontFamily];
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    ${fontFaceCss() /* ws/kids: bundled reading fonts (themes/fonts.ts) */}
    html {
      color-scheme: ${theme.scheme};
      color: ${c.readerText};
      background: ${c.readerBg};
      font-size: ${prefs.fontSize}%;
    }
    html, body { background: ${c.readerBg} !important; }
    body { color: ${c.readerText} !important; }
    p, li, blockquote, dd, div, span {
      line-height: ${prefs.lineHeight} !important;
      ${font ? `font-family: ${font} !important;` : ""}
    }
    p, li, blockquote, dd { color: inherit !important; }
    h1, h2, h3, h4, h5, h6 { color: inherit !important; ${font ? `font-family: ${font} !important;` : ""} }
    a:any-link { color: ${c.readerLink} !important; }
    img, svg, video { max-width: 100%; height: auto; }
    ${theme.scheme === "dark" ? "img { filter: brightness(.92); }" : ""}
    ${
      prefs.justify
        ? "p, li, blockquote, dd { text-align: justify !important; }"
        : ""
    }
    ${
      prefs.hyphenate
        ? "p, li, blockquote, dd { -webkit-hyphens: auto !important; hyphens: auto !important; }"
        : ""
    }
    ${prefs.paragraphSpacing > 0 ? `p { margin-bottom: ${prefs.paragraphSpacing}em !important; }` : ""}
    /* Footnotes open in a pop-up from their reference (ReaderPage), so hide them in the flow. */
    aside[epub|type~="footnote"], aside[role~="doc-footnote"] { display: none; }
  `;
}
