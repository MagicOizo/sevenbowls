// First: FontAwesome must be configured before anything loads it (lib/icons.ts).
import '../lib/icons';
import '../design-system/fonts.css';
import '../design-system/tokens.css';
import '../design-system/global.css';

import { createApp } from 'vue';

import { i18n } from '../lib/i18n';
import { initLocale } from '../lib/locale';
import AdminApp from './AdminApp.vue';
import { ADMIN_BUNDLE_MARKER } from './bundle-marker';
import { installAdminMessages } from './locale-messages';
import { adminRouter } from './router';

/*
 * The entry point of the admin area — a second Vite build, served under
 * /admin/ (Notes/sevenbowls-plan.md §2.5.1). Nothing in the family app imports
 * from src/admin/; vite.config.ts and scripts/check-bundles.ts hold that.
 */
installAdminMessages();
initLocale();

const root = document.getElementById('app');
if (root) root.dataset.bundle = ADMIN_BUNDLE_MARKER;

const app = createApp(AdminApp);
app.use(i18n);
app.use(adminRouter);
app.mount('#app');
