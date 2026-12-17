import { describe, expect, test } from 'vitest';

import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  test('the top heading becomes h2, whether the text starts with # or ##', () => {
    const html = renderMarkdown(
      '## Verantwortlich\n\ntext\n\n### Kontakt\n\n## Hoster\n\n###### tief',
    );
    expect(html).toContain('<h2>Verantwortlich</h2>');
    expect(html).toContain('<h3>Kontakt</h3>');
    expect(html).toContain('<h2>Hoster</h2>');
    expect(html).toContain('<h6>tief</h6>');
    expect(html).not.toContain('<h1');
  });

  test('renders the usual Markdown, headings below the page title', () => {
    const html = renderMarkdown('# Impressum\n\n**Max Muster**\n\n- eins\n- zwei');
    expect(html).toContain('<h2>Impressum</h2>');
    expect(html).toContain('<strong>Max Muster</strong>');
    expect(html).toContain('<li>eins</li>');
  });

  test('raw HTML is escaped, never passed through', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
  });

  test('only safe links become links; external ones get rel', () => {
    const html = renderMarkdown(
      '[a](javascript:alert(1)) [b](data:text/html,x) [c](//evil.example) [d](https://example.com) [e](mailto:a@example.com) [f](/datenschutz)',
    );
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="data');
    expect(html).not.toContain('href="//evil');
    expect(html).toContain('<a href="https://example.com" rel="noopener noreferrer">d</a>');
    expect(html).toContain('href="mailto:a@example.com"');
    expect(html).toContain('href="/datenschutz"');
  });

  test('images are not rendered', () => {
    expect(renderMarkdown('![x](https://tracker.example/pixel.png)')).not.toContain('<img');
  });
});
