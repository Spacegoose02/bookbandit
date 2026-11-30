import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { kindleReadUrl, RATING_LABELS } from "@bookbandit/shared";
import { api, ApiError } from "../api/client";
import type { BookDetail } from "../api/types";
import { BarnabyEmpty } from "../brand/Barnaby";
import { READABLE_FORMATS } from "../reader/formats";
import { OfflineButton } from "../native/OfflineButton";
import { BookCategories, useBookCategories } from "../discover/BookCategories";
import { Cover } from "./BookCard";
import { ListenButton } from "../audio/ListenButton";
import { SendToKindleButton } from "../kindle/SendToKindleButton";
import { ElsewhereLinks } from "../imports/ElsewhereLinks";
import { MoreLikeThis } from "../ai/MoreLikeThis";
import { BookClubCard } from "../bookclub/BookClub"; // family book club
import { useSession } from "../app/session";
import { useBookEditor, useBookEdited } from "../admin/BookEditHost";
import { ApproveForKids } from "../family/approved"; // families: parent approved
import { BookReviewsSection, FollowAuthors, ShelfButtons } from "../personal/BookControls"; // ws/personal

export function BookPage() {
  const { id = "" } = useParams();
  const [book, setBook] = useState<BookDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { me } = useSession();
  const edit = useBookEditor();
  const [version, setVersion] = useState(0);
  const categories = useBookCategories(book ? id : null, version);
  useBookEdited(
    useCallback(() => setVersion((v) => v + 1), []),
    id,
  );

  useEffect(() => {
    if (!version) setBook(null);
    setMissing(false);
    api
      .book(id)
      .then(setBook)
      .catch((e: unknown) => {
        // Locked books are 404 on purpose, so "not here" covers both.
        if ((e instanceof ApiError && e.notFound) || (e as { notFound?: boolean }).notFound) setMissing(true);
        else setError(e instanceof Error ? e.message : String(e));
      });
  }, [id, version]);

  if (missing)
    return (
      <BarnabyEmpty title="Barnaby can't find that book">
        <Link className="bb-btn" to="/">
          Back to books
        </Link>
      </BarnabyEmpty>
    );
  if (error) return <p className="bb-page bb-error">{error}</p>;
  if (!book) return <div className="bb-page bb-muted">Loading…</div>;

  const readable = book.files?.filter((f) => READABLE_FORMATS.includes(f.format)) ?? [];
  const pct = book.percent ? Math.round(book.percent * 100) : 0;

  return (
    <div className="bb-page bb-book">
      <div className="bb-book-cover">
        <Cover book={book} />
      </div>
      <div className="bb-book-info">
        <h1 className="bb-h1">{book.title}</h1>
        {book.subtitle && <p className="bb-subtitle">{book.subtitle}</p>}
        <p className="bb-muted">
          {book.authors?.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              <Link className="bb-link" to={`/browse?${new URLSearchParams({ author: a.id, authorName: a.name })}`}>
                {a.name}
              </Link>
            </span>
          ))}
          {book.publishedYear ? ` · ${book.publishedYear}` : ""}
        </p>
        {!me?.isKid && book.authors?.length ? <FollowAuthors authors={book.authors} /> : null}
        {book.series?.map((s) => (
          <p key={s.id}>
            <Link className="bb-link" to={`/series/${encodeURIComponent(s.id)}`}>
              {s.name}
              {s.position != null ? `, book ${s.position}` : ""}
            </Link>
          </p>
        ))}
        <div className="bb-actions">
          {readable.length > 0 && (
            <Link className="bb-btn bb-btn-primary bb-btn-big" to={`/read/${book.id}`}>
              {pct > 0 && pct < 100 ? `Keep reading (${pct}%)` : "Read"}
            </Link>
          )}
          {readable.length > 0 && categories?.cookbook && (
            <Link className="bb-btn bb-btn-big" to={`/cook/${book.id}`}>
              🍳 Cook mode
            </Link>
          )}
          {book.kindleAsin && (
            <a
              className={`bb-btn bb-btn-big${book.kindleOnly ? " bb-btn-primary" : ""}`}
              href={kindleReadUrl(book.kindleAsin)}
              target="_blank"
              rel="noreferrer"
            >
              Read in Kindle
            </a>
          )}
          <ShelfButtons bookId={book.id} />
          <OfflineButton book={book} />
          <ListenButton book={book} />
          <SendToKindleButton book={book} />
          <ElsewhereLinks bookId={book.id} hasFiles={readable.length > 0} />
          {edit && (
            <button className="bb-btn bb-btn-big" onClick={() => edit(book.id)}>
              ✎ Edit
            </button>
          )}
        </div>
        {book.kindleOnly && (
          <p className="bb-muted bb-small">This book lives in your Kindle library, so it opens in Amazon's Kindle reader.</p>
        )}
        {book.description && <p className="bb-description">{book.description}</p>}
        {(me?.role === "parent" || me?.role === "admin") && !book.kindleOnly && <ApproveForKids bookId={book.id} />}
        <BookCategories categories={categories} />
        <dl className="bb-facts">
          {book.rating && (
            <>
              <dt>Age group</dt>
              <dd>{RATING_LABELS[book.rating]}</dd>
            </>
          )}
          {book.publisher && (
            <>
              <dt>Publisher</dt>
              <dd>{book.publisher}</dd>
            </>
          )}
          {book.pageCount && (
            <>
              <dt>Pages</dt>
              <dd>{book.pageCount}</dd>
            </>
          )}
          {readable.length > 0 && (
            <>
              <dt>Formats</dt>
              <dd>{readable.map((f) => f.format.toUpperCase()).join(", ")}</dd>
            </>
          )}
        </dl>
      </div>
      <BookReviewsSection bookId={book.id} kid={me?.isKid} />
      <BookClubCard bookId={book.id} />
      <MoreLikeThis bookId={book.id} kid={me?.isKid} />
    </div>
  );
}
