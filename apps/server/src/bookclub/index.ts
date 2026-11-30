/**
 * Family book club (shared margin notes) and parents reading their kids' highlights.
 * Registered from app.ts; see README.md.
 */
import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import type { Db } from "../db/client.js";
import { bookClubRoutes } from "./routes.js";

export const bookClubPlugin = fp(async (app: FastifyInstance, opts: { db: Db }) => {
  await app.register(bookClubRoutes, { db: opts.db });
});
