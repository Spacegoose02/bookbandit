/** Connecting an AI assistant in a real browser: sign in on the way, allow it, use it, disconnect it. */
import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { BOOKS } from "../support/library.js";
import { world } from "../support/state.js";

test("a grown-up connects an assistant, which sees only their books, then disconnects it", async ({ page, request }) => {
  const w = world();
  const on = await request.put("/api/admin/assistants", { headers: { authorization: `Bearer ${w.admin.token}` }, data: { enabled: true, publicUrl: w.baseURL } });
  expect(on.ok()).toBe(true);

  const callback = "http://localhost:3118/callback";
  await page.route(`${callback}**`, (r) => r.fulfill({ contentType: "text/html", body: "<h1>Back at the assistant</h1>" }));
  const verifier = randomBytes(32).toString("base64url");
  const server = await (await request.get("/.well-known/oauth-authorization-server")).json();
  const { client_id } = await (await request.post(server.registration_endpoint, { data: { client_name: "Test assistant", redirect_uris: ["http://localhost/callback"] } })).json();
  const ask = new URL(server.authorization_endpoint);
  ask.search = new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: callback,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state: "s1",
  }).toString();

  // Not signed in yet: sign in first, and still end up at the question.
  await page.goto(ask.toString());
  await page.getByLabel("Username").fill(w.dad.username);
  await page.getByLabel("Password").fill(w.dad.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Let Test assistant see your library?" })).toBeVisible();
  await expect(page.getByText("an app on this computer")).toBeVisible();
  await page.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Back at the assistant" })).toBeVisible();
  const back = new URL(page.url());
  expect(back.searchParams.get("state")).toBe("s1");

  const tokens = await (
    await request.post(server.token_endpoint, {
      form: { grant_type: "authorization_code", client_id, code: back.searchParams.get("code")!, redirect_uri: callback, code_verifier: verifier },
    })
  ).json();
  const search = () =>
    request.post("/mcp", {
      headers: { authorization: `Bearer ${tokens.access_token}`, accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_library", arguments: { limit: 50 } } },
    });
  const seen = await (await search()).text();
  expect(seen).toContain(BOOKS.kids.title);
  expect(seen).toContain(BOOKS.adult.title);
  expect(seen).not.toContain(BOOKS.explicit.title);
  expect(seen).not.toContain(BOOKS.inbox.title);

  await page.goto("/settings");
  page.on("dialog", (d) => void d.accept());
  await page.getByRole("list", { name: "Connected assistants" }).getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByText("Test assistant")).toHaveCount(0);
  expect((await search()).status()).toBe(401);
});
