import { ROLE_PERMISSIONS, ROLES, type SessionDescription, type Trash } from '@sevenbowls/shared';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { resetSession } from '../../lib/session';
import { otherName } from '../../lib/trash';
import { guardSession, pageTitle, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const TRASH: Trash = {
  dishes: [
    { id: 'dAAAAAAAAAAA', name: 'Pizza', deletedAt: '2026-12-18T10:00:00.000Z', image: null },
  ],
  ingredients: [
    {
      id: 'zAAAAAAAAAAA',
      name: 'Lauch',
      deletedAt: '2026-12-17T10:00:00.000Z',
      dishes: [
        { id: 'dAAAAAAAAAAB', name: 'Quiche', deleted: false },
        { id: 'dAAAAAAAAAAA', name: 'Pizza', deleted: true },
      ],
    },
    {
      id: 'zAAAAAAAAAAB',
      name: 'Zimt',
      deletedAt: '2026-12-16T10:00:00.000Z',
      dishes: [],
    },
  ],
  retentionDays: null,
  retention: { family: null, cap: null },
};

const MEMBER: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.MEMBER },
  permissions: [...ROLE_PERMISSIONS[ROLES.MEMBER]],
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

interface StubOptions {
  session?: SessionDescription;
  trash?: Trash | 'broken';
  /** Names an active dish has already. */
  taken?: string[];
}

function stubTrash({ session = TEST_SESSION, trash = TRASH, taken = [] }: StubOptions = {}) {
  return stubFamilyApi({
    session,
    handler: ({ method, path, body }) => {
      if (path === '/api/v1/trash') return trash === 'broken' ? json({}) : json(trash);
      if (path === '/api/v1/trash/empty') return json({ dishes: 1, ingredients: 1, kept: 1 });
      if (path.endsWith('/restore')) {
        const name = (body as { name?: string }).name ?? 'Pizza';
        return taken.includes(name)
          ? json({ error: { code: 'dish_name_taken', message: 'x' } }, 409)
          : new Response(null, { status: 204 });
      }
      if (path.startsWith('/api/v1/trash/') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      return undefined;
    },
  });
}

let wrapper: VueWrapper | undefined;

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push(path);
  wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return wrapper;
}

const button = (view: VueWrapper, label: string) => view.get(`button[aria-label="${label}"]`);
const trashCalls = (calls: Call[]) =>
  calls.filter((call) => call.path.startsWith('/api/v1/trash') && call.method !== 'GET');

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  resetSession();
  resetLegal();
  vi.unstubAllGlobals();
  i18n.global.locale.value = 'de';
});

describe('the trash', () => {
  test('lists what was deleted, and links an ingredient to the dishes that have it', async () => {
    stubTrash();
    const view = await mountAt('/family/trash');
    expect(view.get('h1').text()).toBe('Papierkorb');
    expect(view.text()).toContain('Pizza');
    expect(view.get('a[href="/dishes/dAAAAAAAAAAB"]').text()).toBe('Quiche');
    // A dish in the trash has no page to lead to.
    expect(view.find('a[href="/dishes/dAAAAAAAAAAA"]').exists()).toBe(false);
    expect(view.text()).toContain('Pizza (im Papierkorb)');
    const used = button(view, '„Lauch“ endgültig löschen');
    expect(used.attributes('disabled')).toBeDefined();
    expect(used.attributes('title')).toBe('Wird noch in Gerichten verwendet');
    expect(button(view, '„Zimt“ endgültig löschen').attributes('disabled')).toBeUndefined();
    // The navigation keeps marking the area.
    expect(view.get('[data-testid="nav-family"]').attributes('aria-current')).toBe('true');
    expect(pageTitle({ area: 'family', page: 'trash' }, null)).toContain('Papierkorb');
    expect(await axeViolations(view.element as HTMLElement)).toEqual([]);
  });

  test('brings a dish back and leads to it', async () => {
    const calls = stubTrash();
    const view = await mountAt('/family/trash');
    await button(view, '„Pizza“ wiederherstellen').trigger('click');
    await flushPromises();
    expect(trashCalls(calls)).toEqual([
      { method: 'POST', path: '/api/v1/trash/dishes/dAAAAAAAAAAA/restore', body: {} },
    ]);
    const status = view.get('.sb-trash__notice');
    expect(status.text()).toContain('„Pizza“ ist wieder da.');
    expect(status.get('a').attributes('href')).toBe('/dishes/dAAAAAAAAAAA');
    expect(document.activeElement).toBe(view.get('h1').element);
  });

  test('asks for another name when the old one is taken', async () => {
    const calls = stubTrash({ taken: ['Pizza', 'Pizza (2)'] });
    const view = await mountAt('/family/trash');
    await button(view, '„Pizza“ wiederherstellen').trigger('click');
    await flushPromises();
    const input = view.get<HTMLInputElement>('dialog input');
    expect(input.element.value).toBe('Pizza (2)');

    await view.get('#trash-dialog').trigger('submit');
    await flushPromises();
    expect(view.get('dialog').text()).toContain('Ein Gericht mit diesem Namen habt ihr schon.');

    await input.setValue('  ');
    await view.get('#trash-dialog').trigger('submit');
    await flushPromises();
    expect(view.get('dialog').text()).toContain('Bitte gebt einen Namen ein.');

    await input.setValue('Pizza vom Blech');
    await view.get('#trash-dialog').trigger('submit');
    await flushPromises();
    expect(trashCalls(calls).at(-1)!.body).toEqual({ name: 'Pizza vom Blech' });
    expect(view.get('.sb-trash__notice').text()).toContain('„Pizza vom Blech“ ist wieder da.');
  });

  test('deletes for good only after asking', async () => {
    const calls = stubTrash();
    const view = await mountAt('/family/trash');
    await button(view, '„Zimt“ endgültig löschen').trigger('click');
    expect(trashCalls(calls)).toEqual([]);
    expect(view.get('dialog').text()).toContain('nicht rückgängig');
    await view.get('#trash-dialog').trigger('submit');
    await flushPromises();
    expect(trashCalls(calls)).toMatchObject([
      { method: 'DELETE', path: '/api/v1/trash/ingredients/zAAAAAAAAAAB' },
    ]);
    expect(view.get('.sb-trash__notice').text()).toBe('„Zimt“ ist endgültig gelöscht.');
  });

  test('empties exactly what it shows, and says what stays', async () => {
    const calls = stubTrash();
    const view = await mountAt('/family/trash');
    await view.get('.sb-trash__head button').trigger('click');
    const dialog = view.get('dialog').text();
    expect(dialog).toContain('1 Gericht');
    expect(dialog).toContain('1 Zutat bleibt');
    await view.get('#trash-dialog').trigger('submit');
    await flushPromises();
    expect(trashCalls(calls)).toEqual([
      {
        method: 'POST',
        path: '/api/v1/trash/empty',
        body: { dishIds: ['dAAAAAAAAAAA'], ingredientIds: ['zAAAAAAAAAAA', 'zAAAAAAAAAAB'] },
      },
    ]);
    expect(view.get('.sb-trash__notice').text()).toContain('Der Papierkorb ist geleert.');
    expect(view.get('.sb-trash__notice').text()).toContain('1 Zutat bleibt');
  });

  test('with a retention, each entry names the day it goes; one still in use does not (Slice 30)', async () => {
    // On 16 Jan 2027: Pizza (deleted 18 Dec) goes on 17 Jan; Zimt (16 Dec) was due on 15 Jan
    // and waits for the next run; Lauch is still in a dish and has no day.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-16T00:00:00.000Z'));
    stubTrash({ trash: { ...TRASH, retentionDays: 30, retention: { family: 30, cap: null } } });
    const view = await mountAt('/family/trash');
    now.mockRestore();
    expect(view.text()).toContain('nach 30 Tagen endgültig gelöscht');
    const items = view.findAll('.sb-trash__item');
    expect(items[0]!.text()).toContain('wird am 17.01.2027 endgültig gelöscht');
    expect(items[1]!.text()).not.toContain('wird');
    expect(items[2]!.text()).toContain('wird in Kürze endgültig gelöscht');
  });

  test("under the server admin's bound, an entry goes when the bound bites (Slice 37)", async () => {
    // Off for the family, at most 30 days from 20 Jan 2027: Pizza (deleted 18 Dec) and
    // Zimt (16 Dec) are past 30 days, but wait for the bound; on 16 Jan both name 20 Jan.
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-16T00:00:00.000Z'));
    stubTrash({
      trash: {
        ...TRASH,
        retentionDays: null,
        retention: { family: null, cap: { days: 30, from: '2027-01-20T09:00:00.000Z' } },
      },
    });
    const view = await mountAt('/family/trash');
    now.mockRestore();
    const items = view.findAll('.sb-trash__item');
    expect(items[0]!.text()).toContain('wird am 20.01.2027 endgültig gelöscht');
    expect(items[2]!.text()).toContain('wird am 20.01.2027 endgültig gelöscht');
  });

  test('an empty trash says so; a failure is not an empty trash', async () => {
    stubTrash({ trash: { ...TRASH, dishes: [], ingredients: [] } });
    let view = await mountAt('/family/trash');
    expect(view.text()).toContain('Der Papierkorb ist leer.');
    expect(view.find('.sb-trash__head button').exists()).toBe(false);
    view.unmount();
    resetSession();
    stubTrash({ trash: 'broken' });
    view = await mountAt('/family/trash');
    expect(view.get('[role="alert"]').text()).toContain('ließ sich nicht laden');
  });

  test('nothing to empty while a dish still has all that is left', async () => {
    stubTrash({ trash: { ...TRASH, dishes: [], ingredients: [TRASH.ingredients[0]!] } });
    const view = await mountAt('/family/trash');
    expect(view.text()).toContain('Lauch');
    expect(view.find('.sb-trash__head button').exists()).toBe(false);
  });

  test('a member is told whose it is, and nothing is asked of the API', async () => {
    const calls = stubTrash({ session: MEMBER });
    const view = await mountAt('/family/trash');
    expect(view.text()).toContain('Den Papierkorb verwalten die Familien-Admins.');
    expect(calls.some((call) => call.path === '/api/v1/trash')).toBe(false);
  });

  test('another name stays within the limit', () => {
    expect(otherName('Pizza', 100)).toBe('Pizza (2)');
    expect(otherName('x'.repeat(100), 100)).toBe(`${'x'.repeat(96)} (2)`);
  });
});
