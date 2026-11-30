import type { BookFileRef, BookFormat } from "../api/types";

/** Comics and manga: opened page by page in the comic reader (comic/ComicReader.tsx). */
export const COMIC_FORMATS: BookFormat[] = ["cbz", "cbr", "cb7", "cbt"];

/** Formats the web reader opens. Comic archives are read page by page through the server. */
export const READABLE_FORMATS: BookFormat[] = ["epub", "azw3", "mobi", "fb2", ...COMIC_FORMATS, "pdf"];

/** Preference order when a book has several files. EPUB reflows best. */
const ORDER: BookFormat[] = ["epub", "azw3", "mobi", "fb2", ...COMIC_FORMATS, "pdf"];

export function isComic(file: { format: BookFormat } | null | undefined): boolean {
  return !!file && COMIC_FORMATS.includes(file.format);
}

/** What foliate-js opens straight from the file (and so offline): no CBR/CB7/CBT. */
export const FILE_READER_ORDER: BookFormat[] = ORDER.filter((f) => f === "cbz" || !COMIC_FORMATS.includes(f));

export function pickReadableFile(files: BookFileRef[] | undefined, order: BookFormat[] = ORDER): BookFileRef | null {
  if (!files?.length) return null;
  for (const f of order) {
    const hit = files.find((x) => x.format === f);
    if (hit) return hit;
  }
  return null;
}
