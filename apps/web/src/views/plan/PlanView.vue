<script setup lang="ts">
import {
  faBasketShopping,
  faCalendarDays,
  faCheck,
  faChevronLeft,
  faChevronRight,
  faDice,
  faPen,
  faPlus,
  faSliders,
  faWandMagicSparkles,
  faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import {
  addDays,
  isoWeek,
  isoWeekday,
  isPlanDate,
  type MealSlot,
  mondayOf,
  PERMISSIONS,
  type PlanEntry,
  type PlanEntryChange,
} from '@sevenbowls/shared';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute, useRouter } from 'vue-router';

import SbBadge from '../../design-system/components/SbBadge.vue';
import SbButton from '../../design-system/components/SbButton.vue';
import { weekdayName } from '../../lib/dishes';
import { errorText } from '../../lib/error-text';
import { fetchMealSlots, mealSlotLabel } from '../../lib/meal-slots';
import {
  buildWeek,
  changePlanEntry,
  createPlanEntries,
  dateText,
  dayText,
  deviceToday,
  entryName,
  fetchPlan,
  fetchSuggestions,
  type PlanDay,
  type PlanPlace,
  weekText,
} from '../../lib/plan';
import {
  type DraftContent,
  draftEntries,
  type DraftPlace,
  drafts,
  drawnPlace,
  dropDraft,
  samePlace,
  takenDishes,
} from '../../lib/plan-draft';
import { permissions } from '../../lib/session';
import {
  areaPath,
  dishPath,
  MEAL_SLOTS_PATH,
  planWeekPath,
  SHOPPING_FROM_PLAN_PATH,
} from '../../router/paths';
import PlanDraftPlace from './PlanDraftPlace.vue';
import PlanEntryDialog, { type PlanDialogTarget } from './PlanEntryDialog.vue';
import WeekPickerDialog from './WeekPickerDialog.vue';

/**
 * The week plan (Notes/sevenbowls-plan.md §2.3, Slice 17), the app's start
 * page. The week is in the address (`?week=<Monday>`), the current one
 * without, so "back" returns to it. Everyone sees the plan; members fill it.
 *
 * An entry moves in the dialog, which works with every device, and by
 * dragging it where there is a mouse.
 *
 * Suggestions (§2.7, Slice 18) stand in the empty places as a draft of this
 * device until someone plans them.
 */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();

const today = ref(deviceToday());
const currentMonday = computed(() => mondayOf(today.value));
const monday = computed(() => {
  const asked = route.query.week;
  return isPlanDate(asked) ? mondayOf(asked) : currentMonday.value;
});

/** The week on screen. It names its own Monday: while the next one loads, this one stays. */
const shown = ref<{ monday: string; slots: MealSlot[]; entries: PlanEntry[] } | null>(null);
const loadFailed = ref(false);
const notice = ref<string | null>(null);
const failure = ref<string | null>(null);
const dialog = ref<PlanDialogTarget | null>(null);

const mayWrite = computed(() => permissions.value?.has(PERMISSIONS.PLAN_WRITE) ?? false);
const mayShop = computed(() => permissions.value?.has(PERMISSIONS.SHOPPING_WRITE) ?? false);
const notAllowed = computed(() => (mayWrite.value ? undefined : t('plan.readOnly')));

let loads = 0;
async function load(): Promise<void> {
  // Of several loads on their way, only the latest counts.
  const turn = (loads += 1);
  const week = monday.value;
  try {
    const [slots, entries] = await Promise.all([
      fetchMealSlots(),
      fetchPlan(week, addDays(week, 6)),
    ]);
    if (turn !== loads) return;
    shown.value = { monday: week, slots, entries };
    loadFailed.value = false;
  } catch {
    if (turn !== loads) return;
    shown.value = null;
    loadFailed.value = true;
  }
}

watch(monday, () => {
  notice.value = null;
  failure.value = null;
  void load();
});

/** Back in the app, perhaps the next day, perhaps after someone else planned. */
function onVisible(): void {
  if (document.visibilityState !== 'visible' || dialog.value !== null) return;
  const before = monday.value;
  today.value = deviceToday();
  // A new current week loads through the watcher above.
  if (monday.value === before) void load();
}

onMounted(() => {
  void load();
  document.addEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible));

const days = computed(() =>
  shown.value === null ? [] : buildWeek(shown.value.monday, shown.value.slots, shown.value.entries),
);

const mealLabel = (meal: Pick<MealSlot, 'key' | 'name'>): string => mealSlotLabel(t, meal);

/** The shopping for the week on screen; in the current one, for what is still to come. */
const shoppingPath = computed(() => {
  const first = monday.value === currentMonday.value ? today.value : monday.value;
  return `${SHOPPING_FROM_PLAN_PATH}?from=${first}&to=${addDays(monday.value, 6)}`;
});

// --- jumping to a week ------------------------------------------------------

const picking = ref(false);
const weekButton = useTemplateRef<HTMLButtonElement>('weekButton');

function closePicker(): void {
  picking.value = false;
  void nextTick(() => weekButton.value?.focus());
}

function jumpTo(week: string): void {
  closePicker();
  void router.push(week === currentMonday.value ? areaPath('plan') : planWeekPath(week));
}

// --- the dialog -------------------------------------------------------------

const root = useTemplateRef<HTMLElement>('root');

/** The focus goes to the entry, or where it was, or to the page's heading. */
function focusAfter(entry: Pick<PlanEntry, 'id' | 'date' | 'mealSlotId'> | null): void {
  void nextTick(() => {
    const find = (selector: string) => root.value?.querySelector<HTMLElement>(selector);
    const target =
      entry === null
        ? null
        : (find(`[data-entry="${entry.id}"]`) ??
          find(`[data-place="${entry.date}:${entry.mealSlotId ?? ''}"]`));
    (target ?? find('h1'))?.focus();
  });
}

let opener: HTMLElement | null = null;
function open(target: PlanDialogTarget): void {
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  failure.value = null;
  dialog.value = target;
}

function close(): void {
  dialog.value = null;
  void nextTick(() => {
    if (opener?.isConnected) opener.focus();
  });
}

/** Where an entry stands now, e.g. "„Suppe“ steht am Montag, 14. Dezember: Abendessen." */
function placeNotice(entry: PlanEntry): string {
  const slot = shown.value?.slots.find(({ id }) => id === entry.mealSlotId) ?? entry.pastMeal;
  return t('plan.saved', {
    name: entryName(entry),
    day: dayText(entry.date, locale.value),
    meal: slot ? mealLabel(slot) : '',
  });
}

async function onSaved(entry: PlanEntry): Promise<void> {
  notice.value = placeNotice(entry);
  dialog.value = null;
  await load();
  focusAfter(entry);
}

async function onRemoved(entry: PlanEntry): Promise<void> {
  notice.value = t('plan.removed', { name: entryName(entry) });
  dialog.value = null;
  await load();
  focusAfter(entry);
}

function openOther(day: PlanDay): void {
  const meal = day.otherMeals[0];
  if (meal) open({ kind: 'create', date: day.date, mealSlotId: meal.id });
}

// --- suggestions ------------------------------------------------------------

/** The empty places a suggestion may fill: never the past. */
const emptyPlaces = computed(() =>
  days.value
    .filter((day) => day.date >= today.value)
    .flatMap((day) =>
      day.places.flatMap((place) =>
        place.meal.id !== null && place.entries.length === 0
          ? [{ date: day.date, mealSlotId: place.meal.id }]
          : [],
      ),
    ),
);

/** The week's draft, without the places someone filled meanwhile. */
const draft = computed(() =>
  (drafts.value[shown.value?.monday ?? ''] ?? []).filter((place) =>
    emptyPlaces.value.some((empty) => samePlace(empty, place)),
  ),
);
const hasDraft = computed(() => draft.value.some((place) => place.content !== null));

function draftAt(day: PlanDay, place: PlanPlace): DraftPlace | undefined {
  if (!hasDraft.value || place.meal.id === null) return undefined;
  const here = { date: day.date, mealSlotId: place.meal.id };
  return draft.value.find((drafted) => samePlace(drafted, here));
}

const suggestHint = computed(
  () => notAllowed.value ?? (emptyPlaces.value.length === 0 ? t('plan.draft.noPlaces') : undefined),
);

/** One request at a time. Clicks are ignored, not disabled: that would lose the focus. */
const drawing = ref(false);

async function whileDrawing(work: (week: string) => Promise<void>): Promise<void> {
  const week = shown.value?.monday;
  if (drawing.value || week === undefined) return;
  drawing.value = true;
  notice.value = null;
  failure.value = null;
  try {
    await work(week);
  } catch (error) {
    if (shown.value?.monday === week) failure.value = errorText(t, error);
    // Perhaps a meal is gone.
    void load();
  } finally {
    drawing.value = false;
  }
}

/** Puts a note under the week's head, unless another week is on screen by now. */
function note(week: string, text: string): void {
  if (shown.value?.monday === week) notice.value = text;
}

/** Fills the empty places, or with a draft there is, its places that are not locked. */
function suggest(): Promise<void> {
  return whileDrawing(async (week) => {
    const again = hasDraft.value;
    const kept = again ? draft.value.filter((place) => place.locked) : [];
    const places = again ? draft.value.filter((place) => !place.locked) : emptyPlaces.value;
    if (places.length === 0) return note(week, t('plan.draft.allLocked'));
    const found = await fetchSuggestions({
      places: places.map(({ date, mealSlotId }) => ({ date, mealSlotId })),
      taken: takenDishes(kept),
      avoid: [],
    });
    // Locked, changed or cleared while the answer was on its way: that counts.
    const now = drafts.value[week] ?? [];
    const made = found.map(drawnPlace).flatMap((place) => {
      if (!again) return [place];
      const present = now.find((other) => samePlace(other, place));
      return present === undefined ? [] : [present.locked ? present : place];
    });
    const count = made.filter((place) => place.content !== null).length;
    if (count === 0 && kept.length === 0) {
      dropDraft(week);
      note(week, t('plan.draft.none'));
    } else {
      drafts.value = { ...drafts.value, [week]: [...kept, ...made] };
      note(week, t('plan.draft.made', { n: count }, count));
    }
    // The button pressed gives way to the bar, or the bar to the button.
    if (hasDraft.value !== again) void nextTick(focusDraftBar);
  });
}

function focusDraftBar(): void {
  root.value?.querySelector<HTMLElement>('[data-draft-accept], [data-draft-suggest]')?.focus();
}

function drawAgain(place: DraftPlace): Promise<void> {
  return whileDrawing(async (week) => {
    const before = place.content;
    const taken = takenDishes(draft.value.filter((other) => !samePlace(other, place)));
    const { date, mealSlotId } = place;
    const ask = async (avoid: string[]) =>
      (await fetchSuggestions({ places: [{ date, mealSlotId }], taken, avoid }))[0]?.dish ?? null;

    const current = before?.dish ? [before.dish.id] : [];
    let seen = place.seen;
    let dish = await ask([...new Set([...seen, ...current])]);
    if (dish === null && seen.some((id) => !current.includes(id))) {
      // All were shown: the round begins anew.
      seen = current;
      dish = await ask(current);
    }
    // Meanwhile changed by hand or dropped: that counts.
    if (place.content !== before || !drafts.value[week]?.includes(place)) return;
    if (dish === null) return note(week, t('plan.draft.noOther'));
    place.content = { dish, text: null };
    place.locked = false;
    place.seen = [...seen, dish.id];
    note(week, t('plan.draft.drawn', { name: dish.name }));
  });
}

function onDrafted(content: DraftContent): void {
  const target = dialog.value;
  if (target?.kind === 'draft') {
    target.place.content = content;
    // Chosen by hand: drawing the others again leaves it.
    target.place.locked = true;
  }
  close();
}

function onCleared(): void {
  const target = dialog.value;
  const week = shown.value?.monday;
  dialog.value = null;
  // The focus goes to the place below, not back.
  opener = null;
  if (target?.kind !== 'draft' || week === undefined) return;
  const { place } = target;
  drafts.value = {
    ...drafts.value,
    [week]: (drafts.value[week] ?? []).filter((other) => !samePlace(other, place)),
  };
  focusAfter({ id: '', date: place.date, mealSlotId: place.mealSlotId });
}

function discard(): void {
  if (shown.value === null) return;
  dropDraft(shown.value.monday);
  notice.value = t('plan.draft.discarded');
  void nextTick(focusDraftBar);
}

function acceptDraft(): Promise<void> {
  return whileDrawing(async (week) => {
    const wanted = draftEntries(draft.value);
    const made = (await createPlanEntries(wanted)).length;
    dropDraft(week);
    const left = wanted.length - made;
    note(
      week,
      t('plan.draft.accepted', { n: made }, made) +
        (left > 0 ? ` ${t('plan.draft.leftOut', { n: left }, left)}` : ''),
    );
    await load();
    focusAfter(null);
  });
}

// --- dragging ---------------------------------------------------------------

/** Only with a mouse: on a phone a long press would fight with scrolling. */
const finePointer = window.matchMedia?.('(pointer: fine)').matches ?? false;
const dragged = ref<PlanEntry | null>(null);
const over = ref<string | null>(null);

function onDragStart(event: DragEvent, entry: PlanEntry): void {
  dragged.value = entry;
  // Firefox starts no drag without data.
  event.dataTransfer?.setData('text/plain', entryName(entry));
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onDragEnd(): void {
  dragged.value = null;
  over.value = null;
}

/** Whether the dragged entry can go here: to a meal there is, and not where it is. */
function accepts(day: PlanDay, place: PlanPlace): boolean {
  const entry = dragged.value;
  return (
    entry !== null &&
    place.meal.id !== null &&
    !(entry.date === day.date && entry.mealSlotId === place.meal.id)
  );
}

function onDragOver(event: DragEvent, day: PlanDay, place: PlanPlace): void {
  if (!accepts(day, place)) return;
  // Allows the drop.
  event.preventDefault();
  over.value = place.key;
}

function onDragLeave(event: DragEvent, place: PlanPlace): void {
  // Moving over a child leaves the place too, without leaving it.
  const to = event.relatedTarget;
  const inside = to instanceof Node && (event.currentTarget as HTMLElement).contains(to);
  if (!inside && over.value === place.key) over.value = null;
}

async function onDrop(event: DragEvent, day: PlanDay, place: PlanPlace): Promise<void> {
  const entry = dragged.value;
  if (entry === null || place.meal.id === null || !accepts(day, place)) return;
  event.preventDefault();
  onDragEnd();
  failure.value = null;
  const change: PlanEntryChange = {
    ...(day.date !== entry.date ? { date: day.date } : {}),
    ...(place.meal.id !== entry.mealSlotId ? { mealSlotId: place.meal.id } : {}),
  };
  try {
    notice.value = placeNotice(await changePlanEntry(entry.id, change));
  } catch (error) {
    notice.value = null;
    failure.value = errorText(t, error);
  }
  await load();
}
</script>

<template>
  <section ref="root" class="sb-plan">
    <header class="sb-plan__header">
      <h1 tabindex="-1">{{ t('nav.plan') }}</h1>
      <div class="sb-plan__actions">
        <SbButton
          v-if="shown !== null && !hasDraft"
          data-draft-suggest
          :icon="faWandMagicSparkles"
          :disabled="suggestHint !== undefined"
          :title="suggestHint"
          @click="suggest"
        >
          {{ t('plan.draft.suggest') }}
        </SbButton>
        <SbButton v-if="mayShop" variant="secondary" :icon="faBasketShopping" :to="shoppingPath">
          {{ t('plan.toShopping') }}
        </SbButton>
        <SbButton variant="secondary" :icon="faSliders" :to="MEAL_SLOTS_PATH">
          {{ t('plan.openMealSlots') }}
        </SbButton>
      </div>
    </header>

    <nav class="sb-plan__weeks" :aria-label="t('plan.weeks')">
      <SbButton
        variant="ghost"
        icon-only
        :icon="faChevronLeft"
        :aria-label="t('plan.previous')"
        :to="planWeekPath(addDays(monday, -7))"
      />
      <h2 class="sb-plan__week">
        <button ref="weekButton" type="button" aria-haspopup="dialog" @click="picking = true">
          <span class="sb-plan__number">
            {{ t('plan.week', { n: isoWeek(monday) }) }}
            <FontAwesomeIcon :icon="faCalendarDays" aria-hidden="true" />
          </span>
          <span class="sb-plan__range">{{ weekText(monday, locale) }}</span>
          <span class="sb-visually-hidden">{{ t('plan.picker.open') }}</span>
        </button>
      </h2>
      <SbButton
        variant="ghost"
        icon-only
        :icon="faChevronRight"
        :aria-label="t('plan.next')"
        :to="planWeekPath(addDays(monday, 7))"
      />
      <SbButton v-if="monday !== currentMonday" variant="secondary" :to="areaPath('plan')">
        {{ t('plan.thisWeek') }}
      </SbButton>
    </nav>

    <p v-if="!mayWrite" class="sb-plan__muted">{{ t('plan.readOnly') }}</p>
    <section v-if="hasDraft" class="sb-plan__draft-bar" :aria-label="t('plan.draft.title')">
      <p>{{ t('plan.draft.hint') }}</p>
      <div class="sb-plan__actions">
        <SbButton data-draft-accept :icon="faCheck" @click="acceptDraft">
          {{ t('plan.draft.accept') }}
        </SbButton>
        <SbButton variant="secondary" :icon="faDice" @click="suggest">
          {{ t('plan.draft.again') }}
        </SbButton>
        <SbButton variant="ghost" :icon="faXmark" @click="discard">
          {{ t('plan.draft.discard') }}
        </SbButton>
      </div>
    </section>
    <p class="sb-plan__notice" role="status">{{ notice }}</p>
    <p v-if="failure" class="sb-plan__error" role="alert">{{ failure }}</p>
    <p v-if="loadFailed" class="sb-plan__error" role="alert">{{ t('plan.loadFailed') }}</p>
    <p v-else-if="shown === null" role="status">{{ t('plan.loading') }}</p>

    <div v-else class="sb-plan__frame" :aria-busy="shown.monday !== monday">
      <ol class="sb-plan__days">
        <li
          v-for="day in days"
          :key="day.date"
          class="sb-plan__day"
          :class="{ 'is-today': day.date === today }"
        >
          <div class="sb-plan__day-head">
            <h3>
              {{ weekdayName(isoWeekday(day.date), locale, 'long') }},
              <span class="sb-plan__date">{{ dateText(day.date, locale) }}</span>
            </h3>
            <SbBadge v-if="day.date === today" tone="primary">{{ t('plan.today') }}</SbBadge>
          </div>
          <div class="sb-plan__places">
            <div
              v-for="place in day.places"
              :key="place.key"
              class="sb-plan__place"
              :class="{ 'is-target': over === place.key }"
              @dragover="onDragOver($event, day, place)"
              @dragleave="onDragLeave($event, place)"
              @drop="onDrop($event, day, place)"
            >
              <h4>{{ mealLabel(place.meal) }}</h4>
              <ul v-if="place.entries.length > 0" class="sb-plan__entries">
                <li
                  v-for="entry in place.entries"
                  :key="entry.id"
                  class="sb-plan__entry"
                  :class="{ 'is-dragged': dragged?.id === entry.id }"
                  :draggable="finePointer && mayWrite"
                  @dragstart="onDragStart($event, entry)"
                  @dragend="onDragEnd"
                >
                  <img
                    v-if="entry.dish?.image"
                    :src="entry.dish.image.card"
                    alt=""
                    loading="lazy"
                    draggable="false"
                  />
                  <span class="sb-plan__name">
                    <RouterLink
                      v-if="entry.dish && !entry.dish.deleted"
                      :to="dishPath(entry.dish.id)"
                      draggable="false"
                      >{{ entry.dish.name }}</RouterLink
                    >
                    <template v-else>{{ entryName(entry) }}</template>
                    <span v-if="entry.dish?.deleted" class="sb-plan__deleted">{{
                      t('plan.dishDeleted')
                    }}</span>
                  </span>
                  <SbButton
                    variant="ghost"
                    icon-only
                    :icon="faPen"
                    :data-entry="entry.id"
                    :aria-label="t('plan.edit', { name: entryName(entry) })"
                    :disabled="!mayWrite"
                    :title="notAllowed"
                    @click="open({ kind: 'edit', entry })"
                  />
                </li>
              </ul>
              <PlanDraftPlace
                v-if="draftAt(day, place)?.content"
                :place="draftAt(day, place)!"
                @draw="drawAgain(draftAt(day, place)!)"
                @lock="draftAt(day, place)!.locked = $event"
                @edit="open({ kind: 'draft', place: draftAt(day, place)! })"
              />
              <p v-else-if="draftAt(day, place)" class="sb-plan__no-dish">
                {{ t('plan.draft.noDish') }}
              </p>
              <SbButton
                v-if="place.meal.id !== null && !draftAt(day, place)?.content"
                class="sb-plan__add"
                variant="ghost"
                :icon="faPlus"
                :data-place="place.key"
                :disabled="!mayWrite"
                :title="notAllowed"
                @click="open({ kind: 'create', date: day.date, mealSlotId: place.meal.id })"
              >
                {{ t('plan.add') }}
                <span class="sb-visually-hidden">{{
                  t('plan.addTo', {
                    meal: mealLabel(place.meal),
                    day: dayText(day.date, locale),
                  })
                }}</span>
              </SbButton>
            </div>
            <div v-if="day.otherMeals.length > 0" class="sb-plan__other">
              <SbButton
                variant="ghost"
                :icon="faPlus"
                :disabled="!mayWrite"
                :title="notAllowed"
                @click="openOther(day)"
              >
                {{ t('plan.otherMeal') }}
                <span class="sb-visually-hidden">{{ dayText(day.date, locale) }}</span>
              </SbButton>
            </div>
          </div>
        </li>
      </ol>
    </div>

    <PlanEntryDialog
      :target="dialog"
      :slots="shown?.slots ?? []"
      @close="close"
      @saved="onSaved"
      @removed="onRemoved"
      @drafted="onDrafted"
      @cleared="onCleared"
    />
    <WeekPickerDialog
      :open="picking"
      :monday="monday"
      :today="today"
      @close="closePicker"
      @choose="jumpTo"
    />
  </section>
</template>

<style scoped>
.sb-plan {
  overflow-wrap: anywhere;
}

.sb-plan__header {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.75rem;
}

.sb-plan__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.sb-plan__draft-bar {
  margin-top: 0.75rem;
  padding: 0.75rem;
  background-color: var(--sb-color-surface);
  border: 2px dashed var(--sb-color-secondary-text);
  border-radius: var(--sb-radius-m);
}

.sb-plan__draft-bar p {
  margin: 0 0 0.75rem;
}

.sb-plan__no-dish {
  margin: 0.25rem 0 0;
  color: var(--sb-color-text-muted);
  font-size: 0.875rem;
}

h1 {
  margin: 0;
  font-size: 1.75rem;
}

h1:focus {
  outline: none;
}

.sb-plan__weeks {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  align-items: center;
}

.sb-plan__week {
  margin: 0;
  font-size: 1.25rem;
}

.sb-plan__week button {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: var(--sb-touch-target);
  padding: 0.25rem 0.75rem;
  color: inherit;
  font: inherit;
  background: none;
  border: 2px solid transparent;
  border-radius: var(--sb-radius-m);
  cursor: pointer;
}

.sb-plan__week button:hover {
  border-color: var(--sb-color-control-border);
}

.sb-plan__number svg {
  color: var(--sb-color-text-muted);
  font-size: 0.8em;
}

.sb-plan__range {
  color: var(--sb-color-text-muted);
  font-weight: 400;
  font-size: 0.9rem;
  font-family: var(--sb-font-body, inherit);
}

.sb-plan__muted {
  margin: 0.75rem 0 0;
  color: var(--sb-color-text-muted);
}

.sb-plan__notice {
  min-height: 1.25rem;
  margin: 0.5rem 0;
  font-size: 0.9rem;
}

.sb-plan__error {
  margin: 0 0 0.75rem;
  padding: 0.75rem 1rem;
  color: var(--sb-color-error-fg);
  background-color: var(--sb-color-error-bg);
  border-radius: var(--sb-radius-m);
}

/* The week answers to its own width, not the window's: the side bar takes its share. */
.sb-plan__frame {
  container-type: inline-size;
}

.sb-plan__days {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sb-plan__day {
  min-width: 0;
  padding: 0.75rem;
  background-color: var(--sb-color-surface);
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-m);
}

.sb-plan__day.is-today {
  border-color: var(--sb-color-primary);
  box-shadow: inset 0 0 0 1px var(--sb-color-primary);
}

.sb-plan__day-head {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  align-items: center;
  margin-bottom: 0.5rem;
}

h3 {
  margin: 0;
  font-size: 1.05rem;
}

/* Breaks between weekday and date, not inside the date. */
.sb-plan__date {
  white-space: nowrap;
}

h4 {
  margin: 0;
  color: var(--sb-color-text-muted);
  font-weight: 700;
  font-size: 0.875rem;
  font-family: inherit;
}

.sb-plan__places {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.sb-plan__place {
  min-width: 0;
  padding: 0.5rem;
  border: 1px dashed var(--sb-color-border);
  border-radius: var(--sb-radius-s);
}

.sb-plan__place.is-target {
  background-color: var(--sb-color-secondary-soft);
  border: 1px solid var(--sb-color-secondary-text);
  box-shadow: inset 0 0 0 1px var(--sb-color-secondary-text);
}

.sb-plan__entries {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0.25rem 0 0;
  padding: 0;
  list-style: none;
}

.sb-plan__entry {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}

.sb-plan__entry[draggable='true'] {
  cursor: grab;
}

.sb-plan__entry.is-dragged {
  opacity: 0.5;
}

.sb-plan__entry img {
  flex: none;
  width: 3.5rem;
  aspect-ratio: 4 / 3;
  object-fit: cover;
  border-radius: var(--sb-radius-s);
}

.sb-plan__name {
  flex: 1;
  min-width: 0;
  font-weight: 700;
  hyphens: auto;
}

/* In line with the entries above it. */
.sb-plan .sb-plan__add,
.sb-plan__other > .sb-button {
  padding-inline: 0.25rem;
}

.sb-plan__name a {
  color: inherit;
}

.sb-plan__deleted {
  display: block;
  color: var(--sb-color-text-muted);
  font-weight: 400;
  font-size: 0.875rem;
}

/* Medium: the day at the left, its meals side by side. */
@container (min-width: 40rem) and (max-width: 63.99rem) {
  .sb-plan__day {
    display: grid;
    grid-template-columns: 10rem 1fr;
    gap: 0.75rem;
  }

  .sb-plan__day-head {
    flex-direction: column;
    align-items: flex-start;
    margin: 0;
  }

  .sb-plan__places {
    flex-flow: row wrap;
  }

  .sb-plan__place {
    flex: 1 1 14rem;
  }
}

/* Wide: seven columns, the pictures large. */
@container (min-width: 64rem) {
  .sb-plan__days {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    gap: 0.5rem;
  }

  .sb-plan__day {
    padding: 0.5rem;
  }

  /* Level meals from day to day, though a date may take two lines. */
  .sb-plan__day-head {
    align-content: flex-start;
    min-height: 4.75rem;
  }

  .sb-plan__entry {
    flex-wrap: wrap;
    gap: 0.25rem;
  }

  .sb-plan__entry img {
    width: 100%;
  }

  /* The whole width for the name, or every longer one would break. */
  .sb-plan__name {
    flex-basis: 100%;
  }
}
</style>
