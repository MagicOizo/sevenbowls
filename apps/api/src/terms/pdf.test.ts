import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { renderTermsPdf, winAnsi } from './pdf.js';

describe('terms PDF', () => {
  test('keeps what the standard fonts can show and marks the rest', () => {
    assert.equal(winAnsi('Größe „ä“ – 5 € …'), 'Größe „ä“ – 5 € …');
    assert.equal(winAnsi('Pfeil → und 🍲'), 'Pfeil ? und ?');
    assert.equal(winAnsi('Zeile\nzwei'), 'Zeile\nzwei');
  });

  test('makes a PDF of headings, lists, emphasis and links over several pages', async () => {
    const paragraph =
      'Ein Absatz mit **fett**, *kursiv* und einem [Link](https://example.org), der lang genug ist, um umzubrechen. ';
    const text = [
      '## 1 Worum es geht',
      paragraph.repeat(4),
      '- eins\n- zwei mit **übernommenen Inhalten**: Rezepte\n- drei',
      '1. erstens\n2. zweitens',
      ...Array.from(
        { length: 30 },
        (_, index) => `## ${String(index + 2)} Abschnitt\n\n${paragraph}`,
      ),
    ].join('\n\n');
    const pdf = await renderTermsPdf({
      text,
      version: 3,
      effectiveAt: '2027-03-01T00:00:00+01:00',
      locale: 'de',
      instance: 'https://sevenbowls.example',
    });
    const raw = pdf.toString('latin1');
    assert.ok(raw.startsWith('%PDF-'));
    assert.ok(raw.trimEnd().endsWith('%%EOF'));
    const pages = raw.match(/\/Type \/Page\b/g)?.length ?? 0;
    assert.ok(pages >= 2, `more than one page (${String(pages)})`);
    assert.match(raw, /\/URI \(https:\/\/example\.org\)/, 'the link is a link');
  });

  test('an empty draft is still a PDF', async () => {
    const pdf = await renderTermsPdf({
      text: '',
      version: 1,
      effectiveAt: new Date(),
      locale: 'en',
      instance: 'https://sevenbowls.example',
      draft: true,
    });
    assert.ok(pdf.subarray(0, 5).toString() === '%PDF-');
  });
});
