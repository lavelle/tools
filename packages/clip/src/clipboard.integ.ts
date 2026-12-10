import { execSync } from 'node:child_process';
import clipboardy from 'clipboardy';
import { describe, expect, it } from 'vitest';
import { getClipboardHtml, setClipboardHtml } from './clipboard.ts';

function getClipboardTypes(): string[] {
  const raw = execSync("osascript -e 'clipboard info'", { encoding: 'utf-8' });
  return raw
    .trim()
    .split(', ')
    .filter((s) => s.startsWith('\u00ABclass'));
}

describe('setClipboardHtml', () => {
  it('sets HTML that can be read back via getClipboardHtml', () => {
    const html = '<p><strong>bold</strong> and <em>italic</em></p>';
    setClipboardHtml(html);
    expect(getClipboardHtml()).toBe(html);
  });

  it('sets a plain text representation on the clipboard', () => {
    const html = '<p><strong>hello</strong></p>';
    setClipboardHtml(html, 'hello');
    const text = clipboardy.readSync();
    expect(text).toBe('hello');
  });

  it('puts both HTML and utf8 types on the clipboard', () => {
    setClipboardHtml('<p>test</p>', 'test');
    const types = getClipboardTypes();
    expect(types).toContain('\u00ABclass HTML\u00BB');
    expect(types).toContain('\u00ABclass utf8\u00BB');
  });

  it('defaults plain text to the html when not provided', () => {
    const html = '<p>fallback</p>';
    setClipboardHtml(html);
    const text = clipboardy.readSync();
    expect(text).toBe(html);
  });

  it('handles special characters in HTML', () => {
    const html = '<p>quotes &quot;here&quot; &amp; apostrophe&#39;s</p>';
    setClipboardHtml(html);
    expect(getClipboardHtml()).toBe(html);
  });
});
