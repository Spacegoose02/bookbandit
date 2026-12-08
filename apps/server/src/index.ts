import { loadConfig } from "./config.js";
import { dbPath, openDb, optimizeDb } from "./db/client.js";
import { buildApp } from "./app.js";

const config = loadConfig();
const { db, close } = openDb(dbPath(config.CONFIG_DIR));
const app = await buildApp(config, db);
// Keep the query planner's statistics fresh as the library grows (cheap when nothing changed).
setInterval(() => optimizeDb(db), 6 * 60 * 60 * 1000).unref();
if (config.AUTH_HEADER_EMAIL && config.TRUSTED_PROXIES) {
  app.log.warn(
    `Forward-auth sign-in is on: the "${config.AUTH_HEADER_EMAIL}" header is trusted from ${config.TRUSTED_PROXIES}. ` +
      "Make sure the proxy runs forward auth on every route except /opds, /kosync and /kobo, or anyone can send that header.",
  );
}

const shutdown = async () => {
  await app.close();
  close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: config.PORT, host: config.HOST });
