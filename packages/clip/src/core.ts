import { load as cheerioLoad } from 'cheerio';
import { marked } from 'marked';

// ---------------------------------------------------------------------------
// HTML cleaning for markdown conversion
// ---------------------------------------------------------------------------

export function cleanHtmlForMarkdown(html: string): string {
  const $ = cheerioLoad(html);

  // Convert emoji images to :emoji: text
  $('span.c-emoji, span[class*="c-emoji"]').each((_i, el) => {
    const img = $(el).find('img[data-stringify-emoji]');
    if (img.length) {
      $(el).replaceWith(img.attr('data-stringify-emoji') || '');
    }
  });
  $('img[data-stringify-emoji]').each((_i, el) => {
    $(el).replaceWith($(el).attr('data-stringify-emoji') || '');
  });

  // Remove Slack paragraph break spans -> newline
  $('span.c-mrkdwn__br, span[class*="c-mrkdwn__br"]').each((_i, el) => {
    $(el).replaceWith('\n');
  });

  // Strip Slack wrapper divs (keep content, wrap in <p>)
  $('div.p-rich_text_section, div[class*="p-rich_text_section"]').each((_i, el) => {
    $(el).replaceWith(`<p>${$(el).html()}</p>`);
  });

  // Simplify links: keep only href
  $('a').each((_i, el) => {
    const href = $(el).attr('href');
    const inner = $(el).html();
    $(el).replaceWith(`<a href="${href}">${inner}</a>`);
  });

  return $.html();
}

// ---------------------------------------------------------------------------
// Table cleaning
// ---------------------------------------------------------------------------

export function cleanTableHtml(html: string): string {
  const $ = cheerioLoad(html);

  const table = $('table').first();
  if (table.length === 0) {
    return '';
  }

  const structuralTags = new Set([
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'th',
    'td',
    'caption',
    'colgroup',
    'col',
  ]);
  const keepAttrs = new Set(['colspan', 'rowspan']);

  table.find('*').each((_i, el) => {
    const $el = $(el);
    const tag = el.tagName?.toLowerCase();

    if (!tag) return;

    if (!structuralTags.has(tag)) {
      $el.replaceWith($el.html() || '');
      return;
    }

    const attrNames = Object.keys($el.attr() || {});
    for (const attr of attrNames) {
      if (!keepAttrs.has(attr)) {
        $el.removeAttr(attr);
      }
    }
  });

  const tableAttrNames = Object.keys(table.attr() || {});
  for (const attr of tableAttrNames) {
    table.removeAttr(attr);
  }

  return $.html(table);
}

// ---------------------------------------------------------------------------
// List to table
// ---------------------------------------------------------------------------

export function listToTableHtml(text: string): string {
  const rows = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => `<tr><td>${line}</td></tr>`)
    .join('');
  return `<table><tbody>${rows}</tbody></table>`;
}

// ---------------------------------------------------------------------------
// Markdown to rich-text HTML
// ---------------------------------------------------------------------------

export function markdownToRichHtml(markdown: string, noHeaders: boolean): string {
  let html = marked.parse(markdown, { async: false, gfm: true, breaks: true }) as string;

  if (noHeaders) {
    const $ = cheerioLoad(html);
    $('h1, h2, h3, h4, h5, h6').each((_i, el) => {
      const $el = $(el);
      $el.replaceWith(`<br><p><b>${$el.html()}</b></p>`);
    });
    html = $.html();
  }

  return html;
}

// ---------------------------------------------------------------------------
// HTML table to CSV
// ---------------------------------------------------------------------------

export function csvEscape(field: string): string {
  if (field.includes(',') || field.includes('"') || field.includes('\n')) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

export function htmlTableToCsv(html: string): string {
  const $ = cheerioLoad(html);

  // Collect headers from th elements across all tables
  const headers: string[] = [];
  $('th').each((_i, el) => {
    const text = $(el).text().trim();
    if (text) headers.push(text);
  });

  // Collect data rows from tr elements containing td cells
  const dataRows: string[][] = [];
  $('tr').each((_i, tr) => {
    const cells = $(tr).find('> td');
    if (cells.length === 0) return;

    const row: string[] = [];
    cells.each((_j, td) => {
      const text = $(td).text().trim();
      // Skip icon-only cells (no text, just images)
      if (!text && $(td).find('img').length > 0) return;
      row.push(text);
    });

    if (row.length > 0) dataRows.push(row);
  });

  if (headers.length === 0 && dataRows.length === 0) {
    return '';
  }

  const csvRows: string[] = [];
  if (headers.length > 0) {
    csvRows.push(headers.map(csvEscape).join(','));
  }
  for (const row of dataRows) {
    csvRows.push(row.map(csvEscape).join(','));
  }

  return csvRows.join('\n') + '\n';
}
