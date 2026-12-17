/**
 * A string only the admin bundle contains. The admin entry point writes it to
 * the DOM, so the bundler cannot drop it; scripts/check-bundles.ts requires it
 * in the admin build and forbids it in the family build — if a family module
 * ever pulls in the admin entry, the build fails.
 */
export const ADMIN_BUNDLE_MARKER = 'sevenbowls-admin-bundle';
