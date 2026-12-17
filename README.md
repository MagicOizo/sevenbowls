# Sevenbowls

Self-hosted web app for planning family meals: collect dishes with recipes, ingredients and photos,
build weekly plans with suggestions based on season and frequency, find ideas from what's in the
fridge, and shop together with a live, offline-capable list. Multi-tenant for hosting, light enough
for a home lab.

The name: seven bowls for the seven days of a week. Until `0.1.0-slice.2` the project was called
Hestia; those images stay at `ghcr.io/magicoizo/hestia`.

> **Status: early development.** This is the project skeleton (`0.1.0-slice.N` previews). It starts
> and answers its version, but has no features yet. Do not run it for real use. The roadmap is in
> [Notes/sevenbowls-plan.md](Notes/sevenbowls-plan.md) (in German).

## Planned features

- Families as separate tenants on one instance, with family admins, members and a child role
- Sign-in without passwords (passkeys or a one-time code by mail) or through OpenID Connect,
  configurable per family
- Dishes with recipe link or PDF, ingredients, photo, rating, child-friendliness, preferred
  season/weekday/meal and frequency
- Weekly plans with suggestions from the stored dishes
- Ad-hoc suggestions from the ingredients at hand
- Shopping lists from the plan, grouped by store section, checked off live and offline
- A server-admin area under `/admin/` that can be restricted to one network at the reverse proxy
- German and English user interface

## Running it

Sevenbowls ships as a Docker image (`ghcr.io/magicoizo/sevenbowls`) with a PostgreSQL database next to it.
A host needs only `docker-compose.yml` and a `.env`:

```bash
cp .env.example .env    # then set DB_PASSWORD
docker compose up -d
curl http://127.0.0.1:3000/api/v1/version
```

The app is bound to `127.0.0.1` and expects a reverse proxy on the same host for TLS. It updates
its database schema on start. Operating details (proxy rules, updates) follow as the features arrive.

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

Maintenance mode can also be switched by hand: `docker compose exec app /app/scripts/maintenance.sh
on|off|status`.

## Development

See [DEV.md](DEV.md). Contributions start as an issue, see [CONTRIBUTING.md](CONTRIBUTING.md).
Security reports go through [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
