<script setup lang="ts">
import { faCopy } from '@fortawesome/free-solid-svg-icons';
import type { InvitationAnswer } from '@sevenbowls/shared';
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';

/**
 * What became of an invitation (Slice 6): whether the mail went out, and the
 * link itself — shown this once, because the instance keeps only its hash,
 * so the admin can hand it over when no mail arrives.
 */
const props = defineProps<{ answer: InvitationAnswer }>();
const { t, locale } = useI18n();
const linkId = useId();
const copied = ref(false);

const validUntil = computed(() =>
  new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(props.answer.invitation.expiresAt),
  ),
);

async function copy(): Promise<void> {
  if (props.answer.link === null) return;
  try {
    await navigator.clipboard.writeText(props.answer.link);
    copied.value = true;
  } catch {
    // No clipboard (plain http, or refused): the field stays there to copy by hand.
    copied.value = false;
  }
}

function selectAll(event: FocusEvent): void {
  // The field is read-only; whoever focuses it wants to copy all of it.
  (event.target as HTMLInputElement).select();
}
</script>

<template>
  <div class="sb-invitation">
    <p v-if="answer.delivery.kind === 'sent'" class="sb-invitation__ok">
      {{ t('admin.families.invite.sent', { email: answer.invitation.email }) }}
    </p>
    <div v-else class="sb-invitation__problem" role="alert">
      <p v-if="answer.delivery.kind === 'failed'">
        {{ t('admin.families.invite.failed', { email: answer.invitation.email }) }}
      </p>
      <p v-else-if="answer.delivery.kind === 'not_configured'">
        {{ t('admin.families.invite.notConfigured') }}
      </p>
      <p v-else>{{ t('admin.families.invite.noPublicUrl') }}</p>
      <p v-if="answer.delivery.kind === 'failed' && answer.delivery.response">
        {{ t('admin.families.invite.serverAnswer') }}
        <code>{{ answer.delivery.response }}</code>
      </p>
    </div>

    <div v-if="answer.link !== null" class="sb-invitation__link">
      <label :for="linkId">{{ t('admin.families.invite.link') }}</label>
      <div class="sb-invitation__row">
        <input :id="linkId" :value="answer.link" readonly @focus="selectAll" />
        <SbButton variant="secondary" :icon="faCopy" @click="copy">
          {{ t('admin.families.invite.copy') }}
        </SbButton>
      </div>
      <p class="sb-invitation__hint">
        {{ t('admin.families.invite.linkHint', { until: validUntil }) }}
      </p>
      <p class="sb-invitation__copied" role="status">
        <span v-if="copied">{{ t('admin.families.invite.copied') }}</span>
      </p>
    </div>
  </div>
</template>

<style scoped>
.sb-invitation {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

p {
  margin: 0;
}

.sb-invitation__problem {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.75rem 1rem;
  background-color: var(--sb-color-primary-soft);
  border-radius: var(--sb-radius-m);
}

.sb-invitation__problem code {
  overflow-wrap: anywhere;
}

.sb-invitation__link {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

label {
  font-weight: 600;
}

.sb-invitation__row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

input {
  flex: 1 1 16rem;
  min-width: 0;
  min-height: var(--sb-touch-target);
  padding: 0 0.75rem;
  font: inherit;
  font-family: monospace;
  color: var(--sb-color-text);
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
}

.sb-invitation__hint {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-invitation__copied {
  min-height: 1.25rem;
  font-size: 0.875rem;
}
</style>
