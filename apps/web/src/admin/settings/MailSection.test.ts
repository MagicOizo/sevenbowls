import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test } from 'vitest';

import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import MailSection from './MailSection.vue';

function field(wrapper: ReturnType<typeof mount>, label: string) {
  const labelEl = wrapper.findAll('label').find((el) => el.text() === label);
  if (!labelEl) throw new Error(`no field ${label}`);
  return wrapper.get(`#${labelEl.attributes('for')}`);
}

const configured = snapshot({
  values: {
    ...snapshot().values,
    'mail.enabled': true,
    'mail.host': 'smtp.example.com',
    'mail.user': 'sevenbowls@example.com',
  },
  secrets: { 'mail.password': 'set' },
  mailProblem: null,
});

describe('MailSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('sends only what changed, and never the stored password', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(configured) : undefined),
    });
    await refreshSession();
    const wrapper = mount(MailSection, { props: { snapshot: configured } });

    await field(wrapper, 'SMTP-Server').setValue('mail.example.com');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ values: { 'mail.host': 'mail.example.com' } });
    expect(wrapper.text()).toContain('Gespeichert.');
  });

  test('switching to TLS moves the usual port along', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(MailSection, { props: { snapshot: configured } });
    await wrapper.get('input[value="tls"]').setValue(true);
    expect((field(wrapper, 'Port').element as HTMLInputElement).value).toBe('465');
  });

  test('removing the password sends null', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(configured) : undefined),
    });
    await refreshSession();
    const wrapper = mount(MailSection, { props: { snapshot: configured } });
    const remove = wrapper.findAll('button').find((b) => b.text() === 'Passwort entfernen');
    await remove!.trigger('click');
    expect(wrapper.text()).toContain('Wird beim Speichern entfernt');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'mail.password': null },
    });
  });

  test('a refused value is shown at its field', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.method === 'PATCH'
          ? Response.json(
              {
                error: {
                  code: 'setting_invalid',
                  message: 'x',
                  details: { key: 'mail.port', expected: 'a whole number between 1 and 65535' },
                },
              },
              { status: 400 },
            )
          : undefined,
    });
    await refreshSession();
    const wrapper = mount(MailSection, { props: { snapshot: configured } });
    await field(wrapper, 'Port').setValue('abc');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(field(wrapper, 'Port').attributes('aria-invalid')).toBe('true');
    expect(wrapper.text()).toContain('a whole number between 1 and 65535');
  });

  test('the test mail shows the server’s words when it fails', async () => {
    const failed = {
      at: '2026-12-17T10:00:00Z',
      purpose: 'test' as const,
      result: 'error' as const,
      response: '535 5.7.8 Authentication failed',
    };
    const calls = stubApi({
      signedIn: true,
      handler: (call) => {
        if (call.path === '/admin/api/v1/settings/mail/test') {
          return Response.json(
            {
              error: {
                code: 'mail_send_failed',
                message: 'x',
                details: { response: failed.response },
              },
            },
            { status: 502 },
          );
        }
        if (call.path === '/admin/api/v1/settings') {
          return Response.json({ ...configured, mailStatus: failed });
        }
        return undefined;
      },
    });
    await refreshSession();
    const wrapper = mount(MailSection, { props: { snapshot: configured } });
    const send = wrapper.findAll('button').find((b) => b.text() === 'Testmail an mich senden');
    expect(wrapper.text()).toContain('admin@example.test');
    await send!.trigger('click');
    await flushPromises();

    expect(calls.find((call) => call.path.endsWith('/mail/test'))?.body).toEqual({ locale: 'de' });
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Der Mail-Server hat die Mail nicht angenommen.',
    );
    // The page gets the fresh status, and shows the server's answer from it.
    const saved = wrapper.emitted('saved')?.[0]?.[0] as typeof configured | undefined;
    expect(saved?.mailStatus).toEqual(failed);
    await wrapper.setProps({ snapshot: saved! });
    expect(wrapper.get('code').text()).toBe('535 5.7.8 Authentication failed');
    expect(wrapper.text()).toContain('Fehlgeschlagen');
  });

  test('a mail problem disables the test and says what is missing', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(MailSection, {
      props: {
        snapshot: snapshot({
          mailProblem: 'host',
          hints: { mailFromDiffersFromUser: false, publicUrlMissing: true, legalMissing: [] },
        }),
      },
    });
    expect(wrapper.text()).toContain('Es fehlt der SMTP-Server.');
    expect(wrapper.text()).toContain('PUBLIC_URL ist nicht gesetzt');
    const send = wrapper.findAll('button').find((b) => b.text() === 'Testmail an mich senden');
    expect(send!.attributes('disabled')).toBeDefined();
  });
});
