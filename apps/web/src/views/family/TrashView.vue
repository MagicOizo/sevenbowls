<script setup lang="ts">
import {
  faArrowLeft,
  faBowlFood,
  faRotateLeft,
  faTrashCan,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  DISH_LIMITS,
  INGREDIENT_NAME_MAX_LENGTH,
  PERMISSIONS,
  type Trash,
  trashDueAt,
} from '@sevenbowls/shared';
import { computed, nextTick, onMounted, ref, useTemplateRef } from 'vue';
import { useI18n } from 'vue-i18n';

import SbButton from '../../design-system/components/SbButton.vue';
import SbDialog from '../../design-system/components/SbDialog.vue';
import SbTextField from '../../design-system/components/SbTextField.vue';
import { errorText } from '../../lib/error-text';
import { ApiError, permissions } from '../../lib/session';
import {
  emptyTrash,
  fetchTrash,
  otherName,
  purgeTrashed,
  restoreTrashed,
  type TrashKind,
} from '../../lib/trash';
import { areaPath, dishPath } from '../../router/paths';

/**
 * The family's trash (Notes/sevenbowls-plan.md §2.4, Slice 15), for its
 * family admins: deleted dishes and ingredients, to bring back or to delete
 * for good. An ingredient a dish still has names those dishes, with a link
 * to each, as it has to be replaced there before it can go.
 */
const { t, locale } = useI18n();

const trash = ref<Trash | null>(null);
const loadFailed = ref(false);
/** What the last step did; `dishId` links to the dish it brought back. */
const notice = ref<{ text: string; dishId?: string } | null>(null);
const pageError = ref<string | null>(null);
const working = ref(false);
const heading = useTemplateRef<HTMLElement>('heading');

const mayManage = computed(() => permissions.value?.has(PERMISSIONS.FAMILY_TRASH) ?? false);
const isEmpty = computed(
  () => trash.value?.dishes.length === 0 && trash.value.ingredients.length === 0,
);

async function load(): Promise<void> {
  loadFailed.value = false;
  try {
    trash.value = await fetchTrash();
  } catch {
    loadFailed.value = true;
  }
}

onMounted(async () => {
  if (mayManage.value) await load();
});

function day(iso: string | Date): string {
  return new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }).format(new Date(iso));
}

/**
 * When it was deleted, and with a retention (Slice 30) when it goes by
 * itself. An ingredient a dish still has waits for that dish, so it gets no
 * date of its own.
 */
function deletedText(deletedAt: string, inUse = false): string {
  const deleted = t('trash.deletedOn', { date: day(deletedAt) });
  const rule = trash.value?.retention ?? null;
  if (rule === null || inUse) return deleted;
  // The family's choice and the server admin's bound (Slice 37).
  const due = trashDueAt(deletedAt, rule);
  if (due === null) return deleted;
  // Due already: the next daily run takes it, so a day in the past would mislead.
  const goes =
    due.getTime() <= Date.now() ? t('trash.goesSoon') : t('trash.goesOn', { date: day(due) });
  return `${deleted} · ${goes}`;
}

// --- dialogs ----------------------------------------------------------------

interface Entry {
  kind: TrashKind;
  id: string;
  name: string;
}

type Dialog =
  { kind: 'purge'; entry: Entry } | { kind: 'rename'; entry: Entry } | { kind: 'empty' };
const dialog = ref<Dialog | null>(null);
const dialogError = ref<string | null>(null);
const newName = ref('');
const nameError = ref<string | undefined>();

const nameLimit = (kind: TrashKind): number =>
  kind === 'dishes' ? DISH_LIMITS.nameMaxLength : INGREDIENT_NAME_MAX_LENGTH;

function open(next: Dialog): void {
  dialogError.value = null;
  nameError.value = undefined;
  if (next.kind === 'rename') {
    newName.value = otherName(next.entry.name, nameLimit(next.entry.kind));
  }
  dialog.value = next;
}

/** Closes the dialog; the browser gives focus back to what opened it. */
function close(): void {
  dialog.value = null;
}

/** After a step that took rows away: the new list, and focus on the heading, as the row is gone. */
async function finish(text: string, dishId?: string): Promise<void> {
  await load();
  close();
  notice.value = { text, ...(dishId === undefined ? {} : { dishId }) };
  await nextTick();
  heading.value?.focus();
}

const isNameTaken = (error: unknown): boolean =>
  error instanceof ApiError &&
  (error.code === 'dish_name_taken' || error.code === 'ingredient_name_taken');

/** Brings an entry back; when its name is taken meanwhile, the dialog asks for another. */
async function restore(entry: Entry): Promise<void> {
  if (working.value) return;
  working.value = true;
  notice.value = null;
  pageError.value = null;
  try {
    await restoreTrashed(entry.kind, entry.id);
    await finish(
      t('trash.restored', { name: entry.name }),
      entry.kind === 'dishes' ? entry.id : undefined,
    );
  } catch (error) {
    if (isNameTaken(error)) open({ kind: 'rename', entry });
    else {
      pageError.value = errorText(t, error);
      // Somebody else may have been faster: show what is there now.
      await load();
    }
  } finally {
    working.value = false;
  }
}

async function restoreRenamed(entry: Entry): Promise<void> {
  const name = newName.value.trim();
  const max = nameLimit(entry.kind);
  nameError.value =
    name === ''
      ? t('trash.nameRequired')
      : name.length > max
        ? t('trash.nameTooLong', { max })
        : undefined;
  if (nameError.value !== undefined) return;
  try {
    await restoreTrashed(entry.kind, entry.id, { name });
  } catch (error) {
    if (!isNameTaken(error)) throw error;
    nameError.value = errorText(t, error);
    return;
  }
  await finish(t('trash.restored', { name }), entry.kind === 'dishes' ? entry.id : undefined);
}

async function empty(current: Trash): Promise<void> {
  const done = await emptyTrash({
    dishIds: current.dishes.map((dish) => dish.id),
    ingredientIds: current.ingredients.map((ingredient) => ingredient.id),
  });
  await finish(
    done.kept > 0
      ? `${t('trash.emptied')} ${t('trash.keptCount', { n: done.kept }, done.kept)}`
      : t('trash.emptied'),
  );
}

async function confirm(): Promise<void> {
  const current = dialog.value;
  if (!current || working.value) return;
  working.value = true;
  notice.value = null;
  pageError.value = null;
  dialogError.value = null;
  try {
    if (current.kind === 'rename') await restoreRenamed(current.entry);
    else if (current.kind === 'purge') {
      await purgeTrashed(current.entry.kind, current.entry.id);
      await finish(t('trash.purged', { name: current.entry.name }));
    } else if (trash.value) await empty(trash.value);
  } catch (error) {
    dialogError.value = errorText(t, error);
  } finally {
    working.value = false;
  }
}

const dialogTitle = computed(() => {
  switch (dialog.value?.kind) {
    case 'purge':
      return t('trash.purgeTitle');
    case 'rename':
      return t('trash.renameTitle');
    case 'empty':
      return t('trash.emptyTitle');
    default:
      return '';
  }
});

const confirmLabel = computed(() => {
  switch (dialog.value?.kind) {
    case 'rename':
      return t('trash.restore');
    case 'empty':
      return t('trash.empty');
    default:
      return t('trash.purge');
  }
});

/** The ingredients that stay when the trash is emptied now: those an active dish has. */
const staying = computed(
  () =>
    trash.value?.ingredients.filter((entry) => entry.dishes.some((dish) => !dish.deleted)).length ??
    0,
);

/** Whether emptying would remove anything; the button only shows when it does. */
const canEmpty = computed(
  () =>
    trash.value !== null &&
    trash.value.dishes.length + trash.value.ingredients.length > staying.value,
);

const brokenPictures = ref(new Set<string>());
</script>

<template>
  <section class="sb-trash">
    <RouterLink :to="areaPath('family')" class="sb-trash__back">
      <FontAwesomeIcon :icon="faArrowLeft" aria-hidden="true" />
      {{ t('trash.back') }}
    </RouterLink>
    <header class="sb-trash__head">
      <h1 ref="heading" tabindex="-1">{{ t('trash.title') }}</h1>
      <SbButton
        v-if="canEmpty"
        variant="secondary"
        :icon="faTrashCan"
        :disabled="working"
        @click="open({ kind: 'empty' })"
      >
        {{ t('trash.empty') }}
      </SbButton>
    </header>

    <p v-if="!mayManage">{{ t('trash.noRight') }}</p>
    <template v-else>
      <p class="sb-trash__muted">{{ t('trash.intro') }}</p>
      <p v-if="trash && trash.retentionDays !== null" class="sb-trash__muted">
        {{ t('trash.retention', { days: trash.retentionDays }, trash.retentionDays) }}
      </p>
      <p class="sb-trash__notice" role="status">
        <template v-if="notice">
          {{ notice.text }}
          <RouterLink v-if="notice.dishId" :to="dishPath(notice.dishId)">
            {{ t('trash.openDish') }}
          </RouterLink>
        </template>
      </p>
      <p v-if="pageError" class="sb-trash__error" role="alert">{{ pageError }}</p>
      <p v-if="loadFailed" class="sb-trash__error" role="alert">{{ t('trash.loadFailed') }}</p>
      <p v-else-if="trash === null" role="status">{{ t('trash.loading') }}</p>
      <p v-else-if="isEmpty" class="sb-trash__empty">{{ t('trash.nothing') }}</p>
      <template v-else>
        <section v-if="trash.dishes.length > 0" aria-labelledby="trash-dishes">
          <h2 id="trash-dishes">{{ t('trash.dishes') }}</h2>
          <ul>
            <li v-for="dish in trash.dishes" :key="dish.id" class="sb-trash__item">
              <!-- The name stands beside it: the picture adds nothing to read. -->
              <img
                v-if="dish.image && !brokenPictures.has(dish.id)"
                class="sb-trash__picture"
                :src="dish.image.card"
                alt=""
                @error="brokenPictures.add(dish.id)"
              />
              <span v-else class="sb-trash__picture" aria-hidden="true">
                <FontAwesomeIcon :icon="faBowlFood" />
              </span>
              <div class="sb-trash__text">
                <strong>{{ dish.name }}</strong>
                <span class="sb-trash__muted">
                  {{ deletedText(dish.deletedAt) }}
                </span>
              </div>
              <div class="sb-trash__actions">
                <SbButton
                  variant="ghost"
                  :icon="faRotateLeft"
                  icon-only
                  :aria-label="t('trash.restoreLabel', { name: dish.name })"
                  :title="t('trash.restore')"
                  :disabled="working"
                  @click="restore({ kind: 'dishes', id: dish.id, name: dish.name })"
                />
                <SbButton
                  variant="ghost"
                  :icon="faTrashCan"
                  icon-only
                  :aria-label="t('trash.purgeLabel', { name: dish.name })"
                  :title="t('trash.purge')"
                  :disabled="working"
                  @click="
                    open({
                      kind: 'purge',
                      entry: { kind: 'dishes', id: dish.id, name: dish.name },
                    })
                  "
                />
              </div>
            </li>
          </ul>
        </section>

        <section v-if="trash.ingredients.length > 0" aria-labelledby="trash-ingredients">
          <h2 id="trash-ingredients">{{ t('trash.ingredients') }}</h2>
          <ul>
            <li v-for="ingredient in trash.ingredients" :key="ingredient.id" class="sb-trash__item">
              <div class="sb-trash__text">
                <strong>{{ ingredient.name }}</strong>
                <span class="sb-trash__muted">
                  {{ deletedText(ingredient.deletedAt, ingredient.dishes.length > 0) }}
                </span>
                <template v-if="ingredient.dishes.length > 0">
                  <span :id="`uses-${ingredient.id}`" class="sb-trash__muted">
                    {{ t('trash.usedIn') }}
                  </span>
                  <ul class="sb-trash__uses" :aria-labelledby="`uses-${ingredient.id}`">
                    <li v-for="dish in ingredient.dishes" :key="dish.id">
                      <template v-if="dish.deleted">
                        {{ t('trash.usedInDeleted', { name: dish.name }) }}
                      </template>
                      <RouterLink v-else :to="dishPath(dish.id)">{{ dish.name }}</RouterLink>
                    </li>
                  </ul>
                </template>
              </div>
              <div class="sb-trash__actions">
                <SbButton
                  variant="ghost"
                  :icon="faRotateLeft"
                  icon-only
                  :aria-label="t('trash.restoreLabel', { name: ingredient.name })"
                  :title="t('trash.restore')"
                  :disabled="working"
                  @click="
                    restore({ kind: 'ingredients', id: ingredient.id, name: ingredient.name })
                  "
                />
                <SbButton
                  variant="ghost"
                  :icon="faTrashCan"
                  icon-only
                  :aria-label="t('trash.purgeLabel', { name: ingredient.name })"
                  :title="ingredient.dishes.length > 0 ? t('trash.inUse') : t('trash.purge')"
                  :disabled="working || ingredient.dishes.length > 0"
                  @click="
                    open({
                      kind: 'purge',
                      entry: { kind: 'ingredients', id: ingredient.id, name: ingredient.name },
                    })
                  "
                />
              </div>
            </li>
          </ul>
        </section>
      </template>
    </template>

    <SbDialog :open="dialog !== null" :title="dialogTitle" @close="close">
      <form id="trash-dialog" class="sb-trash__form" novalidate @submit.prevent="confirm">
        <p v-if="dialog?.kind === 'purge'">
          {{ t('trash.purgeConfirm', { name: dialog.entry.name }) }}
        </p>
        <template v-else-if="dialog?.kind === 'rename'">
          <p>
            {{
              dialog.entry.kind === 'dishes'
                ? t('trash.renameDish', { name: dialog.entry.name })
                : t('trash.renameIngredient', { name: dialog.entry.name })
            }}
          </p>
          <SbTextField v-model="newName" required :label="t('trash.newName')" :error="nameError" />
        </template>
        <template v-else-if="dialog?.kind === 'empty' && trash">
          <p>{{ t('trash.emptyConfirm') }}</p>
          <ul class="sb-trash__counts">
            <li v-if="trash.dishes.length > 0">
              {{ t('trash.dishCount', { n: trash.dishes.length }, trash.dishes.length) }}
            </li>
            <li v-if="trash.ingredients.length > staying">
              {{
                t(
                  'trash.ingredientCount',
                  { n: trash.ingredients.length - staying },
                  trash.ingredients.length - staying,
                )
              }}
            </li>
          </ul>
          <p v-if="staying > 0">{{ t('trash.keptCount', { n: staying }, staying) }}</p>
        </template>
        <p v-if="dialogError" class="sb-trash__error" role="alert">{{ dialogError }}</p>
      </form>
      <template #footer>
        <SbButton variant="ghost" @click="close">{{ t('trash.cancel') }}</SbButton>
        <SbButton type="submit" form="trash-dialog" :disabled="working">
          {{ confirmLabel }}
        </SbButton>
      </template>
    </SbDialog>
  </section>
</template>

<style scoped>
.sb-trash {
  max-width: 40rem;
  overflow-wrap: anywhere;
}

.sb-trash__back {
  display: inline-flex;
  align-items: center;
  gap: 0.5em;
  min-height: var(--sb-touch-target);
  margin-bottom: 0.5rem;
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

.sb-trash__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 0.5rem;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

h2 {
  margin: 1.5rem 0 0.25rem;
  font-size: 1.25rem;
}

p {
  margin: 0;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-trash__muted {
  color: var(--sb-color-text-muted);
  font-size: 0.9rem;
}

.sb-trash__notice {
  min-height: 1.25rem;
  margin: 0.75rem 0;
}

.sb-trash__notice a,
.sb-trash__uses a {
  color: var(--sb-color-primary-text);
  font-weight: 700;
}

.sb-trash__empty {
  padding: 1rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-trash__item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.6rem 0;
  border-bottom: 1px solid var(--sb-color-border);
}

.sb-trash__picture {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 3rem;
  height: 3rem;
  color: var(--sb-color-text-muted);
  background-color: var(--sb-color-surface);
  border-radius: var(--sb-radius-s);
  object-fit: cover;
}

.sb-trash__text {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.sb-trash__actions {
  display: flex;
  flex: none;
}

.sb-trash__uses li {
  display: flex;
  align-items: center;
  min-height: 2rem;
}

.sb-trash__form {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.sb-trash__counts {
  padding-inline-start: 1.25rem;
  list-style: disc;
}

.sb-trash__error {
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}
</style>
