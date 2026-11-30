/** Minimal types for the parts of foliate-js we use. The library ships plain JS. */
declare module "foliate-js/view.js" {
  export interface FoliateTocItem {
    label: string;
    href: string;
    subitems?: FoliateTocItem[];
  }
  export interface FoliateLocation {
    fraction: number;
    cfi: string;
    location?: { current: number; next: number; total: number };
    section?: { current: number; total: number };
    tocItem?: { label?: string; href?: string } | null;
    pageItem?: { label?: string } | null;
    /** Rough minutes left (foliate's estimate from section sizes). */
    time?: { section: number; total: number };
  }
  export interface FoliateSection {
    id?: string;
    linear?: string;
    createDocument?: () => Promise<Document>;
  }
  export interface FoliateResolved {
    index: number;
    anchor?: (doc: Document) => Range | Element | null;
  }
  export interface FoliateSearchExcerpt {
    pre: string;
    match: string;
    post: string;
  }
  export type FoliateSearchResult =
    | "done"
    | { progress: number }
    | { label: string; subitems: { cfi: string; excerpt: FoliateSearchExcerpt }[] }
    | { cfi: string; excerpt: FoliateSearchExcerpt };
  export interface FoliateRenderer extends HTMLElement {
    setStyles(css: string | [string, string]): void;
    next(): Promise<void>;
    prev(): Promise<void>;
  }
  export interface FoliateView extends HTMLElement {
    book: {
      metadata?: { title?: string };
      toc?: FoliateTocItem[];
      dir?: string;
      sections?: FoliateSection[];
      resolveHref?(href: string): FoliateResolved | Promise<FoliateResolved>;
    } | null;
    renderer: FoliateRenderer;
    lastLocation: FoliateLocation | null;
    open(book: string | Blob | File): Promise<void>;
    init(opts: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: string | number): Promise<void>;
    goToFraction(fraction: number): Promise<void>;
    next(): Promise<void>;
    prev(): Promise<void>;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
    addAnnotation(a: { value: string; color?: string }, remove?: boolean): Promise<unknown>;
    deleteAnnotation(a: { value: string }): Promise<unknown>;
    getCFI(index: number, range?: Range): string;
    resolveNavigation(target: string | number): FoliateResolved | undefined;
    search(opts: { query: string; matchCase?: boolean; matchDiacritics?: boolean; matchWholeWords?: boolean; index?: number }): AsyncGenerator<FoliateSearchResult>;
    clearSearch(): void;
    deselect(): void;
  }
  export class View extends HTMLElement {}
}

declare module "foliate-js/overlayer.js" {
  type Rect = { left: number; top: number; width: number; height: number };
  export class Overlayer {
    static highlight(rects: Rect[], options?: { color?: string; padding?: number }): SVGElement;
    static underline(rects: Rect[], options?: { color?: string; width?: number }): SVGElement;
  }
}
