# Changelog

Each released version has its own section here; the release workflow publishes the matching section
as the body of the GitHub release. Entries are written in English, like everything else that leaves
the repository. Version numbers follow the rules in `Notes/hestia-plan.md` §2.11: a minor per
finished feature, a patch for a hotfix, and `X.Y.Z-slice.N` for a preview while a feature is being
built.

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
