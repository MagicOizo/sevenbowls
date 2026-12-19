import { DISH_LIMITS, isHttpUrl, type RecipeImport } from '@sevenbowls/shared';
import { Parser } from 'htmlparser2';

/**
 * Reads a recipe out of a web page (Notes/sevenbowls-plan.md §2.6, Slice 14).
 * First choice is the schema.org recipe most recipe sites embed as JSON-LD
 * for search engines; without one, the `og:` data a link preview uses gives a
 * title and a picture. Everything in the page is somebody else's text: it is
 * reduced to plain text within the dish's limits, and nothing of it runs.
 */

/** An ingredient line longer than this is prose, not an ingredient. */
const LINE_MAX_LENGTH = 300;
/** How deep a recipe may sit inside a page's data. */
const MAX_DEPTH = 8;

type Json = unknown;
type JsonObject = Record<string, Json>;

const isObject = (value: Json): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = (value: Json): Json[] =>
  Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];

// --- text ---------------------------------------------------------------------

const BLOCKS = new Set(['p', 'br', 'li', 'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'tr']);

/** Markup and entities gone, block elements as line breaks. */
function plainText(value: string): string {
  let text = value;
  if (/[<&]/.test(value)) {
    text = '';
    let hidden = 0;
    const parser = new Parser({
      onopentag: (name) => {
        if (name === 'script' || name === 'style') hidden += 1;
        if (BLOCKS.has(name)) text += '\n';
      },
      ontext: (data) => {
        if (hidden === 0) text += data;
      },
      onclosetag: (name) => {
        if (name === 'script' || name === 'style') hidden -= 1;
        if (BLOCKS.has(name) && name !== 'br') text += '\n';
      },
    });
    parser.end(value);
  }
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{C}\n\t]/gu, '')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Cut at a word, with an ellipsis, when it is too long. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  // Not through the middle of an emoji.
  const end = (space > max / 2 ? head.slice(0, space) : head).replace(/[\ud800-\udbff]$/, '');
  return `${end.trimEnd()}…`;
}

function oneLine(value: Json, max: number): string | null {
  const first = listOf(value)[0];
  if (typeof first !== 'string') return null;
  const text = plainText(first).replace(/\s+/g, ' ');
  return text === '' ? null : cut(text, max);
}

// --- the page ------------------------------------------------------------------

interface PageData {
  title: string;
  meta: Map<string, string>;
  jsonLd: string[];
}

function readPage(html: string): PageData {
  const page: PageData = { title: '', meta: new Map(), jsonLd: [] };
  let inside: 'title' | 'jsonLd' | null = null;
  let titleDone = false;
  let script = '';
  const parser = new Parser({
    onopentag: (name, attributes) => {
      if (name === 'meta') {
        const key = (attributes.property ?? attributes.name)?.trim().toLowerCase();
        const content = attributes.content?.trim();
        if (key && content && !page.meta.has(key)) page.meta.set(key, content);
      } else if (name === 'title' && !titleDone) {
        inside = 'title';
      } else if (
        name === 'script' &&
        /^application\/ld\+json\b/i.test(attributes.type?.trim() ?? '')
      ) {
        inside = 'jsonLd';
        script = '';
      }
    },
    ontext: (text) => {
      if (inside === 'title') page.title += text;
      else if (inside === 'jsonLd') script += text;
    },
    onclosetag: (name) => {
      if (name === 'title' && inside === 'title') {
        titleDone = true;
        inside = null;
      } else if (name === 'script' && inside === 'jsonLd') {
        page.jsonLd.push(script);
        inside = null;
      }
    },
  });
  parser.end(html);
  return page;
}

/** Many sites put raw line breaks into their JSON strings; a browser's search engine forgives that. */
function parseJson(text: string): Json {
  const source = text.replace(/^\s*(?:<!--|\/\*<!\[CDATA\[\*\/)|(?:-->|\/\*\]\]>\*\/)\s*$/g, '');
  try {
    return JSON.parse(source);
  } catch {
    try {
      // eslint-disable-next-line no-control-regex -- exactly these are invalid in JSON
      return JSON.parse(source.replace(/[\u0000-\u001f]+/g, ' '));
    } catch {
      return null;
    }
  }
}

const isRecipe = (node: JsonObject): boolean =>
  listOf(node['@type']).some(
    (type) =>
      typeof type === 'string' && /^(?:https?:\/\/schema\.org\/|schema:)?Recipe$/.test(type),
  );

/** The first recipe in a page's data: at the top, in `@graph`, or as what the page is about. */
function findRecipe(value: Json, depth = 0): JsonObject | null {
  if (depth > MAX_DEPTH) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findRecipe(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isObject(value)) return null;
  if (isRecipe(value)) return value;
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item']) {
    const found = findRecipe(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

// --- the recipe's fields ---------------------------------------------------------

/** "PT1H30M" → 90; null for nothing, zero, or more than a dish may have. */
export function isoMinutes(value: Json): number | null {
  if (typeof value !== 'string') return null;
  const match =
    /^P(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i.exec(
      value.trim(),
    );
  if (!match) return null;
  const part = (index: number) => Number((match[index] ?? '0').replace(',', '.'));
  const minutes = Math.ceil(part(1) * 1440 + part(2) * 60 + part(3) + part(4) / 60);
  return minutes >= 1 && minutes <= DISH_LIMITS.maxPrepMinutes ? minutes : null;
}

function minutesOf(recipe: JsonObject): number | null {
  const total = isoMinutes(recipe.totalTime);
  if (total !== null) return total;
  const sum = (isoMinutes(recipe.prepTime) ?? 0) + (isoMinutes(recipe.cookTime) ?? 0);
  return sum >= 1 && sum <= DISH_LIMITS.maxPrepMinutes ? sum : null;
}

/** The first whole number of "4 Portionen", 4, ["4", "4 servings"]. */
function servingsOf(value: Json): number | null {
  for (const entry of listOf(value)) {
    const raw = isObject(entry) ? entry.value : entry;
    if (typeof raw !== 'string' && typeof raw !== 'number') continue;
    const number = Number(/\d+/.exec(String(raw))?.[0] ?? 0);
    if (number >= 1 && number <= DISH_LIMITS.maxServings) return number;
  }
  return null;
}

/** The steps, one paragraph each; a section's name stands above its steps. */
function steps(value: Json, depth = 0): string[] {
  if (depth > MAX_DEPTH) return [];
  return listOf(value).flatMap((entry) => {
    if (typeof entry === 'string') return [plainText(entry)];
    if (!isObject(entry)) return [];
    if (entry.itemListElement !== undefined) {
      const inner = steps(entry.itemListElement, depth + 1);
      const name = oneLine(entry.name, LINE_MAX_LENGTH);
      return name === null ? inner : [name, ...inner];
    }
    const text = entry.text ?? entry.name ?? entry.item;
    return typeof text === 'string' ? [plainText(text)] : steps(text, depth + 1);
  });
}

function instructionsOf(value: Json): string | null {
  const text = steps(value)
    .filter((step) => step !== '')
    .join('\n\n');
  return text === '' ? null : cut(text, DISH_LIMITS.instructionsMaxLength);
}

function ingredientsOf(recipe: JsonObject): string[] {
  const value = recipe.recipeIngredient ?? recipe.ingredients;
  // A single text holds one ingredient per line.
  const lines = listOf(value).flatMap((entry) =>
    typeof entry === 'string' ? plainText(entry).split('\n') : [],
  );
  return lines
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, DISH_LIMITS.maxLines)
    .map((line) => cut(line, LINE_MAX_LENGTH));
}

/** The first usable address of a picture, absolute. */
function imageOf(value: Json, base: string, depth = 0): string | null {
  if (depth > MAX_DEPTH) return null;
  for (const entry of listOf(value)) {
    const found =
      typeof entry === 'string'
        ? absolute(entry, base)
        : isObject(entry)
          ? imageOf(entry.url ?? entry.contentUrl, base, depth + 1)
          : null;
    if (found !== null) return found;
  }
  return null;
}

function absolute(address: string, base: string): string | null {
  const value = address.trim();
  if (value === '' || !URL.canParse(value, base)) return null;
  const { href } = new URL(value, base);
  return isHttpUrl(href) ? href : null;
}

/** What the page offers; null when there is nothing at all to take over. */
export function extractRecipe(html: string, url: string): RecipeImport | null {
  const page = readPage(html);
  const recipe = findRecipe(page.jsonLd.map(parseJson));
  const { meta } = page;
  const pageName = oneLine(meta.get('og:title') ?? page.title, DISH_LIMITS.nameMaxLength);
  const pageImage = imageOf(
    [
      meta.get('og:image:secure_url') ?? '',
      meta.get('og:image') ?? '',
      meta.get('twitter:image') ?? '',
    ],
    url,
  );
  if (recipe) {
    return {
      structured: true,
      name: oneLine(recipe.name, DISH_LIMITS.nameMaxLength) ?? pageName,
      description: oneLine(recipe.description, DISH_LIMITS.descriptionMaxLength),
      prepMinutes: minutesOf(recipe),
      servings: servingsOf(recipe.recipeYield ?? recipe.yield),
      instructions: instructionsOf(recipe.recipeInstructions),
      ingredients: ingredientsOf(recipe),
      imageUrl: imageOf(recipe.image, url) ?? pageImage,
    };
  }
  const description = oneLine(meta.get('og:description'), DISH_LIMITS.descriptionMaxLength);
  if (pageName === null && pageImage === null && description === null) return null;
  return {
    structured: false,
    name: pageName,
    description,
    prepMinutes: null,
    servings: null,
    instructions: null,
    ingredients: [],
    imageUrl: pageImage,
  };
}

/** The page's text in its own character set: a BOM, the header, a `<meta>`, else UTF-8. */
export function decodeHtml(body: Buffer, contentType: string): string {
  const head = body.subarray(0, 2048).toString('latin1');
  const label =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ??
    'utf-8';
  const utf8Bom = body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf;
  try {
    return new TextDecoder(utf8Bom ? 'utf-8' : label).decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}
