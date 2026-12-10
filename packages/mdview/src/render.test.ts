import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './render.ts';

describe('renderMarkdown', () => {
  it('renders GFM tables and the title', () => {
    const html = renderMarkdown(
      '# Notes\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
      'notes.md',
      'Notes',
      'full',
    );
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<table>');
    expect(html).toContain('<title>Notes</title>');
  });

  it('shows frontmatter as a table, escaped', () => {
    const html = renderMarkdown('---\nauthor: <b>x</b>\n---\nBody', 'f.md', 'F', 'minimal');
    expect(html).toContain('frontmatter-table');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('author: <b>');
  });
});
