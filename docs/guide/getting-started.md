# Getting started

## 1. Start the server

Run the container with your books mounted at `/books` and a folder for the database at `/config`
(full options in [docker/README.md](../../docker/README.md)):

```sh
docker run -d --name bookbandit -p 8080:8080 \
  -v /path/to/appdata:/config -v /path/to/books:/books \
  ghcr.io/spacegoose02/bookbandit:latest
```

Your books stay as plain files. Bookbandit reads them, and the database can always be rebuilt by
scanning the folder again.

## 2. Create the admin

On an empty server the web app says **Welcome to BookBandit** and the first person creates the admin
account with a username and password.

<img src="../screenshots/2026-11-14-web-signin-first-run.png" alt="First-run setup" width="640">

The library scan starts by itself. New books land in the **inbox** and stay hidden until the admin
approves them and they have an age group (see [Running the library](admin.md)).

## 3. Add your family

Under **Admin → People & devices**, add grown-ups and kids. A kid needs a birth year, which decides
which books they can see, and is linked to their parents. Parents can then manage their own kids
from **Family**. One server can hold more than one family, each run by its own parents.

<img src="../screenshots/2026-11-15-families-admin-people.png" alt="People page" width="800">

## 4. Ways to sign in

| Who | How |
| --- | --- |
| Grown-ups | Username and password, or **Sign in with Tinyauth** (single sign-on, set up under Admin → Connections; steps in [docker/README.md](../../docker/README.md#single-sign-on-with-tinyauth)). |
| Kids | On a paired family device, tap their name under **Who's reading?** and enter a PIN or pick their pictures. |
| E-readers | Their own sign-in from **Settings → E-readers** (see [Devices](devices.md#e-readers)). |

<p>
<img src="../screenshots/2026-11-28-auth-picker-grown-up-both-desktop.png" alt="Sign-in choices" width="400">
<img src="../screenshots/2026-11-14-web-kid-pictures.png" alt="Kid picture sign-in" width="400">
</p>

## 5. Pair a family tablet

Family devices are paired once, then show **Who's reading?** so everyone picks themselves. On
**People & devices**, press **Pair a device**, then scan the QR code with the tablet app or type the
code into the tablet's browser.

<p>
<img src="../screenshots/2026-11-14-admin-devices-pairing.png" alt="Pairing a device" width="480">
<img src="../screenshots/2026-11-14-web-signin-pair-tablet.png" alt="Tablet pairing screen" width="320">
</p>

A grown-up's own phone or tablet doesn't need pairing: just sign in. For phones, open the server's
address and add it to the home screen ([Reading → Phones and offline](reading.md#phones-and-offline)).

## Next

- Set up the kids' side: [Kids and safety](kids-and-safety.md)
- Optional extras, all switched on by an admin: Barnaby AI ([ai.md](../ai.md)), better read-aloud
  voices ([Running the library](admin.md#read-aloud-voices)), Audiobookshelf and Send to Kindle
  (**Admin → Connections**).
