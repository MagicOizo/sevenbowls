import {
  type DefaultCategoryKey,
  type DefaultIngredient,
  type IngredientPicture,
  LOCALES,
  type Locale,
  OTHER_CATEGORY,
  STAPLE_CATEGORY,
  type Unit,
} from '@sevenbowls/shared';

import type { Queryable } from '../db/pool.js';
import { generateId } from '../lib/ids.js';

/** One ingredient of the starter set: named in every language, never stored by its key. */
interface DefaultIngredientEntry {
  key: string;
  names: Record<Locale, string>;
  category: Exclude<DefaultCategoryKey, typeof OTHER_CATEGORY>;
  unit: Unit | null;
}

const entry = (
  key: string,
  de: string,
  en: string,
  category: DefaultIngredientEntry['category'],
  unit: Unit | null,
): DefaultIngredientEntry => ({ key, names: { de, en }, category, unit });

/**
 * The starter set of a new family's catalogue (Slice 42, decided with the
 * author 2026-12-31): the common basics of a home kitchen, no household or
 * hygiene goods. A family gets them as plain names in its language — they are
 * its own from then on, renamed, moved or deleted like any other — and can add
 * what it lacks later from the ingredients page. The keys only name an entry
 * between the web app and the API.
 */
export const DEFAULT_INGREDIENTS: readonly DefaultIngredientEntry[] = [
  entry('onion', 'Zwiebeln', 'Onions', 'produce', 'piece'),
  entry('red_onion', 'Rote Zwiebeln', 'Red onions', 'produce', 'piece'),
  entry('garlic', 'Knoblauch', 'Garlic', 'produce', 'clove'),
  entry('potato', 'Kartoffeln', 'Potatoes', 'produce', 'g'),
  entry('sweet_potato', 'Süßkartoffeln', 'Sweet potatoes', 'produce', 'piece'),
  entry('carrot', 'Möhren', 'Carrots', 'produce', 'g'),
  entry('leek', 'Lauch', 'Leek', 'produce', 'piece'),
  entry('bell_pepper', 'Paprika', 'Bell peppers', 'produce', 'piece'),
  entry('tomato', 'Tomaten', 'Tomatoes', 'produce', 'g'),
  entry('cherry_tomato', 'Cherrytomaten', 'Cherry tomatoes', 'produce', 'g'),
  entry('cucumber', 'Gurke', 'Cucumber', 'produce', 'piece'),
  entry('zucchini', 'Zucchini', 'Zucchini', 'produce', 'piece'),
  entry('eggplant', 'Aubergine', 'Eggplant', 'produce', 'piece'),
  entry('broccoli', 'Brokkoli', 'Broccoli', 'produce', 'piece'),
  entry('cauliflower', 'Blumenkohl', 'Cauliflower', 'produce', 'piece'),
  entry('mushrooms', 'Champignons', 'Mushrooms', 'produce', 'g'),
  entry('spinach', 'Spinat', 'Spinach', 'produce', 'g'),
  entry('lettuce', 'Kopfsalat', 'Lettuce', 'produce', 'piece'),
  entry('spring_onion', 'Frühlingszwiebeln', 'Spring onions', 'produce', 'bunch'),
  entry('ginger', 'Ingwer', 'Ginger', 'produce', 'g'),
  entry('lemon', 'Zitronen', 'Lemons', 'produce', 'piece'),
  entry('lime', 'Limetten', 'Limes', 'produce', 'piece'),
  entry('apple', 'Äpfel', 'Apples', 'produce', 'piece'),
  entry('banana', 'Bananen', 'Bananas', 'produce', 'piece'),
  entry('parsley', 'Petersilie', 'Parsley', 'produce', 'bunch'),
  entry('basil', 'Basilikum', 'Basil', 'produce', 'bunch'),
  entry('chives', 'Schnittlauch', 'Chives', 'produce', 'bunch'),
  entry('cilantro', 'Koriander', 'Cilantro', 'produce', 'bunch'),

  entry('bread', 'Brot', 'Bread', 'bakery', 'slice'),
  entry('bread_rolls', 'Brötchen', 'Bread rolls', 'bakery', 'piece'),
  entry('sandwich_bread', 'Toastbrot', 'Sandwich bread', 'bakery', 'slice'),
  entry('tortillas', 'Tortillas', 'Tortillas', 'bakery', 'piece'),

  entry('milk', 'Milch', 'Milk', 'dairy', 'ml'),
  entry('butter', 'Butter', 'Butter', 'dairy', 'g'),
  entry('eggs', 'Eier', 'Eggs', 'dairy', 'piece'),
  entry('cream', 'Sahne', 'Cream', 'dairy', 'ml'),
  entry('sour_cream', 'Schmand', 'Sour cream', 'dairy', 'g'),
  entry('creme_fraiche', 'Crème fraîche', 'Crème fraîche', 'dairy', 'g'),
  entry('yogurt', 'Joghurt', 'Yogurt', 'dairy', 'g'),
  entry('quark', 'Quark', 'Quark', 'dairy', 'g'),
  entry('grated_cheese', 'Reibekäse', 'Grated cheese', 'dairy', 'g'),
  entry('parmesan', 'Parmesan', 'Parmesan', 'dairy', 'g'),
  entry('mozzarella', 'Mozzarella', 'Mozzarella', 'dairy', 'g'),
  entry('feta', 'Feta', 'Feta', 'dairy', 'g'),

  entry('ground_meat', 'Hackfleisch', 'Ground meat', 'meat_fish', 'g'),
  entry('chicken_breast', 'Hähnchenbrust', 'Chicken breast', 'meat_fish', 'g'),
  entry('bacon', 'Speck', 'Bacon', 'meat_fish', 'g'),
  entry('sausages', 'Würstchen', 'Sausages', 'meat_fish', 'piece'),
  entry('ham', 'Kochschinken', 'Ham', 'meat_fish', 'slice'),
  entry('salmon', 'Lachs', 'Salmon', 'meat_fish', 'g'),

  entry('frozen_peas', 'Erbsen (TK)', 'Frozen peas', 'frozen', 'g'),
  entry('frozen_berries', 'Beeren (TK)', 'Frozen berries', 'frozen', 'g'),

  entry('pasta', 'Nudeln', 'Pasta', 'dry_goods', 'g'),
  entry('spaghetti', 'Spaghetti', 'Spaghetti', 'dry_goods', 'g'),
  entry('rice', 'Reis', 'Rice', 'dry_goods', 'g'),
  entry('red_lentils', 'Rote Linsen', 'Red lentils', 'dry_goods', 'g'),
  entry('couscous', 'Couscous', 'Couscous', 'dry_goods', 'g'),
  entry('rolled_oats', 'Haferflocken', 'Rolled oats', 'dry_goods', 'g'),
  entry('breadcrumbs', 'Paniermehl', 'Breadcrumbs', 'dry_goods', 'g'),
  entry('vegetable_stock', 'Gemüsebrühe', 'Vegetable stock', 'dry_goods', 'ml'),

  entry('chopped_tomatoes', 'Gehackte Tomaten', 'Chopped tomatoes', 'canned', 'can'),
  entry('passata', 'Passierte Tomaten', 'Passata', 'canned', 'ml'),
  entry('tomato_paste', 'Tomatenmark', 'Tomato paste', 'canned', 'tbsp'),
  entry('chickpeas', 'Kichererbsen', 'Chickpeas', 'canned', 'can'),
  entry('kidney_beans', 'Kidneybohnen', 'Kidney beans', 'canned', 'can'),
  entry('sweetcorn', 'Mais', 'Sweetcorn', 'canned', 'can'),
  entry('coconut_milk', 'Kokosmilch', 'Coconut milk', 'canned', 'can'),

  entry('flour', 'Mehl', 'Flour', 'baking', 'g'),
  entry('sugar', 'Zucker', 'Sugar', 'baking', 'g'),
  entry('baking_powder', 'Backpulver', 'Baking powder', 'baking', 'tsp'),
  entry('vanilla_sugar', 'Vanillezucker', 'Vanilla sugar', 'baking', 'pack'),
  entry('cornstarch', 'Speisestärke', 'Cornstarch', 'baking', 'tbsp'),
  entry('honey', 'Honig', 'Honey', 'baking', 'tbsp'),

  entry('salt', 'Salz', 'Salt', 'spices', 'pinch'),
  entry('black_pepper', 'Pfeffer', 'Black pepper', 'spices', 'pinch'),
  entry('paprika', 'Paprikapulver', 'Paprika', 'spices', 'tsp'),
  entry('cumin', 'Kreuzkümmel', 'Cumin', 'spices', 'tsp'),
  entry('curry_powder', 'Currypulver', 'Curry powder', 'spices', 'tsp'),
  entry('oregano', 'Oregano', 'Oregano', 'spices', 'tsp'),
  entry('nutmeg', 'Muskatnuss', 'Nutmeg', 'spices', 'pinch'),
  entry('chili_flakes', 'Chiliflocken', 'Chili flakes', 'spices', 'pinch'),
  entry('olive_oil', 'Olivenöl', 'Olive oil', 'spices', 'tbsp'),
  entry('canola_oil', 'Rapsöl', 'Canola oil', 'spices', 'tbsp'),
  entry('balsamic', 'Balsamico', 'Balsamic vinegar', 'spices', 'tbsp'),
  entry('soy_sauce', 'Sojasauce', 'Soy sauce', 'spices', 'tbsp'),
  entry('mustard', 'Senf', 'Mustard', 'spices', 'tsp'),
];

/**
 * The picture of each entry of the starter set (Slice 44); an entry left out
 * has none and shows its category's icon. Only what the set shows fairly:
 * no stand-in that would name the wrong thing (no chestnut for nutmeg).
 */
export const DEFAULT_PICTURES: Readonly<Record<string, IngredientPicture>> = {
  onion: 'onion',
  red_onion: 'onion',
  garlic: 'garlic',
  potato: 'potato',
  sweet_potato: 'sweet_potato',
  carrot: 'carrot',
  bell_pepper: 'bell_pepper',
  tomato: 'tomato',
  cherry_tomato: 'tomato',
  cucumber: 'cucumber',
  zucchini: 'cucumber',
  eggplant: 'eggplant',
  broccoli: 'broccoli',
  mushrooms: 'mushroom',
  spinach: 'leafy_greens',
  lettuce: 'leafy_greens',
  ginger: 'ginger',
  lemon: 'lemon',
  lime: 'lime',
  apple: 'apple',
  banana: 'banana',
  parsley: 'herbs',
  basil: 'herbs',
  chives: 'herbs',
  cilantro: 'herbs',
  bread: 'bread',
  bread_rolls: 'baguette',
  sandwich_bread: 'bread',
  tortillas: 'flatbread',
  milk: 'milk',
  butter: 'butter',
  eggs: 'egg',
  cream: 'milk',
  sour_cream: 'yogurt',
  creme_fraiche: 'yogurt',
  yogurt: 'yogurt',
  quark: 'yogurt',
  grated_cheese: 'cheese',
  parmesan: 'cheese',
  mozzarella: 'cheese',
  feta: 'cheese',
  ground_meat: 'meat',
  chicken_breast: 'poultry',
  bacon: 'bacon',
  sausages: 'sausage',
  ham: 'ham',
  salmon: 'fish',
  frozen_peas: 'peas',
  frozen_berries: 'blueberries',
  pasta: 'pasta',
  spaghetti: 'pasta',
  rice: 'rice',
  red_lentils: 'beans',
  rolled_oats: 'grain',
  breadcrumbs: 'bread',
  vegetable_stock: 'soup',
  chopped_tomatoes: 'can',
  passata: 'can',
  tomato_paste: 'can',
  chickpeas: 'beans',
  kidney_beans: 'beans',
  sweetcorn: 'corn',
  coconut_milk: 'coconut',
  flour: 'grain',
  honey: 'honey',
  salt: 'salt',
  paprika: 'chili',
  curry_powder: 'curry',
  oregano: 'herbs',
  chili_flakes: 'chili',
  olive_oil: 'olive',
  canola_oil: 'oil',
  mustard: 'jar',
};

/** The picture of an entry of the starter set; null for none. */
export function defaultPicture(key: string): IngredientPicture | null {
  return Object.hasOwn(DEFAULT_PICTURES, key) ? (DEFAULT_PICTURES[key] ?? null) : null;
}

/** How a name is compared: trimmed and lower-cased in JavaScript, not by SQL (see below). */
function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

const PICTURE_BY_NAME: Readonly<Record<Locale, ReadonlyMap<string, IngredientPicture>>> = {
  de: picturesByName('de'),
  en: picturesByName('en'),
};

function picturesByName(locale: Locale): ReadonlyMap<string, IngredientPicture> {
  return new Map(
    DEFAULT_INGREDIENTS.flatMap((item) => {
      const picture = defaultPicture(item.key);
      return picture === null ? [] : [[nameKey(item.names[locale]), picture] as const];
    }),
  );
}

/**
 * The picture a name brings (Slice 44): that of the starter set's entry of
 * this name, in any case — so "zwiebeln" a family typed itself shows the onion
 * too. The family's language first, then the other: "Paprika" is the
 * vegetable in German and the spice in English. Null for any other name.
 */
export function pictureForName(name: string, locale: Locale): IngredientPicture | null {
  const key = nameKey(name);
  const own = PICTURE_BY_NAME[locale].get(key);
  if (own !== undefined) return own;
  for (const other of LOCALES) {
    const found = PICTURE_BY_NAME[other].get(key);
    if (found !== undefined) return found;
  }
  return null;
}

/** Every key of the starter set, for the request schema. */
export const DEFAULT_INGREDIENT_KEYS: readonly string[] = DEFAULT_INGREDIENTS.map(
  (item) => item.key,
);

/**
 * The entries of the starter set the family does not have yet, resolved to
 * its categories: a name it has already — in any case, active or in the trash —
 * leaves the entry out, as what someone deleted should not come back; a
 * deleted default category sends the entry to `other`. Staples follow Slice
 * 22's rule, set outright so it holds in `other` too. Run inside the family;
 * scoped by `family_id` all the same, as the owner (dev seed, scripts) is not
 * held back by row-level security.
 */
export async function missingDefaultIngredients(
  client: Queryable,
  familyId: string,
  locale: Locale,
): Promise<DefaultIngredient[]> {
  const categories = await client.query<{ id: string; key: string | null }>(
    'SELECT id, key FROM categories WHERE family_id = $1 AND key IS NOT NULL',
    [familyId],
  );
  const names = await client.query<{ name: string }>(
    'SELECT name FROM ingredients WHERE family_id = $1',
    [familyId],
  );
  const byKey = new Map(categories.rows.map((row) => [row.key, row.id]));
  const other = byKey.get(OTHER_CATEGORY);
  if (other === undefined) throw new Error('A family without the category "other"');
  // Lower-cased here, not by SQL: the database's lower() may know only ASCII
  // (by its collation), and "Äpfel" must meet "ÄPFEL".
  const taken = new Set(names.rows.map((row) => row.name.toLowerCase()));
  return DEFAULT_INGREDIENTS.filter((item) => !taken.has(item.names[locale].toLowerCase())).map(
    (item) => ({
      key: item.key,
      name: item.names[locale],
      categoryId: byKey.get(item.category) ?? other,
      defaultUnit: item.unit,
      staple: item.category === STAPLE_CATEGORY,
      picture: defaultPicture(item.key),
    }),
  );
}

/**
 * Adds the entries of the starter set named by `keys` (or all) that the
 * family still lacks; how many it added. Run inside the family's transaction.
 */
export async function addDefaultIngredients(
  client: Queryable,
  familyId: string,
  locale: Locale,
  keys: readonly string[] | 'all',
): Promise<number> {
  const wanted = keys === 'all' ? null : new Set(keys);
  const missing = (await missingDefaultIngredients(client, familyId, locale)).filter(
    (item) => wanted === null || wanted.has(item.key),
  );
  for (const item of missing) {
    await client.query(
      `INSERT INTO ingredients (id, family_id, name, category_id, default_unit, staple, picture)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        generateId('ingredient'),
        familyId,
        item.name,
        item.categoryId,
        item.defaultUnit,
        item.staple,
        item.picture,
      ],
    );
  }
  return missing.length;
}
