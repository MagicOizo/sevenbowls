import { PRODUCT_NAME } from '@sevenbowls/shared';
import { Router } from 'express';

import { readAppVersion, readEnvironment } from '../lib/app-version.js';

export const versionRouter = Router();

versionRouter.get('/version', (_req, res) => {
  // Public on purpose: the container health check calls it, and the SPA shows
  // the version before anyone has signed in.
  res.json({ name: PRODUCT_NAME, version: readAppVersion(), environment: readEnvironment() });
});
