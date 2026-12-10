import { execFileSync, spawnSync } from 'node:child_process';

export interface TmuxClient {
  hasSession(name: string): boolean;
  listSessions(): string | null;
  listPaneIds(session: string): string[];
  /** List pane IDs sorted by screen position (top-to-bottom, left-to-right). */
  listPaneIdsByPosition(session: string): string[];
  getSessionEnv(session: string, key: string): string | null;
  getTerminalSize(): { cols: number; rows: number };
  newSession(name: string, cwd: string, size: { cols: number; rows: number }): void;
  setEnv(session: string, key: string, value: string): void;
  splitWindow(target: string, opts: { direction: 'h' | 'v'; size: string; cwd: string }): void;
  sendKeys(target: string, text: string): void;
  killSession(name: string): void;
  displayMessage(session: string, format: string): string;
  /** Switch one named client (by tty) to a session. Never call switch-client without -c. */
  switchClient(clientTty: string, session: string): void;
  /** TTYs of the clients currently attached to a session. */
  listClients(session: string): string[];
  attachSession(session: string): never;
  /** The tmux pane this process's own terminal is, or null when it is not in a pane. */
  currentPane(): { session: string; paneId: string } | null;
  selectLayout(session: string, layout: string): void;
  swapPane(src: string, dst: string): void;
}

function tmux(...args: string[]): string {
  return execFileSync('tmux', args, {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

function tmuxQuiet(...args: string[]): boolean {
  try {
    execFileSync('tmux', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    return true;
  } catch {
    return false;
  }
}

export class RealTmuxClient implements TmuxClient {
  hasSession(name: string): boolean {
    return tmuxQuiet('has-session', '-t', `=${name}`);
  }

  listSessions(): string | null {
    try {
      return tmux('list-sessions');
    } catch {
      return null;
    }
  }

  listPaneIds(session: string): string[] {
    const output = tmux('list-panes', '-t', `=${session}`, '-F', '#{pane_id}');
    return output.split('\n').filter(Boolean);
  }

  listPaneIdsByPosition(session: string): string[] {
    const output = tmux(
      'list-panes',
      '-t',
      `=${session}`,
      '-F',
      '#{pane_top} #{pane_left} #{pane_id}',
    );
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(' ');
        return { top: parseInt(parts[0], 10), left: parseInt(parts[1], 10), id: parts[2] };
      })
      .sort((a, b) => a.top - b.top || a.left - b.left)
      .map((p) => p.id);
  }

  getSessionEnv(session: string, key: string): string | null {
    try {
      const output = tmux('show-environment', '-t', `=${session}`, key);
      const prefix = `${key}=`;
      if (output.startsWith(prefix)) {
        return output.slice(prefix.length);
      }
      return null;
    } catch {
      return null;
    }
  }

  getTerminalSize(): { cols: number; rows: number } {
    try {
      const cols = parseInt(execFileSync('tput', ['cols'], { encoding: 'utf-8' }).trim(), 10);
      const rows = parseInt(execFileSync('tput', ['lines'], { encoding: 'utf-8' }).trim(), 10);
      return { cols, rows };
    } catch {
      return { cols: 200, rows: 50 };
    }
  }

  newSession(name: string, cwd: string, size: { cols: number; rows: number }): void {
    tmux(
      'new-session',
      '-d',
      '-s',
      name,
      '-c',
      cwd,
      '-x',
      String(size.cols),
      '-y',
      String(size.rows),
    );
  }

  setEnv(session: string, key: string, value: string): void {
    tmux('set-environment', '-t', `=${session}`, key, value);
  }

  splitWindow(target: string, opts: { direction: 'h' | 'v'; size: string; cwd: string }): void {
    tmux(
      'split-window',
      '-t',
      target,
      opts.direction === 'h' ? '-h' : '-v',
      '-l',
      opts.size,
      '-c',
      opts.cwd,
    );
  }

  sendKeys(target: string, text: string): void {
    tmux('send-keys', '-t', target, text, 'Enter');
  }

  killSession(name: string): void {
    tmux('kill-session', '-t', `=${name}`);
  }

  displayMessage(session: string, format: string): string {
    return tmux('display-message', '-t', `=${session}:`, '-p', format);
  }

  switchClient(clientTty: string, session: string): void {
    tmux('switch-client', '-c', clientTty, '-t', `=${session}`);
  }

  listClients(session: string): string[] {
    try {
      return tmux('list-clients', '-t', `=${session}`, '-F', '#{client_tty}')
        .split('\n')
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  attachSession(session: string): never {
    // Drop a stale $TMUX, or tmux refuses to attach ("sessions should be nested with care").
    const env = { ...process.env };
    delete env.TMUX;
    spawnSync('tmux', ['attach-session', '-t', `=${session}`], {
      stdio: 'inherit',
      env,
    });
    process.exit(0);
  }

  selectLayout(session: string, layout: string): void {
    tmux('select-layout', '-t', `=${session}:`, layout);
  }

  swapPane(src: string, dst: string): void {
    tmux('swap-pane', '-s', src, '-t', dst);
  }

  /**
   * Find the pane by matching this process's tty against every pane's tty. $TMUX and
   * $TMUX_PANE are not trustworthy: they leak into apps launched from a tmux shell
   * (VS Code terminals, for one), and acting on them would move some other tab's client.
   */
  currentPane(): { session: string; paneId: string } | null {
    if (!process.env.TMUX) return null;
    const ownTty = terminalTty();
    if (!ownTty) return null;
    try {
      for (const line of tmux(
        'list-panes',
        '-a',
        '-F',
        '#{pane_tty}\t#{pane_id}\t#{session_name}',
      ).split('\n')) {
        const [paneTty, paneId, session] = line.split('\t');
        if (paneTty === ownTty) return { session, paneId };
      }
    } catch {
      // no server running
    }
    return null;
  }
}

/** The tty device of this process's stdin, e.g. /dev/ttys004, or null if not a terminal. */
function terminalTty(): string | null {
  try {
    return execFileSync('tty', { encoding: 'utf-8', stdio: ['inherit', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
