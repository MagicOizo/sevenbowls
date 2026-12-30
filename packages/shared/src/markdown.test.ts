import assert from 'node:assert/strict';
import test from 'node:test';

import { renderMarkdown } from './markdown.js';

test('the top heading becomes h2, whether the text starts with # or ##', () => {
  const html = renderMarkdown(
    '## Verantwortlich\n\ntext\n\n### Kontakt\n\n## Hoster\n\n###### tief',
  );
  assert.ok(html.includes('<h2>Verantwortlich</h2>'));
  assert.ok(html.includes('<h3>Kontakt</h3>'));
  assert.ok(html.includes('<h2>Hoster</h2>'));
  assert.ok(html.includes('<h6>tief</h6>'));
  assert.ok(!html.includes('<h1'));
});

test('renders the usual Markdown, headings below the page title', () => {
  const html = renderMarkdown('# Impressum\n\n**Max Muster**\n\n- eins\n- zwei');
  assert.ok(html.includes('<h2>Impressum</h2>'));
  assert.ok(html.includes('<strong>Max Muster</strong>'));
  assert.ok(html.includes('<li>eins</li>'));
});

test('raw HTML is escaped, never passed through', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
  assert.ok(!html.includes('<script'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('only safe links become links; external ones get rel', () => {
  const html = renderMarkdown(
    '[a](javascript:alert(1)) [b](data:text/html,x) [c](//evil.example) [d](https://example.com) [e](mailto:a@example.com) [f](/datenschutz)',
  );
  assert.ok(!html.includes('href="javascript'));
  assert.ok(!html.includes('href="data'));
  assert.ok(!html.includes('href="//evil'));
  assert.ok(html.includes('<a href="https://example.com" rel="noopener noreferrer">d</a>'));
  assert.ok(html.includes('href="mailto:a@example.com"'));
  assert.ok(html.includes('href="/datenschutz"'));
});

test('images are not rendered', () => {
  assert.ok(!renderMarkdown('![x](https://tracker.example/pixel.png)').includes('<img'));
});

test('a text without headings renders', () => {
  assert.equal(renderMarkdown('nur Text'), '<p>nur Text</p>\n');
});
