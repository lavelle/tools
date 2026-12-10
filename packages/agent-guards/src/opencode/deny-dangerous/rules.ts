/** The rules for ./index.ts, kept apart from it so the tests in test/ can import them. */

/**
 * Leading class excludes alphanumerics, _ . / and -, so "skill", "lib/kill" and
 * "--kill-after" do not match. Trailing class stops "kill" matching "killall", which is
 * listed in its own right.
 */
const KILL = /(^|[^a-zA-Z0-9_./-])(kill|pkill|killall|killall5|xkill)([^a-zA-Z0-9_-]|$)/i;

const KILL_REASON =
  'Killing processes is not allowed. Do not use kill, pkill, killall, or any wrapper ' +
  'that terminates a process, and do NOT look for a way around this block -- not with ' +
  'python, osascript, a temp script, or any other tool. If a process needs stopping, ' +
  'say so and let the user run the command themselves.';

const TODO_REASON =
  'TODO.md belongs to the user, not to you. Never create one, and never edit, reword, ' +
  'reorder, tick off or delete anything in an existing one. Do NOT look for a way around ' +
  'this block: not with bash, python, node, sed, a heredoc, a temp script, or any other ' +
  'tool. Circumventing it is a worse outcome than leaving the file untouched, and any ' +
  'edit made that way will be reverted. If the file needs changing, stop, tell the user ' +
  'exactly what you would have changed, and let them decide. Reading TODO.md is fine.';

const PDF_REASON =
  'Do not read PDFs directly -- they waste context. Use uv run with a Python library ' +
  '(e.g. pymupdf) to extract the text content instead.';

const RM_REASON =
  'Recursive forced deletion is not allowed. Remove paths one at a time without -rf, or ' +
  'tell the user what needs deleting and let them run it themselves.';

/** Commands that can open a file for writing, as opposed to reading it. */
const TODO_WRITERS =
  /(^|[^a-zA-Z0-9_./-])(tee|touch|sd|perl|python[0-9.]*|ruby|node|bun|tsx|deno|uv|osascript|cp|mv|dd|patch|install|ex|vim?)([^a-zA-Z0-9_-]|$)/i;

/** `sed` is read-only until -i appears before the next command separator. */
const SED_IN_PLACE = /(^|[^a-zA-Z0-9_./-])sed[^|;&]*\s-i/i;

/** Redirection and heredocs, the other two ways a shell command writes a file. */
const SHELL_WRITE = /[>]|<</;

/** Exported for test/deny-dangerous.test.ts. */
export const killViolation = (command: string): string | null =>
  KILL.test(command) ? KILL_REASON : null;

/** Exported for test/deny-dangerous.test.ts. */
export const pdfViolation = (filePath: string): string | null =>
  filePath.toLowerCase().endsWith('.pdf') ? PDF_REASON : null;

/** Exported for test/deny-dangerous.test.ts. */
export const todoPathViolation = (filePath: string): string | null => {
  const base = filePath.split('/').pop() ?? '';
  return base.toLowerCase() === 'todo.md' ? TODO_REASON : null;
};

/** Exported for test/deny-dangerous.test.ts. */
export const todoCommandViolation = (command: string): string | null => {
  if (!/todo\.md/i.test(command)) return null;
  const writes =
    TODO_WRITERS.test(command) || SED_IN_PLACE.test(command) || SHELL_WRITE.test(command);
  return writes ? TODO_REASON : null;
};

/**
 * True when a flag token asks for recursion, or for force, respectively. Short flags
 * cluster (`-rf`, `-fr`, `-vrf`), so test the letters rather than the whole token.
 */
const recursive = (flag: string): boolean =>
  flag === '--recursive' || (!flag.startsWith('--') && flag.includes('r'));
const forced = (flag: string): boolean =>
  flag === '--force' || (!flag.startsWith('--') && flag.includes('f'));

/**
 * Exported for test/deny-dangerous.test.ts.
 *
 * Matches `rm` with both the recursive and the force flag set, in any spelling or order.
 * A plain `rm file`, `rm -f file` or `rm -r dir` is left alone: only the combination is
 * denied, which is the same line the Claude Code deny-rm-recursive hook draws.
 */
export const rmViolation = (command: string): string | null => {
  for (const segment of command.split(/[|;&\n()]+/)) {
    const tokens = segment.trim().split(/\s+/);
    const at = tokens.findIndex((token) => token === 'rm' || token.endsWith('/rm'));
    if (at === -1) continue;
    // Stop at the first operand: flags after a path are not this command's flags.
    const flags: string[] = [];
    for (const token of tokens.slice(at + 1)) {
      if (!token.startsWith('-')) break;
      flags.push(token);
    }
    if (flags.some(recursive) && flags.some(forced)) return RM_REASON;
  }
  return null;
};

/**
 * Exported for test/deny-dangerous.test.ts.
 *
 * The paths a `patch` tool call touches, read from its `*** Add File:`, `*** Update File:`,
 * `*** Delete File:` and `*** Move to:` lines.
 */
export const patchPaths = (patchText: string): string[] =>
  [...patchText.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map(
    (match) => (match[1] ?? '').trim(),
  );
