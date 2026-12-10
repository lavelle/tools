// Pure classification logic for startup items. No system calls, so it can be
// unit tested against synthetic items.

import type { StartupConfig, StartupItem } from './types.ts';

export type Verdict = 'blocked' | 'allowed' | 'ignored' | 'unreviewed';

/**
 * A rule matches if it appears anywhere in the item's name, launchd label, or
 * path, case-insensitively. Substring matching is deliberate -- one rule of
 * "Spotify" needs to catch both `/Applications/Spotify.app` (login item) and
 * `com.spotify.client.startuphelper` (SMAppService helper). Keep rules specific
 * enough not to collide; short rules will over-match.
 */
export function matchesRule(item: StartupItem, rule: string): boolean {
  const needle = rule.toLowerCase();
  if (needle.length === 0) return false;
  return [item.name, item.identifier ?? '', item.path ?? ''].some((field) =>
    field.toLowerCase().includes(needle),
  );
}

/** Blocked wins over allowed, so a mistyped overlap fails safe (stays blocked). */
export function classify(item: StartupItem, config: StartupConfig): Verdict {
  if (config.blocked.some((rule) => matchesRule(item, rule))) return 'blocked';
  if (config.allowed.some((rule) => matchesRule(item, rule))) return 'allowed';
  if (config.ignore?.some((rule) => matchesRule(item, rule))) return 'ignored';
  return 'unreviewed';
}

/** Blocked items that are actually switched on -- these are what `apply` fixes. */
export function findViolations(items: StartupItem[], config: StartupConfig): StartupItem[] {
  return items.filter((item) => item.enabled && classify(item, config) === 'blocked');
}

/**
 * Allowed rules with no enabled item behind them. Usually means an app was
 * reinstalled and quietly dropped its login item.
 */
export function findMissing(items: StartupItem[], config: StartupConfig): string[] {
  return config.allowed.filter(
    (rule) => !items.some((item) => item.enabled && matchesRule(item, rule)),
  );
}

/** Enabled items matching no rule at all, so new arrivals get noticed. */
export function findUnreviewed(items: StartupItem[], config: StartupConfig): StartupItem[] {
  return items.filter((item) => item.enabled && classify(item, config) === 'unreviewed');
}

/** Stable ordering for display: source, then name. */
export function sortItems(items: StartupItem[]): StartupItem[] {
  return [...items].sort(
    (a, b) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name),
  );
}
