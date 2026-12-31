<script setup lang="ts">
import {
  CATEGORY_COLORS,
  DEFAULT_CATEGORIES,
  DEFAULT_FAMILY_THEME,
  FAMILY_THEMES,
  INGREDIENT_PICTURES,
  type FamilyTheme,
} from '@sevenbowls/shared';
import { faCalendarPlus, faLeaf, faRepeat, faSnowflake } from '@fortawesome/free-solid-svg-icons';
import { onUnmounted, ref } from 'vue';

import SbBadge from './components/SbBadge.vue';
import SbButton from './components/SbButton.vue';
import SbCategoryChip from './components/SbCategoryChip.vue';
import SbCheckItem from './components/SbCheckItem.vue';
import SbChoiceChips from './components/SbChoiceChips.vue';
import SbDialog from './components/SbDialog.vue';
import SbDishCard from './components/SbDishCard.vue';
import SbIngredientPicture from './components/SbIngredientPicture.vue';
import SbLogo from './components/SbLogo.vue';
import SbTextArea from './components/SbTextArea.vue';
import SbTextField from './components/SbTextField.vue';
import SbToggle from './components/SbToggle.vue';
import SbTypeahead, { type TypeaheadOption } from './components/SbTypeahead.vue';
import { applyTheme } from './theme';

/*
 * The living reference of the design system (Notes/sevenbowls-plan.md §2.9).
 * Development builds only (router/index.ts): a page for whoever builds the
 * next screen, not for families. Its texts are therefore written here and not
 * in the catalogues; the sample dishes and amounts are made up.
 */

const themeNames: Record<FamilyTheme, string> = {
  paprika: 'Paprika & Salbei',
  terrakotta: 'Terrakotta & Creme',
  olive: 'Olivgarten',
};
const theme = ref<FamilyTheme>(DEFAULT_FAMILY_THEME);

function pickTheme(next: FamilyTheme): void {
  theme.value = next;
  applyTheme(next);
}

// The page lends the root element its theme; leaving gives it back.
onUnmounted(() => applyTheme(DEFAULT_FAMILY_THEME));

const swatches = [
  'bg',
  'surface',
  'border',
  'control-border',
  'text',
  'text-muted',
  'primary',
  'primary-text',
  'primary-soft',
  'secondary',
  'secondary-text',
  'secondary-soft',
  'accent',
  'focus-ring',
  'error-fg',
  'error-bg',
];

const name = ref('Linsensuppe');
const servings = ref('');
const kidFriendly = ref(true);
const archived = ref(false);
const method = ref('Linsen waschen.\nMit Möhren 25 Minuten kochen.');
const seasons = ref<string[] | string>(['10', '11', '12']);
const frequency = ref<string[] | string>('normal');

const ingredients = ref<TypeaheadOption[]>([
  { value: 'i-1', label: 'Möhren', hint: 'Obst und Gemüse' },
  { value: 'i-2', label: 'Rote Linsen', hint: 'Trockenware' },
  { value: 'i-3', label: 'Zwiebeln', hint: 'Obst und Gemüse' },
  { value: 'i-4', label: 'Gemüsebrühe', hint: 'Trockenware' },
]);
const ingredient = ref<string | null>('i-2');

function createIngredient(label: string): void {
  const value = `i-${ingredients.value.length + 1}`;
  ingredients.value = [...ingredients.value, { value, label }];
  ingredient.value = value;
}

const shopping = ref([
  {
    id: 1,
    label: 'Lauch',
    quantity: '2 Stangen',
    checked: true,
    note: 'abgehakt von Anna',
    picture: null,
  },
  { id: 2, label: 'Möhren', quantity: '500 g', checked: false, picture: 'carrot' },
  { id: 3, label: 'Zwiebeln', quantity: '3 Stück', checked: false, picture: 'onion' },
  {
    id: 4,
    label: 'Rote Linsen',
    quantity: '250 g',
    checked: false,
    note: 'die geschälten',
    picture: 'beans',
  },
  { id: 5, label: 'Thymian', quantity: '1 Bund', checked: true, picture: 'herbs' },
]);

const isDialogOpen = ref(false);

/** A drawn stand-in for a dish photo, so the card shows a picture without a file. */
const sampleImage = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#d9e6dc"/><path d="M0 150h320v50H0z" fill="#f5d6cf"/><path d="M84 96h152a76 60 0 0 1-152 0z" fill="#9c2b1d"/><ellipse cx="160" cy="96" rx="76" ry="16" fill="#e2a332"/><circle cx="140" cy="94" r="5" fill="#4f6e58"/><circle cx="176" cy="98" r="5" fill="#4f6e58"/><path d="M138 70c-4-8 4-12 0-20M162 70c-4-8 4-12 0-20M186 70c-4-8 4-12 0-20" fill="none" stroke="#6c554c" stroke-width="3" stroke-linecap="round"/></svg>',
)}`;
</script>

<template>
  <main class="style-guide">
    <header class="style-guide__head">
      <SbLogo :size="56" wordmark />
      <div>
        <h1>Design-System</h1>
        <p>
          Lebende Referenz aller Grundkomponenten (Plan §2.9), nur im Entwicklungs-Build. Hell und
          Dunkel folgen der Einstellung des Systems; das Theme wählt später jede Familie selbst.
        </p>
      </div>
    </header>

    <section aria-labelledby="sg-theme">
      <h2 id="sg-theme">Theme</h2>
      <div class="row" role="group" aria-labelledby="sg-theme">
        <SbButton
          v-for="option in FAMILY_THEMES"
          :key="option"
          :variant="theme === option ? 'primary' : 'secondary'"
          :aria-pressed="theme === option"
          @click="pickTheme(option)"
        >
          {{ themeNames[option] }}
        </SbButton>
      </div>
      <ul class="swatches">
        <li v-for="swatch in swatches" :key="swatch">
          <span class="swatches__chip" :style="{ backgroundColor: `var(--sb-color-${swatch})` }" />
          <code>--sb-color-{{ swatch }}</code>
        </li>
      </ul>
    </section>

    <section aria-labelledby="sg-type">
      <h2 id="sg-type">Schrift und Logo</h2>
      <p class="type-sample type-sample--heading">Lora für Überschriften und die Wortmarke</p>
      <p class="type-sample">
        Nunito Sans für allen übrigen Text: gut lesbar auch klein und auf dem Handy im Laden.
      </p>
      <div class="row row--end">
        <SbLogo :size="64" wordmark />
        <SbLogo :size="40" label="Sevenbowls" />
        <SbLogo :size="24" label="Sevenbowls" />
        <SbLogo :size="16" label="Sevenbowls" />
      </div>
    </section>

    <section aria-labelledby="sg-buttons">
      <h2 id="sg-buttons">Knöpfe</h2>
      <div class="row">
        <SbButton :icon="faCalendarPlus">Einplanen</SbButton>
        <SbButton variant="secondary">Abbrechen</SbButton>
        <SbButton disabled title="Dazu fehlt dir die Berechtigung.">Löschen</SbButton>
        <SbButton variant="ghost" icon-only :icon="faRepeat" aria-label="Neu würfeln" />
      </div>
    </section>

    <section aria-labelledby="sg-badges">
      <h2 id="sg-badges">Badges</h2>
      <p>Die Bedeutung trägt immer der Text, nie die Farbe allein.</p>
      <div class="row">
        <SbBadge tone="primary" :icon="faSnowflake">Winter</SbBadge>
        <SbBadge tone="secondary" :icon="faLeaf">vegetarisch</SbBadge>
        <SbBadge>selten</SbBadge>
      </div>
    </section>

    <section aria-labelledby="sg-categories">
      <h2 id="sg-categories">Warengruppen</h2>
      <p>
        Symbol auf einer Kachel in der Farbe der Gruppe, der Name daneben. Die Farben sind in jedem
        Theme gleich; nur Hell und Dunkel unterscheiden sich.
      </p>
      <div class="row">
        <SbCategoryChip
          v-for="category in DEFAULT_CATEGORIES"
          :key="category.key"
          :color="category.color"
          :icon="category.icon"
          :label="category.key"
        />
      </div>
      <div class="row">
        <SbCategoryChip
          v-for="color in CATEGORY_COLORS"
          :key="color"
          :color="color"
          icon="carrot"
          size="l"
        />
      </div>
    </section>

    <section aria-labelledby="sg-pictures">
      <h2 id="sg-pictures">Bilder der Zutaten</h2>
      <p>
        Ein Bild aus dem mitgelieferten Satz auf einer runden Kachel, sonst das Symbol der
        Warengruppe in deren Farbe. Immer neben dem Namen, deshalb für Screenreader verborgen.
      </p>
      <div class="row">
        <SbIngredientPicture picture="onion" size="s" />
        <SbIngredientPicture picture="onion" />
        <SbIngredientPicture picture="onion" size="l" />
        <SbIngredientPicture :picture="null" :category="{ color: 'green', icon: 'carrot' }" />
        <SbIngredientPicture :picture="null" :category="{ color: 'gray', icon: 'box' }" size="l" />
      </div>
      <div class="row">
        <SbIngredientPicture
          v-for="picture in INGREDIENT_PICTURES"
          :key="picture"
          :picture="picture"
          size="l"
        />
      </div>
    </section>

    <section aria-labelledby="sg-fields">
      <h2 id="sg-fields">Eingaben</h2>
      <div class="sb-form fields">
        <SbTextField v-model="name" label="Name des Gerichts" required />
        <SbTextField
          v-model="servings"
          label="Portionen"
          hint="Für wie viele Personen das Rezept reicht."
          error="Bitte eine Zahl angeben."
        />
        <SbTypeahead
          v-model="ingredient"
          label="Zutat"
          :options="ingredients"
          allow-create
          create-noun="Zutat"
          @create="createIngredient"
        />
        <SbToggle v-model="kidFriendly" label="Für Kinder geeignet" />
        <SbToggle v-model="archived" label="Archiviert (nicht änderbar)" disabled />
        <SbTextArea v-model="method" label="Zubereitung" :rows="3" />
        <SbChoiceChips
          v-model="seasons"
          multiple
          legend="Monate (Mehrfachwahl)"
          hint="Keiner gewählt: das ganze Jahr."
          :options="[
            { value: '9', label: 'Sep', longLabel: 'September' },
            { value: '10', label: 'Okt', longLabel: 'Oktober' },
            { value: '11', label: 'Nov', longLabel: 'November' },
            { value: '12', label: 'Dez', longLabel: 'Dezember' },
          ]"
        />
        <SbChoiceChips
          v-model="frequency"
          legend="Häufigkeit (Einfachwahl)"
          :options="[
            { value: 'often', label: 'Häufig' },
            { value: 'normal', label: 'Normal' },
            { value: 'rare', label: 'Selten' },
          ]"
        />
      </div>
    </section>

    <section aria-labelledby="sg-dialog">
      <h2 id="sg-dialog">Dialog</h2>
      <SbButton variant="secondary" @click="isDialogOpen = true">Dialog öffnen</SbButton>
      <SbDialog :open="isDialogOpen" title="Gericht einplanen" @close="isDialogOpen = false">
        <form class="sb-form" @submit.prevent="isDialogOpen = false">
          <SbTextField v-model="name" label="Gericht" />
          <SbTypeahead
            v-model="ingredient"
            label="Zutat"
            :options="ingredients"
            allow-create
            create-noun="Zutat"
            @create="createIngredient"
          />
          <p v-for="n in 8" :key="n">
            Absatz {{ n }}: Der Körper scrollt, Kopf und Fuß bleiben stehen.
          </p>
        </form>
        <template #footer>
          <SbButton variant="secondary" @click="isDialogOpen = false">Abbrechen</SbButton>
          <SbButton @click="isDialogOpen = false">Einplanen</SbButton>
        </template>
      </SbDialog>
    </section>

    <section aria-labelledby="sg-cards">
      <h2 id="sg-cards">Gerichte</h2>
      <div class="cards">
        <SbDishCard
          title="Linsensuppe mit Möhren"
          :image-url="sampleImage"
          :rating="5"
          :kids="2"
          meta="45 Min."
          to="/styleguide"
        >
          <template #badges>
            <SbBadge tone="primary" :icon="faSnowflake">Winter</SbBadge>
            <SbBadge tone="secondary" :icon="faLeaf">vegetarisch</SbBadge>
          </template>
        </SbDishCard>
        <SbDishCard title="Ofengemüse mit Feta" :rating="4" :kids="3" meta="35 Min.">
          <template #badges>
            <SbBadge>oft</SbBadge>
          </template>
        </SbDishCard>
        <SbDishCard title="Pfannkuchen" :kids="3" />
      </div>
    </section>

    <section aria-labelledby="sg-list">
      <h2 id="sg-list">Einkaufsliste</h2>
      <ul class="check-list">
        <li v-for="item in shopping" :key="item.id">
          <SbCheckItem
            v-model:checked="item.checked"
            :label="item.label"
            :quantity="item.quantity"
            :note="item.note"
          >
            <template #picture>
              <SbIngredientPicture
                :picture="item.picture"
                :category="{ color: 'green', icon: 'carrot' }"
              />
            </template>
          </SbCheckItem>
        </li>
      </ul>
    </section>
  </main>
</template>

<style scoped>
.style-guide {
  display: flex;
  flex-direction: column;
  gap: 2.5rem;
  max-width: 64rem;
  margin: 0 auto;
  padding: 2rem 1rem 4rem;
}

.style-guide__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 1rem 1.5rem;
}

.style-guide__head h1 {
  margin: 0;
  font-size: 2.25rem;
}

.style-guide__head p {
  margin: 0.25rem 0 0;
  max-width: 60ch;
  color: var(--sb-color-text-muted);
}

h2 {
  margin: 0 0 1rem;
  font-size: 1.5rem;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.row--end {
  align-items: flex-end;
  gap: 1.5rem;
}

.swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
  gap: 0.5rem 1rem;
  margin: 1.25rem 0 0;
  padding: 0;
  list-style: none;
}

.swatches li {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.swatches__chip {
  flex: none;
  width: 2rem;
  height: 2rem;
  border: 1px solid var(--sb-color-control-border);
  border-radius: var(--sb-radius-s);
}

.swatches code {
  font-size: 0.875rem;
  overflow-wrap: anywhere;
}

.type-sample {
  margin: 0 0 0.5rem;
  font-size: 1.0625rem;
}

.type-sample--heading {
  font-family: var(--sb-font-heading);
  font-size: 1.75rem;
  font-weight: 600;
}

.fields {
  max-width: 28rem;
}

.cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
  gap: 1rem;
}

.check-list {
  max-width: 32rem;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: hidden;
  border: 1px solid var(--sb-color-border);
  border-radius: var(--sb-radius-l);
  background-color: var(--sb-color-surface);
}

.check-list li + li {
  border-top: 1px solid var(--sb-color-border);
}
</style>
