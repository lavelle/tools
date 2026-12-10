/** @jsxImportSource @opentui/solid */
// A row under opencode's prompt footer with the status line shared with pi and
// Claude Code (src/statusline/). This file only gathers opencode's data for it
// and draws the segments; opencode loads it as the TUI part of this plugin
// directory, since there is no index.ts.

import { Plugin } from '@opencode/plugin/tui';
import { createSignal, For } from 'solid-js';

import {
  buildStatusLine,
  fetchOpenRouterSpend,
  HEX,
  latestNpmVersion,
  openRouterKey,
  poll,
  whoami,
  type Segment,
} from '../../statusline/index.ts';

const HOUR = 60 * 60 * 1000;

export default Plugin.define({
  id: 'agent-guards.statusline',
  setup(context) {
    const me = whoami();
    // Polled values live in signals so the row redraws when they change.
    const [tick, setTick] = createSignal(0);
    const bump = (): void => {
      setTick((n) => n + 1);
    };
    const latest = poll(HOUR, () => latestNpmVersion('@opencode/cli'), bump);
    const spend = poll(
      60_000,
      async () => {
        const key = await openRouterKey();
        return key ? fetchOpenRouterSpend(key) : undefined;
      },
      bump,
    );

    const stop = context.ui.slot({
      after: 'prompt.footer',
      render: (input) => {
        const segments = (): Segment[] => {
          tick();
          const location = context.location ?? context.data.location.default();
          const selected = context.ui.model.current();
          const model = context.data.location.model
            .list(location)
            ?.find((m) => m.providerID === selected?.providerID && m.id === selected?.modelID);
          // The latest assistant message's usage is the size of the context it saw.
          const usage = input.sessionID
            ? context.data.session.message
                .list(input.sessionID)
                .findLast((m) => m.type === 'assistant' && m.tokens)
            : undefined;
          const t = usage?.type === 'assistant' ? usage.tokens : undefined;
          const tokens = t ? t.input + t.output + t.cache.read + t.cache.write : 0;
          const window = model?.limit.context;
          return buildStatusLine({
            ...me,
            cwd: location.directory,
            branch: context.data.location.vcs.info(location)?.branch.current,
            model: selected?.modelID,
            thinking: selected?.variant,
            tokens,
            percent: window ? (tokens / window) * 100 : null,
            openrouter: selected?.providerID === 'openrouter' ? (spend.get() ?? null) : null,
            version: context.app.version,
            latest: latest.get(),
          });
        };
        return (
          <text>
            <For each={segments()}>
              {(s) => <span style={{ fg: HEX[s.colour] }}>{s.text}</span>}
            </For>
          </text>
        );
      },
    });

    return (): void => {
      stop();
      latest.stop();
      spend.stop();
    };
  },
});
