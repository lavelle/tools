import { h } from 'preact';
import render from 'preact-render-to-string';
import { marked } from 'marked';
import YAML from 'yaml';
import { MarkdownPage } from './templates/markdown-page.tsx';

export type RenderMode = 'full' | 'minimal' | 'print';

// Configure marked for GFM
marked.setOptions({
  gfm: true,
  breaks: true,
});

const frontmatterRegex = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderFrontmatterTable(data: Record<string, unknown>): string {
  const rows = Object.entries(data)
    .map(([key, value]) => {
      const display = typeof value === 'string' ? value : JSON.stringify(value);
      return `<tr><td>${escapeHtml(key)}</td><td>${escapeHtml(display)}</td></tr>`;
    })
    .join('\n');

  return `<table class="frontmatter-table"><tbody>\n${rows}\n</tbody></table>`;
}

export function renderMarkdown(
  markdownContent: string,
  filename: string,
  title: string,
  mode: RenderMode = 'full',
): string {
  // Strip and parse YAML frontmatter if present
  let frontmatterHtml = '';
  let body = markdownContent;

  const match = markdownContent.match(frontmatterRegex);
  if (match) {
    try {
      const parsed = YAML.parse(match[1]);
      if (parsed && typeof parsed === 'object') {
        frontmatterHtml = renderFrontmatterTable(parsed as Record<string, unknown>);
      }
    } catch {
      // If YAML parsing fails, leave it for marked to render
    }
    body = markdownContent.slice(match[0].length);
  }

  // Parse markdown to HTML
  const htmlContent = frontmatterHtml + (marked.parse(body, { async: false }) as string);

  // Render the complete page
  const html = render(h(MarkdownPage, { content: htmlContent, title, filename, mode }));

  return '<!DOCTYPE html>\n' + html;
}
