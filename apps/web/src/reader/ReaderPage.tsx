import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import type { FoliateLocation, FoliateView } from "foliate-js/view.js";
import { Overlayer } from "foliate-js/overlayer.js";
import { api, ApiError } from "../api/client";
import type { Bookmark, BookDetail, BookFileRef } from "../api/types";
import { useSession } from "../app/session";
import { BarnabyEmpty } from "../brand/Barnaby";
import { ThemePicker } from "../themes/ThemePicker";
import { ReadingHelp } from "../themes/ReadingHelp";
import { isComic, pickReadableFile } from "./formats";
import { ComicReader } from "./comic/ComicReader";
import { fraction, pageLocator, PdfView, startPage, type PdfPosition } from "./pdf";
import { defaultDeviceName, ProgressSync, resolveStartPosition } from "./progressSync";
import { readerCss } from "./readerCss";
import { ReadingTimer } from "./readingTimer";
import { useReaderPrefs } from "./useReaderPrefs";
import { ReadAloudLayer } from "../readaloud/ReadAloudLayer"; // ws/readaloud hook
import {
  clipHighlightText,
  footerLabel,
  highlightCss,
  isHighlight,
  nextFooterMode,
  tapZone,
  type FooterMode,
  type HighlightColor,
} from "./annotations";
import { FootnotePopup } from "./FootnotePopup";
import { isFootnoteLink, loadFootnoteText } from "./footnotes";
import { HighlightMenu, type Anchor } from "./HighlightMenu";
import { NotesPanel } from "./NotesPanel";
import { SearchPanel } from "./SearchPanel";
import { LINE_WIDTHS } from "./readerCss";
import "./reader-essentials.css";
import { atParam, ListenHereButton, ReaderHandoffOffer } from "../handoff/Handoff"; // listen/read switching
import { ReaderClubButton, ShareToClubButtons } from "../bookclub/BookClub"; // family book club

type Panel = null | "settings" | "bookmarks" | "contents" | "search";

/** The pop-up over selected text (new highlight) or a tapped highlight (existing). */
type SelMenu =
  | { kind: "new"; cfi: string; text: string; anchor: Anchor; startEditing?: boolean }
  | { kind: "existing"; id: string; anchor: Anchor; startEditing?: boolean };

/** Page coordinates of a range inside one of foliate's iframes. */
function rangeAnchor(doc: Document, range: Range): Anchor {
  const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
  const r = range.getBoundingClientRect();
  const dx = frame?.left ?? 0;
  const dy = frame?.top ?? 0;
  return { x: dx + r.left + r.width / 2, top: dy + r.top, bottom: dy + r.bottom };
}

function loadFooterMode(): FooterMode {
  try {
    const v = localStorage.getItem("bb-reader-footer");
    return v === "book" || v === "location" ? v : "chapter";
  } catch {
    return "chapter";
  }
}

function deviceName(): string {
  try {
    return localStorage.getItem("bb-device-name") || defaultDeviceName();
  } catch {
    return defaultDeviceName();
  }
}

export function ReaderPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { me, theme } = useSession();
  const kid = !!me?.isKid;
  const [prefs, setPrefs] = useReaderPrefs(me?.id ?? "anon", kid);

  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const syncRef = useRef<ProgressSync | null>(null);

  const [book, setBook] = useState<BookDetail | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "unsupported" | "error">("loading");
  const [errorText, setErrorText] = useState("");
  const [loc, setLoc] = useState<FoliateLocation | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const [chrome, setChrome] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [selMenu, setSelMenu] = useState<SelMenu | null>(null);
  const [footnote, setFootnote] = useState<{ anchor: Anchor; href: string; text: string | null } | null>(null);
  const [searchSeed, setSearchSeed] = useState("");
  const [footerMode, setFooterMode] = useState<FooterMode>(loadFooterMode);
  // Event listeners inside the book's iframes outlive renders, so they read the latest state here.
  const live = useRef({ bookmarks, selMenu, footnote, panel, kid, flow: prefs.flow, lastTap: 0 });
  live.current = { ...live.current, bookmarks, selMenu, footnote, panel, kid, flow: prefs.flow };
  const stageRef = useRef<HTMLDivElement>(null);
  const pdfRef = useRef<PdfView | null>(null);
  const [pdfPos, setPdfPos] = useState<PdfPosition | null>(null);
  const isPdf = pdfPos !== null || pdfRef.current !== null;
  const [comic, setComic] = useState<BookFileRef | null>(null);
  // Opened at an exact spot (?at=0.42 from "Read from here" in the player): go there, not to the saved place.
  const [openAt] = useState(() => atParam(window.location.search, 1));

  // --- open the book -------------------------------------------------------
  useEffect(() => {
    if (!me) return;
    let disposed = false;
    const sync = new ProgressSync(api, id, { deviceName: deviceName(), store: localStorage });
    syncRef.current = sync;
    const timer = new ReadingTimer(api, id, { userId: me.id, store: localStorage, deviceName: deviceName() });
    const touch = () => timer.touch();
    document.addEventListener("pointerdown", touch);
    document.addEventListener("keydown", touch);
    document.addEventListener("wheel", touch, { passive: true });

    (async () => {
      let detail: BookDetail;
      try {
        detail = await api.book(id);
      } catch (e) {
        if ((e instanceof ApiError && e.notFound) || (e as { notFound?: boolean }).notFound) setStatus("missing");
        else {
          setErrorText(e instanceof Error ? e.message : String(e));
          setStatus("error");
        }
        return;
      }
      if (disposed) return;
      setBook(detail);
      const file = pickReadableFile(detail.files);
      if (!file) {
        setStatus("unsupported");
        return;
      }
      if (isComic(file)) {
        // Comics and manga have their own page-by-page reader (comic/ComicReader.tsx).
        setComic(file);
        setStatus("ready");
        return;
      }
      const url = api.fileUrl(detail.id, file.id);
      if (file.format === "pdf") {
        if (!hostRef.current) return;
        const pdf = new PdfView(hostRef.current, (pos) => {
          setPdfPos(pos);
          sync.report(pageLocator(pos), pos.page === pos.total - 1);
        });
        pdfRef.current = pdf;
        try {
          await pdf.open(url);
        } catch (e) {
          if (disposed) return;
          setErrorText(e instanceof Error ? e.message : String(e));
          setStatus("error");
          return;
        }
        if (disposed) return;
        const start = await resolveStartPosition(api, localStorage, id);
        if (disposed) return;
        await pdf.goTo(openAt != null ? Math.round(openAt * Math.max(0, pdf.total - 1)) : startPage(start?.locator, pdf.total));
        if (openAt == null && start && start.fromDevice && start.fromDevice !== deviceName())
          setToast(kid ? "Here's where you stopped!" : `Picked up where you left off on ${start.fromDevice}`);
        setStatus("ready");
        api.bookmarks(id).then((b) => !disposed && setBookmarks(b), () => undefined);
        return;
      }

      await import("foliate-js/view.js");
      if (disposed || !hostRef.current) return;
      const view = document.createElement("foliate-view") as FoliateView;
      view.className = "bb-foliate";
      hostRef.current.replaceChildren(view);
      viewRef.current = view;

      view.addEventListener("relocate", (e) => {
        const detail = (e as CustomEvent<FoliateLocation>).detail;
        setLoc(detail);
        timer.touch();
        if (detail.cfi) sync.report({ kind: "epub", cfi: detail.cfi, percent: detail.fraction ?? 0 }, detail.fraction >= 0.995);
      });
      view.addEventListener("load", (e) => {
        const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail;
        doc.addEventListener("keydown", onKey);
        attachDocRef.current(doc, index);
      });
      // Highlights: draw each one in its color whenever its chapter is laid out.
      view.addEventListener("draw-annotation", (e) => {
        const { draw, annotation } = (e as CustomEvent<{ draw: (f: typeof Overlayer.highlight, o: object) => void; annotation: { color?: string } }>).detail;
        draw(Overlayer.highlight, { color: highlightCss(annotation.color) });
      });
      view.addEventListener("create-overlay", (e) => {
        const { index } = (e as CustomEvent<{ index: number }>).detail;
        for (const h of live.current.bookmarks.filter(isHighlight)) {
          if (view.resolveNavigation(h.locator.cfi)?.index === index) void view.addAnnotation({ value: h.locator.cfi, color: h.color ?? undefined });
        }
      });
      view.addEventListener("show-annotation", (e) => {
        const { value, range } = (e as CustomEvent<{ value: string; range: Range }>).detail;
        const h = live.current.bookmarks.find((b) => isHighlight(b) && b.locator.cfi === value);
        if (!h) return;
        live.current.lastTap = Date.now();
        const doc = range.startContainer.ownerDocument;
        if (doc) setSelMenu({ kind: "existing", id: h.id, anchor: rangeAnchor(doc, range) });
      });
      // Footnotes open in a pop-up instead of jumping away.
      view.addEventListener("link", (e) => {
        const { a, href } = (e as CustomEvent<{ a: HTMLAnchorElement; href: string }>).detail;
        live.current.lastTap = Date.now();
        if (!isFootnoteLink(a)) return;
        e.preventDefault();
        const range = a.ownerDocument.createRange();
        range.selectNodeContents(a);
        setFootnote({ anchor: rangeAnchor(a.ownerDocument, range), href, text: null });
        loadFootnoteText(view, href).then(
          (text) => setFootnote((f) => (f && f.href === href ? { ...f, text: text ?? "This note couldn't be shown here. Use “Go to note” to open it." } : f)),
          () => setFootnote((f) => (f && f.href === href ? { ...f, text: "This note couldn't be shown here. Use “Go to note” to open it." } : f)),
        );
      });

      try {
        await view.open(url);
      } catch (e) {
        if (disposed) return;
        setErrorText(e instanceof Error ? e.message : String(e));
        setStatus("error");
        return;
      }
      if (disposed) return;
      applyLayoutRef.current(view);
      const start = await resolveStartPosition(api, localStorage, id);
      if (disposed) return;
      const cfi = start?.locator.kind === "epub" ? start.locator.cfi : null;
      await view.init({ lastLocation: openAt != null ? null : cfi, showTextStart: !cfi && openAt == null });
      if (openAt != null) {
        await view.goToFraction(openAt);
        window.history.replaceState(window.history.state, "", window.location.pathname); // a reload resumes normally
      }
      if (openAt == null && cfi && start?.fromDevice && start.fromDevice !== deviceName())
        setToast(kid ? "Here's where you stopped!" : `Picked up where you left off on ${start.fromDevice}`);
      setStatus("ready");
      api.bookmarks(id).then(
        (b) => {
          if (disposed) return;
          setBookmarks(b);
          live.current.bookmarks = b;
          for (const h of b.filter(isHighlight)) void view.addAnnotation({ value: h.locator.cfi, color: h.color ?? undefined });
        },
        () => undefined,
      );
    })();

    const onHide = () => {
      if (document.visibilityState === "hidden") {
        void sync.flush({ keepalive: true });
        void timer.flush({ keepalive: true });
      }
    };
    const onPageHide = () => {
      void sync.flush({ keepalive: true });
      void timer.flush({ keepalive: true });
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      void sync.flush({ keepalive: true });
      sync.dispose();
      void timer.flush({ keepalive: true });
      timer.dispose();
      document.removeEventListener("pointerdown", touch);
      document.removeEventListener("keydown", touch);
      document.removeEventListener("wheel", touch);
      viewRef.current?.close();
      viewRef.current?.remove();
      viewRef.current = null;
      pdfRef.current?.close();
      pdfRef.current = null;
      setPdfPos(null);
      setComic(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, me?.id]);

  // --- styles follow theme and text settings --------------------------------
  const applyLayout = useCallback(
    (view: FoliateView | null = viewRef.current) => {
      if (!view?.renderer) return;
      view.renderer.setStyles?.(readerCss(theme, prefs));
      view.renderer.setAttribute("flow", prefs.flow);
      view.renderer.setAttribute("gap", `${prefs.margin}%`);
      view.renderer.setAttribute("margin", kid ? "56px" : "48px");
      view.renderer.setAttribute("max-inline-size", kid ? "900px" : `${LINE_WIDTHS[prefs.lineWidth]}px`);
      view.renderer.setAttribute("max-column-count", kid || !prefs.twoColumns ? "1" : "2");
    },
    [theme, prefs, kid],
  );
  const applyLayoutRef = useRef(applyLayout);
  applyLayoutRef.current = applyLayout;
  useEffect(() => applyLayout(), [applyLayout]);

  // --- navigation ------------------------------------------------------------
  const prev = useCallback(() => (pdfRef.current ? pdfRef.current.prev() : void viewRef.current?.goLeft()), []);
  const next = useCallback(() => (pdfRef.current ? pdfRef.current.next() : void viewRef.current?.goRight()), []);
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "Escape" && t?.closest?.("input, textarea, select, [contenteditable]")) return; // typing a note or a search
      if (e.key === "ArrowLeft" || e.key === "PageUp") prev();
      else if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") next();
      else if (e.key === "Escape") {
        setPanel(null);
        setSelMenu(null);
        setFootnote(null);
      }
    },
    [prev, next],
  );
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onKey]);

  // --- selection, taps and highlights inside the book --------------------------
  const toggleChrome = useCallback(() => {
    setChrome((c) => {
      if (c) {
        try {
          if (!localStorage.getItem("bb-reader-tap-hint")) {
            localStorage.setItem("bb-reader-tap-hint", "1");
            setToast("Tap the middle of the page to bring the toolbar back");
          }
        } catch {
          /* ignore */
        }
      }
      return !c;
    });
  }, []);

  /** Wire up one chapter's document: text selection opens the highlight menu, taps hide the bars. */
  const attachDoc = useCallback(
    (doc: Document, index: number) => {
      let down = false;
      let lastDbl = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () => {
        const view = viewRef.current;
        const sel = doc.getSelection();
        if (!view || live.current.kid) return;
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setSelMenu((m) => (m?.kind === "new" ? null : m));
          return;
        }
        if (Date.now() - lastDbl < 700) return; // double-click is word help (read-aloud layer)
        const range = sel.getRangeAt(0);
        const text = clipHighlightText(sel.toString());
        if (!text) return;
        let cfi: string;
        try {
          cfi = view.getCFI(index, range);
        } catch {
          return;
        }
        setFootnote(null);
        setSelMenu({ kind: "new", cfi, text, anchor: rangeAnchor(doc, range) });
      };
      const schedule = (ms: number) => {
        clearTimeout(timer);
        timer = setTimeout(check, ms);
      };
      doc.addEventListener("pointerdown", () => (down = true));
      doc.addEventListener("pointerup", () => {
        down = false;
        schedule(30);
      });
      doc.addEventListener("dblclick", () => (lastDbl = Date.now()));
      doc.addEventListener("selectionchange", () => {
        if (!down) schedule(450);
      });
      doc.addEventListener("click", (e) => {
        if (e.defaultPrevented || (e.target as Element | null)?.closest?.("a[href]")) return;
        const sel = doc.getSelection();
        if (sel && !sel.isCollapsed) return;
        // Let foliate's highlight hit-test (same click) run first.
        setTimeout(() => {
          const l = live.current;
          if (Date.now() - l.lastTap < 300) return;
          if (l.selMenu || l.footnote) {
            setSelMenu(null);
            setFootnote(null);
            return;
          }
          if (l.panel) {
            setPanel(null);
            return;
          }
          if (l.kid) return; // kids tap words for help; their page buttons are always on screen
          const stage = stageRef.current?.getBoundingClientRect();
          const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
          if (!stage) return;
          const zone = tapZone((frame?.left ?? 0) + e.clientX, stage.left, stage.width);
          if (zone === "middle") toggleChrome();
          else if ((e as PointerEvent).pointerType === "touch" && l.flow === "paginated") {
            if (zone === "prev") void viewRef.current?.goLeft();
            else void viewRef.current?.goRight();
          }
        }, 0);
      });
    },
    [toggleChrome],
  );
  // Search outlines stay on the page only while the search panel is open.
  useEffect(() => {
    if (panel !== "search") viewRef.current?.clearSearch?.();
  }, [panel]);

  const attachDocRef = useRef(attachDoc);
  attachDocRef.current = attachDoc;

  const selHighlight = selMenu?.kind === "existing" ? bookmarks.find((b) => b.id === selMenu.id) : undefined;
  const closeSel = useCallback(() => {
    setSelMenu(null);
    viewRef.current?.deselect();
  }, []);

  const createHighlight = async (cfi: string, text: string, color: HighlightColor, note: string | null) => {
    const view = viewRef.current;
    try {
      const b = await api.addBookmark({
        bookId: id,
        kind: "highlight",
        locator: { kind: "epub", cfi, percent: loc?.fraction ?? 0 },
        text,
        note,
        color,
      });
      setBookmarks((bs) => [...bs, b]);
      live.current.bookmarks = [...live.current.bookmarks, b];
      void view?.addAnnotation({ value: cfi, color });
      return b;
    } catch {
      setToast("Couldn't save the highlight");
      return null;
    }
  };

  const updateHighlight = async (h: Bookmark, patch: { note?: string | null; color?: string | null }) => {
    const optimistic = { ...h, ...patch };
    setBookmarks((bs) => bs.map((b) => (b.id === h.id ? optimistic : b)));
    if (patch.color && isHighlight(h)) void viewRef.current?.addAnnotation({ value: h.locator.cfi, color: patch.color });
    try {
      await api.updateBookmark(h.id, patch);
    } catch {
      setBookmarks((bs) => bs.map((b) => (b.id === h.id ? h : b)));
      if (patch.color && isHighlight(h)) void viewRef.current?.addAnnotation({ value: h.locator.cfi, color: h.color ?? undefined });
      setToast("Couldn't save that change");
    }
  };

  const deleteMark = (b: Bookmark) => {
    setBookmarks((bs) => bs.filter((x) => x.id !== b.id));
    if (isHighlight(b)) void viewRef.current?.deleteAnnotation({ value: b.locator.cfi });
    api.deleteBookmark(b.id).catch(() => {
      setBookmarks((bs) => [...bs, b]);
      if (isHighlight(b)) void viewRef.current?.addAnnotation({ value: b.locator.cfi, color: b.color ?? undefined });
      setToast("Couldn't delete that");
    });
  };

  const copyText = (text: string) => {
    void navigator.clipboard?.writeText(text).then(
      () => setToast("Copied"),
      () => setToast("Couldn't copy"),
    );
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // --- bookmarks -------------------------------------------------------------
  const here = pdfPos
    ? bookmarks.find((b) => b.kind === "bookmark" && b.locator.kind === "page" && b.locator.page === pdfPos.page)
    : loc?.cfi
      ? bookmarks.find((b) => b.kind === "bookmark" && b.locator.kind === "epub" && b.locator.cfi === loc.cfi)
      : undefined;
  const toggleBookmark = async () => {
    if (!pdfPos && !loc?.cfi) return;
    if (here) {
      setBookmarks((bs) => bs.filter((b) => b.id !== here.id));
      await api.deleteBookmark(here.id).catch(() => setBookmarks((bs) => [...bs, here]));
      return;
    }
    try {
      const b = await api.addBookmark({
        bookId: id,
        kind: "bookmark",
        locator: pdfPos ? pageLocator(pdfPos) : { kind: "epub", cfi: loc!.cfi!, percent: loc!.fraction },
        text: pdfPos ? `Page ${pdfPos.page + 1}` : (loc?.tocItem?.label ?? null),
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
  if (status === "missing")
    return (
      <BarnabyEmpty title="Barnaby can't find that book">
        <Link className="bb-btn" to="/">
          Back to books
        </Link>
      </BarnabyEmpty>
    );
  if (status === "unsupported")
    return (
      <BarnabyEmpty title="This one can't open in the reader yet">
        <Link className="bb-btn" to={`/book/${id}`}>
          Back
        </Link>
      </BarnabyEmpty>
    );
  if (status === "error")
    return (
      <BarnabyEmpty title="Something went wrong opening this book">
        <p className="bb-muted">{errorText}</p>
        <Link className="bb-btn" to={`/book/${id}`}>
          Back
        </Link>
      </BarnabyEmpty>
    );

  if (comic && book)
    return (
      <ComicReader
        book={book}
        file={comic}
        kid={kid}
        userId={me?.id ?? "anon"}
        sync={syncRef.current}
        deviceName={deviceName()}
        onClose={() => navigate(kid ? "/" : `/book/${id}`)}
      />
    );

  const frac = pdfPos ? fraction(pdfPos) : (loc?.fraction ?? 0);
  const pct = Math.round(frac * 100);

  return (
    <div className={`bb-reader${kid ? " is-kid" : ""}${chrome ? "" : " is-immersive"}`}>
      <header className="bb-reader-bar">
        <button className="bb-icon-btn" onClick={() => navigate(kid ? "/" : `/book/${id}`)} aria-label="Close book">
          {kid ? "🏠" : "←"}
        </button>
        <div className="bb-reader-title">
          <strong>{book?.title ?? ""}</strong>
          {!kid && loc?.tocItem?.label && <span className="bb-muted">{loc.tocItem.label}</span>}
        </div>
        {!kid && !pdfPos && (
          <button className="bb-icon-btn" aria-label="Contents" aria-pressed={panel === "contents"} onClick={() => setPanel(panel === "contents" ? null : "contents")}>
            ☰
          </button>
        )}
        <ReaderClubButton
          bookId={id}
          ready={status === "ready"}
          kid={kid}
          locator={pdfPos ? pageLocator(pdfPos) : loc?.cfi ? { kind: "epub", cfi: loc.cfi, percent: loc.fraction ?? 0 } : null}
          goTo={(l, f) => (l.kind === "epub" && l.cfi ? void viewRef.current?.goTo(l.cfi) : l.kind === "page" ? void pdfRef.current?.goTo(l.page) : pdfRef.current ? void pdfRef.current.goTo(Math.round(f * (pdfRef.current.total - 1))) : void viewRef.current?.goToFraction(f))}
        />
        <ListenHereButton bookId={id} hasAudio={!!(book?.hasAudio || book?.absItemId) && status === "ready"} fraction={pdfPos ? fraction(pdfPos) : (loc?.fraction ?? 0)} kid={kid} />
        <button className="bb-icon-btn" aria-label={here ? "Remove bookmark" : "Bookmark this page"} aria-pressed={!!here} onClick={toggleBookmark}>
          {kid ? (here ? "⭐" : "☆") : here ? "🔖" : "📑"}
        </button>
        {!kid && !pdfPos && (
          <button className="bb-icon-btn" aria-label="Search this book" aria-pressed={panel === "search"} onClick={() => setPanel(panel === "search" ? null : "search")}>
            🔍
          </button>
        )}
        {!kid && (
          <button className="bb-icon-btn" aria-label="Highlights, notes and bookmarks" aria-pressed={panel === "bookmarks"} onClick={() => setPanel(panel === "bookmarks" ? null : "bookmarks")}>
            ★
          </button>
        )}
        <button className="bb-icon-btn" aria-label="Text and colors" aria-pressed={panel === "settings"} onClick={() => setPanel(panel === "settings" ? null : "settings")}>
          Aa
        </button>
      </header>

      <div className="bb-reader-stage" ref={stageRef}>
        <div
          ref={hostRef}
          className={isPdf ? "bb-pdf-host" : "bb-reader-host"}
          onClick={(e) => {
            // EPUB taps are handled inside the book's own document (attachDoc); this covers PDFs.
            if (!isPdf || kid) return;
            const r = e.currentTarget.getBoundingClientRect();
            if (tapZone(e.clientX, r.left, r.width) === "middle") toggleChrome();
          }}
        />
        {status === "loading" && <div className="bb-reader-loading">Opening book…</div>}
        <button className="bb-turn bb-turn-prev" onClick={prev} aria-label="Previous page">
          <span aria-hidden>‹</span>
        </button>
        <button className="bb-turn bb-turn-next" onClick={next} aria-label="Next page">
          <span aria-hidden>›</span>
        </button>
        <button className="bb-immersive-toggle" onClick={toggleChrome} aria-label={chrome ? "Hide toolbar" : "Show toolbar"} />
      </div>

      <footer className="bb-reader-foot">
          {kid ? (
            <div className="bb-kid-progress" aria-label={`${pct}% of the book`}>
              <span style={{ width: `${pct}%` }} />
              <img src={`${import.meta.env.BASE_URL}brand/barnaby-face.webp`} alt="" style={{ left: `${pct}%` }} />
            </div>
          ) : (
            <>
              <input
                className="bb-slider"
                type="range"
                min={0}
                max={1000}
                value={Math.round(frac * 1000)}
                aria-label="Position in book"
                onChange={(e) => {
                  const f = Number(e.target.value) / 1000;
                  if (pdfRef.current) void pdfRef.current.goTo(Math.round(f * (pdfRef.current.total - 1)));
                  else void viewRef.current?.goToFraction(f);
                }}
              />
              {pdfPos ? (
                <span className="bb-muted bb-small">{`Page ${pdfPos.page + 1} of ${pdfPos.total}`}</span>
              ) : (
                <button
                  className="bb-foot-label"
                  title="Switch between time left in the chapter, in the book, and location"
                  onClick={() => {
                    const m = nextFooterMode(footerMode);
                    setFooterMode(m);
                    try {
                      localStorage.setItem("bb-reader-footer", m);
                    } catch {
                      /* ignore */
                    }
                  }}
                >
                  {footerLabel(footerMode, loc)}
                </button>
              )}
            </>
          )}
      </footer>

      {panel && (
        <aside className="bb-panel" role="dialog" aria-label={panel}>
          <button className="bb-panel-close bb-icon-btn" onClick={() => setPanel(null)} aria-label="Close">
            ✕
          </button>
          {panel === "settings" && (
            <div className="bb-panel-body">
              <h2>Text</h2>
              <div className="bb-stepper">
                <button className="bb-btn bb-btn-big" onClick={() => setPrefs({ fontSize: prefs.fontSize - 10 })} aria-label="Smaller text">
                  A−
                </button>
                <span>{prefs.fontSize}%</span>
                <button className="bb-btn bb-btn-big" onClick={() => setPrefs({ fontSize: prefs.fontSize + 10 })} aria-label="Bigger text">
                  A+
                </button>
              </div>
              {kid && <ReadingHelp prefs={prefs} setPrefs={setPrefs} /> /* ws/kids: big reading-help buttons */}
              {!kid && (
                <>
                  <label className="bb-field">
                    <span>Font</span>
                    <select className="bb-input" value={prefs.fontFamily} onChange={(e) => setPrefs({ fontFamily: e.target.value as typeof prefs.fontFamily })}>
                      <option value="book">Book's own</option>
                      <option value="serif">Serif</option>
                      <option value="sans">Easy-read sans</option>
                      <option value="dyslexic">Dyslexia-friendly</option>
                    </select>
                  </label>
                  <label className="bb-field">
                    <span>Line spacing</span>
                    <input type="range" min={1} max={2.4} step={0.1} value={prefs.lineHeight} onChange={(e) => setPrefs({ lineHeight: Number(e.target.value) })} />
                  </label>
                  <label className="bb-field bb-field-inline">
                    <input type="checkbox" checked={prefs.flow === "scrolled"} onChange={(e) => setPrefs({ flow: e.target.checked ? "scrolled" : "paginated" })} />
                    <span>Scroll instead of turning pages</span>
                  </label>
                  {!pdfPos && (
                    <>
                      <h2>Page layout</h2>
                      <label className="bb-field">
                        <span>Margins</span>
                        <input type="range" min={0} max={15} step={1} value={prefs.margin} aria-valuetext={`${prefs.margin}%`} onChange={(e) => setPrefs({ margin: Number(e.target.value) })} />
                      </label>
                      <div className="bb-field">
                        <span>Line width</span>
                        <div className="bb-segmented" role="group" aria-label="Line width">
                          {(["narrow", "medium", "wide"] as const).map((w) => (
                            <button key={w} aria-pressed={prefs.lineWidth === w} onClick={() => setPrefs({ lineWidth: w })}>
                              {w[0]!.toUpperCase() + w.slice(1)}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="bb-field">
                        <span>Space between paragraphs</span>
                        <input type="range" min={0} max={1.5} step={0.1} value={prefs.paragraphSpacing} onChange={(e) => setPrefs({ paragraphSpacing: Number(e.target.value) })} />
                      </label>
                      <label className="bb-field bb-field-inline">
                        <input type="checkbox" checked={prefs.justify} onChange={(e) => setPrefs({ justify: e.target.checked })} />
                        <span>Justify text (even right edge)</span>
                      </label>
                      <label className="bb-field bb-field-inline">
                        <input type="checkbox" checked={prefs.hyphenate} onChange={(e) => setPrefs({ hyphenate: e.target.checked })} />
                        <span>Hyphenate long words</span>
                      </label>
                      <label className="bb-field bb-field-inline">
                        <input type="checkbox" checked={prefs.twoColumns} onChange={(e) => setPrefs({ twoColumns: e.target.checked })} />
                        <span>Two pages side by side on wide screens</span>
                      </label>
                    </>
                  )}
                </>
              )}
              <h2>Colors</h2>
              <ThemePicker compact />
            </div>
          )}
          {panel === "bookmarks" && (
            <NotesPanel
              items={[...bookmarks].sort((a, b) => sortKey(a.locator) - sortKey(b.locator))}
              onGo={(b) => {
                if (b.locator.kind === "epub") void viewRef.current?.goTo(b.locator.cfi);
                else if (b.locator.kind === "page") void pdfRef.current?.goTo(b.locator.page);
                setPanel(null);
              }}
              onDelete={deleteMark}
              onSaveNote={(b, note) => void updateHighlight(b, { note: note || null })}
            />
          )}
          {panel === "search" && (
            <SearchPanel
              key={searchSeed}
              view={viewRef.current}
              initialQuery={searchSeed}
              onPick={(cfi) => {
                void viewRef.current?.goTo(cfi);
                if (window.innerWidth < 720) setPanel(null);
              }}
            />
          )}
          {panel === "contents" && (
            <div className="bb-panel-body">
              <h2>Contents</h2>
              <Toc
                items={viewRef.current?.book?.toc ?? []}
                current={loc?.tocItem?.href}
                onPick={(href) => {
                  void viewRef.current?.goTo(href);
                  setPanel(null);
                }}
              />
            </div>
          )}
        </aside>
      )}

      {selMenu && (selMenu.kind === "new" || selHighlight) && (
        <HighlightMenu
          key={selMenu.kind === "new" ? selMenu.cfi : selMenu.id}
          anchor={selMenu.anchor}
          color={selHighlight?.color ?? null}
          note={selHighlight?.note ?? null}
          startEditing={selMenu.startEditing}
          onClose={closeSel}
          onColor={(color) => {
            if (selMenu.kind === "new") void createHighlight(selMenu.cfi, selMenu.text, color, null);
            else if (selHighlight) void updateHighlight(selHighlight, { color });
            closeSel();
          }}
          onSaveNote={(note) => {
            if (selMenu.kind === "new") void createHighlight(selMenu.cfi, selMenu.text, "yellow", note || null);
            else if (selHighlight) void updateHighlight(selHighlight, { note: note || null });
            closeSel();
          }}
          onCopy={() => {
            copyText(selMenu.kind === "new" ? selMenu.text : (selHighlight?.text ?? ""));
            closeSel();
          }}
          onSearch={
            selMenu.kind === "new"
              ? () => {
                  setSearchSeed(selMenu.text.slice(0, 120));
                  setPanel("search");
                  closeSel();
                }
              : undefined
          }
          onDelete={selHighlight ? () => (deleteMark(selHighlight), closeSel()) : undefined}
          extra={selHighlight ? <ShareToClubButtons bookId={id} bookmarkId={selHighlight.id} onShared={(m) => (setToast(m), closeSel())} /> : undefined}
        />
      )}
      {footnote && (
        <FootnotePopup
          anchor={footnote.anchor}
          text={footnote.text}
          onClose={() => setFootnote(null)}
          onGoTo={() => {
            void viewRef.current?.goTo(footnote.href);
            setFootnote(null);
          }}
        />
      )}
      <ReadAloudLayer bookId={id} viewRef={viewRef} ready={status === "ready" && !pdfPos} /> {/* ws/readaloud hook: read aloud, word help, quizzes */}
      <ReaderHandoffOffer
        bookId={id}
        hasAudio={!!(book?.hasAudio || book?.absItemId)}
        ready={status === "ready"}
        fraction={pdfPos ? fraction(pdfPos) : (loc?.fraction ?? 0)}
        kid={kid}
        skip={openAt != null}
        goToFraction={(f) => (pdfRef.current ? void pdfRef.current.goTo(Math.round(f * (pdfRef.current.total - 1))) : void viewRef.current?.goToFraction(f))}
      />
      {toast && (
        <div className="bb-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function sortKey(l: Bookmark["locator"]): number {
  if (l.kind === "epub") return l.percent;
  if (l.kind === "page") return l.totalPages > 0 ? l.page / l.totalPages : l.page;
  return 0;
}

function Toc({
  items,
  current,
  onPick,
}: {
  items: { label: string; href: string; subitems?: { label: string; href: string }[] }[];
  current?: string;
  onPick(href: string): void;
}) {
  if (!items.length) return <p className="bb-muted">This book has no table of contents.</p>;
  return (
    <ul className="bb-list bb-toc">
      {items.map((t) => (
        <li key={t.href}>
          <button className="bb-list-btn" aria-current={t.href === current ? "true" : undefined} onClick={() => onPick(t.href)}>
            {t.label}
          </button>
          {t.subitems?.length ? <Toc items={t.subitems} current={current} onPick={onPick} /> : null}
        </li>
      ))}
    </ul>
  );
}
