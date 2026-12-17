/**
 * Checks the two front-end builds after `npm run build` (Notes/sevenbowls-plan.md
 * §2.5.1, invariant I-5): the family app's files must not contain admin code
 * or even name the admin area — if the proxy blocks /admin/, the public pages
 * should not reveal that it exists — and the admin build must exist and carry
 * its marker, which proves the search would find a leak.
 *
 * The family build fails earlier already when a src/admin/ module is bundled
 * (vite.config.ts, forbidAdminModules); this looks at what is actually
 * shipped, including the service worker and the manifest.
 *
 * Run by Node directly (type stripping), so only erasable TypeScript here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Written into the DOM by src/admin/main.ts (src/admin/bundle-marker.ts). */
export const ADMIN_BUNDLE_MARKER = 'sevenbowls-admin-bundle';

/** Strings no file of the family build may contain. */
export const FORBIDDEN_IN_FAMILY = [ADMIN_BUNDLE_MARKER, '/admin'];

/** Every file below a directory, as paths relative to it. */
function filesBelow(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/** The problems found in a `dist` directory; empty when both builds are as they should be. */
export function checkBundles(distDir: string): string[] {
  const problems: string[] = [];
  const adminDir = join(distDir, 'admin');
  if (!existsSync(join(distDir, 'index.html'))) problems.push('the family build is missing');
  if (!existsSync(join(adminDir, 'index.html'))) problems.push('the admin build is missing');
  if (problems.length > 0) return problems;

  for (const file of filesBelow(distDir)) {
    if (file.startsWith(`admin${sep}`)) continue;
    const content = readFileSync(join(distDir, file), 'latin1');
    for (const needle of FORBIDDEN_IN_FAMILY) {
      if (content.includes(needle)) problems.push(`family file ${file} contains "${needle}"`);
    }
  }

  const adminHasMarker = filesBelow(adminDir).some((file) =>
    readFileSync(join(adminDir, file), 'latin1').includes(ADMIN_BUNDLE_MARKER),
  );
  if (!adminHasMarker) {
    problems.push(
      `no admin file contains "${ADMIN_BUNDLE_MARKER}" — the check could not see a leak`,
    );
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const distDir = fileURLToPath(new URL('../dist', import.meta.url));
  const problems = checkBundles(distDir);
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-bundles: ${problem}`);
    process.exit(1);
  }
  console.log('check-bundles: the family build contains no admin code');
}
