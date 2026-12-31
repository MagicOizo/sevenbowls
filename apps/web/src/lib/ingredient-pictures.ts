import {
  type Category,
  type Ingredient,
  type IngredientPicture,
  knownIngredientPicture,
} from '@sevenbowls/shared';

/**
 * The image of each name in INGREDIENT_PICTURES (Slice 44): the WebP files
 * scripts/ingredient-pictures/build.ts writes, one per name. Bundled as
 * hashed files, so the service worker keeps them for offline use; a test
 * holds the files and the shared list together.
 */
const FILES = import.meta.glob<string>('../assets/ingredient-pictures/*.webp', {
  eager: true,
  // Files of their own, never `data:` URLs: the policy allows pictures only
  // from the app's own origin (img-src 'self'), and small ones would be inlined.
  query: '?url&no-inline',
  import: 'default',
});

export const INGREDIENT_PICTURE_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FILES).map(([path, url]) => [path.replace(/^.*\/|\.webp$/g, ''), url]),
);

/**
 * The address of an ingredient's picture; null for none, and for a name the
 * set does not have (an old offline copy, a picture dropped since).
 */
export function ingredientPictureUrl(
  picture: IngredientPicture | string | null | undefined,
): string | null {
  const known = knownIngredientPicture(picture);
  return known === null ? null : (INGREDIENT_PICTURE_URLS[known] ?? null);
}

/** What SbIngredientPicture draws for a row: the picture, and the category for its stand-in. */
export interface IngredientLook {
  picture: string | null;
  category: Pick<Category, 'color' | 'icon'> | null;
}

/**
 * The look of a row that names an ingredient of the catalogue, or a free
 * entry by its category alone. An ingredient no longer in the catalogue (a
 * deleted one in a dish) has none, and its row an empty tile.
 */
export function lookOf(
  ingredientId: string | null,
  categoryId: string | null,
  ingredients: readonly Pick<Ingredient, 'id' | 'categoryId' | 'picture'>[],
  categories: readonly Category[],
): IngredientLook {
  const ingredient =
    ingredientId === null ? undefined : ingredients.find((item) => item.id === ingredientId);
  const ofCategory = ingredient?.categoryId ?? categoryId;
  const category = categories.find((item) => item.id === ofCategory) ?? null;
  return { picture: ingredient?.picture ?? null, category };
}
