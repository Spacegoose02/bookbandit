/**
 * The book page's personal bits: Want to read, other shelves, your stars and review, following
 * the author, and what the rest of the household thought.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { AuthorRef } from "../api/types";
import { personalApi } from "./api";
import { StarPicker, StarsShown } from "./Stars";
import type { BookReviews, BookShelfState } from "./types";
import "./personal.css";

export function ShelfButtons({ bookId }: { bookId: string }) {
  const [shelves, setShelves] = useState<BookShelfState[] | null>(null);
  const [open, setOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    personalApi.bookShelves(bookId).then(setShelves, () => setShelves(null));
  }, [bookId]);
  if (!shelves) return null;

  const want = shelves.find((s) => s.kind === "want-to-read");
  const others = shelves.filter((s) => s.kind === "custom");
  const onOthers = others.filter((s) => s.has).length;

  async function toggle(s: BookShelfState) {
    setError(null);
    const next = !s.has;
    setShelves((list) => list?.map((x) => (x.id === s.id ? { ...x, has: next } : x)) ?? null);
    try {
      await (next ? personalApi.addToShelf(s.id, bookId) : personalApi.removeFromShelf(s.id, bookId));
    } catch (e) {
      setShelves((list) => list?.map((x) => (x.id === s.id ? { ...x, has: !next } : x)) ?? null);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    try {
      const shelf = await personalApi.createShelf(name);
      await personalApi.addToShelf(shelf.id, bookId);
      setShelves((list) => [...(list ?? []), { id: shelf.id, name: shelf.name, kind: shelf.kind, has: true }]);
      setNewName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="bb-my-shelf-btns">
      {want && (
        <button type="button" className={`bb-btn bb-btn-big${want.has ? " is-on" : ""}`} aria-pressed={want.has} onClick={() => void toggle(want)}>
          {want.has ? "✓ Want to read" : "+ Want to read"}
        </button>
      )}
      <div className="bb-my-menu-wrap">
        <button type="button" className="bb-btn bb-btn-big" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {onOthers ? `On ${onOthers} shelf${onOthers > 1 ? "s" : ""}` : "Add to shelf"} ▾
        </button>
        {open && (
          <div className="bb-my-menu" role="group" aria-label="Your shelves">
            {others.map((s) => (
              <label key={s.id} className="bb-my-menu-item">
                <input type="checkbox" checked={s.has} onChange={() => void toggle(s)} /> {s.name}
              </label>
            ))}
            {!others.length && <p className="bb-muted bb-small">No shelves of your own yet.</p>}
            <form onSubmit={create} className="bb-my-menu-new">
              <input className="bb-input" placeholder="New shelf name" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} aria-label="New shelf name" />
              <button className="bb-btn" type="submit" disabled={!newName.trim()}>
                Add
              </button>
            </form>
            <Link to="/my" className="bb-link bb-small">
              Manage shelves
            </Link>
          </div>
        )}
      </div>
      {error && <p className="bb-error bb-small">{error}</p>}
    </div>
  );
}

export function FollowAuthors({ authors }: { authors: AuthorRef[] }) {
  const [following, setFollowing] = useState<Set<string> | null>(null);
  const ids = authors.map((a) => a.id).join(",");
  useEffect(() => {
    if (!ids) return;
    personalApi.following(ids.split(",")).then((f) => setFollowing(new Set(f)), () => setFollowing(null));
  }, [ids]);
  if (!following || !authors.length) return null;
  return (
    <div className="bb-my-follow">
      {authors.slice(0, 3).map((a) => {
        const on = following.has(a.id);
        return (
          <button
            key={a.id}
            type="button"
            className={`bb-chip${on ? " is-on" : ""}`}
            aria-pressed={on}
            title={on ? "You'll hear when a new book by this author arrives" : "Get told when a new book by this author arrives"}
            onClick={() => {
              const next = new Set(following);
              if (on) next.delete(a.id);
              else next.add(a.id);
              setFollowing(next);
              personalApi.follow(a.id, !on).catch(() => setFollowing(following));
            }}
          >
            {on ? `✓ Following ${a.name}` : `+ Follow ${a.name}`}
          </button>
        );
      })}
    </div>
  );
}

function when(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function BookReviewsSection({ bookId, kid = false }: { bookId: string; kid?: boolean }) {
  const [data, setData] = useState<BookReviews | null>(null);
  const [editing, setEditing] = useState(false);
  const [stars, setStars] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    personalApi.reviews(bookId).then((d) => {
      setData(d);
      setStars(d.mine?.stars ?? null);
      setText(d.mine?.review ?? "");
      setSpoiler(d.mine?.spoiler ?? false);
    }, () => setData(null));
  useEffect(() => {
    setEditing(false);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId]);
  if (!data) return null;

  async function save(nextStars = stars, withText = true) {
    if (!nextStars) return;
    setError(null);
    try {
      await personalApi.saveReview(bookId, {
        stars: nextStars,
        review: withText ? text.trim() || null : (data?.mine?.review ?? null),
        spoiler: withText ? spoiler : (data?.mine?.spoiler ?? false),
      });
      setEditing(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="bb-my-reviews" aria-labelledby="bb-reviews-h">
      <h2 id="bb-reviews-h" className="bb-my-h2">
        {kid ? "What did you think?" : "Ratings and reviews"}
        {data.average != null && (
          <span className="bb-my-avg">
            <StarsShown stars={data.average} /> {data.average} · {data.count} {data.count === 1 ? "rating" : "ratings"} at home
          </span>
        )}
      </h2>

      <div className="bb-my-review mine">
        <div className="bb-my-review-head">
          <strong>You</strong>
          <StarPicker
            value={stars}
            onChange={(v) => {
              setStars(v);
              if (!editing) void save(v, false);
            }}
          />
          {data.mine && !editing && (
            <button type="button" className="bb-btn bb-btn-ghost bb-small" onClick={() => setEditing(true)}>
              {data.mine.review ? "Edit review" : "Write a review"}
            </button>
          )}
          {!data.mine && !editing && <span className="bb-muted bb-small">Tap a star to rate</span>}
        </div>
        {data.mine?.review && !editing && <p className="bb-my-review-text">{data.mine.review}</p>}
        {editing && (
          <form
            className="bb-my-review-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <textarea
              className="bb-input"
              rows={4}
              maxLength={5000}
              placeholder={kid ? "What was your favorite part?" : "A few words for the family (optional)"}
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Your review"
            />
            <label className="bb-small">
              <input type="checkbox" checked={spoiler} onChange={(e) => setSpoiler(e.target.checked)} /> Has spoilers (hide it until someone taps)
            </label>
            <div className="bb-my-row">
              <button className="bb-btn bb-btn-primary" type="submit" disabled={!stars}>
                Save
              </button>
              <button type="button" className="bb-btn bb-btn-ghost" onClick={() => setEditing(false)}>
                Cancel
              </button>
              {data.mine && (
                <button
                  type="button"
                  className="bb-btn bb-btn-ghost"
                  onClick={() =>
                    void personalApi.deleteReview(bookId).then(() => {
                      setEditing(false);
                      return load();
                    })
                  }
                >
                  Remove my rating
                </button>
              )}
            </div>
          </form>
        )}
        {error && <p className="bb-error bb-small">{error}</p>}
      </div>

      {data.others.map((o) => {
        const hidden = o.spoiler && !shown.has(o.user.id);
        return (
          <div key={o.user.id} className="bb-my-review">
            <div className="bb-my-review-head">
              <strong>
                {o.user.avatar ? <span aria-hidden>{o.user.avatar} </span> : null}
                {o.user.displayName}
              </strong>
              <StarsShown stars={o.stars} />
              <span className="bb-muted bb-small">{when(o.updatedAt)}</span>
            </div>
            {o.review &&
              (hidden ? (
                <button type="button" className="bb-my-spoiler" onClick={() => setShown(new Set(shown).add(o.user.id))}>
                  Spoiler: tap to show
                </button>
              ) : (
                <p className="bb-my-review-text">{o.review}</p>
              ))}
          </div>
        );
      })}
    </section>
  );
}
