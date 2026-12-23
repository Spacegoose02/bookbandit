/** Admin → Connections → AI assistants: the on/off switch and the address assistants connect to. */
import type { FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { settings } from "../db/schema.js";

export const ASSISTANT_SETTINGS_KEY = "assistants";

export const AssistantSettingsInput = z
  .object({
    enabled: z.boolean(),
    /** BookBandit's address as the assistant reaches it, without a path. Empty = work it out. */
    publicUrl: z
      .string()
      .trim()
      .max(500)
      .refine((v) => v === "" || originOf(v) !== null, "Use a full address starting with https://, with nothing after the site name")
      .transform((v) => (v ? originOf(v)! : "")),
  })
  .strict();

export type AssistantSettings = z.infer<typeof AssistantSettingsInput>;

/** "https://books.example.com/" → "https://books.example.com"; null when it isn't a bare address. */
export function originOf(value: string): string | null {
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.username || u.password || u.search || u.hash || u.pathname !== "/") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Off until an admin turns it on. */
export function readAssistantSettings(db: Db): AssistantSettings {
  const row = db.select().from(settings).where(eq(settings.key, ASSISTANT_SETTINGS_KEY)).get();
  return { enabled: false, publicUrl: "", ...((row?.value as Partial<AssistantSettings> | undefined) ?? {}) };
}

export function saveAssistantSettings(db: Db, value: AssistantSettings): void {
  const updatedAt = Date.now();
  db.insert(settings)
    .values({ key: ASSISTANT_SETTINGS_KEY, value, updatedAt })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt } })
    .run();
}

/** Works out this server's own address for a request. */
export type OriginFor = (req: FastifyRequest) => string;
