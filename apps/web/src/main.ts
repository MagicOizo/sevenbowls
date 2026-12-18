// First: FontAwesome must be configured before anything loads it (lib/icons.ts).
import './lib/icons';
import './design-system/fonts.css';
import './design-system/tokens.css';
import './design-system/global.css';

import { createPinia } from 'pinia';
import { createApp } from 'vue';

import App from './App.vue';
import { followFamilyTheme } from './lib/family-theme';
import { i18n } from './lib/i18n';
import { initLocale, onLocaleChosen } from './lib/locale';
import { saveProfileLocale } from './lib/session';
import { followPageTitle, router } from './router';

initLocale();
onLocaleChosen((locale) => void saveProfileLocale(locale));
followFamilyTheme();
followPageTitle(router);

const app = createApp(App);
app.use(createPinia());
app.use(i18n);
app.use(router);
app.mount('#app');
