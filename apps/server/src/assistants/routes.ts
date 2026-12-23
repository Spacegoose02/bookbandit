/**
 * The web side of assistant connections. Three groups, with different callers:
 *
 * - The assistant, with no BookBandit sign-in: discovery (/.well-known/oauth-*), /oauth/register,
 *   /oauth/token, /oauth/revoke, and /mcp with its access token. A reverse proxy has to let these
 *   through without its own sign-in, so they must never look at `req.reader`: with forward auth
 *   skipped, that could come from a header anyone can send.
 * - A signed-in grown-up: the consent page's API and their list of connections (/api/assistants/*).
 * - The admin: the on/off switch (/api/admin/assistants).
 *
 * While it's off, the first group answers 404 as if it weren't there.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { z, ZodError } from "zod";
import type { Db } from "../db/client.js";
import { useAuthErrors } from "../auth/errors.js";
import { httpError, requireAdmin, requireReader } from "../auth/plugin.js";
import type { Reader } from "../auth/reader.js";
import type { SessionSigner } from "../auth/sessions.js";
import { isLoopback, readClient, redirectMatches, RegisterBody, registerClient, type AssistantClient } from "./clients.js";
import { AssistantSettingsInput, readAssistantSettings, saveAssistantSettings, type OriginFor } from "./settings.js";
import { AssistantStore, InvalidGrantError, type ConnectionRow, type TokenPair } from "./store.js";
import { buildAssistantServer } from "./tools.js";

export const MCP_PATH = "/mcp";
export const CONNECT_PATH = "/connect";
export const SCOPE = "library:read";
const RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
const SMALL_BODY = 16 * 1024;

export interface AssistantRouteOptions {
  db: Db;
  sessions: SessionSigner;
  store: AssistantStore;
  originFor: OriginFor;
  version: string;
}

/** The request a client sends people to /connect with. `state` is only handed back. */
const AuthorizeParams = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(8000),
  redirect_uri: z.string().min(1).max(500),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  resource: z.string().max(500).optional(),
});

const TokenBody = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: z.string().min(1).max(200),
    client_id: z.string().min(1).max(8000),
    redirect_uri: z.string().min(1).max(500),
    code_verifier: z.string().min(43).max(128),
    resource: z.string().max(500).optional(),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: z.string().min(1).max(200),
    client_id: z.string().min(1).max(8000),
    resource: z.string().max(500).optional(),
  }),
]);

/** Tokens only work here, so a request naming any other server is a mix-up (RFC 8707). */
function resourceOk(resource: string | undefined, origin: string): boolean {
  if (!resource) return true;
  const r = resource.replace(/\/+$/, "").toLowerCase();
  return r === origin.toLowerCase() || r === `${origin}${MCP_PATH}`.toLowerCase();
}

const oauthError = (reply: FastifyReply, status: number, error: string, description: string) =>
  reply.code(status).header("cache-control", "no-store").send({ error, error_description: description });

/** What the assistant calls. Registered in its own scope: it parses form bodies and answers in OAuth's error shape. */
export async function assistantPublicRoutes(app: FastifyInstance, opts: AssistantRouteOptions) {
  const { db, sessions, store, originFor } = opts;

  app.addHook("onRequest", async () => {
    if (!readAssistantSettings(db).enabled) throw httpError(404, "Not Found");
  });

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string", bodyLimit: SMALL_BODY }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  // --- discovery ---

  const resourceMetadata = async (req: FastifyRequest) => {
    const origin = originFor(req);
    return {
      resource: `${origin}${MCP_PATH}`,
      authorization_servers: [origin],
      scopes_supported: [SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "BookBandit",
    };
  };
  app.get(RESOURCE_METADATA_PATH, resourceMetadata);
  app.get(`${RESOURCE_METADATA_PATH}${MCP_PATH}`, resourceMetadata);

  app.get("/.well-known/oauth-authorization-server", async (req) => {
    const origin = originFor(req);
    return {
      issuer: origin,
      authorization_endpoint: `${origin}${CONNECT_PATH}`,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      revocation_endpoint: `${origin}/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: [SCOPE, "offline_access"],
      authorization_response_iss_parameter_supported: true,
    };
  });

  // --- sign-in ---

  app.post("/oauth/register", { bodyLimit: SMALL_BODY }, async (req, reply) => {
    const body = RegisterBody.safeParse(req.body);
    if (!body.success) {
      const aboutRedirect = body.error.issues.some((i) => i.path[0] === "redirect_uris");
      return oauthError(reply, 400, aboutRedirect ? "invalid_redirect_uri" : "invalid_client_metadata", body.error.issues[0]!.message);
    }
    const { clientId, client } = registerClient(sessions, body.data);
    return reply.code(201).header("cache-control", "no-store").send({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: client.name,
      redirect_uris: client.redirectUris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: SCOPE,
    });
  });

  app.post("/oauth/token", { bodyLimit: SMALL_BODY }, async (req, reply) => {
    const parsed = TokenBody.safeParse(req.body);
    if (!parsed.success) {
      const grant = (req.body as { grant_type?: unknown } | undefined)?.grant_type;
      const known = grant === "authorization_code" || grant === "refresh_token";
      return oauthError(reply, 400, grant && !known ? "unsupported_grant_type" : "invalid_request", "Something is missing from this request");
    }
    const body = parsed.data;
    if (!resourceOk(body.resource, originFor(req))) return oauthError(reply, 400, "invalid_target", "That isn't this server");
    let pair: TokenPair;
    try {
      pair =
        body.grant_type === "authorization_code"
          ? store.redeemCode({ code: body.code, clientId: body.client_id, redirectUri: body.redirect_uri, verifier: body.code_verifier })
          : store.refresh(body.refresh_token, body.client_id);
    } catch (e) {
      if (e instanceof InvalidGrantError) return oauthError(reply, 400, "invalid_grant", e.message);
      throw e;
    }
    return reply.header("cache-control", "no-store").send({
      access_token: pair.accessToken,
      token_type: "Bearer",
      expires_in: pair.expiresInS,
      refresh_token: pair.refreshToken,
      scope: SCOPE,
    });
  });

  app.post("/oauth/revoke", { bodyLimit: SMALL_BODY }, async (req, reply) => {
    const token = (req.body as { token?: unknown } | undefined)?.token;
    if (typeof token === "string") store.revoke(token);
    return reply.header("cache-control", "no-store").send({});
  });

  // --- the tools ---

  const mcp = createMcpHandler(
    (ctx) => {
      // Set below, from the access token, for every request.
      const who = ctx.authInfo?.extra as { reader: Reader; origin: string } | undefined;
      if (!who) throw new Error("An assistant request arrived without a signed-in person");
      return buildAssistantServer({ db, ...who, version: opts.version });
    },
    // The tools never change while it runs, so there is nothing to subscribe to.
    { maxSubscriptions: 0, onerror: (err) => app.log.warn({ err }, "Assistant request failed") },
  );
  app.addHook("onClose", () => mcp.close());

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: MCP_PATH,
    handler: async (req, reply) => {
      const origin = originFor(req);
      const token = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.authorization ?? "")?.[1];
      const auth = token ? store.authenticate(token) : null;
      if (!auth) {
        return reply
          .code(401)
          .header(
            "www-authenticate",
            `Bearer ${token ? 'error="invalid_token", ' : ""}resource_metadata="${origin}${RESOURCE_METADATA_PATH}${MCP_PATH}", scope="${SCOPE}"`,
          )
          .send({ error: token ? "invalid_token" : "unauthorized", message: "Connect this assistant to BookBandit first" });
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        // The body is sent on already parsed, and the token stays here.
        if (v === undefined || ["authorization", "cookie", "content-length", "transfer-encoding", "connection"].includes(k)) continue;
        headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      const body = req.method === "POST" ? JSON.stringify(req.body ?? null) : undefined;
      const request = new Request(`${origin}${MCP_PATH}`, { method: req.method, headers, body });
      const res = await mcp.fetch(request, {
        parsedBody: req.method === "POST" ? req.body : undefined,
        authInfo: { token: auth.connection.id, clientId: auth.connection.clientHash, scopes: [SCOPE], extra: { reader: auth.reader, origin } },
      });
      reply.code(res.status).header("cache-control", "no-store");
      res.headers.forEach((v, k) => void (k !== "content-length" && reply.header(k, v)));
      return reply.send(Buffer.from(await res.arrayBuffer()));
    },
  });
}

/** What people call: approving an assistant, and seeing and disconnecting their own. */
export async function assistantAccountRoutes(app: FastifyInstance, opts: AssistantRouteOptions) {
  const { db, sessions, store, originFor } = opts;
  useAuthErrors(app);

  /** Kids never let an outside assistant in (CLAUDE.md rule 2 keeps AI settings with grown-ups). */
  function grownUp(req: FastifyRequest): Reader {
    const reader = requireReader(req);
    if (reader.role === "kid") throw httpError(403, "Ask a grown-up to connect an assistant");
    return reader;
  }

  function readRequest(req: FastifyRequest, raw: unknown): { params: z.infer<typeof AuthorizeParams>; client: AssistantClient; origin: string } {
    if (!readAssistantSettings(db).enabled) throw httpError(404, "Connecting assistants is turned off. An admin can turn it on under Admin, Connections.");
    let params: z.infer<typeof AuthorizeParams>;
    try {
      params = AuthorizeParams.parse(raw);
    } catch (e) {
      if (e instanceof ZodError) throw httpError(400, "This link is incomplete. Start again from the assistant.");
      throw e;
    }
    const client = readClient(sessions, params.client_id);
    // Never send anyone to an address that wasn't registered, not even with an error.
    if (!client || !redirectMatches(client, params.redirect_uri)) {
      throw httpError(400, "BookBandit doesn't recognize this assistant. Remove it there, then add it again.");
    }
    const origin = originFor(req);
    if (!resourceOk(params.resource, origin)) throw httpError(400, `The assistant asked for a different address. Add it again using ${origin}${MCP_PATH}`);
    return { params, client, origin };
  }

  app.get("/api/assistants/authorize", async (req) => {
    const reader = grownUp(req);
    const { params, client } = readRequest(req, req.query);
    return {
      client: { name: client.name, host: new URL(params.redirect_uri).hostname, onThisComputer: isLoopback(params.redirect_uri) },
      person: { displayName: reader.displayName },
    };
  });

  app.post("/api/assistants/authorize", async (req) => {
    const reader = grownUp(req);
    const { approve, request } = z.object({ approve: z.boolean(), request: z.unknown() }).parse(req.body);
    const { params, client, origin } = readRequest(req, request);
    const back = new URL(params.redirect_uri);
    if (approve) {
      back.searchParams.set(
        "code",
        store.createCode({
          userId: reader.userId,
          clientId: params.client_id,
          clientName: client.name,
          redirectUri: params.redirect_uri,
          challenge: params.code_challenge,
        }),
      );
    } else {
      back.searchParams.set("error", "access_denied");
    }
    if (params.state !== undefined) back.searchParams.set("state", params.state);
    back.searchParams.set("iss", origin);
    return { redirect: back.toString() };
  });

  const view = (c: ConnectionRow) => ({ id: c.id, name: c.clientName, host: c.clientHost, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt });

  app.get("/api/assistants", async (req) => {
    const reader = grownUp(req);
    return { enabled: readAssistantSettings(db).enabled, url: `${originFor(req)}${MCP_PATH}`, items: store.list(reader.userId).map(view) };
  });

  app.delete<{ Params: { id: string } }>("/api/assistants/:id", async (req, reply) => {
    const reader = grownUp(req);
    if (!store.disconnect(reader.userId, req.params.id)) throw httpError(404, "Not found");
    return reply.code(204).send();
  });

  const settingsView = (req: FastifyRequest) => ({ ...readAssistantSettings(db), url: `${originFor(req)}${MCP_PATH}` });

  app.get("/api/admin/assistants", async (req) => {
    requireAdmin(req);
    return settingsView(req);
  });

  app.put("/api/admin/assistants", async (req) => {
    requireAdmin(req);
    saveAssistantSettings(db, AssistantSettingsInput.parse(req.body));
    return settingsView(req);
  });
}
