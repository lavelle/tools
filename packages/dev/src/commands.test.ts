import { describe, expect, it, vi } from 'vitest';
import type { TmuxClient } from './tmux.ts';
import {
  cmdAddAgent,
  cmdAddServer,
  cmdKill,
  cmdList,
  cmdOpen,
  DevError,
  nextSessionName,
} from './commands.ts';

function createMockTmux(overrides: Partial<TmuxClient> = {}): TmuxClient {
  return {
    hasSession: vi.fn().mockReturnValue(false),
    listSessions: vi.fn().mockReturnValue(null),
    listPaneIds: vi.fn().mockReturnValue([]),
    listPaneIdsByPosition: vi.fn().mockReturnValue([]),
    getSessionEnv: vi.fn().mockReturnValue(null),
    getTerminalSize: vi.fn().mockReturnValue({ cols: 200, rows: 50 }),
    newSession: vi.fn(),
    setEnv: vi.fn(),
    splitWindow: vi.fn(),
    sendKeys: vi.fn(),
    killSession: vi.fn(),
    displayMessage: vi.fn().mockReturnValue('%0'),
    switchClient: vi.fn(),
    attachSession: vi.fn() as never,
    currentPane: vi.fn().mockReturnValue(null),
    listClients: vi.fn().mockReturnValue([]),
    selectLayout: vi.fn(),
    swapPane: vi.fn(),
    ...overrides,
  };
}

describe('cmdList', () => {
  it('prints message when no sessions', () => {
    const tmux = createMockTmux();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    cmdList(tmux);
    expect(log).toHaveBeenCalledWith('No active tmux sessions.');
    log.mockRestore();
  });

  it('prints sessions when they exist', () => {
    const tmux = createMockTmux({
      listSessions: vi.fn().mockReturnValue('myapp: 1 windows'),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    cmdList(tmux);
    expect(log).toHaveBeenCalledWith('myapp: 1 windows');
    log.mockRestore();
  });
});

describe('cmdKill', () => {
  it('kills base session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn((name: string) => name === 'myapp'),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    cmdKill(tmux, 'myapp');
    expect(tmux.killSession).toHaveBeenCalledWith('myapp');
    expect(log).toHaveBeenCalledWith('Killed session: myapp');
    log.mockRestore();
  });

  it('kills base and suffixed sessions', () => {
    const existing = new Set(['myapp', 'myapp-2', 'myapp-3']);
    const tmux = createMockTmux({
      hasSession: vi.fn((name: string) => existing.has(name)),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    cmdKill(tmux, 'myapp');
    expect(tmux.killSession).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });

  it('reports when no sessions found', () => {
    const tmux = createMockTmux();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    cmdKill(tmux, 'myapp');
    expect(tmux.killSession).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("No sessions found for 'myapp'.");
    log.mockRestore();
  });
});

describe('nextSessionName', () => {
  it('returns base-2 when no suffixed sessions exist', () => {
    const tmux = createMockTmux();
    expect(nextSessionName(tmux, 'myapp')).toBe('myapp-2');
  });

  it('finds next available suffix', () => {
    const existing = new Set(['myapp-2', 'myapp-3']);
    const tmux = createMockTmux({
      hasSession: vi.fn((name: string) => existing.has(name)),
    });
    expect(nextSessionName(tmux, 'myapp')).toBe('myapp-4');
  });
});

describe('cmdAddServer', () => {
  it('throws when session does not exist', () => {
    const tmux = createMockTmux();
    expect(() => cmdAddServer(tmux, 'myapp', 'pnpm dev', '', '/home/user/app')).toThrow(DevError);
    expect(() => cmdAddServer(tmux, 'myapp', 'pnpm dev', '', '/home/user/app')).toThrow(
      "No session named 'myapp'",
    );
  });

  it('throws when no server command', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('agent=%0,shell=%1'),
    });
    expect(() => cmdAddServer(tmux, 'myapp', '', '', '/home/user/app')).toThrow(
      'No server command',
    );
  });

  it('throws when no pane map (legacy session)', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue(null),
    });
    expect(() => cmdAddServer(tmux, 'myapp', 'pnpm dev', '', '/home/user/app')).toThrow(
      'no layout tracking',
    );
  });

  it('throws when server already exists', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('agent=%0,shell=%1,server=%2'),
    });
    expect(() => cmdAddServer(tmux, 'myapp', 'pnpm dev', '', '/home/user/app')).toThrow(
      'already has a server pane',
    );
  });

  it('adds server pane, applies layout, and saves pane map', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('agent=%0,shell=%1'),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0', '%1']) // addPane: get last pane
        .mockReturnValueOnce(['%0', '%1', '%2']), // addPane: get new pane ID
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdAddServer(tmux, 'myapp', 'pnpm dev', './frontend', '/home/user/app');

    expect(tmux.splitWindow).toHaveBeenCalledWith('%1', {
      direction: 'h',
      size: '50%',
      cwd: '/home/user/app/frontend',
    });
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-vertical');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%2', 'pnpm dev');
    expect(tmux.setEnv).toHaveBeenCalledWith(
      'myapp',
      'DEV_PANE_MAP',
      'agent=%0,shell=%1,server=%2',
    );
    expect(log).toHaveBeenCalledWith('Added server pane to session: myapp');
    log.mockRestore();
  });
});

describe('cmdAddAgent', () => {
  it('throws when session does not exist', () => {
    const tmux = createMockTmux();
    expect(() => cmdAddAgent(tmux, 'myapp', '', '', '/home/user/app')).toThrow(
      "No session named 'myapp'",
    );
  });

  it('throws when no pane map (legacy session)', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue(null),
    });
    expect(() => cmdAddAgent(tmux, 'myapp', '', '', '/home/user/app')).toThrow(
      'no layout tracking',
    );
  });

  it('throws when agent2 already exists', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('agent=%0,shell=%1,agent2=%2'),
    });
    expect(() => cmdAddAgent(tmux, 'myapp', '', '', '/home/user/app')).toThrow(
      'already has a second agent pane',
    );
  });

  it('adds a matching agent pane to a 2-pane session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn((_sessionName: string, key: string) =>
        key === 'DEV_PANE_MAP' ? 'agent=%0,shell=%1' : 'claude',
      ),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0', '%1']) // addPane: get last pane
        .mockReturnValueOnce(['%0', '%1', '%2']), // addPane: get new pane ID
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdAddAgent(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.splitWindow).toHaveBeenCalledTimes(1);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal-mirrored');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%2', 'claude');
    expect(tmux.setEnv).toHaveBeenCalledWith(
      'myapp',
      'DEV_PANE_MAP',
      'agent=%0,shell=%1,agent2=%2',
    );
    log.mockRestore();
  });

  it('adds both server and agent when -s provided on a 2-pane session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn((_sessionName: string, key: string) =>
        key === 'DEV_PANE_MAP' ? 'agent=%0,shell=%1' : 'opencode',
      ),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0', '%1']) // addPane (server): get last pane
        .mockReturnValueOnce(['%0', '%1', '%2']) // addPane (server): get new ID
        .mockReturnValueOnce(['%0', '%1', '%2']) // addPane (agent2): get last pane
        .mockReturnValueOnce(['%0', '%1', '%2', '%3']), // addPane (agent2): get new ID
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2', '%3']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdAddAgent(tmux, 'myapp', 'pnpm dev', './frontend', '/home/user/app');

    expect(tmux.splitWindow).toHaveBeenCalledTimes(2);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'tiled');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%3', 'opencode');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%2', 'pnpm dev');
    log.mockRestore();
  });

  it('adds an agent pane to a 3-pane session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn((_sessionName: string, key: string) =>
        key === 'DEV_PANE_MAP' ? 'agent=%0,shell=%1,server=%2' : 'codex',
      ),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0', '%1', '%2']) // addPane: get last pane
        .mockReturnValueOnce(['%0', '%1', '%2', '%3']), // addPane: get new ID
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2', '%3']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdAddAgent(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.splitWindow).toHaveBeenCalledTimes(1);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'tiled');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%3', 'codex');
    log.mockRestore();
  });
});

describe('cmdOpen', () => {
  it('reattaches to existing session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.newSession).not.toHaveBeenCalled();
    expect(tmux.attachSession).toHaveBeenCalledWith('myapp');
    log.mockRestore();
  });

  it('switches only the client attached to the calling pane session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
      currentPane: vi.fn().mockReturnValue({ session: 'other', paneId: '%5' }),
      listClients: vi.fn().mockReturnValue(['/dev/ttys004']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.listClients).toHaveBeenCalledWith('other');
    expect(tmux.switchClient).toHaveBeenCalledWith('/dev/ttys004', 'myapp');
    expect(tmux.attachSession).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('refuses to switch when the calling pane session has no client', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
      currentPane: vi.fn().mockReturnValue({ session: 'other', paneId: '%5' }),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    expect(() => cmdOpen(tmux, 'myapp', '', '', '/home/user/app')).toThrow('0 attached clients');
    expect(tmux.switchClient).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('does nothing when already in the session', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
      currentPane: vi.fn().mockReturnValue({ session: 'myapp', paneId: '%1' }),
      listPaneIds: vi.fn().mockReturnValue(['%0', '%1']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app', 'codex');

    expect(log).toHaveBeenCalledWith('Already in session: myapp');
    expect(tmux.splitWindow).not.toHaveBeenCalled();
    expect(tmux.switchClient).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('restores agent and shell panes when the session is down to one pane', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
      currentPane: vi.fn().mockReturnValue({ session: 'myapp', paneId: '%1' }),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%1']) // pane count check
        .mockReturnValueOnce(['%1']) // addPane: get last
        .mockReturnValueOnce(['%1', '%7']), // addPane: get new
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%1', '%7']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app', 'codex');

    expect(tmux.splitWindow).toHaveBeenCalledTimes(1);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal');
    expect(tmux.swapPane).toHaveBeenCalledWith('%7', '%1');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%7', 'codex');
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_PANE_MAP', 'agent=%7,shell=%1');
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_AGENT_COMMAND', 'codex');
    log.mockRestore();
  });

  it('leaves a single pane alone without --agent', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/app'),
      currentPane: vi.fn().mockReturnValue({ session: 'myapp', paneId: '%1' }),
      listPaneIds: vi.fn().mockReturnValue(['%1']),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.splitWindow).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('throws when session belongs to different repo', () => {
    const tmux = createMockTmux({
      hasSession: vi.fn().mockReturnValue(true),
      getSessionEnv: vi.fn().mockReturnValue('/home/user/other-app'),
    });
    expect(() => cmdOpen(tmux, 'myapp', '', '', '/home/user/app')).toThrow('different repo');
  });

  it('creates 2-pane layout and saves pane map', () => {
    const tmux = createMockTmux({
      displayMessage: vi.fn().mockReturnValue('%0'),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0']) // addPane: get last pane
        .mockReturnValueOnce(['%0', '%1']), // addPane: get new ID
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1']),
    });

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app');

    expect(tmux.newSession).toHaveBeenCalledWith('myapp', '/home/user/app', {
      cols: 200,
      rows: 50,
    });
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_REPO_ROOT', '/home/user/app');
    expect(tmux.splitWindow).toHaveBeenCalledTimes(1);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%0', 'claude');
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_AGENT_COMMAND', 'claude');
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_PANE_MAP', 'agent=%0,shell=%1');
  });

  it('creates 3-pane layout with server', () => {
    const tmux = createMockTmux({
      displayMessage: vi.fn().mockReturnValue('%0'),
      listPaneIds: vi
        .fn()
        .mockReturnValueOnce(['%0']) // addPane (shell): get last
        .mockReturnValueOnce(['%0', '%1']) // addPane (shell): get new
        .mockReturnValueOnce(['%0', '%1']) // addPane (server): get last
        .mockReturnValueOnce(['%0', '%1', '%2']), // addPane (server): get new
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2']),
    });

    cmdOpen(tmux, 'myapp', 'pnpm dev', './frontend', '/home/user/app');

    expect(tmux.splitWindow).toHaveBeenCalledTimes(2);
    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-vertical');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%0', 'claude');
    expect(tmux.sendKeys).toHaveBeenCalledWith('%2', 'pnpm dev');
    expect(tmux.setEnv).toHaveBeenCalledWith(
      'myapp',
      'DEV_PANE_MAP',
      'agent=%0,shell=%1,server=%2',
    );
  });

  it('starts the requested agent command', () => {
    const tmux = createMockTmux({
      displayMessage: vi.fn().mockReturnValue('%0'),
      listPaneIds: vi.fn().mockReturnValueOnce(['%0']).mockReturnValueOnce(['%0', '%1']),
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1']),
    });

    cmdOpen(tmux, 'myapp', '', '', '/home/user/app', 'codex');

    expect(tmux.sendKeys).toHaveBeenCalledWith('%0', 'codex');
    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_AGENT_COMMAND', 'codex');
  });
});
