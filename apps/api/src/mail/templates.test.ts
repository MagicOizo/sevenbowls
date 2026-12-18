import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { invitationMail, mailLink, renderMail, testMail } from './templates.js';

describe('mail templates', () => {
  test('a link is PUBLIC_URL plus an absolute path', () => {
    assert.equal(
      mailLink('https://sevenbowls.example', '/f/x/login'),
      'https://sevenbowls.example/f/x/login',
    );
    assert.throws(() => mailLink('https://sevenbowls.example', 'f/x'), /must start with/);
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

  test('the test mail links to PUBLIC_URL', () => {
    const withUrl = renderMail(
      testMail('en', { name: 'Ada', publicUrl: 'https://sevenbowls.example' }),
      'en',
    );
    assert.match(withUrl.text, /Hello Ada,/);
    assert.match(withUrl.text, /https:\/\/sevenbowls.example\//);

    const german = renderMail(
      testMail('de', { name: 'Ada', publicUrl: 'https://s.example' }),
      'de',
    );
    assert.match(german.subject, /Testmail/);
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
