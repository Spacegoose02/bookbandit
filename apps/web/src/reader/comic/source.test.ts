import { describe, expect, it } from "vitest";
import { mangaFromComicInfo, openComicSource, pageOrder } from "./source";

describe("comic page source", () => {
  it("orders pages like the server", () => {
    expect(pageOrder(["p10.jpg", "p2.jpg", "__MACOSX/p1.jpg", "ComicInfo.xml", "p1.png"])).toEqual(["p1.png", "p2.jpg", "p10.jpg"]);
  });

  it("spots manga in ComicInfo", () => {
    expect(mangaFromComicInfo("<ComicInfo><Manga>YesAndRightToLeft</Manga></ComicInfo>")).toBe(true);
    expect(mangaFromComicInfo("<ComicInfo><Manga>No</Manga></ComicInfo>")).toBe(false);
  });

  it("uses the server's pages and keeps its 404 for locked books", async () => {
    const api = {
      comicPages: async () => ({ count: 2, rightToLeft: true, names: ["a", "b"] }),
      comicPageUrl: (b: string, f: string, n: number) => `/p/${b}/${f}/${n}`,
      fileUrl: () => "/file",
    };
    const src = await openComicSource(api, "b1", { id: "f1", format: "cbr", sizeBytes: 1 });
    expect(src.count).toBe(2);
    expect(src.rightToLeft).toBe(true);
    expect(await src.url(1)).toBe("/p/b1/f1/1");

    const locked = { ...api, comicPages: async () => Promise.reject(Object.assign(new Error("Not found"), { status: 404 })) };
    await expect(openComicSource(locked, "b1", { id: "f1", format: "cbz", sizeBytes: 1 })).rejects.toThrow("Not found");
  });
});
