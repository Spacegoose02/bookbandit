import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { family, type Family } from "./helpers.js";
import { settings, userIdentities, users } from "../src/db/schema.js";

const ISSUER = "https://auth.example.com";
const SITE = "https://books.example.com";
const ENV = {
  PUBLIC_URL: SITE,
  SSO_ISSUER: ISSUER,
  SSO_CLIENT_ID: "bookbandit",
  SSO_CLIENT_SECRET: "s3cret",
  SSO_LABEL: "Tinyauth",
};

/** A tiny OIDC provider: discovery, JWKS, and a token endpoint that signs whatever claims a test sets. */
function provider() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const state = {
    email: "dad@example.com" as string | undefined,
    name: "Dad Again",
    emailVerified: true as boolean | undefined,
    nonce: "",
    aud: "bookbandit",
    signWith: privateKey as KeyObject,
    tokenCalls: [] as { auth?: string; body: URLSearchParams }[],
  };
  const sign = (claims: Record<string, unknown>) => {
    const h = Buffer.from(JSON.stringify({ alg: "RS256", kid: "k1", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const s = createSign("RSA-SHA256").update(`${h}.${p}`).sign(state.signWith).toString("base64url");
    return `${h}.${p}.${s}`;
  };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } });
    if (url === `${ISSUER}/.well-known/openid-configuration`)
      return json({
        issuer: ISSUER,
        authorization_endpoint: `${ISSUER}/authorize`,
        token_endpoint: `${ISSUER}/api/oidc/token`,
        jwks_uri: `${ISSUER}/.well-known/jwks.json`,
      });
    if (url === `${ISSUER}/.well-known/jwks.json`)
      return json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" }] });
    if (url === `${ISSUER}/api/oidc/token`) {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      state.tokenCalls.push({ auth: headers.authorization, body: new URLSearchParams(String(init?.body)) });
      const now = Math.floor(Date.now() / 1000);
      return json({
        access_token: "at",
        id_token: sign({
          iss: ISSUER,
          aud: state.aud,
          sub: "u1",
          exp: now + 300,
          iat: now,
          nonce: state.nonce,
          name: state.name,
          ...(state.email ? { email: state.email } : {}),
          ...(state.emailVerified === undefined ? {} : { email_verified: state.emailVerified }),
        }),
      });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { state, fetchImpl };
}

let f: Family;
afterEach(async () => {
  await f?.close();
});

const cookieOf = (setCookie: string | string[] | undefined, name: string) =>
  ([] as string[])
    .concat(setCookie ?? [])
    .map((c) => c.split(";")[0]!)
    .find((c) => c.startsWith(`${name}=`));

/** Runs the whole round trip and returns the callback response. `link` = link to this signed-in session instead. */
async function signIn(p: ReturnType<typeof provider>, tamper: { state?: string } = {}, link?: { cookie: string }) {
  const start = await f.app.inject({
    method: "GET",
    url: link ? "/api/auth/sso/start?link=1" : "/api/auth/sso/start",
    headers: link ? { cookie: link.cookie } : {},
  });
  expect(start.statusCode).toBe(302);
  const to = new URL(start.headers.location as string);
  expect(to.origin + to.pathname).toBe(`${ISSUER}/authorize`);
  expect(to.searchParams.get("redirect_uri")).toBe(`${SITE}/auth/sso/callback`);
  expect(to.searchParams.get("code_challenge_method")).toBe("S256");
  p.state.nonce = to.searchParams.get("nonce")!;
  const flow = cookieOf(start.headers["set-cookie"], "bb_sso")!;
  const state = tamper.state ?? to.searchParams.get("state")!;
  const cookie = link ? `${flow}; ${link.cookie}` : flow;
  return f.app.inject({ method: "GET", url: `/auth/sso/callback?code=abc&state=${state}`, headers: { cookie } });
}

async function whoAmI(res: { headers: Record<string, unknown> }) {
  const session = cookieOf(res.headers["set-cookie"] as string[], "bb_session");
  expect(session).toBeTruthy();
  const status = await f.app.inject({ method: "GET", url: "/api/auth/status", headers: { cookie: session! } });
  return status.json().user as { id: string; displayName: string; role: string } | null;
}

describe("single sign-on (OIDC)", () => {
  it("is off without the env vars, and the status says so", async () => {
    f = await family();
    expect((await f.app.inject({ method: "GET", url: "/api/auth/status" })).json().sso).toBeNull();
    expect((await f.app.inject({ method: "GET", url: "/api/auth/sso/start" })).statusCode).not.toBe(302);
  });

  it("signs an existing person in when the email matches, admin included", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    expect((await f.app.inject({ method: "GET", url: "/api/auth/status" })).json().sso).toEqual({
      label: "Tinyauth",
      url: "/api/auth/sso/start",
      linkUrl: "/api/auth/sso/start?link=1",
      showOnSignIn: true,
    });

    const res = await signIn(p);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/");
    expect((await whoAmI(res))?.id).toBe(f.ids.parent);
    expect(p.state.tokenCalls[0]!.auth).toMatch(/^Basic /);
    expect(p.state.tokenCalls[0]!.body.get("code_verifier")).toBeTruthy();

    p.state.email = "ADMIN@example.com";
    const admin = await signIn(p);
    expect((await whoAmI(admin))?.id).toBe(f.ids.admin);
  });

  it("creates an adult account (never admin, in no family yet) for a new email, once", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    p.state.email = "grandma@example.com";
    p.state.name = "Grandma";
    const first = await whoAmI(await signIn(p));
    expect(first).toMatchObject({ displayName: "Grandma", role: "adult", familyId: null });
    // The admin sees them waiting for a family.
    const fams = await f.app.inject({ method: "GET", url: "/api/families", headers: f.as("admin") });
    expect(fams.json().unassigned.map((u: { id: string }) => u.id)).toEqual([first!.id]);
    const again = await whoAmI(await signIn(p));
    expect(again?.id).toBe(first!.id);
    const links = f.db.select().from(userIdentities).where(eq(userIdentities.subject, "grandma@example.com")).all();
    expect(links).toHaveLength(1);
  });

  it("refuses new emails when SSO_AUTO_CREATE=false", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, { ...ENV, SSO_AUTO_CREATE: "false" });
    p.state.email = "stranger@example.com";
    const res = await signIn(p);
    expect(res.headers.location).toBe("/?sso_error=unlinked");
    expect(cookieOf(res.headers["set-cookie"], "bb_session")).toBeUndefined();
  });

  it("refuses a wrong state, a token for another client and a forged signature", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);

    expect((await signIn(p, { state: "nope" })).headers.location).toBe("/?sso_error=expired");

    p.state.aud = "someone-else";
    expect((await signIn(p)).headers.location).toBe("/?sso_error=token");
    p.state.aud = "bookbandit";

    p.state.signWith = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    expect((await signIn(p)).headers.location).toBe("/?sso_error=token");
  });

  it("refuses a disabled person and an unverified email", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    p.state.emailVerified = false;
    expect((await signIn(p)).headers.location).toBe("/?sso_error=no_email");
    p.state.emailVerified = true;
    f.db.update(users).set({ disabled: true }).where(eq(users.id, f.ids.parent)).run();
    expect((await signIn(p)).headers.location).toBe("/?sso_error=disabled");
  });

  it("needs the start cookie (no callback without a started sign-in)", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const res = await f.app.inject({ method: "GET", url: "/auth/sso/callback?code=abc&state=x" });
    expect(res.headers.location).toBe("/?sso_error=expired");
  });
});

describe("linking sign-in emails on People", () => {
  it("lets an admin link an email to an existing grown-up and move one from an SSO-made account", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const linked = await f.app.inject({
      method: "POST",
      url: `/api/users/${f.ids.adult}/identities`,
      headers: f.as("admin"),
      payload: { provider: "tinyauth", subject: "aunt@gmail.com" },
    });
    expect(linked.statusCode).toBe(201);

    // Uncle signs in with SSO before anyone set him up: a separate account appears.
    p.state.email = "uncle@gmail.com";
    p.state.name = "Uncle Bob";
    const made = (await whoAmI(await signIn(p)))!;
    const identity = f.db.select().from(userIdentities).where(eq(userIdentities.subject, "uncle@gmail.com")).get()!;

    // Not for non-admins.
    const denied = await f.app.inject({
      method: "POST",
      url: `/api/users/${made.id}/identities/${identity.id}/move`,
      headers: f.as("parent"),
      payload: { toUserId: f.ids.parent },
    });
    expect(denied.statusCode).toBe(403);

    // The admin merges that email into Dad's profile.
    const moved = await f.app.inject({
      method: "POST",
      url: `/api/users/${made.id}/identities/${identity.id}/move`,
      headers: f.as("admin"),
      payload: { toUserId: f.ids.parent },
    });
    expect(moved.statusCode).toBe(200);
    expect(moved.json().from.disabled).toBe(true);
    expect(moved.json().to.identities.map((i: { subject: string }) => i.subject)).toContain("uncle@gmail.com");

    expect((await whoAmI(await signIn(p)))?.id).toBe(f.ids.parent);
  });

  it("doesn't let a non-admin link an email to someone else", async () => {
    f = await family();
    const res = await f.app.inject({
      method: "POST",
      url: `/api/users/${f.ids.adult}/identities`,
      headers: f.as("parent"),
      payload: { provider: "tinyauth", subject: "x@example.com" },
    });
    expect([403, 404]).toContain(res.statusCode);
  });
});

describe("linking your own account to Tinyauth", () => {
  /** A password session for a fresh grown-up with a username. */
  async function passwordSession(role: "adult" | "admin", username: string) {
    const made = await f.app.inject({
      method: "POST",
      url: "/api/users",
      headers: f.as("admin"),
      payload: { displayName: username, role, username, password: "password123" },
    });
    expect(made.statusCode).toBe(201);
    const login = await f.app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: "password123" } });
    return { id: made.json().id as string, cookie: cookieOf(login.headers["set-cookie"], "bb_session")! };
  }

  it("adds the Tinyauth email to the signed-in person, who can then sign in with it", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const me = await passwordSession("adult", "cousin");
    p.state.email = "cousin@gmail.com";
    const res = await signIn(p, {}, me);
    expect(res.headers.location).toBe("/settings?sso_linked=1");
    expect(cookieOf(res.headers["set-cookie"], "bb_session")).toBeUndefined(); // still the same session

    const again = await signIn(p);
    expect((await whoAmI(again))?.id).toBe(me.id);
    // No extra account was made.
    expect(f.db.select().from(users).where(eq(users.displayName, "cousin@gmail.com")).all()).toHaveLength(0);
  });

  it("works for an admin too", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const me = await passwordSession("admin", "boss");
    p.state.email = "boss@gmail.com";
    expect((await signIn(p, {}, me)).headers.location).toBe("/settings?sso_linked=1");
    expect((await whoAmI(await signIn(p)))?.id).toBe(me.id);
  });

  it("merges an account single sign-on made on its own, and refuses a real person's email", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    p.state.email = "cousin@gmail.com";
    const stray = (await whoAmI(await signIn(p)))!; // SSO made a separate account first
    const me = await passwordSession("adult", "cousin");
    expect((await signIn(p, {}, me)).headers.location).toBe("/settings?sso_linked=1");
    expect(f.db.select().from(users).where(eq(users.id, stray.id)).get()!.disabled).toBe(true);
    expect((await whoAmI(await signIn(p)))?.id).toBe(me.id);

    p.state.email = "dad@example.com"; // Dad's profile, not a throwaway
    expect((await signIn(p, {}, me)).headers.location).toBe("/settings?sso_error=taken");
    expect(f.db.select().from(userIdentities).where(eq(userIdentities.subject, "dad@example.com")).get()!.userId).toBe(f.ids.parent);
  });

  it("needs a signed-in grown-up: not anonymous, not a kid", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const anon = await f.app.inject({ method: "GET", url: "/api/auth/sso/start?link=1" });
    expect(anon.headers.location).toBe("/settings?sso_error=link_signin");
    const kid = await f.app.inject({ method: "GET", url: "/api/auth/sso/start?link=1", headers: f.as("kid") });
    expect(kid.headers.location).toBe("/settings?sso_error=link_signin");
  });

  it("refuses a link finished by someone else's browser session", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const me = await passwordSession("adult", "cousin");
    const other = await passwordSession("adult", "neighbor");
    const start = await f.app.inject({ method: "GET", url: "/api/auth/sso/start?link=1", headers: { cookie: me.cookie } });
    const to = new URL(start.headers.location as string);
    p.state.nonce = to.searchParams.get("nonce")!;
    p.state.email = "cousin@gmail.com";
    const flow = cookieOf(start.headers["set-cookie"], "bb_sso")!;
    const res = await f.app.inject({
      method: "GET",
      url: `/auth/sso/callback?code=abc&state=${to.searchParams.get("state")}`,
      headers: { cookie: `${flow}; ${other.cookie}` },
    });
    expect(res.headers.location).toBe("/settings?sso_error=link_signin");
  });

  it("unlinks your own email but never your last way to sign in", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const me = await passwordSession("adult", "cousin");
    p.state.email = "cousin@gmail.com";
    await signIn(p, {}, me);
    const id = f.db.select().from(userIdentities).where(eq(userIdentities.subject, "cousin@gmail.com")).get()!.id;
    const ok = await f.app.inject({ method: "DELETE", url: `/api/auth/sso/identities/${id}`, headers: { cookie: me.cookie } });
    expect(ok.statusCode).toBe(200);

    // Aunt signs in only with her email: removing it would lock her out.
    const auntId = f.db.select().from(userIdentities).where(eq(userIdentities.subject, "aunt@example.com")).get()!.id;
    const last = await f.app.inject({ method: "DELETE", url: `/api/auth/sso/identities/${auntId}`, headers: f.as("adult") });
    expect(last.statusCode).toBe(400);
    // And nobody can unlink someone else's.
    const theirs = await f.app.inject({ method: "DELETE", url: `/api/auth/sso/identities/${auntId}`, headers: { cookie: me.cookie } });
    expect(theirs.statusCode).toBe(404);
    // Kids can't.
    const kidId = f.db.select().from(userIdentities).where(eq(userIdentities.subject, "emma@example.com")).get()!.id;
    const kid = await f.app.inject({ method: "DELETE", url: `/api/auth/sso/identities/${kidId}`, headers: f.as("kid") });
    expect(kid.statusCode).toBe(403);
  });
});

describe("single sign-on set up in Admin → Connections", () => {
  const SAVE = {
    label: "Family login",
    issuer: `${ISSUER}/`,
    clientId: "bookbandit",
    clientSecret: "s3cret",
    publicUrl: "",
    scopes: "groups, openid",
    autoCreate: false,
    showOnSignIn: false,
  };

  it("turns on from the browser without a restart, never shows the secret, and is admin-only", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } });
    expect((await f.app.inject({ method: "GET", url: "/api/auth/status" })).json().sso).toBeNull();

    const denied = await f.app.inject({ method: "PUT", url: "/api/admin/settings/sso", headers: f.as("parent"), payload: SAVE });
    expect(denied.statusCode).toBe(403);
    expect((await f.app.inject({ method: "GET", url: "/api/admin/settings/sso", headers: f.as("adult") })).statusCode).toBe(403);

    const saved = await f.app.inject({
      method: "PUT",
      url: "/api/admin/settings/sso",
      headers: { ...f.as("admin"), host: "books.lan:8080" },
      payload: SAVE,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain("s3cret");
    expect(saved.json()).toMatchObject({
      active: true,
      label: "Family login",
      issuer: ISSUER,
      hasClientSecret: true,
      scopes: "groups",
      autoCreate: false,
      showOnSignIn: false,
      callbackUrl: "http://books.lan:8080/auth/sso/callback",
    });
    const raw = JSON.stringify(f.db.select().from(settings).where(eq(settings.key, "auth.sso")).get());
    expect(raw).not.toContain("s3cret"); // sealed at rest

    expect((await f.app.inject({ method: "GET", url: "/api/auth/status" })).json().sso).toMatchObject({
      label: "Family login",
      showOnSignIn: false,
    });

    // Works straight away, asks for the extra scope, and respects "don't create accounts".
    const start = await f.app.inject({ method: "GET", url: "/api/auth/sso/start", headers: { host: "books.lan:8080" } });
    const to = new URL(start.headers.location as string);
    expect(to.searchParams.get("scope")).toBe("openid email profile groups");
    expect(to.searchParams.get("redirect_uri")).toBe("http://books.lan:8080/auth/sso/callback");
    p.state.nonce = to.searchParams.get("nonce")!;
    p.state.email = "stranger@example.com";
    const flow = cookieOf(start.headers["set-cookie"], "bb_sso")!;
    const cb = await f.app.inject({
      method: "GET",
      url: `/auth/sso/callback?code=abc&state=${to.searchParams.get("state")}`,
      headers: { cookie: flow, host: "books.lan:8080" },
    });
    expect(cb.headers.location).toBe("/?sso_error=unlinked");
    expect(p.state.tokenCalls.at(-1)!.body.get("redirect_uri")).toBe("http://books.lan:8080/auth/sso/callback");

    // Saving again without a secret keeps the saved one.
    const again = await f.app.inject({ method: "PUT", url: "/api/admin/settings/sso", headers: f.as("admin"), payload: { ...SAVE, clientSecret: undefined } });
    expect(again.json().active).toBe(true);

    // Forgetting turns it off again (no env vars here).
    const gone = await f.app.inject({ method: "DELETE", url: "/api/admin/settings/sso", headers: f.as("admin") });
    expect(gone.json().active).toBe(false);
    expect((await f.app.inject({ method: "GET", url: "/api/auth/status" })).json().sso).toBeNull();
  });

  it("uses env vars for anything left empty, and saved values over them", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const s = await f.app.inject({
      method: "PUT",
      url: "/api/admin/settings/sso",
      headers: f.as("admin"),
      payload: { label: "Tinyauth SSO", issuer: "", clientId: "", publicUrl: "", scopes: "", autoCreate: true, showOnSignIn: true },
    });
    expect(s.json()).toMatchObject({
      active: true,
      label: "Tinyauth SSO",
      issuer: ISSUER,
      hasClientSecret: true,
      callbackUrl: `${SITE}/auth/sso/callback`,
      fromEnv: { issuer: true, clientId: true, clientSecret: true, publicUrl: true },
    });
    expect((await whoAmI(await signIn(p)))?.id).toBe(f.ids.parent);
  });

  it("checks an issuer before saving", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } });
    const ok = await f.app.inject({ method: "POST", url: "/api/admin/settings/sso/test", headers: f.as("admin"), payload: { issuer: ISSUER } });
    expect(ok.json()).toEqual({ ok: true, issuer: ISSUER });
    const bad = await f.app.inject({ method: "POST", url: "/api/admin/settings/sso/test", headers: f.as("admin"), payload: { issuer: "https://nope.example.com" } });
    expect(bad.json().ok).toBe(false);
  });
});

describe("grown-ups signing in from Who's reading?", () => {
  /** A round trip started from a grown-up's tile (`for=`), with `email` as whoever the provider says came back. */
  async function signInFor(p: ReturnType<typeof provider>, forId: string, email: string) {
    const start = await f.app.inject({ method: "GET", url: `/api/auth/sso/start?for=${forId}` });
    expect(start.statusCode).toBe(302);
    const to = new URL(start.headers.location as string);
    expect(to.searchParams.get("prompt")).toBe("login");
    p.state.nonce = to.searchParams.get("nonce")!;
    p.state.email = email;
    const flow = cookieOf(start.headers["set-cookie"], "bb_sso")!;
    return f.app.inject({ method: "GET", url: `/auth/sso/callback?code=abc&state=${to.searchParams.get("state")}`, headers: { cookie: flow } });
  }

  it("asks the provider to log in again and signs the picked grown-up in", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const res = await signInFor(p, f.ids.adult, "aunt@example.com");
    expect(res.headers.location).toBe("/");
    expect((await whoAmI(res))?.id).toBe(f.ids.adult);
  });

  it("signs nobody in when the provider answers for someone else, like a kid still signed in", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const res = await signInFor(p, f.ids.parent, "emma@example.com");
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe("/?sso_error=someone_else");
    expect(cookieOf(res.headers["set-cookie"], "bb_session")).toBeUndefined();
  });

  it("doesn't ask again on the plain sign-in button", async () => {
    const p = provider();
    f = await family({ sso: { fetchImpl: p.fetchImpl } }, ENV);
    const start = await f.app.inject({ method: "GET", url: "/api/auth/sso/start?for=not-a-uuid" });
    expect(new URL(start.headers.location as string).searchParams.get("prompt")).toBeNull();
  });

  it("lists both ways a grown-up can sign in on the picker", async () => {
    f = await family({}, ENV);
    const h = f.as("admin");
    const set = await f.app.inject({ method: "PUT", url: `/api/users/${f.ids.adult}/secret`, headers: h, payload: { password: "aunt-password", username: "aunt" } });
    expect(set.statusCode).toBe(200);
    const { profiles } = (await f.app.inject({ method: "GET", url: "/api/auth/profiles", headers: h })).json() as {
      profiles: { id: string; signIn: string; password: boolean; sso: boolean }[];
    };
    const aunt = profiles.find((x) => x.id === f.ids.adult)!;
    expect(aunt).toMatchObject({ signIn: "password", password: true, sso: true });
    expect(profiles.find((x) => x.id === f.ids.parent)).toMatchObject({ signIn: "google", password: false, sso: true });
    expect(profiles.find((x) => x.id === f.ids.kid)).toMatchObject({ password: false });
  });
});

describe("a password for a grown-up who only had a sign-in email", () => {
  it("needs a username, then signs in with it", async () => {
    f = await family({}, ENV);
    const h = f.as("admin");
    const put = (payload: unknown) => f.app.inject({ method: "PUT", url: `/api/users/${f.ids.adult}/secret`, headers: h, payload });
    expect((await put({ password: "aunt-password" })).statusCode).toBe(400);
    const ok = await put({ password: "aunt-password", username: "Aunt.May" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().signIn).toBe("password");
    expect(ok.json().identities).toEqual(expect.arrayContaining([expect.objectContaining({ provider: "local", subject: "aunt.may" })]));

    const login = await f.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "aunt.may", password: "aunt-password" } });
    expect(login.statusCode).toBe(200);
    expect(login.json().user.id).toBe(f.ids.adult);

    // A reset afterwards needs no username.
    expect((await put({ password: "another-password" })).statusCode).toBe(200);
  });

  it("refuses a username someone else has, and a kid can't do it", async () => {
    f = await family({}, ENV);
    const admin = f.as("admin");
    await f.app.inject({ method: "PUT", url: `/api/users/${f.ids.parent}/secret`, headers: admin, payload: { password: "dad-password", username: "dad" } });
    const taken = await f.app.inject({ method: "PUT", url: `/api/users/${f.ids.adult}/secret`, headers: admin, payload: { password: "aunt-password", username: "dad" } });
    expect(taken.statusCode).toBe(409);
    const byKid = await f.app.inject({ method: "PUT", url: `/api/users/${f.ids.adult}/secret`, headers: f.as("kid"), payload: { password: "aunt-password", username: "aunt" } });
    expect([403, 404]).toContain(byKid.statusCode);
  });
});
