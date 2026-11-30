/**
 * /my: a person's own library. Tabs for shelves (Want to read first), ratings, followed authors
 * and reading stats (/my/stats).
 */
import { useEffect, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { BookCard } from "../library/BookCard";
import { BarnabyEmpty } from "../brand/Barnaby";
import { personalApi } from "./api";
import { StarsShown } from "./Stars";
import { StatsView } from "./StatsView";
import type { FollowedAuthor, MyReview, MyShelf, ShelfBooks } from "./types";
import "./personal.css";

export function MyBooksPage({ tab }: { tab: "shelves" | "ratings" | "authors" | "stats" }) {
  return (
    <div className="bb-page bb-my-page">
      <h1 className="bb-h1">My books</h1>
      <nav className="bb-my-tabs" aria-label="My books">
        <NavLink to="/my" end className="bb-my-tab">
          Shelves
        </NavLink>
        <NavLink to="/my/stats" className="bb-my-tab">
          Reading stats
        </NavLink>
        <NavLink to="/my/ratings" className="bb-my-tab">
          My ratings
        </NavLink>
        <NavLink to="/my/authors" className="bb-my-tab">
          Authors I follow
        </NavLink>
      </nav>
      {tab === "shelves" && <ShelvesTab />}
      {tab === "ratings" && <RatingsTab />}
      {tab === "authors" && <AuthorsTab />}
      {tab === "stats" && <StatsView />}
    </div>
  );
}

function ShelvesTab() {
  const { shelfId } = useParams();
  const [shelves, setShelves] = useState<MyShelf[] | null>(null);
  const [books, setBooks] = useState<ShelfBooks | null>(null);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    personalApi.shelves().then(setShelves, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [version]);
  const current = shelves?.find((s) => s.id === shelfId) ?? shelves?.[0];
  useEffect(() => {
    if (!current) return;
    setBooks(null);
    personalApi.shelfBooks(current.id).then(setBooks, () => setBooks(null));
  }, [current?.id, version]);

  if (error) return <p className="bb-error">{error}</p>;
  if (!shelves) return <p className="bb-muted">Loading…</p>;

  const act = (p: Promise<unknown>) =>
    p.then(
      () => {
        setError(null);
        setVersion((v) => v + 1);
      },
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );

  return (
    <div className="bb-my-shelves">
      <aside className="bb-my-shelf-list" aria-label="Your shelves">
        {shelves.map((s) => (
          <Link key={s.id} to={`/my/shelf/${s.id}`} className={`bb-my-shelf-link${s.id === current?.id ? " is-current" : ""}`} aria-current={s.id === current?.id ? "page" : undefined}>
            <span className="bb-my-shelf-name">
              {s.kind === "want-to-read" ? "🔖 " : ""}
              {s.name}
            </span>
            <span className="bb-my-shelf-count">{s.count}</span>
          </Link>
        ))}
        <form
          className="bb-my-new-shelf"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void act(personalApi.createShelf(name.trim())).then(() => setName(""));
          }}
        >
          <input className="bb-input" placeholder="New shelf" aria-label="New shelf name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <button className="bb-btn" type="submit" disabled={!name.trim()}>
            Add
          </button>
        </form>
      </aside>

      <section className="bb-my-shelf-books" aria-live="polite">
        {current && (
          <div className="bb-my-shelf-head">
            {renaming === current.id ? (
              <form
                className="bb-my-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const input = (e.currentTarget.elements.namedItem("name") as HTMLInputElement).value.trim();
                  if (input) void act(personalApi.renameShelf(current.id, input)).then(() => setRenaming(null));
                }}
              >
                <input name="name" className="bb-input" defaultValue={current.name} maxLength={60} aria-label="Shelf name" autoFocus />
                <button className="bb-btn bb-btn-primary" type="submit">
                  Save
                </button>
                <button className="bb-btn bb-btn-ghost" type="button" onClick={() => setRenaming(null)}>
                  Cancel
                </button>
              </form>
            ) : (
              <>
                <h2 className="bb-my-h2">
                  {current.name} <span className="bb-muted">({current.count})</span>
                </h2>
                {current.kind === "custom" && (
                  <div className="bb-my-row">
                    <button className="bb-btn bb-btn-ghost bb-small" onClick={() => setRenaming(current.id)}>
                      Rename
                    </button>
                    <button
                      className="bb-btn bb-btn-ghost bb-small"
                      onClick={() => {
                        if (window.confirm(`Delete the shelf "${current.name}"? The books stay in the library.`)) void act(personalApi.deleteShelf(current.id));
                      }}
                    >
                      Delete shelf
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {!books ? (
          <p className="bb-muted">Loading…</p>
        ) : books.items.length === 0 ? (
          <BarnabyEmpty title={current?.kind === "want-to-read" ? "Nothing on your Want to read shelf yet" : "This shelf is empty"}>
            <p className="bb-muted">
              Open any book and press <strong>{current?.kind === "want-to-read" ? "+ Want to read" : "Add to shelf"}</strong>.
            </p>
            <Link className="bb-btn" to="/discover">
              Find something
            </Link>
          </BarnabyEmpty>
        ) : (
          <div className="bb-grid bb-grid-md">
            {books.items.map((i) => (
              <div key={i.book.id} className="bb-my-shelf-item">
                <BookCard book={i.book} />
                <div className="bb-my-shelf-item-foot">
                  {i.myStars ? <StarsShown stars={i.myStars} /> : i.finished ? <span className="bb-small bb-muted">Finished</span> : <span />}
                  <button
                    type="button"
                    className="bb-link-btn bb-small"
                    aria-label={`Take ${i.book.title} off this shelf`}
                    onClick={() => void act(personalApi.removeFromShelf(books.shelf.id, i.book.id))}
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function RatingsTab() {
  const [items, setItems] = useState<MyReview[] | null>(null);
  useEffect(() => {
    personalApi.myReviews().then(setItems, () => setItems([]));
  }, []);
  if (!items) return <p className="bb-muted">Loading…</p>;
  if (!items.length)
    return (
      <BarnabyEmpty title="No ratings yet">
        <p className="bb-muted">Rate a book from its page. Your family sees your stars and reviews there.</p>
      </BarnabyEmpty>
    );
  return (
    <ul className="bb-my-rating-list">
      {items.map((r) => (
        <li key={r.book.id} className="bb-my-rating">
          <BookCard book={r.book} size="lg" />
          <div>
            <Link to={`/book/${r.book.id}`} className="bb-link">
              <strong>{r.book.title}</strong>
            </Link>
            <div>
              <StarsShown stars={r.stars} size="md" /> <span className="bb-muted bb-small">{new Date(r.updatedAt).toLocaleDateString()}</span>
            </div>
            {r.review && <p className="bb-my-review-text">{r.spoiler ? "(Has spoilers) " : ""}{r.review}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

function AuthorsTab() {
  const [items, setItems] = useState<FollowedAuthor[] | null>(null);
  useEffect(() => {
    personalApi.followedAuthors().then(setItems, () => setItems([]));
  }, []);
  if (!items) return <p className="bb-muted">Loading…</p>;
  if (!items.length)
    return (
      <BarnabyEmpty title="You're not following any authors">
        <p className="bb-muted">Press “Follow” under an author's name on a book page and you'll get a note when a new book of theirs arrives.</p>
      </BarnabyEmpty>
    );
  return (
    <ul className="bb-my-authors">
      {items.map((a) => (
        <li key={a.id}>
          <Link className="bb-link" to={`/browse?${new URLSearchParams({ author: a.id, authorName: a.name })}`}>
            {a.name}
          </Link>
          <button
            type="button"
            className="bb-btn bb-btn-ghost bb-small"
            onClick={() => void personalApi.follow(a.id, false).then(() => setItems(items.filter((x) => x.id !== a.id)))}
          >
            Unfollow
          </button>
        </li>
      ))}
    </ul>
  );
}
