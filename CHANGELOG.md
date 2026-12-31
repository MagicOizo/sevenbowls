# Changelog

Each released version has its own section here; the release workflow publishes the matching section
as the body of the GitHub release. Entries are written in English, like everything else that leaves
the repository. Version numbers follow the rules in `Notes/sevenbowls-plan.md` §2.11: a minor per
finished feature, a patch for a hotfix, and `X.Y.Z-slice.N` for a preview while a feature is being
built.

## 0.11.0-slice.3 — 2026-12-31

- **Pictures for the ingredients:** an ingredient now shows a picture beside its name: on the
  ingredients page, in a dish's ingredient list, on the shopping list (also "From the week plan"),
  in the fridge and its cook dialog, and when adding defaults. The pictures come with the app
  (68, from Google's Noto Emoji under Apache 2.0); nothing is uploaded or fetched from elsewhere,
  and they work offline. An ingredient without one shows its category's icon in the category's
  colour.
- **Chosen by name, or by hand:** a new ingredient whose name is one of the defaults, in German or
  English and in any case, gets its picture ("zwiebeln" shows the onion). The family's own language
  comes first: "Paprika" is the vegetable in German and the spice in English. On the ingredients page
  "Choose picture" opens the whole set, with a search and "No picture"; renaming keeps the choice.
  API: `picture` on `Ingredient`, optional on `POST` and `PATCH /api/v1/ingredients` (a name of
  the set, or `null`); dish lines carry `picture` and their category's `color` and `icon`.

**Upgrading from 0.11.0-slice.2:** migration 026 adds the column and gives the ingredients there
are, those in the trash too, the picture their name brings. Nothing else changes.

## 0.11.0-slice.2 — 2026-12-31

- **A page for "not found":** a browser that opens a path the instance does not serve, such as
  `/admin/` outside the admin networks, `/administrator` or `/admin/` on `PUBLIC_URL` with
  `ADMIN_URL` set, now sees a plain page "Page not found" in its language, with a link to the start
  page at `PUBLIC_URL`. Before, it showed the raw JSON error. The status stays `404`, and every
  such 404 looks exactly alike, so the page tells nothing about the admin area. It needs no file of
  the web build and has a strict CSP of its own (no scripts, only its own style block). The APIs
  (`/api/…`, `/admin/api/…`) and every request that does not ask for HTML first, such as `fetch`
  or `curl`, keep the JSON error.

**Upgrading from 0.11.0-slice.1:** no migration.

## 0.11.0-slice.1 — 2026-12-31

- **Default ingredients:** a new family's catalogue no longer starts empty. Next to its default
  categories it gets 86 common ingredients, from onions to soy sauce, each with its category and
  default unit, named in the family's language (German or English). Spices, oil and vinegar are
  "always at home". They are plain ingredients of the family from then on: renamed, moved or deleted
  like any other, and they keep their names if the family's language changes later.
- **Adding them later:** the ingredients page has a new button "Add defaults" (with `dishes.write`).
  It lists the defaults the family does not have yet, grouped by category and all chosen; untick what
  you don't need. A name the family already has, in any case and also in the trash, is never offered
  or added again. A default whose category the family has deleted goes to "Other". API:
  `GET /api/v1/ingredients/defaults` and `POST /api/v1/ingredients/defaults` with `{ keys }`.

**Upgrading from 0.10.0:** no migration. Families that exist keep their catalogue as it is; they can
take the defaults from the ingredients page.

## 0.10.0 — 2026-12-31

The admin area on a host of its own: with the new, optional `ADMIN_URL` the admin area answers only
on a subdomain of `PUBLIC_URL`'s host, whose name can point to an address in a VPN, so split DNS is
no longer needed. Released as the two previews below.

- **`ADMIN_URL`:** `/admin/` answers only on the admin host, and that host answers only `/admin/`
  (`/` leads there). Everywhere else `/admin/` is a `404`. The app decides by the `Host` header the
  request came with, never by `X-Forwarded-Host`. `ADMIN_ENABLED` and `ADMIN_ALLOWED_NETWORKS` apply
  as before.
- **Passkeys stay:** their RP ID remains `PUBLIC_URL`'s host, so admins keep the passkeys they have.
- **Links:** admin invitations, the setup links of `admin-create.sh` and `admin-recover.sh`, the
  admins' notices and the admin sign-in provider's redirect URI start with `ADMIN_URL`. Links from the
  admin area into the family app point to `PUBLIC_URL`.
- **Proxy examples** for an admin host for Traefik's labels, Traefik's file provider and nginx, checked
  by `npm run check:proxy`. The README has a section "On a host of its own (`ADMIN_URL`)" with the
  certificate (DNS-01 or your own CA, not HTTP-01).

**Upgrading from 0.9.0:** no migration; `docker-compose.yml` and `.env` stay as they are. Without
`ADMIN_URL` nothing changes. To move the admin area to a host of its own, follow the steps "Moving an
existing instance to an admin host" under 0.10.0-slice.2 below.

## 0.10.0-slice.2 — 2026-12-31

- **Proxy examples for an admin host:** each example comes a second time for `ADMIN_URL`:
  [`docker-compose.override.admin-host.example.yml`](docker-compose.override.admin-host.example.yml)
  (Traefik labels, with the new `SEVENBOWLS_ADMIN_HOST`),
  [`deploy/traefik/sevenbowls-admin-host.yml`](deploy/traefik/sevenbowls-admin-host.yml) (Traefik's
  file provider) and [`deploy/nginx/sevenbowls-admin-host.conf`](deploy/nginx/sevenbowls-admin-host.conf).
  They keep the whole admin host to the admin networks and have no admin rule on `PUBLIC_URL`'s host.
  The admin host has no certificate resolver: its certificate comes from your own CA or by DNS-01.
  The existing examples are unchanged.
- **`npm run check:proxy`** runs them too, against all three proxies. From outside the admin networks
  the admin host is a `403` at the proxy. From inside, it leads `/` to `/admin/`, serves the admin
  area and the admin sign-in provider's way back, and answers the family app's pages and API with
  `404`. On `PUBLIC_URL`'s host, `/admin/` is the app's `404` in every spelling, for everyone. A
  forged `X-Forwarded-For` changes nothing.
- **README:** a section "On a host of its own (`ADMIN_URL`)" under "Admin area", with the certificate
  (HTTP-01 does not work for a name with a private address; HSTS preload), and the admin-host files
  under "Behind a reverse proxy". Split DNS remains the way without an admin host.

**Moving an existing instance to an admin host** (all optional; without `ADMIN_URL` nothing changes):

1. Choose a subdomain of `PUBLIC_URL`'s host (`admin.sevenbowls.example`), point it in the DNS to the
   host's address in your VPN, and get its certificate: from your own CA, trusted on the admin
   devices, or by DNS-01.
2. Change the proxy to the admin-host example of your setup: for the Traefik labels, copy
   `docker-compose.override.admin-host.example.yml` over your `docker-compose.override.yml` (and carry
   over anything else you keep there) and set `SEVENBOWLS_ADMIN_HOST` in `.env`; for Traefik's file
   provider or nginx, replace the file and its placeholders.
3. Set `ADMIN_URL` in `.env`, then `docker compose up -d`. The start line names the admin host.
4. If the admins sign in through a provider: change the redirect URI there to
   `<ADMIN_URL>/admin/api/v1/auth/oidc/callback` (shown at `/admin/settings#sign-in`).
5. Remove a split-DNS answer or hosts entry you had for the admin area.
6. Sign in at `<ADMIN_URL>/admin/` with the passkey you have; it keeps working.

## 0.10.0-slice.1 — 2026-12-30

- **The admin area on a host of its own:** the new, optional `ADMIN_URL` (e.g.
  `https://admin.sevenbowls.example`, a subdomain of `PUBLIC_URL`'s host with the same scheme) moves
  the admin area there. `/admin/` then answers only on that host, and that host answers only
  `/admin/` (`/` leads there). On `PUBLIC_URL` and every other host `/admin/` is a 404 that does not
  say where the admin area went. Its name can point to an address in a VPN, with no split DNS. The
  app decides by the `Host` header the request came with, never by `X-Forwarded-Host`.
  `ADMIN_ENABLED` and `ADMIN_ALLOWED_NETWORKS` apply on the admin host as before. Unset, nothing
  changes.
- **Passkeys stay:** their RP ID is still `PUBLIC_URL`'s host, so the passkeys admins have work on the
  admin host without being registered again. Admin passkeys count only from the admin host, family
  passkeys only from `PUBLIC_URL`.
- **Links:** admin invitations, the setup links of `admin-create.sh` and `admin-recover.sh`, the
  admins' notices of new families and objections to the terms of use, and the admin sign-in
  provider's redirect URI (shown on the settings page) start with `ADMIN_URL`. Every link from the
  admin area into the family app (imprint, privacy policy, terms of use and their PDFs, family
  addresses) points to `PUBLIC_URL`.
- **Admin page:** the admin app no longer asks the family API. The page brings `PUBLIC_URL`, the legal
  pages and the running version with it, and it has its own favicon at `/admin/favicon.svg`.
- The start line names the admin host: `Admin area https://admin…/admin/ open to: …`.

Proxy examples, `check:proxy` and the README for a separate admin host follow in the next preview.

## 0.9.0 — 2026-12-30

Legal texts and time limits, as a public instance needs them: the imprint and privacy policy read
without JavaScript, the families' trash has a longest retention, and the terms of use are a
versioned agreement that every family agrees to and that changes only with notice. Released as the
four previews below.

- **Imprint and privacy policy without JavaScript:** `/impressum` and `/datenschutz` carry their
  text in the HTML the server sends, in the visitor's language, and say when they were last changed.
- **A longest retention for the families' trash:** a server admin sets at
  `/admin/settings#retention` how long deleted things stay in a family's trash at most. It applies
  after 7 days, the family admins it shortens get a mail first, and a dry run counts what would go.
- **Terms of use:** written at `/admin/terms` in German and English from a non-binding template and
  published in versions that never change, each with a PDF made by the server. Anyone reads them at
  `/nutzungsbedingungen`, also without JavaScript, with every earlier version.
- **Agreement:** registering a family and accepting an invitation, by code, passkey or sign-in
  provider, need the box for the latest version ticked; who agreed to what, when and how is stored
  and part of the family's export.
- **Changes with notice:** every version after the first takes effect six weeks after it is
  published at the earliest. Family admins get it by mail with the PDF and agree or object for the
  family, ahead from the family page or, once it applies, before anything else. Members are never
  held. An objection keeps the family going and is mailed to the server admins; the admin's family
  list shows every family's answer.

**Upgrading from 0.8.0:** migration 025 runs on start; `docker-compose.yml` and `.env` stay as they
are. **Self-registration is offered only while a version of the terms of use is in force:** an
instance that lets families register itself stops offering it until a server admin publishes one,
and the settings page says so. The first version may apply at once; then every family admin is
asked to answer it on their next request, so choose a later day to give them notice. The longest
retention of the trash starts off, so the update deletes nothing.

## 0.9.0-slice.4 — 2026-12-30

- **Announcing the terms of use:** publishing a version mails every family admin, in their
  language, with the version as PDF attached, what changes and from when.
- **Answering:** a family admin agrees or objects for the family at `/family/terms`, ahead of the day
  from the new card on the family page or the mail's link. From the day on, a family admin whose
  family has not answered is asked before anything else; the profile, the export and signing out
  stay open. Members and children are never held and see a note instead. An agreement is final; an
  objection keeps the family going, is mailed to the server admins and can still become an
  agreement.
- **Admin area:** the family list shows how each family answered the version in force and the one
  announced. While a version is announced, no other can be published.
- **Privacy policy template:** the answers to new versions and the objection mail.

## 0.9.0-slice.3 — 2026-12-30

- **Terms of use:** server admins write them at `/admin/terms` in German and English, from a
  non-binding template, with a preview and a PDF preview, and publish them for the day they take
  effect. The first version may take effect at once, every later one needs a summary of its changes
  and six full weeks of notice. A published version never changes; its PDFs are made once and kept.
- **`/nutzungsbedingungen`:** anyone reads the version in force, its PDFs, the version announced
  next and every earlier one, also without JavaScript. The footer links the page once there is a
  version.
- **Agreement:** registering a family and accepting an invitation, by code, passkey or sign-in
  provider, now need the box for the latest version ticked. Who agreed to which version, in which
  language, when and on which occasion is stored and part of the family's export. Without terms in
  force, invitations work as before, but self-registration is not offered.
- **Privacy policy template:** a paragraph on the stored agreement.

## 0.9.0-slice.2 — 2026-12-30

- **A longest retention for the families' trash:** a server admin can set at
  `/admin/settings#retention` how long deleted dishes and ingredients stay in a family's trash at
  most. Families then choose that or less; a family that chose more, or never, gets the bound, and
  its own choice comes back if the bound is lifted. Set or shortened, the bound applies after 7 days,
  and the family admins it shortens get a mail first. A dry run counts the families concerned and
  what would go. The privacy policy template has a sentence for it, and the family export names the
  retention in force.
- **Family page:** durations above the bound are shown but cannot be chosen, and the page says which
  retention applies from when.

## 0.9.0-slice.1 — 2026-12-30

- **Imprint and privacy policy without JavaScript:** `/impressum` and `/datenschutz` now carry their
  text in the HTML the server sends, so checkers for imprints, crawlers, archives and text browsers
  read it too. The language follows `Accept-Language` or `?lang=de|en`, with the other language as
  fallback; a page kept as a link answers with a redirect there, and a missing page says so with a
  `404`. With JavaScript the pages look and behave as before.
- **Last changed:** each text says when it was last changed, from when it was saved, not from the
  text. Saving the settings again without changing a text keeps its date.
- **README:** a paragraph on compression behind a reverse proxy: let the proxy compress HTML and
  static files, not the API's JSON answers.

## 0.8.0 — 2026-12-29

Ready for running in the open: deleted things go by themselves when a family wants, a family can
take its data with it, backups are checked to come back as they were taken, and the examples for a
reverse proxy are checked against a real Traefik and nginx. Released as the six previews below.

- **Retention:** a family admin chooses after how many days the family's trash empties itself, and
  a server admin after how many days a deleted family goes for good (`/admin/settings#retention`).
  Both start off, with a dry run that counts what would go today.
- **Export of a family:** a family admin downloads everything the instance stores about the family
  as one ZIP, with all pictures and recipe files and without hashes, tokens or secrets.
- **Backups checked:** every image is published only once a backup of the previous release and one
  of this version came back on a fresh instance exactly as taken (`npm run check:backup`).
- **Behind a reverse proxy:** examples for Traefik with labels, Traefik with the file provider only
  (no Docker socket) and nginx, each checked before an image is published (`npm run check:proxy`).
  The README explains the security headers the app sets itself, split DNS for a VPN and pinning a
  version.
- **Security:** `/admin` in another spelling (`/ADMIN/`) no longer gets into the admin area past a
  proxy rule that matches the path with case.
- **Fixed:** pages answer `HEAD` as they answer `GET` (it was a `404`), and a family's link without
  `/login` leads to its login page instead of an empty card.

**Upgrading from 0.7.0:** migration 024 runs on start; `docker-compose.yml` and `.env` stay as they
are. Nothing is deleted by the update: both retentions are off until somebody chooses one. If your
proxy keeps `/admin/` to a network and `ADMIN_ALLOWED_NETWORKS` is empty, update soon: up to 0.7.0
`/ADMIN/` got past such a rule. A host folder for `DB_DATA` must belong to UID 70.

## 0.8.0-slice.6 — 2026-12-29

- **Fixed: a family's link without `/login` showed an empty card.** `/f/<slug>`, the address one
  types from memory, and any unknown page below it (`/f/<slug>/`, a typo) now lead to the family's
  login page, keeping the query. An unknown family is told so there.

## 0.8.0-slice.5 — 2026-12-29

What setting up a public instance behind Traefik found.

- **Fixed: `HEAD` on a page answered `404`.** `HEAD /` or `HEAD /plan` got a not-found with a
  stray `Content-Security-Policy: default-src 'none'`, while `GET` got the page; an uptime monitor
  or `curl -I` took the instance for broken. Pages now answer `HEAD` as they answer `GET`, without
  the body.
- **Traefik with the file provider** `deploy/traefik/sevenbowls.yml`: the same rules as the labels,
  for a Traefik without the Docker provider and so without the Docker socket. The override example
  still gives the app its network and port. `npm run check:proxy` now runs every case through this
  Traefik as well, and asks a page with `HEAD`.
- README "Behind a reverse proxy": the app sends its own security headers, so a general headers
  middleware of the proxy only weakens them; raise HSTS at most. "Running it": a `DB_DATA` folder
  must belong to UID 70, PostgreSQL's in its image, or the database does not start.

## 0.8.0-slice.4 — 2026-12-27

Running Sevenbowls behind a reverse proxy, with examples that are checked.

- **Security: `/admin` in another spelling no longer gets into the admin area.** `/ADMIN/` or
  `/Admin/api/v1/…` reached the admin pages and their API, because the app matched the path without
  case while proxy rules (Traefik's `PathPrefix`, nginx's `location`) match it with case. An
  instance that kept `/admin/` to a network only at its proxy, with `ADMIN_ALLOWED_NETWORKS` empty,
  was open to that spelling from anywhere; the app's own fence was not affected. Such paths now
  answer `404`. Update, or set `ADMIN_ALLOWED_NETWORKS` until you do.
- **Traefik example** `docker-compose.override.example.yml`: copied to `docker-compose.override.yml`,
  it takes its values from `.env` (`SEVENBOWLS_HOST`, `SEVENBOWLS_REDIRECT_HOST`, `PROXY_NETWORK`,
  `ADMIN_ALLOWED_NETWORKS`, …), drops the host port, puts the app on Traefik's network, keeps
  `/admin/` to `ADMIN_ALLOWED_NETWORKS` and redirects a further domain with a `301`.
- **nginx example** `deploy/nginx/sevenbowls.conf` with the same rules for nginx on the host.
- **Both are checked** against a real Traefik and nginx in front of the built image
  (`npm run check:proxy`), before an image is published: `/admin/` only from the admin network and in
  no other spelling, a forged `X-Forwarded-For` changes nothing, the further domain is redirected.
- README "Behind a reverse proxy": Traefik in Docker, nginx on the host, further domains, the
  connections the app opens (for an egress firewall), and pinning a version with the steps of an
  update. "Admin area": why a VPN client can lock itself out (split DNS) and how to see which
  address arrives.

## 0.8.0-slice.3 — 2026-12-27

Backups are now checked on every push: they come back as they were taken.

- **A backup round trip** (`npm run check:backup`) runs against the built image before it is
  published: a backup of the previous release and one of this version are restored on a fresh
  instance and compared with the original, row for row and file for file. The backup of the previous
  release must give exactly what an update in place gives. A session from before the backup goes
  on, pictures come back byte for byte, the encrypted mail password stays readable, and a truncated
  dump or a compressed archive is refused without changing anything.
- The image is pushed, and `:latest` moved, only once that check has passed.
- README "Backup & restore": what belongs together (dump, file archive and the same
  `CONFIG_ENCRYPTION_KEY`), the order, how many backups to keep, older backups on newer versions,
  and the family export for a single family.

## 0.8.0-slice.2 — 2026-12-27

A family can take its data with it.

- **Export on the family page:** a family admin downloads everything the instance stores about the
  family as one ZIP: `family.json` with every table as stored, deleted rows included, and all
  pictures and recipe files under `files/`. Hashes, tokens, passkey keys and the family's client
  secret stay out.
- The download link is good for a minute and is checked again when opened, so a right taken away
  in between counts. Each download writes `FAMILY_EXPORTED` to the log, with IDs and the number of
  files.
- A test holds the export against the database's catalog: every table, and every column that looks
  like a secret, must be decided on.
- The privacy policy template mentions the export.

## 0.8.0-slice.1 — 2026-12-27

Deleted things can go for good by themselves after a while. Both retentions are off until somebody
chooses one, so updating to this version deletes nothing.

- **A family's trash:** the family admin chooses on the family page after how many days (30, 90,
  180 or 365) deleted dishes and ingredients are removed for good, with their pictures and recipe
  files. A dry run first counts what would go today. An ingredient a dish still uses stays until
  that dish is gone. The trash shows the day each entry goes.
- **Deleted families:** a new group under Settings (`/admin/settings#retention`) removes a family a
  server admin deleted that many days later, with everything in it. Active and locked families are
  never touched, and the family list shows the day a deleted family goes.
- The run comes at the start and then once a day, removes the way a click does, and waits while
  maintenance mode is on. Its log lines are the usual `TRASH_PURGED` and `ADMIN_FAMILY_PURGED`, with
  `by=retention`.
- The privacy policy template mentions both retentions.

## 0.7.0 — 2026-12-27

Sign-in through an OpenID Connect provider such as Authentik or Keycloak, released as the seven
previews below: for server admins, for families centrally, or through a family's own provider, and
if a family wants, as its only way in.

- **Server admins** set up a provider of their own under Settings, test the connection and sign in
  with a second button. Passkeys stay: the provider is never their only way in.
- **Families** sign in through the provider the operator set up centrally, through one of their own
  that the family admin enters and tests on the family page, or with code and passkey only; the
  family admin chooses. Invitations can be accepted through the provider as well.
- **No account is ever created by a provider.** The first sign-in links an account by the address
  the provider confirms (`email_verified`), an invitation accepted through it links exactly the
  invited person, and from then on the identity at the provider counts. Identities never cross into
  another family. Unlinking repairs an account that was made anew at the provider.
- **Provider only:** a family admin can close code and passkey once the provider passed its
  connection test. Should the family lose its provider, they open again by themselves, and a server
  admin can open them when the provider fails.
- **A family's own provider** is fetched from public addresses only, unless a switch under Settings
  allows private networks.
- **The settings page of the admin area** comes in five groups with a navigation, each with an
  address of its own (`/admin/settings#sign-in`). The top bar of the admin area stays in view while
  scrolling, and its link to the open page leads back to the top.
- **Fixed since the previews:**
  - The field for the button is now called **provider name**, as the button already read "Sign in
    with <name>"; a whole sentence entered there showed twice. The family page quotes the button as
    it is.
  - A member who opened their profile before the family closed code and passkey could press
    "Unlink" and got a message meant for family admins. The page now brings itself up to date and
    explains that the link stays. While code and passkey are closed, the profile no longer says that
    they still work.
  - Closing code and passkey warns a family admin who is not linked to the provider themself yet:
    once signed out, they would not get back in.
- The README explains the three places to set up a provider, a certificate from your own authority
  (`NODE_EXTRA_CA_CERTS` through a `docker-compose.override.yml`) and Authentik's unconfirmed
  addresses since 2025.10.

**Upgrading from 0.6.0:** migrations 020 to 023 run on start; `docker-compose.yml` and `.env` stay as
they are. Nothing changes for anyone until a server admin switches a provider on: every family
starts on "As set up by the operator" with code and passkey open. Secrets are stored encrypted with
the `CONFIG_ENCRYPTION_KEY` you already have. Whoever entered a whole button text in a preview
shortens it to the provider's name.

## 0.7.0-slice.7 — 2026-12-23

The settings page of the admin area in groups, with a navigation to jump between them.

- **Five groups** instead of seven sections in a row: Sending mail, Sign-in through a provider (server
  admins, families central, the families' own providers), Self-registration, Imprint and privacy
  policy, Recipe import. Everything stays open on one page, so the browser's search still finds it.
- **A navigation** beside the groups on a wide screen, staying in view while scrolling, and above them
  on a narrow one. It marks the group you are in.
- **Every group has an address of its own,** such as `/admin/settings#sign-in`; the README links
  them. Opening one scrolls there once the settings have loaded and puts the focus on its heading.
- **Fixed:** the hint about a missing imprint or privacy policy led to the top of the settings page
  instead of to that section.

**Upgrading from 0.7.0-slice.6:** nothing to do.

## 0.7.0-slice.6 — 2026-12-23

A family can close sign-in code and passkey and sign in through its provider only.

- **"Sign in through the provider only"** is a new switch under Sign-in on the family page. The
  family admin can turn it on once the family has a provider whose last connection test is green,
  after a question; turning it off again always works. Devices already signed in stay signed in.
- **While it is on,** the login and invitation pages offer only the provider button. Asking for a
  code sends none, and signing in by code, mail link or passkey, or accepting an invitation without
  the provider, is refused (`local_sign_in_closed`) before any address or key is looked at.
- **Nobody is locked out by a change somebody else makes:** when the family loses its provider —
  the central one switched off, or "Code and passkey only" chosen — code and passkey work again by
  themselves. Another provider can be chosen only after opening them first.
- **Members cannot unlink themselves** from the provider while it is the only way in; a family admin
  still can, as a repair.
- **Server admins can open code and passkey again** on a family's page ("Open code and passkey
  again"), the way out when the provider fails; only the family admin closes them. The family list
  marks such families "(provider only)". Audit `ADMIN_LOCAL_SIGN_IN_OPENED`.
- The README explains the switch and the rescue.

**Upgrading from 0.7.0-slice.5:** nothing to do; migration 023 runs by itself and leaves code and
passkey open for every family.

## 0.7.0-slice.5 — 2026-12-22

A family can sign in through a sign-in provider of its own.

- **"Your own provider"** is a third choice under Sign-in on the family page. The family admin
  enters issuer URL, client ID, secret and an optional button label there, copies the redirect URI
  (`<PUBLIC_URL>/api/v1/auth/oidc/callback`, the same as the central provider's) and tests the
  connection. The choice can be made only once the test is green.
- **While the family signs in with it,** issuer, client ID and secret stay as they were tested; to
  change or remove the provider, the family admin first chooses another method. That way back is
  always open, and code and passkey keep working throughout. A later failed test is reported but
  does not take the button away, so a short outage locks nobody out.
- **Sign-in and invitations work as with the central provider:** the first sign-in links a member
  by the address the provider confirms, an invitation accepted through it links exactly the invited
  person, and identities never cross into another family.
- **The server only fetches public addresses for a family's own provider.** A new switch under
  Settings ("The families' own providers") opens private networks for a home lab; providers a server
  admin enters may always live in a private network. The connection test counts against the import
  limit (`RATE_LIMIT_IMPORT_MAX`).
- **The server admin sees** the method and the provider's issuer in the family list and view, never
  its client ID or secret.
- The audit trail gains `FAMILY_OIDC_CHANGED`, `FAMILY_OIDC_REMOVED` and
  `FAMILY_OIDC_SECRET_UNREADABLE`; OIDC lines about a family's own provider carry `config=own`. DEV.md
  now also lists `OIDC_SIGN_IN_FAILED`, `OIDC_LINKED` and `OIDC_UNLINKED`.
- The README has a section on signing in through a provider.

**Upgrading from 0.7.0-slice.4:** nothing to do; migration 022 runs by itself.

## 0.7.0-slice.4 — 2026-12-21

Family members can sign in through the central sign-in provider.

- **A second button on a family's sign-in page** ("Sign in with …", the label the server admin
  set) for every family on "As set up by the operator" once the central provider is switched on.
  Code and passkey stay as they are.
- **The first sign-in links** a member by the e-mail address the provider confirms
  (`email_verified`); from then on the identifier at the provider counts, whatever either address
  says later. No account is ever created: a member comes by invitation or registration, as before.
- **Invitations can be accepted through the provider:** the invitation page offers the same
  button, and the identity that comes back is linked to exactly the invited person, even when the
  provider knows them by another address. The app starts right away.
- If a sign-in through the provider does not work, the sign-in page says why: provider switched
  off or unreachable, no or unconfirmed address, no account with it, the account already linked to
  another identity, an invitation no longer valid, and so on.
- **Unlinking:** a family admin sees who is linked in the member list and can unlink a member;
  everyone can unlink themself in their profile. The next sign-in through the provider links again
  by address — the repair when an account at the provider was made anew.

**Upgrading from 0.7.0-slice.3:** nothing to do. The redirect URI for the families' client at the
provider is `<PUBLIC_URL>/api/v1/auth/oidc/callback`, as shown under Settings.

## 0.7.0-slice.3 — 2026-12-21

A central sign-in provider for families, and each family chooses whether it uses it. Signing in
with it follows in the next preview.

- **A central provider for families** under Settings, next to the server admins' own: issuer URL,
  client ID, client secret, button label and **Test connection**, just like the admins' provider.
  Its redirect URI is `<PUBLIC_URL>/api/v1/auth/oidc/callback`; set up a separate client at the
  provider for it, apart from the admins' client.
- **Sign-in on the family page:** a family admin chooses "As set up by the operator" (the
  default) or "Code and passkey only". The first offers the central provider once the server admin
  has switched it on; the page says whether that is the case and shows the button's label, nothing
  else about the provider. Code and passkey stay open either way.
- Server admins see each family's choice in the list of families and on its page.

**Upgrading from 0.7.0-slice.2:** migration 021 runs on start; every family starts on "As set up by
the operator". Nothing changes until a central provider is switched on.

## 0.7.0-slice.2 — 2026-12-21

Server admins can sign in through their OpenID Connect provider.

- **A second button on the admin sign-in page** appears once the provider is switched on, with the
  label set in Settings or "Sign in with single sign-on". The browser goes to the provider and comes
  back signed in; the session is an ordinary admin session (at most 8 hours, ends with the browser).
- **The first sign-in links the account by its e-mail address**, and only an address the provider
  marks as verified (`email_verified`). After that the identity at the provider counts, so a changed
  address on either side does not matter. No account is ever created: server admins still come only
  by invitation, and an admin who has not redeemed their setup link yet, or is disabled, is refused.
- An account that is already linked to another identity at the provider is refused, never taken
  over — this happens when an account there was deleted and made again with the same address.
  **Unlink** in the list of server admins repairs it; the next sign-in links again by address. The
  list shows which admins are linked, and the last sign-in counts both ways in.
- When signing in does not work, the sign-in page says why in one sentence, for example no account
  with that address or a provider that cannot be reached. Details go to the server log
  (`OIDC_SIGN_IN_FAILED`).
- Passkeys stay: every server admin keeps them as a way in, whatever the provider does.

**Upgrading from 0.7.0-slice.1:** migration 020 runs on start. Enter
`<PUBLIC_URL>/admin/api/v1/auth/oidc/callback` as the redirect URI at the provider (Settings shows
it), and let the provider include `email` and `email_verified` in the ID token (scopes `openid profile
email`).

## 0.7.0-slice.1 — 2026-12-21

The start of sign-in through an OpenID Connect provider: server admins can set one up and test it.
Signing in with it follows in the next preview.

- **A provider for server admins** under Settings: issuer URL, client ID, client secret and the
  label of the sign-in button. The secret is stored encrypted and never shown again. The page shows
  the redirect URI to enter at the provider, built from `PUBLIC_URL`, with a button to copy it.
  Server admins keep their passkeys; the provider is a second way in, never the only one.
- **Test connection** checks what is stored: the provider's discovery document, that it signs with
  a key and not only with a shared secret, and that it publishes a signing key. A failure says why
  in a sentence, with the technical message beside it, for example a provider without a signing
  certificate or a certificate the server does not trust. A new issuer, client ID or secret voids
  the last result.
- The server may reach a provider in a private network; never itself, link-local addresses or a
  cloud's metadata service.

**Upgrading from 0.6.0:** nothing to do; there is no migration. A provider that uses a certificate
from your own certificate authority needs it in `NODE_EXTRA_CA_CERTS` in the container.

## 0.6.0 — 2026-12-19

Ideas from the fridge, released as the preview below: name what is there, and the app says what can
be cooked from it.

- **Say what you have,** and the dishes follow with every ingredient, those first of which the most is
  there, with what is missing beside them. Amounts are not compared.
- **"Let's cook this"** plans the dish on a day and puts what is missing on a shopping list, for as
  many as you cook for. Either can be left out. The way from the week plan to the shopping list does
  not offer that dish again.
- **Always there:** ingredients a family always has at home, such as salt or oil, never count as
  missing. Mark them in the catalogue or on the fridge page. From the week plan to the shopping list
  they now start unticked as well.
- Children see the ideas; planning and shopping from them is for members and family admins.
- **Fixed since the preview:** a photo taken upright stretched the card of its dish, here and in the
  list of dishes. It is now cut to the same size as the others.

**Upgrading from 0.5.0:** migration 019 runs on start; `docker-compose.yml` and `.env` stay as they
are. It marks every ingredient in the category "Spices, oil & vinegar" as always there, also when you
renamed that category, and new ones in it start that way; change what does not fit. Changes made to a
shopping list without a network before the upgrade still arrive afterwards.

## 0.6.0-slice.1 — 2026-12-19

Ideas from what is in the fridge.

- **Say what you have,** and the dishes follow with every ingredient, those first of which the most is
  there, with what is missing beside them. Amounts are not compared.
- **"Let's cook this"** plans the dish on a day and puts what is missing on a shopping list, for as
  many as you cook for. Either can be left out. The way from the week plan to the shopping list does
  not offer that dish again.
- **Always there:** ingredients a family always has at home, such as salt or oil, never count as
  missing. Mark them in the catalogue or on the fridge page. From the week plan to the shopping list
  they now start unticked as well.
- Children see the ideas; planning and shopping from them is for members and family admins.

**Upgrading:** migration 019 runs on start. It marks every ingredient in the category "Spices, oil &
vinegar" as always there, and new ones in it start that way; change what does not fit.

## 0.5.0 — 2026-12-19

The shopping list, released as the three previews below: a family turns its week plan into a
shopping list and shops from it together, with or without a signal. Ideas from what is in the fridge
come with 0.6.0.

- **From the week plan to the shopping list:** choose the days and the dishes, set how many you cook
  for, and untick what you still have at home. Amounts of the same ingredient are added up, and what
  is on a list already is not offered again.
- **The list** is sorted by category in the order of your shop and says which dishes an item is for.
  Add anything else by typing, "500 g flour" or just "candles". Several lists side by side are
  possible.
- **Shopping together:** what one person ticks off, adds or changes shows on every other device
  within a moment, with the name of who ticked it.
- **In the shop without a network:** the app starts all the same and opens the shopping list. Ticking
  off and adding go on and are sent by themselves once there is a connection. If two change the same
  thing, ticked wins, and the app says what could not be taken over.
- Everyone ticks off and adds, children too. Members and family admins create, change and delete
  lists.
- **Fixed:** opening the app after a break, or losing the signal at the wrong moment, could sign a
  member out on all devices. And after an update of the server, the next reload or start of the app
  now brings the new version.
- **Fixed since the last preview:** an app started without a network kept showing "Version unknown"
  after the connection was back.

**Upgrading from 0.4.0:** migrations 016 to 018 run on start; `docker-compose.yml` and `.env` stay as
they are. The app installed on a device may need to be opened twice before it shows the new version,
this one last time. Three things to check:

- The reverse proxy must pass `/api/v1/events` on without buffering and with a read timeout above 25
  seconds. Traefik, Caddy and nginx do so by default.
- Working without a network needs HTTPS.
- If you publish a privacy policy, see the updated template: the lists are now stored in the browser.

## 0.5.0-slice.3 — 2026-12-19

The shopping list works without a signal.

- **In the shop without a network:** the app starts all the same and opens the shopping list. Ticking
  off and adding go on and are sent by themselves once there is a connection. All lists are kept on
  the device and refreshed whenever the app is opened, on any page.
- **When two change the same thing:** ticked wins. If somebody has put more of it on the list
  meanwhile, the app says so. Nothing is added twice, and what could not be taken over is named.
- Everything else, such as editing an item or finishing the trip, needs a connection and says so.
- **Signing out** removes the lists from the device, asks before unsent changes are lost, and needs a
  connection.
- **Fixed:** losing the signal at the wrong moment could sign a member out on all devices. A family's
  session can now be renewed once more if the answer got lost. The admin area stays as strict as it was.
- **Fixed:** after an update of the server, the app kept running in its old version until all its
  windows had been closed. Now the next reload or start brings the new one.

**Upgrading:** migration 018 runs on start. Working without a network needs HTTPS. If you publish a
privacy policy, see the updated template: the lists are now stored in the browser.

## 0.5.0-slice.2 — 2026-12-19

The shopping list is live.

- **Shopping together:** what one person ticks off, adds or changes shows on every other device that
  has the list open, within a moment and without reloading. Ticked items say who ticked them.
- The list stays on screen when it cannot be read anew, and a tick that could not be saved is taken
  back. If somebody deletes the list you are looking at, the app says so and shows another.
- **Fixed:** after a quarter of an hour without use, opening a page that loads several things at once
  could sign a member out on all their devices. Being without a network for a moment no longer leads
  to the sign-in page either.

Shopping without a signal comes with the next preview.

**Upgrading:** migration 017 runs on start. A reverse proxy must pass `/api/v1/events` on without
buffering and with a read timeout above 25 seconds; Traefik, Caddy and nginx do so by default.

## 0.5.0-slice.1 — 2026-12-19

The shopping list.

- **From the week plan to the shopping list:** choose the days and the dishes, set how many you cook
  for, and untick what you still have at home. Amounts of the same ingredient are added up, also
  500 g and 1 kg. What is on a list already is marked and not offered again.
- **The list** is sorted by category in the order of your shop, and says which dishes an item is for.
  Tick items off as you go; "Finish shopping" removes them and keeps what is still open.
- **Add anything else** by typing: an ingredient, "500 g flour" or just "candles". Several lists side by
  side are possible, say one for the drugstore.
- Everyone ticks off and adds, children too. Members and family admins create, change and delete lists.

Other devices see a change when they open the app again; live updates and shopping without a signal
come with the next previews.

**Upgrading:** migration 016 runs on start.

## 0.4.0 — 2026-12-19

The week plan, released as the five previews below: a family plans its meals for the week and lets
the app suggest dishes for what is still empty. The shopping list from the plan comes with 0.5.0.

- **The week plan** is the start page: seven days with your meals. Put in dishes or a few words such
  as "leftovers", as many for a meal as you like, and move them to another day by dialog or by
  dragging with the mouse. Jump to any week from the week number. Past weeks stay as a record of
  what you ate.
- **Suggestions for the week:** the app fills the empty meals from today on, by how often a dish
  should come round and when you last had it, its months, weekdays and meals, its rating and how
  well the children like it. No dish comes twice within seven days. Draw again, lock or replace
  single dishes; nothing is planned until you accept it.
- **The family's meals:** lunch on Saturday and Sunday and dinner every day to start with. Rename
  them, choose their weekdays, add your own. "Another meal" plans an exception on a single day.
- **Dishes have preferred meals** beside their months and weekdays, and the list filters by meal.
- **Whose recipe it is:** a dish with a recipe link names the site it comes from and says that text
  and pictures belong to their authors.
- Members and family admins plan and change the meals; children look only.

**Upgrading from 0.3.0:** migrations 014 and 015 run on start and give existing families the two
default meals. There is nothing else to do; `docker-compose.yml` and `.env` stay as they are.

## 0.4.0-slice.5 — 2026-12-19

Suggestions for the week.

- **Let the app suggest dishes** for the empty meals of a week, from today on. It looks at how often a
  dish should come round and when you last had it, at its months, weekdays and meals, its rating and
  how well the children like it. The same dish never comes twice within seven days, and dishes kept
  for special occasions are never suggested.
- **Nothing is planned until you accept it.** Draw a single dish or all of them again, lock what should
  stay, choose one yourself or leave a place empty. Where no dish suits, the place stays free.

## 0.4.0-slice.4 — 2026-12-19

- **Jump to any week:** a click on the week number in the week plan opens a month calendar; choosing a
  row opens that week.

## 0.4.0-slice.3 — 2026-12-19

The week plan.

- **Plan your week:** the start page shows the seven days with your meals. Put in dishes, or a few
  words such as "leftovers" or "eating out", as many for a meal as you like. Dishes that suit the
  month, weekday and meal are offered first.
- **Move what is planned** by changing its day or meal, into another week too, or by dragging it with
  the mouse.
- **Exceptions:** "Another meal" plans a meal on a day it is not set to, say lunch on a public holiday.
- **Past weeks stay** as a record of what you ate, and can be corrected. Deleting a meal says how many
  planned entries go with it; what lies in the past keeps the meal's name.
- A dish in the trash stays in the plan, marked as deleted. Deleted for good, it leaves its name.
- Members and family admins plan, children look only.

**Upgrading:** migration 015 runs on start.

## 0.4.0-slice.2 — 2026-12-19

- **Whose recipe it is:** after taking over a recipe from the web, the form says that text and
  pictures belong to their authors: fine for your own private use, not for publishing without
  permission. A dish with a recipe link names the site it comes from and says the same.

## 0.4.0-slice.1 — 2026-12-19

The family's meals.

- **Say which meals you plan, and on which days.** Every family starts with lunch on Saturday and
  Sunday and dinner every day. Rename them, choose their weekdays, put them in order, add your own
  or delete one; one meal always stays. The page opens from the week plan. Members and family admins
  change the meals, children look only.
- **Dishes have preferred meals** beside their months and weekdays; none chosen means any meal.
  Deleting a meal says first how many dishes prefer it. A dish left without one suits any meal again.
- **Filter the dishes by meal.** Dishes without a preferred meal always match.
- The week itself is still to come, with the next previews.

**Upgrading:** migration 014 runs on start and gives existing families the two default meals.

## 0.3.0 — 2026-12-19

Dishes, released as the six previews below: a family collects what it likes to eat, with
ingredients, recipes and pictures. Planning a week with them comes with 0.4.0.

- **Dishes** as cards with search, filters (tags, time, rating, children, frequency, "fits this
  month") and sorting. Each has a page of its own with rating, child-friendliness, frequency,
  preparation time, servings, preferred months and weekdays, tags, description, method and a list
  of ingredients with optional amounts, units and notes.
- **Ingredients and categories:** each family keeps its own catalogue. Thirteen categories to start
  with order it, and later the shopping list, the way you walk through your shop; rename, recolour,
  move and add to them.
- **Pictures and recipe files:** a photo of the dish, straight from the phone's camera if you like,
  stored without its metadata; a recipe as a link, a PDF or a photo of the cookbook page.
- **Recipes from the web:** paste a link, and Sevenbowls takes over what the page offers, from the
  picture to the ingredients. You check the ingredients first, and nothing you entered is replaced.
- **The trash:** family admins bring deleted dishes and ingredients back, or delete them for good.
- **Family language:** German or English for the family's sign-in page, its mails and every member
  who has not chosen a language.
- Members and family admins change dishes and the catalogue; children look only. Server admins see
  none of it.
- **Fixed since the last preview:** the German line above a filtered list now reads "1 von 2
  Gerichten".

**Upgrading from 0.2.0:**

- Take the new `docker-compose.yml`: uploaded files live in the new volume `files_data`, and the
  app does not start without a place to write them. To keep them on a disk of your choice, set
  `FILES_DATA` in `.env` first (the folder must be writable for UID 1001).
- Add `backup-files.sh` to your backup, after the database dump (README, "Backup & restore").
- Migrations 010–013 run on start. Existing families get German as their language and the default
  categories.
- The server now opens recipe pages its members link to, public addresses only (README, "Recipe
  import"). A host with an egress firewall has to let the app reach ports 80 and 443 for that.
- The privacy policy template has new paragraphs on pictures and files, the recipe import and the
  trash; a policy you already published does not change by itself, so add what applies.

## 0.3.0-slice.6 — 2026-12-19

The trash.

- **What was deleted can come back.** Family admins find the trash on the family's page: deleted
  dishes and ingredients, each with the day it was deleted. A dish returns with its picture, recipe
  file, tags and ingredients. If its name was given away meanwhile, the app asks for another.
- **Delete for good**, one by one or all at once with "Empty the trash". A dish takes its picture,
  its recipe file and the tags no other dish uses along. This cannot be undone, so the app asks
  first.
- **A deleted ingredient names the dishes that still have it**, each a link, so you can replace it
  there. It can go for good once no dish has it any more; dishes in the trash count too. Emptying
  the trash leaves such ingredients and says how many stayed.
- **Fixed:** a dish's page now marks "Dishes" in the navigation.
- **Operators:** deleting for good writes `TRASH_PURGED` to the audit trail, with numbers, never
  names. The privacy policy template has a sentence on the trash; nothing in it expires on its own.

**Upgrading from 0.3.0-slice.5:** nothing to do; there is no migration.

## 0.3.0-slice.5 — 2026-12-19

Recipes from the web.

- **Add a dish by its link:** the "new dish" dialog takes a link to a recipe beside, or instead of,
  a name. The server reads the page and takes over what it offers: name, picture, description,
  preparation time, servings, method and ingredients.
- **"Take over from the page"** does the same in a dish's form. It fills only what is still empty;
  nothing of yours is replaced.
- **Ingredients are checked first:** each line as the page has it, with the amount, unit, ingredient
  and note Sevenbowls read from it, all of it changeable. Ingredients you know already are matched,
  singular and plural included; new ones are marked and added only when you take them over. A measure
  Sevenbowls has no unit for ("8 oz") goes into the note.
- **It says what happened:** what was taken over, what the page does not give, what was kept — and
  when a page offers no machine-readable recipe, cannot be fetched or is not a web page, that and
  what to do instead.
- **Fixed:** choosing months, weekdays and the like no longer shifts the row; every choice keeps the
  place for its tick. A list of suggestions stays open while you drag its scrollbar.
- **Operators:** the server now opens addresses its members type in. It connects to public addresses
  only; a new setting allows private networks for a home lab (README, "Recipe import"). New limit
  `RATE_LIMIT_IMPORT_MAX`. The privacy policy template has a paragraph on it.

**Upgrading from 0.3.0-slice.4:** nothing to do; there is no migration. A host with an egress
firewall has to let the app reach ports 80 and 443 for the import to work.

## 0.3.0-slice.4 — 2026-12-18

Pictures and recipe files.

- **A dish's picture:** choose a photo in the dish's form — on a phone straight from the camera —
  and it shows on the dish's card and at the top of its page. JPEG, PNG, WebP, AVIF and GIF up to
  15 MB are taken; the server stores them anew as WebP in two sizes, upright, **without their
  metadata** (no camera, no place, no time).
- **A recipe file** beside or instead of the recipe link: a PDF (up to 20 MB) or a photo of the
  cookbook page. "Open recipe PDF" opens it in the browser, in a new tab.
- Both go up as soon as you choose them, apart from "Save"; replacing or removing works the same
  way. Members and family admins change them; children look.
- Files are read through addresses the app hands only to signed-in members; each works for half a
  day and names exactly one file of one family. A PDF opens under a policy that lets it run or load
  nothing. A deleted dish keeps its files for the trash.
- **Operators:** uploaded files live in a new volume, `files_data` at `/data/files`, or on a disk of
  your choice with `FILES_DATA` (writable for UID 1001). Back it up after the database with the new
  `backup-files.sh` and restore it with `restore-files.sh` (README, "Backup & restore"). Files no
  row names any more are removed a day later. Removing a family for good removes its files too.
  The privacy policy template has a paragraph on pictures and files.

**Upgrading from 0.3.0-slice.3:** migration 013 runs on start and adds the `files` table. Take the
new `docker-compose.yml`: without the volume the read-only container has nowhere to write, and the
app stops at start and says so.

## 0.3.0-slice.3 — 2026-12-18

Dishes — the heart of the app.

- **Dishes** are cards now: search by name **or ingredient** ("leek" finds every dish with leek),
  filter by tags, preparation time, rating, how well the children take it, frequency and "only
  what suits this month", and sort by name, rating or newest. Search and filters stay in the
  address, so going back from a dish finds the list as you left it.
- **A dish's page** shows everything at a glance: rating, children, frequency, preparation time,
  servings, preferred months and weekdays, tags, a short description, the link to the recipe, the
  ingredients and the method. **Edit** turns the same page into the form; leaving it with unsaved
  changes asks first.
- **Ingredient lines:** amount (also "1/2" or "1,5") and unit are optional, for "salt to taste";
  a note per line ("finely chopped"); lines move up and down. Choosing an ingredient brings its
  default unit; a new one can be created right there (it goes to "other"). A line keeps an
  ingredient deleted from the catalogue, marked as such, but no dish can take it on anew.
- **Tags** are your own words, created as you type them; one no dish uses any more disappears.
- Adding a dish asks only for its name, then opens its form. Deleting moves it out of the list; the
  trash to bring it back comes with a later preview. Members and family admins change dishes;
  children look only.
- Pictures and recipe PDFs come with the next preview; the preferred meal (lunch, dinner …) comes
  with the meal slots of 0.4.0.

**Upgrading from 0.3.0-slice.2:** migration 012 runs on start and adds the dish tables.

## 0.3.0-slice.2 — 2026-12-18

The ingredient catalogue and its categories — what dishes will be made of.

- **Dishes** now has three tabs: the dishes (still empty until the next preview), **ingredients**
  and **categories**.
- **Categories** order the shopping list the way you walk through your shop. Every family starts
  with thirteen (fruit & vegetables, bread, dairy & eggs, meat & fish, frozen, pasta & rice, tins &
  jars, baking, spices & oil, drinks, household, toiletries, other), shown in each member's
  language until someone renames one. Each has a colour and an icon; move them up and down with
  buttons (keyboard included), rename, recolour, add your own, delete. **Other** is always there:
  it keeps its name and takes the ingredients of a deleted category.
- **Ingredients:** a name, a category and an optional default unit (g, kg, ml, l, tsp, tbsp,
  piece, pinch, bunch, clove, slice, can, jar, pack, cup), listed by category with a search. A
  deleted ingredient can no longer be chosen; dishes that have it will keep it, and its name is
  free again.
- Members and family admins change the catalogue; children look only. Each family's catalogue is
  its own, kept apart by the database itself (row-level security).

**Upgrading from 0.3.0-slice.1:** migration 011 runs on start and gives every existing family the
default categories.

## 0.3.0-slice.1 — 2026-12-18

The first preview of 0.3.0 (dishes): every family has a language of its own.

- **Family language:** German or English. Members whose profile says "like this device" and who
  have not picked a language on their device see the app in it; the family's sign-in page starts in
  it too, and an invitation page in the language the inviter chose for that person. Mails to
  members without a language of their own follow it as well.
- Whoever **registers** a family sets its language; the **server admin** chooses it when creating
  a family (the first family admin's invitation follows it) and can change it on the family's page;
  the **family admin** changes it on `/family`, next to the theme. Invitations there start in it.

**Upgrading from 0.2.0:** migration 010 runs on start; existing families get German.

## 0.2.0 — 2026-12-18

Families and sign-in, released as the nine previews below: a server admin sets up the instance and
its families, and families sign in and look after their members. There is nothing to plan or cook
yet — dishes come with 0.3.0.

- **Server admins sign in with passkeys** at `/admin/`, never by mail. The first one is created
  from the host (`admin-create.sh`); further admins are invited on the admins page; a lost passkey
  is replaced with a one-time link from `admin-recover.sh`. `PUBLIC_URL` is required: passkeys are
  bound to its host name.
- **Families:** the server admin creates, renames, locks, deletes, restores and finally removes
  them, invites each family's first family admin (by mail, and the link shown once for an instance
  without mail), and can pick a default family for `/`. The admin sees who a family is, never what
  it plans or cooks.
- **Family members sign in** at `/f/<slug>/login` with a passkey, a six-digit code by mail, or the
  link in that mail. The page tells nobody who belongs to a family. After accepting an invitation
  the app offers a passkey once.
- **Family admins look after their family** on `/family`: invite with a role, change roles,
  disable, enable, remove — never themselves — and choose one of three colour themes, which already
  shows on the family's login page. Everyone keeps a **profile** with name, language and passkeys.
- **Signed-in devices:** everyone sees the devices they are signed in on and signs out one or all
  others; signing out, disabling and a stolen token take effect with the next request.
- **Self-registration** of families at `/register`, off by default; offered only with working mail
  and a privacy policy, with a daily limit and the server admins told of each new family.
- **Mail:** an SMTP account on the settings page, TLS (465) or STARTTLS (587) only, a test mail
  with the server's answer, every mail to one recipient with a plain-text part, links from
  `PUBLIC_URL` only. Secrets are stored encrypted with `CONFIG_ENCRYPTION_KEY`, now required.
- **Imprint and privacy policy** per language, as Markdown or a link, public at `/impressum` and
  `/datenschutz` and linked in the footer; a template for the privacy policy; the admin area points
  out what is missing.
- **Behind a reverse proxy:** `TRUST_PROXY` trusts proxies by address or network only, never by hop
  count, and works out of the box for a proxy on the same host (fixed compose subnet
  `172.30.247.0/24`). `DB_DATA` puts the database on a host path of your choice.

**Upgrading from 0.1.0:**

- Set `CONFIG_ENCRYPTION_KEY` (`openssl rand -base64 32`, keep it with your backups) and
  `PUBLIC_URL` (the bare address, e.g. `https://sevenbowls.example`) in `.env` first; the app does
  not start without them.
- A hop count such as `TRUST_PROXY=1` now stops the start: remove the line or set your proxy's
  address or network.
- The compose network moves to a fixed subnet: run `docker compose down` and `docker compose up -d`
  once. Your data stays in its volume; migrations 003–009 run on start.
- Admins created under 0.1.0 have no passkey yet: give them one with
  `docker compose exec app /app/scripts/admin-recover.sh <e-mail>`.

## 0.2.0-slice.9 — 2026-12-18

Families can register themselves, where the server admin allows it.

- **Self-registration** at `/register`, linked from the welcome page while the instance offers it:
  family name, slug (proposed from the name), your own name and address. A code by mail — and a
  link in the same mail — confirms the address; only then is the family created, with you as its
  first family admin, signed in, and offered a passkey once, as after an invitation. Until then
  nothing exists and no slug is held: whoever confirms first gets a slug two people asked for.
- **Off by default.** The server admin switches it on in the system settings. It is offered only
  while mail works and a privacy policy exists — the form links it before anything is sent — and
  the settings page names what is missing.
- **Limits:** a number of new families per day (setting, default 20, per UTC day), three codes per
  address in 15 minutes, five tries per code, and `RATE_LIMIT_REGISTRATION_MAX` requests per client
  address and hour (default 10). A hidden form field catches simple bots: they get the usual answer,
  and nothing happens. Unconfirmed requests are deleted a day after they run out.
- **The server admins hear of it:** every active server admin gets a mail per new family, with its
  name, slug and a link to it; the family list and page mark it as self-registered.
- The privacy policy template has a paragraph on registration.
- **API:** `GET /api/v1/registration`, `POST /api/v1/registration/request|verify|link`;
  `AdminFamily.origin` (`admin` or `self`); settings `registration.enabled` and
  `registration.dailyLimit`, and `hints.registrationProblems` in the settings answer. Sessions begun
  this way show the method `registration`.
- **Log events** `REGISTRATION_REQUESTED` (code made, or why not), `REGISTRATION_FAILED`,
  `FAMILY_REGISTERED` — IDs only, no addresses or names.

**Upgrade:** migration 009 adds the table `registrations` and `families.origin` (existing families
count as created by the admin); it runs on start. Nothing changes until an admin switches
self-registration on.

**Fixes:**

- **Icons in the admin area keep their size.** FontAwesome inserted its CSS as a `<style>` element,
  which the admin area's Content-Security-Policy blocks (it allows no inline styles), so in the
  image every icon grew to fill its box — the plus on "Create family" as tall as the button. The
  CSS now comes bundled as a file; the development server, without that policy, never showed it.

## 0.2.0-slice.8 — 2026-12-18

See and sign out the devices you are signed in on.

- **Signed-in devices** on the profile page, and for server admins on their account page: each
  device with a short name from its browser (“Firefox · Android”), when it signed in, when it was
  last active and how (code, mail link, passkey, invitation, setup or recovery link); this device is
  marked. Sign out any other device, or all others at once. Only that short name is stored, no IP
  address.
- **Signing out takes effect at once.** A device that was signed out, a disabled member and a
  stolen refresh token lose access with their next request, not when their access token runs out
  (up to 15 minutes in the family app). The check rides on the user lookup every request already
  makes.
- A device whose session ends while it is in use — signed out elsewhere, disabled, run out — goes to
  the sign-in at its next step, and back to the same page after signing in.
- A device signed out on purpose that tries its old refresh token is simply refused; only a
  _rotated_ token shown again counts as stolen and ends every session of the user.
- **API:** `GET /api/v1/sessions`, `DELETE /api/v1/sessions/:id`, `POST
/api/v1/sessions/revoke-others`, and the same under `/admin/api/v1` (`admin.users`). Access
  tokens carry the session as `sid`.
- **Log event** `AUTH_SESSION_REVOKED` (audience, user, session or `others`, count).

**Upgrade:** migration 008 extends `refresh_tokens`; it runs on start. Existing sessions stay signed
in and show as “Unknown device”. An access token issued before the upgrade has no `sid` and is
refused once; the app refreshes it without the user noticing.

## 0.2.0-slice.7 — 2026-12-18

Family admins look after their own family; everyone keeps their own profile; a family chooses its
colours.

- **Members** on the family page `/family` (family admins only): invite someone with any family
  role — family admin, member or child — and the language of the invitation; the mail names who
  invites, and the link is shown once to hand over when no mail goes out. Change a role (it takes
  effect with the next request), disable a member (signed out everywhere at once, open sign-in
  codes burnt), enable them again, or remove them: the account goes for good, with its passkeys
  and sessions, and the address can be invited again. Open invitations can be sent again or
  withdrawn, and their role changed before they are accepted. Nobody acts on themselves, so a
  family always keeps an active family admin. People of another family are out of reach.
- **The family's look:** three colour themes, paprika & sage (default), terracotta & cream and olive
  grove, chosen on the family page and saved at once. It applies to every member and already on the
  family's login and invitation pages; the welcome page, legal pages without a session and the
  admin area keep the default.
- **Profile:** your name, and your language — German, English, or “like this device”. The
  profile language goes ahead of the device and the browser on every device you sign in on, and
  your mails follow it. While signed in, the language switch in the footer saves to the profile
  too.
- The invitation result (mail status, the link to copy) is now one shared component of the admin
  area and the family app.
- **API:** `GET`/`POST /api/v1/family/members`, `PATCH`/`DELETE /api/v1/family/members/:id`,
  `POST /api/v1/family/members/:id/disable|enable`, `POST
/api/v1/family/invitations/:id/resend|revoke` (all `family.members`), `GET`/`PATCH
/api/v1/family/settings` (`family.settings`), `PATCH /api/v1/me`. The session, the public family
  lookups and the invitation info carry the family's `theme`. New error codes `member_self` and
  `member_state`.
- **Log events** `FAMILY_MEMBER_INVITED`, `FAMILY_MEMBER_INVITATION_REVOKED`,
  `FAMILY_MEMBER_ROLE_CHANGED`, `FAMILY_MEMBER_STATUS_CHANGED`, `FAMILY_MEMBER_REMOVED`,
  `FAMILY_SETTINGS_CHANGED` and `FAMILY_PROFILE_CHANGED` (IDs and field names only).

**Fixes:**

- **A second API start no longer breaks the running one.** The API now takes its port before it
  gives the app role a new password; while it starts it answers `503` (maintenance). A second
  instance — a forgotten `dev:up`, a watcher restarting — stops at once with “Port … is in use” and
  changes nothing. Before, it set a new password first and only then failed on the port, and the
  running API answered every request with `500`.
- **The login and invitation pages tell “not reachable” from “not found”.** A server error or no
  network no longer reads as “family not found” or “invitation not valid”; the page says it
  cannot reach Sevenbowls and offers to try again.

**Upgrade:** migration 007 adds `families.theme` (default `paprika`); it runs on start.

## 0.2.0-slice.6 — 2026-12-18

Family members sign in: with a code by mail, with the link in that mail, or with a passkey.

- **The login page** `/f/<slug>/login` now signs in. A passkey asks for no address; only a member
  of that family gets in — a passkey of another family, or of a server admin, fails like any other.
  Or ask for a **code by mail**: six digits, valid for 10 minutes, five tries; the same mail holds a
  link that signs in straight away. Asking for a code answers the same for every address, so the
  page tells nobody who belongs to a family. At most three codes per address in 15 minutes. Without
  mail on the instance, the page offers the passkey only.
- **Accepting an invitation** at `/f/<slug>/invite` activates the account and signs in; the family
  comes from the link, so it still works after the slug changed. Right after, the page offers once
  to create a passkey.
- **The app needs a session.** Without one it leads to the login page of the family this device
  signed in to last, else of the default family, else to a short welcome page that asks for the
  family's link — and back to the page asked for after signing in. The navigation shows only the
  areas the member's role may read.
- **Profile** `/profile`, behind the round button with your initials (top right on a phone, at the
  foot of the sidebar on a wide screen): your passkeys — add, rename, remove — and signing out. The
  last passkey may go too, as long as the instance can mail a code.
- Sign-in pages share one quiet, centred frame with the language switch and the legal links.
- The sign-in steps of families count under the auth rate limit; refreshing a session only under
  the global one, since a household shares an address and every reload is a refresh.
- **Log events** `FAMILY_LOGIN_CODE_REQUESTED` (sent, or why not), `FAMILY_SIGNED_IN` (with the
  method), `FAMILY_SIGN_IN_FAILED` (with the reason), `FAMILY_INVITATION_ACCEPTED`,
  `FAMILY_PASSKEY_ADDED`, `FAMILY_PASSKEY_RENAMED` and `FAMILY_PASSKEY_REMOVED` (IDs only).

## 0.2.0-slice.5 — 2026-12-18

Server admins sign in with passkeys.

- **Sign in with a passkey** at `/admin/`: one button, no address — the browser offers the passkeys
  it keeps for the instance. Passkeys must verify their user (PIN, fingerprint, face); the sign-in
  never says which part of a failed attempt was wrong. Admins never sign in by mail.
- **The sign-in page** stands on its own: centred, the logo and "Server-Verwaltung" above a card with
  the heading and the button, the language switch below. Nothing of the admin area — navigation,
  version — shows before signing in.
- **The setup link** of `admin-create.sh` now leads to creating the first passkey, and signs the new
  admin in. It uses the same quiet page; what a passkey is sits behind a question mark.
- **Language switch:** both front ends switch language with a two-part pill (flag and code per
  language) instead of a select list.
- **Account page:** list, add, rename and remove your passkeys — the last one stays — and sign out.
- **Recovery from the host:** `docker compose exec app /app/scripts/admin-recover.sh <e-mail>`
  prints a one-time link (60 minutes). Opening it removes every earlier passkey of that admin and
  ends all of their sessions; the new passkey is the only one.
- **Admins page:** invite further server admins (by mail, and the link shown once, valid for 24
  hours), send the link again, withdraw an invitation, disable and enable an admin — never yourself,
  so one active admin always remains. Disabling ends the admin's sessions at once.
- **`PUBLIC_URL` is now required** and must be the bare address of the instance
  (`https://sevenbowls.example`): passkeys are bound to its host name. Changing the domain later
  makes every passkey useless; admins then need a recovery link.
- The strict rate limit of the admin area now covers the sign-in and the setup links; refreshing a
  session counts under the ordinary limit, so reloading the page cannot lock an admin out.
- Passkeys are verified with `@simplewebauthn/server`; the instance asks for no attestation and
  accepts no certificate chain, so verifying a passkey never makes the server fetch anything.
- **Log events** `ADMIN_RECOVERY_LINK_CREATED`, `ADMIN_SETUP_COMPLETED`, `ADMIN_SIGNED_IN`,
  `ADMIN_SIGN_IN_FAILED` (with the reason), `ADMIN_PASSKEY_ADDED`, `ADMIN_PASSKEY_RENAMED`,
  `ADMIN_PASSKEY_REMOVED`, `ADMIN_INVITED` and `ADMIN_STATUS_CHANGED` (IDs only).

**Upgrade note:** set `PUBLIC_URL` in `.env` before updating; the app does not start without it.

## 0.2.0-slice.4 — 2026-12-17

The server admin manages the families of the instance on the new families page.

- **Create a family** with a name and a slug — its sign-in page will be `/f/<slug>/login` — and
  invite its first family admin in the same step. The slug is proposed from the name; a few slugs
  are reserved.
- **Invitations go out by mail, and the link is shown once** in the admin area, so a home-lab
  instance without mail can hand it over by hand. Links are valid for 7 days and work once; only a
  hash is stored. Send again (the old link stops working) or withdraw. Accepting an invitation
  arrives with sign-in in a later preview.
- **Lock, delete, restore.** Locking or deleting signs everyone of the family out at once. A
  deleted family keeps its slug and its data until it is **removed for good**, which asks for the
  slug to be typed in and leaves nothing behind.
- **Rename** a family or give it a new slug; the page warns that old links stop working.
- **Default family** for an instance with a single family: `/` leads straight to its sign-in page.
  Deleting the family clears it.
- The admin sees a family's name, slug, status and people — never what it plans or cooks.
- Every family page before sign-in (`/f/<slug>/login`, `/f/<slug>/invite`) names its family, or
  says there is none at that address. Signing in follows in a later preview.
- **Log events** `ADMIN_FAMILY_CREATED`, `ADMIN_FAMILY_CHANGED`, `ADMIN_FAMILY_STATUS_CHANGED`,
  `ADMIN_FAMILY_PURGED`, `ADMIN_DEFAULT_FAMILY_SET`, `ADMIN_INVITATION_CREATED` and
  `ADMIN_INVITATION_REVOKED` (IDs only).

## 0.2.0-slice.3 — 2026-12-17

An instance can carry an imprint and a privacy policy, as German law asks of a public one.

- **Kept on the settings page**, per language: Markdown, or a link to a page of your own. A
  preview shows the text as visitors will see it.
- **Public without sign-in** at `/impressum` and `/datenschutz`, linked from the footer of every
  page — only when set, so a home-lab instance shows no empty links. A missing language falls back
  to the other; a page kept elsewhere is linked there directly.
- **Privacy policy template** (German and English) listing what Sevenbowls processes. It is not
  binding and not legal advice; fill in the placeholders.
- **The admin area points out** which of the two pages is still missing.
- Markdown is shown without raw HTML and images, with links only to http(s), mail and this site;
  the Content-Security-Policy is unchanged.

## 0.2.0-slice.2 — 2026-12-17

The instance can send mail: the server admin sets up an SMTP account on the new settings page and
checks it with a test mail.

- **Settings page** at `/admin/settings` with a mail section: server, TLS (465) or STARTTLS (587),
  user, password, sender. The page says what is still missing, and warns when the sender differs
  from the SMTP account.
- **Encrypted connections only.** STARTTLS requires TLS: a server that does not offer it gets no
  mail rather than one in plain text.
- **Every mail goes to one recipient** and carries a plain-text part next to the HTML. Links in
  mails come from `PUBLIC_URL` only, never from the request.
- **Test mail to your own address**, with the mail server's answer on the page — also when it
  refuses. The last mail's outcome stays visible.
- **Secrets are stored encrypted** with `CONFIG_ENCRYPTION_KEY` and never shown again; a password
  that no longer decrypts (key changed) is reported, not used.
- **Log events** `ADMIN_SETTINGS_CHANGED` (keys, never values), `MAIL_SENT`, `MAIL_SEND_FAILED`
  and `MAIL_NOT_CONFIGURED` (user IDs, never addresses).
- Signing in to the admin area arrives with passkeys in a later preview; until then the page shows
  that you are not signed in.
- **Upgrading:** set `CONFIG_ENCRYPTION_KEY` in `.env` **before** pulling this version
  (`openssl rand -base64 32`), or the app will not start. Keep it with your backups.

## 0.2.0-slice.1 — 2026-12-17

The app now believes a forwarded client address only from your own reverse proxy, and the
database can live on a disk of your choice.

- **`TRUST_PROXY` lists trusted proxies by address or network** (`loopback`, IPv4/IPv6 addresses
  and CIDRs, or `none`). From any other sender, `X-Forwarded-For` is ignored, so it can neither
  open the admin area's `ADMIN_ALLOWED_NETWORKS` nor slip past the rate limits. Of a longer header
  only the address your proxy appended counts. The app logs the list on start.
- **Works out of the box behind a proxy on the same host:** the compose network gets a fixed
  subnet, `172.30.247.0/24`, and the default trusts its gateway, the address such a proxy reaches
  the app from. `NETWORK_SUBNET` and `NETWORK_GATEWAY` move it if it collides with a network of
  yours. A proxy in a container (e.g. Traefik) is set by its address or network — see "Behind a
  reverse proxy" in the README.
- **`DB_DATA`** puts the database on an absolute host path instead of the Docker volume `db_data`,
  e.g. on an encrypted data disk. `backup.sh` stays the way to back it up.
- **Upgrading from 0.1.0:**
  - A hop count such as `TRUST_PROXY=1` now stops the start with a message. Remove the line, or
    set the address or network of your proxy.
  - The network changes to a fixed subnet, so recreate it once with `docker compose down` and
    `docker compose up -d`. Your data stays in its volume.

## 0.1.0 — 2026-12-17

The foundation, released as the six previews below: everything later features stand on, but
nothing to use yet. There is no way to sign in until 0.2.0, so this release is for trying the
setup, not for a family's data.

- **One image, one database:** `docker compose up -d` starts the app
  (`ghcr.io/magicoizo/sevenbowls`) and PostgreSQL 18. The app is bound to `127.0.0.1` behind a
  reverse proxy, runs with a read-only file system, without capabilities and with memory and CPU
  limits; the database is not reachable from outside. Pin a version with `SEVENBOWLS_VERSION`.
- **Families are kept apart by the database itself** with PostgreSQL row-level security; the app
  serves requests with a role of its own that sees only the family a request belongs to. The
  schema updates itself on start.
- **Backup and restore while the app runs** (`backup.sh`, `restore.sh`), and a maintenance mode
  (`maintenance.sh`) — see "Backup & restore" in the README.
- **Roles and sessions:** family admin, member, child and server admin; sessions on a phone last
  90 days of not being used, admin sessions 8 hours. A reused stolen session token ends every
  session of that person. An audit trail logs IDs, never content; rate limits on the whole API.
- **The admin area is fenced off** under `/admin/`: its own app, sign-in, tokens and cookies.
  `ADMIN_ALLOWED_NETWORKS` limits it to your networks, `ADMIN_ENABLED=false` switches it off, and
  paths such as `/administrator` answer `404`. The first server admin is created from the host:
  `docker compose exec app /app/scripts/admin-create.sh <e-mail>`.
- **A warm, kitchen-like look** with the bowl logo, three colour themes in light and dark, every
  colour measured against WCAG AA on each build, visible focus everywhere.
- **The app's frame:** week plan, dishes, shopping list, fridge and family as still-empty areas,
  with a bottom bar on phones and a sidebar on wide screens, in German and English, installable as
  an app (PWA).
- **Security headers** with a strict Content-Security-Policy on every answer;
  `GET /api/v1/version` doubles as the health check.
- **Not yet:** `TRUST_PROXY` counts proxy hops only. Keep the app behind your reverse proxy, as
  the compose file does, and do not publish its port directly; 0.2.0 accepts a list of trusted
  proxy networks instead.

## 0.1.0-slice.6 — 2026-12-17

The app gets its frame: the five areas are there, still empty, in German and English, and
Sevenbowls can be installed on a phone like an app.

- **Navigation:** week plan (the start page), dishes, shopping list, fridge and family. On a phone
  it is a bar at the bottom edge, on a wide screen a sidebar. Each area says which feature will
  fill it.
- **German and English:** the language follows the browser, and a switch in the footer keeps a
  different choice on this device. The footer also shows the running version.
- **Installable:** a web app manifest, icons and a service worker that keeps the app's frame
  available, the groundwork for the offline shopping list.
- **Admin area as its own app** under `/admin/`, with its own pages (families, settings, the
  setup link — all still empty). The family app's files contain no admin code and do not even
  mention the admin area; the build checks that.
- Paths that only start with `/admin`, such as `/administrator`, now answer `404` instead of the
  family app.

## 0.1.0-slice.5 — 2026-12-17

Who may do what, and how a session works. There is still no way to sign in — passkeys and mail
codes come with the next feature — but every later screen stands on this.

- **Four roles:** family admin, member, child, and the server admin. A child can read dishes and
  the plan, tick off the shopping list and add to it, but change or delete nothing. A member can
  do everything with dishes, plan and lists. The family admin also manages members, settings and
  the trash. The server admin manages the instance and sees no family's data; the database itself
  refuses to give a server admin a family role, or a family member an admin right.
- **Sessions** stay alive on a phone for 90 days of not being used; an admin session ends after
  8 hours, whatever happens. A stolen session token that is used after the real one ends every
  session of that person.
- **The admin area is fenced off** under `/admin/`: its own sign-in, its own tokens and cookies,
  invalid in the family app and the other way round. `ADMIN_ALLOWED_NETWORKS` limits it to your
  networks and `ADMIN_ENABLED=false` switches it off; both answer `404`. See "Admin area" in the
  README.
- **The first server admin** is created from the host with
  `docker compose exec app /app/scripts/admin-create.sh <e-mail>`, which prints a one-time setup
  link (used once passkeys arrive).
- **Audit trail:** sign-outs, refused requests, stolen-token alarms, admin setup links and blocked
  admin access are logged as one greppable line each, with IDs and never content.
- **Rate limits** on the whole API, stricter on the session endpoints, strictest for admins.
- New settings in `.env`: `TRUST_PROXY`, `ADMIN_ENABLED`, `ADMIN_ALLOWED_NETWORKS`, `PUBLIC_URL`.
- Error answers now have one shape everywhere: `{ "error": { "code", "message" } }` — including
  maintenance mode, which used to answer `{ "error": "maintenance" }`.

## 0.1.0-slice.4 — 2026-12-17

The app now works with its database. Nothing new to see on screen yet; this preview lays the ground
every family's data will stand on.

- **Families are kept apart by the database itself.** Each family's rows are fenced off with
  PostgreSQL row-level security. The app serves requests with a role of its own that sees only the
  family a request belongs to, and nothing at all without one. The app creates that role itself and
  gives it a new random password on every start: there is still only one database password in
  `.env`.
- **The schema updates itself** on start. A second container starting at the same moment waits
  instead of migrating twice.
- **Backup and restore while the app runs:** `backup.sh` writes a consistent snapshot as plain SQL
  to standard output, ready for borg or for gzip and age. `restore.sh` swaps the whole database in
  one transaction, refuses a truncated or still-compressed file, and brings an older backup up to
  date. See "Backup & restore" in the README.
- **Maintenance mode:** while a restore runs, or when switched on with `maintenance.sh`, the API
  answers `503` and the health check stays green.
- The image now includes the PostgreSQL 18 client tools, which the backup scripts need.

## 0.1.0-slice.3 — 2026-12-17

Hestia is now **Sevenbowls** — seven bowls for the seven days of a week. The old name's domain
belongs to someone else, and the project changes its name now, before it holds any data.

- **New image name:** `ghcr.io/magicoizo/sevenbowls`. The earlier previews stay at
  `ghcr.io/magicoizo/hestia`.
- **Renamed settings:** pin a version with `SEVENBOWLS_VERSION` (was `HESTIA_VERSION`); the database
  user and name default to `sevenbowls`; the containers are called `sevenbowls` and `sevenbowls-db`.
- The app shows the new name in its title, its wordmark and its version answer.

## 0.1.0-slice.2 — 2026-12-17

The second preview on the way to 0.1.0: the look of Hestia and the design system every screen
will be built from. The start page is the only screen so far; it now wears the new design.

- **A warm, kitchen-like look** with its own logo — a bowl with two leaves — set in Lora for
  headings and Nunito Sans for text. Both fonts are served by the app itself; no page asks a font
  service for anything.
- **Three colour themes** — Paprika & Salbei (the default), Terrakotta & Creme and Olivgarten — each
  in a light and a dark version that follows the device's setting. Choosing a theme per family
  follows with the family settings.
- **Accessible by measurement:** every text and control colour reaches WCAG AA in every theme and
  mode, checked by a test on every build; focus is visible everywhere; nothing is said by colour
  alone.
- **Base components** for the screens to come: buttons, text fields, switches, badges, dialogs, a
  searchable choice that can create a missing entry on the spot, dish cards and shopping-list rows
  with large touch targets.

## 0.1.0-slice.1 — 2026-12-17

The first preview on the way to 0.1.0 (the foundation): the project skeleton. Nothing to use yet.

- **One image, one database:** `docker compose up -d` starts the app and a PostgreSQL 18 database.
  The app is bound to `127.0.0.1` behind a reverse proxy, runs with a read-only file system, without
  capabilities and with memory and CPU limits; the database is not reachable from outside.
- **`GET /api/v1/version`** answers name, version and environment, and doubles as the container
  health check. The start page shows it.
- **Security headers** on every answer, with a strict Content-Security-Policy.
- **Versioning and releases** as in the plan: previews per slice, a minor per feature; the version
  is checked in CI, before a tag leaves the machine, and before an image may become `:latest`.
