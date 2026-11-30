/**
 * Family book club API (apps/server/src/bookclub/README.md). The demo version keeps one sample
 * club about "The Dinosaur Who Loved Books" in localStorage.
 */
import type { ReadingLocator, Role } from "@bookbandit/shared";
import { api, isDemo, request } from "../api/client";

export interface ClubPerson {
  id: string;
  displayName: string;
  avatar: string | null;
}

export interface ClubMember extends ClubPerson {
  role: Role;
  percent: number;
  finished: boolean;
  me: boolean;
}

export interface Club {
  id: string;
  name: string;
  book: { id: string; title: string; coverPath: string | null };
  createdBy: string | null;
  canManage: boolean;
  createdAt: number;
  noteCount: number;
  members: ClubMember[];
}

export interface ClubReply {
  id: string;
  author: ClubPerson;
  mine: boolean;
  body: string | null;
  createdAt: number;
}

export interface ClubNote {
  id: string;
  author: ClubPerson;
  mine: boolean;
  percent: number;
  /** Past the viewer's own place in the book. */
  ahead: boolean;
  createdAt: number;
  kind: "bookmark" | "highlight" | "sticker";
  color: string | null;
  /** Null while it's ahead of the viewer and not revealed. */
  quote: string | null;
  note: string | null;
  locator: ReadingLocator | null;
  replyCount: number;
  replies: ClubReply[];
}

export type ShareNote = { bookmarkId: string } | { locator: ReadingLocator; text?: string; note?: string; color?: string };

export interface ClubApi {
  clubs(bookId?: string): Promise<Club[]>;
  club(id: string): Promise<Club>;
  people(bookId: string): Promise<(ClubPerson & { role: Role })[]>;
  create(body: { bookId: string; name?: string; memberIds: string[] }): Promise<Club>;
  update(id: string, body: { name?: string; addMemberIds?: string[]; removeMemberIds?: string[] }): Promise<Club>;
  leave(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  notes(id: string, reveal?: boolean): Promise<ClubNote[]>;
  share(id: string, body: ShareNote): Promise<ClubNote>;
  reply(id: string, noteId: string, body: string): Promise<ClubReply>;
  removeNote(id: string, noteId: string): Promise<void>;
}

const enc = encodeURIComponent;
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const httpClubApi: ClubApi = {
  clubs: async (bookId) => (await request<{ items: Club[] }>(`/api/clubs${bookId ? `?bookId=${enc(bookId)}` : ""}`)).items,
  club: (id) => request(`/api/clubs/${enc(id)}`),
  people: async (bookId) => (await request<{ items: (ClubPerson & { role: Role })[] }>(`/api/clubs/people?bookId=${enc(bookId)}`)).items,
  create: (body) => request("/api/clubs", post(body)),
  update: (id, body) => request(`/api/clubs/${enc(id)}`, { method: "PATCH", body: JSON.stringify(body) }),
  leave: async (id) => void (await request(`/api/clubs/${enc(id)}/members/me`, { method: "DELETE" })),
  remove: async (id) => void (await request(`/api/clubs/${enc(id)}`, { method: "DELETE" })),
  notes: async (id, reveal) => (await request<{ items: ClubNote[] }>(`/api/clubs/${enc(id)}/notes${reveal ? "?reveal=1" : ""}`)).items,
  share: (id, body) => request(`/api/clubs/${enc(id)}/notes`, post(body)),
  reply: (id, noteId, body) => request(`/api/clubs/${enc(id)}/notes/${enc(noteId)}/replies`, post({ body })),
  removeNote: async (id, noteId) => void (await request(`/api/clubs/${enc(id)}/notes/${enc(noteId)}`, { method: "DELETE" })),
};

// ---------------------------------------------------------------- demo

interface DemoState {
  clubs: { id: string; name: string; bookId: string; createdBy: string; createdAt: number; memberIds: string[] }[];
  notes: {
    id: string;
    clubId: string;
    userId: string;
    percent: number;
    kind: ClubNote["kind"];
    quote: string | null;
    note: string | null;
    color: string | null;
    parentId: string | null;
    createdAt: number;
  }[];
}

const DEMO_PEOPLE: Record<string, ClubPerson & { role: Role; percent: number }> = {
  "u-adult": { id: "u-adult", displayName: "Sam", avatar: null, role: "admin", percent: 0.42 },
  "u-kid": { id: "u-kid", displayName: "Mia", avatar: "🦊", role: "kid", percent: 0.18 },
  "u-gran": { id: "u-gran", displayName: "Grandma Jo", avatar: null, role: "adult", percent: 0.71 },
  "u-dad": { id: "u-dad", displayName: "Dad", avatar: null, role: "parent", percent: 0.3 },
};
const KEY = "bb-demo-clubs";
const day = 86_400_000;

function seed(): DemoState {
  const t = Date.UTC(2026, 10, 28, 19);
  return {
    clubs: [{ id: "club-1", name: "Bedtime book club", bookId: "b1", createdBy: "u-adult", createdAt: t - 3 * day, memberIds: ["u-adult", "u-kid", "u-gran"] }],
    notes: [
      { id: "n1", clubId: "club-1", userId: "u-kid", percent: 0.08, kind: "highlight", quote: "Barnaby the raccoon lived in the attic of the old town library", note: "I want to live in a library too!!", color: "yellow", parentId: null, createdAt: t - 2 * day },
      { id: "n1r1", clubId: "club-1", userId: "u-gran", percent: 0.08, kind: "bookmark", quote: null, note: "Me too, sweetheart. Bring snacks.", color: null, parentId: "n1", createdAt: t - 2 * day + 3_600_000 },
      { id: "n2", clubId: "club-1", userId: "u-adult", percent: 0.15, kind: "highlight", quote: "“A story with a hole in it,” he whispered, “is like a bridge with a plank missing.”", note: "Lovely line. What do you think happened to the page?", color: "blue", parentId: null, createdAt: t - day },
      { id: "n3", clubId: "club-1", userId: "u-gran", percent: 0.55, kind: "highlight", quote: "The moth knew more than it was saying.", note: "I KNEW it was the moth.", color: "pink", parentId: null, createdAt: t - 3_600_000 },
    ],
  };
}

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch {
    /* ignore */
  }
  return seed();
}
function save(s: DemoState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
const nid = () => Math.random().toString(36).slice(2, 10);
const notFound = () => Object.assign(new Error("Not found"), { status: 404, notFound: true });

async function demoMe() {
  return api.me();
}

async function demoView(c: DemoState["clubs"][number], meId: string, s: DemoState): Promise<Club> {
  const book = await api.book(c.bookId);
  return {
    id: c.id,
    name: c.name,
    book: { id: book.id, title: book.title, coverPath: book.coverPath ?? null },
    createdBy: c.createdBy,
    canManage: c.createdBy === meId,
    createdAt: c.createdAt,
    noteCount: s.notes.filter((n) => n.clubId === c.id && !n.parentId).length,
    members: c.memberIds
      .map((id) => DEMO_PEOPLE[id]!)
      .map((p) => ({ ...p, finished: false, me: p.id === meId }))
      .sort((a, b) => b.percent - a.percent),
  };
}

export const demoClubApi: ClubApi = {
  async clubs(bookId) {
    const me = await demoMe();
    const s = load();
    const mine = s.clubs.filter((c) => c.memberIds.includes(me.id) && (!bookId || c.bookId === bookId));
    const out: Club[] = [];
    for (const c of mine) out.push(await demoView(c, me.id, s).catch(() => null as never));
    return out.filter(Boolean);
  },
  async club(id) {
    const me = await demoMe();
    const s = load();
    const c = s.clubs.find((x) => x.id === id && x.memberIds.includes(me.id));
    if (!c) throw notFound();
    return demoView(c, me.id, s);
  },
  async people() {
    const me = await demoMe();
    if (me.isKid) return [];
    return Object.values(DEMO_PEOPLE).filter((p) => p.id !== me.id);
  },
  async create(body) {
    const me = await demoMe();
    const s = load();
    const book = await api.book(body.bookId);
    const c = { id: `club-${nid()}`, name: body.name || `${book.title} club`, bookId: body.bookId, createdBy: me.id, createdAt: Date.now(), memberIds: [me.id, ...body.memberIds] };
    s.clubs.push(c);
    save(s);
    return demoView(c, me.id, s);
  },
  async update(id, body) {
    const me = await demoMe();
    const s = load();
    const c = s.clubs.find((x) => x.id === id);
    if (!c) throw notFound();
    if (body.name) c.name = body.name;
    c.memberIds = [...new Set([...c.memberIds, ...(body.addMemberIds ?? [])])].filter((m) => !(body.removeMemberIds ?? []).includes(m));
    save(s);
    return demoView(c, me.id, s);
  },
  async leave(id) {
    const me = await demoMe();
    const s = load();
    const c = s.clubs.find((x) => x.id === id);
    if (c) c.memberIds = c.memberIds.filter((m) => m !== me.id);
    save(s);
  },
  async remove(id) {
    const s = load();
    s.clubs = s.clubs.filter((c) => c.id !== id);
    save(s);
  },
  async notes(id, reveal) {
    const me = await demoMe();
    const s = load();
    const mine = DEMO_PEOPLE[me.id]?.percent ?? 0;
    const person = (uid: string) => {
      const p = DEMO_PEOPLE[uid]!;
      return { id: p.id, displayName: p.displayName, avatar: p.avatar };
    };
    return s.notes
      .filter((n) => n.clubId === id && !n.parentId)
      .sort((a, b) => a.percent - b.percent)
      .map((n) => {
        const ahead = n.userId !== me.id && n.percent > mine + 0.005;
        const hidden = ahead && !reveal;
        const replies = s.notes.filter((r) => r.parentId === n.id).sort((a, b) => a.createdAt - b.createdAt);
        return {
          id: n.id,
          author: person(n.userId),
          mine: n.userId === me.id,
          percent: n.percent,
          ahead,
          createdAt: n.createdAt,
          kind: n.kind,
          color: n.color,
          quote: hidden ? null : n.quote,
          note: hidden ? null : n.note,
          locator: hidden ? null : { kind: "epub" as const, cfi: "", percent: n.percent },
          replyCount: replies.length,
          replies: hidden ? [] : replies.map((r) => ({ id: r.id, author: person(r.userId), mine: r.userId === me.id, body: r.note, createdAt: r.createdAt })),
        };
      });
  },
  async share(id, body) {
    const me = await demoMe();
    const s = load();
    const n = {
      id: nid(),
      clubId: id,
      userId: me.id,
      percent: "locator" in body && body.locator.kind === "epub" ? body.locator.percent : 0,
      kind: ("text" in body && body.text ? "highlight" : "bookmark") as ClubNote["kind"],
      quote: "text" in body ? (body.text ?? null) : null,
      note: "note" in body ? (body.note ?? null) : null,
      color: "text" in body && body.text ? "yellow" : null,
      parentId: null,
      createdAt: Date.now(),
    };
    s.notes.push(n);
    save(s);
    return (await demoClubApi.notes(id, true)).find((x) => x.id === n.id)!;
  },
  async reply(id, noteId, body) {
    const me = await demoMe();
    const s = load();
    const parent = s.notes.find((n) => n.id === noteId)!;
    const r = { id: nid(), clubId: id, userId: me.id, percent: parent.percent, kind: "bookmark" as const, quote: null, note: body, color: null, parentId: noteId, createdAt: Date.now() };
    s.notes.push(r);
    save(s);
    const p = DEMO_PEOPLE[me.id]!;
    return { id: r.id, author: { id: p.id, displayName: p.displayName, avatar: p.avatar }, mine: true, body, createdAt: r.createdAt };
  },
  async removeNote(id, noteId) {
    const s = load();
    s.notes = s.notes.filter((n) => n.id !== noteId && n.parentId !== noteId);
    save(s);
  },
};

export const clubApi: ClubApi = isDemo ? demoClubApi : httpClubApi;
