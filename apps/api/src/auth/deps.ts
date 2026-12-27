import type { AppConfig } from '../config/env.js';
import type { Pool } from '../db/pool.js';
import type { GuardedFetch } from '../lib/guarded-fetch.js';
import type { SafeFetch } from '../lib/safe-fetch.js';
import type { ConnectionTestDeps } from '../oidc/connection-test.js';
import type { OidcLibrary, ProviderCache } from '../oidc/flow.js';
import type { ExportSigner } from '../export/signing.js';
import type { FileServices } from '../files/service.js';
import type { LiveHub } from '../live/hub.js';
import type { MailTransport, MailTransportOptions } from '../mail/mailer.js';
import type { SigningKeys } from './tokens.js';

/** What every API router is built from. */
export interface ApiDeps {
  /** The app-role pool: under row-level security. */
  pool: Pool;
  config: AppConfig;
  keys: SigningKeys;
  /** Replaces the SMTP transport; for tests, which must not open a socket. */
  mailTransport?: (options: MailTransportOptions) => MailTransport;
  /** Store and signer for files (Slice 13); built from the config when left out. */
  files?: FileServices;
  /** Signs the download links of a family's export (Slice 31); one per deps when left out. */
  exportSigner?: ExportSigner;
  /** The live channel (Slice 20); one per router when left out. */
  live?: LiveHub;
  /** Replaces the streams' heartbeat; for tests, which cannot wait for it. */
  liveHeartbeatMs?: number;
  /** Replaces the guarded fetch of the recipe import; for tests, whose pages are on loopback. */
  fetchRemote?: SafeFetch;
  /**
   * Replaces openid-client's discovery and code exchange and the guarded
   * fetch of the sign-in providers (Slices 23, 24); for tests, which reach no
   * provider. `familyFetch` replaces the fetch of a family's own provider
   * (Slice 27), by whether private networks are open to it.
   */
  oidc?: Partial<
    ConnectionTestDeps & OidcLibrary & { familyFetch: (allowPrivate: boolean) => GuardedFetch }
  >;
  /**
   * The providers' discovery cache, shared by the admin and the family
   * router (oidc/providers.ts); app.ts fills it in, one per router when left out.
   */
  oidcProviders?: ProviderCache;
}
