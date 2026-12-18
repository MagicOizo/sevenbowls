<script setup lang="ts">
import {
  faArrowUpRightFromSquare,
  faFilePdf,
  faTrashCan,
  faUpload,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { FileKind } from '@sevenbowls/shared';
import { computed, ref, useId } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';

/**
 * One file slot of a dish (Slice 13): its picture or its recipe file. A file
 * chosen here goes up at once, apart from the form's "Speichern" — the hint
 * says so. The file input itself is hidden; the button opens it, so the
 * keyboard meets one plain button with a name, and the phone offers its
 * camera where `accept` allows pictures.
 */
const props = withDefaults(
  defineProps<{
    legend: string;
    hint: string;
    accept: string;
    /** What the slot holds now; null when empty. */
    kind: FileKind | null;
    /** A small picture of an image, or the address that opens the file. */
    previewUrl?: string | null;
    openUrl?: string | null;
    busy?: boolean;
    error?: string | null;
    /** The picture slot says "Bild", the recipe slot "Datei". */
    noun: 'image' | 'file';
  }>(),
  { previewUrl: null, openUrl: null, busy: false, error: null },
);

const emit = defineEmits<{ pick: [file: File]; remove: [] }>();

const { t } = useI18n();
const hintId = useId();
const input = ref<HTMLInputElement | null>(null);

/** Literal keys, so the catalogue check sees each one. */
const labels = computed(() =>
  props.noun === 'image'
    ? {
        choose: t('dish.files.choose.image'),
        replace: t('dish.files.replace.image'),
        remove: t('dish.files.remove.image'),
      }
    : {
        choose: t('dish.files.choose.file'),
        replace: t('dish.files.replace.file'),
        remove: t('dish.files.remove.file'),
      },
);

function choose(): void {
  input.value?.click();
}

function picked(event: Event): void {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  // Cleared, so choosing the same file again (after an error) fires again.
  target.value = '';
  if (file) emit('pick', file);
}
</script>

<template>
  <fieldset class="sb-file-slot" :aria-describedby="hintId" :aria-busy="busy">
    <legend class="sb-file-slot__legend">{{ legend }}</legend>
    <div class="sb-file-slot__row">
      <div v-if="kind === 'image' && previewUrl" class="sb-file-slot__preview">
        <img :src="previewUrl" alt="" />
      </div>
      <div v-else-if="kind === 'pdf'" class="sb-file-slot__preview is-pdf">
        <FontAwesomeIcon :icon="faFilePdf" aria-hidden="true" />
        <span>{{ t('dish.files.pdf') }}</span>
      </div>
      <div class="sb-file-slot__actions">
        <SbButton variant="secondary" :icon="faUpload" :disabled="busy" @click="choose">
          {{ kind === null ? labels.choose : labels.replace }}
        </SbButton>
        <SbButton
          v-if="kind !== null"
          variant="ghost"
          :icon="faTrashCan"
          :disabled="busy"
          @click="emit('remove')"
        >
          {{ labels.remove }}
        </SbButton>
        <a
          v-if="kind !== null && openUrl"
          class="sb-file-slot__open"
          :href="openUrl"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ t('dish.files.open') }}
          <FontAwesomeIcon :icon="faArrowUpRightFromSquare" aria-hidden="true" />
          <span class="sb-visually-hidden">{{ t('dish.newTab') }}</span>
        </a>
      </div>
    </div>
    <input
      ref="input"
      class="sb-file-slot__input"
      type="file"
      :accept="accept"
      tabindex="-1"
      aria-hidden="true"
      @change="picked"
    />
    <p :id="hintId" class="sb-file-slot__hint">{{ hint }}</p>
    <p class="sb-file-slot__status" role="status">
      <template v-if="busy">{{ t('dish.files.uploading') }}</template>
    </p>
    <p v-if="error" class="sb-file-slot__error" role="alert">{{ error }}</p>
  </fieldset>
</template>

<style scoped>
.sb-file-slot {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}

.sb-file-slot__legend {
  padding: 0;
  margin-bottom: 0.375rem;
  font-weight: 700;
  color: var(--sb-color-text);
}

.sb-file-slot__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.sb-file-slot__preview {
  flex: none;
  width: 8rem;
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-secondary-soft);
}

.sb-file-slot__preview img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sb-file-slot__preview.is-pdf {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  color: var(--sb-color-secondary-text);
  font-weight: 700;
  font-size: 0.875rem;
}

.sb-file-slot__preview.is-pdf svg {
  font-size: 1.75rem;
}

.sb-file-slot__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.sb-file-slot__open {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  min-height: var(--sb-touch-target);
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

/* Opened by the button; never focused or announced on its own. */
.sb-file-slot__input {
  display: none;
}

.sb-file-slot__hint {
  margin: 0.375rem 0 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-file-slot__status:empty {
  margin: 0;
}

.sb-file-slot__status {
  margin: 0.375rem 0 0;
  font-size: 0.9rem;
}

.sb-file-slot__error {
  margin: 0.5rem 0 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
