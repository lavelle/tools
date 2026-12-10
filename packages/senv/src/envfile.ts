import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';

export type Entry = {
  /** Path relative to the root the files were discovered from. */
  file: string;
  key: string;
  value: string;
  /** From a .example/.sample/.template file, so never used to resolve a key. */
  example: boolean;
};

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.wrangler',
  '.next',
  '.turbo',
]);
const MAX_DEPTH = 6;

export function isEnvFileName(name: string): boolean {
  return /^\.env(\..+)?$/.test(name) || /^\.dev\.vars(\..+)?$/.test(name) || name === '.envrc';
}

export function isExampleFile(name: string): boolean {
  return /\.(example|sample|template)$/.test(name);
}

export function findRoot(cwd: string = process.cwd()): string {
  try {
    return execSync('git rev-parse --show-toplevel', {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return cwd;
  }
}

/** Env files under root, as paths relative to it, sorted. */
export function findEnvFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name)) walk(full, depth + 1);
      } else if (entry.isFile() && isEnvFileName(entry.name)) {
        found.push(path.relative(root, full));
      }
    }
  };
  walk(root, 0);
  return found.sort();
}

export function parseEnv(contents: string): Record<string, string> {
  return parse(contents);
}

/** Entries from the given files, which are relative to root. */
export function loadEntries(root: string, files: string[]): Entry[] {
  return files.flatMap((file) => {
    const contents = readFileSync(path.resolve(root, file), 'utf-8');
    const example = isExampleFile(path.basename(file));
    return Object.entries(parseEnv(contents)).map(([key, value]) => ({
      file,
      key,
      value,
      example,
    }));
  });
}

/**
 * Quote a value so that dotenv parses it back unchanged. dotenv expands \n in
 * double quotes and does no other unescaping, so a value holding both quote
 * characters cannot be written.
 */
export function quoteValue(value: string): string {
  if (/^[A-Za-z0-9_\-./:+=@,~%]*$/.test(value)) return value;
  if (value.includes('\n') || value.includes('\r')) {
    if (value.includes('"') || value.includes('\\n')) {
      throw new Error('Cannot write a multiline value that contains " or a literal \\n.');
    }
    return `"${value.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}"`;
  }
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  throw new Error('Cannot write a value that contains both kinds of quote.');
}

function keyLinePattern(key: string): RegExp {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\s*(export\\s+)?${escaped}\\s*=`);
}

/** Opening quote of a value that does not close on the same line. */
function opensMultiline(line: string): boolean {
  const value = line.slice(line.indexOf('=') + 1).trim();
  const quote = value[0];
  if (quote !== '"' && quote !== "'" && quote !== '`') return false;
  return value.indexOf(quote, 1) === -1;
}

/**
 * Set a key in env file contents, replacing it in place if present (keeping
 * an `export` prefix) or appending it otherwise. Comments and order are kept.
 */
export function setKey(contents: string, key: string, value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) throw new Error(`Invalid key name: ${key}`);
  const quoted = quoteValue(value);
  const lines = contents.split('\n');
  const pattern = keyLinePattern(key);
  const index = lines.findIndex((line) => pattern.test(line));
  if (index === -1) {
    const body = contents === '' || contents.endsWith('\n') ? contents : `${contents}\n`;
    return `${body}${key}=${quoted}\n`;
  }
  if (opensMultiline(lines[index])) {
    throw new Error(`${key} has a multiline value; edit it by hand.`);
  }
  const prefix = pattern.exec(lines[index])?.[1] ?? '';
  lines[index] = `${prefix}${key}=${quoted}`;
  return lines.join('\n');
}

/** Remove every line that sets the key. Returns null if it was not there. */
export function removeKey(contents: string, key: string): string | null {
  const lines = contents.split('\n');
  const pattern = keyLinePattern(key);
  const matching = lines.filter((line) => pattern.test(line));
  if (matching.length === 0) return null;
  if (matching.some(opensMultiline)) {
    throw new Error(`${key} has a multiline value; edit it by hand.`);
  }
  return lines.filter((line) => !pattern.test(line)).join('\n');
}
