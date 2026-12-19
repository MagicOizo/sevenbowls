<script setup lang="ts">
import {
  faCalendarWeek,
  faCheckDouble,
  faPen,
  faPlus,
  faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import {
  type Category,
  type Ingredient,
  PERMISSIONS,
  SHOPPING_LIMITS,
  type ShoppingItem,
  type ShoppingItemInput,
  type ShoppingList,
} from '@sevenbowls/shared';
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbButton from '../../design-system/components/SbButton.vue';
import SbCategoryChip from '../../design-system/components/SbCategoryChip.vue';
import SbCheckItem from '../../design-system/components/SbCheckItem.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import SbTypeahead from '../../design-system/components/SbTypeahead.vue';
import { byName, categoryLabel, fetchCategories, fetchIngredients } from '../../lib/catalog';
import { errorText } from '../../lib/error-text';
import { listenLive, type LiveConnection } from '../../lib/live';
import { permissions, session } from '../../lib/session';
import {
  addShoppingItem,
  arrivalNotice,
  byCategory,
  checkShoppingItem,
  createShoppingList,
  deleteShoppingList,
  fetchShoppingList,
  fetchShoppingLists,
  finishShopping,
  lastShoppingList,
  quantityText,
  readEntry,
  rememberShoppingList,
  renameShoppingList,
} from '../../lib/shopping';
import { areaPath, SHOPPING_FROM_PLAN_PATH, shoppingListPath } from '../../router/paths';
import ShoppingItemDialog from './ShoppingItemDialog.vue';

/**
 * The shopping list (Notes/sevenbowls-plan.md §2.8, Slice 19). One list is on
 * screen: the one in the address (`?list=`), else the one this device used
 * last, else the newest.
 *
 * A tick shows at once and is saved behind it: in the shop nobody waits for
 * the network between two shelves. What others change comes through the live
 * channel (Slice 20): an event says that something changed, and the page reads
 * it anew, quietly — nobody in the shop wants to hear of every tick elsewhere.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const listFieldId = useId();

const lists = ref<ShoppingList[] | null>(null);
const shown = ref<{ list: ShoppingList; items: ShoppingItem[] } | null>(null);
const categories = ref<Category[]>([]);
const ingredients = ref<Ingredient[]>([]);
const loadFailed = ref(false);
const notice = ref<string | null>(arrivalNotice.value);
arrivalNotice.value = null;
const failure = ref<string | null>(null);

const may = (permission: 'SHOPPING_CHECK' | 'SHOPPING_WRITE' | 'SHOPPING_DELETE') =>
  computed(() => permissions.value?.has(PERMISSIONS[permission]) ?? false);
const mayCheck = may('SHOPPING_CHECK');
const mayWrite = may('SHOPPING_WRITE');
const mayDelete = may('SHOPPING_DELETE');
const notAllowed = computed(() => (mayWrite.value ? undefined : t('shopping.readOnly')));

// --- loading ------------------------------------------------------------------

/** Ticks on their way. A load that overlaps one may have read the state before it. */
let saving = 0;
let ticks = 0;
let stale = false;
let loads = 0;
let running = 0;
/** Counts the changes of the catalogue, and which of them is on screen. */
let catalogNews = 0;
let catalogShown = -1;

/**
 * Reads the list on screen. `quiet` is for what nobody here asked for: it
 * leaves out the catalogue unless that changed, and a failure leaves the list
 * as it is, because in the shop an old list is worth more than none.
 */
async function load(quiet = false): Promise<void> {
  running += 1;
  try {
    await read(quiet);
  } finally {
    running -= 1;
    if (running === 0 && wanted) refreshSoon();
  }
}

async function read(quiet: boolean): Promise<void> {
  // Of several loads on their way, only the latest counts.
  const turn = (loads += 1);
  const before = ticks;
  const news = catalogNews;
  const catalogue = !quiet || catalogShown < news;
  if (saving > 0) {
    stale = true;
    return;
  }
  try {
    const [all, groups, known] = await Promise.all([
      fetchShoppingLists(),
      catalogue ? fetchCategories() : categories.value,
      catalogue ? fetchIngredients() : ingredients.value,
    ]);
    const candidates = [route.query.list, lastShoppingList()];
    const list =
      candidates.map((id) => all.find((other) => other.id === id)).find(Boolean) ?? all[0] ?? null;
    const detail = list === null ? null : await fetchShoppingList(list.id);
    if (turn !== loads) return;
    if (ticks !== before) {
      if (saving > 0) stale = true;
      else void load(quiet);
      return;
    }
    const previous = shown.value?.list;
    const keepFocus = holdFocus();
    lists.value = all;
    categories.value = groups;
    ingredients.value = known;
    catalogShown = Math.max(catalogShown, news);
    shown.value = detail;
    keepFocus();
    if (detail) rememberShoppingList(detail.list.id);
    loadFailed.value = false;
    if (quiet && previous && !all.some(({ id }) => id === previous.id)) {
      failure.value = null;
      notice.value = t('shopping.gone', { name: previous.name });
      await router.replace(detail ? shoppingListPath(detail.list.id) : areaPath('shopping'));
    }
  } catch {
    if (turn !== loads) return;
    if (quiet && lists.value !== null) {
      // Connecting again, with growing pauses, reads the list anew as well.
      live?.retry();
      return;
    }
    lists.value = null;
    shown.value = null;
    loadFailed.value = true;
  }
}

watch(
  () => route.query.list,
  () => {
    // The same list named in the address, e.g. after opening it by default.
    if (route.query.list !== shown.value?.list.id) void load();
  },
);

/** Changes in quick succession, such as two shoppers ticking, become one load. */
const REFRESH_AFTER_MS = 150;
let live: LiveConnection | null = null;
let wanted = false;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

function refreshSoon(): void {
  wanted = true;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    // After the load on its way, and not under a dialog that asks about this list.
    if (running > 0 || dialog.value !== null || editing.value !== null) return;
    wanted = false;
    void load(true);
  }, REFRESH_AFTER_MS);
}

function onVisible(): void {
  if (document.visibilityState !== 'visible') return;
  catalogNews += 1;
  refreshSoon();
}
onMounted(() => {
  void load();
  document.addEventListener('visibilitychange', onVisible);
  live = listenLive((topic) => {
    if (topic !== 'shopping') catalogNews += 1;
    refreshSoon();
  });
});
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisible);
  live?.close();
  clearTimeout(refreshTimer);
});

function choose(event: Event): void {
  notice.value = null;
  failure.value = null;
  void router.push(shoppingListPath((event.target as HTMLSelectElement).value));
}

// --- the items ----------------------------------------------------------------

const groups = computed(() =>
  byCategory(
    (shown.value?.items ?? []).filter((item) => !item.checked),
    categories.value,
    locale.value,
  ),
);
const checked = computed(() =>
  byName(
    (shown.value?.items ?? []).filter((item) => item.checked),
    locale.value,
  ),
);

const root = useTemplateRef<HTMLElement>('root');
const find = (selector: string) => root.value?.querySelector<HTMLElement>(selector) ?? null;

/** The answers of one item come in the order of its ticks, however fast they were. */
const queues = new Map<string, Promise<void>>();
const lastTick = new Map<string, number>();

/**
 * To be called before the rows change; the function it returns, right after.
 * The row with the focus may leave its group; whoever ticks by keyboard then
 * goes on at the next one.
 */
function holdFocus(): () => void {
  const row = document.activeElement?.closest<HTMLElement>('[data-item]');
  if (!row || !root.value?.contains(row)) return () => {};
  const rows = [...root.value.querySelectorAll<HTMLElement>('[data-item]')];
  const following = [...rows.slice(rows.indexOf(row) + 1), row].map(({ dataset }) => dataset.item);
  return () =>
    void nextTick(() => {
      if (document.activeElement !== document.body) return;
      const boxes = following.map((id) => find(`[data-item="${id}"] input`));
      (boxes.find((box) => box !== null) ?? find('h1'))?.focus({ preventScroll: true });
    });
}

function tick(item: ShoppingItem, value: boolean): void {
  const keepFocus = holdFocus();
  const before = { checked: item.checked, checkedBy: item.checkedBy };
  item.checked = value;
  item.checkedBy = value ? (session.value?.user.displayName ?? null) : null;
  keepFocus();
  failure.value = null;
  notice.value = value
    ? t('shopping.ticked', { name: item.name })
    : t('shopping.reopened', { name: item.name });

  saving += 1;
  const turn = (ticks += 1);
  lastTick.set(item.id, turn);
  const save = async (): Promise<void> => {
    try {
      await checkShoppingItem(item.id, value);
    } catch (error) {
      // What is saved counts, also when the item is gone by now.
      stale = true;
      const row = shown.value?.items.find(({ id }) => id === item.id);
      if (row && lastTick.get(item.id) === turn) Object.assign(row, before);
      notice.value = null;
      failure.value = `${t('shopping.tickFailed', { name: item.name })} ${errorText(t, error)}`;
    } finally {
      saving -= 1;
      if (saving === 0 && stale) {
        stale = false;
        void load(true);
      }
    }
  };
  queues.set(item.id, (queues.get(item.id) ?? Promise.resolve()).then(save));
}

const note = (item: ShoppingItem): string | undefined =>
  item.dishes.length > 0 ? t('shopping.item.for', { dishes: item.dishes.join(', ') }) : undefined;

// --- adding -------------------------------------------------------------------

const ingredientOptions = computed(() =>
  byName(ingredients.value, locale.value).map(({ id, name }) => ({ value: id, label: name })),
);

async function add(input: ShoppingItemInput): Promise<void> {
  const list = shown.value?.list;
  if (!list) return;
  // Choosing from the list took the focus away; the next thing to buy follows at once.
  void nextTick(() => find('.sb-shopping__add input')?.focus({ preventScroll: true }));
  notice.value = null;
  failure.value = null;
  try {
    const { item, merged } = await addShoppingItem(list.id, input);
    const quantity = quantityText(t, item, locale.value);
    notice.value = merged
      ? input.amount === null
        ? t('shopping.already', { name: item.name })
        : t('shopping.grown', { name: item.name, quantity })
      : t('shopping.added', { name: item.name });
    await load();
  } catch (error) {
    failure.value = errorText(t, error);
  }
}

function addTyped(typed: string): void {
  if (typed.length > SHOPPING_LIMITS.textMaxLength) {
    notice.value = null;
    failure.value = t('shopping.tooLong', { max: SHOPPING_LIMITS.textMaxLength });
    return;
  }
  void add(readEntry(typed, ingredients.value, locale.value));
}

// --- dialogs ------------------------------------------------------------------

type Dialog = 'create' | 'rename' | 'delete' | 'finish';
const dialog = ref<Dialog | null>(null);
const editing = ref<ShoppingItem | null>(null);
const name = ref('');
const nameError = ref<string | undefined>(undefined);
const dialogError = ref<string | null>(null);
const working = ref(false);

// What came in while a dialog was open.
watch([dialog, editing], () => {
  if (wanted) refreshSoon();
});

let opener: HTMLElement | null = null;
function rememberOpener(): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

/** The focus goes back to what opened the dialog, or to the heading when that is gone. */
function focusBack(): void {
  void nextTick(() => (opener?.isConnected ? opener : find('h1'))?.focus());
}

function open(kind: Dialog): void {
  rememberOpener();
  name.value = kind === 'rename' ? (shown.value?.list.name ?? '') : '';
  nameError.value = undefined;
  dialogError.value = null;
  dialog.value = kind;
}

function close(): void {
  dialog.value = null;
  focusBack();
}

function edit(item: ShoppingItem): void {
  rememberOpener();
  editing.value = item;
}

function closeItem(): void {
  editing.value = null;
  focusBack();
}

async function onItemDone(text: string): Promise<void> {
  notice.value = text;
  failure.value = null;
  editing.value = null;
  await load();
  focusBack();
}

const dialogTitle = computed(() => {
  switch (dialog.value) {
    case 'create':
      return t('shopping.createTitle');
    case 'rename':
      return t('shopping.renameTitle');
    case 'delete':
      return t('shopping.deleteTitle');
    case 'finish':
      return t('shopping.finishTitle');
    default:
      return '';
  }
});

/** What the open dialog does; returns the sentence that says it is done. */
async function perform(kind: Dialog): Promise<string> {
  const list = shown.value?.list;
  const typed = name.value.trim();
  if (kind === 'create') {
    const created = await createShoppingList(typed);
    rememberShoppingList(created.id);
    await router.replace(shoppingListPath(created.id));
    return t('shopping.created', { name: created.name });
  }
  if (!list) throw new Error('No list on screen');
  if (kind === 'rename') {
    return t('shopping.renamed', { name: (await renameShoppingList(list.id, typed)).name });
  }
  if (kind === 'finish') {
    // A tick still on its way would be left behind.
    await Promise.all(queues.values());
    const { removed } = await finishShopping(list.id);
    return t('shopping.finished', { n: removed }, removed);
  }
  await deleteShoppingList(list.id);
  await router.replace(areaPath('shopping'));
  return t('shopping.deleted', { name: list.name });
}

async function submit(): Promise<void> {
  const kind = dialog.value;
  if (kind === null || working.value) return;
  if (kind === 'create' || kind === 'rename') {
    const typed = name.value.trim();
    const max = SHOPPING_LIMITS.listNameMaxLength;
    nameError.value =
      typed === ''
        ? t('shopping.nameRequired')
        : typed.length > max
          ? t('shopping.tooLong', { max })
          : undefined;
    if (nameError.value) return;
  }
  working.value = true;
  dialogError.value = null;
  try {
    const done = await perform(kind);
    failure.value = null;
    notice.value = done;
    dialog.value = null;
    await load();
    focusBack();
  } catch (error) {
    dialogError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}
</script>

<template>
  <section ref="root" class="sb-shopping">
    <header class="sb-shopping__header">
      <h1 tabindex="-1">{{ t('nav.shopping') }}</h1>
      <div class="sb-shopping__actions">
        <SbButton v-if="mayWrite" :icon="faCalendarWeek" :to="SHOPPING_FROM_PLAN_PATH">
          {{ t('shopping.fromPlan') }}
        </SbButton>
        <SbButton
          variant="secondary"
          :icon="faPlus"
          :disabled="!mayWrite"
          :title="notAllowed"
          @click="open('create')"
        >
          {{ t('shopping.newList') }}
        </SbButton>
      </div>
    </header>

    <p v-if="loadFailed" class="sb-shopping__error" role="alert">{{ t('shopping.loadFailed') }}</p>
    <p v-else-if="lists === null" role="status">{{ t('shopping.loading') }}</p>
    <template v-else>
      <div v-if="lists.length > 1" class="sb-shopping__choice">
        <label :for="listFieldId">{{ t('shopping.list') }}</label>
        <select :id="listFieldId" :value="shown?.list.id" @change="choose">
          <option v-for="list in lists" :key="list.id" :value="list.id">
            {{ t('shopping.listOption', { name: list.name, n: list.open }) }}
          </option>
        </select>
      </div>

      <div v-if="shown" class="sb-shopping__title">
        <h2>{{ shown.list.name }}</h2>
        <SbButton
          variant="ghost"
          icon-only
          :icon="faPen"
          :aria-label="t('shopping.rename', { name: shown.list.name })"
          :disabled="!mayWrite"
          :title="notAllowed"
          @click="open('rename')"
        />
        <SbButton
          variant="ghost"
          icon-only
          :icon="faTrashCan"
          :aria-label="t('shopping.delete', { name: shown.list.name })"
          :disabled="!mayDelete"
          :title="notAllowed"
          @click="open('delete')"
        />
      </div>
      <p v-if="!mayWrite" class="sb-shopping__muted">{{ t('shopping.readOnly') }}</p>

      <div v-if="shown" class="sb-shopping__add">
        <SbTypeahead
          :model-value="null"
          :label="t('shopping.add')"
          :options="ingredientOptions"
          allow-create
          :disabled="!mayCheck"
          @update:model-value="$event && add({ ingredientId: $event, amount: null, unit: null })"
          @create="addTyped"
        />
        <p class="sb-shopping__hint">{{ t('shopping.addHint') }}</p>
      </div>
    </template>

    <p class="sb-shopping__notice" role="status">{{ notice }}</p>
    <p v-if="failure" class="sb-shopping__error sb-shopping__failure" role="alert">{{ failure }}</p>

    <p v-if="lists?.length === 0" class="sb-shopping__empty">{{ t('shopping.noLists') }}</p>
    <template v-if="shown">
      <p v-if="shown.items.length === 0" class="sb-shopping__empty">{{ t('shopping.empty') }}</p>
      <p v-else-if="groups.length === 0" class="sb-shopping__empty">{{ t('shopping.allDone') }}</p>

      <section
        v-for="group in groups"
        :key="group.category.id"
        :aria-labelledby="`category-${group.category.id}`"
      >
        <h3 :id="`category-${group.category.id}`">
          <SbCategoryChip
            :color="group.category.color"
            :icon="group.category.icon"
            :label="categoryLabel(t, group.category)"
          />
        </h3>
        <ul class="sb-shopping__items">
          <li v-for="item in group.items" :key="item.id" :data-item="item.id">
            <SbCheckItem
              :checked="false"
              :label="item.name"
              :quantity="quantityText(t, item, locale)"
              :note="note(item)"
              @update:checked="tick(item, true)"
            />
            <SbButton
              variant="ghost"
              icon-only
              :icon="faPen"
              :aria-label="t('shopping.item.edit', { name: item.name })"
              :disabled="!mayWrite"
              :title="notAllowed"
              @click="edit(item)"
            />
          </li>
        </ul>
      </section>

      <section v-if="checked.length > 0" aria-labelledby="shopping-checked">
        <div class="sb-shopping__done">
          <h3 id="shopping-checked">{{ t('shopping.checked', { n: checked.length }) }}</h3>
          <SbButton
            variant="secondary"
            :icon="faCheckDouble"
            :disabled="!mayDelete"
            :title="notAllowed"
            @click="open('finish')"
          >
            {{ t('shopping.finish') }}
          </SbButton>
        </div>
        <ul class="sb-shopping__items">
          <li v-for="item in checked" :key="item.id" :data-item="item.id">
            <SbCheckItem
              checked
              :label="item.name"
              :quantity="quantityText(t, item, locale)"
              :note="item.checkedBy ? t('shopping.item.by', { name: item.checkedBy }) : undefined"
              @update:checked="tick(item, false)"
            />
          </li>
        </ul>
      </section>
    </template>

    <ShoppingItemDialog
      :item="editing"
      :categories="categories"
      @close="closeItem"
      @saved="onItemDone(t('shopping.item.saved', { name: $event.name }))"
      @removed="onItemDone(t('shopping.item.removed', { name: $event.name }))"
    />
    <SbDialog :open="dialog !== null" :title="dialogTitle" @close="close">
      <form id="shopping-dialog" novalidate @submit.prevent="submit">
        <SbTextField
          v-if="dialog === 'create' || dialog === 'rename'"
          v-model="name"
          required
          :label="t('shopping.name')"
          :hint="dialog === 'create' ? t('shopping.nameHint') : undefined"
          :error="nameError"
        />
        <p v-else-if="dialog === 'delete'">
          {{ t('shopping.deleteConfirm', { name: shown?.list.name ?? '' }) }}
        </p>
        <template v-else-if="dialog === 'finish'">
          <p>{{ t('shopping.finishConfirm', { n: checked.length }, checked.length) }}</p>
          <p>{{ t('shopping.finishOpen') }}</p>
        </template>
      </form>
      <p v-if="dialogError" class="sb-shopping__error" role="alert">{{ dialogError }}</p>
      <template #footer>
        <SbButton variant="ghost" @click="close">{{ t('shopping.cancel') }}</SbButton>
        <SbButton type="submit" form="shopping-dialog" :disabled="working">
          {{
            dialog === 'create'
              ? t('shopping.create')
              : dialog === 'delete'
                ? t('shopping.confirmDelete')
                : dialog === 'finish'
                  ? t('shopping.finish')
                  : t('shopping.save')
          }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-shopping {
  max-width: 44rem;
  overflow-wrap: anywhere;
}

.sb-shopping__header,
.sb-shopping__done {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  align-items: center;
  justify-content: space-between;
}

.sb-shopping__header {
  margin-bottom: 1rem;
}

.sb-shopping__done {
  margin-top: 1.5rem;
}

.sb-shopping__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-shopping__choice {
  display: flex;
  flex-direction: column;
  gap: 0.25em;
  margin-bottom: 0.75rem;
}

.sb-shopping__choice label {
  font-weight: 700;
}

.sb-shopping__choice select {
  width: 100%;
  min-height: var(--sb-touch-target);
  padding: 0.5em 0.75em;
  color: var(--sb-color-text);
  font: inherit;
  font-size: max(1rem, 16px);
  background-color: var(--sb-color-surface);
  border: 2px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-m);
}

.sb-shopping__title {
  display: flex;
  align-items: center;
  margin-bottom: 0.5rem;
}

h2 {
  flex: 0 1 auto;
  min-width: 0;
  margin: 0 0.5rem 0 0;
  font-size: 1.25rem;
}

h3 {
  margin: 1.25rem 0 0.5rem;
  font-size: 1.05rem;
  font-family: inherit;
}

.sb-shopping__done h3 {
  margin: 0;
}

.sb-shopping__hint,
.sb-shopping__muted {
  margin: 0.25rem 0 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

.sb-shopping__muted {
  margin-bottom: 0.75rem;
}

.sb-shopping__notice {
  min-height: 1.25rem;
  margin: 0.5rem 0;
  font-size: 0.9rem;
}

.sb-shopping__error {
  margin: 0 0 0.75rem;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

/* A tick that failed is far down the list: the message stays in sight. */
.sb-shopping__failure {
  position: sticky;
  top: 0.5rem;
  z-index: 2;
}

.sb-shopping__empty {
  margin: 0;
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-shopping__items {
  margin: 0;
  padding: 0;
  overflow: hidden;
  list-style: none;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-shopping__done + .sb-shopping__items {
  margin-top: 0.5rem;
}

.sb-shopping__items li {
  display: flex;
  align-items: center;
}

.sb-shopping__items li + li {
  border-top: 1px solid var(--sb-color-border);
}

/* The row is the touch target, all but the pen beside it. */
.sb-shopping__items :deep(.sb-check-item) {
  flex: 1;
  min-width: 0;
}
</style>
