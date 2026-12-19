<script setup lang="ts">
import { autoUpdate, flip, offset, shift, size, useFloating } from '@floating-ui/vue';
import { faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { computed, ref, useId, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';

export interface TypeaheadOption {
  value: string;
  label: string;
  /** Secondary text that helps tell options apart (e.g. a department). */
  hint?: string;
}

/**
 * A searchable choice instead of a long dropdown (Notes/sevenbowls-plan.md §2.9),
 * after eunomia's EuEntityPicker. Stores the option's value as `modelValue`
 * and shows its label. With `allowCreate`, a typed text that matches no
 * option can be created on the spot: the component emits `create` with it and
 * the parent creates the record and sets the value.
 *
 * The list opens on a click, on typing and on ArrowDown — not on focus alone,
 * so tabbing through a form never drops a list over it. `focused` ("shows its
 * search text") is therefore kept apart from `open` ("shows its list"), and a
 * `null` highlight means nothing has been chosen yet, so Tab and Enter leave
 * the value alone.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string | null;
    label: string;
    options: TypeaheadOption[];
    required?: boolean;
    disabled?: boolean;
    allowCreate?: boolean;
    /** Noun in "„…“ als ‹noun› anlegen", e.g. "Zutat"; "Eintrag" when left out. */
    createNoun?: string;
  }>(),
  { required: false, disabled: false, allowCreate: false, createNoun: undefined },
);

const emit = defineEmits<{
  'update:modelValue': [value: string | null];
  create: [query: string];
}>();

const { t } = useI18n();
const noun = computed(() => props.createNoun ?? t('common.entry'));

const inputId = useId();
const listId = useId();
const referenceRef = useTemplateRef<HTMLElement>('reference');
const floatingRef = useTemplateRef<HTMLElement>('floating');
const inputRef = useTemplateRef<HTMLInputElement>('input');

const open = ref(false);
const focused = ref(false);
const query = ref('');
/** Index of the active row, `null` while the user has not moved to one. */
const highlight = ref<number | null>(null);

const selected = computed(() => props.options.find((o) => o.value === props.modelValue) ?? null);

const { floatingStyles } = useFloating(referenceRef, floatingRef, {
  // fixed: the list escapes a dialog body's overflow while staying in the
  // modal's top layer.
  strategy: 'fixed',
  placement: 'bottom-start',
  middleware: [
    offset(4),
    flip(),
    shift({ padding: 8 }),
    size({
      padding: 8,
      apply({ rects, elements, availableWidth }) {
        // The field gives the minimum width, the room left the maximum: a long
        // entry widens the list instead of scrolling it sideways.
        elements.floating.style.minWidth = `${rects.reference.width}px`;
        elements.floating.style.maxWidth = `${Math.max(rects.reference.width, availableWidth)}px`;
      },
    }),
  ],
  whileElementsMounted: autoUpdate,
});

/** Lower case, without whitespace — the form both sides of the search are compared in. */
function searchable(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

const normalizedQuery = computed(() => searchable(query.value));

/**
 * How well an option's label answers the query: the label itself first, then
 * a label that starts with it, then the rest — so "g" takes "g" before "kg",
 * and "Zwie" still "Zwiebeln" before "Frühlingszwiebeln" (Slice 11).
 */
function rank(option: TypeaheadOption, q: string): number {
  const label = searchable(option.label);
  if (label === q) return 0;
  return label.startsWith(q) ? 1 : 2;
}

const filtered = computed(() => {
  const q = normalizedQuery.value;
  if (q === '') return props.options;
  const matching = props.options.filter(
    (o) =>
      searchable(o.label).includes(q) || (o.hint !== undefined && searchable(o.hint).includes(q)),
  );
  // A stable sort: within one rank the options keep the order they came in.
  return matching
    .map((option, index) => ({ option, index, rank: rank(option, q) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.option);
});

/** The create row: only for a text that does not already name an option. */
const showCreate = computed(
  () =>
    props.allowCreate &&
    query.value.trim() !== '' &&
    !props.options.some((o) => searchable(o.label) === normalizedQuery.value),
);

const rowCount = computed(() => filtered.value.length + (showCreate.value ? 1 : 0));
const displayValue = computed(() => (focused.value ? query.value : (selected.value?.label ?? '')));

/**
 * The create row comes last: typing "Zwie" means "Zwiebeln" far more often
 * than a new ingredient called "Zwie", so the first match is what Enter takes.
 * (eunomia put it first, where Enter on a partial name created a duplicate.)
 */
const createIndex = computed(() => (showCreate.value ? filtered.value.length : null));

/** The option under the highlight, or null on the create row or without a highlight. */
const activeOption = computed(() => {
  if (!open.value || highlight.value === null) return null;
  return filtered.value[highlight.value] ?? null;
});

const activeId = computed(() =>
  open.value && highlight.value !== null ? `${listId}-${highlight.value}` : undefined,
);

/** Takes the value without touching the focus — Tab has to move on by itself. */
function commit(option: TypeaheadOption): void {
  emit('update:modelValue', option.value);
  query.value = '';
  open.value = false;
}

function select(option: TypeaheadOption): void {
  commit(option);
  inputRef.value?.blur();
}

function clear(): void {
  if (props.required) return;
  emit('update:modelValue', null);
  query.value = '';
  inputRef.value?.focus();
}

function triggerCreate(): void {
  const text = query.value.trim();
  if (text === '') return;
  emit('create', text);
  query.value = '';
  open.value = false;
}

function onFocus(): void {
  focused.value = true;
  // A fresh search each time the field is entered.
  query.value = '';
  highlight.value = null;
}

function onBlur(): void {
  focused.value = false;
  open.value = false;
}

function onInput(event: Event): void {
  query.value = (event.target as HTMLInputElement).value;
  open.value = true;
  highlight.value = 0;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if (!open.value) {
      open.value = true;
      highlight.value = 0;
      return;
    }
    highlight.value = Math.min((highlight.value ?? -1) + 1, rowCount.value - 1);
  } else if (event.key === 'ArrowUp') {
    if (!open.value || highlight.value === null) return;
    event.preventDefault();
    highlight.value = Math.max(highlight.value - 1, 0);
  } else if (event.key === 'Enter') {
    if (!open.value || highlight.value === null) return;
    event.preventDefault();
    if (highlight.value === createIndex.value) triggerCreate();
    else if (activeOption.value) select(activeOption.value);
  } else if (event.key === 'Tab') {
    // Takes the highlighted choice along. The create row is not triggered:
    // creating something while tabbing past would be a surprise.
    if (activeOption.value) commit(activeOption.value);
    open.value = false;
  } else if (event.key === 'Escape') {
    // Ours only while the list is open; otherwise Escape is the dialog's close
    // request. The native <dialog> acts on the key itself, hence preventDefault.
    if (!open.value) return;
    event.preventDefault();
    event.stopPropagation();
    open.value = false;
    query.value = '';
  }
}
</script>

<template>
  <div ref="reference" class="sb-typeahead">
    <label :for="inputId" class="sb-typeahead__label">{{ label }}</label>
    <div class="sb-typeahead__control" :class="{ 'is-open': open, 'is-disabled': disabled }">
      <input
        :id="inputId"
        ref="input"
        class="sb-typeahead__input"
        :value="displayValue"
        :placeholder="focused && selected ? selected.label : ''"
        :disabled="disabled"
        :required="required"
        autocomplete="off"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="open"
        :aria-controls="open ? listId : undefined"
        :aria-activedescendant="activeId"
        @input="onInput"
        @focus="onFocus"
        @blur="onBlur"
        @click="open = true"
        @keydown="onKeydown"
      />
      <!-- @mousedown.prevent on every action: otherwise the input's blur
           closes the list (and takes the click) before it is handled. -->
      <button
        v-if="allowCreate && !disabled"
        type="button"
        class="sb-typeahead__action"
        :aria-label="t('components.typeahead.add', { noun })"
        :title="t('components.typeahead.add', { noun })"
        @mousedown.prevent
        @click="triggerCreate"
      >
        <FontAwesomeIcon :icon="faPlus" aria-hidden="true" />
      </button>
      <button
        v-if="modelValue && !required && !disabled"
        type="button"
        class="sb-typeahead__action"
        :aria-label="t('components.typeahead.clear')"
        :title="t('components.typeahead.clear')"
        @mousedown.prevent
        @click="clear"
      >
        <FontAwesomeIcon :icon="faXmark" aria-hidden="true" />
      </button>
    </div>

    <!-- On the whole list, not only its rows: its scrollbar must not take the
         focus from the input either, or the list closes under the mouse. -->
    <ul
      v-if="open"
      :id="listId"
      ref="floating"
      class="sb-typeahead__list"
      :style="floatingStyles"
      role="listbox"
      :aria-label="label"
      @mousedown.prevent
    >
      <li
        v-for="(option, i) in filtered"
        :id="`${listId}-${i}`"
        :key="option.value"
        class="sb-typeahead__option"
        :class="{ 'is-active': highlight === i }"
        role="option"
        :aria-selected="highlight === i"
        @click="select(option)"
      >
        <span class="sb-typeahead__opt-label">{{ option.label }}</span>
        <span v-if="option.hint" class="sb-typeahead__opt-hint">{{ option.hint }}</span>
      </li>
      <li
        v-if="createIndex !== null"
        :id="`${listId}-${createIndex}`"
        class="sb-typeahead__option sb-typeahead__option--create"
        :class="{ 'is-active': highlight === createIndex }"
        role="option"
        :aria-selected="highlight === createIndex"
        @click="triggerCreate"
      >
        <FontAwesomeIcon :icon="faPlus" aria-hidden="true" />
        <span>{{ t('components.typeahead.createFromQuery', { query: query.trim(), noun }) }}</span>
      </li>
      <li
        v-if="filtered.length === 0 && !showCreate"
        class="sb-typeahead__empty"
        role="option"
        aria-disabled="true"
        :aria-selected="false"
      >
        {{ t('components.typeahead.noMatches') }}
      </li>
    </ul>
  </div>
</template>

<style scoped>
.sb-typeahead {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
}

.sb-typeahead__label {
  font-weight: 700;
  color: var(--sb-color-text);
}

.sb-typeahead__control {
  display: flex;
  align-items: center;
  gap: 0.25em;
  min-height: var(--sb-touch-target);
  padding: 0.25em 0.25em 0.25em 0.75em;
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
}

.sb-typeahead__control.is-open,
.sb-typeahead__control:focus-within {
  border-color: var(--sb-color-primary);
}

.sb-typeahead__control:has(:focus-visible) {
  outline: var(--sb-focus-ring-width) solid var(--sb-color-focus-ring);
  outline-offset: var(--sb-focus-ring-offset);
}

.sb-typeahead__control.is-disabled {
  opacity: 0.6;
}

.sb-typeahead__input {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: none;
  background: none;
  color: var(--sb-color-text);
  font: inherit;
  font-size: max(1rem, 16px);
}

/* The control draws the ring for the whole field (see :has above). */
.sb-typeahead__input:focus {
  outline: none;
}

.sb-typeahead__input::placeholder {
  color: var(--sb-color-text-muted);
  opacity: 1;
}

.sb-typeahead__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 2.25rem;
  min-height: 2.25rem;
  padding: 0;
  border: none;
  border-radius: var(--sb-radius-s);
  background: none;
  color: var(--sb-color-text-muted);
  cursor: pointer;
}

.sb-typeahead__action:hover {
  color: var(--sb-color-primary-text);
  background-color: var(--sb-color-primary-soft);
}

.sb-typeahead__list {
  z-index: 30;
  margin: 0;
  padding: 0.25rem;
  max-height: 15rem;
  overflow-y: auto;
  list-style: none;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
  background-color: var(--sb-color-surface);
  box-shadow: var(--sb-shadow-raised);
}

.sb-typeahead__option {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.6rem 0.75rem;
  border-radius: var(--sb-radius-s);
  cursor: pointer;
}

.sb-typeahead__option.is-active,
.sb-typeahead__option:hover {
  background-color: var(--sb-color-primary-soft);
}

.sb-typeahead__option--create {
  justify-content: flex-start;
  gap: 0.5rem;
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

.sb-typeahead__opt-label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.sb-typeahead__opt-hint {
  min-width: 0;
  overflow: hidden;
  color: var(--sb-color-text-muted);
  font-size: 0.875em;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.sb-typeahead__empty {
  padding: 0.6rem 0.75rem;
  color: var(--sb-color-text-muted);
}
</style>
