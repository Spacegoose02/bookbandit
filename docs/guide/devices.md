# Devices

Every device signs in as a person, and the server only gives it the books that person may see.

## Android and Fire tablets

Install the APK from the [latest release](https://github.com/spacegoose02/bookbandit/releases)
(works on Fire OS 7 and later, and Android 7+). On first start, scan the pairing QR code from
**People & devices** (or type the code), or sign in with a grown-up's username and password.

- **Save for offline** on a book's page, or save a reader's shelves from tablet settings.
- **Parent PIN** protects tablet settings, unpinning and unpairing.
- **Screen pinning** keeps a kid inside the app, always or only while a kid profile is reading.

<p>
<img src="../screenshots/2026-11-30-android-signin-choose.png" alt="Android first screen" width="400">
<img src="../screenshots/2026-11-14-android-settings.png" alt="Tablet settings" width="400">
</p>

Building it yourself: [apps/android/README.md](../../apps/android/README.md).

## Windows

The Windows installer is attached to each release. It asks for the server address (and a pairing
code for a family PC), then shows Bookbandit in its own window. **Offline → Save this book for
offline** (Ctrl+S) keeps a book on the PC, and the offline library opens when the server can't be
reached. More in [apps/desktop/README.md](../../apps/desktop/README.md).

<p>
<img src="../screenshots/2026-11-14-desktop-setup-pairing.png" alt="Windows setup" width="400">
<img src="../screenshots/2026-11-14-desktop-offline-reader.png" alt="Reading offline on Windows" width="400">
</p>

## E-readers

Kobo, KOReader (on a Kindle or Kobo) and OPDS reading apps each get their own sign-in under
**Settings → E-readers**. Grown-ups make them for themselves, parents for their kids. The page shows
the address and password to type into the device. Reading positions sync back to Bookbandit.

<img src="../screenshots/2026-12-10-tour-ereaders-desktop.png" alt="E-readers page" width="640">

- **OPDS apps**: add `https://<server>/opds` with the username and password.
- **KOReader**: Tools → Progress sync → Custom sync server → `https://<server>/kosync`, then Login.
- **Kobo**: choose "A Kobo with its own store sync". Plug the Kobo into a computer, open
  `.kobo/Kobo/Kobo eReader.conf`, set `api_endpoint=` under `[OneStoreServices]` to the address the
  page shows, then tap Sync.

Your reverse proxy must let `/opds`, `/kosync` and `/kobo` through without Tinyauth. Details:
[apps/server/src/ereader/README.md](../../apps/server/src/ereader/README.md).

## Send to Kindle

With email set up by the admin (**Admin → Connections**), **Send to Kindle** on a book's page emails
it to your Kindle address, which you add the first time.

<img src="../screenshots/2026-11-14-web-send-to-kindle-ask.png" alt="Send to Kindle" width="480">

Kindle purchases can also be imported as metadata-only entries that open the Kindle app; Bookbandit
never removes DRM.

## AI assistants

A grown-up can let an assistant like Claude look things up in Bookbandit: search the library, and see
their own reading progress, finished books, highlights and notes, ratings and shelves. It can't change
anything or open the books themselves, and it only sees what that person can see. Kids can't connect one.

An admin turns it on first under **Admin → Connections → AI assistants** and checks the address. The
Claude apps need to reach that address from the internet over `https://`
([proxy setup](../../docker/README.md#ai-assistants)).

<img src="../screenshots/2026-12-23-assistants-admin-desktop.png" alt="AI assistants under Connections" width="640">

Then, in Claude:

1. Copy the address from Bookbandit's **Settings → AI assistants**.
2. Open **Customize → Connectors → Add custom connector** and paste it. If Claude asks about the OAuth
   client, choose **Register automatically**.
3. Connect, sign in to Bookbandit if asked, and press **Allow**.

In Claude Code: `claude mcp add --transport http bookbandit https://<server>/mcp`, then `/mcp` to sign in.

<img src="../screenshots/2026-12-23-assistants-connect-desktop.png" alt="Allowing Claude to connect" width="640">

**Settings → AI assistants** lists what you connected, with when it was last used. **Disconnect** cuts it off
right away. A connection nobody uses for 90 days ends on its own.
