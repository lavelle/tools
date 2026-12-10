import { createHash } from 'node:crypto';
import type { Entry } from './envfile.ts';

/** Shorter values show no prefix, so a short password is never half revealed. */
export const PREFIX_MIN_LENGTH = 24;
export const PREFIX_LENGTH = 8;

export type Description = {
  file: string;
  key: string;
  length: number;
  prefix: string | null;
  fingerprint: string;
  example: boolean;
};

export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 6);
}

export function describeEntry(entry: Entry): Description {
  const { file, key, value, example } = entry;
  return {
    file,
    key,
    length: value.length,
    prefix: value.length >= PREFIX_MIN_LENGTH ? value.slice(0, PREFIX_LENGTH) : null,
    fingerprint: fingerprint(value),
    example,
  };
}

export function formatTable(rows: Description[]): string {
  const header = ['FILE', 'KEY', 'LEN', 'PREFIX', 'FPRINT'];
  const cells = rows.map((row) => [
    row.example ? `${row.file} (example)` : row.file,
    row.key,
    String(row.length),
    row.prefix === null ? '<short>' : `${row.prefix}…`,
    row.fingerprint,
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i].length)));
  return [header, ...cells]
    .map((line) =>
      line.map((cell, i) => (i === line.length - 1 ? cell : cell.padEnd(widths[i]))).join('  '),
    )
    .join('\n');
}
