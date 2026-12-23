# Running Bookbandit in Docker

One container serves the API and the web app on port 8080. Calibre's `ebook-convert` and
`kepubify` are built in. Images are published for `linux/amd64` and `linux/arm64`:

| Tag | What it is |
| --- | --- |
| `ghcr.io/spacegoose02/bookbandit:latest` | Latest build of `main` |
| `:main`, `:sha-<commit>` | A specific build of `main` |
| `:1.2.3`, `:1.2`, `:1` | Releases (git tags `v1.2.3`) |

## Volumes

| Path | Contents |
| --- | --- |
| `/config` | SQLite database, covers, caches, Calibre settings, and nightly database backups in `/config/backups`. |
| `/books` | Your library as plain files. The database can be rebuilt by rescanning it. |
| `/audiobooks` | Optional. Audiobook folders, one per book (the Audiobookshelf layout works). Can be mounted read-only unless you reject audiobooks from the inbox. |

## Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `PUID` / `PGID` | `1000` / `1000` | Owner of files the app writes. Unraid: `99` / `100`. |
| `UMASK` | `022` | Use `002` so the group can write too. |
| `TRUSTED_PROXIES` | empty | IPs/CIDRs of your reverse proxy (client addresses, HTTPS detection, and the forward-auth header below). Prefer the proxy's own IP over a whole Docker network. |
| `AUTH_HEADER_EMAIL` | empty (off) | Forward-auth sign-in: the header the proxy (Tinyauth) sets with the signed-in email, usually `remote-email`. Set it **only** when the proxy runs forward auth on every route except `/opds`, `/kosync`, `/kobo` and the [AI assistant paths](#ai-assistants): anyone who reaches the app through the proxy without forward auth can send this header and sign in as any linked email. Single sign-on doesn't need it. |
| `GOOGLE_SIGN_IN_URL` | empty | Your Tinyauth login page. When set, the sign-in screen shows a "Sign in with Google" button. Username/password sign-in works without it. |
| `PUBLIC_URL` | empty | Bookbandit's address as people reach it, e.g. `https://books.example.com`. Used for the single sign-on callback; empty uses the address in the browser. |
| `SSO_ISSUER` | empty | Single sign-on (usually set in Admin → Connections instead): your Tinyauth (or other OpenID Connect) address, e.g. `https://auth.example.com`. See [Single sign-on](#single-sign-on-with-tinyauth). |
| `SSO_CLIENT_ID` / `SSO_CLIENT_SECRET` | empty | The client you add in Tinyauth for Bookbandit. |
| `SSO_LABEL` | `Tinyauth` | Button text: "Sign in with …". |
| `SSO_AUTO_CREATE` | `true` | A new email gets its own grown-up account (the "adult" role). `false` lets in only emails linked under People. |
| `SESSION_SECRET` | generated | Signs password/PIN sessions. Generated once and kept in the database if empty. |
| `TZ` | UTC | Time zone, e.g. `America/Chicago`. Sets when the nightly backup runs. |
| `BACKUP_TIME` | `03:00` | Nightly database backup time (`HH:MM`), or `off`. |
| `BACKUP_KEEP` | `7` | Nightly backups to keep (`0` keeps all). |
| `BACKUP_DIR` | `/config/backups` | Where backups go. Point it at another share to keep them off the cache pool. |
| `COMIC_CACHE_MB` | `2048` | Disk space under `/config/cache/comics` for unpacked CBR/CB7/CBT comics; the least recently read go first. |
| `DEVICE_IDLE_DAYS` | `180` | A paired tablet that hasn't been used this long has to be paired again. `0` never expires. |
| `CONTENT_SECURITY_POLICY` | built in | Replaces the web app's Content-Security-Policy header; `off` sends none. |
| `LOG_LEVEL` | `info` | `fatal` … `trace` |
| `PORT` | `8080` | Port inside the container. |

`/config` is chowned to `PUID:PGID` on start when its owner is wrong. `/books` is never chowned,
so make sure `PUID:PGID` can read it (and write it, if you'll use uploads or downloads).
Starting the container with `--user` skips the switch and runs as that user directly.

## Single sign-on with Tinyauth

This puts a **Sign in with Tinyauth** button on the sign-in page.

1. In Tinyauth, create a client for Bookbandit:

   ```
   docker exec -it tinyauth tinyauth oidc create bookbandit
   ```

   It prints a client ID and secret (save them; Tinyauth can't show the secret again) and the env
   vars to add to Tinyauth. Add one more so Tinyauth accepts Bookbandit's callback:

   ```
   TINYAUTH_OIDC_CLIENTS_BOOKBANDIT_TRUSTEDREDIRECTURIS=https://<your-bookbandit-site>/auth/sso/callback
   ```

   Restart Tinyauth.

2. In Bookbandit, open **Admin → Connections → Single sign-on** and fill in the issuer URL (your
   Tinyauth address), client ID and client secret. The card shows the exact callback URL to copy, and
   **Test** checks that the issuer answers. Save, and the button shows up right away: no restart.

   Prefer env vars? Set `SSO_ISSUER`, `SSO_CLIENT_ID`, `SSO_CLIENT_SECRET` (plus optional
   `PUBLIC_URL`, `SSO_LABEL`, `SSO_AUTO_CREATE`) on the container instead. Anything saved in the
   admin card wins; fields left empty there fall back to the env vars.

Who signs in as whom: the email Tinyauth reports is matched to someone's **sign-in emails** (Admin →
People → Sign-in emails, which the admin can add to any grown-up, their own profile included). An
email nobody uses yet gets a new grown-up account with the "adult" role, so Tinyauth's approved-email
list decides who gets in; untick **Create an account for anyone who signs in** (or set `SSO_AUTO_CREATE=false`) to let in only linked emails. **Show on the sign-in page** hides the button without turning off linking from Settings. If someone who
already had a profile signed in before their email was linked, open the new account's sign-in
emails on People and use **Move to…** to put the email on their real profile. The leftover account
is turned off (delete it from People if it's empty). Only admins can link or move emails for other people.

Anyone grown-up can also link their own account: **Settings → Your account → Link Tinyauth
account** sends them through Tinyauth and adds that email to the profile they're signed in to
(username/password accounts and the admin included). If single sign-on already made a separate
account for that email, it's merged in and the leftover is turned off. **Unlink** removes one again,
as long as another way to sign in is left. Kids can't change their own sign-ins.

Single sign-on talks to Tinyauth directly, so it works without forward auth and `TRUSTED_PROXIES`.
The older forward-auth setup (`TRUSTED_PROXIES` + `AUTH_HEADER_EMAIL`) still works too, and both use
the same sign-in emails. Leave `AUTH_HEADER_EMAIL` empty when you use single sign-on without forward
auth on every page.

## AI assistants

An admin can let grown-ups connect assistants like Claude (**Admin → Connections → AI assistants**,
off by default). The Claude apps call Bookbandit from the internet, so it needs a public `https://`
address. If the proxy asks people to sign in first (Tinyauth forward auth), let these paths through
without it; Bookbandit checks the assistant's own token on `/mcp` and ignores the email header on all of them:

- `/mcp`
- `/oauth/register`, `/oauth/token`, `/oauth/revoke`
- `/.well-known/oauth-protected-resource` (and `/.well-known/oauth-protected-resource/mcp`)
- `/.well-known/oauth-authorization-server`

Keep `/connect` and `/api` behind it: that's where a person signs in and says yes. To let only Claude's
apps reach those paths, allow the address range in
[Claude's docs](https://claude.com/docs/connectors/building/authentication.md#network-reference). Claude Code
connects from your own computer instead.

## Backups

Every night (03:00 in `TZ`) the database is copied to `/config/backups/<date>/`, and the last 7 are
kept. An admin can also press **Back up now** on the Admin page, and download any backup from there.
A backup holds people, reading progress, bookmarks, ratings, series and settings, plus the key that
unlocks saved API keys. Your books are not in it: they stay as plain files in `/books`, and covers
and metadata come back with a rescan.

To get the backups off the server too, copy `/config/backups` with your usual backup tool
(on Unraid, the Appdata Backup plugin or a nightly rsync to the array).

To restore, stop the container and run the image's `restore` command against the same `/config`:

```sh
docker stop bookbandit
docker run --rm -v /mnt/user/appdata/bookbandit:/config ghcr.io/spacegoose02/bookbandit restore latest
docker start bookbandit
```

Use a backup's folder name instead of `latest` for an older one (`list-backups` shows them). The
database that was there is saved as a backup first, so a restore can be undone the same way.

Moving to a new server or a fresh container: copy the `backups` folder into the new `/config`,
run the same `restore latest`, then start the container.

## Docker Compose

See [`docker-compose.example.yml`](../docker-compose.example.yml).

## Unraid

Until the template is in Community Apps, download it into your user templates from the Unraid
terminal (or the web terminal, top right of the web UI):

```sh
wget -O /boot/config/plugins/dockerMan/templates-user/my-bookbandit.xml \
  https://raw.githubusercontent.com/spacegoose02/bookbandit/main/docker/unraid/bookbandit.xml
```

1. Docker tab → **Add Container** → **Template** → pick **bookbandit** under *User templates*.
2. Set **Books** to your library share and **Trusted proxies** to your reverse proxy's IP or
   Docker network (for example `172.18.0.0/16`). Leave PUID/PGID at 99/100.
3. Apply, then open the web UI through your proxy.

To list it in Community Apps, the template goes in a public templates repository and gets
submitted through the CA support thread; the XML here is ready for that.

## Building it yourself

```sh
docker build -t bookbandit .
docker/smoke-test.sh bookbandit   # converts a sample book, starts the server, checks it
```

Build args: `CALIBRE_VERSION` (default `latest`, the newest GitHub release of Calibre; CI passes the current release so a new Calibre
busts the cache) and `KEPUBIFY_VERSION`.

## Publishing (maintainers)

`.github/workflows/docker.yml` builds and smoke-tests every PR and pushes multi-arch images on
`main` and on `v*.*.*` tags. A tag also gets a GitHub Release with generated notes once its
images are pushed, so to release: `git tag v0.1.0 && git push origin v0.1.0`. The first push creates the GHCR package as **private**: open the
package on GitHub → **Package settings** → **Change visibility** → Public, so Unraid can pull
without logging in.
