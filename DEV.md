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
npm run dev:up               # PostgreSQL container + API + web, with hot reload
```

Open **http://localhost:5173**. The page shows the version the API reports, which proves the SPA,
the shared package and the API reach each other. In WSL2, `localhost` forwards from Windows
automatically.

Only the database runs in Docker; the API and the web dev server run on the host. The Vite dev
server proxies `/api` and `/admin/api` to the API on `:3000`, so the browser stays on one origin as
it does in production.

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

## Design system

The tokens, fonts and base components live in `apps/web/src/design-system/` (prefix `Hs`, CSS
variables `--sb-…`). Their living reference is the style guide at
**http://localhost:5173/styleguide** — development builds only; a production build leaves the
page out. It switches between the three colour themes a family can choose from; light and dark
follow the operating system.

- **Colours** come from `tokens.css` only, never as literal values in a component. A theme sets
  every colour token in both modes.
- **Contrast:** every text and control pair is listed in `contrast.ts` and checked against
  `tokens.css` by `contrast.test.ts`; `CONTRAST.md` writes the numbers out. A new pair goes into
  both.
- **Status never by colour alone:** a ticked item, a rating or a badge also says what it means in
  words (on screen or for screen readers).
- **Accessibility:** every UI slice runs `axe-core` (see `StyleGuideView.a11y.test.ts`); jsdom
  cannot judge colours, which is what the contrast test is for.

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
