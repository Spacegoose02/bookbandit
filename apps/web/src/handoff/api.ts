/**
 * Listen/read switching: GET /api/books/:id/handoff (apps/server/src/audio/README.md).
 * Positions convert with percentToSeconds / secondsToPercent from @bookbandit/shared.
 */
import { buildSyncMap, type EbookChapterMark, type SyncMap } from "@bookbandit/shared";
import { api, isDemo, request } from "../api/client";
import { audioApi } from "../audio/api";
import type { AudioChapter } from "../audio/types";

export interface Handoff extends SyncMap {
  bookId: string;
  duration: number;
  /** The book also has a file the reader opens. */
  hasEbook: boolean;
  ebookChapters: EbookChapterMark[];
  audioChapters: AudioChapter[];
  reading: { percent: number; cfi: string | null; finished: boolean; deviceName: string | null; clientUpdatedAt: number } | null;
  listening: { seconds: number; finished: boolean; deviceName: string | null; clientUpdatedAt: number } | null;
}

const httpHandoff = (bookId: string) => request<Handoff>(`/api/books/${encodeURIComponent(bookId)}/handoff`);

/** Demo: the sample EPUB's chapters against the demo audiobook's chapters. */
async function demoHandoff(bookId: string): Promise<Handoff> {
  const audio = await audioApi.audio(bookId);
  const titles = audio.chapters.map((c) => c.title);
  const ebookChapters = titles.map((title, i) => ({ title, percent: i / titles.length }));
  const progress = await api.getProgress(bookId).catch(() => null);
  return {
    bookId,
    duration: audio.duration,
    hasEbook: true,
    ebookChapters,
    audioChapters: audio.chapters,
    ...buildSyncMap(ebookChapters, audio.chapters, audio.duration),
    reading: progress
      ? {
          percent: progress.percent,
          cfi: progress.locator.kind === "epub" ? progress.locator.cfi : null,
          finished: progress.finished,
          deviceName: progress.deviceName,
          clientUpdatedAt: progress.clientUpdatedAt,
        }
      : null,
    listening: audio.progress
      ? { seconds: audio.progress.currentTime, finished: audio.progress.finished, deviceName: audio.progress.deviceName, clientUpdatedAt: audio.progress.clientUpdatedAt }
      : null,
  };
}

export const handoffApi = { get: isDemo ? demoHandoff : httpHandoff };
