/** CBZ (zipped comics): ComicInfo.xml metadata, first image as cover. */
import type { FileMetadata } from "./types.js";
import { openZip } from "./zip.js";
import { comicInfoName, comicPageNames, imageMimeForName, parseComicInfo } from "./comicinfo.js";

export async function readCbz(path: string): Promise<FileMetadata> {
  const zip = await openZip(path);
  try {
    let out: FileMetadata = {};
    const images = comicPageNames(zip.names);
    const infoName = comicInfoName(zip.names);
    if (infoName) out = parseComicInfo((await zip.read(infoName, 2 * 1024 * 1024)).toString("utf8")).metadata;
    if (images.length && !out.pageCount) out.pageCount = images.length;

    const first = images[0];
    if (first) {
      try {
        out.cover = { data: await zip.read(first, 15 * 1024 * 1024), mime: imageMimeForName(first) };
      } catch {
        // ignore unreadable cover
      }
    }
    return out;
  } finally {
    zip.close();
  }
}
