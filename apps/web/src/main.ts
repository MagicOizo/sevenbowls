import './design-system/fonts.css';
import './design-system/tokens.css';
import './design-system/global.css';

import { createPinia } from 'pinia';
import { createApp } from 'vue';

import App from './App.vue';
import { i18n } from './lib/i18n';
import { initLocale } from './lib/locale';
import { followPageTitle, router } from './router';

initLocale();
followPageTitle(router);

const app = createApp(App);
app.use(createPinia());
app.use(i18n);
app.use(router);
app.mount('#app');
