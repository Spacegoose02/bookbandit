# AI assistants (MCP)

Lets a grown-up connect an outside assistant (Claude, Claude Code, any MCP client) to Bookbandit,
read-only. Off until an admin turns it on. Setup for people: [the guide](../../../../docs/guide/devices.md#ai-assistants);
for the proxy: [docker/README.md](../../../../docker/README.md#ai-assistants).

## Rules

- **One connection is one person.** Each token resolves to a `Reader` on every call, so the content lock,
  a changed rating, a disabled profile or a changed role apply at once. Kids can't connect one, and a
  connection stops if its person becomes a kid.
- **Read-only.** Every tool only selects. Anything that writes (requests, shelves) needs its own scope and
  a new yes from the person, not a new tool under `library:read`.
- **The public routes never read `req.reader`.** The proxy lets them through without forward auth, so an
  email header there could come from anyone.

## Files

| File | What |
| --- | --- |
| `tools.ts` | The tools: `search_library`, `get_book`, `get_reading_progress`, `get_highlights`, `list_shelves`, `get_shelf` |
| `routes.ts` | Discovery, `/oauth/*`, `/mcp`, the consent API, own connections, the admin switch |
| `store.ts` | Codes, tokens (stored as hashes) and connections |
| `clients.ts` | Client registration. Nothing is stored: the client id is the registered details, signed |
| `settings.ts` | The switch and the public address |

## Sign-in

OAuth 2.1 code flow with PKCE (S256) and dynamic client registration, as
[Claude's docs](https://claude.com/docs/connectors/building/authentication.md) describe. Access tokens last an hour,
refresh tokens 90 days, and each refresh token works once (with a minute's grace for retries; used later, it
signs the connection out). Redirects may only go to `https://`, or `http://` on the person's own computer.

Client ID Metadata Documents, the newer way for clients to identify themselves, aren't supported: they would
have the server fetch addresses that strangers choose. Claude falls back to registration.

`/mcp` serves both MCP 2026-07-28 and the 2025 versions, statelessly, through `@modelcontextprotocol/server`.
