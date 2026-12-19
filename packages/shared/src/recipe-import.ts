/**
 * What the API reads from a recipe page (Notes/sevenbowls-plan.md §2.6,
 * Slice 14). A preview: nothing of it is stored until the family saves it.
 * Every text is plain, without markup, and within DISH_LIMITS.
 */
export interface RecipeImport {
  /**
   * Whether the page described its recipe in a machine-readable way
   * (schema.org). Without it, only a title, a picture and a short text can
   * be there.
   */
  structured: boolean;
  name: string | null;
  description: string | null;
  prepMinutes: number | null;
  servings: number | null;
  instructions: string | null;
  /** The ingredient lines as the page has them, e.g. "2 EL Olivenöl". */
  ingredients: string[];
  /** Where the page's picture is; POST /dishes/:id/image/import fetches it. */
  imageUrl: string | null;
}
