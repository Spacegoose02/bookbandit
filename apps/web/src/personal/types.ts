/** Personal library API shapes (server: apps/server/src/personal). */
import type { BookSummary } from "../api/types";

export type ShelfKind = "want-to-read" | "custom";

export interface MyShelf {
  id: string;
  name: string;
  kind: ShelfKind;
  count: number;
  preview: BookSummary[];
  createdAt: number;
}

export interface ShelfBooks {
  shelf: { id: string; name: string; kind: ShelfKind };
  total: number;
  items: { book: BookSummary; addedAt: number; finished: boolean; myStars: number | null }[];
}

export interface BookShelfState {
  id: string;
  name: string;
  kind: ShelfKind;
  has: boolean;
}

export interface Review {
  stars: number;
  review: string | null;
  spoiler: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface BookReviews {
  count: number;
  average: number | null;
  mine: Review | null;
  others: (Review & { user: { id: string; displayName: string; avatar: string | null; isKid: boolean } })[];
}

export interface MyReview extends Review {
  book: BookSummary;
}

export interface FollowedAuthor {
  id: string;
  name: string;
  since: number;
}

export interface FinishedBook {
  book: BookSummary | null;
  title: string;
  authors: string[];
  finishedAt: number;
  pages: number | null;
  stars: number | null;
  source: string;
}

export interface MyStats {
  year: number;
  years: { year: number; books: number }[];
  totals: { seconds: number; readSeconds: number; listenSeconds: number; daysRead: number; books: number; pages: number };
  streak: { current: number; longest: number };
  months: { month: number; readSeconds: number; listenSeconds: number; books: number }[];
  /** Seconds per weekday, Monday first. */
  weekdays: number[];
  topAuthors: { name: string; books: number }[];
  averageStars: number | null;
  favourite: FinishedBook | null;
  finished: FinishedBook[];
  challenge: { target: number; done: number } | null;
}

export type NotificationKind = "request-approved" | "request-declined" | "request-ready" | "series-next" | "author-new";

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  bookId: string | null;
  coverPath: string | null;
  link: string | null;
  createdAt: number;
  read: boolean;
}
