import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DISH_LIMITS } from '@sevenbowls/shared';

import { decodeHtml, extractRecipe, isoMinutes } from './extract.js';

const URL_ = 'https://rezepte.example/suppe/lauch';
const page = (data: unknown, head = '') =>
  `<!doctype html><html><head>${head}<script type="application/ld+json">${
    typeof data === 'string' ? data : JSON.stringify(data)
  }</script></head><body><h1>x</h1></body></html>`;

const RECIPE = {
  '@context': 'https://schema.org',
  '@type': 'Recipe',
  name: 'Lauchsuppe &amp; Brot',
  description: '<p>Cremig,\n schnell.</p>',
  image: [{ '@type': 'ImageObject', url: '/bilder/suppe.jpg' }],
  totalTime: 'PT1H10M',
  recipeYield: ['4', '4 Portionen'],
  recipeIngredient: ['2 Stangen Lauch', ' 200&nbsp;ml  Sahne ', ''],
  recipeInstructions: [
    { '@type': 'HowToStep', text: 'Lauch <b>schneiden</b>.' },
    {
      '@type': 'HowToSection',
      name: 'Kochen',
      itemListElement: [{ '@type': 'HowToStep', text: 'Alles kochen.' }, 'Servieren.'],
    },
  ],
};

const EXPECTED = {
  structured: true,
  name: 'Lauchsuppe & Brot',
  description: 'Cremig, schnell.',
  prepMinutes: 70,
  servings: 4,
  instructions: 'Lauch schneiden.\n\nKochen\n\nAlles kochen.\n\nServieren.',
  ingredients: ['2 Stangen Lauch', '200 ml Sahne'],
  imageUrl: 'https://rezepte.example/bilder/suppe.jpg',
};

describe('a page with schema.org data', () => {
  test('gives every field as plain text', () => {
    assert.deepEqual(extractRecipe(page(RECIPE), URL_), EXPECTED);
  });

  test('finds the recipe in a graph, a list, or as the main entity', () => {
    const graph = { '@graph': [{ '@type': 'WebSite', name: 'Seite' }, RECIPE] };
    const list = [{ '@type': 'BreadcrumbList' }, RECIPE];
    const main = { '@type': 'WebPage', mainEntity: { ...RECIPE, '@type': ['Thing', 'Recipe'] } };
    for (const data of [graph, list, main]) {
      assert.deepEqual(extractRecipe(page(data), URL_), EXPECTED);
    }
  });

  test('forgives raw line breaks in the JSON, and a broken block beside a good one', () => {
    const html = page(
      '{"@type":"Recipe","name":"Zwei\nZeilen"}',
      `<script type="application/ld+json">{oops</script>`,
    );
    assert.equal(extractRecipe(html, URL_)?.name, 'Zwei Zeilen');
  });

  test('takes what is there and leaves the rest empty', () => {
    const recipe = extractRecipe(
      page(
        { '@type': 'Recipe', prepTime: 'PT10M', cookTime: 'PT20M', recipeYield: 'viele' },
        '<title>Titel der Seite</title><meta property="og:image" content="https://cdn.example/a.jpg">',
      ),
      URL_,
    );
    assert.deepEqual(recipe, {
      structured: true,
      name: 'Titel der Seite',
      description: null,
      prepMinutes: 30,
      servings: null,
      instructions: null,
      ingredients: [],
      imageUrl: 'https://cdn.example/a.jpg',
    });
  });

  test('keeps to the limits of a dish', () => {
    const recipe = extractRecipe(
      page({
        '@type': 'Recipe',
        name: 'Wort '.repeat(100),
        description: 'Wort '.repeat(1000),
        recipeInstructions: 'Wort '.repeat(10000),
        recipeIngredient: Array.from({ length: 500 }, () => 'Salz '.repeat(200)),
      }),
      URL_,
    );
    assert.ok(recipe);
    assert.ok(recipe.name!.length <= DISH_LIMITS.nameMaxLength);
    assert.match(recipe.name!, /Wort…$/);
    assert.ok(recipe.description!.length <= DISH_LIMITS.descriptionMaxLength);
    assert.ok(recipe.instructions!.length <= DISH_LIMITS.instructionsMaxLength);
    assert.equal(recipe.ingredients.length, DISH_LIMITS.maxLines);
  });

  test('never passes on script or an address that is not http(s)', () => {
    const recipe = extractRecipe(
      page({
        '@type': 'Recipe',
        name: 'A<script\\u003ealert(1)</script\\u003eB',
        image: ['javascript:alert(1)', 'data:image/png;base64,AA'],
      }),
      URL_,
    );
    assert.equal(recipe?.imageUrl, null);
    assert.ok(!/<|alert\(1\)<|script>/.test(recipe?.name ?? ''));
  });

  test('survives data of the wrong shape and endless nesting', () => {
    let nested: unknown = RECIPE;
    for (let i = 0; i < 1000; i += 1) nested = { '@graph': [nested] };
    assert.equal(extractRecipe(page(nested), URL_), null);
    const odd = {
      '@type': 'Recipe',
      name: 5,
      image: 7,
      recipeIngredient: {},
      recipeInstructions: 3,
    };
    assert.equal(extractRecipe(page(odd), URL_)?.name, null);
  });
});

describe('a page without it', () => {
  test('gives title, picture and short text of its link preview', () => {
    const html =
      '<title>Seite</title><meta property="og:title" content="Omas Kuchen">' +
      '<meta property="og:image" content="/kuchen.png"><meta property="og:description" content="Lecker.">';
    assert.deepEqual(extractRecipe(html, URL_), {
      structured: false,
      name: 'Omas Kuchen',
      description: 'Lecker.',
      prepMinutes: null,
      servings: null,
      instructions: null,
      ingredients: [],
      imageUrl: 'https://rezepte.example/kuchen.png',
    });
  });

  test('nothing at all is nothing', () => {
    assert.equal(extractRecipe('<p>hallo</p>', URL_), null);
    assert.equal(extractRecipe('', URL_), null);
  });
});

test('ISO durations', () => {
  assert.equal(isoMinutes('PT90M'), 90);
  assert.equal(isoMinutes('P0DT1H30M'), 90);
  assert.equal(isoMinutes('PT30S'), 1);
  assert.equal(isoMinutes('PT0M'), null);
  assert.equal(isoMinutes('P3D'), null);
  assert.equal(isoMinutes('30 min'), null);
  assert.equal(isoMinutes(30), null);
});

test('reads the page in its own character set', () => {
  const latin1 = Buffer.from('<meta charset="iso-8859-1"><title>Möhren</title>', 'latin1');
  assert.match(decodeHtml(latin1, 'text/html'), /Möhren/);
  assert.match(
    decodeHtml(Buffer.from('Möhren', 'latin1'), 'text/html; charset=ISO-8859-1'),
    /Möhren/,
  );
  assert.match(decodeHtml(Buffer.from('Möhren'), 'text/html; charset=unheard-of'), /Möhren/);
});
