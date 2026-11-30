/** CBR, CB7 and CBT (RAR, 7z and tar comics): ComicInfo.xml metadata, first image as cover. */
import type { FileMetadata } from "./types.js";
import { comicInfoName, comicPageNames, imageMimeForName, parseComicInfo } from "./comicinfo.js";
import { listArchive, readArchiveEntries } from "./sevenzip.js";

export async function readComicArchive(path: string): Promise<FileMetadata> {
  const entries = await listArchive(path);
  const names = entries.map((e) => e.name);
  const images = comicPageNames(names);
  const infoName = comicInfoName(names);
  const first = images[0];
  const wanted = [infoName, first].filter((n): n is string => !!n);
  const data = await readArchiveEntries(path, wanted, 15 * 1024 * 1024);

  let out: FileMetadata = {};
  const xml = infoName ? data.get(infoName) : undefined;
  if (xml) out = parseComicInfo(xml.toString("utf8")).metadata;
  if (images.length && !out.pageCount) out.pageCount = images.length;
  const cover = first ? data.get(first) : undefined;
  if (first && cover) out.cover = { data: cover, mime: imageMimeForName(first) };
  return out;
}
