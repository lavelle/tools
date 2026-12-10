import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// The same script the agent-notify Claude Code plugin runs, so both agents
// notify the same way and read the same AGENT_NOTIFY_* settings.
const script = fileURLToPath(
  new URL('../../claude/agent-notify/hooks/notification.sh', import.meta.url),
);

// pi's own start marker, named the way notification.sh expects. Claude Code
// keeps its own, so a turn ending in one agent does not reset the other's timer.
const markerPath = path.join(process.env.TMPDIR ?? '/tmp', 'agent-notify-pi-task-start');

/** notification.sh derives the title from the event name. */
function notify(event: string, cwd: string): void {
  const project = cwd ? path.basename(cwd) : 'unknown';
  spawnSync('bash', [script, event, project], { stdio: ['ignore', 'ignore', 'ignore'] });
}

export default function (pi: ExtensionAPI): void {
  // Only write if absent, so the marker spans the whole turn and
  // notification.sh can tell a long task from a quick one.
  pi.on('agent_start', () => {
    if (!fs.existsSync(markerPath)) {
      fs.writeFileSync(markerPath, String(Math.floor(Date.now() / 1000)));
    }
  });

  pi.on('agent_end', (_event, ctx) => {
    notify('agent_end', ctx.cwd);
  });

  pi.on('session_shutdown', (event, ctx) => {
    notify(event.reason === 'quit' ? 'Exit' : 'SessionSwitch', ctx.cwd);
  });
}
