# Developing Sevenbowls

Local development setup. For running Sevenbowls see [README.md](README.md); for the architecture, data
model and slice-based roadmap see [Notes/sevenbowls-plan.md](Notes/sevenbowls-plan.md) (in German).

## Prerequisites

Node.js 26+ and Docker with Compose. The repo is an npm-workspaces monorepo:

- `apps/api` — Node/TypeScript + Express backend
- `apps/web` — Vue 3 + TypeScript + Vite SPA
- `packages/shared` (`@sevenbowls/shared`) — what both sides have to agree on

The shared package is compiled, and both apps resolve its `dist`, so it is built **first** — that is
why `npm run typecheck`, `test` and `build` name the three workspaces in order instead of using
`--workspaces`. The dev script builds it once on start; editing it during a dev session needs
`npm run build --workspace packages/shared`, since neither `tsx watch` nor Vite watches
`node_modules`.

```bash
npm install   # installs all workspace dependencies and the git hooks
```

## Run the whole app locally (one command)

```bash
npm run dev:up               # PostgreSQL + Mailpit containers, API + web with hot reload
```

Open **http://localhost:5173** for the family app and **http://localhost:5173/admin/** for the
admin area; the footer of both shows the version the API reports. In WSL2, `localhost` forwards
from Windows automatically. `?lang=en` on the first page you load shows English without touching
the language stored by the footer switch (dev builds only).

Only the database and Mailpit run in Docker; the API and the web dev server run on the host. The Vite dev
server proxies `/api` and `/admin/api` to the API on `:3000`, so the browser stays on one origin as
it does in production.

**Mail** lands in Mailpit at **http://localhost:8025** and goes nowhere else. On the settings page
enter server `localhost`, STARTTLS, port `1025`, any user name and password. Mailpit speaks STARTTLS
with a self-signed certificate that `dev:up` creates once in `.dev/mailpit/` and hands to Node via
`NODE_EXTRA_CA_CERTS`: the API checks it like a real one, and there is no switch to turn the check
off. `dev:up` also sets a fixed, public development `CONFIG_ENCRYPTION_KEY` and `PUBLIC_URL=http://localhost:5173`.
`ADMIN_URL` (the admin area on a host of its own) does not work behind Vite: its proxy rewrites the
`Host` header the API decides by. Try it in the built image, with real-looking names over HTTPS, e.g.
`PUBLIC_URL=https://sevenbowls.test:8443` and `ADMIN_URL=https://admin.sevenbowls.test:8443` behind a
small TLS proxy with a self-signed certificate (Chromium: `--host-resolver-rules` and
`--ignore-certificate-errors-spki-list`). `localhost` and `admin.localhost` do not do for passkeys:
Chromium refuses `localhost` as the RP ID on `admin.localhost`, as it is no registrable domain.

**A proper host name:** map it to the loopback address in the hosts file of the machine the browser
runs on, and tell Vite about it — it answers only `localhost` and IP addresses otherwise:

```bash
DEV_HOSTS=sevenbowls-dev.example.lan npm run dev:up   # comma-separated for several
```

The names stay out of the repository on purpose; to keep one, export `DEV_HOSTS` in your shell
profile.

`Ctrl-C` stops the API and web servers; the database keeps running. To stop it too:

```bash
npm run dev:down             # stop the dev database (data is kept)
npm run dev:down -- --wipe   # also delete the data volume (fresh start)
```

Teardown removes only what `dev:up` created, and stops only dev servers running inside this
repository.

## Database

PostgreSQL 18, raw SQL through `pg`, migrations with `umzug` (`apps/api/src/db/`). Two logins:

- **The owner** (`DB_USER`, the superuser the db container was created with) runs the migrations
  and owns every table. The API uses it only while it starts.
- **The app role** (`DB_APP_USER`, default `<DB_NAME>_app`) serves every request. It owns nothing,
  has no `BYPASSRLS` and cannot read `schema_migrations` or create tables. The API creates it and
  sets a new random password on every start (`db/app-role.ts`), so it has no password anywhere but
  in the running process. Roles belong to the whole server, which is why the default follows the
  database name: dev and tests get a role each.

**Family data** lives in tables with a `family_id` column under row-level security. Such a table is
created in its migration and put under RLS right there:

```sql
CREATE TABLE dishes (id text PRIMARY KEY, family_id text NOT NULL REFERENCES families (id), …);
SELECT enable_family_rls('dishes');
```

Code reaches it only through `withFamily(pool, familyId, work)` (`db/transaction.ts`), which sets
the family for one transaction. Without it a query sees no rows and cannot write any. The inventory
test (`db/rls-inventory.integration.test.ts`) fails for a family table without enforced RLS, and for
any table without `family_id` that `INSTANCE_TABLES` does not explain.

The first family tables are the catalogue (Slice 11, `catalog/`): `categories` and `ingredients`.
A new family gets its default categories inside the transaction that creates it
(`seedFamilyCatalog` in `catalog/defaults.ts`, called by `insertFamily`); it sets the family for
those rows only, because nobody of the family is signed in yet. Test families get them the same way
(`test/harness.ts`). An ingredient points at its category through `(family_id, category_id)`, so
the database refuses a category of another family whatever the policies say.

**Keys** are the public, prefixed NanoIDs (`lib/ids.ts`) and nothing else: `id text PRIMARY KEY`,
foreign keys point at it. Every table has `created_at`; lists page by `(sort column, id)`.

**Migrations** are TypeScript files in `db/migrations/`, numbered, one transaction each. The API runs
them on start under an advisory lock; `npm run migrate --workspace apps/api` runs them by hand.

**Seed:** demo families for clicking around, never real data. Each has one user per role
(`admin@`, `mitglied@`, `kind@beispiel.example` and the same at `muster.example`), and there is one
pending server admin, `admin@sevenbowls.example`.

```bash
npm run dev:seed             # add the seed rows (repeat runs change nothing)
npm run dev:reset            # delete every row, then seed
```

**Tests:** the database suites wipe their database, so they run against `sevenbowls_test`, which
`dev:up` creates next to the dev database, and refuse any database whose name does not end in
`_test`. Without the `DB_*` variables they are skipped, not failed — check for `skipped 0`:

```bash
DB_HOST=127.0.0.1 DB_USER=sevenbowls DB_PASSWORD=sevenbowls DB_NAME=sevenbowls_test npm run test
```

## Rights, sessions and the admin area

**Rights** (`packages/shared/src/permissions.ts`, plan §2.4): four system roles, one per user —
`server_admin`, `family_admin`, `member`, `child`. The matrix lives in `ROLE_PERMISSIONS`; migration
002 wrote the same into `roles`/`permissions`/`role_permissions`, and
`auth/permissions.integration.test.ts` holds the two together, so changing the matrix means a new
migration. Admin permissions (`admin.*`) and family permissions never mix; composite foreign keys
make the database refuse it, and a user without a family can only be a server admin. A route checks
with `createRequirePermission(pool, PERMISSIONS.X)` after `createRequireAuth(…)`;
`hasPermission()` (`auth/permissions.ts`) asks the database on every request.

**Two worlds.** The family API lives under `/api/v1`, the admin API under `/admin/api/v1`
(`API_MOUNTS` in `app.ts`). Each has its own JWT audience and signing key, its own refresh cookie
(`sb_refresh` on `/api/v1/auth`, `sb_admin_refresh` on `/admin/api/v1/auth`) and its own token rows.
A token of one is worthless in the other. `auth/route-guards.test.ts` walks every route: a route
under `/admin/` needs an admin sign-in and an admin permission, a family route neither, and every
exception is listed there with its reason.

**Sessions** (`auth/sessions.ts`): access token 15 minutes for families, 5 for admins; the refresh
token rotates on every use; family sessions die after 90 days unused, admin sessions 8 hours after
sign-in, however often they are refreshed. A rotated refresh token shown again ends every session of
that user in that world; one that was ended on purpose (signed out, logout, disabled) is just
refused. One exception, for families only (Slice 21): while nobody has refreshed with its direct
successor (`rotated_from`), the old token counts once more and the successor is void, because the
answer may have been lost in a dead spot. Since Slice 9a a session is the chain of rotated tokens sharing a `session_id`; the access
token carries it as `sid`, and `requireAuth` checks in its one user query that the session still
lives, so signing a device out takes effect at its next request. Each session keeps a short device
label from the User-Agent (`lib/device-label.ts`, no IP) and the sign-in method; users list and end
their sessions at `/sessions` in each world (`auth/device-routes.ts`). The family app leads to the
sign-in as soon as a session in use cannot be renewed (`followSessionEnd`). The signing keys are random on every start and live only in memory, so a
restart of the API costs each client one refresh. Server admins sign in with passkeys (Slice 7,
below). Family members sign in on `/f/<slug>/login` with a passkey or a six-digit code by mail
(`auth/login-codes.ts`, `auth/family-login-routes.ts`; table `login_codes`, code hashed with its row
ID as salt, 10 minutes, five tries, three codes per address in 15 minutes); the same mail holds a
link that signs in once. Accepting an invitation signs in too. Only members of the page's family
get in, whatever the passkey. In the dev stack the mails land in Mailpit (`:8025`). Tests make
sessions with `issueSession()`.

**Passkeys** (`passkeys/`, admin and family routes side by side, shared parts in
`passkeys/shared.ts`): WebAuthn through `@simplewebauthn/server`, with the instance's rules in
`passkeys/webauthn.ts` — discoverable passkeys, user verification required, no attestation, and only
answers without a certificate chain (a chain would make the library fetch revocation lists from
addresses a client chose). The RP ID comes from `PUBLIC_URL`, the origin from `PUBLIC_URL` for the
families and from `ADMIN_URL` (else `PUBLIC_URL`) for the admins (`config.webAuthn`); the dev
stack sets `http://localhost:5173`, so the RP ID is `localhost`. Challenges wait in memory
(`passkeys/ceremonies.ts`) for 5 minutes and answer once. The integration tests use a software
authenticator (`test/authenticator.ts`) that builds the WebAuthn bytes by hand.

**A server admin for development:**

```bash
npm run admin:create -- you@example.test "Your Name"   # prints a one-time setup link
npm run admin:recover -- you@example.test              # recovery link for an active admin
```

Open the link and create a passkey. Without a real authenticator, use Chrome's DevTools: ⋮ → More
tools → WebAuthn → "Enable virtual authenticator environment", add an authenticator with protocol
`ctap2`, transport `internal`, "Supports resident keys" and "Supports user verification" ticked.
Playwright does the same over CDP (`WebAuthn.enable`, `WebAuthn.addVirtualAuthenticator` with
`hasResidentKey` and `hasUserVerification`, `isUserVerified: true`). Production runs the same tools
through `scripts/admin-create.sh` and `scripts/admin-recover.sh` inside the container (README,
"Admin area").

**A session without a passkey** — development only, for quick checks:

```bash
npm run admin:session -- you@example.test   # activates the admin, prints a refresh cookie
```

Set the printed cookie for `localhost:5173` in the browser's DevTools (Application → Cookies, path
`/admin/api/v1/auth`), then open `/admin/settings`; the page's own refresh turns it into a session
of up to 8 hours. The tool refuses unless `NODE_ENV=development` and the database is on this
machine, and the Dockerfile deletes it from the image.

**Audit trail** (`lib/audit.ts`): security events are one greppable line each on stdout/stderr,
`sevenbowls event=<NAME> level=… key=value …`, carrying IDs and never content or secrets. Filter with
`docker compose logs app | grep AUTH_`. The catalogue:

| Event                              | Level     | When                                                                       |
| ---------------------------------- | --------- | -------------------------------------------------------------------------- |
| `AUTH_LOGOUT`                      | info      | a session was ended by its owner                                           |
| `AUTH_UNAUTHENTICATED`             | warn      | a request without a valid access token (an expired one stays silent)       |
| `AUTH_FORBIDDEN`                   | warn      | a signed-in user lacked the permission                                     |
| `AUTH_REFRESH_REUSE`               | warn      | a rotated refresh token came back; every session of the user ended         |
| `AUTH_REFRESH_REPEATED`            | warn      | a family's old refresh token counted once more, its successor was unused   |
| `AUTH_SESSION_REVOKED`             | info      | a user signed out one of their devices, or all others (Slice 9a)           |
| `ADMIN_SETUP_LINK_CREATED`         | warn      | `admin-create` issued a setup link                                         |
| `ADMIN_RECOVERY_LINK_CREATED`      | warn      | `admin-recover` issued a recovery link (nothing changed yet)               |
| `ADMIN_SETUP_COMPLETED`            | warn      | a setup, recovery or invitation link was redeemed with a passkey           |
| `ADMIN_SIGNED_IN`                  | info      | a server admin signed in with a passkey                                    |
| `ADMIN_SIGN_IN_FAILED`             | warn      | a passkey sign-in, setup or registration failed; `reason` says why         |
| `ADMIN_PASSKEY_ADDED`              | warn      | an admin added a passkey to their account                                  |
| `ADMIN_PASSKEY_RENAMED`            | info      | an admin renamed one of their passkeys                                     |
| `ADMIN_PASSKEY_REMOVED`            | warn      | an admin removed one of their passkeys                                     |
| `ADMIN_INVITED`                    | warn      | an admin invited another server admin, or sent the link again              |
| `ADMIN_STATUS_CHANGED`             | warn      | an admin disabled, enabled or withdrew another admin                       |
| `ADMIN_ACCESS_BLOCKED`             | warn      | a request to `/admin/` from outside `ADMIN_ALLOWED_NETWORKS`               |
| `ADMIN_SETTINGS_CHANGED`           | warn      | a server admin changed system settings (keys only, never values)           |
| `ADMIN_FAMILY_CREATED`             | info      | a server admin created a family                                            |
| `ADMIN_FAMILY_CHANGED`             | info      | a family was renamed or got a new slug (field names only)                  |
| `ADMIN_FAMILY_STATUS_CHANGED`      | warn      | a family was locked, unlocked, deleted or restored; sessions ended         |
| `ADMIN_FAMILY_PURGED`              | warn      | a deleted family was removed for good; by its retention: `by=retention`    |
| `ADMIN_LOCAL_SIGN_IN_OPENED`       | warn      | a server admin opened a family's code and passkey again (`changed`)        |
| `ADMIN_DEFAULT_FAMILY_SET`         | info      | the default family behind `/` was set or cleared                           |
| `ADMIN_TERMS_PUBLISHED`            | warn      | a version of the terms of use was published (number, day it takes effect)  |
| `ADMIN_INVITATION_CREATED`         | warn      | an invitation link was issued (or issued again)                            |
| `ADMIN_INVITATION_REVOKED`         | warn      | an invitation was withdrawn, with its pending user                         |
| `FAMILY_LOGIN_CODE_REQUESTED`      | info/warn | a sign-in code was asked for: sent, or why not (no address)                |
| `FAMILY_SIGNED_IN`                 | info      | a member signed in (method: code, link, passkey, invitation, registration) |
| `FAMILY_SIGN_IN_FAILED`            | warn      | a family sign-in, invitation or new passkey failed, with the reason        |
| `FAMILY_INVITATION_ACCEPTED`       | warn      | an invited person accepted: the account is active                          |
| `FAMILY_PASSKEY_ADDED`             | warn      | a member added a passkey to their own account                              |
| `FAMILY_PASSKEY_RENAMED`           | info      | a member renamed one of their passkeys                                     |
| `FAMILY_PASSKEY_REMOVED`           | warn      | a member removed one of their passkeys                                     |
| `FAMILY_MEMBER_INVITED`            | warn      | a family admin issued an invitation link (with the role; `resent`)         |
| `FAMILY_MEMBER_INVITATION_REVOKED` | warn      | a family admin withdrew an invitation, and the invited person              |
| `FAMILY_MEMBER_ROLE_CHANGED`       | warn      | a family admin gave a member another role (`from`, `to`)                   |
| `FAMILY_MEMBER_STATUS_CHANGED`     | warn      | a family admin disabled (sessions ended) or enabled a member               |
| `FAMILY_MEMBER_REMOVED`            | warn      | a family admin deleted a member's account                                  |
| `FAMILY_SETTINGS_CHANGED`          | info      | a family admin changed the family's settings (keys only)                   |
| `FAMILY_EXPORTED`                  | info      | a family admin downloaded the family's export (number of files)            |
| `FAMILY_PROFILE_CHANGED`           | info      | a member changed their own name or language (field names only)             |
| `FAMILY_TERMS_DECIDED`             | info/warn | a family admin agreed to new terms of use or objected (warn), with context |
| `TRASH_PURGED`                     | warn      | dishes or ingredients went for good (numbers only); `by=retention`: by age |
| `REGISTRATION_REQUESTED`           | info/warn | a family registration was asked for: code made, or why not (no address)    |
| `REGISTRATION_FAILED`              | warn      | a registration code or link did not work, or the slug went meanwhile       |
| `FAMILY_REGISTERED`                | warn      | a family registered itself; its first family admin is signed in            |
| `SETTINGS_SECRET_UNREADABLE`       | error     | a stored secret does not decrypt: `CONFIG_ENCRYPTION_KEY` changed          |
| `MAIL_SENT`                        | info      | the mail server took a mail (purpose, user ID, server)                     |
| `MAIL_SEND_FAILED`                 | error     | the mail server refused or did not answer (codes, no address)              |
| `MAIL_NOT_CONFIGURED`              | warn      | a mail was due, but mail is off or incomplete; nothing was attempted       |
| `OIDC_TEST_OK`                     | info      | an admin tested a sign-in provider (`config`, `family`); it answered right |
| `OIDC_TEST_FAILED`                 | warn      | that test failed (configuration, issuer, cause code, technical detail)     |
| `OIDC_SIGN_IN_FAILED`              | warn      | a sign-in through a provider ended without a session, with the reason      |
| `OIDC_LINKED`                      | warn      | a sign-in linked an account to its identity at a provider (`by`)           |
| `OIDC_UNLINKED`                    | warn      | an account was unlinked from its provider identity                         |
| `FAMILY_OIDC_CHANGED`              | warn      | a family admin entered or changed the family's own provider (fields only)  |
| `FAMILY_OIDC_REMOVED`              | warn      | a family admin removed the family's own provider                           |
| `FAMILY_OIDC_SECRET_UNREADABLE`    | error     | a family provider's secret does not decrypt: `CONFIG_ENCRYPTION_KEY`       |

`lib/log.test.ts` fails when an event is missing from this table.

## The two front ends

`apps/web` builds two separate apps, so the family app's files never contain admin code
(`Notes/sevenbowls-plan.md` §2.5.1):

|       | Family app                        | Admin area                                |
| ----- | --------------------------------- | ----------------------------------------- |
| Entry | `index.html` → `src/main.ts`      | `admin/index.html` → `src/admin/main.ts`  |
| Build | `vite build` → `dist/` (with PWA) | `vite build --mode admin` → `dist/admin/` |
| Texts | `src/locales/*.json`              | plus `src/admin/locales/*.json`           |

`npm run build` runs both and then `scripts/check-bundles.ts`: no family file may contain the
admin marker or the string `/admin`, and the admin build must contain the marker. The family build
also fails at once if any module from `src/admin/` gets bundled. Nothing outside `src/admin/`
imports from it; the admin area may use the design system, `lib/` and `components/`.

**Layout and navigation:** the family app's areas are `/plan` (start), `/dishes`, `/shopping`,
`/fridge` and `/family`, listed once in `src/router/paths.ts` and as navigation entries in
`src/layouts/navigation.ts`. An entry carries the permission it needs; entries without it
disappear. Every area and `/profile` need a session (`lib/session.ts`, the guard in
`src/router/index.ts`): without one the app leads to the login page of the family this device
signed in to last (`localStorage` `sevenbowls.family`), else of the default family, else to
`/welcome`. Web tests stub the API with `src/test/family-api.ts`.

**Texts:** every visible text comes from the catalogues — ESLint refuses text in a template
(`no-raw-text`), a key without an entry, an entry nothing reads, and a key missing in English.
German is the source. The language comes from the signed-in member's profile, else the footer
switch (stored in `localStorage` as `sevenbowls.locale`), else the family's language (from the
session, the family's login page or an invitation; remembered only as a hint in
`sevenbowls.familyLocale`), else the browser, else German. While
signed in, the switch writes the profile too (`onLocaleChosen` in `lib/locale.ts`, registered by
the family app's `main.ts` only — the admin bundle loads the same module).

**PWA:** the family app has a web manifest and a service worker (`vite-plugin-pwa`) that caches
the app shell; only the app's own paths are answered from the cache. The icons in `public/` are
generated from `public/favicon.svg` by `npm run icons --workspace apps/web` and committed; run it
again only when the logo changes. In dev there is no service worker.

**The fridge** (Slice 22): `GET /api/v1/fridge/dishes` sends every dish with what it needs, and the web app
ranks them with `rankByFridge` from `@sevenbowls/shared`, so nothing is asked while choosing.
`POST /api/v1/fridge/cook` plans and shops in one transaction. `BuyRow.vue` and `ListTarget.vue` in
`views/shopping/` are shared with the way from the week plan.

**Without a network** (Slice 21): `lib/shopping-store.ts` keeps the shopping lists and the changes not
sent yet in IndexedDB (`lib/offline-db.ts`), and `lib/session.ts` who is signed in, never a token.
The page shows the copy with the waiting changes applied (`lib/shopping-changes.ts`), online as well;
the conflict rules are in Notes/sevenbowls-plan.md §2.8. To try it, build the image and open it on
`localhost`: the service worker needs a secure context.

## Design system

The tokens, fonts and base components live in `apps/web/src/design-system/` (prefix `Sb`, CSS
variables `--sb-…`). Their living reference is the style guide at
**http://localhost:5173/styleguide** — development builds only; a production build leaves the
page out. It switches between the three colour themes a family can choose from; light and dark
follow the operating system.

- **Colours** come from `tokens.css` only, never as literal values in a component. A theme sets
  every colour token in both modes. The one exception is the theme picker's sample
  (`theme-swatches.ts`): it has to show themes that are not in force, so it writes their light
  colours out, and `theme-swatches.test.ts` holds them against `tokens.css`.
- **Theme in force** (`lib/family-theme.ts`): the session's family, or — on a family's login and
  invitation page — that family's; everything else, and the whole admin area, shows the default.
- **Contrast:** every text and control pair is listed in `contrast.ts` and checked against
  `tokens.css` by `contrast.test.ts`; `CONTRAST.md` writes the numbers out. A new pair goes into
  both.
- **Status never by colour alone:** a ticked item, a rating or a badge also says what it means in
  words (on screen or for screen readers).
- **Accessibility:** every UI slice runs `axe-core` (`src/test/axe.ts`, used e.g. by
  `AppLayout.test.ts`); jsdom cannot judge colours, which is what the contrast test is for.

## Quality checks

```bash
npm run format               # Prettier: format the whole repo (format:check only checks)
npm run lint                 # ESLint across the whole repo
npm run typecheck            # tsc / vue-tsc, no emit
npm run test                 # backend (node:test) + frontend (vitest) + repo scripts
npm run test:coverage        # the same suites, with a coverage table per workspace
npm run build                # production build of every workspace
```

Judge each by its exit code, not by the last lines of output. Coverage is measured, not gated.

Code is always Prettier-formatted, and CI fails on unformatted files. `npm install` installs a
pre-commit hook (husky + lint-staged) that runs `eslint --fix` and `prettier --write` on the staged
files. Formatting drift is fixed in its own commit, whose hash goes into `.git-blame-ignore-revs`.

## Production image (build locally)

Production hosts pull a pre-built image from GHCR. To build and run it locally instead:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml build
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d
```

Publishing is automated ([.github/workflows/docker.yml](.github/workflows/docker.yml)): every
push/PR builds the image, a push to `main` publishes `:edge`, and a version tag publishes the
versioned image and then creates the GitHub release from `CHANGELOG.md`.

### Backup round trip

Before the image is pushed, the workflow checks that backups restore
([scripts/backup-check.ts](scripts/backup-check.ts)). Locally, with Docker and a few minutes:

```bash
npm run check:backup                                  # builds sevenbowls:backup-check first
node scripts/backup-check.ts --image <ref>           # an image you have
node scripts/backup-check.ts --previous none         # skip the previous release
node scripts/backup-check.ts --keep                  # leave the last instance running to look at it
```

It pulls the newest final release named in `CHANGELOG.md` before the current version, fills it
through its API (two members, dishes with pictures and a recipe PDF, the trash, a plan, a shopping
list, the encrypted mail password), backs it up and upgrades that instance in place; a fresh
instance of the new image must restore the backup to exactly the same rows and files. Then the same
with a backup of the new version, a session, a picture and the encrypted setting after the restore,
and a truncated dump and a compressed archive, which must be refused. The instances run one after
another as compose project `sevenbowls-backupcheck` on port 3290 (`--port`) and subnet
`172.30.249.0/24`, without fixed container names, and are removed with their volumes at the end.
`BACKUP_CHECK_VERBOSE=1` shows the scripts' own messages.

An empty table compares equal and proves nothing, so the check fails when one of the core tables
(`CORE_TABLES`) is empty: a new feature's table belongs in the seed and in that list.

## Versioning a change

The rules live in `Notes/sevenbowls-plan.md` §2.11: a **minor** per finished feature, a **patch** only
for a hotfix on a released version, and `X.Y.Z-slice.N` while a feature is still being built. One
command moves the number through all four `package.json` files and `package-lock.json`:

```bash
npm run version:next -- slice   # 0.1.0-slice.1 -> 0.1.0-slice.2, …; after 0.1.0: 0.2.0-slice.1
npm run version:next -- minor   # 0.1.0-slice.4 -> 0.1.0 (feature finished)
npm run version:next -- patch   # 0.1.0 -> 0.1.1 (hotfix on a release)
npm run version:set -- 1.0.0    # any version, explicitly
npm run version:check           # workspaces, lockfile and CHANGELOG.md agree (also runs in CI)
```

The bump belongs in the commit it describes, together with its `CHANGELOG.md` section — the release
workflow refuses a tag whose version has no section, and `version:check` fails the build before
that. Then tag the commit and push:

```bash
git tag -a v0.1.0-slice.1 -m "v0.1.0-slice.1" && git push --follow-tags
```

A tag with a pre-release part (`-slice.1`) publishes an image plus a GitHub **pre-release** and
leaves `:latest` alone; a final tag (`v0.1.0`) moves `:latest` and publishes a full release.

**A wrong tag is stopped before it leaves.** The `pre-push` hook checks every `v*` tag on its way
out against the version in the commit that tag names, not against the working tree:

```bash
node scripts/version.ts check --tag v0.1.0 --at v0.1.0   # what the hook runs
```

The same check runs first in the `Image & release` workflow, before the job that could move the
Docker `:latest`.

## Software Bill of Materials (SBOM)

```bash
npm sbom --sbom-format cyclonedx                                         # everything
npm sbom --workspace apps/api --omit=dev --sbom-format cyclonedx         # what the image runs
```
