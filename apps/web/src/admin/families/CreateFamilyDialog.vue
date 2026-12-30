<script setup lang="ts">
import {
  type CreatedFamilyAnswer,
  type FamilyAdminInput,
  FAMILY_NAME_MAX_LENGTH,
  familySlugProblem,
  isLocale,
  type Locale,
  suggestFamilySlug,
} from '@sevenbowls/shared';
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { AdminApiError, adminApi } from '../api';
import AdminFields from './AdminFields.vue';
import { familyAppUrl } from '../instance';
import { familyErrorText } from './error-text';
import InvitationResult from '../../components/InvitationResult.vue';
import LocaleChoice from '../../components/LocaleChoice.vue';

/**
 * Creates a family together with the invitation of its first admin (Slice 6),
 * then shows what became of the invitation — the link included, once.
 */
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: []; created: [answer: CreatedFamilyAnswer] }>();
const { t, locale } = useI18n();

const name = ref('');
const slug = ref('');
/** The slug follows the name until the admin types one of their own. */
const slugTouched = ref(false);
const familyLocale = ref<Locale>(uiLocale());
const admin = ref<FamilyAdminInput>(emptyAdmin());
const errors = ref<{ name?: string; slug?: string; email?: string; displayName?: string }>({});
const formError = ref<string | null>(null);
const saving = ref(false);
const result = ref<CreatedFamilyAnswer | null>(null);

function uiLocale(): Locale {
  return isLocale(locale.value) ? locale.value : 'de';
}

function emptyAdmin(): FamilyAdminInput {
  return { email: '', displayName: '', locale: familyLocale.value };
}

// The first admin's mail follows the family's language; the form can still pick another.
watch(familyLocale, (value) => {
  admin.value = { ...admin.value, locale: value };
});

// Every opening starts empty.
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    name.value = '';
    slug.value = '';
    slugTouched.value = false;
    familyLocale.value = uiLocale();
    admin.value = emptyAdmin();
    errors.value = {};
    formError.value = null;
    result.value = null;
  },
);

watch(name, (value) => {
  if (!slugTouched.value) slug.value = suggestFamilySlug(value);
});

function onSlugInput(value: string): void {
  slugTouched.value = true;
  slug.value = value;
}

function slugError(value: string): string | undefined {
  const problem = familySlugProblem(value.trim().toLowerCase());
  if (problem === 'reserved') return t('admin.families.errors.slugReserved');
  if (problem === 'format') return t('admin.families.errors.slugFormat');
  return undefined;
}

/** The checks the form can make itself; the API repeats them and knows taken slugs. */
function validate(): boolean {
  const found: typeof errors.value = {};
  if (name.value.trim() === '') found.name = t('admin.families.errors.required');
  else if (name.value.trim().length > FAMILY_NAME_MAX_LENGTH) {
    found.name = t('admin.families.errors.tooLong', { max: FAMILY_NAME_MAX_LENGTH });
  }
  const slugProblem = slugError(slug.value);
  if (slugProblem) found.slug = slugProblem;
  if (!/^[^@\s]+@[^@\s]+$/.test(admin.value.email.trim())) {
    found.email = t('admin.families.errors.email');
  }
  if (admin.value.displayName.trim() === '') {
    found.displayName = t('admin.families.errors.required');
  }
  errors.value = found;
  return Object.keys(found).length === 0;
}

async function submit(): Promise<void> {
  formError.value = null;
  if (!validate()) return;
  saving.value = true;
  try {
    const answer = await adminApi<CreatedFamilyAnswer>('/families', {
      method: 'POST',
      body: {
        name: name.value.trim(),
        slug: slug.value.trim().toLowerCase(),
        locale: familyLocale.value,
        admin: { ...admin.value, email: admin.value.email.trim() },
      },
    });
    result.value = answer;
    emit('created', answer);
  } catch (error) {
    const text = familyErrorText(t, error);
    if (
      error instanceof AdminApiError &&
      (error.code === 'family_slug_taken' || error.code === 'family_slug_invalid')
    ) {
      errors.value = { slug: text };
    } else {
      formError.value = text;
    }
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <SbDialog
    :open="open"
    :title="result ? t('admin.families.create.doneTitle') : t('admin.families.create.title')"
    @close="emit('close')"
  >
    <InvitationResult
      v-if="result"
      :email="result.invitation.email"
      :link="result.link"
      :expires-at="result.invitation.expiresAt"
      :delivery="result.delivery"
    />
    <form v-else id="create-family" class="sb-create-family" novalidate @submit.prevent="submit">
      <SbTextField
        v-model="name"
        required
        :label="t('admin.families.fields.name')"
        :error="errors.name"
      />
      <SbTextField
        :model-value="slug"
        required
        :label="t('admin.families.fields.slug')"
        :hint="
          t('admin.families.fields.slugHint', { path: familyAppUrl(`/f/${slug || '…'}/login`) })
        "
        :error="errors.slug"
        @update:model-value="onSlugInput"
      />
      <LocaleChoice
        v-model="familyLocale"
        :legend="t('admin.families.fields.locale')"
        :hint="t('admin.families.fields.localeHint')"
      />
      <AdminFields v-model="admin" :errors="errors" />
      <p v-if="formError" class="sb-create-family__error" role="alert">{{ formError }}</p>
    </form>
    <template #footer>
      <SbButton v-if="result" @click="emit('close')">{{
        t('admin.families.create.done')
      }}</SbButton>
      <template v-else>
        <SbButton variant="ghost" @click="emit('close')">{{ t('admin.families.cancel') }}</SbButton>
        <SbButton type="submit" form="create-family" :disabled="saving">
          {{ saving ? t('admin.families.create.saving') : t('admin.families.create.submit') }}
        </SbButton>
      </template>
    </template>
  </SbDialog>
</template>

<style scoped>
.sb-create-family {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-create-family__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
