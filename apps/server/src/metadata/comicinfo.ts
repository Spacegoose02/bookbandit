/** Shared by every comic archive format (CBZ, CBR, CB7, CBT): page order and ComicInfo.xml. */
import type { FileMetadata } from "./types.js";
import { parseXml, textOf } from "./xml.js";
import { toIsbn13 } from "./isbn.js";
import { authorDisplayName, collapse, stripHtml } from "./text.js";

export const COMIC_IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

export const IMAGE_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  bmp: "image/bmp",
};

export function imageMimeForName(name: string): string {
  return IMAGE_MIME[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";
}

/**
 * The pages of a comic in reading order: images only, no macOS junk or hidden files, sorted the
 * way people number files ("page2" before "page10", folders for chapters in order).
 */
export function comicPageNames(names: string[]): string[] {
  return names
    .map((n) => n.replace(/\\/g, "/"))
    .filter((n) => COMIC_IMAGE.test(n) && !n.startsWith("__MACOSX/") && !/(^|\/)\./.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

export function comicInfoName(names: string[]): string | undefined {
  return names.find((n) => n.replace(/\\/g, "/").split("/").pop()!.toLowerCase() === "comicinfo.xml");
}

export interface ComicInfo {
  metadata: FileMetadata;
  /** ComicInfo's Manga field says "YesAndRightToLeft": read right to left. */
  rightToLeft: boolean;
}

export function parseComicInfo(xml: string): ComicInfo {
  const doc = parseXml(xml);
  const ci = (doc.ComicInfo ?? {}) as Record<string, unknown>;
  const t = (k: string) => {
    const v = textOf(ci[k]);
    return v ? collapse(v) : undefined;
  };
  const out: FileMetadata = {};
  out.series = t("Series");
  const num = Number(t("Number"));
  if (out.series && Number.isFinite(num)) out.seriesPosition = num;
  out.title = t("Title") ?? (out.series ? `${out.series}${t("Number") ? ` #${t("Number")}` : ""}` : undefined);
  const writers = (t("Writer") ?? "").split(/[,;]/).map((s) => collapse(s)).filter(Boolean);
  if (writers.length) out.authors = writers.map(authorDisplayName);
  const summary = t("Summary");
  if (summary) out.description = stripHtml(summary);
  out.publisher = t("Publisher");
  const year = Number(t("Year"));
  if (Number.isInteger(year) && year > 1000) out.publishedYear = year;
  out.language = t("LanguageISO")?.toLowerCase();
  const genres = (t("Genre") ?? "").split(/[,;]/).map((s) => collapse(s)).filter(Boolean);
  const tags = (t("Tags") ?? "").split(/[,;]/).map((s) => collapse(s)).filter(Boolean);
  if (genres.length || tags.length) out.subjects = [...genres, ...tags];
  out.ageRating = t("AgeRating");
  out.isbn13 = toIsbn13(t("GTIN"));
  const pages = Number(t("PageCount"));
  if (Number.isInteger(pages) && pages > 0) out.pageCount = pages;
  return { metadata: out, rightToLeft: (t("Manga") ?? "").toLowerCase() === "yesandrighttoleft" };
}
