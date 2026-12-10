/**
 * Declarative tmux pane layouts for dev sessions.
 *
 * Layouts map a set of pane roles to a tmux arrangement.
 * The role order in each layout determines index position
 * after a built-in tmux layout is applied.
 *
 * 2 panes (main-horizontal):       3 panes with server (main-vertical):
 * +-------------------+            +------------+--------+
 * |      agent        |            |            | shell  |
 * +-------------------+            |   agent    +--------+
 * |      shell        |            |            | server |
 * +-------------------+            +------------+--------+
 *
 * 3 panes with two agents          4 panes (tiled):
 * (main-horizontal-mirrored):
 * +----------+----------+          +----------+----------+
 * |  agent   |  agent2  |          |  agent   |  agent2  |
 * +----------+----------+          +----------+----------+
 * |       shell         |          |  shell   |  server  |
 * +---------------------+          +----------+----------+
 */

import type { TmuxClient } from './tmux.ts';

export type PaneRole = 'agent' | 'shell' | 'server' | 'agent2';

export interface LayoutDefinition {
  /** tmux built-in layout name */
  tmuxLayout: string;
  /** Pane roles in tmux index order (determines position) */
  roles: PaneRole[];
}

/** Layout key: sorted roles joined by comma. */
function layoutKey(roles: PaneRole[]): string {
  return [...roles].sort().join(',');
}

const LAYOUTS: Record<string, LayoutDefinition> = {
  [layoutKey(['agent', 'shell'])]: {
    tmuxLayout: 'main-horizontal',
    roles: ['agent', 'shell'],
  },
  [layoutKey(['agent', 'shell', 'server'])]: {
    tmuxLayout: 'main-vertical',
    roles: ['agent', 'shell', 'server'],
  },
  [layoutKey(['agent', 'agent2', 'shell'])]: {
    tmuxLayout: 'main-horizontal-mirrored',
    roles: ['shell', 'agent', 'agent2'],
  },
  [layoutKey(['agent', 'agent2', 'shell', 'server'])]: {
    tmuxLayout: 'tiled',
    roles: ['agent', 'agent2', 'shell', 'server'],
  },
};

export type PaneMap = Map<PaneRole, string>;

const PANE_MAP_KEY = 'DEV_PANE_MAP';

export function savePaneMap(tmux: TmuxClient, session: string, paneMap: PaneMap): void {
  const serialized = [...paneMap.entries()].map(([role, id]) => `${role}=${id}`).join(',');
  tmux.setEnv(session, PANE_MAP_KEY, serialized);
}

export function loadPaneMap(tmux: TmuxClient, session: string): PaneMap | null {
  const raw = tmux.getSessionEnv(session, PANE_MAP_KEY);
  if (!raw) return null;
  const map: PaneMap = new Map();
  for (const entry of raw.split(',')) {
    const eq = entry.indexOf('=');
    if (eq > 0) {
      const role = entry.slice(0, eq);
      const migratedRole = role === 'claude' ? 'agent' : role === 'claude2' ? 'agent2' : role;
      map.set(migratedRole as PaneRole, entry.slice(eq + 1));
    }
  }
  return map;
}

export function getLayoutForRoles(roles: PaneRole[]): LayoutDefinition {
  const key = layoutKey(roles);
  const layout = LAYOUTS[key];
  if (!layout) {
    throw new Error(`No layout defined for roles: ${key}`);
  }
  return layout;
}

/**
 * Apply the correct layout for the current set of panes and
 * swap pane contents so each role is in its target position.
 */
export function applyLayout(tmux: TmuxClient, session: string, paneMap: PaneMap): void {
  const roles = [...paneMap.keys()];
  const layout = getLayoutForRoles(roles);

  tmux.selectLayout(session, layout.tmuxLayout);

  // Get pane IDs sorted by actual screen position (top-to-bottom, left-to-right).
  // This tells us which pane is physically where after select-layout.
  const currentOrder = tmux.listPaneIdsByPosition(session);

  for (let i = 0; i < layout.roles.length; i++) {
    const targetRole = layout.roles[i];
    const desiredPaneId = paneMap.get(targetRole);
    if (!desiredPaneId || currentOrder[i] === desiredPaneId) continue;

    const actualIdx = currentOrder.indexOf(desiredPaneId);
    if (actualIdx === -1) continue;

    // swap-pane moves pane IDs with their content.
    // After swap: desiredPaneId is at position i, previous occupant moves to actualIdx.
    const displacedId = currentOrder[i];
    tmux.swapPane(desiredPaneId, displacedId);

    currentOrder[actualIdx] = displacedId;
    currentOrder[i] = desiredPaneId;
  }
}
