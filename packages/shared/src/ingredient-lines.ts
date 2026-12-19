import { INGREDIENT_NAME_MAX_LENGTH, type Unit } from './catalog.js';
import { DISH_LIMITS } from './dishes.js';

/**
 * Takes an ingredient line of a recipe page apart (Notes/sevenbowls-plan.md
 * §2.6, Slice 14): "2 EL Olivenöl, nativ" → 2, tbsp, "Olivenöl", "nativ".
 * German and English. It is a suggestion somebody looks over before it counts,
 * so it prefers leaving something in the note to guessing: a measure the app
 * has no unit for ("8 oz") goes there whole instead of turning into 8 pieces.
 */
export interface ParsedIngredientLine {
  amount: number | null;
  unit: Unit | null;
  name: string;
  note: string | null;
}

/** How pages write the units; compared in lower case, without a closing dot. */
const UNIT_WORDS: Readonly<Record<Unit, readonly string[]>> = {
  g: ['g', 'gr', 'gramm', 'gram', 'grams', 'gramme', 'grammes'],
  kg: ['kg', 'kilo', 'kilogramm', 'kilogram', 'kilograms'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  l: ['l', 'liter', 'liters', 'litre', 'litres'],
  tsp: ['tl', 'teelöffel', 'tsp', 'tsps', 'teaspoon', 'teaspoons'],
  tbsp: ['el', 'esslöffel', 'eßlöffel', 'tbsp', 'tbsps', 'tbs', 'tablespoon', 'tablespoons'],
  piece: ['stück', 'stücke', 'stk', 'st', 'piece', 'pieces', 'pc', 'pcs'],
  pinch: ['prise', 'prisen', 'pinch', 'pinches'],
  bunch: ['bund', 'bunde', 'bd', 'bunch', 'bunches'],
  clove: ['zehe', 'zehen', 'clove', 'cloves'],
  slice: ['scheibe', 'scheiben', 'slice', 'slices'],
  can: ['dose', 'dosen', 'can', 'cans', 'tin', 'tins'],
  jar: ['glas', 'gläser', 'jar', 'jars'],
  pack: [
    'packung',
    'packungen',
    'päckchen',
    'pack',
    'packs',
    'pck',
    'pkg',
    'pkt',
    'paket',
    'pakete',
    'package',
    'packages',
    'packet',
    'packets',
  ],
  cup: ['becher', 'cup', 'cups'],
};

const UNIT_OF = new Map<string, Unit>(
  Object.entries(UNIT_WORDS).flatMap(([unit, words]) =>
    words.map((word): [string, Unit] => [word, unit as Unit]),
  ),
);

/** Metric measures the app writes in millilitres. */
const MILLILITRES: Readonly<Record<string, number>> = { cl: 10, dl: 100 };

/** Measures without a unit of the app: amount and word go into the note. */
const OTHER_MEASURES = new Set(
  (
    'oz ounce ounces lb lbs pound pounds pint pints quart quarts gallon gallons pfund ' +
    'tasse tassen msp messerspitze messerspitzen handvoll hand handful handfuls spritzer schuss ' +
    'dash dashes tropfen drop drops zweig zweige sprig sprigs stange stangen stick sticks ' +
    'blatt blätter leaf leaves stiel stiele stängel stalk stalks kopf köpfe head heads ' +
    'würfel beutel tube tuben kugel kugeln rolle rollen platte platten knolle knollen cm mm inch'
  ).split(' '),
);

/** Words before a unit or a name that say how, not what. */
const QUALIFIERS = new Set(
  (
    'kleine kleiner kleines kleinen große großer großes großen grosse grosser mittelgroße ' +
    'mittelgroßer mittelgroßes mittelgroßen mittlere mittlerer mittleres gehäufte gehäufter ' +
    'gehäuft geh gestrichene gestrichener gestrichen gestr small medium large heaped heaping level'
  ).split(' '),
);

/** "About", before an amount. */
const ABOUT = /^(?:ca\.?|circa|etwa|ungefähr|about|approx\.?|approximately)\s+(?=\d)/iu;

/** No amount, on purpose. */
const TO_TASTE =
  /^(?:n\.\s?b\.?|nach (?:belieben|bedarf|geschmack)|etwas|evtl\.?|eventuell|ein wenig|ein bisschen|some|a little|optional:?)\s+/iu;

const FRACTIONS: Readonly<Record<string, string>> = {
  '½': '1/2',
  '⅓': '1/3',
  '⅔': '2/3',
  '¼': '1/4',
  '¾': '3/4',
  '⅕': '1/5',
  '⅖': '2/5',
  '⅗': '3/5',
  '⅘': '4/5',
  '⅙': '1/6',
  '⅚': '5/6',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
};

const NUMBER = String.raw`\d+\s+\d+/\d+|\d+/\d+|\d+(?:[.,]\d+)?`;
const AMOUNT = new RegExp(
  `^(${NUMBER})(?:\\s*(?:-|–|—|bis|to)\\s*(${NUMBER}))?(?![\\d/])\\s*`,
  'iu',
);
const TIMES = /^(\d+)\s*[x×]\s*(?=\d)/iu;
/** A word that may be a unit: with the "/n" or "(n)" of a page that scales its amounts. */
const WORD = /^(\p{L}+)(?:\/\p{L}{1,2}|\(\p{L}{1,2}\))?\.?(?=[\s,]|$)[\s,]*/u;

function toNumber(text: string): number {
  const mixed = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(text);
  if (mixed) return Number(mixed[1] ?? 0) + Number(mixed[2]) / Number(mixed[3]);
  // "1.000 g" is a thousand; "0.125" and "1,5" are decimals.
  if (/^[1-9]\d{0,2}[.,]\d{3}$/.test(text)) return Number(text.replace(/[.,]/, ''));
  return Number(text.replace(',', '.'));
}

/** Three decimals, as a dish keeps them; null for what no dish can have. */
function usable(amount: number): number | null {
  const rounded = Math.round(amount * 1000) / 1000;
  return Number.isFinite(rounded) && rounded > 0 && rounded <= DISH_LIMITS.maxAmount
    ? rounded
    : null;
}

const tidy = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/^[\s,;:]+|[\s,;:]+$/g, '');

export function parseIngredientLine(line: string): ParsedIngredientLine {
  const notes: string[] = [];
  const original = tidy(line.replace(/^[\s•·*▢–—-]+/u, ''));
  let rest = original
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/gu, (char) => ` ${FRACTIONS[char] ?? ''} `)
    .replace(/(\d)\s*⁄\s*(\d)/gu, '$1/$2')
    .trim();

  // "Zwiebel(n)", "Zwiebel/n": one or more, which the name need not say.
  // Other brackets are remarks.
  rest = rest
    .replace(/(\p{L})\((?:n|en|e|er|s|es)\)/giu, '$1')
    .replace(/(\p{L}{3,})\/(?:n|en|e|er|s|es)(?=[\s,]|$)/giu, '$1')
    .replace(/\(([^()]*)\)/gu, (_match, inner: string) => {
      if (inner.trim() !== '') notes.push(inner.trim());
      return ' ';
    })
    .trim();

  const toTaste = TO_TASTE.exec(rest);
  if (toTaste) {
    notes.unshift(toTaste[0].trim().replace(/:$/, ''));
    rest = rest.slice(toTaste[0].length);
  }
  rest = rest.replace(ABOUT, (match) => {
    notes.unshift(match.trim());
    return '';
  });

  let amount: number | null = null;
  let times = 1;
  const multiplied = TIMES.exec(rest);
  if (multiplied) {
    times = Number(multiplied[1]);
    rest = rest.slice(multiplied[0].length);
  }
  let amountText = '';
  const counted = AMOUNT.exec(rest);
  if (counted) {
    amountText = counted[0].trim();
    amount = usable(toNumber(counted[1]!) * times);
    // A range counts with its smaller end; the note keeps the rest.
    if (counted[2] !== undefined) notes.unshift(amountText);
    rest = rest.slice(counted[0].length);
  } else {
    // "eine Prise Salz", "a pinch of salt": one, but only before a unit.
    const one = /^(?:eine?|an?)\s+(\p{L}+)/iu.exec(rest);
    if (one && UNIT_OF.has(one[1]!.toLowerCase())) {
      amount = 1;
      rest = rest.replace(/^\p{L}+\s+/u, '');
    }
  }

  const takeQualifiers = (): void => {
    for (let word = WORD.exec(rest); word; word = WORD.exec(rest)) {
      if (!QUALIFIERS.has(word[1]!.toLowerCase())) return;
      if (rest.length === word[0].length) return;
      notes.push(word[1]!);
      rest = rest.slice(word[0].length);
    }
  };
  takeQualifiers();

  let unit: Unit | null = null;
  const word = WORD.exec(rest);
  // A unit needs something after it: "5 cloves" alone is the spice.
  if (word && rest.length > word[0].length) {
    const key = word[1]!.toLowerCase();
    const found = UNIT_OF.get(key);
    const factor = MILLILITRES[key];
    let taken = true;
    // "g" or "l" alone is a unit only after an amount.
    if (found !== undefined && (amount !== null || key.length > 2)) {
      unit = found;
    } else if (factor !== undefined && amount !== null) {
      amount = usable(amount * factor);
      unit = 'ml';
    } else if (OTHER_MEASURES.has(key) && amount !== null) {
      // The range is in the note already; the measure joins it there.
      const measure = `${times > 1 ? `${String(times)} x ` : ''}${amountText} ${word[1]!}`.trim();
      if (notes[0] === amountText) notes[0] = measure;
      else notes.unshift(measure);
      amount = null;
    } else {
      taken = false;
    }
    if (taken) {
      rest = rest.slice(word[0].length).replace(/^(?:of|von|vom)\s+/iu, '');
      takeQualifiers();
    }
  }

  // What follows the first comma says how: "Lauch, in Ringen".
  const comma = rest.search(/,\s/u);
  if (comma > 0) {
    notes.push(tidy(rest.slice(comma + 1)));
    rest = rest.slice(0, comma);
  }
  let name = tidy(rest);

  // "2 Knoblauchzehen", "2 garlic cloves".
  if (unit === null && /^(?:knoblauchzehen?|garlic cloves?)$/iu.test(name)) {
    name = name.toLowerCase().startsWith('k') ? 'Knoblauch' : 'garlic';
    unit = 'clove';
  }
  // Nothing left to name: the line as it came is the better suggestion.
  if (name === '' || (name.length <= 2 && UNIT_OF.has(name.toLowerCase()))) {
    return {
      amount: null,
      unit: null,
      name: original.slice(0, INGREDIENT_NAME_MAX_LENGTH).trim(),
      note: null,
    };
  }
  if (amount !== null && unit === null) unit = 'piece';
  const note = tidy(notes.filter((entry) => entry !== '').join(', '));
  return {
    amount,
    unit,
    name: name.slice(0, INGREDIENT_NAME_MAX_LENGTH).trim(),
    note: note === '' ? null : note.slice(0, DISH_LIMITS.noteMaxLength).trim(),
  };
}
