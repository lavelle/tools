import chalk from 'chalk';
import { formatAgo, type DeltaKind, type KeyStats, type RunSummary } from './analyse.ts';

const MARKERS: Record<DeltaKind | 'unchanged', string> = {
  broke: '[!!]',
  recovered: '[ok]',
  changed: '[~~]',
  appeared: '[++]',
  disappeared: '[--]',
  unchanged: '[==]',
};

const COLOURS: Record<DeltaKind | 'unchanged', (s: string) => string> = {
  broke: chalk.red,
  recovered: chalk.green,
  changed: chalk.yellow,
  appeared: chalk.cyan,
  disappeared: chalk.yellow,
  unchanged: chalk.gray,
};

const HEADLINES: Record<DeltaKind, string> = {
  broke: 'broke',
  recovered: 'recovered',
  changed: 'changed',
  appeared: 'newly present',
  disappeared: 'no longer reported',
};

/** 'broken in 5/26 runs; last broke 3d ago' -- the bit that's actually useful. */
function historyLine(stats: KeyStats, now: Date): string {
  if (stats.brokenRuns === 0) {
    return `never broken in ${stats.runsSeen} run${stats.runsSeen === 1 ? '' : 's'}`;
  }

  const parts = [`broken in ${stats.brokenRuns}/${stats.runsSeen} runs`];
  if (stats.lastBrokenAt) parts.push(`last broke ${formatAgo(stats.lastBrokenAt, now)}`);
  if (stats.status === 'ok' && stats.streak > 1) parts.push(`ok for ${stats.streak} runs`);
  return parts.join('; ');
}

export interface FormatOptions {
  now?: Date;
  /** Include keys that didn't change this run (default true) */
  includeUnchanged?: boolean;
}

/**
 * Render a run summary as the "how was this run different" block. Returns a string
 * rather than printing, so it can be asserted on in tests.
 */
export function formatRunSummary(summary: RunSummary, options: FormatOptions = {}): string {
  const now = options.now ?? new Date();
  const includeUnchanged = options.includeUnchanged ?? true;
  const statsByKey = new Map(summary.stats.map((s) => [s.key, s]));
  const deltasByKey = new Map(summary.deltas.map((d) => [d.key, d]));

  const lines: string[] = [];

  const header = summary.previous
    ? `${summary.runsOnRecord} runs on record; previous run ${formatAgo(
        summary.previous.timestamp,
        now,
      )}`
    : `first run on record -- nothing to compare against yet`;
  lines.push(chalk.bold.cyan('History'), chalk.gray(`  ${header}`));

  // Deltas first: they answer "what's different this time".
  for (const delta of summary.deltas) {
    const colour = COLOURS[delta.kind];
    const transition =
      delta.from && delta.to ? ` (${delta.from.status} -> ${delta.to.status})` : '';
    lines.push(
      colour(`  ${MARKERS[delta.kind]} ${delta.key}  ${HEADLINES[delta.kind]}${transition}`),
    );

    if (delta.to?.message) {
      lines.push(chalk.gray(`        ${delta.to.message}`));
    }
    for (const change of delta.attributeChanges) {
      lines.push(
        chalk.gray(`        ${change.name}: ${change.from ?? '-'} -> ${change.to ?? '-'}`),
      );
    }
    const stats = statsByKey.get(delta.key);
    if (stats) lines.push(chalk.gray(`        ${historyLine(stats, now)}`));
  }

  if (includeUnchanged) {
    for (const stats of summary.stats) {
      if (deltasByKey.has(stats.key)) continue;
      lines.push(
        COLOURS.unchanged(
          `  ${MARKERS.unchanged} ${stats.key}  unchanged (${stats.status}); ${historyLine(
            stats,
            now,
          )}`,
        ),
      );
    }
  }

  return lines.join('\n');
}
