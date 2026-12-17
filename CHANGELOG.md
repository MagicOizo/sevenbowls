# Changelog

Each released version has its own section here; the release workflow publishes the matching section
as the body of the GitHub release. Entries are written in English, like everything else that leaves
the repository. Version numbers follow the rules in `Notes/sevenbowls-plan.md` §2.11: a minor per
finished feature, a patch for a hotfix, and `X.Y.Z-slice.N` for a preview while a feature is being
built.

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
