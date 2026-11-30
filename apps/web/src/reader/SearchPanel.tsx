import { useEffect, useRef, useState } from "react";
import type { FoliateSearchExcerpt, FoliateView } from "foliate-js/view.js";

interface Group {
  label: string;
  items: { cfi: string; excerpt: FoliateSearchExcerpt }[];
}

interface Props {
  view: FoliateView | null;
  initialQuery?: string;
  onPick(cfi: string): void;
}

/** Search inside the open book with foliate's built-in search. Matches are outlined on the page. */
export function SearchPanel({ view, initialQuery = "", onPick }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [groups, setGroups] = useState<Group[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [searched, setSearched] = useState("");
  const run = useRef(0);

  const search = async (q: string) => {
    const term = q.trim();
    const id = ++run.current;
    setGroups([]);
    setSearched(term);
    if (!view || term.length < 2) {
      view?.clearSearch();
      setProgress(null);
      return;
    }
    setProgress(0);
    try {
      for await (const r of view.search({ query: term })) {
        if (id !== run.current) return; // a newer search started
        if (r === "done") break;
        if ("progress" in r) setProgress(r.progress);
        else if ("subitems" in r) setGroups((g) => [...g, { label: r.label || "Untitled section", items: r.subitems }]);
      }
    } catch {
      /* a section failed to parse; keep what we found */
    }
    if (id === run.current) setProgress(null);
  };

  useEffect(() => {
    if (initialQuery) void search(initialQuery);
    return () => {
      run.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const total = groups.reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="bb-panel-body bb-search">
      <h2>Search this book</h2>
      <form
        className="bb-search-form"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search(query);
        }}
      >
        <input
          className="bb-input"
          type="search"
          autoFocus
          placeholder="Words or a phrase"
          aria-label="Search this book"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="bb-btn bb-btn-primary" type="submit">
          Search
        </button>
      </form>
      {progress !== null && (
        <p className="bb-muted bb-small" role="status">
          Searching… {Math.round(progress * 100)}%
        </p>
      )}
      {progress === null && searched.length >= 2 && (
        <p className="bb-muted bb-small" role="status">
          {total === 0 ? `No matches for “${searched}”.` : `${total} ${total === 1 ? "match" : "matches"}`}
        </p>
      )}
      {groups.map((g, i) => (
        <section key={`${g.label}-${i}`} className="bb-search-group">
          <h3>{g.label}</h3>
          <ul className="bb-list">
            {g.items.map((it) => (
              <li key={it.cfi}>
                <button className="bb-list-btn bb-search-hit" onClick={() => onPick(it.cfi)}>
                  <span>
                    {it.excerpt.pre}
                    <mark>{it.excerpt.match}</mark>
                    {it.excerpt.post}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
