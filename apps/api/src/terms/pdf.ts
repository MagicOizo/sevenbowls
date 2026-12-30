import type { Locale } from '@sevenbowls/shared';
import { markdownTokens } from '@sevenbowls/shared/markdown';
import PDFDocument from 'pdfkit';

/**
 * The PDF of a version of the terms of use (Slice 38), made once when it is
 * published and kept in its row: what someone agreed to, as a file they can
 * keep. Laid out from the same Markdown tokens the pages render (no raw HTML,
 * checked links), with a head that names the version and the day it takes
 * effect, and page numbers.
 *
 * In the PDF's standard fonts (Helvetica): they need no file, and their
 * encoding (WinAnsi) holds German and English with „“, – and €. A character
 * outside it becomes "?" rather than a broken glyph.
 */

const MARGIN = 56;
const COLOR = '#2a1a15';
const MUTED = '#6c554c';

const WORDS: Record<Locale, { title: string; version: string; effective: string; page: string }> = {
  de: {
    title: 'Nutzungsbedingungen',
    version: 'Fassung',
    effective: 'gültig ab',
    page: 'Seite',
  },
  en: { title: 'Terms of use', version: 'Version', effective: 'in force from', page: 'Page' },
};

/** Characters WinAnsi has beyond Latin-1, by code point. */
const WIN_ANSI_EXTRA = new Set(
  '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split('').map((char) => char.codePointAt(0)!),
);

/** Text the standard fonts can show: anything else becomes "?". */
export function winAnsi(text: string): string {
  let out = '';
  for (const char of text) {
    const code = char.codePointAt(0)!;
    const latin1 = (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff);
    out += latin1 || code === 0x0a || WIN_ANSI_EXTRA.has(code) ? char : '?';
  }
  return out;
}

function formatDay(iso: string | Date, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'Europe/Berlin',
  }).format(new Date(iso));
}

type Token = ReturnType<typeof markdownTokens>[number];

/** One run of text in a line: plain, bold, italic, or a link. */
interface Run {
  text: string;
  bold: boolean;
  italic: boolean;
  link: string | null;
}

/** The runs of an inline token, with emphasis and links. */
function runsOf(inline: Token): Run[] {
  const runs: Run[] = [];
  let bold = 0;
  let italic = 0;
  let link: string | null = null;
  for (const child of inline.children ?? []) {
    switch (child.type) {
      case 'strong_open':
        bold += 1;
        break;
      case 'strong_close':
        bold -= 1;
        break;
      case 'em_open':
        italic += 1;
        break;
      case 'em_close':
        italic -= 1;
        break;
      case 'link_open':
        link = String(child.attrGet('href') ?? '') || null;
        break;
      case 'link_close':
        link = null;
        break;
      // A line break in the source is a space; only a hard break breaks the line.
      case 'softbreak':
        runs.push({ text: ' ', bold: bold > 0, italic: italic > 0, link: null });
        break;
      case 'hardbreak':
        runs.push({ text: '\n', bold: bold > 0, italic: italic > 0, link: null });
        break;
      case 'text':
      case 'code_inline':
        runs.push({ text: winAnsi(child.content), bold: bold > 0, italic: italic > 0, link });
        break;
      default:
        break;
    }
  }
  // Neighbours in the same style become one run: pdfkit lays out few long runs
  // better than many short ones.
  const merged: Run[] = [];
  for (const run of runs) {
    if (run.text === '') continue;
    const last = merged.at(-1);
    if (
      last &&
      last.bold === run.bold &&
      last.italic === run.italic &&
      last.link === run.link &&
      run.text !== '\n' &&
      !last.text.endsWith('\n')
    ) {
      last.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

function fontOf(run: Pick<Run, 'bold' | 'italic'>): string {
  if (run.bold && run.italic) return 'Helvetica-BoldOblique';
  if (run.bold) return 'Helvetica-Bold';
  if (run.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

/** A piece of a word in one style. */
interface Piece {
  text: string;
  run: Run;
  width: number;
}

/** A word: pieces with no break between them, then a space or a hard break. */
interface Word {
  pieces: Piece[];
  width: number;
  hardBreak: boolean;
}

/** The words of the runs; a word may change style midway ("**Inhalte**:"). */
function wordsOf(doc: PDFKit.PDFDocument, runs: Run[]): Word[] {
  const words: Word[] = [];
  let current: Word = { pieces: [], width: 0, hardBreak: false };
  const finish = (hardBreak: boolean): void => {
    if (current.pieces.length > 0 || hardBreak) {
      current.hardBreak = hardBreak;
      words.push(current);
    }
    current = { pieces: [], width: 0, hardBreak: false };
  };
  for (const run of runs) {
    for (const part of run.text.split(/(\s+)/)) {
      if (part === '') continue;
      if (/^\s+$/.test(part)) {
        finish(part.includes('\n'));
        continue;
      }
      const width = doc.font(fontOf(run)).widthOfString(part);
      current.pieces.push({ text: part, run, width });
      current.width += width;
    }
  }
  finish(false);
  return words;
}

/**
 * Writes runs as one paragraph: lays the words out line by line itself, since
 * pdfkit's continued text breaks lines wrongly where the style changes.
 */
function writeRuns(
  doc: PDFKit.PDFDocument,
  runs: Run[],
  options: { size: number; indent?: number; prefix?: string },
): void {
  const left = MARGIN + (options.indent ?? 0);
  const width = doc.page.width - MARGIN - left;
  const lineHeight = options.size * 1.35;
  doc.fontSize(options.size).fillColor(COLOR);
  const space = doc.font('Helvetica').widthOfString(' ');
  let y = doc.y;
  let prefix = options.prefix;

  const flush = (line: Word[]): void => {
    if (y + lineHeight > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    if (prefix !== undefined) {
      doc.font('Helvetica').text(prefix, left - 14, y, { lineBreak: false });
      prefix = undefined;
    }
    let x = left;
    line.forEach((word, index) => {
      if (index > 0) x += space;
      for (const piece of word.pieces) {
        const linked = piece.run.link !== null && /^(https?:|mailto:)/i.test(piece.run.link);
        doc.font(fontOf(piece.run)).text(piece.text, x, y, {
          lineBreak: false,
          ...(linked ? { link: piece.run.link!, underline: true } : { underline: false }),
        });
        x += piece.width;
      }
    });
    y += lineHeight;
  };

  let line: Word[] = [];
  let lineWidth = 0;
  for (const word of wordsOf(doc, runs)) {
    const needed = (line.length > 0 ? space : 0) + word.width;
    if (line.length > 0 && lineWidth + needed > width) {
      flush(line);
      line = [];
      lineWidth = 0;
    }
    if (word.pieces.length > 0) {
      lineWidth += (line.length > 0 ? space : 0) + word.width;
      line.push(word);
    }
    if (word.hardBreak) {
      flush(line);
      line = [];
      lineWidth = 0;
    }
  }
  if (line.length > 0 || runs.length === 0) flush(line);
  doc.x = MARGIN;
  doc.y = y;
}

/** What the PDF shows. */
export interface TermsPdfInput {
  text: string;
  version: number;
  effectiveAt: string | Date;
  locale: Locale;
  /** The address of the instance, for the head. */
  instance: string;
  /** Set on a draft's preview: says so on every page. */
  draft?: boolean;
}

/** Makes the PDF. */
export async function renderTermsPdf(input: TermsPdfInput): Promise<Buffer> {
  const words = WORDS[input.locale];
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN + 16, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: {
      Title: `${words.title} – ${words.version} ${String(input.version)}`,
      Producer: 'Sevenbowls',
      Creator: 'Sevenbowls',
    },
    lang: input.locale,
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // The head: what this is, which version, from when.
  doc.font('Helvetica-Bold').fontSize(20).fillColor(COLOR).text(winAnsi(words.title));
  doc
    .moveDown(0.3)
    .font('Helvetica')
    .fontSize(10.5)
    .fillColor(MUTED)
    .text(
      winAnsi(
        `${words.version} ${String(input.version)} · ${words.effective} ${formatDay(input.effectiveAt, input.locale)} · ${input.instance}`,
      ),
    );
  if (input.draft) {
    doc
      .moveDown(0.3)
      .font('Helvetica-Bold')
      .fillColor('#9c2b1d')
      .text(input.locale === 'de' ? 'ENTWURF – nicht veröffentlicht' : 'DRAFT – not published');
  }
  doc.moveDown(1.2);

  const tokens = markdownTokens(input.text);
  const lists: Array<{ ordered: boolean; next: number }> = [];
  let pendingItem: string | null = null;
  let headingSize: number | null = null;
  for (const token of tokens) {
    switch (token.type) {
      case 'heading_open': {
        const level = Number(token.tag.slice(1));
        headingSize = level <= 2 ? 14 : 12;
        doc.moveDown(0.6);
        // A heading stays with at least a few lines of what follows it.
        if (doc.y + 5 * 14 > doc.page.height - doc.page.margins.bottom) doc.addPage();
        break;
      }
      case 'heading_close':
        headingSize = null;
        doc.moveDown(0.3);
        break;
      case 'bullet_list_open':
        lists.push({ ordered: false, next: 1 });
        break;
      case 'ordered_list_open':
        lists.push({ ordered: true, next: Number(token.attrGet('start') ?? 1) });
        break;
      case 'bullet_list_close':
      case 'ordered_list_close':
        lists.pop();
        if (lists.length === 0) doc.moveDown(0.4);
        break;
      case 'list_item_open': {
        const list = lists.at(-1);
        if (list) {
          pendingItem = list.ordered ? `${String(list.next)}.` : '•';
          list.next += 1;
        }
        break;
      }
      case 'inline': {
        const runs = runsOf(token);
        if (headingSize !== null) {
          writeRuns(
            doc,
            runs.map((run) => ({ ...run, bold: true })),
            { size: headingSize },
          );
        } else {
          const indent = lists.length * 16;
          writeRuns(doc, runs, {
            size: 10.5,
            indent,
            ...(pendingItem !== null ? { prefix: pendingItem } : {}),
          });
          pendingItem = null;
        }
        break;
      }
      case 'paragraph_close':
        if (lists.length === 0) doc.moveDown(0.6);
        break;
      case 'hr':
        doc.moveDown(0.5);
        break;
      case 'fence':
      case 'code_block':
        doc.font('Courier').fontSize(9.5).fillColor(COLOR).text(winAnsi(token.content));
        doc.moveDown(0.6);
        break;
      default:
        break;
    }
  }

  // Page numbers, once every page is there.
  const range = doc.bufferedPageRange();
  for (let index = 0; index < range.count; index += 1) {
    doc.switchToPage(range.start + index);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Helvetica')
      .fontSize(9)
      .fillColor(MUTED)
      .text(
        winAnsi(
          `${words.title} · ${words.version} ${String(input.version)} · ${words.page} ${String(index + 1)}/${String(range.count)}`,
        ),
        MARGIN,
        doc.page.height - MARGIN,
        { width: doc.page.width - 2 * MARGIN, align: 'center', lineBreak: false },
      );
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return done;
}
