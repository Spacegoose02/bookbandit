/**
 * Where each table-of-contents entry of an EPUB starts, as a fraction of the book counted the
 * way the web reader (foliate-js) counts it: by the uncompressed size of the linear spine items.
 * Listen/read switching matches these to the audiobook's chapters (see @bookbandit/shared
 * handoff.ts).
 */
import { stat } from "node:fs/promises";
import { join, posix } from "node:path";
import type { EbookChapterMark } from "@bookbandit/shared";
import { openZip } from "../metadata/zip.js";
import { asArray, attrOf, parseXml } from "../metadata/xml.js";

type Node = Record<string, unknown>;

const cache = new Map<string, EbookChapterMark[]>();
const CACHE_MAX = 32;

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&rsquo;|&lsquo;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

const clean = (html: string) => decodeEntities(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

/** EPUB3 nav document: the links inside <nav epub:type="toc">, in order. */
export function navEntries(xhtml: string): { title: string; href: string }[] {
  const navs = [...xhtml.matchAll(/<nav\b([^>]*)>([\s\S]*?)<\/nav>/gi)];
  const toc = navs.find((m) => /type\s*=\s*["'][^"']*\btoc\b/i.test(m[1]!)) ?? navs[0];
  if (!toc) return [];
  return [...toc[2]!.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .map((m) => ({ href: decodeEntities(m[1]!), title: clean(m[2]!) }))
    .filter((e) => e.title);
}

/** EPUB2 NCX: navPoints in document order (each label comes before its content src). */
export function ncxEntries(xml: string): { title: string; href: string }[] {
  const out: { title: string; href: string }[] = [];
  for (const m of xml.matchAll(/<navLabel\b[^>]*>\s*<text\b[^>]*>([\s\S]*?)<\/text>[\s\S]*?<content\b[^>]*\bsrc\s*=\s*["']([^"']*)["']/gi)) {
    const title = clean(m[1]!);
    if (title) out.push({ title, href: decodeEntities(m[2]!) });
  }
  return out;
}

function resolveHref(baseDir: string, href: string): { path: string; fragment: string | null } {
  const [raw, fragment] = href.split("#", 2) as [string, string | undefined];
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* keep as is */
  }
  return { path: posix.normalize(baseDir === "." ? decoded : posix.join(baseDir, decoded)), fragment: fragment || null };
}

/** Chapter starts of an EPUB file, cached by path, size and modification time. */
export async function ebookChapters(booksDir: string, relPath: string): Promise<EbookChapterMark[]> {
  const abs = join(booksDir, relPath);
  const s = await stat(abs).catch(() => null);
  if (!s) return [];
  const key = `${abs}:${s.mtimeMs}:${s.size}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const result = await readChapters(abs).catch(() => []);
  cache.set(key, result);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  return result;
}

async function readChapters(abs: string): Promise<EbookChapterMark[]> {
  const zip = await openZip(abs);
  try {
    const container = parseXml((await zip.read("META-INF/container.xml")).toString("utf8"));
    const rootfiles = asArray((container.container as Node | undefined)?.rootfiles as Node | Node[] | undefined) as Node[];
    const rootfile = asArray(rootfiles[0]?.rootfile as Node | Node[] | undefined)[0];
    const opfPath = attrOf(rootfile, "full-path") ?? zip.names.find((n) => n.toLowerCase().endsWith(".opf"));
    if (!opfPath) return [];
    const opfDir = posix.dirname(opfPath);
    const opf = parseXml((await zip.read(opfPath)).toString("utf8"));
    const pkg = (opf.package ?? {}) as Node;
    const items = asArray((pkg.manifest as Node | undefined)?.item as Node | Node[] | undefined);
    const byId = new Map(items.map((i) => [attrOf(i, "id") ?? "", i]));
    const spineNode = (pkg.spine ?? {}) as Node;
    const spine = asArray(spineNode.itemref as Node | Node[] | undefined);

    // Section sizes, as foliate counts them: non-linear items count as zero.
    const sections = spine.map((ref) => {
      const item = byId.get(attrOf(ref, "idref") ?? "");
      const href = attrOf(item, "href");
      const path = href ? resolveHref(opfDir, href).path : "";
      const size = attrOf(ref, "linear") === "no" ? 0 : (zip.sizeOf(path) ?? 0);
      return { path, size };
    });
    const total = sections.reduce((n, sct) => n + sct.size, 0);
    if (!total) return [];
    const starts: number[] = [];
    sections.reduce((acc, sct, i) => ((starts[i] = acc), acc + sct.size), 0);
    const indexOf = new Map(sections.map((sct, i) => [sct.path, i]));

    // The table of contents: EPUB3 nav first, else the NCX.
    let entries: { title: string; href: string }[] = [];
    let tocDir = opfDir;
    const nav = items.find((i) => (attrOf(i, "properties") ?? "").split(/\s+/).includes("nav"));
    if (nav) {
      const { path } = resolveHref(opfDir, attrOf(nav, "href") ?? "");
      entries = navEntries((await zip.read(path, 4 * 1024 * 1024)).toString("utf8"));
      tocDir = posix.dirname(path);
    }
    if (!entries.length) {
      const ncx = byId.get(attrOf(spineNode, "toc") ?? "") ?? items.find((i) => attrOf(i, "media-type") === "application/x-dtbncx+xml");
      if (ncx) {
        const { path } = resolveHref(opfDir, attrOf(ncx, "href") ?? "");
        entries = ncxEntries((await zip.read(path, 4 * 1024 * 1024)).toString("utf8"));
        tocDir = posix.dirname(path);
      }
    }

    const texts = new Map<number, string>();
    const marks: EbookChapterMark[] = [];
    for (const e of entries) {
      const { path, fragment } = resolveHref(tocDir, e.href);
      const index = indexOf.get(path);
      if (index == null) continue;
      const section = sections[index]!;
      let within = 0;
      if (fragment && section.size > 0) {
        // A chapter that starts part-way through a file: find its id in the file.
        if (!texts.has(index)) texts.set(index, (await zip.read(path, 8 * 1024 * 1024).catch(() => Buffer.alloc(0))).toString("utf8"));
        const text = texts.get(index)!;
        const at = text.search(new RegExp(`\\bid\\s*=\\s*["']${fragment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`));
        if (at > 0 && text.length) within = (at / text.length) * section.size;
      }
      marks.push({ title: e.title, percent: Math.min(1, (starts[index]! + within) / total) });
    }
    return marks;
  } finally {
    zip.close();
  }
}
