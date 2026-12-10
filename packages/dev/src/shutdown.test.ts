import { describe, expect, it, vi } from 'vitest';
import {
  ancestors,
  buildReport,
  descendants,
  isConfirmed,
  parseLsof,
  parsePanes,
  parseProcesses,
  terminate,
  type Pane,
  type Proc,
  type ShutdownSystem,
} from './shutdown.ts';

const procs: Proc[] = [
  { pid: 100, ppid: 1, command: 'tmux new-session -d -s shop' },
  { pid: 200, ppid: 100, command: '-zsh' },
  { pid: 210, ppid: 200, command: 'node /opt/homebrew/bin/pnpm dev' },
  { pid: 220, ppid: 210, command: 'bash scripts/dev.sh' },
  { pid: 230, ppid: 220, command: 'next-server (v16.1.6)' },
  { pid: 300, ppid: 100, command: '-zsh' },
];

const panes: Pane[] = [
  { session: 'shop', index: '1.1', pid: 300, currentCommand: 'zsh', path: '/code/shop' },
  { session: 'shop', index: '1.3', pid: 200, currentCommand: 'bash', path: '/code/shop/fe' },
];

describe('parsers', () => {
  it('parses tab-separated panes', () => {
    expect(parsePanes('shop\t1.3\t200\tbash\t/code/shop\n')).toEqual([
      { session: 'shop', index: '1.3', pid: 200, currentCommand: 'bash', path: '/code/shop' },
    ]);
  });

  it('parses ps output with spaces in the command', () => {
    expect(parseProcesses('  230   220 next-server (v16.1.6)\n')).toEqual([
      { pid: 230, ppid: 220, command: 'next-server (v16.1.6)' },
    ]);
  });

  it('parses lsof output and dedupes IPv4/IPv6 listeners on the same port', () => {
    const out = 'p230\nf23\nn*:3000\nf24\nn[::1]:3000\nf25\nn127.0.0.1:9229\n';
    expect(parseLsof(out)).toEqual([
      { pid: 230, port: 3000 },
      { pid: 230, port: 9229 },
    ]);
  });
});

describe('process trees', () => {
  it('finds a pane and everything under it', () => {
    expect(descendants(procs, 200)).toEqual([200, 210, 220, 230]);
  });

  it('finds a process and its parents', () => {
    expect(ancestors(procs, 220)).toEqual(new Set([220, 210, 200, 100]));
  });
});

describe('buildReport', () => {
  it('attributes listening ports to the pane that owns the process', () => {
    const [idle, server] = buildReport(panes, procs, [{ pid: 230, port: 3000 }]);
    expect(idle.listeners).toEqual([]);
    expect(idle.command).toBe('zsh');
    expect(server.command).toBe('node /opt/homebrew/bin/pnpm dev');
    expect(server.listeners).toEqual([{ pid: 230, port: 3000, command: 'next-server (v16.1.6)' }]);
  });
});

describe('isConfirmed', () => {
  it('defaults to yes', () => {
    expect(isConfirmed('')).toBe(true);
    expect(isConfirmed(' Y ')).toBe(true);
    expect(isConfirmed('n')).toBe(false);
    expect(isConfirmed('nope')).toBe(false);
  });
});

describe('terminate', () => {
  function fakeSystem(alive: Proc[], ignoresTerm: number[] = []): ShutdownSystem {
    let current = [...alive];
    return {
      listPanes: () => panes,
      listProcesses: () => current,
      listListeners: () => [],
      signal: vi.fn((pid: number, signal: NodeJS.Signals) => {
        if (signal === 'SIGKILL' || !ignoresTerm.includes(pid)) {
          current = current.filter((p) => p.pid !== pid);
        }
      }),
      killServer: vi.fn(),
      sleep: vi.fn(async () => {}),
    };
  }

  it('sends TERM to every pane process and kills the tmux server', async () => {
    const sys = fakeSystem(procs);
    await terminate(sys, panes, 999);
    for (const pid of [200, 210, 220, 230, 300]) {
      expect(sys.signal).toHaveBeenCalledWith(pid, 'SIGTERM');
    }
    expect(sys.signal).not.toHaveBeenCalledWith(expect.anything(), 'SIGKILL');
    expect(sys.killServer).toHaveBeenCalled();
  });

  it('sends KILL to processes that ignore TERM, but not to pane shells', async () => {
    const sys = fakeSystem(procs, [200, 220, 300]);
    await terminate(sys, panes, 999, 1000);
    expect(sys.signal).toHaveBeenCalledWith(220, 'SIGKILL');
    expect(sys.signal).not.toHaveBeenCalledWith(200, 'SIGKILL');
    expect(sys.signal).not.toHaveBeenCalledWith(300, 'SIGKILL');
  });

  it('never signals the process running shutdown or its parents', async () => {
    const withSelf = [...procs, { pid: 999, ppid: 300, command: 'dev shutdown' }];
    const sys = fakeSystem(withSelf);
    await terminate(sys, panes, 999);
    expect(sys.signal).not.toHaveBeenCalledWith(999, expect.anything());
    expect(sys.signal).not.toHaveBeenCalledWith(300, expect.anything());
    expect(sys.signal).toHaveBeenCalledWith(230, 'SIGTERM');
  });
});
