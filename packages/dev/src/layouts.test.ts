import { describe, expect, it, vi } from 'vitest';
import type { TmuxClient } from './tmux.ts';
import {
  applyLayout,
  getLayoutForRoles,
  loadPaneMap,
  savePaneMap,
  type PaneMap,
} from './layouts.ts';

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

describe('getLayoutForRoles', () => {
  it('finds 2-pane layout', () => {
    const layout = getLayoutForRoles(['agent', 'shell']);
    expect(layout.tmuxLayout).toBe('main-horizontal');
    expect(layout.roles).toEqual(['agent', 'shell']);
  });

  it('finds 3-pane server layout regardless of role order', () => {
    const layout = getLayoutForRoles(['server', 'agent', 'shell']);
    expect(layout.tmuxLayout).toBe('main-vertical');
    expect(layout.roles).toEqual(['agent', 'shell', 'server']);
  });

  it('finds 3-pane two-agent layout', () => {
    const layout = getLayoutForRoles(['agent', 'agent2', 'shell']);
    expect(layout.tmuxLayout).toBe('main-horizontal-mirrored');
    expect(layout.roles).toEqual(['shell', 'agent', 'agent2']);
  });

  it('finds 4-pane layout', () => {
    const layout = getLayoutForRoles(['agent', 'agent2', 'shell', 'server']);
    expect(layout.tmuxLayout).toBe('tiled');
    expect(layout.roles).toEqual(['agent', 'agent2', 'shell', 'server']);
  });

  it('throws for unknown role combination', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => getLayoutForRoles(['agent'] as unknown as any[])).toThrow('No layout defined');
  });
});

describe('savePaneMap / loadPaneMap', () => {
  it('round-trips a pane map', () => {
    const tmux = createMockTmux();
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
    ]);
    savePaneMap(tmux, 'myapp', paneMap);

    expect(tmux.setEnv).toHaveBeenCalledWith('myapp', 'DEV_PANE_MAP', 'agent=%0,shell=%1');

    const loadTmux = createMockTmux({
      getSessionEnv: vi.fn().mockReturnValue('agent=%0,shell=%1'),
    });
    const loaded = loadPaneMap(loadTmux, 'myapp');
    expect(loaded).not.toBeNull();
    expect(loaded!.get('agent')).toBe('%0');
    expect(loaded!.get('shell')).toBe('%1');
  });

  it('returns null when no pane map exists', () => {
    const tmux = createMockTmux({ getSessionEnv: vi.fn().mockReturnValue(null) });
    expect(loadPaneMap(tmux, 'myapp')).toBeNull();
  });
});

describe('applyLayout', () => {
  it('applies 2-pane layout without swaps when panes are in order', () => {
    const tmux = createMockTmux({
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1']),
    });
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
    ]);

    applyLayout(tmux, 'myapp', paneMap);

    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal');
    expect(tmux.swapPane).not.toHaveBeenCalled();
  });

  it('swaps panes when out of order for 2-pane layout', () => {
    const tmux = createMockTmux({
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%1', '%0']),
    });
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
    ]);

    applyLayout(tmux, 'myapp', paneMap);

    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal');
    expect(tmux.swapPane).toHaveBeenCalledWith('%0', '%1');
  });

  it('applies 3-pane main-vertical layout', () => {
    const tmux = createMockTmux({
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2']),
    });
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
      ['server', '%2'],
    ]);

    applyLayout(tmux, 'myapp', paneMap);

    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-vertical');
    expect(tmux.swapPane).not.toHaveBeenCalled();
  });

  it('applies 3-pane two-agent layout with swaps', () => {
    // Position order after layout: [%0, %1, %2] (top-left to bottom-right)
    // Target order for main-horizontal-mirrored: [shell, agent, agent2]
    // shell=%1 should be at position 0, agent=%0 at position 1, agent2=%2 at position 2
    const tmux = createMockTmux({
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2']),
    });
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
      ['agent2', '%2'],
    ]);

    applyLayout(tmux, 'myapp', paneMap);

    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'main-horizontal-mirrored');
    // shell (%1) needs to go to index 0 (currently %0) -> swap %1 and %0
    expect(tmux.swapPane).toHaveBeenCalledWith('%1', '%0');
  });

  it('applies 4-pane tiled layout with swaps when needed', () => {
    // Position order after layout: [%0, %1, %2, %3] (TL, TR, BL, BR)
    // Target tiled order: [agent, agent2, shell, server]
    // Position 0: want agent (%0) - OK
    // Position 1: want agent2 (%3) - swap %3 and %1
    //   After swap: positions become [%0, %3, %2, %1]
    // Position 2: want shell (%1) - currently at position 3 -> swap %1 and %2
    const tmux = createMockTmux({
      listPaneIdsByPosition: vi.fn().mockReturnValue(['%0', '%1', '%2', '%3']),
    });
    const paneMap: PaneMap = new Map([
      ['agent', '%0'],
      ['shell', '%1'],
      ['server', '%2'],
      ['agent2', '%3'],
    ]);

    applyLayout(tmux, 'myapp', paneMap);

    expect(tmux.selectLayout).toHaveBeenCalledWith('myapp', 'tiled');
    expect(tmux.swapPane).toHaveBeenCalledWith('%3', '%1');
    expect(tmux.swapPane).toHaveBeenCalledWith('%1', '%2');
  });
});
