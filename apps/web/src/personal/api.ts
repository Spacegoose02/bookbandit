/**
 * Personal library calls: own shelves, ratings and reviews, followed authors, stats and
 * notifications. Kept apart from api/client.ts so this area owns its calls; same demo switch.
 */
import { isDemo, request } from "../api/client";
import { demoPersonalApi } from "./demo";
import type { AppNotification, BookReviews, BookShelfState, FollowedAuthor, MyReview, MyShelf, MyStats, Review, ShelfBooks } from "./types";

export interface PersonalApi {
  shelves(): Promise<MyShelf[]>;
  createShelf(name: string): Promise<MyShelf>;
  renameShelf(id: string, name: string): Promise<MyShelf>;
  deleteShelf(id: string): Promise<void>;
  shelfBooks(id: string): Promise<ShelfBooks>;
  addToShelf(id: string, bookId: string): Promise<void>;
  removeFromShelf(id: string, bookId: string): Promise<void>;
  bookShelves(bookId: string): Promise<BookShelfState[]>;
  reviews(bookId: string): Promise<BookReviews>;
  saveReview(bookId: string, r: { stars: number; review: string | null; spoiler: boolean }): Promise<Review>;
  deleteReview(bookId: string): Promise<void>;
  myReviews(): Promise<MyReview[]>;
  followedAuthors(): Promise<FollowedAuthor[]>;
  following(ids: string[]): Promise<string[]>;
  follow(authorId: string, on: boolean): Promise<void>;
  stats(year?: number): Promise<MyStats>;
  setChallenge(year: number, target: number | null): Promise<void>;
  notifications(): Promise<{ unread: number; items: AppNotification[] }>;
  unreadCount(): Promise<number>;
  markRead(ids?: string[]): Promise<number>;
  dismiss(id: string): Promise<void>;
}

const json = (body: unknown) => JSON.stringify(body);
const enc = encodeURIComponent;
const offset = () => -new Date().getTimezoneOffset();

const httpPersonalApi: PersonalApi = {
  shelves: () => request<{ items: MyShelf[] }>("/api/my/shelves").then((r) => r.items),
  createShelf: (name) => request<MyShelf>("/api/my/shelves", { method: "POST", body: json({ name }) }),
  renameShelf: (id, name) => request<MyShelf>(`/api/my/shelves/${enc(id)}`, { method: "PATCH", body: json({ name }) }),
  deleteShelf: (id) => request<void>(`/api/my/shelves/${enc(id)}`, { method: "DELETE" }),
  shelfBooks: (id) => request<ShelfBooks>(`/api/my/shelves/${enc(id)}/books`),
  addToShelf: (id, bookId) => request<void>(`/api/my/shelves/${enc(id)}/books/${enc(bookId)}`, { method: "PUT" }),
  removeFromShelf: (id, bookId) => request<void>(`/api/my/shelves/${enc(id)}/books/${enc(bookId)}`, { method: "DELETE" }),
  bookShelves: (bookId) => request<{ items: BookShelfState[] }>(`/api/my/books/${enc(bookId)}/shelves`).then((r) => r.items),
  reviews: (bookId) => request<BookReviews>(`/api/books/${enc(bookId)}/reviews`),
  saveReview: (bookId, r) => request<Review>(`/api/books/${enc(bookId)}/review`, { method: "PUT", body: json(r) }),
  deleteReview: (bookId) => request<void>(`/api/books/${enc(bookId)}/review`, { method: "DELETE" }),
  myReviews: () => request<{ items: MyReview[] }>("/api/my/reviews").then((r) => r.items),
  followedAuthors: () => request<{ items: FollowedAuthor[] }>("/api/my/authors").then((r) => r.items),
  following: (ids) =>
    ids.length ? request<{ following: string[] }>(`/api/my/authors/following?ids=${enc(ids.join(","))}`).then((r) => r.following) : Promise.resolve([]),
  follow: (authorId, on) => request<void>(`/api/my/authors/${enc(authorId)}`, { method: on ? "PUT" : "DELETE" }),
  stats: (year) => request<MyStats>(`/api/my/stats?utcOffset=${offset()}${year ? `&year=${year}` : ""}`),
  setChallenge: (year, target) =>
    target ? request<void>("/api/my/challenge", { method: "PUT", body: json({ year, target }) }) : request<void>(`/api/my/challenge/${year}`, { method: "DELETE" }),
  notifications: () => request<{ unread: number; items: AppNotification[] }>("/api/notifications"),
  unreadCount: () => request<{ unread: number }>("/api/notifications/count").then((r) => r.unread),
  markRead: (ids) => request<{ unread: number }>("/api/notifications/read", { method: "POST", body: json(ids ? { ids } : {}) }).then((r) => r.unread),
  dismiss: (id) => request<void>(`/api/notifications/${enc(id)}`, { method: "DELETE" }),
};

export const personalApi: PersonalApi = isDemo ? demoPersonalApi : httpPersonalApi;
