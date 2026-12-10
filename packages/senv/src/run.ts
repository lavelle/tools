import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fingerprint } from './describe.ts';
import type { Entry } from './envfile.ts';
import { MaskStream, type Needle } from './mask.ts';

export class SenvError extends Error {}

/**
 * The entry a key resolves to. With a file, only that file counts. Without
 * one, every non-example file that sets the key must agree on its value;
 * otherwise the caller has to choose, since .env.local and .env.production
 * often hold different keys on purpose.
 */
export function resolveKey(entries: Entry[], key: string, file?: string): Entry {
  const candidates = entries.filter(
    (e) => e.key === key && (file === undefined ? !e.example : e.file === file),
  );
  if (candidates.length === 0) {
    throw new SenvError(
      file ? `${key} is not set in ${file}.` : `${key} is not set in any env file.`,
    );
  }
  const distinct = new Set(candidates.map((e) => e.value));
  if (distinct.size > 1) {
    const files = candidates.map((e) => `${e.file} (${fingerprint(e.value)})`).join(', ');
    throw new SenvError(`${key} has different values in ${files}. Choose one with --file.`);
  }
  return candidates[0];
}

const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_.-]*)\}\}/g;

export function placeholderKeys(args: string[]): string[] {
  return [...new Set(args.flatMap((arg) => [...arg.matchAll(PLACEHOLDER)].map((m) => m[1])))];
}

export function substitute(args: string[], values: Map<string, string>): string[] {
  return args.map((arg) => arg.replace(PLACEHOLDER, (_, key: string) => values.get(key) ?? ''));
}

/** Commands that print their input or can run arbitrary code. */
const REFUSED = new Set([
  'echo',
  'printf',
  'cat',
  'tee',
  'env',
  'printenv',
  'less',
  'more',
  'head',
  'tail',
  'sh',
  'bash',
  'zsh',
  'dash',
  'fish',
  'eval',
  'python',
  'python3',
  'node',
  'bun',
  'deno',
  'tsx',
  'ruby',
  'perl',
  'awk',
  'osascript',
  'pbcopy',
  'xclip',
  'xsel',
  'wl-copy',
]);

/** Commands that run another command; the one they run is what counts. */
const WRAPPERS = new Set(['env', 'command', 'exec', 'nice', 'nohup', 'time', 'sudo', 'xargs']);

const OUTPUT_FLAGS = new Set(['-o', '--output', '--output-file', '--out', '--outfile']);

/**
 * Why the command may not be run, or null if it may. Wrappers such as
 * `env`, `sudo` and `xargs` are looked through, along with their flags and
 * any VAR=value assignments.
 */
export function refusalReason(args: string[]): string | null {
  let i = 0;
  let sawWrapper = false;
  while (i < args.length) {
    const word = path.basename(args[i]);
    if (REFUSED.has(word) && !(WRAPPERS.has(word) && i + 1 < args.length)) {
      return `senv will not run ${word}: it would print the value or run arbitrary code.`;
    }
    if (WRAPPERS.has(word)) {
      sawWrapper = true;
      i++;
    } else if (
      sawWrapper &&
      (/^-/.test(args[i]) || /^\w+=/.test(args[i]) || /^\d+$/.test(args[i]))
    ) {
      i++;
    } else {
      break;
    }
  }
  if (i >= args.length) return 'No command given.';
  // Wrapper flags can take values (xargs -I {}), so the loop above can stop
  // early. Behind a wrapper, any refused command anywhere counts.
  const hidden = sawWrapper && args.slice(i).find((a) => REFUSED.has(path.basename(a)));
  if (hidden) {
    return `senv will not run ${path.basename(
      hidden,
    )}: it would print the value or run arbitrary code.`;
  }

  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (!placeholderKeys([arg]).length) continue;
    const previous = args[j - 1];
    const flag = arg.match(/^(--?[\w-]+)=/)?.[1];
    if ((previous && OUTPUT_FLAGS.has(previous)) || (flag && OUTPUT_FLAGS.has(flag))) {
      return 'senv will not put a value in an output path.';
    }
  }
  return null;
}

export type RunOptions = {
  args: string[];
  /** Values to export into the child's environment. */
  env: Map<string, string>;
  /** Value to write to the child's stdin, which is then closed. */
  stdin?: string;
  needles: Needle[];
  stdout?: Writable;
  stderr?: Writable;
};

/** Run the command with masked output; resolves to its exit code. */
export function runMasked({
  args,
  env,
  stdin,
  needles,
  stdout = process.stdout,
  stderr = process.stderr,
}: RunOptions): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(args[0], args.slice(1), {
      env: { ...process.env, ...Object.fromEntries(env) },
      stdio: [stdin === undefined ? 'inherit' : 'pipe', 'pipe', 'pipe'],
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      // The message from spawn can include argv, which holds substituted values.
      reject(
        new SenvError(`Could not run ${path.basename(args[0])}: ${err.code ?? 'spawn failed'}`),
      );
    });
    if (stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    }
    const pairs: [Readable | null, Writable][] = [
      [child.stdout, stdout],
      [child.stderr, stderr],
    ];
    const finished = pairs.map(([source, target]) => {
      const mask = new MaskStream(needles);
      source?.pipe(mask);
      mask.pipe(target, { end: false });
      return new Promise<void>((done) => mask.on('end', () => done()));
    });
    child.on('close', (code, signal) => {
      void Promise.all(finished).then(() => {
        resolve(code ?? 128 + (signal ? signalNumber(signal) : 1));
      });
    });
  });
}

function signalNumber(signal: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = {
    SIGHUP: 1,
    SIGINT: 2,
    SIGKILL: 9,
    SIGTERM: 15,
  };
  return numbers[signal] ?? 1;
}
