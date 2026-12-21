<script setup lang="ts">
import { OIDC_ERROR_PARAM } from '@sevenbowls/shared';
import { onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import { oidcLoginFailureKey } from '../lib/oidc-login-text';
import { fetchRegistrationAvailable } from '../lib/registration';
import { REGISTER_PATH } from '../router/paths';

/**
 * The page for a visitor without a session when the app knows no family
 * (Slice 8, decided 2026-12-18): no family signed in to on this device and no
 * default on the instance. It asks for the family's link — the app keeps no
 * list of families, and offers no field to try slugs in. Where the instance
 * offers self-registration (Slice 10), it links there; that is the only way
 * in to it (decided 2026-12-18). A way back from a sign-in provider that
 * failed before any family was known ends here, and says why (Slice 26).
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const registration = ref(false);
const message = ref<string | null>(null);

onMounted(async () => {
  const code = route.query[OIDC_ERROR_PARAM];
  if (code !== undefined) {
    message.value = t(oidcLoginFailureKey(code));
    void router.replace({ query: {} });
  }
  registration.value = await fetchRegistrationAvailable();
});
</script>

<template>
  <section class="sb-welcome">
    <h1 tabindex="-1">{{ t('welcome.title') }}</h1>
    <p v-if="message" class="sb-welcome__error" role="alert">{{ message }}</p>
    <p>{{ t('welcome.text') }}</p>
    <p class="sb-welcome__muted">{{ t('welcome.invited') }}</p>
    <p v-if="registration" class="sb-welcome__register">
      {{ t('welcome.newFamily') }}
      <RouterLink :to="REGISTER_PATH">{{ t('welcome.register') }}</RouterLink>
    </p>
  </section>
</template>

<style scoped>
.sb-welcome {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  text-align: center;
}

h1 {
  margin: 0;
  font-size: 1.5rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-welcome__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-welcome__muted {
  color: var(--sb-color-text-muted);
}

.sb-welcome__register {
  padding-top: 1rem;
  border-top: 1px solid var(--sb-color-border);
}
</style>
