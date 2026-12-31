/**
 * The pictures an ingredient can show (Slice 44, Notes/sevenbowls-plan.md
 * §2.3): a set that ships with the app, no uploads. An ingredient stores one
 * of these names or none; without one it shows its category's icon. The web
 * app maps each name to its image (lib/ingredient-pictures.ts), and a test
 * holds the two lists together. A picture may serve many ingredients —
 * `cheese` stands for parmesan, feta and grated cheese alike.
 *
 * The names stay; what a picture looks like may change (Slice 45 brings
 * photos where good free ones exist). A name dropped from this list later
 * reads as no picture, so the column needs no list of its own.
 */
export const INGREDIENT_PICTURES = [
  // Vegetables
  'onion',
  'garlic',
  'potato',
  'sweet_potato',
  'carrot',
  'bell_pepper',
  'tomato',
  'cucumber',
  'eggplant',
  'broccoli',
  'mushroom',
  'leafy_greens',
  'ginger',
  'corn',
  'peas',
  'beans',
  'avocado',
  'olive',
  'chili',
  'herbs',
  // Fruit
  'lemon',
  'lime',
  'apple',
  'pear',
  'orange',
  'banana',
  'grapes',
  'strawberry',
  'blueberries',
  'cherries',
  'peach',
  'kiwi',
  'pineapple',
  'mango',
  'watermelon',
  'coconut',
  // Bakery
  'bread',
  'baguette',
  'bagel',
  'flatbread',
  // Dairy and eggs
  'milk',
  'butter',
  'cheese',
  'yogurt',
  'egg',
  // Meat and fish
  'meat',
  'poultry',
  'bacon',
  'sausage',
  'ham',
  'fish',
  'shrimp',
  // Pantry
  'pasta',
  'rice',
  'grain',
  'soup',
  'curry',
  'can',
  'jar',
  'oil',
  'salt',
  'honey',
  'peanuts',
  'chestnut',
  'chocolate',
  'sweets',
  // Drinks
  'juice',
  'wine',
] as const;

export type IngredientPicture = (typeof INGREDIENT_PICTURES)[number];

export function isIngredientPicture(value: unknown): value is IngredientPicture {
  return typeof value === 'string' && (INGREDIENT_PICTURES as readonly string[]).includes(value);
}

/** What a stored name means: a picture of the set, or none for a name it no longer has. */
export function knownIngredientPicture(value: string | null | undefined): IngredientPicture | null {
  return isIngredientPicture(value) ? value : null;
}
