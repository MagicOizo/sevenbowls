import { randomInt } from 'node:crypto';

/**
 * Public identifiers are prefixed NanoIDs, and they are the only key a row has
 * (Notes/sevenbowls-plan.md §2.3, carried over from eunomia). Each one is a
 * one-letter entity prefix plus 11 characters from an alphabet without the
 * look-alikes 0/O/1/I/l, so an ID is 12 characters, safe to read aloud or copy
 * by hand. The migrations hold the same pattern as a CHECK constraint.
 */
export const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ID_BODY_LENGTH = 11;

/** The entity prefixes. A new entity gets a new letter here. */
export const ENTITY_PREFIX = {
  family: 'f',
  user: 'u',
  refreshToken: 'r',
  adminSetupToken: 's',
  invitation: 'i',
  passkey: 'k',
  loginCode: 'c',
  session: 'n',
  registration: 'g',
  /** A category of the catalogue ("Warengruppe"). */
  category: 'w',
  /** An ingredient ("Zutat"). */
  ingredient: 'z',
  /** A dish ("Gericht"). */
  dish: 'd',
  /** A meal the family plans ("Mahlzeit"). */
  mealSlot: 'm',
  /** A tag of dishes. */
  tag: 't',
  /** A stored file ("Bild", a picture or a PDF). */
  file: 'b',
  /** An entry of the week plan ("Eintrag"). */
  planEntry: 'e',
  /** A shopping list ("Liste"). */
  shoppingList: 'l',
  /** An item of a shopping list ("Position"). */
  shoppingItem: 'p',
  /** An account's identity at a sign-in provider (OIDC). */
  oidcIdentity: 'o',
} as const;

export type EntityName = keyof typeof ENTITY_PREFIX;

/** A fresh, random public ID for the given entity. */
export function generateId(entity: EntityName): string {
  let body = '';
  for (let index = 0; index < ID_BODY_LENGTH; index += 1) {
    body += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  }
  return ENTITY_PREFIX[entity] + body;
}

/**
 * Whether `value` is a well-formed ID of the given entity. The body class is
 * built from ID_ALPHABET instead of written out beside it, so the check cannot
 * drift from what generateId hands out.
 */
export function isEntityId(entity: EntityName, value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const pattern = new RegExp(
    `^${ENTITY_PREFIX[entity]}[${ID_ALPHABET}]{${String(ID_BODY_LENGTH)}}$`,
  );
  return pattern.test(value);
}
