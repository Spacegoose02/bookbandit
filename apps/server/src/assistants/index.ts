/** AI assistants (Claude and others) connected over MCP, read-only. See README.md. */
import type { FastifyInstance } from "fastify";
import { AssistantStore } from "./store.js";
import { assistantAccountRoutes, assistantPublicRoutes, type AssistantRouteOptions } from "./routes.js";

export interface AssistantsOptions extends Omit<AssistantRouteOptions, "store"> {
  now?: () => number;
}

export async function assistantsPlugin(app: FastifyInstance, { now, ...opts }: AssistantsOptions) {
  const shared = { ...opts, store: new AssistantStore(opts.db, now) };
  await app.register(assistantPublicRoutes, shared);
  await app.register(assistantAccountRoutes, shared);
}
