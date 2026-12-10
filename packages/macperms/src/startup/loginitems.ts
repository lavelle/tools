// Legacy login items, the list System Settings shows under "Open at Login".
// Readable and writable through System Events with no elevated privileges.

import { execFileSync } from 'node:child_process';
import type { StartupItem } from './types.ts';

function osascript(script: string): string {
  return execFileSync('osascript', ['-'], {
    input: script,
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Escape a string for embedding in an AppleScript string literal. */
function escapeAppleScript(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Parse tab-delimited "name<tab>path" lines. We emit one line per item rather
 * than using `get properties of every login item`, whose comma-joined output is
 * ambiguous for names that themselves contain commas.
 */
export function parseLoginItems(raw: string): StartupItem[] {
  return raw
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [name, path] = line.split('\t');
      return {
        name: (name ?? '').trim(),
        path: path?.trim() || undefined,
        source: 'login-item' as const,
        enabled: true,
        manualOnly: false,
      };
    });
}

export function readLoginItems(): StartupItem[] {
  const script = `
tell application "System Events"
  set out to ""
  repeat with li in login items
    set out to out & (name of li) & tab & (path of li) & linefeed
  end repeat
  return out
end tell
`;
  return parseLoginItems(osascript(script));
}

export function removeLoginItem(name: string): void {
  const script = `
tell application "System Events"
  delete (every login item whose name is "${escapeAppleScript(name)}")
end tell
`;
  osascript(script);
}
