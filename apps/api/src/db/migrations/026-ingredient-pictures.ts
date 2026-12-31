import { withTransaction } from '../transaction.js';
import type { MigrationContext } from '../umzug.js';

/*
 * The starter set's names and pictures as they stood when this migration was
 * written (Slice 44): German, English, picture. Spelled out instead of
 * imported from catalog/default-ingredients.ts, as a migration is history.
 */
const PICTURES: readonly (readonly [string, string, string])[] = [
  ['Zwiebeln', 'Onions', 'onion'],
  ['Rote Zwiebeln', 'Red onions', 'onion'],
  ['Knoblauch', 'Garlic', 'garlic'],
  ['Kartoffeln', 'Potatoes', 'potato'],
  ['Süßkartoffeln', 'Sweet potatoes', 'sweet_potato'],
  ['Möhren', 'Carrots', 'carrot'],
  ['Paprika', 'Bell peppers', 'bell_pepper'],
  ['Tomaten', 'Tomatoes', 'tomato'],
  ['Cherrytomaten', 'Cherry tomatoes', 'tomato'],
  ['Gurke', 'Cucumber', 'cucumber'],
  ['Zucchini', 'Zucchini', 'cucumber'],
  ['Aubergine', 'Eggplant', 'eggplant'],
  ['Brokkoli', 'Broccoli', 'broccoli'],
  ['Champignons', 'Mushrooms', 'mushroom'],
  ['Spinat', 'Spinach', 'leafy_greens'],
  ['Kopfsalat', 'Lettuce', 'leafy_greens'],
  ['Ingwer', 'Ginger', 'ginger'],
  ['Zitronen', 'Lemons', 'lemon'],
  ['Limetten', 'Limes', 'lime'],
  ['Äpfel', 'Apples', 'apple'],
  ['Bananen', 'Bananas', 'banana'],
  ['Petersilie', 'Parsley', 'herbs'],
  ['Basilikum', 'Basil', 'herbs'],
  ['Schnittlauch', 'Chives', 'herbs'],
  ['Koriander', 'Cilantro', 'herbs'],
  ['Brot', 'Bread', 'bread'],
  ['Brötchen', 'Bread rolls', 'baguette'],
  ['Toastbrot', 'Sandwich bread', 'bread'],
  ['Tortillas', 'Tortillas', 'flatbread'],
  ['Milch', 'Milk', 'milk'],
  ['Butter', 'Butter', 'butter'],
  ['Eier', 'Eggs', 'egg'],
  ['Sahne', 'Cream', 'milk'],
  ['Schmand', 'Sour cream', 'yogurt'],
  ['Crème fraîche', 'Crème fraîche', 'yogurt'],
  ['Joghurt', 'Yogurt', 'yogurt'],
  ['Quark', 'Quark', 'yogurt'],
  ['Reibekäse', 'Grated cheese', 'cheese'],
  ['Parmesan', 'Parmesan', 'cheese'],
  ['Mozzarella', 'Mozzarella', 'cheese'],
  ['Feta', 'Feta', 'cheese'],
  ['Hackfleisch', 'Ground meat', 'meat'],
  ['Hähnchenbrust', 'Chicken breast', 'poultry'],
  ['Speck', 'Bacon', 'bacon'],
  ['Würstchen', 'Sausages', 'sausage'],
  ['Kochschinken', 'Ham', 'ham'],
  ['Lachs', 'Salmon', 'fish'],
  ['Erbsen (TK)', 'Frozen peas', 'peas'],
  ['Beeren (TK)', 'Frozen berries', 'blueberries'],
  ['Nudeln', 'Pasta', 'pasta'],
  ['Spaghetti', 'Spaghetti', 'pasta'],
  ['Reis', 'Rice', 'rice'],
  ['Rote Linsen', 'Red lentils', 'beans'],
  ['Haferflocken', 'Rolled oats', 'grain'],
  ['Paniermehl', 'Breadcrumbs', 'bread'],
  ['Gemüsebrühe', 'Vegetable stock', 'soup'],
  ['Gehackte Tomaten', 'Chopped tomatoes', 'can'],
  ['Passierte Tomaten', 'Passata', 'can'],
  ['Tomatenmark', 'Tomato paste', 'can'],
  ['Kichererbsen', 'Chickpeas', 'beans'],
  ['Kidneybohnen', 'Kidney beans', 'beans'],
  ['Mais', 'Sweetcorn', 'corn'],
  ['Kokosmilch', 'Coconut milk', 'coconut'],
  ['Mehl', 'Flour', 'grain'],
  ['Honig', 'Honey', 'honey'],
  ['Salz', 'Salt', 'salt'],
  ['Paprikapulver', 'Paprika', 'chili'],
  ['Currypulver', 'Curry powder', 'curry'],
  ['Oregano', 'Oregano', 'herbs'],
  ['Chiliflocken', 'Chili flakes', 'chili'],
  ['Olivenöl', 'Olive oil', 'olive'],
  ['Rapsöl', 'Canola oil', 'oil'],
  ['Senf', 'Mustard', 'jar'],
];

/**
 * A picture for each ingredient (Slice 44, Notes/sevenbowls-plan.md §2.3):
 * the name of one of the set that ships with the app (INGREDIENT_PICTURES in
 * @sevenbowls/shared), or none. No list in the CHECK: the set may change
 * without a migration, and a name it no longer has reads as none.
 *
 * The ingredients there are — those in the trash too, as they may come back —
 * get the picture of the starter set's entry of their name, in either language
 * and any case, the family's own language first. Compared in JavaScript, not by lower(), which may know only
 * ASCII. The migration runs as the owner, whom row-level security does not
 * hold back; it reads and writes every family's rows by their IDs.
 */
export async function up({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query(
      `ALTER TABLE ingredients ADD COLUMN picture text CHECK (picture ~ '^[a-z_]{1,40}$')`,
    );
    // The family's own language first: "Paprika" is the vegetable in German
    // and the spice in English.
    const byName = {
      de: new Map(PICTURES.map(([de, , picture]) => [de.toLowerCase(), picture])),
      en: new Map(PICTURES.map(([, en, picture]) => [en.toLowerCase(), picture])),
    };
    const ingredients = await client.query<{ id: string; name: string; locale: string }>(
      'SELECT i.id, i.name, f.locale FROM ingredients i JOIN families f ON f.id = i.family_id',
    );
    for (const row of ingredients.rows) {
      const name = row.name.trim().toLowerCase();
      const [own, other] = row.locale === 'en' ? [byName.en, byName.de] : [byName.de, byName.en];
      const picture = own.get(name) ?? other.get(name);
      if (picture === undefined) continue;
      await client.query('UPDATE ingredients SET picture = $2 WHERE id = $1', [row.id, picture]);
    }
  });
}

/** Back to the schema of migration 025. */
export async function down({ context: pool }: MigrationContext): Promise<void> {
  await withTransaction(pool, async (client) => {
    await client.query('ALTER TABLE ingredients DROP COLUMN picture');
  });
}
