import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRODUCT_NAME } from '@sevenbowls/shared';

import { createApp } from './app.js';
import { createSigningKeys } from './auth/tokens.js';
import { loadConfig, type DatabaseConfig } from './config/env.js';
import { provisionAppRole } from './db/app-role.js';
import { runMigrations } from './db/migrate.js';
import { createPool, ownerCredentials, waitForDatabase, type Pool } from './db/pool.js';
import { createFileSigner } from './files/signing.js';
import { sweepFiles } from './files/service.js';
import { checkWritableDirectory, createDirectoryStore } from './files/store.js';
import { createLiveHub } from './live/hub.js';
import { listenFirst } from './lib/listen-first.js';
import { runRetention } from './retention/sweep.js';

/**
 * Brings the database up to date as its owner, then hands the API a pool that
 * signs in as the app role — the one row-level security applies to
 * (Notes/sevenbowls-plan.md §2.4).
 *
 * The app role's password is new on every start and lives only in this
 * process: nothing to put in .env, nothing to leak from it. The owner pool is
 * closed before the first request, so no request path holds a connection that
 * could step around the policies.
 */
async function openAppPool(config: DatabaseConfig): Promise<Pool> {
  const ownerPool = createPool(config, ownerCredentials(config));
  const appPassword = randomBytes(32).toString('base64url');
  try {
    await waitForDatabase(ownerPool);
    await runMigrations(ownerPool);
    await provisionAppRole(ownerPool, config.appUser, appPassword);
  } finally {
    await ownerPool.end();
  }
  const appPool = createPool(config, { user: config.appUser, password: appPassword });
  await appPool.query('SELECT 1');
  return appPool;
}

async function main(): Promise<void> {
  const config = loadConfig();
  // The port first: a second API must stop before it gives the app role a
  // new password (lib/listen-first.ts).
  const { server, serve } = await listenFirst(config.port);
  await checkWritableDirectory(config.filesDir);
  const pool = await openAppPool(config.database);
  // In memory only, new on every start (auth/tokens.ts): a restart costs
  // each client one refresh, and there is no secret to configure or leak.
  const keys = createSigningKeys();
  // The same, for the signed addresses of files (files/signing.ts).
  const files = { store: createDirectoryStore(config.filesDir), signer: createFileSigner() };

  const live = createLiveHub();

  // The built SPA sits next to the compiled API in the production image
  // (/app/apps/web/dist). Absent in dev, where Vite serves it.
  const here = dirname(fileURLToPath(import.meta.url));
  const webRoot = process.env.WEB_ROOT ?? join(here, '..', '..', 'web', 'dist');

  serve(
    createApp({
      webRoot,
      maintenanceFile: config.maintenanceFile,
      api: { pool, config, keys, files, live },
    }),
  );
  // In the background, at the start and once a day: first what the
  // retention lets go (retention/sweep.ts, Slice 30), then files no row
  // names any more (files/service.ts).
  const daily = async (): Promise<void> => {
    try {
      const done = await runRetention({
        pool,
        store: files.store,
        live,
        maintenanceFile: config.maintenanceFile,
      });
      if (done.dishes + done.ingredients > 0) {
        console.log(
          `Retention removed ${String(done.dishes)} dish(es) and ${String(done.ingredients)} ingredient(s) from the trash of ${String(done.trashFamilies)} family(ies)`,
        );
      }
      if (done.families > 0) {
        console.log(`Retention removed ${String(done.families)} deleted family(ies)`);
      }
    } catch (error) {
      console.error('Retention run failed:', error);
    }
    try {
      const removed = await sweepFiles(pool, files.store);
      if (removed > 0) console.log(`Removed ${String(removed)} unreferenced file(s)`);
    } catch (error) {
      console.error('File sweep failed:', error);
    }
  };
  void daily();
  setInterval(() => void daily(), 24 * 60 * 60 * 1000).unref();
  console.log(`${PRODUCT_NAME} API listening on port ${String(config.port)}`);
  console.log(`Trusting X-Forwarded-For from: ${config.trustProxy.entries.join(', ')}`);
  const { enabled, allowedNetworks } = config.admin;
  // With ADMIN_URL the line names the admin host, the one place it answers.
  const area = config.adminHost === null ? '/admin/' : `${config.adminUrl}/admin/`;
  console.log(
    !enabled
      ? `Admin area ${area} is switched off (ADMIN_ENABLED=false)`
      : allowedNetworks
        ? `Admin area ${area} open to: ${allowedNetworks.entries.join(', ')}`
        : `Admin area ${area} open to every address; restrict it at the proxy or with ADMIN_ALLOWED_NETWORKS`,
  );

  // docker stop sends SIGTERM; close the listener so open requests can finish,
  // then the pool.
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      server.close(() => {
        pool.end().finally(() => process.exit(0));
      });
      // Open streams never finish by themselves; the devices connect again.
      live.close();
    });
  }
}

main().catch((error: unknown) => {
  console.error('Start failed:', error);
  process.exit(1);
});
