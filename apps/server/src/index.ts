import { loadConfig } from "./config.js";
import { dbPath, openDb } from "./db/client.js";
import { buildApp } from "./app.js";

const config = loadConfig();
const { db, close } = openDb(dbPath(config.CONFIG_DIR));
const app = await buildApp(config, db);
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
