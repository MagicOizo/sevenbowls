import { flushPromises, mount } from '@vue/test-utils';
import { beforeAll, describe, expect, test, vi } from 'vitest';

import { refreshSession } from '../api';
import { installAdminMessages } from '../locale-messages';
import { snapshot, stubApi } from '../test-api';
import LegalSection from './LegalSection.vue';

function button(wrapper: ReturnType<typeof mount>, text: string) {
  const found = wrapper.findAll('button').find((b) => b.text() === text);
  if (!found) throw new Error(`no button ${text}`);
  return found;
}

describe('LegalSection', () => {
  beforeAll(() => {
    installAdminMessages();
  });

  test('sends only the fields that changed, for the language being edited', async () => {
    const calls = stubApi({
      signedIn: true,
      handler: (call) => (call.method === 'PATCH' ? Response.json(snapshot()) : undefined),
    });
    await refreshSession();
    const wrapper = mount(LegalSection, { props: { snapshot: snapshot() } });

    await wrapper.get('input[value="en"]').setValue(true);
    const textareas = wrapper.findAll('textarea');
    await textareas[0]!.setValue('# Imprint');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(calls.find((call) => call.method === 'PATCH')?.body).toEqual({
      values: { 'legal.imprintEnText': '# Imprint' },
    });
    expect(textareas[0]!.attributes('lang')).toBe('en');
  });

  test('the template goes only into an empty field, in the language being edited', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(LegalSection, { props: { snapshot: snapshot() } });
    await button(wrapper, 'Vorlage einfügen').trigger('click');
    const privacy = wrapper.findAll('textarea')[1]!;
    expect((privacy.element as HTMLTextAreaElement).value).toContain(
      'unverbindlich, keine Rechtsberatung',
    );
    expect(button(wrapper, 'Vorlage einfügen').attributes('disabled')).toBeDefined();
  });

  test('the preview renders the Markdown as the public page does', async () => {
    stubApi({ signedIn: true });
    const wrapper = mount(LegalSection, { props: { snapshot: snapshot() } });
    await wrapper.findAll('textarea')[0]!.setValue('# Anbieter\n\n<b>raw</b>');
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Vorschau zeigen')!
      .trigger('click');
    await vi.dynamicImportSettled();
    await flushPromises();
    const previewHtml = wrapper.get('.sb-markdown').html();
    expect(previewHtml).toContain('<h2>Anbieter</h2>');
    expect(previewHtml).not.toContain('<b>');
  });

  test('a refused link is shown at its field, in its language', async () => {
    stubApi({
      signedIn: true,
      handler: (call) =>
        call.method === 'PATCH'
          ? Response.json(
              {
                error: {
                  code: 'setting_invalid',
                  message: 'x',
                  details: { key: 'legal.imprintEnUrl', expected: 'an absolute http(s) URL' },
                },
              },
              { status: 400 },
            )
          : undefined,
    });
    await refreshSession();
    const wrapper = mount(LegalSection, { props: { snapshot: snapshot() } });
    await wrapper.get('input[value="en"]').setValue(true);
    await wrapper.findAll('input[type="url"]')[0]!.setValue('example.com');
    await wrapper.get('input[value="de"]').setValue(true);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect((wrapper.get('input[value="en"]').element as HTMLInputElement).checked).toBe(true);
    expect(wrapper.findAll('input[type="url"]')[0]!.attributes('aria-invalid')).toBe('true');
  });
});
