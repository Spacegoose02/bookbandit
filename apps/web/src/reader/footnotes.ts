/**
 * Footnote pop-ups. When a reader taps a link that points at a footnote (marked as a note
 * reference, or a superscript number), we show the note's text in a pop-up instead of jumping
 * away. Detection follows foliate-js's own footnotes.js so EPUB 2 and EPUB 3 books both work.
 */
import type { FoliateView } from "foliate-js/view.js";

const OPS = "http://www.idpf.org/2007/ops";
const types = (el: Element | null | undefined) => new Set(el?.getAttributeNS?.(OPS, "type")?.split(/\s+/) ?? []);
const roles = (el: Element | null | undefined) => new Set(el?.getAttribute?.("role")?.split(/\s+/) ?? []);

function isSuper(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (el.matches("sup")) return true;
  const win = el.ownerDocument?.defaultView;
  const va = win?.getComputedStyle(el).verticalAlign ?? "";
  return va === "super" || va === "top" || va === "text-top" || /^\d/.test(va);
}

/** True when a tapped link looks like a footnote, endnote or glossary reference. */
export function isFootnoteLink(a: Element): boolean {
  const t = types(a);
  const r = roles(a);
  if (["noteref", "biblioref", "glossref"].some((x) => t.has(x)) || ["doc-noteref", "doc-biblioref", "doc-glossref"].some((x) => r.has(x)))
    return true;
  if (t.has("backlink") || r.has("doc-backlink")) return false;
  return isSuper(a) || (a.children.length === 1 && isSuper(a.children[0])) || isSuper(a.parentElement);
}

const INLINE = "a, span, sup, sub, em, strong, i, b, small, big";

/** Plain text of the note a footnote link points at, or null when it can't be found. */
export async function loadFootnoteText(view: FoliateView, href: string): Promise<string | null> {
  const book = view.book;
  if (!book?.resolveHref) return null;
  const target = await book.resolveHref(href);
  const section = book.sections?.[target.index];
  if (!section?.createDocument || !target.anchor) return null;
  const doc = await section.createDocument();
  const hit = target.anchor(doc);
  if (!hit) return null;
  let el: Element | null = hit instanceof Element ? hit : (hit.startContainer.parentElement ?? null);
  if (!el) return null;
  // A bare anchor (<a id="fn1"/>) inside a paragraph: take the whole note around it.
  const li = el.closest("li, aside, [role~='doc-footnote'], [role~='doc-endnote']");
  if (li) el = li;
  else {
    while (el.matches(INLINE) && el.parentElement && el.parentElement !== doc.body) el = el.parentElement;
    if (el === doc.body) return null;
  }
  const clone = el.cloneNode(true) as Element;
  // Drop "back to text" links (↩) from the pop-up.
  clone.querySelectorAll("a").forEach((a) => {
    if (types(a).has("backlink") || roles(a).has("doc-backlink") || /^\s*[↩↑⤴]\s*$/.test(a.textContent ?? "")) a.remove();
  });
  const text = (clone.textContent ?? "").replace(/\s+/g, " ").trim();
  return text || null;
}
