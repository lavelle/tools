/**
 * Ports the PreToolUse deny hooks in claude/ to opencode: no killing
 * processes, no `rm -rf`, no writing a TODO.md, no reading a PDF. Throwing in
 * the `execute.before` tool hook aborts the tool call and hands the reason back to the model,
 * which is the closest equivalent to a Claude Code hook printing a `deny` decision.
 *
 * Permission deny rules in opencode.json can cover the same ground, so why both:
 *
 *  - A permission deny gives the model a bare refusal. These messages tell it what it
 *    did wrong and, for the two it is most likely to route around, that routing around
 *    is not the answer.
 *  - Permission patterns match a parsed command, so `docker kill web` and
 *    `ps aux | xargs kill` slip past a `kill *` pattern. The regexes here match the
 *    word anywhere in the command, so pipes, xargs, subshells and wrappers are caught.
 *
 * Escape hatch: set OPENCODE_DENY_DANGEROUS=off to disable entirely. There is
 * deliberately no per-call escape hatch -- an `rm -rf` you have to think twice about is
 * the whole point.
 *
 * The rules live in ./rules.ts, beside this file, so the tests can import them.
 * opencode loads only index.ts (or server.ts) from a plugin directory.
 */
import { Plugin } from '@opencode/plugin';

import {
  killViolation,
  patchPaths,
  pdfViolation,
  rmViolation,
  todoCommandViolation,
  todoPathViolation,
} from './rules.ts';

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export default Plugin.define({
  id: 'agent-guards.deny-dangerous',
  async setup(ctx) {
    if (process.env.OPENCODE_DENY_DANGEROUS === 'off') return;

    await ctx.tool.hook('execute.before', (event) => {
      const input = (event.input ?? {}) as Record<string, unknown>;
      let reason: string | null = null;

      if (event.tool === 'shell') {
        const command = str(input.command);
        reason = killViolation(command) ?? rmViolation(command) ?? todoCommandViolation(command);
      } else if (event.tool === 'read') {
        reason = pdfViolation(str(input.path));
      } else if (event.tool === 'write' || event.tool === 'edit') {
        reason = todoPathViolation(str(input.path));
      } else if (event.tool === 'patch') {
        for (const path of patchPaths(str(input.patchText))) {
          reason ??= todoPathViolation(path);
        }
      }

      if (reason) throw new Error(reason);
    });
  },
});
