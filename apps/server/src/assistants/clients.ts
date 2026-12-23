/**
 * OAuth clients (the assistants themselves). Registration is open, as MCP clients expect (RFC 7591),
 * so nothing is stored for it: the client id is the registered name and redirect addresses, signed
 * by this server. Strangers can't fill the database, and nobody can alter what they registered.
 */
import { z } from "zod";
import type { SessionSigner } from "../auth/sessions.js";

const MARK = "assistant-client";

export interface AssistantClient {
  name: string;
  redirectUris: string[];
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopback(uri: string): boolean {
  const u = new URL(uri);
  return u.protocol === "http:" && LOOPBACK.has(u.hostname);
}

/**
 * Only https addresses, or http on the person's own computer (Claude Code and other desktop apps).
 * This also keeps out `javascript:` and `data:`, which the consent page would otherwise open.
 */
export function isAllowedRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    if (u.username || u.password || uri.includes("#")) return false;
    return u.protocol === "https:" || isLoopback(uri);
  } catch {
    return false;
  }
}

export const RegisterBody = z.object({
  redirect_uris: z.array(z.string().max(500).refine(isAllowedRedirect, "must be https, or http on localhost")).min(1).max(5),
  client_name: z.string().max(200).optional(),
});

/** Control and direction-changing characters could make the consent page read differently. */
function cleanName(raw: string | undefined): string {
  return (raw ?? "").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim().slice(0, 60) || "An AI assistant";
}

export function registerClient(signer: SessionSigner, body: z.infer<typeof RegisterBody>): { clientId: string; client: AssistantClient } {
  const client = { name: cleanName(body.client_name), redirectUris: body.redirect_uris };
  return { clientId: signer.seal({ k: MARK, n: client.name, r: client.redirectUris }), client };
}

export function readClient(signer: SessionSigner, clientId: string): AssistantClient | null {
  const v = signer.unseal<{ k?: unknown; n?: unknown; r?: unknown }>(clientId);
  if (!v || v.k !== MARK || typeof v.n !== "string" || !Array.isArray(v.r)) return null;
  return { name: v.n, redirectUris: v.r as string[] };
}

/** Exact match, except that a loopback address may use any port (RFC 8252 section 7.3). */
export function redirectMatches(client: AssistantClient, uri: string): boolean {
  if (!isAllowedRedirect(uri)) return false;
  if (client.redirectUris.includes(uri)) return true;
  if (!isLoopback(uri)) return false;
  const portless = (s: string) => {
    const u = new URL(s);
    u.port = "";
    return u.href;
  };
  return client.redirectUris.some((r) => isLoopback(r) && portless(r) === portless(uri));
}
