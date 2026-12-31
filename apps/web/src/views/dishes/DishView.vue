<script setup lang="ts">
import {
  faArrowDown,
  faArrowLeft,
  faArrowUp,
  faArrowUpRightFromSquare,
  faChild,
  faCopyright,
  faFileImport,
  faPen,
  faPlus,
  faStar,
  faTrashCan,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  type Category,
  DISH_FREQUENCIES,
  DISH_LIMITS,
  type Dish,
  type DishFrequency,
  type DishInput,
  type DishKids,
  type DishRating,
  IMAGE_ACCEPT,
  type Ingredient,
  type MealSlot,
  MONTHS,
  OTHER_CATEGORY,
  PERMISSIONS,
  RECIPE_FILE_ACCEPT,
  type RecipeImport,
  UNIT_KEYS,
  isHttpUrl,
  isUnit,
} from '@sevenbowls/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import SbChoiceChips from '../../design-system/components/SbChoiceChips.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbIngredientPicture from '../../design-system/components/SbIngredientPicture.vue';
import SbTextArea from '../../design-system/components/SbTextArea.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbTypeahead, { type TypeaheadOption } from '../../design-system/components/SbTypeahead.vue';
import DishFileSlot from './DishFileSlot.vue';
import ImportLinesDialog, { type AcceptedLine } from './ImportLinesDialog.vue';
import ImportNotice from './ImportNotice.vue';
import {
  byName,
  createIngredient,
  fetchCategories,
  fetchIngredients,
  unitLabel,
} from '../../lib/catalog';
import {
  type DishFileSlot as FileSlotName,
  deleteDish,
  fetchDish,
  fetchTags,
  fileTooLarge,
  formatAmount,
  monthName,
  parseAmount,
  removeDishFile,
  saveDish,
  uploadDishFile,
  weekdayChips,
  weekdayName,
} from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { fetchMealSlots, mealSlotLabel } from '../../lib/meal-slots';
import { pageSubject } from '../../lib/page-subject';
import {
  IMPORT_FIELDS,
  importDishImage,
  type ImportField,
  type ImportReport,
  readRecipePage,
  reportOf,
  takeOver,
  withScheme,
} from '../../lib/recipe-import';
import { ApiError, permissions } from '../../lib/session';
import { areaPath } from '../../router/paths';

/**
 * A dish on its own page (Notes/sevenbowls-plan.md §2.9, Slice 12): shown
 * first, and with `dishes.write` turned into its form by "Bearbeiten" — the
 * same page, so the address stays the dish's. `?edit=1` opens the form at
 * once, as after creating. Saving replaces the dish as a whole; leaving the
 * form with changes asks first. Without the rights the page only shows
 * (CR-26): the buttons stay, disabled, and say why.
 */
const props = defineProps<{ id: string }>();

const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const dish = ref<Dish | null>(null);
/** The family's meals, which the dish names by ID. */
const mealSlots = ref<MealSlot[]>([]);
const missing = ref(false);
const loadFailed = ref(false);
const notice = ref<string | null>(null);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.DISHES_WRITE) ?? false);
const mayDelete = computed(() => permissions.value?.has(PERMISSIONS.DISHES_DELETE) ?? false);

async function load(): Promise<void> {
  loadFailed.value = false;
  missing.value = false;
  try {
    const [loadedDish, loadedMealSlots] = await Promise.all([
      fetchDish(props.id),
      fetchMealSlots(),
    ]);
    mealSlots.value = loadedMealSlots;
    dish.value = loadedDish;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) missing.value = true;
    else loadFailed.value = true;
  }
}

/** "Back" returns to the list as it was left, filters and all, when that is where we came from. */
const backTo = computed(() => {
  const back: unknown = (window.history.state as { back?: unknown } | null)?.back;
  return typeof back === 'string' && /^\/dishes(\?|$)/.test(back) ? back : areaPath('dishes');
});

// The dish's name names the page (window title), once it is known.
watch(dish, (value) => {
  pageSubject.value = value?.name ?? null;
});

// --- showing ----------------------------------------------------------------

const stars = computed(() =>
  dish.value?.rating == null ? [] : [1, 2, 3, 4, 5].map((n) => n <= (dish.value?.rating ?? 0)),
);

function listOf(values: readonly string[]): string {
  return new Intl.ListFormat(locale.value, { style: 'long', type: 'conjunction' }).format(values);
}

const monthsText = computed(() =>
  dish.value && dish.value.months.length > 0
    ? listOf(dish.value.months.map((month) => monthName(month, locale.value, 'long')))
    : t('dish.anyTime'),
);

const weekdaysText = computed(() =>
  dish.value && dish.value.weekdays.length > 0
    ? listOf(dish.value.weekdays.map((day) => weekdayName(day, locale.value, 'long')))
    : t('dish.anyDay'),
);

const mealSlotsText = computed(() => {
  const preferred = mealSlots.value.filter((slot) => dish.value?.mealSlotIds.includes(slot.id));
  return preferred.length > 0
    ? listOf(preferred.map((slot) => mealSlotLabel(t, slot)))
    : t('dish.anyMeal');
});

/**
 * The site a linked recipe comes from. With a link the page says whose the
 * text and pictures may be (decided 2026-12-19): whether they were imported
 * or typed in is not recorded, so it says so for every link.
 */
const sourceHost = computed(() => {
  const url = dish.value?.recipeUrl;
  return url && isHttpUrl(url) ? new URL(url).hostname.replace(/^www\./, '') : null;
});

function amountText(line: Dish['lines'][number]): string {
  const parts = [
    line.amount === null ? null : formatAmount(line.amount, locale.value),
    line.unit === null ? null : unitLabel(t, line.unit),
  ].filter((part): part is string => part !== null);
  return parts.join(' ');
}

// --- editing ----------------------------------------------------------------

interface DraftLine {
  /** Stable while lines move, for Vue's keys and the focus after a move. */
  key: number;
  ingredientId: string | null;
  amount: string;
  unit: string | null;
  note: string;
}

interface Draft {
  name: string;
  description: string;
  instructions: string;
  recipeUrl: string;
  rating: string;
  kids: string;
  frequency: string;
  months: string[];
  weekdays: string[];
  mealSlotIds: string[];
  servings: string;
  prepMinutes: string;
  tags: string[];
  lines: DraftLine[];
}

const editing = ref(false);
const draft = ref<Draft | null>(null);
/** The draft as it was opened, to tell whether anything changed. */
let pristine = '';
let nextKey = 0;
const errors = ref<{
  name?: string;
  recipeUrl?: string;
  servings?: string;
  prepMinutes?: string;
  lines: Record<number, { ingredient?: string; amount?: string }>;
}>({ lines: {} });
const saveError = ref<string | null>(null);
const working = ref(false);

const ingredients = ref<Ingredient[]>([]);
const categories = ref<Category[]>([]);
const knownTags = ref<string[]>([]);

const NONE = '';

function toDraft(source: Dish): Draft {
  return {
    name: source.name,
    description: source.description ?? '',
    instructions: source.instructions ?? '',
    recipeUrl: source.recipeUrl ?? '',
    rating: source.rating === null ? NONE : String(source.rating),
    kids: source.kids === null ? NONE : String(source.kids),
    frequency: source.frequency,
    months: source.months.map(String),
    weekdays: source.weekdays.map(String),
    mealSlotIds: [...source.mealSlotIds],
    servings: source.servings === null ? '' : String(source.servings),
    prepMinutes: source.prepMinutes === null ? '' : String(source.prepMinutes),
    tags: [...source.tags],
    lines: source.lines.map((line) => ({
      key: nextKey++,
      ingredientId: line.ingredientId,
      amount: line.amount === null ? '' : formatAmount(line.amount, locale.value),
      unit: line.unit,
      note: line.note ?? '',
    })),
  };
}

const dirty = computed(() => editing.value && JSON.stringify(draft.value) !== pristine);

async function startEditing(): Promise<void> {
  if (!dish.value || !mayWrite.value) return;
  saveError.value = null;
  errors.value = { lines: {} };
  resetImport();
  try {
    const [loadedIngredients, loadedCategories, loadedTags, loadedMealSlots] = await Promise.all([
      fetchIngredients(),
      fetchCategories(),
      fetchTags(),
      fetchMealSlots(),
    ]);
    ingredients.value = loadedIngredients;
    categories.value = loadedCategories;
    knownTags.value = loadedTags;
    mealSlots.value = loadedMealSlots;
  } catch (error) {
    notice.value = null;
    saveError.value = errorText(t, error);
    return;
  }
  draft.value = toDraft(dish.value);
  if (draft.value.lines.length === 0) draft.value.lines.push(emptyLine());
  pristine = JSON.stringify(draft.value);
  editing.value = true;
  notice.value = null;
  await nextTick();
  document.querySelector<HTMLInputElement>('#dish-form input')?.focus();
}

/** Back to showing the dish; the address loses its `?edit=1`. */
async function stopEditing(): Promise<void> {
  editing.value = false;
  draft.value = null;
  pristine = '';
  resetImport();
  if (route.query.edit !== undefined) await router.replace({ query: {} });
  await nextTick();
  document.querySelector<HTMLElement>('h1')?.focus();
}

function emptyLine(): DraftLine {
  return { key: nextKey++, ingredientId: null, amount: '', unit: null, note: '' };
}

/**
 * The catalogue to choose from: its active ingredients, plus a deleted one a
 * line of this dish still has — marked, so it is not chosen anew by mistake.
 */
const ingredientOptions = computed<TypeaheadOption[]>(() => {
  const active = byName(ingredients.value, locale.value).map((ingredient) => ({
    value: ingredient.id,
    label: ingredient.name,
  }));
  const kept = (dish.value?.lines ?? [])
    .filter((line) => line.ingredientDeleted)
    .filter(
      (line, index, all) => all.findIndex((x) => x.ingredientId === line.ingredientId) === index,
    )
    .map((line) => ({
      value: line.ingredientId,
      label: line.ingredientName,
      hint: t('dish.ingredientDeleted'),
    }));
  return [...active, ...kept];
});

const unitOptions = computed<TypeaheadOption[]>(() =>
  UNIT_KEYS.map((unit) => ({ value: unit, label: unitLabel(t, unit) })),
);

/** A chosen ingredient brings its default unit along, unless the line has one already. */
function chooseIngredient(line: DraftLine, id: string | null): void {
  line.ingredientId = id;
  if (id !== null && line.unit === null) {
    line.unit = ingredients.value.find((ingredient) => ingredient.id === id)?.defaultUnit ?? null;
  }
}

/** A new ingredient from a line goes to "other", without a unit; the catalogue sorts it later. */
async function createLineIngredient(line: DraftLine, name: string): Promise<void> {
  const other = categories.value.find((category) => category.key === OTHER_CATEGORY);
  if (!other) return;
  try {
    const created = await createIngredient({ name, categoryId: other.id, defaultUnit: null });
    ingredients.value = [...ingredients.value, created];
    line.ingredientId = created.id;
    notice.value = t('dish.ingredientCreated', { name: created.name });
  } catch (error) {
    errors.value.lines[line.key] = {
      ...errors.value.lines[line.key],
      ingredient: errorText(t, error),
    };
  }
}

function addLine(): void {
  if (!draft.value || draft.value.lines.length >= DISH_LIMITS.maxLines) return;
  const line = emptyLine();
  draft.value.lines.push(line);
  void nextTick(() =>
    document.querySelector<HTMLInputElement>(`[data-line="${line.key}"] input`)?.focus(),
  );
}

function removeLine(index: number): void {
  if (!draft.value) return;
  const [removed] = draft.value.lines.splice(index, 1);
  if (removed) notice.value = t('dish.lineRemoved', { n: index + 1 });
  void nextTick(() => {
    const lines = draft.value?.lines ?? [];
    const next = lines[Math.min(index, lines.length - 1)];
    const target = next
      ? document.querySelector<HTMLElement>(`[data-line="${next.key}"] [data-action="remove"]`)
      : document.querySelector<HTMLElement>('[data-action="add-line"]');
    target?.focus();
  });
}

/**
 * Moves a line one place; the button keeps the focus, so pressing it again
 * moves on, and at the edge the focus goes to its twin (as the categories do).
 */
function moveLine(index: number, step: -1 | 1): void {
  const lines = draft.value?.lines;
  if (!lines) return;
  const target = index + step;
  if (target < 0 || target >= lines.length) return;
  const [moved] = lines.splice(index, 1);
  if (!moved) return;
  lines.splice(target, 0, moved);
  notice.value = t('dish.lineMoved', { position: target + 1 });
  const atEdge = target === 0 || target === lines.length - 1;
  const direction = atEdge ? (step === -1 ? 'down' : 'up') : step === -1 ? 'up' : 'down';
  void nextTick(() =>
    document
      .querySelector<HTMLElement>(`[data-line="${moved.key}"] [data-action="${direction}"]`)
      ?.focus(),
  );
}

const tagOptions = computed<TypeaheadOption[]>(() => {
  const chosen = new Set(draft.value?.tags.map((tag) => tag.toLowerCase()) ?? []);
  return knownTags.value
    .filter((tag) => !chosen.has(tag.toLowerCase()))
    .map((tag) => ({ value: tag, label: tag }));
});

function addTag(name: string | null): void {
  const tag = name?.trim() ?? '';
  if (!draft.value || tag === '' || tag.length > DISH_LIMITS.tagMaxLength) return;
  if (draft.value.tags.some((entry) => entry.toLowerCase() === tag.toLowerCase())) return;
  if (draft.value.tags.length >= DISH_LIMITS.maxTags) return;
  draft.value.tags.push(tag);
  notice.value = t('dish.tagAdded', { tag });
}

function removeTag(tag: string): void {
  if (!draft.value) return;
  draft.value.tags = draft.value.tags.filter((entry) => entry !== tag);
  notice.value = t('dish.tagRemoved', { tag });
  void nextTick(() =>
    document.querySelector<HTMLInputElement>('[data-field="tags"] input')?.focus(),
  );
}

const monthChips = computed(() =>
  MONTHS.map((month) => ({
    value: String(month),
    label: monthName(month, locale.value, 'short'),
    longLabel: monthName(month, locale.value, 'long'),
  })),
);

const dayChips = computed(() => weekdayChips(locale.value));

const mealSlotChips = computed(() =>
  mealSlots.value.map((slot) => ({ value: slot.id, label: mealSlotLabel(t, slot) })),
);

const ratingChips = computed(() => [
  { value: NONE, label: t('dish.notRated') },
  ...[1, 2, 3, 4, 5].map((n) => ({
    value: String(n),
    label: `${String(n)} ★`,
    longLabel: t('components.dishCard.rating', { n }),
  })),
]);

const kidsChips = computed(() => [
  { value: NONE, label: t('dish.notRated') },
  ...[1, 2, 3].map((n) => ({ value: String(n), label: t(`components.dishCard.kids${n}`) })),
]);

const frequencyChips = computed(() =>
  DISH_FREQUENCIES.map((frequency) => ({
    value: frequency,
    label: t(`dishes.frequency.${frequency}`),
  })),
);

/** A whole number in range from a field, `undefined` when it is not one; empty is null. */
function wholeNumber(text: string, max: number): number | null | undefined {
  const value = text.trim();
  if (value === '') return null;
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return number >= 1 && number <= max ? number : undefined;
}

/** The draft as the API takes it, or null after marking what is wrong. */
function toInput(source: Draft): DishInput | null {
  const found: typeof errors.value = { lines: {} };
  const name = source.name.trim();
  if (name === '') found.name = t('dishes.nameRequired');
  else if (name.length > DISH_LIMITS.nameMaxLength) {
    found.name = t('dishes.tooLong', { max: DISH_LIMITS.nameMaxLength });
  }
  const recipeUrl = withScheme(source.recipeUrl);
  if (recipeUrl !== '' && !isHttpUrl(recipeUrl)) found.recipeUrl = t('dish.urlInvalid');
  const servings = wholeNumber(source.servings, DISH_LIMITS.maxServings);
  if (servings === undefined) {
    found.servings = t('dish.numberRange', { max: DISH_LIMITS.maxServings });
  }
  const prepMinutes = wholeNumber(source.prepMinutes, DISH_LIMITS.maxPrepMinutes);
  if (prepMinutes === undefined) {
    found.prepMinutes = t('dish.numberRange', { max: DISH_LIMITS.maxPrepMinutes });
  }

  const lines: DishInput['lines'] = [];
  for (const line of source.lines) {
    if (isEmptyLine(line)) continue;
    const lineErrors: { ingredient?: string; amount?: string } = {};
    if (line.ingredientId === null) lineErrors.ingredient = t('dish.ingredientRequired');
    const amount = parseAmount(line.amount);
    if (amount === undefined) lineErrors.amount = t('dish.amountInvalid');
    if (Object.keys(lineErrors).length > 0) {
      found.lines[line.key] = lineErrors;
      continue;
    }
    lines.push({
      ingredientId: line.ingredientId!,
      amount: amount ?? null,
      unit: isUnit(line.unit) ? line.unit : null,
      note: line.note.trim() === '' ? null : line.note.trim().slice(0, DISH_LIMITS.noteMaxLength),
    });
  }

  errors.value = found;
  const failed =
    found.name !== undefined ||
    found.recipeUrl !== undefined ||
    found.servings !== undefined ||
    found.prepMinutes !== undefined ||
    Object.keys(found.lines).length > 0;
  if (failed) return null;
  return {
    name,
    description: source.description.trim() === '' ? null : source.description.trim(),
    instructions: source.instructions.trim() === '' ? null : source.instructions.trim(),
    recipeUrl: recipeUrl === '' ? null : recipeUrl,
    rating: source.rating === NONE ? null : (Number(source.rating) as DishRating),
    kids: source.kids === NONE ? null : (Number(source.kids) as DishKids),
    frequency: source.frequency as DishFrequency,
    months: source.months.map(Number),
    weekdays: source.weekdays.map(Number),
    mealSlotIds: source.mealSlotIds,
    servings: servings ?? null,
    prepMinutes: prepMinutes ?? null,
    tags: source.tags,
    lines,
  };
}

async function save(): Promise<void> {
  if (!draft.value || !dish.value) return;
  saveError.value = null;
  const input = toInput(draft.value);
  if (input === null) {
    saveError.value = t('dish.fixErrors');
    await nextTick();
    document.querySelector<HTMLElement>('#dish-form [aria-invalid="true"]')?.focus();
    return;
  }
  working.value = true;
  try {
    dish.value = await saveDish(dish.value.id, input);
    notice.value = t('dish.saved', { name: dish.value.name });
    await stopEditing();
  } catch (error) {
    const text = errorText(t, error);
    if (error instanceof ApiError && error.code === 'dish_name_taken') {
      errors.value = { ...errors.value, name: text };
    }
    saveError.value = text;
  } finally {
    working.value = false;
  }
}

/** Leaving the form with changes asks first — the page, the tab, the browser. */
onBeforeRouteLeave(() => {
  if (!dirty.value) return true;
  return window.confirm(t('dish.leaveConfirm'));
});

function beforeUnload(event: BeforeUnloadEvent): void {
  if (dirty.value) event.preventDefault();
}

async function cancel(): Promise<void> {
  if (dirty.value && !window.confirm(t('dish.leaveConfirm'))) return;
  await stopEditing();
}

onMounted(async () => {
  window.addEventListener('beforeunload', beforeUnload);
  await load();
  if (route.query.edit !== undefined && mayWrite.value) {
    await startEditing();
    const arrived = takeOver(props.id);
    // The dish was created with the page's texts; its picture and lines are still to come.
    if (arrived && draft.value) {
      const filled = new Set<ImportField>(arrived.ownName ? ['name'] : []);
      await finishImport(arrived.recipe, filled);
    }
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload);
  pageSubject.value = null;
});

// --- files (Slice 13) ---------------------------------------------------------

/** Per slot: an upload or removal running, and what went wrong. */
const fileBusy = ref<Record<FileSlotName, boolean>>({ image: false, 'recipe-file': false });
const fileError = ref<Record<FileSlotName, string | null>>({ image: null, 'recipe-file': null });

function megabytes(bytes: number): string {
  return new Intl.NumberFormat(locale.value, { maximumFractionDigits: 0 }).format(
    bytes / (1024 * 1024),
  );
}

function fileErrorText(error: unknown): string {
  if (error instanceof ApiError && error.code === 'file_too_large') {
    const max = Number(error.details.maxBytes);
    return t('dish.files.tooLarge', { mb: megabytes(max) });
  }
  return errorText(t, error);
}

/**
 * Sends a file or removes one; the answer is the dish with its new addresses.
 * Only the dish's files change — an open form keeps its draft.
 */
async function changeFile(slot: FileSlotName, file: File | null): Promise<void> {
  if (!dish.value) return;
  fileError.value[slot] = null;
  if (file) {
    const max = fileTooLarge(file);
    if (max !== null) {
      fileError.value[slot] = t('dish.files.tooLarge', { mb: megabytes(max) });
      return;
    }
  }
  fileBusy.value[slot] = true;
  try {
    const changed = file
      ? await uploadDishFile(dish.value.id, slot, file)
      : await removeDishFile(dish.value.id, slot);
    dish.value = { ...dish.value, image: changed.image, recipeFile: changed.recipeFile };
    notice.value = !file
      ? t('dish.files.removed')
      : slot === 'image'
        ? t('dish.files.saved.image')
        : t('dish.files.saved.file');
  } catch (error) {
    fileError.value[slot] = fileErrorText(error);
  } finally {
    fileBusy.value[slot] = false;
  }
}

/**
 * A file's address is signed and ends after half a day, and a restart of the
 * server ends it at once. A picture that will not load asks for the dish anew,
 * once per page, for fresh addresses.
 */
let refreshedAddresses = false;
async function pictureFailed(): Promise<void> {
  if (refreshedAddresses || !dish.value) return;
  refreshedAddresses = true;
  try {
    const fresh = await fetchDish(dish.value.id);
    dish.value = { ...dish.value, image: fresh.image, recipeFile: fresh.recipeFile };
  } catch {
    // The page keeps what it has; the placeholder stays.
  }
}

// --- taking a recipe over from its page (Slice 14) -----------------------------

const importBusy = ref(false);
const importError = ref<string | null>(null);
const importReport = ref<ImportReport | null>(null);
/** The page's ingredient lines while they are looked over; null when the review is closed. */
const importLines = ref<string[] | null>(null);
const linesOutcome = ref<'none' | 'taken' | 'declined'>('none');

/** The report as shown: the ingredients count as taken only once somebody said so. */
const shownReport = computed<ImportReport | null>(() => {
  const report = importReport.value;
  if (!report || importLines.value) return null;
  return {
    ...report,
    taken: report.taken.filter(
      (field) => field !== 'ingredients' || linesOutcome.value === 'taken',
    ),
    linesDeclined: linesOutcome.value === 'declined',
  };
});

function resetImport(): void {
  importError.value = null;
  importReport.value = null;
  importLines.value = null;
  linesOutcome.value = 'none';
}

const isEmptyLine = (line: DraftLine): boolean =>
  line.ingredientId === null && line.amount.trim() === '' && line.note.trim() === '';

/** What the form has already, which an import leaves alone. */
function filledFields(form: Draft): Set<ImportField> {
  return new Set(
    IMPORT_FIELDS.filter((field) => {
      if (field === 'image') return dish.value?.image != null;
      if (field === 'ingredients') return !form.lines.every(isEmptyLine);
      return form[field].trim() !== '';
    }),
  );
}

/** Reads the page behind the recipe link and fills what is empty in the form. */
async function importFromPage(): Promise<void> {
  if (!draft.value || importBusy.value) return;
  resetImport();
  const url = withScheme(draft.value.recipeUrl);
  const valid = isHttpUrl(url);
  errors.value = { ...errors.value, recipeUrl: valid ? undefined : t('dish.urlInvalid') };
  if (!valid) return;
  importBusy.value = true;
  try {
    const recipe = await readRecipePage(url);
    // The form may have been closed while the page was read.
    const form = draft.value;
    if (!form) return;
    const filled = filledFields(form);
    for (const field of ['name', 'description', 'instructions'] as const) {
      if (!filled.has(field)) form[field] = recipe[field] ?? '';
    }
    for (const field of ['prepMinutes', 'servings'] as const) {
      if (!filled.has(field)) form[field] = recipe[field]?.toString() ?? '';
    }
    await finishImport(recipe, filled);
  } catch (error) {
    importError.value = errorText(t, error);
  } finally {
    importBusy.value = false;
  }
}

/** The parts of an import that are not plain fields: the lines to look over, and the picture. */
async function finishImport(recipe: RecipeImport, filled: ReadonlySet<ImportField>): Promise<void> {
  if (!dish.value) return;
  const report = reportOf(recipe, filled);
  if (report.taken.includes('ingredients')) importLines.value = recipe.ingredients;
  else void focusImport();
  if (recipe.imageUrl !== null && report.taken.includes('image')) {
    fileBusy.value.image = true;
    try {
      const changed = await importDishImage(dish.value.id, recipe.imageUrl);
      dish.value = { ...dish.value, image: changed.image, recipeFile: changed.recipeFile };
    } catch {
      report.imageFailed = true;
      report.taken = report.taken.filter((field) => field !== 'image');
    } finally {
      fileBusy.value.image = false;
    }
  }
  if (draft.value) importReport.value = report;
}

/** Back to the button, where the message about the import stands. */
async function focusImport(): Promise<void> {
  await nextTick();
  const button = document.querySelector<HTMLElement>('[data-action="import"]');
  button?.focus({ preventScroll: true });
  // To the middle: at the edge, the phone's navigation bar would cover the message.
  button?.scrollIntoView?.({ block: 'center' });
}

function closeImportLines(): void {
  importLines.value = null;
  if (linesOutcome.value === 'none') linesOutcome.value = 'declined';
  void focusImport();
}

function acceptImportLines(lines: AcceptedLine[]): void {
  if (draft.value) draft.value.lines = lines.map((line) => ({ ...line, key: nextKey++ }));
  linesOutcome.value = 'taken';
  closeImportLines();
}

// --- deleting -----------------------------------------------------------------

const deleteOpen = ref(false);
const deleteError = ref<string | null>(null);

async function confirmDelete(): Promise<void> {
  if (!dish.value) return;
  working.value = true;
  deleteError.value = null;
  try {
    await deleteDish(dish.value.id);
    deleteOpen.value = false;
    await router.push(backTo.value);
  } catch (error) {
    deleteError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

function closeDelete(): void {
  deleteOpen.value = false;
  void nextTick(() => document.querySelector<HTMLElement>('[data-action="delete"]')?.focus());
}
</script>

<template>
  <article class="sb-dish">
    <RouterLink :to="backTo" class="sb-dish__back">
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('dish.back') }}
    </RouterLink>

    <p v-if="loadFailed" class="sb-dish__error" role="alert">{{ t('dish.loadFailed') }}</p>
    <template v-else-if="missing">
      <h1 tabindex="-1">{{ t('dish.missingTitle') }}</h1>
      <p>{{ t('dish.missing') }}</p>
    </template>
    <p v-else-if="dish === null" role="status">{{ t('dish.loading') }}</p>

    <!-- Showing -->
    <template v-else-if="!editing || draft === null">
      <header class="sb-dish__header">
        <h1 tabindex="-1">{{ dish.name }}</h1>
        <div class="sb-dish__actions">
          <SbButton
            variant="secondary"
            :icon="faPen"
            :disabled="!mayWrite"
            :title="mayWrite ? undefined : t('dishes.readOnly')"
            @click="startEditing"
          >
            {{ t('dish.edit') }}
          </SbButton>
          <SbButton
            variant="ghost"
            :icon="faTrashCan"
            data-action="delete"
            :disabled="!mayDelete"
            :title="mayDelete ? undefined : t('dishes.readOnly')"
            @click="deleteOpen = true"
          >
            {{ t('dish.delete') }}
          </SbButton>
        </div>
      </header>
      <p class="sb-dish__notice" role="status">{{ notice }}</p>
      <p v-if="saveError" class="sb-dish__error" role="alert">{{ saveError }}</p>

      <!-- The name is the heading right above: the picture adds nothing to read. -->
      <div v-if="dish.image" class="sb-dish__picture">
        <img :src="dish.image.full" alt="" @error="pictureFailed" />
      </div>

      <div v-if="dish.tags.length > 0 || dish.frequency !== 'normal'" class="sb-dish__tags">
        <SbBadge v-if="dish.frequency !== 'normal'" tone="secondary">
          {{ t(`dishes.frequency.${dish.frequency}`) }}
        </SbBadge>
        <SbBadge v-for="tag in dish.tags" :key="tag">{{ tag }}</SbBadge>
      </div>

      <p v-if="dish.description" class="sb-dish__description">{{ dish.description }}</p>

      <dl class="sb-dish__facts">
        <dt>{{ t('dish.rating') }}</dt>
        <dd>
          <template v-if="dish.rating !== null">
            <span class="sb-dish__stars" aria-hidden="true">
              <FontAwesomeIcon
                v-for="(filled, i) in stars"
                :key="i"
                :icon="faStar"
                :class="filled ? 'is-filled' : 'is-empty'"
              />
            </span>
            {{ t('components.dishCard.rating', { n: dish.rating }) }}
          </template>
          <template v-else>{{ t('dish.notRated') }}</template>
        </dd>
        <dt>{{ t('dish.kids') }}</dt>
        <dd>
          <template v-if="dish.kids !== null">
            <FontAwesomeIcon :icon="faChild" aria-hidden="true" />
            {{ t(`components.dishCard.kids${dish.kids}`) }}
          </template>
          <template v-else>{{ t('dish.notRated') }}</template>
        </dd>
        <dt>{{ t('dish.frequency') }}</dt>
        <dd>{{ t(`dishes.frequency.${dish.frequency}`) }}</dd>
        <dt>{{ t('dish.prepMinutes') }}</dt>
        <dd>
          {{
            dish.prepMinutes === null
              ? t('dish.unknown')
              : t('dishes.minutes', { n: dish.prepMinutes })
          }}
        </dd>
        <dt>{{ t('dish.servings') }}</dt>
        <dd>{{ dish.servings ?? t('dish.unknown') }}</dd>
        <dt>{{ t('dish.months') }}</dt>
        <dd>{{ monthsText }}</dd>
        <dt>{{ t('dish.weekdays') }}</dt>
        <dd>{{ weekdaysText }}</dd>
        <dt>{{ t('dish.mealSlots') }}</dt>
        <dd>{{ mealSlotsText }}</dd>
      </dl>

      <p v-if="dish.recipeUrl || dish.recipeFile" class="sb-dish__recipe">
        <a v-if="dish.recipeUrl" :href="dish.recipeUrl" target="_blank" rel="noopener noreferrer">
          {{ t('dish.openRecipe') }}
          <FontAwesomeIcon :icon="faArrowUpRightFromSquare" aria-hidden="true" />
          <span class="sb-visually-hidden">{{ t('dish.newTab') }}</span>
        </a>
        <a
          v-if="dish.recipeFile"
          :href="dish.recipeFile.url"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{
            dish.recipeFile.kind === 'pdf'
              ? t('dish.files.openRecipe.pdf')
              : t('dish.files.openRecipe.image')
          }}
          <FontAwesomeIcon :icon="faArrowUpRightFromSquare" aria-hidden="true" />
          <span class="sb-visually-hidden">{{ t('dish.newTab') }}</span>
        </a>
      </p>
      <p v-if="sourceHost" class="sb-dish__source" data-testid="source-notice">
        <FontAwesomeIcon :icon="faCopyright" aria-hidden="true" />
        {{ t('dish.sourceNotice', { host: sourceHost }) }}
      </p>

      <section class="sb-dish__section" aria-labelledby="dish-ingredients">
        <h2 id="dish-ingredients">{{ t('dish.ingredients') }}</h2>
        <p v-if="dish.lines.length === 0" class="sb-dish__muted">{{ t('dish.noIngredients') }}</p>
        <ul v-else class="sb-dish__lines">
          <li v-for="(line, index) in dish.lines" :key="index">
            <span class="sb-dish__amount">{{ amountText(line) }}</span>
            <SbIngredientPicture :picture="line.picture" :category="line.category" size="s" />
            <span>
              <span>{{ line.ingredientName }}</span><span v-if="line.note" class="sb-dish__muted"
                >, {{ line.note }}</span
              >
              <SbBadge v-if="line.ingredientDeleted">{{ t('dish.ingredientDeleted') }}</SbBadge>
            </span>
          </li>
        </ul>
      </section>

      <section class="sb-dish__section" aria-labelledby="dish-instructions">
        <h2 id="dish-instructions">{{ t('dish.instructions') }}</h2>
        <p v-if="dish.instructions" class="sb-dish__instructions">{{ dish.instructions }}</p>
        <p v-else class="sb-dish__muted">{{ t('dish.noInstructions') }}</p>
      </section>
    </template>

    <!-- Editing -->
    <template v-else>
      <h1 tabindex="-1">{{ t('dish.editTitle', { name: dish.name }) }}</h1>
      <p class="sb-dish__notice" role="status">{{ notice }}</p>
      <form id="dish-form" class="sb-dish__form" novalidate @submit.prevent="save">
        <SbTextField
          v-model="draft.name"
          required
          :label="t('dishes.fieldName')"
          :error="errors.name"
        />
        <DishFileSlot
          :legend="t('dish.files.image')"
          :hint="t('dish.files.imageHint')"
          :accept="IMAGE_ACCEPT"
          noun="image"
          :kind="dish.image ? 'image' : null"
          :preview-url="dish.image?.card"
          :busy="fileBusy.image"
          :error="fileError.image"
          @pick="changeFile('image', $event)"
          @remove="changeFile('image', null)"
        />
        <SbTextArea
          v-model="draft.description"
          :rows="2"
          :maxlength="DISH_LIMITS.descriptionMaxLength"
          :label="t('dish.description')"
          :hint="t('dish.descriptionHint')"
        />
        <SbTextField
          v-model="draft.recipeUrl"
          type="url"
          inputmode="url"
          :label="t('dish.recipeUrl')"
          :hint="t('dish.recipeUrlHint')"
          :error="errors.recipeUrl"
        />
        <div class="sb-dish__import">
          <SbButton
            variant="secondary"
            :icon="faFileImport"
            data-action="import"
            :aria-disabled="importBusy"
            @click="importFromPage"
          >
            {{ t('dish.import.button') }}
          </SbButton>
          <p class="sb-dish__muted">{{ t('dish.import.hint') }}</p>
          <div role="status">
            <p v-if="importBusy">{{ t('dish.import.reading') }}</p>
            <ImportNotice v-else-if="shownReport" :report="shownReport" />
          </div>
          <p v-if="importError" class="sb-dish__error" role="alert">{{ importError }}</p>
        </div>
        <DishFileSlot
          :legend="t('dish.files.recipe')"
          :hint="t('dish.files.recipeHint')"
          :accept="RECIPE_FILE_ACCEPT"
          noun="file"
          :kind="dish.recipeFile?.kind ?? null"
          :preview-url="dish.recipeFile?.preview"
          :open-url="dish.recipeFile?.url"
          :busy="fileBusy['recipe-file']"
          :error="fileError['recipe-file']"
          @pick="changeFile('recipe-file', $event)"
          @remove="changeFile('recipe-file', null)"
        />

        <div class="sb-dish__pair">
          <SbTextField
            v-model="draft.prepMinutes"
            inputmode="numeric"
            :label="t('dish.prepMinutesField')"
            :error="errors.prepMinutes"
          />
          <SbTextField
            v-model="draft.servings"
            inputmode="numeric"
            :label="t('dish.servings')"
            :error="errors.servings"
          />
        </div>

        <SbChoiceChips v-model="draft.rating" :legend="t('dish.rating')" :options="ratingChips" />
        <SbChoiceChips v-model="draft.kids" :legend="t('dish.kids')" :options="kidsChips" />
        <SbChoiceChips
          v-model="draft.frequency"
          :legend="t('dish.frequency')"
          :hint="t('dish.frequencyHint')"
          :options="frequencyChips"
        />
        <SbChoiceChips
          v-model="draft.months"
          multiple
          :legend="t('dish.months')"
          :hint="t('dish.monthsHint')"
          :options="monthChips"
        />
        <SbChoiceChips
          v-model="draft.weekdays"
          multiple
          :legend="t('dish.weekdays')"
          :hint="t('dish.weekdaysHint')"
          :options="dayChips"
        />
        <SbChoiceChips
          v-model="draft.mealSlotIds"
          multiple
          :legend="t('dish.mealSlots')"
          :hint="t('dish.mealSlotsHint')"
          :options="mealSlotChips"
        />

        <div class="sb-dish__tag-field" data-field="tags">
          <SbTypeahead
            :model-value="null"
            :label="t('dish.tags')"
            :options="tagOptions"
            allow-create
            :create-noun="t('dish.tagNoun')"
            @update:model-value="addTag"
            @create="addTag"
          />
          <ul
            v-if="draft.tags.length > 0"
            class="sb-dish__chosen-tags"
            :aria-label="t('dish.chosenTags')"
          >
            <li v-for="tag in draft.tags" :key="tag">
              <SbBadge>{{ tag }}</SbBadge>
              <SbButton
                variant="ghost"
                icon-only
                :icon="faXmark"
                :aria-label="t('dish.removeTag', { tag })"
                @click="removeTag(tag)"
              />
            </li>
          </ul>
        </div>

        <fieldset class="sb-dish__lines-editor">
          <legend>{{ t('dish.ingredients') }}</legend>
          <p class="sb-dish__muted">{{ t('dish.linesHint') }}</p>
          <ol>
            <li v-for="(line, index) in draft.lines" :key="line.key" :data-line="line.key">
              <fieldset class="sb-dish__line">
                <legend class="sb-visually-hidden">{{ t('dish.line', { n: index + 1 }) }}</legend>
                <SbTypeahead
                  class="sb-dish__line-ingredient"
                  :model-value="line.ingredientId"
                  :label="t('dish.ingredient')"
                  :options="ingredientOptions"
                  allow-create
                  :create-noun="t('dish.ingredientNoun')"
                  @update:model-value="chooseIngredient(line, $event)"
                  @create="createLineIngredient(line, $event)"
                />
                <SbTextField
                  v-model="line.amount"
                  class="sb-dish__line-amount"
                  inputmode="text"
                  :label="t('dish.amount')"
                  :error="errors.lines[line.key]?.amount"
                />
                <SbTypeahead
                  v-model="line.unit"
                  class="sb-dish__line-unit"
                  :label="t('dish.unit')"
                  :options="unitOptions"
                />
                <SbTextField
                  v-model="line.note"
                  class="sb-dish__line-note"
                  :label="t('dish.note')"
                />
                <div class="sb-dish__line-buttons">
                  <SbButton
                    variant="ghost"
                    icon-only
                    :icon="faArrowUp"
                    data-action="up"
                    :aria-label="t('dish.moveUp', { n: index + 1 })"
                    @click="moveLine(index, -1)"
                  />
                  <SbButton
                    variant="ghost"
                    icon-only
                    :icon="faArrowDown"
                    data-action="down"
                    :aria-label="t('dish.moveDown', { n: index + 1 })"
                    @click="moveLine(index, 1)"
                  />
                  <SbButton
                    variant="ghost"
                    icon-only
                    :icon="faTrashCan"
                    data-action="remove"
                    :aria-label="t('dish.removeLine', { n: index + 1 })"
                    @click="removeLine(index)"
                  />
                </div>
                <p
                  v-if="errors.lines[line.key]?.ingredient"
                  class="sb-dish__line-error"
                  role="alert"
                >
                  {{ errors.lines[line.key]?.ingredient }}
                </p>
              </fieldset>
            </li>
          </ol>
          <SbButton
            variant="secondary"
            :icon="faPlus"
            data-action="add-line"
            :disabled="draft.lines.length >= DISH_LIMITS.maxLines"
            @click="addLine"
          >
            {{ t('dish.addLine') }}
          </SbButton>
        </fieldset>

        <SbTextArea
          v-model="draft.instructions"
          :rows="8"
          :maxlength="DISH_LIMITS.instructionsMaxLength"
          :label="t('dish.instructions')"
        />

        <p v-if="saveError" class="sb-dish__error" role="alert">{{ saveError }}</p>
        <div class="sb-dish__form-actions">
          <SbButton variant="ghost" @click="cancel">{{ t('dishes.cancel') }}</SbButton>
          <SbButton type="submit" :disabled="working">{{ t('dish.save') }}</SbButton>
        </div>
      </form>
    </template>

    <ImportLinesDialog
      v-if="importLines"
      :texts="importLines"
      :ingredients="ingredients"
      :categories="categories"
      @created="ingredients = [...ingredients, $event]"
      @accept="acceptImportLines"
      @close="closeImportLines"
    />

    <SbDialog :open="deleteOpen" :title="t('dish.deleteTitle')" @close="closeDelete">
      <form id="dish-delete" @submit.prevent="confirmDelete">
        <p>{{ t('dish.deleteConfirm', { name: dish?.name ?? '' }) }}</p>
      </form>
      <p v-if="deleteError" class="sb-dish__error" role="alert">{{ deleteError }}</p>
      <template #footer>
        <SbButton variant="ghost" @click="closeDelete">{{ t('dishes.cancel') }}</SbButton>
        <SbButton type="submit" form="dish-delete" :disabled="working">
          {{ t('dish.delete') }}
        </SbButton>
      </template>
    </SbDialog>
  </article>
</template>

<style scoped>
.sb-dish {
  max-width: 48rem;
}

.sb-dish__back {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  min-height: var(--sb-touch-target);
  margin-bottom: 0.5rem;
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

h2 {
  margin: 0 0 0.5rem;
  font-size: 1.25rem;
}

.sb-dish__header {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
  align-items: center;
  justify-content: space-between;
}

.sb-dish__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sb-dish__notice {
  min-height: 1.25rem;
  margin: 0.5rem 0;
  font-size: 0.9rem;
}

.sb-dish__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-bottom: 1rem;
}

.sb-dish__description {
  margin: 0 0 1rem;
  font-size: 1.1rem;
  white-space: pre-line;
}

.sb-dish__facts {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 0.5rem 1.5rem;
  margin: 0 0 1.5rem;
  padding: 1rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-dish__facts dt {
  font-weight: 700;
}

.sb-dish__facts dd {
  margin: 0;
}

.sb-dish__stars {
  display: inline-flex;
  gap: 0.1em;
  margin-inline-end: 0.35em;
}

.is-filled {
  color: var(--sb-color-accent);
}

.is-empty {
  color: var(--sb-color-border);
}

.sb-dish__recipe {
  display: flex;
  flex-wrap: wrap;
  gap: 0 1.5rem;
  margin: 0 0 1.5rem;
}

.sb-dish__picture {
  margin: 0 0 1.25rem;
  overflow: hidden;
  border-radius: var(--sb-radius-l);
  background-color: var(--sb-color-secondary-soft);
}

.sb-dish__picture img {
  display: block;
  width: 100%;
  max-height: 28rem;
  object-fit: cover;
}

.sb-dish__source {
  margin: -0.5rem 0 1.5rem;
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-dish__recipe a {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  min-height: var(--sb-touch-target);
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

.sb-dish__section {
  margin: 0 0 1.5rem;
}

.sb-dish__lines {
  margin: 0;
  padding: 0;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-dish__lines li {
  display: grid;
  grid-template-columns: minmax(5rem, max-content) auto 1fr;
  align-items: center;
  gap: 0.5rem 0.75rem;
  padding: 0.5rem 1rem;
}

.sb-dish__lines li + li {
  border-top: 1px solid var(--sb-color-border);
}

.sb-dish__amount {
  font-weight: 700;
  text-align: end;
}

.sb-dish__instructions {
  margin: 0;
  white-space: pre-line;
  line-height: 1.6;
}

.sb-dish__muted {
  margin: 0;
  color: var(--sb-color-text-muted);
}

.sb-dish__form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.sb-dish__pair {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: 1rem;
}

.sb-dish__chosen-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.75rem;
  margin: 0.5rem 0 0;
  padding: 0;
  list-style: none;
}

.sb-dish__chosen-tags li {
  display: inline-flex;
  align-items: center;
}

.sb-dish__lines-editor {
  margin: 0;
  padding: 0;
  border: 0;
  min-inline-size: 0;
}

.sb-dish__lines-editor > legend {
  padding: 0;
  margin-bottom: 0.25rem;
  font-size: 1.25rem;
  font-weight: 700;
  font-family: var(--sb-font-heading);
}

.sb-dish__lines-editor ol {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0.75rem 0;
  padding: 0;
  list-style: none;
}

.sb-dish__line {
  display: grid;
  /* minmax(0, …): a field's own width must not widen the line past the screen. */
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  grid-template-areas:
    'ingredient ingredient'
    'amount unit'
    'note note'
    'buttons buttons'
    'error error';
  gap: 0.5rem 0.75rem;
  margin: 0;
  padding: 0.75rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
  min-inline-size: 0;
}

@media (min-width: 48rem) {
  .sb-dish__line {
    grid-template-columns: 6rem 8rem minmax(0, 1fr) minmax(0, 1fr) auto;
    grid-template-areas:
      'amount unit ingredient note buttons'
      'error error error error error';
    align-items: end;
  }
}

.sb-dish__line > * {
  min-width: 0;
}

.sb-dish__line-ingredient {
  grid-area: ingredient;
}

.sb-dish__line-amount {
  grid-area: amount;
}

.sb-dish__line-unit {
  grid-area: unit;
}

.sb-dish__line-note {
  grid-area: note;
}

.sb-dish__line-buttons {
  grid-area: buttons;
  display: flex;
  gap: 0.25rem;
}

.sb-dish__line-error {
  grid-area: error;
  margin: 0;
  color: var(--sb-color-error-fg);
  font-size: 0.875rem;
}

.sb-dish__import {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
}

.sb-dish__import p {
  margin: 0;
}

.sb-dish__form-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.75rem;
}

.sb-dish__error {
  margin: 0;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
