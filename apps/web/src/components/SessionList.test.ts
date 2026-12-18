import type { SessionInfo, SessionList as List } from '@sevenbowls/shared';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { axeViolations } from '../test/axe';
import SessionList from './SessionList.vue';

const PHONE: SessionInfo = {
  id: 'nAAAAAAAAAAA',
  deviceLabel: 'Firefox · Android',
  method: 'code',
  startedAt: '2026-12-01T08:00:00Z',
  lastActiveAt: '2026-12-18T08:00:00Z',
  current: true,
};
const LAPTOP: SessionInfo = {
  id: 'nBBBBBBBBBBB',
  deviceLabel: null,
  method: 'passkey',
  startedAt: '2026-11-20T08:00:00Z',
  lastActiveAt: '2026-12-17T20:00:00Z',
  current: false,
};
const TABLET: SessionInfo = { ...LAPTOP, id: 'nCCCCCCCCCCC', deviceLabel: 'Safari · iPadOS' };

/** A stand-in for the world's API call: answers from the given list, records the calls. */
function fakeApi(start: SessionInfo[]) {
  let sessions = start;
  const calls: { path: string; method: string }[] = [];
  const api = vi.fn(async (path: string, options: { method?: string } = {}) => {
    const method = options.method ?? 'GET';
    calls.push({ path, method });
    if (method === 'DELETE') sessions = sessions.filter((s) => `/sessions/${s.id}` !== path);
    if (path === '/sessions/revoke-others') sessions = sessions.filter((s) => s.current);
    return { sessions } satisfies List;
  });
  return { api, calls };
}

async function mountList(api: (path: string, options?: object) => Promise<unknown>) {
  const wrapper = mount(SessionList, {
    attachTo: document.body,
    props: { api: api as never, describeError: () => 'Fehler' },
  });
  await flushPromises();
  return wrapper;
}

describe('the signed-in devices (Slice 9a)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('lists the devices; this one is marked and has no sign-out button', async () => {
    const { api } = fakeApi([PHONE, LAPTOP]);
    const wrapper = await mountList(api);
    const items = wrapper.findAll('li');
    expect(items).toHaveLength(2);
    expect(items[0]!.text()).toContain('Firefox · Android');
    expect(items[0]!.text()).toContain('Dieses Gerät');
    expect(items[0]!.text()).toContain('per Code');
    expect(items[0]!.find('button').exists()).toBe(false);
    expect(items[1]!.text()).toContain('Unbekanntes Gerät');
    expect(items[1]!.text()).toContain('zuletzt aktiv');
    expect(items[1]!.get('button').attributes('aria-label')).toBe('Unbekanntes Gerät abmelden');
    expect(await axeViolations(wrapper.element)).toEqual([]);
    wrapper.unmount();
  });

  test('signs one device out after asking', async () => {
    const { api, calls } = fakeApi([PHONE, LAPTOP, TABLET]);
    const wrapper = await mountList(api);
    await wrapper.get('button[aria-label="Safari · iPadOS abmelden"]').trigger('click');
    const dialog = document.body.querySelector('dialog')!;
    expect(dialog.textContent).toContain('Safari · iPadOS wird abgemeldet');
    (document.body.querySelector('form#session-dialog') as HTMLFormElement).requestSubmit();
    await flushPromises();

    expect(calls.at(-1)).toEqual({ path: `/sessions/${TABLET.id}`, method: 'DELETE' });
    expect(wrapper.findAll('li')).toHaveLength(2);
    expect(wrapper.text()).not.toContain('Safari · iPadOS');
    wrapper.unmount();
  });

  test('signs all others out; with only this device the button is gone', async () => {
    const { api, calls } = fakeApi([PHONE, LAPTOP, TABLET]);
    const wrapper = await mountList(api);
    const others = wrapper
      .findAll('button')
      .find((b) => b.text() === 'Alle anderen Geräte abmelden');
    await others!.trigger('click');
    (document.body.querySelector('form#session-dialog') as HTMLFormElement).requestSubmit();
    await flushPromises();

    expect(calls.at(-1)).toEqual({ path: '/sessions/revoke-others', method: 'POST' });
    expect(wrapper.findAll('li')).toHaveLength(1);
    expect(wrapper.text()).not.toContain('Alle anderen Geräte abmelden');
    wrapper.unmount();
  });

  test('a failure shows in the dialog, a failed load on the page', async () => {
    const failing = vi.fn(async (path: string) => {
      if (path === '/sessions') return { sessions: [PHONE, LAPTOP] };
      throw new Error('down');
    });
    const wrapper = await mountList(failing);
    await wrapper.get('button[aria-label="Unbekanntes Gerät abmelden"]').trigger('click');
    (document.body.querySelector('form#session-dialog') as HTMLFormElement).requestSubmit();
    await flushPromises();
    expect(document.body.querySelector('dialog [role="alert"]')?.textContent).toBe('Fehler');
    wrapper.unmount();

    const broken = await mountList(async () => {
      throw new Error('down');
    });
    expect(broken.get('[role="alert"]').text()).toBe('Die Geräte konnten nicht geladen werden.');
    broken.unmount();
  });
});
