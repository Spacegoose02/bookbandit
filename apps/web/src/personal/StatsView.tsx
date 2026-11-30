/** /my/stats: a grown-up's reading year in numbers, with a yearly book challenge. */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Cover } from "../library/BookCard";
import { personalApi } from "./api";
import { StarsShown } from "./Stars";
import type { MyStats } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function hours(seconds: number): string {
  const h = seconds / 3600;
  if (h >= 10) return `${Math.round(h)} h`;
  if (h >= 1) return `${Math.round(h * 10) / 10} h`;
  return `${Math.round(seconds / 60)} min`;
}

interface Bar {
  label: string;
  value: number;
  /** Shown on hover and read by screen readers. */
  tip: string;
}

/** Single-series column chart: one accent colour, labels under each bar, tooltip on hover. */
function Columns({ bars, label, highlight }: { bars: Bar[]; label: string; highlight?: string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="bb-my-cols" role="list" aria-label={label}>
      {bars.map((b) => (
        <div key={b.label} className={`bb-my-col${highlight === b.label ? " is-current" : ""}`} role="listitem" aria-label={b.tip} tabIndex={0} data-tip={b.tip}>
          <div className="bb-my-col-track">
            <div className="bb-my-col-bar" style={{ height: `${b.value > 0 ? Math.max(2, (b.value / max) * 100) : 0}%` }} />
          </div>
          <span className="bb-my-col-label" aria-hidden>
            {b.label}
          </span>
        </div>
      ))}
    </div>
  );
}

function Tile({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="bb-my-tile">
      <span className="bb-my-tile-value">{value}</span>
      <span className="bb-my-tile-label">{label}</span>
      {sub && <span className="bb-my-tile-sub">{sub}</span>}
    </div>
  );
}

function Challenge({ stats, onChange }: { stats: MyStats; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState(String(stats.challenge?.target ?? 24));
  const c = stats.challenge;
  const thisYear = new Date().getFullYear();
  if (!c && stats.year < thisYear && !editing) return null;

  if (editing || !c)
    return (
      <form
        className="bb-my-challenge"
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(target);
          if (n > 0) void personalApi.setChallenge(stats.year, Math.round(n)).then(() => {
            setEditing(false);
            onChange();
          });
        }}
      >
        <label>
          <span className="bb-my-h3">Reading challenge for {stats.year}</span>
          <span className="bb-my-row">
            Read
            <input className="bb-input bb-my-num" type="number" min={1} max={1000} value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Books to read" />
            books
            <button className="bb-btn bb-btn-primary" type="submit">
              {c ? "Save" : "Set a goal"}
            </button>
            {c && (
              <button
                className="bb-btn bb-btn-ghost"
                type="button"
                onClick={() => void personalApi.setChallenge(stats.year, null).then(() => {
                  setEditing(false);
                  onChange();
                })}
              >
                Remove goal
              </button>
            )}
          </span>
        </label>
      </form>
    );

  const pct = Math.min(100, Math.round((c.done / c.target) * 100));
  const left = Math.max(0, c.target - c.done);
  return (
    <div className="bb-my-challenge">
      <div className="bb-my-row bb-my-spread">
        <span className="bb-my-h3">
          {c.done} of {c.target} books in {stats.year}
        </span>
        <button className="bb-btn bb-btn-ghost bb-small" onClick={() => setEditing(true)}>
          Change goal
        </button>
      </div>
      <div className="bb-my-meter" role="progressbar" aria-valuemin={0} aria-valuemax={c.target} aria-valuenow={c.done} aria-label="Reading challenge">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="bb-muted bb-small">{left ? `${left} to go.` : "Goal reached. Nicely done!"}</p>
    </div>
  );
}

export function StatsView() {
  const [year, setYear] = useState<number | undefined>(undefined);
  const [stats, setStats] = useState<MyStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    personalApi.stats(year).then(setStats, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [year, version]);

  if (error) return <p className="bb-error">{error}</p>;
  if (!stats) return <p className="bb-muted">Loading…</p>;

  const t = stats.totals;
  const thisMonth = new Date().getFullYear() === stats.year ? MONTHS[new Date().getMonth()] : undefined;
  return (
    <div className="bb-my-stats">
      <div className="bb-my-row bb-my-years" role="group" aria-label="Year">
        {stats.years.map((y) => (
          <button key={y.year} type="button" className="bb-chip" aria-pressed={y.year === stats.year} onClick={() => setYear(y.year)}>
            {y.year}
          </button>
        ))}
      </div>

      <Challenge key={stats.year} stats={stats} onChange={() => setVersion((v) => v + 1)} />

      <div className="bb-my-tiles">
        <Tile value={String(t.books)} label="books finished" sub={t.pages ? `${t.pages.toLocaleString()} pages` : undefined} />
        <Tile value={hours(t.readSeconds)} label="reading" />
        <Tile value={hours(t.listenSeconds)} label="listening" />
        <Tile value={String(t.daysRead)} label="days with a book" />
        <Tile value={`${stats.streak.current}`} label="day streak" sub={`Longest: ${stats.streak.longest} days`} />
        {stats.averageStars != null && <Tile value={`${stats.averageStars}★`} label="average rating" />}
      </div>

      <div className="bb-my-charts">
        <section className="bb-my-card">
          <h3 className="bb-my-h3">Time with books each month</h3>
          <Columns
            label={`Hours reading and listening each month of ${stats.year}`}
            highlight={thisMonth}
            bars={stats.months.map((m) => ({
              label: MONTHS[m.month - 1]!,
              value: m.readSeconds + m.listenSeconds,
              tip: `${MONTHS[m.month - 1]}: ${hours(m.readSeconds + m.listenSeconds)} (reading ${hours(m.readSeconds)}, listening ${hours(m.listenSeconds)}), ${m.books} ${m.books === 1 ? "book" : "books"} finished`,
            }))}
          />
        </section>
        <section className="bb-my-card">
          <h3 className="bb-my-h3">Books finished each year</h3>
          <Columns
            label="Books finished each year"
            highlight={String(stats.year)}
            bars={stats.years.map((y) => ({ label: String(y.year), value: y.books, tip: `${y.year}: ${y.books} ${y.books === 1 ? "book" : "books"}` }))}
          />
        </section>
        <section className="bb-my-card">
          <h3 className="bb-my-h3">When you read</h3>
          <Columns label="Time with books by day of the week" bars={stats.weekdays.map((s, i) => ({ label: WEEKDAYS[i]!, value: s, tip: `${WEEKDAYS[i]}: ${hours(s)}` }))} />
        </section>
        <section className="bb-my-card">
          <h3 className="bb-my-h3">Most-read authors</h3>
          {stats.topAuthors.length ? (
            <ol className="bb-my-top">
              {stats.topAuthors.map((a) => (
                <li key={a.name}>
                  <span>{a.name}</span>
                  <span className="bb-muted">
                    {a.books} {a.books === 1 ? "book" : "books"}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="bb-muted">Finish a book and your authors show up here.</p>
          )}
          {stats.favourite && (
            <p className="bb-my-fav">
              <span className="bb-muted bb-small">Top rated this year</span>
              <br />
              <strong>{stats.favourite.title}</strong> {stats.favourite.stars && <StarsShown stars={stats.favourite.stars} />}
            </p>
          )}
        </section>
      </div>

      <section>
        <h3 className="bb-my-h3">Finished in {stats.year}</h3>
        {stats.finished.length ? (
          <ul className="bb-my-finished">
            {stats.finished.map((f, i) => (
              <li key={`${f.book?.id ?? f.title}-${i}`}>
                {f.book ? (
                  <Link to={`/book/${f.book.id}`} className="bb-my-finished-cover">
                    <Cover book={f.book} />
                  </Link>
                ) : (
                  <span className="bb-my-finished-cover is-blank" aria-hidden>
                    {f.title.slice(0, 1)}
                  </span>
                )}
                <span className="bb-my-finished-title">{f.title}</span>
                <span className="bb-muted bb-small">
                  {new Date(f.finishedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                  {f.source !== "bookbandit" ? " · imported" : ""}
                </span>
                {f.stars ? <StarsShown stars={f.stars} /> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="bb-muted">Nothing finished yet this year. Books you finish in the reader, or import from Goodreads or StoryGraph, show up here.</p>
        )}
      </section>
    </div>
  );
}
