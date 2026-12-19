import {
  type MealSlot,
  ROLE_PERMISSIONS,
  ROLES,
  type SessionDescription,
} from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../../lib/i18n';
import { resetLegal } from '../../lib/legal';
import { weekdaysText } from '../../lib/meal-slots';
import { deviceToday } from '../../lib/plan';
import { resetSession } from '../../lib/session';
import { guardSession, pageTitle, routes } from '../../router';
import { axeViolations } from '../../test/axe';
import { type Call, stubFamilyApi, TEST_SESSION } from '../../test/family-api';

const SLOTS: MealSlot[] = [
  {
    id: 'mAAAAAAAAAAA',
    key: 'lunch',
    name: null,
    weekdays: [6, 7],
    position: 0,
    dishCount: 1,
  },
  {
    id: 'mAAAAAAAAAAB',
    key: 'dinner',
    name: 'Abendbrot',
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    position: 1,
    dishCount: 0,
  },
];

const CHILD: SessionDescription = {
  ...TEST_SESSION,
  user: { ...TEST_SESSION.user, role: ROLES.CHILD },
  permissions: [...ROLE_PERMISSIONS[ROLES.CHILD]],
};

const PATH = '/api/v1/meal-slots';

function stub(
  slots: MealSlot[] = SLOTS,
  session: SessionDescription = TEST_SESSION,
  taken?: string,
): Call[] {
  return stubFamilyApi({
    session,
    handler: ({ method, path, body }) => {
      if (!path.startsWith(PATH)) return undefined;
      if (path === `${PATH}/order`) {
        const { ids } = body as { ids: string[] };
        return Response.json({ mealSlots: ids.map((id) => slots.find((slot) => slot.id === id)) });
      }
      if (path.includes('/planned?today=')) return Response.json({ count: 2 });
      if (method === 'GET') return Response.json({ mealSlots: slots });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      if ((body as { name?: string }).name === taken && taken !== undefined) {
        return Response.json(
          { error: { code: 'meal_slot_name_taken', message: 'x' } },
          { status: 409 },
        );
      }
      return Response.json(slots[0], { status: method === 'POST' ? 201 : 200 });
    },
  });
}

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  guardSession(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return wrapper;
}

afterEach(() => {
  resetLegal();
  resetSession();
  vi.unstubAllGlobals();
  i18n.global.locale.value = 'de';
  document.body.innerHTML = '';
});

test('weekdays read as a span where three or more follow each other', () => {
  const text = (days: number[], locale = 'de') => weekdaysText(days, locale, 'täglich');
  expect(text([1, 2, 3, 4, 5, 6, 7])).toBe('täglich');
  expect(text([1, 2, 3, 4, 5])).toBe('Mo–Fr');
  expect(text([6, 7])).toBe('Sa, So');
  expect(text([1, 2, 3, 5, 7])).toBe('Mo–Mi, Fr, So');
  expect(text([2], 'en')).toBe('Tue');
});

describe('the meals page', () => {
  test('lists the meals with their weekdays, below the week plan', async () => {
    stub();
    const wrapper = await mountAt('/plan/meals');
    expect(wrapper.findAll('.sb-meals__text').map((item) => item.text())).toEqual([
      'MittagessenSa, So',
      'Abendbrottäglich',
    ]);
    expect(wrapper.get('[data-testid="nav-plan"]').attributes('aria-current')).toBe('true');
    expect(pageTitle({ area: 'plan', page: 'mealSlots' })).toContain('Mahlzeiten');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('adds a meal, on every day unless told otherwise', async () => {
    const calls = stub();
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('.sb-meals button.sb-button--primary').trigger('click');
    const dialog = wrapper.get('dialog');
    expect(await axeViolations(dialog.element)).toEqual([]);
    await dialog.get('form').trigger('submit');
    expect(dialog.text()).toContain('Bitte einen Namen eingeben.');
    await dialog.get('input[type="text"]').setValue(' Frühstück ');
    await dialog.get('input[aria-label="Sonntag"]').setValue(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST' && call.path === PATH)?.body).toEqual({
      name: 'Frühstück',
      weekdays: [1, 2, 3, 4, 5, 6],
    });
    expect(wrapper.text()).toContain('„Frühstück“ ist gespeichert.');
    wrapper.unmount();
  });

  test('asks for at least one weekday', async () => {
    const calls = stub();
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('button[aria-label="Mittagessen bearbeiten"]').trigger('click');
    const dialog = wrapper.get('dialog');
    for (const day of ['Samstag', 'Sonntag']) {
      await dialog.get(`input[aria-label="${day}"]`).setValue(false);
    }
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[role="alert"]').text()).toBe('Bitte mindestens einen Wochentag wählen.');
    expect(calls.some((call) => call.method === 'PATCH')).toBe(false);
    wrapper.unmount();
  });

  test('a default left alone keeps its key, a renamed one takes its name back', async () => {
    const calls = stub();
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('button[aria-label="Mittagessen bearbeiten"]').trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({ weekdays: [6, 7] });

    await wrapper.get('button[aria-label="Abendbrot bearbeiten"]').trigger('click');
    await wrapper
      .findAll('dialog button')
      .find((button) => button.text().includes('„Abendessen“'))!
      .trigger('click');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'PATCH')[1]?.body).toMatchObject({ name: null });
    wrapper.unmount();
  });

  test('says at the field that a name is taken', async () => {
    stub(SLOTS, TEST_SESSION, 'Brunch');
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('button[aria-label="Mittagessen bearbeiten"]').trigger('click');
    await wrapper.get('dialog input[type="text"]').setValue('Brunch');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog input[type="text"]').attributes('aria-invalid')).toBe('true');
    expect(wrapper.get('dialog').text()).toContain('Eine Mahlzeit mit diesem Namen gibt es schon.');
    wrapper.unmount();
  });

  test('moving keeps the focus; at the edge it goes to the other button', async () => {
    const calls = stub();
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('button[aria-label="Mittagessen nach unten"]').trigger('click');
    await flushPromises();
    expect(calls.at(-1)?.body).toEqual({ ids: ['mAAAAAAAAAAB', 'mAAAAAAAAAAA'] });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Mittagessen nach oben');
    expect(wrapper.text()).toContain('Mittagessen steht jetzt an Platz 2.');
    wrapper.unmount();
  });

  test('deleting names the dishes that prefer the meal', async () => {
    const calls = stub();
    const wrapper = await mountAt('/plan/meals');
    await wrapper.get('button[aria-label="Mittagessen löschen"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog').text()).toContain('Ein Gericht bevorzugt sie.');
    expect(wrapper.get('dialog').text()).toContain('2 geplante Einträge ab heute');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'DELETE')?.path).toBe(
      `${PATH}/mAAAAAAAAAAA?today=${deviceToday()}`,
    );
    wrapper.unmount();
  });

  test('the last meal cannot be deleted', async () => {
    stub(SLOTS.slice(0, 1));
    const wrapper = await mountAt('/plan/meals');
    const button = wrapper.get<HTMLButtonElement>('button[aria-label="Mittagessen löschen"]');
    expect(button.element.disabled).toBe(true);
    expect(button.attributes('title')).toBe('Eine Mahlzeit muss bleiben.');
    wrapper.unmount();
  });

  test('a child sees everything and can change nothing', async () => {
    stub(SLOTS, CHILD);
    const wrapper = await mountAt('/plan/meals');
    const buttons = wrapper.findAll<HTMLButtonElement>('.sb-meals__list button');
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.element.disabled)).toBe(true);
    expect(wrapper.text()).toContain('ändern nur Mitglieder');
    wrapper.unmount();
  });
});
