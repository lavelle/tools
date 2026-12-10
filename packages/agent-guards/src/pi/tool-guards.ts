/**
 * Model-agnostic guards against three failure modes seen in real pi sessions,
 * all of which are self-monitoring failures rather than knowledge gaps:
 *
 *   1. Fumbling a shell tool's flags and blaming the repo for the empty result.
 *      (`rg -r "a\|b"` silently eats the next arg as a replacement string and
 *      matches nothing -- ten consecutive dead searches in one session.)
 *   2. Not noticing that a run of empty *searches* means the command is wrong.
 *      (Only searches: a command that is simply quiet on success is not
 *      evidence of anything -- see isQueryCommand.)
 *   3. Editing a file and declaring it verified without running anything that
 *      actually covers it.
 *
 * The point is to make the harness deterministic about things the model is
 * unreliable about, rather than adding more prose to AGENTS.md and hoping.
 */

import fs from 'node:fs';
import path from 'node:path';
import type { ExtensionAPI, ToolCallEvent, ToolResultEvent } from '@earendil-works/pi-coding-agent';

/** Consecutive empty/errored searches before the nudge fires. */
const EMPTY_STREAK_THRESHOLD = 2;

/** Per-check budget. Generous: a cold eslint start is ~1.5s. */
const CHECK_TIMEOUT_MS = 20_000;

/**
 * Bare shell invocations to redirect at pi's typed tools. The typed tools take
 * structured params, so there are no flags to fumble.
 *
 * `ls` is deliberately absent: `ls -la` for modes and mtimes is legitimate and
 * common, and blocking it is pure friction.
 */
const NATIVE_TOOL_FOR: Record<string, string> = {
  rg: 'grep',
  grep: 'grep',
  egrep: 'grep',
  fgrep: 'grep',
  ag: 'grep',
  ack: 'grep',
  find: 'find',
  fd: 'find',
  cat: 'read',
  head: 'read',
  tail: 'read',
};

/**
 * Shell metacharacters that mean the command is doing composition the typed
 * tools cannot express (pipes, redirection, substitution, chaining). Those are
 * left alone -- only bare invocations get redirected.
 */
const COMPOSITION = /[|<>;`]|&&|\|\||\$\(/;

/**
 * Commands whose empty output is a claim about the world -- "nothing matches",
 * "no such file". Only these can be *suspiciously* empty.
 *
 * Everything else (`cp`, `mkdir`, `chmod`, `systemctl restart`, and the great
 * majority of `ssh host '...'`) is silent *on success*, so counting those
 * towards the streak fires the nudge at a model that is doing nothing wrong --
 * which is exactly what it did before this list existed.
 */
const QUERY_COMMANDS = new Set([
  'rg',
  'grep',
  'egrep',
  'fgrep',
  'ag',
  'ack',
  'find',
  'fd',
  'fdfind',
  'locate',
  'mdfind',
  'ls',
  'tree',
  'cat',
  'bat',
  'head',
  'tail',
  'jq',
  'yq',
  'which',
  'whereis',
  'type',
]);

/** `git <sub>` forms that are searches. `git diff`/`git status` are legitimately empty all the time. */
const GIT_QUERY_SUBCOMMANDS = new Set(['grep', 'ls-files']);

/**
 * Commands that run another command; the wrapped command is the one that
 * decides. Mapped to their own value-taking flags, so `sudo -u nobody ls` does
 * not mistake `nobody` for the command.
 */
const WRAPPERS = new Map<string, Set<string>>([
  ['sudo', new Set(['-u', '-g', '-C', '-h', '-p', '-r', '-t', '-U'])],
  ['doas', new Set(['-u', '-C'])],
  ['env', new Set(['-u', '-C', '-S'])],
  ['nice', new Set(['-n'])],
  ['xargs', new Set(['-n', '-a', '-d', '-E', '-I', '-L', '-P', '-s'])],
  ['stdbuf', new Set(['-i', '-o', '-e'])],
  ['time', new Set()],
  ['nohup', new Set()],
  ['command', new Set()],
]);

/** Shells whose `-c` argument holds the real command line. */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);

/** ssh flags that consume the next argument, so it is an option value rather than the host. */
const SSH_VALUE_FLAGS = new Set([
  '-b',
  '-c',
  '-D',
  '-E',
  '-e',
  '-F',
  '-I',
  '-i',
  '-J',
  '-L',
  '-l',
  '-m',
  '-O',
  '-o',
  '-p',
  '-Q',
  '-R',
  '-S',
  '-W',
  '-w',
]);

/** Shell operators as their own tokens; everything else clumps into quote-aware words. */
const TOKEN = /\|\||&&|;|\||>>|>|<|(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^\s'"|;&<>])+/g;

function tokenize(command: string): string[] {
  return command.match(TOKEN) ?? [];
}

function unquote(token: string): string {
  return token.replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"/g, (_, single, double) => single ?? double);
}

/**
 * The stages whose output actually reaches us: the last stage of each
 * `;`/`&&`/`||`-separated pipeline, minus any whose stdout is redirected to a
 * file (empty output there says nothing at all).
 */
function visibleStages(tokens: string[]): string[][] {
  const stages: string[][] = [];
  let current: string[] = [];
  let redirected = false;

  const end = (keep: boolean): void => {
    if (keep && !redirected && current.length > 0) stages.push(current);
    current = [];
    redirected = false;
  };

  for (const token of tokens) {
    if (token === '|') end(false);
    else if (token === ';' || token === '&&' || token === '||') end(true);
    else if (token === '>' || token === '>>') redirected = true;
    else if (token !== '<') current.push(token);
  }
  end(true);

  return stages;
}

/** Everything after ssh's own options and the host: the command run on the far side. */
function remoteCommand(tokens: string[]): string {
  let index = 0;
  while (index < tokens.length) {
    const word = unquote(tokens[index]);
    if (!word.startsWith('-')) {
      index += 1; // the host
      break;
    }
    index += SSH_VALUE_FLAGS.has(word) ? 2 : 1;
  }
  return tokens.slice(index).map(unquote).join(' ');
}

function stageIsQuery(stage: string[], depth: number): boolean {
  let index = 0;
  while (index < stage.length) {
    const word = unquote(stage[index]);

    // `FOO=1 rg ...` -- keep looking for the command itself.
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) {
      index += 1;
      continue;
    }

    const base = path.posix.basename(word);

    if (base === 'ssh') return isQueryCommand(remoteCommand(stage.slice(index + 1)), depth + 1);

    if (SHELLS.has(base)) {
      const flag = stage.findIndex((token, i) => i > index && unquote(token) === '-c');
      if (flag === -1 || flag + 1 >= stage.length) return false;
      return isQueryCommand(unquote(stage[flag + 1]), depth + 1);
    }

    const valueFlags = WRAPPERS.get(base);
    if (valueFlags) {
      index += 1;
      while (index < stage.length) {
        const flag = unquote(stage[index]);
        if (!flag.startsWith('-')) break;
        index += valueFlags.has(flag) ? 2 : 1;
      }
      continue;
    }

    if (base === 'git') return GIT_QUERY_SUBCOMMANDS.has(unquote(stage[index + 1] ?? ''));

    return QUERY_COMMANDS.has(base);
  }
  return false;
}

/**
 * Whether an empty result from this shell command means "found nothing" rather
 * than "worked fine, had nothing to say".
 *
 * Exported for tool-guards.test.ts: getting this wrong in the permissive
 * direction is silent, and in the strict direction is loud and wrong.
 */
export function isQueryCommand(command: string, depth = 0): boolean {
  if (depth > 3) return false;
  return visibleStages(tokenize(command)).some((stage) => stageIsQuery(stage, depth));
}

/**
 * Blank out quoted spans before looking for composition.
 *
 * Without this the guard misses its single most important case: a fumbled
 * alternation like `rg -r "a\|b" file` carries a literal `|` *inside the
 * pattern*, which reads as a pipe and waves the command straight through.
 */
function stripQuoted(command: string): string {
  return command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ' ');
}

/** Strip leading `VAR=value` assignments so `FOO=1 rg ...` is still caught. */
function firstWord(command: string): string {
  const tokens = command.trim().split(/\s+/);
  for (const token of tokens) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) return token;
  }
  return '';
}

/**
 * The typed tool a bash command should be redirected to, or null to allow it.
 *
 * Exported for tool-guards.test.ts -- a silent bug in here disables the guard
 * without disabling the extension, which is the failure mode this whole file
 * exists to prevent.
 */
export function redirectTarget(command: string): string | null {
  if (COMPOSITION.test(stripQuoted(command))) return null;
  return NATIVE_TOOL_FOR[firstWord(command)] ?? null;
}

function isEmptyResult(event: ToolResultEvent): boolean {
  if (event.isError) return true;
  const text = event.content
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();
  return text === '' || text === '(no output)';
}

/** The nearest node_modules/.bin/eslint at or above the file, if any. */
export function findEslint(file: string): string | null {
  let dir = path.dirname(path.resolve(file));
  for (;;) {
    const candidate = path.join(dir, 'node_modules', '.bin', 'eslint');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** True if shellcheck is on PATH. */
function hasShellcheck(): boolean {
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .some((dir) => dir && fs.existsSync(path.join(dir, 'shellcheck')));
}

/**
 * The per-file check for a given extension, or null if the file has none.
 * ESLint runs from the project the file belongs to, with that project's
 * config. shellcheck reads any .shellcheckrc in the file's directory or above.
 *
 * tsc is deliberately not here: it is project-wide and far too slow to run on
 * every edit. A typecheck at the end of the turn is the backstop.
 */
function checkFor(file: string): { command: string; args: string[] } | null {
  const extension = path.extname(file);

  if (['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'].includes(extension)) {
    const eslint = findEslint(file);
    return eslint ? { command: eslint, args: [file] } : null;
  }
  if ((extension === '.sh' || extension === '.bash') && hasShellcheck()) {
    return { command: 'shellcheck', args: ['-a', file] };
  }
  return null;
}

export default function (pi: ExtensionAPI): void {
  let emptyStreak = 0;

  pi.on('agent_start', () => {
    emptyStreak = 0;
  });

  // ── Guard 1: bare shell search/read invocations → pi's typed tools ─────────
  pi.on('tool_call', (event: ToolCallEvent) => {
    if (event.toolName !== 'bash') return;

    const native = redirectTarget(String(event.input.command ?? ''));
    if (!native) return;

    return {
      block: true,
      reason:
        `Use the \`${native}\` tool instead of shelling out. It takes structured ` +
        `parameters, so there are no flags to get wrong -- which is the point: ` +
        `a mistyped flag here returns an empty result that looks exactly like ` +
        `"no matches in the repo". If you genuinely need shell composition ` +
        `(a pipe, redirection, command substitution), that is allowed and this ` +
        `guard will not fire.`,
    };
  });

  // ── Guard 2: a run of empty searches means the command is wrong ────────────
  pi.on('tool_result', (event: ToolResultEvent) => {
    if (event.toolName !== 'bash' && event.toolName !== 'grep' && event.toolName !== 'find') {
      return;
    }

    // The typed grep/find tools are searches by construction. A bash command is
    // only one if it asks a question -- `cp`/`mkdir`/`ssh host 'cp ...'` are
    // silent on success, and treating that silence as a failed search fires the
    // nudge at a model that has done nothing wrong.
    if (event.toolName === 'bash' && !isQueryCommand(String(event.input.command ?? ''))) {
      return;
    }

    if (!isEmptyResult(event)) {
      emptyStreak = 0;
      return;
    }

    emptyStreak += 1;
    if (emptyStreak < EMPTY_STREAK_THRESHOLD) return;

    return {
      content: [
        ...event.content,
        {
          type: 'text' as const,
          text:
            `\n[tool-guards] ${emptyStreak} searches in a row have come back empty. ` +
            `Suspect your command before you suspect the repo. Verify the invocation ` +
            `against input you already know matches, then search again -- do not just ` +
            `try another path with the same command shape. If you are genuinely ` +
            `confident the thing does not exist, say so and move on.`,
        },
      ],
    };
  });

  // ── Guard 3: lint every file the turn touched, in-band ─────────────────────
  pi.on('tool_result', async (event: ToolResultEvent) => {
    if (event.toolName !== 'write' && event.toolName !== 'edit') return;
    if (event.isError) return;

    const file = String(event.input.path ?? '');
    if (!file) return;

    const check = checkFor(path.resolve(file));
    if (!check) return;

    const result = await pi.exec(check.command, check.args, { timeout: CHECK_TIMEOUT_MS });
    if (result.code === 0) return;

    const output = `${result.stdout}${result.stderr}`.trim();
    return {
      content: [
        ...event.content,
        {
          type: 'text' as const,
          text:
            `\n[tool-guards] ${path.basename(check.command)} failed on this file. ` +
            `Fix it now rather than at the end of the turn:\n\n${output}`,
        },
      ],
    };
  });
}
