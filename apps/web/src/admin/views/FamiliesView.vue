<script setup lang="ts">
import { faPlus, faHouse } from '@fortawesome/free-solid-svg-icons';
import {
  type AdminFamiliesTerms,
  type AdminFamily,
  type AdminFamilyPage,
  type RetentionDays,
  retentionDueAt,
  type TermsDecision,
} from '@sevenbowls/shared';
import { onMounted, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import { adminApi } from '../api';
import CreateFamilyDialog from '../families/CreateFamilyDialog.vue';
import { familyErrorText } from '../families/error-text';
import { statusTone } from '../families/status';
import { adminPageName } from '../router';

/**
 * The families of the instance (Notes/sevenbowls-plan.md §2.4, Slice 6): name,
 * slug and status — never anything a family holds. Searching asks the API;
 * the list pages on with "show more". A deleted family names the day its
 * retention removes it (Slice 30). Once there are terms of use, how each
 * family answered the version in force and the announced one (Slice 39).
 */
const { t, locale } = useI18n();
const searchId = useId();

const families = ref<AdminFamily[]>([]);
const next = ref<string | null>(null);
const query = ref('');
const loading = ref(false);
const loaded = ref(false);
const loadError = ref<string | null>(null);
const creating = ref(false);
/** The retention of deleted families (Slice 30), with the list; null while off. */
const retentionDays = ref<RetentionDays | null>(null);

/** The terms of use with the list (Slice 39); null while there are none. */
const terms = ref<AdminFamiliesTerms | null>(null);

const answerText = (decision: TermsDecision | null): string =>
  decision === 'accepted'
    ? t('admin.families.terms.accepted')
    : decision === 'objected'
      ? t('admin.families.terms.objected')
      : t('admin.families.terms.open');

/** How a family stands, one line per version: the one in force, then the announced one. */
function termsLines(family: AdminFamily): Array<{ key: string; text: string; objected: boolean }> {
  const page = terms.value;
  if (page === null) return [];
  const answers = page.families[family.id] ?? { current: null, upcoming: null };
  return [
    ...(page.current
      ? [
          {
            key: 'current',
            text: t('admin.families.terms.line', {
              version: page.current.version,
              answer: answerText(answers.current),
            }),
            objected: answers.current === 'objected',
          },
        ]
      : []),
    ...(page.upcoming
      ? [
          {
            key: 'upcoming',
            text: t('admin.families.terms.line', {
              version: page.upcoming.version,
              answer: answerText(answers.upcoming),
            }),
            objected: answers.upcoming === 'objected',
          },
        ]
      : []),
  ];
}

/** When a deleted family goes for good by itself, in words; null when it does not. */
function purgeDay(family: AdminFamily): string | null {
  if (family.status !== 'deleted' || family.deletedAt === null || retentionDays.value === null) {
    return null;
  }
  const due = retentionDueAt(family.deletedAt, retentionDays.value);
  // Due already: the next daily run takes it.
  if (due.getTime() <= Date.now()) return t('admin.families.purgeSoon');
  return t('admin.families.purgeOn', {
    date: new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(due),
  });
}

async function load({ more = false }: { more?: boolean } = {}): Promise<void> {
  loading.value = true;
  loadError.value = null;
  const params = new URLSearchParams();
  if (query.value.trim() !== '') params.set('q', query.value.trim());
  if (more && next.value !== null) params.set('after', next.value);
  const search = params.toString();
  try {
    const page = await adminApi<AdminFamilyPage>(`/families${search ? `?${search}` : ''}`);
    families.value = more ? [...families.value, ...page.families] : page.families;
    next.value = page.next;
    retentionDays.value = page.retentionDays ?? null;
    terms.value =
      more && terms.value && page.terms
        ? { ...page.terms, families: { ...terms.value.families, ...page.terms.families } }
        : (page.terms ?? null);
    loaded.value = true;
  } catch (error) {
    loadError.value = familyErrorText(t, error);
  } finally {
    loading.value = false;
  }
}

/** A new family belongs in the list; where it sorts in is the API's business. */
function onCreated(): void {
  void load();
}

onMounted(load);
</script>

<template>
  <section class="sb-families">
    <div class="sb-families__head">
      <h1 tabindex="-1">{{ adminPageName('families') }}</h1>
      <SbButton :icon="faPlus" @click="creating = true">
        {{ t('admin.families.create.open') }}
      </SbButton>
    </div>
    <p class="sb-families__intro">{{ t('admin.families.intro') }}</p>

    <form class="sb-families__search" role="search" @submit.prevent="load()">
      <label :for="searchId">{{ t('admin.families.search') }}</label>
      <input :id="searchId" v-model="query" type="search" />
      <SbButton type="submit" variant="secondary">{{ t('admin.families.searchSubmit') }}</SbButton>
    </form>

    <div v-if="loadError" class="sb-families__error" role="alert">
      <p>{{ loadError }}</p>
      <SbButton variant="secondary" @click="load()">{{ t('admin.settings.retry') }}</SbButton>
    </div>
    <p v-else-if="!loaded" role="status">{{ t('admin.session.loading') }}</p>
    <p v-else-if="families.length === 0" class="sb-families__empty">
      {{ query.trim() ? t('admin.families.noMatch') : t('admin.families.empty') }}
    </p>
    <table v-else class="sb-families__table">
      <caption class="sb-visually-hidden">
        {{
          t('admin.families.tableCaption')
        }}
      </caption>
      <thead>
        <tr>
          <th scope="col">{{ t('admin.families.fields.name') }}</th>
          <th scope="col">{{ t('admin.families.fields.slug') }}</th>
          <th scope="col">{{ t('admin.families.fields.status') }}</th>
          <th scope="col">{{ t('admin.families.signIn.column') }}</th>
          <th v-if="terms" scope="col">{{ t('admin.families.terms.column') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="family in families" :key="family.id">
          <th scope="row">
            <span class="sb-families__name">
              <RouterLink :to="`/families/${family.id}`">{{ family.name }}</RouterLink>
              <SbBadge v-if="family.isDefault" tone="secondary" :icon="faHouse">
                {{ t('admin.families.default.badge') }}
              </SbBadge>
              <SbBadge v-if="family.origin === 'self'" tone="secondary">
                {{ t('admin.families.selfRegistered') }}
              </SbBadge>
            </span>
          </th>
          <td>
            <code>{{ family.slug }}</code>
          </td>
          <td>
            <SbBadge :tone="statusTone(family.status)">
              {{ t(`admin.families.status.${family.status}`) }}
            </SbBadge>
            <span v-if="purgeDay(family)" class="sb-families__purge">
              {{ purgeDay(family) }}
            </span>
          </td>
          <td>
            {{ t(`admin.families.signIn.short.${family.signInMethod}`) }}
            <span v-if="family.localSignInClosed" class="sb-families__only">
              {{ t('admin.families.signIn.local.short') }}
            </span>
          </td>
          <td v-if="terms">
            <span
              v-for="line in termsLines(family)"
              :key="line.key"
              class="sb-families__terms"
              :class="{ 'sb-families__terms--objected': line.objected }"
            >
              {{ line.text }}
            </span>
          </td>
        </tr>
      </tbody>
    </table>
    <SbButton
      v-if="next !== null && !loadError"
      variant="secondary"
      :disabled="loading"
      @click="load({ more: true })"
    >
      {{ t('admin.families.more') }}
    </SbButton>

    <CreateFamilyDialog :open="creating" @close="creating = false" @created="onCreated" />
  </section>
</template>

<style scoped>
.sb-families__terms {
  display: block;
  font-size: 0.9rem;
}

.sb-families__terms--objected {
  color: var(--sb-color-error-fg);
  font-weight: 600;
}

.sb-families__only {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-families__purge {
  display: block;
  margin-top: 0.25rem;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-families {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1.25rem;
}

.sb-families__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  width: 100%;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

p {
  margin: 0;
}

.sb-families__intro,
.sb-families__empty {
  color: var(--sb-color-text-muted);
}

.sb-families__search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}

.sb-families__search label {
  font-weight: 700;
}

.sb-families__search input {
  min-height: var(--sb-touch-target);
  padding: 0 0.75rem;
  font: inherit;
  color: var(--sb-color-text);
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
}

.sb-families__error {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

.sb-families__table {
  width: 100%;
  border-collapse: collapse;
}

.sb-families__table th,
.sb-families__table td {
  padding: 0.75rem 0.5rem;
  text-align: left;
  vertical-align: middle;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-families__table thead th {
  font-size: 0.875rem;
  color: var(--sb-color-text-muted);
}

.sb-families__table tbody th {
  font-weight: 400;
}

.sb-families__name {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.sb-families__table a {
  font-weight: 700;
  color: var(--sb-color-primary-text);
}
</style>
