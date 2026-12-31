# Sevenbowls

Self-hosted web app for planning family meals: collect dishes with recipes, ingredients and photos,
build weekly plans with suggestions based on season and frequency, find ideas from what's in the
fridge, and shop together with a live, offline-capable list. Multi-tenant for hosting, light enough
for a home lab.

The name: seven bowls for the seven days of a week. Until `0.1.0-slice.2` the project was called
Hestia; those images stay at `ghcr.io/magicoizo/hestia`.

> **Status: early development.** Families sign in, look after their members, collect their dishes,
> plan their weeks, find ideas from what is in the fridge and shop from a list. The roadmap is in
> [Notes/sevenbowls-plan.md](Notes/sevenbowls-plan.md) (in German), what changed in
> [CHANGELOG.md](CHANGELOG.md).

## Features

- Families as separate tenants on one instance, with family admins, members and a child role
- Sign-in without passwords: passkeys or a one-time code by mail
- Sign-in through an OpenID Connect provider, set up centrally or by each family for itself, and if
  a family wants, as its only way in
- Dishes with recipe link, PDF or photo, ingredients, picture, rating, child-friendliness, preferred
  months, weekdays and meals, and frequency
- Weekly plans for the meals each family sets itself, with suggestions from the stored dishes
- Shopping lists from the plan with the amounts added up, grouped by store section, live on every
  device that has them open, and usable in the shop without a signal
- Ideas from the ingredients at hand, with what is missing put on the shopping list
- Recipes taken over from a web page by their link
- An ingredient catalogue per family, ordered by store section
- A trash to bring deleted dishes and ingredients back, emptied by itself after a period of the
  family's choosing
- An export of everything stored about a family, as one ZIP with all pictures and recipe files
- A server-admin area under `/admin/` that can be restricted to one network at the reverse proxy
- German and English user interface

## Running it

Sevenbowls ships as a Docker image (`ghcr.io/magicoizo/sevenbowls`) with a PostgreSQL database next to it.
A host needs only `docker-compose.yml` and a `.env`:

```bash
cp .env.example .env    # then set DB_PASSWORD, CONFIG_ENCRYPTION_KEY and PUBLIC_URL
docker compose up -d
curl http://127.0.0.1:3000/api/v1/version
```

The app is bound to `127.0.0.1` and expects a reverse proxy for TLS: nginx on the same host or
Traefik in a container, both with a checked example below ("Behind a reverse proxy"). It updates its
database schema on start.

**Pin a version.** Set `SEVENBOWLS_VERSION` in `.env` to a release (`SEVENBOWLS_VERSION=0.10.0`)
instead of leaving it on `latest`, so the host updates when you decide and not whenever the image is
pulled. `latest` only ever names a finished release, never a preview. To update: read the version's
section in `CHANGELOG.md` (some ask for a step before the update), take a backup (below), change
`SEVENBOWLS_VERSION`, then `docker compose pull && docker compose up -d`. Going back to an older
version is not supported once the newer one has migrated the database: restore the backup instead.

The database lives in the Docker volume `db_data`, which usually ends up on the system disk. To
keep it on a disk of your choice (an encrypted data volume, a ZFS dataset), set `DB_DATA` in `.env`
to an absolute path before the first start. PostgreSQL runs there as UID 70 (`postgres:18-alpine`),
so the folder must belong to it (`install -d -o 70 -g 70 /srv/data/sevenbowls/db`), or the database
stops at start with `Permission denied`. Whichever it is, the backup below is what you keep, not
a copy of that folder: files copied from a running database are not a consistent snapshot.

Uploaded pictures and recipe files live in a second volume, `files_data`, mounted at `/data/files`
— the only place the otherwise read-only container writes to. `FILES_DATA` in `.env` puts it on a
disk of your choice like `DB_DATA`; the app runs as UID 1001, so such a folder must be writable for
it (`chown 1001:1001`), or the app stops at start and says so. Pictures are stored as WebP without
their metadata, at most 1600 pixels (recipe photos 2400); a picture may be up to 15 MB on upload, a
PDF up to 20 MB.

`CONFIG_ENCRYPTION_KEY` (32 random bytes, `openssl rand -base64 32`) encrypts the secrets of the
system settings, such as the mail password; the app does not start without it. Keep it with your
backups: a backup restored without the same key has lost its secrets, and they have to be entered
again on the settings page. **Updating from 0.2.0-slice.1 or older: set it before the update.**

`PUBLIC_URL` is the one address your instance is reached at, without a path
(`https://sevenbowls.example`); the app does not start without it. Passkeys are bound to its host
name, and every link in a mail or a setup link is built from it — never from the `Host` header of a
request. Choose it for good: moving to another domain later makes every passkey useless, and each
admin then needs a recovery link. **Updating from 0.2.0-slice.4 or older: set it before the update.**

### Behind a reverse proxy

The app takes the client address — for rate limits, the audit trail and `ADMIN_ALLOWED_NETWORKS` —
from the proxy's `X-Forwarded-For`, but only from a sender listed in `TRUST_PROXY`, by address or
network. From anyone else the header is ignored, so a client cannot pick its own address. Of a
longer header only the address the trusted proxy appended counts. Never list more than your
proxies:

- **Proxy on the same host** (nginx, Caddy, a Traefik outside Docker): nothing to set. A proxy on the
  host reaches the published port from loopback or from the gateway of the compose network, which has
  a fixed subnet (`172.30.247.0/24`), and the default trusts exactly `loopback,172.30.247.1`. If that
  subnet collides with one of your networks, set `NETWORK_SUBNET` and `NETWORK_GATEWAY`; the default
  follows the gateway.
- **Proxy in a container** (Traefik on a shared Docker network, below): the address of that proxy on
  the shared network, or that network, e.g. `TRUST_PROXY=172.31.0.2`. Traefik replaces any
  `X-Forwarded-For` a client sends with its own, as long as `forwardedHeaders.trustedIPs` is not set
  on the entrypoint. Never set it to the internet.
- **No proxy** (`BIND_ADDRESS=0.0.0.0`): `TRUST_PROXY=none`.

A number of proxy hops, as 0.1.0 took it, is refused at start: a count trusts a position in the
header, not the sender actually connected.

Each example below comes twice: as it is, for the admin area at `PUBLIC_URL/admin/`, and as
`…admin-host…`, for an admin area on a host of its own (`ADMIN_URL`, under "Admin area"). The
admin-host files have no admin rule on `PUBLIC_URL`'s host (the app answers `/admin/` there with
`404`) and keep the whole admin host to the admin networks instead; the admin host's certificate
comes from your own CA or by DNS-01.

The examples are checked against a real Traefik (with labels and with the file provider) and a
real nginx in front of the built image before an image is published (`npm run check:proxy`): the
instance answers, a page asked with `HEAD` is the page, `/admin/` is closed to
everyone outside the admin network and open inside it, no other spelling of the path gets round
that, a forged `X-Forwarded-For` changes nothing, and the further domain is redirected. With
`ADMIN_URL` it checks the same on the admin host, which serves nothing but `/admin/`, and that
`PUBLIC_URL`'s host has no admin area for anyone.

#### Traefik in Docker

[`docker-compose.override.example.yml`](docker-compose.override.example.yml) puts the app on
Traefik's Docker network and gives it the labels; copy it to `docker-compose.override.yml` next to
`docker-compose.yml`, which Compose then reads by itself. It takes its values from `.env`, so the file
itself stays as it is:

```bash
# .env, besides PUBLIC_URL=https://sevenbowls.example
SEVENBOWLS_HOST=sevenbowls.example            # the host of PUBLIC_URL
SEVENBOWLS_REDIRECT_HOST=sevenbowls.example.org
ADMIN_ALLOWED_NETWORKS=10.8.0.0/24,fd00::/8   # your VPN or LAN: Traefik and the app both use it
PROXY_NETWORK=proxy                           # Traefik's network (docker network ls)
TRUST_PROXY=172.31.0.2                        # Traefik's address on it
# TRAEFIK_ENTRYPOINT=websecure  TRAEFIK_CERTRESOLVER=letsencrypt  (these are the defaults)
```

- **Not on a host port.** With Traefik in a container, the published `127.0.0.1:3000` of the base
  file is of no use: a container's `127.0.0.1` is its own, not the host's. The override drops the
  port (`ports: !reset []`, Docker Compose 2.24 or later) and puts the app on `PROXY_NETWORK`, which
  must already exist (`external`); the database stays on the instance's own network. Give Traefik a
  fixed address on that network (`ipv4_address`) so that `TRUST_PROXY` can name exactly it; trusting
  the whole network trusts every other container on it as well.
- **Three routers.** `sevenbowls` takes everything on `SEVENBOWLS_HOST`. `sevenbowls-admin`, with the
  rule ``Host(…) && (Path(`/admin`) || PathPrefix(`/admin/`))`` and priority 100 so it always comes
  first, adds an `ipAllowList` of `ADMIN_ALLOWED_NETWORKS`: anyone else gets `403` from Traefik.
  ``PathPrefix(`/admin/`)`` rather than ``PathPrefix(`/admin`)`` leaves `/administrator` to the main
  router, where the app answers it with `404`. `sevenbowls-redirect` answers the further domain with
  a `301` to the same path on `SEVENBOWLS_HOST` and serves nothing (`noop@internal`).
- The routers expect TLS on the entrypoint `TRAEFIK_ENTRYPOINT` with the certificate resolver
  `TRAEFIK_CERTRESOLVER`, and HTTP to be sent to HTTPS on Traefik's side (an entrypoint redirection),
  as most Traefik setups already do.
- **With an admin host**, take
  [`docker-compose.override.admin-host.example.yml`](docker-compose.override.admin-host.example.yml)
  instead and set `SEVENBOWLS_ADMIN_HOST` to the host of `ADMIN_URL`: `sevenbowls-admin` then takes
  the whole admin host with the same `ipAllowList`, and has no certificate resolver (add a DNS-01 one,
  or give Traefik the certificate of your own CA in a dynamic file).
- Compose reads **one** override file. Anything else you keep there — the CA certificate of a sign-in
  provider (below), say — goes into the same file.

#### Traefik with the file provider

A Traefik without the Docker provider, so without access to the Docker socket, ignores the labels.
[`deploy/traefik/sevenbowls.yml`](deploy/traefik/sevenbowls.yml) has the same three routers as a
dynamic file: put it into the directory of `providers.file.directory` and replace the host names,
the admin networks, the certificate resolver and the entrypoint. The app still takes
`docker-compose.override.example.yml` as its `docker-compose.override.yml`, for the network and
the port (the labels in it then do nothing); Traefik reaches it as `sevenbowls` on
`PROXY_NETWORK`. In `.env`, set `TRUST_PROXY` to Traefik's fixed address on that network and
`ADMIN_ALLOWED_NETWORKS` to the networks of the file, for the app's own fence. With an admin host,
take [`deploy/traefik/sevenbowls-admin-host.yml`](deploy/traefik/sevenbowls-admin-host.yml); it also
shows where the certificate of your own CA goes.

#### nginx on the host

[`deploy/nginx/sevenbowls.conf`](deploy/nginx/sevenbowls.conf) is a complete configuration: HTTP sent
to HTTPS, the instance, `/admin/` (and `/admin` itself) with `allow`/`deny`, the live updates without
buffering, the further domain redirected, and a default server that closes connections for any other
name. Replace the host names, the admin networks and the certificate paths; `TRUST_PROXY` stays as it
is. Its `location /admin/` is exact on purpose, as with Traefik. With an admin host, take
[`deploy/nginx/sevenbowls-admin-host.conf`](deploy/nginx/sevenbowls-admin-host.conf): a `server`
block of its own for the admin host, with `allow`/`deny` for all of it, and no admin location on the
instance.

#### Security headers

The app sends its own security headers on every answer: a Content-Security-Policy, `X-Frame-Options:
DENY`, `Referrer-Policy: no-referrer`, the cross-origin policies and HSTS (180 days, with
subdomains). Do not put a general headers middleware of the proxy in front of it: such a set
replaces them with weaker values (`SAMEORIGIN`, `strict-origin-when-cross-origin`). If you want a
longer HSTS, raise only that, and keep `includeSubDomains`; for a further domain, which only the
proxy answers, the redirect router is where it goes.

#### Compression

The app does not compress its answers. Let the proxy compress static assets and HTML, but not the
API's JSON answers: some carry tokens, and compressing them next to text an attacker can influence
opens BREACH-like attacks. Traefik's `compress` middleware with `includedContentTypes` and nginx's
`gzip_types` both take such a list.

#### Further domains

The instance lives on the one name in `PUBLIC_URL`: passkeys are bound to it, and every link in a
mail is built from it. Any further domain (another top-level domain, `www.`) answers with a
permanent redirect (`301`) to the same path there and serves nothing itself: a passkey made on the
further name would not work on the canonical one, and a sign-in started there would fail. Both
examples do this. A domain under HSTS preload (`.app`, `.dev`) can only be reached over HTTPS, so it
needs a certificate even just to redirect.

#### Live updates

The shopping list stays live over one long answer per device, `GET /api/v1/events` (Server-Sent
Events). The app sends something every 25 seconds, so a read timeout above that is enough (nginx:
60 s by default), and asks nginx not to buffer it (`X-Accel-Buffering: no`). A proxy that buffers or
compresses answers must leave this path alone; without it the app still works, but shows the changes
of others only when somebody comes back to it. Traefik does neither by default.

**Without a network** the app opens the shopping list: every list is kept on the device, ticking off
and adding go on, and both are sent once the app is open with a connection again. Browsers allow this
only over HTTPS (and on `localhost`), so an instance reached over plain HTTP has no offline start.
Open the app once with a connection after signing in; on a phone, install it to the home screen.

#### Outgoing connections

For a host with an egress firewall, these are all the connections the app opens:

| To                              | What for                                                  | Port                                                         |
| ------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------ |
| your mail server                | mail codes, invitations, notices (`/admin/settings#mail`) | as set there (465 or 587)                                    |
| sign-in providers               | discovery, signing keys, token exchange (OIDC, below)     | as in the issuer URL, usually 443                            |
| recipe pages and their pictures | the recipe import (below)                                 | 80 and 443 of public addresses; private ones only if allowed |
| the DNS resolver of the host    | names of all of the above                                 | 53                                                           |

There is nothing else: no telemetry, no update check, no fonts or scripts from elsewhere. The
database is reached on the instance's own Docker network. The host itself needs `ghcr.io` to pull
the image, and the proxy its ACME server for certificates. A family's own sign-in provider and the
recipe import go to addresses the families choose; both refuse private addresses unless
`/admin/settings` allows them.

### Backup & restore

Both run inside the app container while the app keeps running. A backup is one consistent
snapshot of the whole database as plain SQL on standard output:

```bash
docker compose exec -T app /app/scripts/backup.sh > sevenbowls.sql
```

It holds every family's data in the clear, so treat it as a secret. It comes uncompressed on
purpose, so a deduplicating tool like borg stores only what changed since last night:

```bash
# nightly, e.g. from cron
docker compose exec -T app /app/scripts/backup.sh \
  | borg create --stdin-name sevenbowls.sql /path/to/repo::sevenbowls-{now} -

# a single encrypted file instead
docker compose exec -T app /app/scripts/backup.sh | gzip | age -r <recipient> > sevenbowls.sql.gz.age
```

A restore replaces the whole database with a backup read from standard input. It switches the app
into **maintenance mode** for its duration (API answers `503`, usually for a few seconds), swaps the
data in one transaction and brings an older backup up to the current schema. A truncated or
still-compressed file is refused before anything changes.

```bash
borg extract --stdout /path/to/repo::sevenbowls-2026-12-17T03:00:00 sevenbowls.sql \
  | docker compose exec -T app /app/scripts/restore.sh

age -d -i key.txt sevenbowls.sql.gz.age | gunzip | docker compose exec -T app /app/scripts/restore.sh
```

The uploaded files have a backup and restore of their own, as an uncompressed tar archive. Take
it **after** the database dump: a file is written before the row that names it and removed only
after that row is gone, so the later archive holds every file the dump names. Restore in the same
order, database first. Stored files never change, so borg keeps each one once.

```bash
docker compose exec -T app /app/scripts/backup.sh > sevenbowls.sql
docker compose exec -T app /app/scripts/backup-files.sh > sevenbowls-files.tar

docker compose exec -T app /app/scripts/restore.sh < sevenbowls.sql
docker compose exec -T app /app/scripts/restore-files.sh < sevenbowls-files.tar
```

`restore-files.sh` also runs in maintenance mode, unpacks next to the current files first (so it
needs room for them twice) and changes nothing if the archive is broken. With `FILES_DATA` on a
host path you can back up that folder directly instead (skip `.tmp-*` files). Files no row names
any more — after restoring an older database onto newer files — are removed by the app a day
later.

Maintenance mode can also be switched by hand: `docker compose exec app /app/scripts/maintenance.sh
on|off|status`.

**What belongs together.** A complete backup is three things: the database dump, the file archive
taken after it, and your `.env` — above all `CONFIG_ENCRYPTION_KEY`. The dump holds the secrets of
the settings (the mail password, client secrets of sign-in providers) only encrypted with that key;
restored under another key they are unreadable and have to be entered again. Keep the `.env` apart
from the dumps (it holds the key that opens them), but keep it: without it a backup is incomplete.

**Order.** Database first, files second — both when taking a backup and when restoring one. Restore
both from the same night: a file archive older than the dump lacks the files of the newest
dishes, one newer is harmless (the app removes the extra files a day later).

**Keeping backups.** Keep several generations, not just last night's, so a mistake noticed a week
later can still be undone; with borg, for example
`borg prune --keep-daily 7 --keep-weekly 4 --keep-monthly 6 /path/to/repo`. Try a restore now and
then on a spare instance (another folder with its own `docker-compose.yml` and `.env`, same key) —
a backup that was never restored is a hope, not a backup.

**Older versions.** A backup of an older version restores on a newer one: `restore.sh` brings it up
to the current schema, just as an update does. The other way round does not work — restore a backup
only on the version that wrote it or a newer one. Each push to this repository checks both: a
backup of the previous release and one of the new version are restored on a fresh instance and
compared row for row and file for file with the original (`npm run check:backup`, DEV.md).

**A single family.** A restore always replaces the whole instance, every family at once. To hand one
family its data, or to keep a copy of one family, use the [export](#export-of-a-family) instead; it
cannot be read back in, it is the family's own copy of what is stored.

### Admin area

Everything that belongs to the server admin — the admin pages, their API and the admin sign-in —
lives under the one path prefix `/admin/`, and nothing of it anywhere else. So one rule at the reverse
proxy can keep it to your own network or VPN, and that is the recommended setup on any instance
reachable from the internet: both examples under "Behind a reverse proxy" do it, an `ipAllowList` on
``Path(`/admin`) || PathPrefix(`/admin/`)`` for Traefik and `allow`/`deny` in `location /admin/`
for nginx.

The admin pages are at `/admin/` of your instance. Other paths that merely start with `/admin`
(such as `/administrator`) answer `404`, and so does `/admin` in any other spelling (`/ADMIN/`):
proxy rules match the path with case, and such a path must not get into the admin area past them.
A browser sees each such `404`, like every other one the app sends for a page, as a plain page
"Page not found" with a link to `PUBLIC_URL`. The APIs and `curl` get the JSON error instead.
**Up to 0.7.0 (and 0.8.0-slice.3) it did**: an instance that keeps `/admin/` to a network only at the proxy, with
`ADMIN_ALLOWED_NETWORKS` empty, should update, or set `ADMIN_ALLOWED_NETWORKS` meanwhile.

**Only over a VPN, and locked out?** A VPN client still asks the public DNS for the instance's name,
gets the public address, and so comes to the proxy through the internet, with its public address —
not the VPN's, and the allow list turns it away. There are two ways through the tunnel: an admin host
of its own (below), whose name points to the VPN address in the public DNS, or, keeping `/admin/` on
`PUBLIC_URL`, an internal answer for the instance's name on the VPN's DNS (split DNS) — with which
that device then reaches the whole app, the families' part included, only through the tunnel. Check
what address arrives: the proxy's access log, or the audit line `ADMIN_ACCESS_BLOCKED` with the app's
fence set. Docker can hide it too: where it forwards a published port with its userland proxy (often
for IPv6), the proxy in a container sees the gateway of its network instead of the client.

#### On a host of its own (`ADMIN_URL`)

Set `ADMIN_URL` in `.env` (`ADMIN_URL=https://admin.sevenbowls.example`), and the admin area moves
to that host; the families stay at `PUBLIC_URL`. Its host must be a subdomain of `PUBLIC_URL`'s host,
with the same scheme, or the app does not start: passkeys are bound to `PUBLIC_URL`'s host and work on
its subdomains too, so the admins' passkeys keep working without being registered again.

- The admin host serves only `/admin/` (`/` leads there, anything else is a `404`). On `PUBLIC_URL`,
  and on any other name, `/admin/` is a `404` that does not say where the admin area went. The app
  decides by the `Host` header the request came with, never by `X-Forwarded-Host`.
- `ADMIN_ALLOWED_NETWORKS` and `ADMIN_ENABLED` apply on the admin host as before; the admin cookie is
  bound to it alone.
- Point its name in the public DNS to the host's address in your VPN: then only the tunnel reaches
  it, with no split DNS, and the app stays reachable for everyone at `PUBLIC_URL`. The name is no
  secret — it is in the public DNS, and in the certificate transparency logs if its certificate comes
  from a public CA. What keeps the admin area closed is still the tunnel and the two fences.
- **Certificate:** a name with a private address gets none by HTTP-01, since the CA cannot reach it.
  Use DNS-01 with your DNS provider's API, or a certificate of your own CA whose root the admin
  devices trust (passkeys work with it). Under a domain on the HSTS preload list (`.app`, `.dev`) a
  certificate the browser does not trust cannot be clicked away.
- The proxy needs the admin-host examples instead of the others (below, "Behind a reverse proxy"),
  and the admin sign-in provider the new redirect URI (`<ADMIN_URL>/admin/api/v1/auth/oidc/callback`).
  Setup links of `admin-create.sh` and `admin-recover.sh` and admin invitations start with
  `ADMIN_URL`.

Behind the proxy, the app has a fence of its own (in `.env`):

- `ADMIN_ALLOWED_NETWORKS` — comma-separated CIDRs; requests to `/admin/` from anywhere else are
  answered with `404`, as if there were nothing there, and logged as `ADMIN_ACCESS_BLOCKED`.
- `ADMIN_ENABLED=false` — switches the admin area off completely (`404`); families keep working.
  Switch it on for the moment you need it.

The client address comes from the proxy only if `TRUST_PROXY` fits your setup (see "Behind a
reverse proxy"); trust a sender that is not your proxy, and a client can pass this fence.

Server admins sign in with a passkey (or through OIDC, see below), never with a mail code: a key kept by
the device, a password manager or a security key, unlocked with PIN, fingerprint or face. The
sign-in asks for no address, so it tells nobody which admins exist. The first admin is created from
the host — there is no setup page that the first visitor of a fresh instance could claim:

```bash
docker compose exec app /app/scripts/admin-create.sh admin@example.com "Your Name"
```

It prints a one-time link, valid for 60 minutes, that leads to registering the passkey. Run it again
before the admin has finished, and the old link stops working. Add a second passkey afterwards (a
security key, say) on the **Account** page, in case a device gets lost.

**Lost every passkey?** Recovery runs from the host as well, never by mail:

```bash
docker compose exec app /app/scripts/admin-recover.sh admin@example.com
```

It prints a one-time link, valid for 60 minutes. Nothing changes until it is opened; then every
earlier passkey of that admin is removed and all of their sessions end, and the new passkey is the
only one.

**Further admins** are invited on the **Admins** page: the invitation goes out by mail and its link is
also shown once, valid for 24 hours, and leads straight to registering a passkey. An admin can
disable and enable other admins, never themselves — so one active admin always remains.

### Mail

The server admin sets up mail at `/admin/settings#mail`: one SMTP account that sends invitations and
sign-in codes. Passkeys work without mail; without it, family login pages offer the passkey only. The
rules:

- **Encrypted connections only:** TLS from the first byte (port 465) or STARTTLS (port 587), where
  sending stops if the server offers no encryption. There is no unencrypted mode.
- **The sender is the SMTP account** unless you set another address; the page warns when they
  differ, because most servers refuse or spam-file such mail.
- **One mail per recipient**, each with a plain-text part next to the HTML.
- **Links come from `PUBLIC_URL` only**, never from the request. The test mail on the settings page goes to your own address and shows the server's
  answer.

The log carries `MAIL_SENT` / `MAIL_SEND_FAILED` with user IDs and error codes, never addresses;
the settings page shows the server's full answer to the last mail.

### Sign-in through a provider (OIDC)

Besides passkeys and mail codes, people can sign in through an OpenID Connect provider such as
Authentik or Keycloak. Code and passkey stay open unless a family closes them (below); server
admins always keep their passkeys. Accounts are never created by a provider: people come by invitation or registration, and
the first sign-in links an account by the address the provider confirms (`email_verified`), or to
exactly the invited person when they accept an invitation through the provider. There are three
places to set one up, each with a "Test connection" that checks discovery, an asymmetric signing
algorithm and a published signing key:

- **Server admins** — `/admin/settings#sign-in`, redirect URI `<PUBLIC_URL>/admin/api/v1/auth/oidc/callback`
  (with an admin host, `<ADMIN_URL>/admin/api/v1/auth/oidc/callback`; the page shows the one that applies).
  Give it a client of its own at the provider, for an admin group only.
- **Families, central** — `/admin/settings#sign-in`, redirect URI `<PUBLIC_URL>/api/v1/auth/oidc/callback`,
  offered to every family whose family admin chose "As set up by the operator".
- **A family's own provider** — entered by that family's admin on its family page, with the same
  redirect URI as the central one. It can be chosen only after a green test, and while the family
  signs in with it, issuer, client ID and secret cannot change; the way back to another method is
  always open. Whoever runs a family's provider can sign in as any member of that family whose
  address they enter there, never into another family.

**Provider only.** A family admin can close code and passkey for their family ("Sign in through the
provider only" on the family page), so that an account blocked at the provider really stays out. It
takes a provider whose last connection test is green; opening them again always works. While they
are closed, the login and invitation pages offer only the provider button, the sign-in routes for
code, link, passkey and invitation refuse with `local_sign_in_closed` before looking at any address,
a member cannot unlink themself (a family admin still can, as a repair), and another provider can be
chosen only after opening them first; choosing "Code and passkey only" opens them with it. Devices
already signed in stay signed in. Should the family lose its provider — the central one switched off
at `/admin/settings#sign-in`, say — code and passkey work again by themselves.

If the provider fails while it is the only way in, a server admin opens code and passkey again on the
family's page under `/admin/` ("Open code and passkey again"; audit `ADMIN_LOCAL_SIGN_IN_OPENED`).
Only the family admin can close them again. There is no environment variable for this: the server
admin is the one who steps in, and they keep their passkeys whatever the families do.

Secrets are stored encrypted with `CONFIG_ENCRYPTION_KEY`. A family's own provider is fetched like a
recipe page (see below): public addresses only, unless `/admin/settings#sign-in` allows private networks
for the families' own providers, a switch of its own; providers a server admin enters may always
live in a private network.

Each place has an optional **provider name**: the button then reads "Sign in with <name>"
("Mit <name> anmelden"), so enter `zoeller.me`, not the whole sentence. Left empty, it reads
"Sign in with single sign-on".

**A provider with a certificate from your own authority** needs that authority in the container.
`docker-compose.yml` passes neither the certificate nor `NODE_EXTRA_CA_CERTS`, so add them in a
`docker-compose.override.yml` beside it, which Compose reads by itself (with Traefik, the same file
as its labels):

```yaml
services:
  app:
    environment:
      NODE_EXTRA_CA_CERTS: /certs/ca.pem
    volumes:
      - ./ca.pem:/certs/ca.pem:ro
```

**Authentik 2025.10 and later** sends `email_verified: false` with its built-in `email` scope
mapping, and Sevenbowls links nobody by an address the provider does not confirm (the sign-in fails
with `email_unverified`). Create a scope mapping of your own for the scope `email` that returns
`"email_verified": True` and use it in the provider instead of the built-in one, if the addresses
in your Authentik are ones you trust.

### Imprint and privacy policy

An instance reachable from the internet needs an imprint and a privacy policy. Keep both at
`/admin/settings#legal`, per language, either as Markdown or as a link to a page of your own (a link wins).
Anyone can read them without signing in at `/impressum` and `/datenschutz`; the footer of every
page links them, and a missing language falls back to the other. The server puts the text into the
HTML of these pages itself, so checkers, crawlers, archives and text browsers read it without
JavaScript too: the language follows `Accept-Language` (or `?lang=de|en`), a page kept as a link
answers with a redirect there, and each text says when it was last changed. A page left empty has no link —
right for a home-lab instance — and the admin area points out what is missing.

The privacy policy can start from a template that lists what Sevenbowls itself processes (only
technically necessary cookies, no tracking, fonts from your own server, mail through your SMTP
server, server logs with IP addresses, passkeys, family data). It is not binding and not legal
advice: fill in the controller, the hosting and the retention periods (see Retention below), and
check it for your instance. Markdown is shown without raw HTML and without images; links go only to http(s), mail
addresses and this site.

### Terms of use

Unlike the imprint and the privacy policy, the terms of use are an agreement, kept in **versions**
at `/admin/terms`: a draft per language in Markdown (a non-binding template is there to start
from), a preview, a PDF preview, then **publish** for the day it takes effect. A published version
never changes again — the database refuses it — and its PDFs, made once when it is published, stay
in its row (and so in the backup). The first version may take effect at once; every later one needs
a summary of its changes and six full weeks of notice, counted in Europe/Berlin days.

Anyone reads them without signing in at `/nutzungsbedingungen`, also without JavaScript as above,
with their PDFs at `/api/v1/terms/<version>/pdf?lang=de|en`, the version announced next and every
earlier one (`?fassung=<version>`); the footer links them once a version is published.

Whoever registers a family agrees to the latest version as its family admin, and every member
agrees when they accept an invitation — with code and passkey as with the provider. The agreement is
stored per person and version with family, language, time and occasion, and is part of the
family's export. An instance without terms in force asks nobody, but offers no self-registration.

**Changes.** Publishing a version mails every family admin of an active family, in their language,
with the version as PDF attached, its summary, the day it takes effect and a link to answer. A
family admin agrees or objects for the family — ahead of the day from the family page, from that
day on before anything else: the family API then answers `403 terms_pending` and the app shows the
question, with only the profile, the export and signing out open. Members and children are never
held; they see a note. An agreement is final; an objection keeps the family going, is mailed to the
server admins, and can still turn into an agreement — ending the use is the operator's own step,
under the terms. While a version is announced, no other is published. The family list in the admin
area shows each family's answer.

### Retention

Deleted things are kept until somebody removes them for good, unless a retention says otherwise.
There are three settings, all **off** by default, each a fixed choice of 30, 90, 180 or 365 days with
a dry run that counts and removes nothing:

- **A family's trash**, set by its family admin on the family page: dishes and ingredients deleted
  longer ago go for good, with their pictures and recipe files. An ingredient a dish still uses
  stays until that dish is gone.
- **Deleted families**, set at `/admin/settings#retention`: a family a server admin deleted goes for
  good, with everything in it, that many days after it was deleted. Active and locked families are
  never touched. The family list shows the day.
- **A longest retention for every family's trash**, also at `/admin/settings#retention`: families
  then choose that many days or fewer, not more and not "never", and a family that chose more (or
  never) gets the bound. Its own choice stays stored, so removing the bound brings it back. Set or
  shortened, the bound applies after 7 days, and the family admins it shortens get a mail first, so
  nobody loses something by surprise. With it, the privacy policy can name a longest time for
  deleted content (the template has the sentence). The dry run counts the families concerned and
  what the first run after those 7 days would remove.

The run comes at the start and then once a day, takes the same way as deleting by hand, and skips
while maintenance mode is on. Each removal leaves `TRASH_PURGED` or `ADMIN_FAMILY_PURGED` with
`by=retention` in the log, in numbers only. Your backups keep what they hold for as long as you keep
them; the retention does not reach into them.

### Export of a family

A family admin downloads everything the instance stores about the family from the family page, as
one ZIP: `family.json` with every table of the family as stored (deleted rows included, with their
status and day) and the pictures and recipe files under `files/`. Members appear with their name,
address, role and the metadata of their passkeys and provider links; hashes, tokens, passkey keys
and the family's client secret stay out. The download link is good for a minute and is checked
again when opened; each download leaves `FAMILY_EXPORTED` in the log, with IDs and the number of
files. It answers a request for access or data portability (Art. 15/20 GDPR) for a family's data.

### Recipe import

Members can take a recipe over by its link; the server then fetches that page and its picture. With a
family's own sign-in provider (above), these are the only connections the app opens to addresses its
users choose. It connects to public
addresses on ports 80 and 443 only, checks every address after resolving the name and again on each
redirect, sends no cookies, and stops after 10 seconds or 3 MB (a picture: 15 MB).

Addresses in private networks (RFC 1918, 100.64.0.0/10, IPv6 ULA) are refused. In a home lab with a
recipe collection of its own, `/admin/settings#import` can allow them, on any port. Leave that off on an
instance with families you do not know: every member who may change dishes could make the server call
its neighbours. Loopback, link-local (cloud metadata) and reserved addresses stay blocked either way.

A failed fetch logs `IMPORT_FAILED` with the host and the reason; the member gets one general answer.
`RATE_LIMIT_IMPORT_MAX` limits the fetches per client address in 15 minutes (default 60; one import
is two of them, page and picture).

### Self-registration

Off by default. Switched on at `/admin/settings#registration`, anyone who finds the instance can create a family
at `/register`, linked from the welcome page: family name, slug, their own name and address. A code
by mail (and a link in the same mail) confirms the address; only then does the family exist, with
them as its first family admin, signed in. Every active server admin gets a mail about each new
family, and the admin's family list marks it as self-registered.

It is offered only while **mail works** and a **privacy policy** exists (the form links it before
anything is sent); the settings page names what is missing. Limits: at most a number of new families
per day (setting, default 20, counted per UTC day), three codes per address in 15 minutes, five tries
per code, and `RATE_LIMIT_REGISTRATION_MAX` requests per client address and hour (default 10). A
hidden form field catches simple bots. Unconfirmed requests are deleted a day after they run out.

## Development

See [DEV.md](DEV.md). Contributions start as an issue, see [CONTRIBUTING.md](CONTRIBUTING.md).
Security reports go through [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)

### Picture credits

The ingredients' pictures are from [Noto Emoji](https://github.com/googlefonts/noto-emoji) by
Google LLC, under the [Apache License 2.0](apps/web/public/third-party/noto-emoji/LICENSE.txt), and
are not covered by the MIT licence. They are rendered to WebP by
`scripts/ingredient-pictures/build.ts`; `scripts/ingredient-pictures/manifest.json` names the
source, author and licence of each.
