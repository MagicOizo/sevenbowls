import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ERROR_CODES } from '@sevenbowls/shared';

import { ApiError } from '../lib/api-error.js';
import { invitationMail, mailLink, renderMail, testMail } from './templates.js';

describe('mail templates', () => {
  test('a link is PUBLIC_URL plus the path — and refused without PUBLIC_URL', () => {
    assert.equal(
      mailLink('https://sevenbowls.example', '/f/x/login'),
      'https://sevenbowls.example/f/x/login',
    );
    assert.throws(
      () => mailLink(undefined, '/'),
      (error: unknown) =>
        error instanceof ApiError && error.code === ERROR_CODES.MAIL_PUBLIC_URL_MISSING,
    );
  });

  test('both parts carry the same content; the text part stands on its own', () => {
    const mail = renderMail(
      {
        subject: 'Betreff',
        blocks: [
          { kind: 'paragraph', text: 'Hallo,' },
          { kind: 'code', text: '123456' },
          { kind: 'link', label: 'Öffnen', href: 'https://sevenbowls.example/' },
        ],
      },
      'de',
    );
    assert.equal(mail.subject, 'Betreff');
    assert.equal(mail.text, 'Hallo,\n\n    123456\n\nÖffnen:\nhttps://sevenbowls.example/\n');
    assert.match(mail.html, /<html lang="de">/);
    assert.match(mail.html, /123456/);
    assert.match(mail.html, /href="https:\/\/sevenbowls.example\/"/);
  });

  test('the HTML part escapes every text', () => {
    const mail = renderMail(
      {
        subject: '<b>',
        blocks: [
          { kind: 'paragraph', text: '<script>alert(1)</script> & "x"' },
          { kind: 'link', label: '<i>', href: 'https://e.example/?a="><script>' },
        ],
      },
      'en',
    );
    assert.ok(!mail.html.includes('<script>'));
    assert.ok(!mail.html.includes('<b>'));
    assert.match(mail.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;/);
    assert.match(mail.html, /href="https:\/\/e.example\/\?a=&quot;&gt;&lt;script&gt;"/);
  });

  test('the test mail links to PUBLIC_URL, or says that it is missing', () => {
    const withUrl = renderMail(
      testMail('en', { name: 'Ada', publicUrl: 'https://sevenbowls.example' }),
      'en',
    );
    assert.match(withUrl.text, /Hello Ada,/);
    assert.match(withUrl.text, /https:\/\/sevenbowls.example\//);

    const withoutUrl = renderMail(testMail('de', { name: 'Ada', publicUrl: undefined }), 'de');
    assert.match(withoutUrl.subject, /Testmail/);
    assert.match(withoutUrl.text, /PUBLIC_URL ist nicht gesetzt/);
    assert.ok(!withoutUrl.text.includes('http'));
  });

  test('the invitation names the family, carries the link and says how long it lasts', () => {
    const link = 'https://sevenbowls.example/f/mueller/invite#token';
    for (const locale of ['de', 'en'] as const) {
      const content = invitationMail(locale, {
        name: 'Chris <b>',
        familyName: 'Familie Müller',
        link,
        validDays: 7,
      });
      const mail = renderMail(content, locale);
      assert.match(mail.subject, /Familie Müller/);
      assert.ok(mail.text.includes(link));
      assert.match(mail.text, /7/);
      assert.doesNotMatch(mail.html, /<b>/, 'names are escaped');
    }
  });
});
