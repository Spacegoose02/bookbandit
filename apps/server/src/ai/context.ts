import type { Db } from "../db/client.js";
import type { SecretBox } from "../integrations/secrets.js";
import type { FetchLike } from "./providers/types.js";
import type { RequestDesk } from "../requests/service.js";

/** Everything the AI routes share. `now` is a seam for tests (daily limits, ages). */
export interface AiContext {
  db: Db;
  box: SecretBox;
  fetchImpl: FetchLike;
  booksDir: string;
  now: () => Date;
  /** Book requests from chat; missing when the requests plugin isn't registered. */
  requests?: RequestDesk;
}
