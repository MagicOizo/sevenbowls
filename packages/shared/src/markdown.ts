import MarkdownIt from 'markdown-it';

/**
 * Markdown for the legal pages (Notes/sevenbowls-plan.md §2.5.2), the one
 * place the app shows HTML it did not write. Safe by construction, not by
 * cleaning up afterwards:
 *  - `html: false` — raw HTML in the text is escaped, never passed through;
 *  - links only to http(s), mailto, this site's own paths and anchors —
 *    `javascript:` and `data:` do not become links;
 *  - no images: they would load from elsewhere, which the CSP forbids anyway;
 *  - headings move so the text's top level becomes h2 and none is skipped
 *    after the page's single h1 — whether the text starts with `#` or `##`.
 * The CSP stays as it is (script-src 'self'): even a mistake here could not
 * run a script. One function for both ways a legal text is shown: the web app
 * loads it lazily (`@sevenbowls/shared/markdown`, a subpath of its own so the
 * main entry does not pull markdown-it into every bundle), and the server
 * renders the same HTML into the page for readers without JavaScript (Slice 36).
 */
const markdown = new MarkdownIt({ html: false, linkify: true, typographer: false });
markdown.disable(['image']);

const SAFE_LINK = /^(https?:|mailto:|\/(?!\/)|#)/i;
markdown.validateLink = (url: string): boolean => SAFE_LINK.test(url.trim());

markdown.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  const token = tokens[index];
  if (token && /^https?:/i.test(String(token.attrGet('href') ?? ''))) {
    token.attrSet('rel', 'noopener noreferrer');
  }
  return self.renderToken(tokens, index, options);
};

markdown.core.ruler.push('shift_headings', (state) => {
  const headings = state.tokens.filter(
    (token) => token.type === 'heading_open' || token.type === 'heading_close',
  );
  const top = Math.min(...headings.map((token) => Number(token.tag.slice(1))));
  for (const token of headings) {
    token.tag = `h${Math.min(Number(token.tag.slice(1)) - top + 2, 6)}`;
  }
});

/** The HTML for a legal text. */
export function renderMarkdown(text: string): string {
  return markdown.render(text);
}

/**
 * The tokens of a text, after the same rules: for the server's PDF of the
 * terms of use (Slice 38), which lays out headings, paragraphs, lists and
 * emphasis itself. Raw HTML stays text, links are checked the same way.
 */
export function markdownTokens(text: string): ReturnType<typeof markdown.parse> {
  return markdown.parse(text, {});
}
