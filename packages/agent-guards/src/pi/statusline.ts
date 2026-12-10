import { type ExtensionAPI, type ExtensionContext, VERSION } from '@earendil-works/pi-coding-agent';
import { truncateToWidth } from '@earendil-works/pi-tui';

import {
  buildStatusLine,
  fetchOpenRouterSpend,
  latestNpmVersion,
  openRouterKey,
  poll,
  toAnsi,
  whoami,
  type OpenRouterSpend,
} from '../statusline/index.ts';

// Replaces pi's two-line footer with the single line shared with opencode and
// Claude Code (src/statusline/). This file only gathers pi's data for it.

const HOUR = 60 * 60 * 1000;

export default function (pi: ExtensionAPI): void {
  const me = whoami();
  let latest: { get: () => string | undefined; stop: () => void } | undefined;
  let spend: { get: () => OpenRouterSpend | undefined; stop: () => void } | undefined;

  function install(ctx: ExtensionContext): void {
    if (!ctx.hasUI) return;
    ctx.ui.setFooter((tui, _theme, footerData) => {
      const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
      return {
        dispose: unsubscribe,
        invalidate(): void {},
        render(width: number): string[] {
          const usage = ctx.getContextUsage();
          const statuses = [...footerData.getExtensionStatuses().entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, text]) => text.replace(/\s+/g, ' ').trim());
          const line = toAnsi(
            buildStatusLine({
              ...me,
              cwd: ctx.cwd,
              branch: footerData.getGitBranch(),
              model: ctx.model?.id,
              thinking: ctx.model?.reasoning ? pi.getThinkingLevel() : undefined,
              tokens: usage?.tokens ?? 0,
              percent: usage ? usage.percent : null,
              openrouter: ctx.model?.provider === 'openrouter' ? (spend?.get() ?? null) : null,
              version: VERSION,
              latest: latest?.get(),
            }),
          );
          return [truncateToWidth([line, ...statuses].join(' '), width, '\x1b[2m...\x1b[0m')];
        },
      };
    });
  }

  pi.on('session_start', (_event, ctx) => {
    install(ctx);
    latest?.stop();
    spend?.stop();
    latest = poll(HOUR, () => latestNpmVersion('@earendil-works/pi-coding-agent'));
    spend = poll(60_000, async () => {
      const key = await openRouterKey();
      return key ? fetchOpenRouterSpend(key) : undefined;
    });
  });

  pi.on('session_shutdown', () => {
    latest?.stop();
    spend?.stop();
  });
}
