/**
 * The comic and manga reader: CBZ, CBR, CB7 and CBT, one image per page.
 *
 * - Left-to-right comics and right-to-left manga (ComicInfo's Manga flag picks the default,
 *   and the reader can switch per book). Taps, swipes, arrow keys and the slider all follow it.
 * - One page, two-page spreads (cover alone, wide scans alone) or a long vertical strip for
 *   webtoons. "Auto" shows spreads on a landscape screen and single pages on a portrait one.
 * - Fit the whole page, the width, the height, or original size; pinch, double-tap, Ctrl+wheel
 *   or +/− to zoom, drag to pan.
 * - Position syncs as a page locator, the same as PDFs, so it resumes on any device.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api/client";
import type { Bookmark, BookDetail, BookFileRef } from "../../api/types";
import { BarnabyEmpty } from "../../brand/Barnaby";
import { ThemePicker } from "../../themes/ThemePicker";
import { pageLocator, startPage } from "../pdf";
import { resolveStartPosition, type ProgressSync } from "../progressSync";
import {
  buildSpreads,
  clampComicPrefs,
  clampZoom,
  keyAction,
  pageLabel,
  screenOrder,
  showsTwoPages,
  spreadIndexOf,
  swipeAction,
  tapAction,
  type ComicPrefs,
  type Direction,
  type Fit,
  type Layout,
} from "./layout";
import { openComicSource, type ComicSource } from "./source";
import "./comic.css";

export interface ComicReaderProps {
  book: BookDetail;
  file: BookFileRef;
  kid: boolean;
  userId: string;
  sync: ProgressSync | null;
  deviceName: string;
  onClose(): void;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode */
  }
}

const LAYOUT_LABELS: [Layout, string][] = [
  ["auto", "Auto"],
  ["single", "One page"],
  ["double", "Two pages"],
  ["webtoon", "Long strip"],
];
const FIT_LABELS: [Fit, string][] = [
  ["screen", "Whole page"],
  ["width", "Fit width"],
  ["height", "Fit height"],
  ["original", "Original size"],
];

export function ComicReader({ book, file, kid, userId, sync, deviceName, onClose }: ComicReaderProps) {
  const [source, setSource] = useState<ComicSource | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [ready, setReady] = useState(false);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [wide, setWide] = useState<ReadonlySet<number>>(() => new Set());
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [zoom, setZoomState] = useState(1);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "settings" | "bookmarks">(null);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const prefsKey = `bb-comic-prefs:${userId}`;
  const dirKey = `bb-comic-dir:${book.id}`;
  const [prefs, setPrefsState] = useState<ComicPrefs>(() => clampComicPrefs(readJson<Partial<ComicPrefs>>(prefsKey)));
  const [dirChoice, setDirChoice] = useState<Direction | null>(() => {
    const d = readJson<string>(dirKey);
    return d === "rtl" || d === "ltr" ? d : null;
  });
  const dir: Direction = dirChoice ?? (source?.rightToLeft ? "rtl" : "ltr");

  const setPrefs = (patch: Partial<ComicPrefs>) =>
    setPrefsState((p) => {
      const next = clampComicPrefs({ ...p, ...patch });
      writeJson(prefsKey, next);
      return next;
    });
  const setDir = (d: Direction) => {
    setDirChoice(d);
    writeJson(dirKey, d);
  };

  const stageRef = useRef<HTMLDivElement>(null);
  const requested = useRef(new Set<number>());
  /** Middle of the visible area as a fraction of the scrollable page, so zoom stays centred. */
  const center = useRef({ x: 0.5, y: 0.5 });
  const zoomingTo = useRef<number | null>(null);
  const count = source?.count ?? 0;
  const webtoon = prefs.layout === "webtoon";
  const twoPages = !webtoon && showsTwoPages(prefs.layout, size.w, size.h);
  const spreads = useMemo(() => buildSpreads(count, { twoPages, coverAlone: prefs.coverAlone, wide }), [count, twoPages, prefs.coverAlone, wide]);
  const spreadIdx = spreadIndexOf(spreads, page);
  const spread = spreads[spreadIdx];

  // --- open ------------------------------------------------------------------
  useEffect(() => {
    let disposed = false;
    let src: ComicSource | null = null;
    (async () => {
      try {
        src = await openComicSource(api, book.id, file);
      } catch (e) {
        if (!disposed) setError(e instanceof Error ? e.message : String(e));
        return;
      }
      if (disposed) return src.dispose();
      if (!src.count) {
        setError("There are no pages in this comic.");
        return;
      }
      const start = await resolveStartPosition(api, localStorage, book.id);
      if (disposed) return src.dispose();
      setSource(src);
      setPage(startPage(start?.locator, src.count));
      setReady(true);
      if (start?.fromDevice && start.fromDevice !== deviceName)
        setToast(kid ? "Here's where you stopped!" : `Picked up where you left off on ${start.fromDevice}`);
      api.bookmarks(book.id).then((b) => !disposed && setBookmarks(b), () => undefined);
    })();
    return () => {
      disposed = true;
      src?.dispose();
    };
  }, [book.id, file, deviceName, kid]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const r = entry!.contentRect;
      setSize((s) => (Math.abs(s.w - r.width) < 2 && Math.abs(s.h - r.height) < 2 ? s : { w: r.width, h: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);

  // --- page images: load what's on screen and a little ahead -------------------
  const ensure = useCallback(
    (pages: number[]) => {
      if (!source) return;
      for (const p of pages) {
        if (p < 0 || p >= source.count || requested.current.has(p)) continue;
        requested.current.add(p);
        source.url(p).then(
          (u) => setUrls((m) => ({ ...m, [p]: u })),
          () => requested.current.delete(p),
        );
      }
    },
    [source],
  );
  useEffect(() => {
    if (!source) return;
    if (webtoon) {
      ensure(Array.from({ length: 10 }, (_, i) => page - 2 + i));
      return;
    }
    const around = [spreads[spreadIdx - 1], spread, spreads[spreadIdx + 1], spreads[spreadIdx + 2]].flat().filter((p): p is number => p != null);
    ensure(around);
  }, [source, webtoon, page, spreads, spreadIdx, spread, ensure]);
  // Warm the browser cache for the next pages so a turn is instant.
  useEffect(() => {
    for (const p of [spreads[spreadIdx + 1], spreads[spreadIdx + 2]].flat()) {
      const u = p != null ? urls[p] : undefined;
      if (u) new Image().src = u;
    }
  }, [spreads, spreadIdx, urls]);

  const markSize = (p: number, img: HTMLImageElement) => {
    const isWide = img.naturalWidth > img.naturalHeight * 1.1;
    if (isWide !== wide.has(p))
      setWide((s) => {
        const n = new Set(s);
        if (isWide) n.add(p);
        else n.delete(p);
        return n;
      });
  };

  // --- position and sync -------------------------------------------------------
  const lastVisible = webtoon ? page : (spread?.at(-1) ?? page);
  useEffect(() => {
    if (!ready || !count) return;
    sync?.report(pageLocator({ page, total: count }), lastVisible >= count - 1);
  }, [ready, page, count, lastVisible, sync]);

  const setZoom = useCallback((z: number) => setZoomState(clampZoom(z)), []);

  const goToPage = useCallback(
    (p: number) => {
      if (!count) return;
      const target = Math.min(count - 1, Math.max(0, Math.round(p)));
      setPage(target);
      setZoomState(1);
      if (webtoon) {
        stageRef.current?.querySelector(`[data-page="${target}"]`)?.scrollIntoView({ block: "start" });
      }
    },
    [count, webtoon],
  );
  const next = useCallback(() => {
    if (webtoon) {
      const el = stageRef.current;
      el?.scrollBy({ top: el.clientHeight * 0.85, behavior: "smooth" });
      return;
    }
    const s = spreads[spreadIdx + 1];
    if (s) goToPage(s[0]!);
    else setToast(kid ? "The end! 🎉" : "That's the last page");
  }, [webtoon, spreads, spreadIdx, goToPage, kid]);
  const prev = useCallback(() => {
    if (webtoon) {
      const el = stageRef.current;
      el?.scrollBy({ top: -el.clientHeight * 0.85, behavior: "smooth" });
      return;
    }
    const s = spreads[spreadIdx - 1];
    if (s) goToPage(s[0]!);
  }, [webtoon, spreads, spreadIdx, goToPage]);

  // New page: back to the top, and to the right-hand edge for manga in fit-height.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el || webtoon) return;
    el.scrollTop = 0;
    el.scrollLeft = dir === "rtl" ? el.scrollWidth : 0;
    center.current = { x: 0.5, y: 0.5 };
  }, [page, webtoon, dir, prefs.fit]);

  // Zoom around the middle of what's on screen, not the top-left corner.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el || webtoon) return;
    zoomingTo.current = zoom;
    el.scrollLeft = center.current.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = center.current.y * el.scrollHeight - el.clientHeight / 2;
    requestAnimationFrame(() => (zoomingTo.current = null));
  }, [zoom, webtoon]);
  const onPagedScroll = () => {
    const el = stageRef.current;
    if (!el || zoomingTo.current !== null || !el.scrollWidth || !el.scrollHeight) return;
    center.current = { x: (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, y: (el.scrollTop + el.clientHeight / 2) / el.scrollHeight };
  };

  // Webtoon: keep the strip where the reader left off and track the page at the top of the screen.
  const webtoonStarted = useRef(false);
  useLayoutEffect(() => {
    if (!webtoon || !ready) {
      webtoonStarted.current = false;
      return;
    }
    if (webtoonStarted.current) return;
    webtoonStarted.current = true;
    stageRef.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: "start" });
  }, [webtoon, ready, page]);
  const onStripScroll = () => {
    const el = stageRef.current;
    if (!el || !webtoon) return;
    const mark = el.scrollTop + el.clientHeight * 0.3;
    let current = 0;
    for (const child of el.querySelectorAll<HTMLElement>("[data-page]")) {
      if (child.offsetTop <= mark) current = Number(child.dataset.page);
      else break;
    }
    if (current !== page) setPage(current);
  };

  // --- input: keys, taps, swipes, pinch and wheel zoom ---------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
      if (e.key === "Escape") return setPanel(null);
      const a = keyAction(e.key, dir);
      if (!a) return;
      if (webtoon && (e.key === "ArrowUp" || e.key === "ArrowDown")) return;
      e.preventDefault();
      if (a === "next") next();
      else if (a === "prev") prev();
      else if (a === "first") goToPage(0);
      else if (a === "last") goToPage(count - 1);
      else if (a === "zoomIn") setZoom(zoom * 1.25);
      else if (a === "zoomOut") setZoom(zoom / 1.25);
      else setZoom(1);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [dir, next, prev, goToPage, count, zoom, setZoom, webtoon]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoomState((z) => clampZoom(z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [ready]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ x: number; y: number; scrollX: number; scrollY: number; moved: boolean; pinch: null | { dist: number; zoom: number } }>({
    x: 0,
    y: 0,
    scrollX: 0,
    scrollY: 0,
    moved: false,
    pinch: null,
  });
  const dist = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (pointers.current.size === 1) {
      Object.assign(g, { x: e.clientX, y: e.clientY, scrollX: stageRef.current?.scrollLeft ?? 0, scrollY: stageRef.current?.scrollTop ?? 0, moved: false, pinch: null });
    } else if (pointers.current.size === 2) {
      g.pinch = { dist: dist(), zoom };
      g.moved = true;
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (g.pinch && pointers.current.size >= 2) {
      const d = dist();
      if (g.pinch.dist > 0) setZoom((g.pinch.zoom * d) / g.pinch.dist);
      return;
    }
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (Math.abs(dx) > 8 || Math.abs(dy) > 8) g.moved = true;
    // Mouse drag pans a zoomed page (touch scrolls natively).
    if (e.pointerType === "mouse" && e.buttons === 1 && zoom > 1 && stageRef.current) {
      stageRef.current.scrollLeft = g.scrollX - dx;
      stageRef.current.scrollTop = g.scrollY - dy;
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    const wasPinch = !!g.pinch;
    pointers.current.delete(e.pointerId);
    if (pointers.current.size > 0) return;
    if (wasPinch) {
      g.pinch = null;
      return;
    }
    if (webtoon || zoom > 1 || e.pointerType === "mouse") return;
    const a = swipeAction(e.clientX - g.x, e.clientY - g.y, dir);
    if (a === "next") next();
    else if (a === "prev") prev();
  };
  const onStageClick = (e: React.MouseEvent) => {
    if (gesture.current.moved) return;
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const a = webtoon ? "menu" : tapAction((e.clientX - r.left) / r.width, dir);
    if (a === "next") next();
    else if (a === "prev") prev();
    else setChrome((c) => !c);
  };
  const onDoubleClick = (e: React.MouseEvent) => {
    const el = stageRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!webtoon && tapAction((e.clientX - r.left) / r.width, dir) !== "menu") return;
    setChrome((c) => !c); // undo the first click's toggle
    setZoom(zoom > 1 ? 1 : 2.5);
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  // --- bookmarks -------------------------------------------------------------
  const here = bookmarks.find((b) => b.locator.kind === "page" && (spread ?? [page]).includes(b.locator.page));
  const toggleBookmark = async () => {
    if (!count) return;
    if (here) {
      setBookmarks((bs) => bs.filter((b) => b.id !== here.id));
      await api.deleteBookmark(here.id).catch(() => setBookmarks((bs) => [...bs, here]));
      return;
    }
    try {
      const b = await api.addBookmark({
        bookId: book.id,
        kind: "bookmark",
        locator: pageLocator({ page, total: count }),
        text: `Page ${page + 1}`,
        note: null,
        color: null,
      });
      setBookmarks((bs) => [...bs, b]);
      setToast(kid ? "Saved your page! ⭐" : "Bookmark added");
    } catch {
      setToast("Couldn't save the bookmark");
    }
  };

  // --- render ----------------------------------------------------------------
  if (error)
    return (
      <BarnabyEmpty title="Something went wrong opening this comic">
        <p className="bb-muted">{error}</p>
        <button className="bb-btn" onClick={onClose}>
          Back
        </button>
      </BarnabyEmpty>
    );

  const leftLabel = dir === "rtl" ? "Next page" : "Previous page";
  const rightLabel = dir === "rtl" ? "Previous page" : "Next page";
  const zoomStyle = zoom > 1 && prefs.fit !== "original" ? zoomCss(prefs.fit, zoom) : undefined;

  return (
    <div className={`bb-reader bb-comic${kid ? " is-kid" : ""}${chrome ? "" : " is-immersive"}`} data-dir={dir}>
      <header className="bb-reader-bar">
        <button className="bb-icon-btn" onClick={onClose} aria-label="Close book">
          {kid ? "🏠" : "←"}
        </button>
        <div className="bb-reader-title">
          <strong>{book.title}</strong>
          {!kid && <span className="bb-muted">{dir === "rtl" ? "Manga · right to left" : "Comic"}</span>}
        </div>
        <button className="bb-icon-btn" aria-label={here ? "Remove bookmark" : "Bookmark this page"} aria-pressed={!!here} onClick={toggleBookmark}>
          {kid ? (here ? "⭐" : "☆") : here ? "🔖" : "📑"}
        </button>
        {!kid && (
          <button className="bb-icon-btn" aria-label="Bookmarks" aria-pressed={panel === "bookmarks"} onClick={() => setPanel(panel === "bookmarks" ? null : "bookmarks")}>
            ★
          </button>
        )}
        <button className="bb-icon-btn" aria-label="Page layout" aria-pressed={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}>
          ⚙
        </button>
      </header>

      <div className="bb-reader-stage">
        <div
          ref={stageRef}
          className={`bb-comic-stage fit-${prefs.fit}${webtoon ? " is-webtoon" : ""}${zoom > 1 ? " is-zoomed" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={onStageClick}
          onDoubleClick={onDoubleClick}
          onScroll={webtoon ? onStripScroll : onPagedScroll}
        >
          {!ready && <div className="bb-reader-loading">Opening comic…</div>}
          {ready && webtoon && (
            <div className="bb-comic-strip" style={{ width: `min(100%, ${Math.round(760 * zoom)}px)` }}>
              {Array.from({ length: count }, (_, p) =>
                urls[p] ? (
                  <img key={p} data-page={p} src={urls[p]} alt={`Page ${p + 1}`} draggable={false} />
                ) : (
                  <div key={p} data-page={p} className="bb-comic-placeholder" aria-hidden />
                ),
              )}
            </div>
          )}
          {ready && !webtoon && spread && (
            <div className={`bb-comic-spread n-${spread.length}`} style={zoomStyle}>
              {screenOrder(spread, dir).map((p) =>
                urls[p] ? (
                  <img key={p} src={urls[p]} alt={`Page ${p + 1}`} draggable={false} onLoad={(e) => markSize(p, e.currentTarget)} />
                ) : (
                  <div key={p} className="bb-comic-placeholder" aria-hidden />
                ),
              )}
            </div>
          )}
        </div>
        {!webtoon && (
          <>
            <button className="bb-turn bb-turn-prev" onClick={dir === "rtl" ? next : prev} aria-label={leftLabel}>
              <span aria-hidden>‹</span>
            </button>
            <button className="bb-turn bb-turn-next" onClick={dir === "rtl" ? prev : next} aria-label={rightLabel}>
              <span aria-hidden>›</span>
            </button>
          </>
        )}
      </div>

      <footer className="bb-reader-foot">
        {kid ? (
          <div className="bb-kid-progress" aria-label={pageLabel(spread ?? [page], count)} dir={dir}>
            <span style={{ width: `${count > 1 ? Math.round((lastVisible / (count - 1)) * 100) : 100}%` }} />
          </div>
        ) : (
          <>
            <input
              className="bb-slider"
              type="range"
              min={0}
              max={Math.max(0, count - 1)}
              value={page}
              dir={dir}
              aria-label="Page"
              onChange={(e) => goToPage(Number(e.target.value))}
            />
            <span className="bb-muted bb-small bb-comic-count">{webtoon ? `Page ${page + 1} of ${count}` : pageLabel(spread, count)}</span>
          </>
        )}
      </footer>

      {panel && (
        <aside className="bb-panel" role="dialog" aria-label={panel === "settings" ? "Page layout" : "Bookmarks"}>
          <button className="bb-panel-close bb-icon-btn" onClick={() => setPanel(null)} aria-label="Close">
            ✕
          </button>
          {panel === "settings" && (
            <div className="bb-panel-body">
              <h2>Reading direction</h2>
              <div className="bb-seg" role="radiogroup" aria-label="Reading direction">
                <button role="radio" aria-checked={dir === "ltr"} onClick={() => setDir("ltr")}>
                  Left to right →
                </button>
                <button role="radio" aria-checked={dir === "rtl"} onClick={() => setDir("rtl")}>
                  ← Right to left (manga)
                </button>
              </div>
              <h2>Pages</h2>
              <div className="bb-seg" role="radiogroup" aria-label="Pages">
                {LAYOUT_LABELS.map(([v, label]) => (
                  <button key={v} role="radio" aria-checked={prefs.layout === v} onClick={() => setPrefs({ layout: v })}>
                    {label}
                  </button>
                ))}
              </div>
              {twoPages && (
                <label className="bb-field bb-field-inline">
                  <input type="checkbox" checked={prefs.coverAlone} onChange={(e) => setPrefs({ coverAlone: e.target.checked })} />
                  <span>Cover on its own (turn off if spreads look split)</span>
                </label>
              )}
              {!webtoon && (
                <>
                  <h2>Fit</h2>
                  <div className="bb-seg" role="radiogroup" aria-label="Fit">
                    {FIT_LABELS.map(([v, label]) => (
                      <button key={v} role="radio" aria-checked={prefs.fit === v} onClick={() => setPrefs({ fit: v })}>
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <h2>Zoom</h2>
              <div className="bb-stepper">
                <button className="bb-btn" onClick={() => setZoom(zoom / 1.25)} aria-label="Zoom out" disabled={zoom <= 1}>
                  −
                </button>
                <span>{Math.round(zoom * 100)}%</span>
                <button className="bb-btn" onClick={() => setZoom(zoom * 1.25)} aria-label="Zoom in">
                  +
                </button>
              </div>
              {!kid && <p className="bb-muted bb-small">Pinch, double-tap or Ctrl + scroll to zoom. Drag to look around.</p>}
              <h2>Colors</h2>
              <ThemePicker compact />
            </div>
          )}
          {panel === "bookmarks" && (
            <div className="bb-panel-body">
              <h2>Bookmarks</h2>
              {bookmarks.length === 0 && <p className="bb-muted">No bookmarks yet. Tap 📑 to mark a page.</p>}
              <ul className="bb-list">
                {bookmarks
                  .filter((b) => b.locator.kind === "page")
                  .sort((a, b) => (a.locator.kind === "page" && b.locator.kind === "page" ? a.locator.page - b.locator.page : 0))
                  .map((b) => (
                    <li key={b.id}>
                      <button
                        className="bb-list-btn"
                        onClick={() => {
                          if (b.locator.kind === "page") goToPage(startPage(b.locator, count));
                          setPanel(null);
                        }}
                      >
                        <strong>{b.text ?? "Bookmark"}</strong>
                      </button>
                      <button
                        className="bb-icon-btn"
                        aria-label="Delete bookmark"
                        onClick={() => {
                          setBookmarks((bs) => bs.filter((x) => x.id !== b.id));
                          void api.deleteBookmark(b.id);
                        }}
                      >
                        🗑
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </aside>
      )}

      {toast && (
        <div className="bb-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

/** Zoom grows the box the pages are fitted into; the stage scrolls to show the rest. */
function zoomCss(fit: Fit, zoom: number): React.CSSProperties {
  const pct = `${Math.round(zoom * 100)}%`;
  if (fit === "width") return { width: pct };
  if (fit === "height") return { height: pct };
  return { width: pct, height: pct };
}
