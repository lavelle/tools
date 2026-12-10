/**
 * Blocks the greppable subset of docs/writing-rules.md before content
 * reaches a durable artifact: a file being written or edited, a commit message, a PR body,
 * a `gh` flag. Throwing in the `execute.before` tool hook aborts the tool call and hands the reason
 * back to the model, which then rewrites and retries.
 *
 * Scope and limits, so the gaps are known rather than assumed:
 *
 * - Chat prose is not covered. There is no hook that can reject an assistant message
 *   before the user sees it, so conversational text still relies on the prompt alone.
 * - Only rules that are decidable from a regex are here. Judging whether `shape` is
 *   figurative, or whether a hyphenated modifier is standard or coined on the spot, needs
 *   a reading of the sentence. Those stay in the prompt. `-shaped` is the exception: as a
 *   suffix it is always the figurative use.
 * - Every rule is chosen for precision over recall. A false block trains you to disable
 *   the plugin, so a rule that fires on ordinary technical writing is worse than a rule
 *   that misses.
 *
 * Escape hatches: set `OPENCODE_WRITING_LINT=off` to disable entirely, or include the
 * literal `prose-lint-skip` anywhere in the content or command for a one-off pass.
 *
 * The rules live in ./rules.ts, beside this file, so the tests can import them.
 * opencode loads only index.ts (or server.ts) from a plugin directory.
 */
import { Plugin } from '@opencode/plugin';

import { findViolations, PROSE_PATH, SEARCH_COMMAND, SKIP_PATH, SKIP_SELF } from './rules.ts';

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The text a tool call would write, and whether it is prose, or null to skip the call. */
function textOf(
  tool: string,
  input: Record<string, unknown>,
): { text: string; prose: boolean } | null {
  if (tool === 'write' || tool === 'edit') {
    const path = str(input.path) ?? '';
    if (SKIP_PATH.test(path) || SKIP_SELF.test(path)) return null;
    const text = str(tool === 'write' ? input.content : input.newString);
    return text ? { text, prose: PROSE_PATH.test(path) } : null;
  }
  if (tool === 'shell') {
    const command = str(input.command);
    if (!command || SEARCH_COMMAND.test(command)) return null;
    return { text: command, prose: false };
  }
  return null;
}

export default Plugin.define({
  id: 'agent-guards.writing-rules',
  async setup(ctx) {
    if (process.env.OPENCODE_WRITING_LINT === 'off') return;

    await ctx.tool.hook('execute.before', (event) => {
      const found = textOf(event.tool, (event.input ?? {}) as Record<string, unknown>);
      if (!found || found.text.includes('prose-lint-skip')) return;

      const violations = findViolations(found.text, found.prose);
      if (violations.length === 0) return;

      throw new Error(
        `Writing rules (docs/writing-rules.md) — ${violations.length} violation(s) in this ${event.tool}:\n\n` +
          `${violations.join('\n')}\n\n` +
          `Rewrite the sentence rather than swapping one banned word for another. ` +
          `If a match is a literal, physical use of the word, add "prose-lint-skip" to this call.`,
      );
    });
  },
});
