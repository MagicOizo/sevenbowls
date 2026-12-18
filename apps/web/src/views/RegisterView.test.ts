import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

import { i18n } from '../lib/i18n';
import { resetLegal } from '../lib/legal';
import { resetSession } from '../lib/session';
import { followPageTitle, guardSession, routes } from '../router';
import { axeViolations } from '../test/axe';
import { type Call, sessionAnswer, stubFamilyApi } from '../test/family-api';

let stopTitle: (() => void) | undefined;

async function mountAt(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes });
  stopTitle = followPageTitle(router);
  guardSession(router);
  await router.push(path);
  const wrapper = mount(
    { template: '<RouterView />' },
    { attachTo: document.body, global: { plugins: [router] } },
  );
  await flushPromises();
  return { wrapper, router };
}

function field(wrapper: ReturnType<typeof mount>, label: string) {
  const labelEl = wrapper.findAll('label').find((el) => el.text() === label);
  if (!labelEl) throw new Error(`no field ${label}`);
  return wrapper.get(`#${labelEl.attributes('for')}`);
}

function sentTo(calls: Call[], path: string): unknown {
  return calls.filter((call) => call.path === path).at(-1)?.body;
}

const error = (status: number, code: string, details: object = {}): Response =>
  Response.json({ error: { code, message: 'x', details } }, { status });

/** The registration API: offered, requests answered with an ID, the code 123456 confirms. */
function stubRegistration(extra?: (call: Call) => Response | undefined): Call[] {
  return stubFamilyApi({
    registration: true,
    handler: (call) => {
      const answer = extra?.(call);
      if (answer) return answer;
      if (call.path === '/api/v1/registration/request') {
        return Response.json({ id: 'gAAAAAAAAAAA' }, { status: 202 });
      }
      if (call.path === '/api/v1/registration/verify') {
        return (call.body as { code: string }).code === '123456'
          ? sessionAnswer()
          : error(401, 'registration_code_invalid');
      }
      if (call.path === '/api/v1/registration/link') return sessionAnswer();
      return undefined;
    },
  });
}

async function fillForm(wrapper: ReturnType<typeof mount>): Promise<void> {
  await field(wrapper, 'Name der Familie').setValue('Familie Müller');
  await field(wrapper, 'Dein Name').setValue('Anna Müller');
  await field(wrapper, 'E-Mail-Adresse').setValue('anna@mueller.test');
}

describe('registering a family', () => {
  afterEach(() => {
    stopTitle?.();
    resetLegal();
    resetSession();
    vi.unstubAllGlobals();
    i18n.global.locale.value = 'de';
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    document.body.innerHTML = '';
  });

  test('the welcome page links to it only while it is offered', async () => {
    stubFamilyApi({ registration: false });
    const off = await mountAt('/welcome');
    expect(off.wrapper.find('a[href="/register"]').exists()).toBe(false);
    off.wrapper.unmount();

    stubFamilyApi({ registration: true });
    const on = await mountAt('/welcome');
    expect(on.wrapper.get('a[href="/register"]').text()).toBe('Familie anlegen');
    on.wrapper.unmount();
  });

  test('not offered, the page says so', async () => {
    stubFamilyApi({ registration: false });
    const { wrapper } = await mountAt('/register');
    expect(wrapper.get('h1').text()).toBe('Registrierung nicht möglich');
    expect(wrapper.find('form').exists()).toBe(false);
    wrapper.unmount();
  });

  test('form, code, signed in — the slug follows the name until edited', async () => {
    const calls = stubRegistration();
    const { wrapper, router } = await mountAt('/register');
    expect(document.title).toBe('Familie anlegen · Sevenbowls');
    expect(wrapper.get('a[href="/datenschutz"]').text()).toBe('Datenschutzerklärung');

    await fillForm(wrapper);
    expect((field(wrapper, 'Kennung').element as HTMLInputElement).value).toBe('familie-mueller');
    await field(wrapper, 'Kennung').setValue('muellers');
    await field(wrapper, 'Name der Familie').setValue('Familie Müller-Lüdenscheidt');
    expect((field(wrapper, 'Kennung').element as HTMLInputElement).value).toBe('muellers');

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(sentTo(calls, '/api/v1/registration/request')).toEqual({
      familyName: 'Familie Müller-Lüdenscheidt',
      slug: 'muellers',
      displayName: 'Anna Müller',
      email: 'anna@mueller.test',
      locale: 'de',
    });
    expect(wrapper.get('h1').text()).toBe('Adresse bestätigen');

    await field(wrapper, 'Code aus der Mail').setValue('000000');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('stimmt nicht');

    await field(wrapper, 'Code aus der Mail').setValue('123 456');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(sentTo(calls, '/api/v1/registration/verify')).toEqual({
      id: 'gAAAAAAAAAAA',
      code: '123456',
    });
    // No passkeys in this browser: straight into the app.
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  test('checks the form before sending, and names a taken slug at its field', async () => {
    const calls = stubRegistration((call) =>
      call.path === '/api/v1/registration/request'
        ? error(409, 'family_slug_taken', { slug: 'familie-mueller' })
        : undefined,
    );
    const { wrapper } = await mountAt('/register');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Bitte ausfüllen.');
    expect(calls.some((call) => call.path === '/api/v1/registration/request')).toBe(false);

    await fillForm(wrapper);
    await field(wrapper, 'Kennung').setValue('admin');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('reserviert');

    await field(wrapper, 'Kennung').setValue('familie-mueller');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.text()).toContain('schon vergeben');
    expect(wrapper.get('h1').text()).toBe('Neue Familie anlegen');
    wrapper.unmount();
  });

  test('the honeypot is out of sight and out of reach', async () => {
    stubRegistration();
    const { wrapper } = await mountAt('/register');
    const trap = wrapper.get('input[name="website"]');
    expect(trap.attributes('tabindex')).toBe('-1');
    expect(trap.element.closest('[aria-hidden="true"]')).not.toBeNull();
    wrapper.unmount();
  });

  test('the link from the mail confirms and offers a passkey', async () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    const calls = stubRegistration();
    window.history.replaceState(null, '', '/register#link-token');
    const { wrapper, router } = await mountAt('/register');
    expect(sentTo(calls, '/api/v1/registration/link')).toEqual({ token: 'link-token' });
    expect(window.location.hash).toBe('');
    expect(wrapper.get('h1').text()).toBe('Eure Familie ist angelegt');
    expect(document.activeElement).toBe(wrapper.get('h1').element);
    const later = wrapper.findAll('button').find((button) => button.text() === 'Später');
    await later!.trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/plan');
    wrapper.unmount();
  });

  test.each(['de', 'en'] as const)('is accessible (%s)', async (locale) => {
    i18n.global.locale.value = locale;
    stubRegistration();
    const { wrapper } = await mountAt('/register');
    expect(await axeViolations(document.body)).toEqual([]);
    await field(wrapper, locale === 'de' ? 'Name der Familie' : 'Family name').setValue('X');
    await field(wrapper, locale === 'de' ? 'Dein Name' : 'Your name').setValue('Y');
    await field(wrapper, locale === 'de' ? 'E-Mail-Adresse' : 'Email address').setValue('y@x.test');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(await axeViolations(document.body)).toEqual([]);
  });
});
