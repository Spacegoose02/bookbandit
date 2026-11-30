/**
 * Personal library (ws/personal): own shelves, star ratings and reviews, followed authors,
 * grown-up reading stats with a yearly challenge, and notifications. See README.md.
 */
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client.js";
import { notificationRoutes } from "./notifications.js";
import { reviewRoutes } from "./reviews.js";
import { personalShelfRoutes } from "./shelves.js";
import { personalStatsRoutes } from "./stats.js";

export interface PersonalOptions {
  db: Db;
  now?: () => number;
}

export async function personalPlugin(app: FastifyInstance, opts: PersonalOptions) {
  await app.register(personalShelfRoutes, { db: opts.db });
  await app.register(reviewRoutes, opts);
  await app.register(personalStatsRoutes, opts);
  await app.register(notificationRoutes, opts);
}
