import type { TmuxClient } from './tmux.ts';
import { DEFAULT_AGENT, resolveServerPath } from './config.ts';
import { applyLayout, loadPaneMap, savePaneMap, type PaneMap } from './layouts.ts';

export class DevError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DevError';
  }
}

export function cmdList(tmux: TmuxClient): void {
  const sessions = tmux.listSessions();
  if (!sessions) {
    console.log('No active tmux sessions.');
  } else {
    console.log(sessions);
  }
}

export function cmdKill(tmux: TmuxClient, baseName: string): void {
  let killed = 0;

  if (tmux.hasSession(baseName)) {
    tmux.killSession(baseName);
    console.log(`Killed session: ${baseName}`);
    killed++;
  }

  let i = 2;
  while (tmux.hasSession(`${baseName}-${i}`)) {
    tmux.killSession(`${baseName}-${i}`);
    console.log(`Killed session: ${baseName}-${i}`);
    killed++;
    i++;
  }

  if (killed === 0) {
    console.log(`No sessions found for '${baseName}'.`);
  }
}

export function nextSessionName(tmux: TmuxClient, baseName: string): string {
  let i = 2;
  while (tmux.hasSession(`${baseName}-${i}`)) {
    i++;
  }
  return `${baseName}-${i}`;
}

function requirePaneMap(tmux: TmuxClient, sessionName: string): PaneMap {
  const paneMap = loadPaneMap(tmux, sessionName);
  if (!paneMap) {
    throw new DevError(
      `Session '${sessionName}' has no layout tracking. Kill and restart: dev -k && dev`,
    );
  }
  return paneMap;
}

/**
 * Show a session in this terminal and nowhere else. From inside a pane, switch only the
 * client attached to that pane's session; when that is not exactly one client, refuse
 * rather than let tmux pick some other tab's client.
 */
function attach(tmux: TmuxClient, sessionName: string): void {
  const here = tmux.currentPane();
  if (!here) {
    tmux.attachSession(sessionName);
    return;
  }
  if (here.session === sessionName) return;
  const clients = tmux.listClients(here.session);
  if (clients.length !== 1) {
    throw new DevError(
      `Session '${sessionName}' is ready, but this pane's session '${here.session}' has ${clients.length} attached clients, so dev cannot tell which terminal to switch.\nSwitch with: tmux switch-client -t ${sessionName}`,
    );
  }
  tmux.switchClient(clients[0], sessionName);
}

/**
 * Turn the single pane this process is running in into the agent + shell layout:
 * the existing pane becomes the shell, and a new pane runs the agent.
 */
function restoreAgentLayout(
  tmux: TmuxClient,
  sessionName: string,
  shellPaneId: string,
  repoRoot: string,
  agentCommand: string,
): void {
  const paneMap: PaneMap = new Map();
  paneMap.set('agent', addPane(tmux, sessionName, paneMap, repoRoot));
  paneMap.set('shell', shellPaneId);

  tmux.setEnv(sessionName, 'DEV_AGENT_COMMAND', agentCommand);
  applyLayout(tmux, sessionName, paneMap);
  savePaneMap(tmux, sessionName, paneMap);
  tmux.sendKeys(paneMap.get('agent')!, agentCommand);
  console.log(`Restored agent and shell panes in session: ${sessionName}`);
}

function addPane(tmux: TmuxClient, sessionName: string, _paneMap: PaneMap, cwd: string): string {
  const lastPaneId = tmux.listPaneIds(sessionName).at(-1)!;
  tmux.splitWindow(lastPaneId, { direction: 'h', size: '50%', cwd });
  return tmux.listPaneIds(sessionName).at(-1)!;
}

export function cmdAddServer(
  tmux: TmuxClient,
  sessionName: string,
  serverCmd: string,
  serverDir: string,
  repoRoot: string,
): void {
  if (!tmux.hasSession(sessionName)) {
    throw new DevError(`No session named '${sessionName}'. Start one first with: dev`);
  }

  if (!serverCmd) {
    throw new DevError("No server command. Use -s or set 'server' in .dev.json");
  }

  const paneMap = requirePaneMap(tmux, sessionName);

  if (paneMap.has('server')) {
    throw new DevError(`Session '${sessionName}' already has a server pane.`);
  }

  const serverPath = resolveServerPath(repoRoot, serverDir);
  const serverPaneId = addPane(tmux, sessionName, paneMap, serverPath);
  paneMap.set('server', serverPaneId);

  applyLayout(tmux, sessionName, paneMap);
  savePaneMap(tmux, sessionName, paneMap);

  tmux.sendKeys(serverPaneId, serverCmd);
  console.log(`Added server pane to session: ${sessionName}`);
}

export function cmdAddAgent(
  tmux: TmuxClient,
  sessionName: string,
  serverCmd: string,
  serverDir: string,
  repoRoot: string,
): void {
  if (!tmux.hasSession(sessionName)) {
    throw new DevError(`No session named '${sessionName}'. Start one first with: dev`);
  }

  const paneMap = requirePaneMap(tmux, sessionName);

  if (paneMap.has('agent2')) {
    throw new DevError(`Session '${sessionName}' already has a second agent pane.`);
  }

  // If server command provided and no server pane yet, create it too
  let serverPaneId: string | undefined;
  if (serverCmd && !paneMap.has('server')) {
    const serverPath = resolveServerPath(repoRoot, serverDir);
    serverPaneId = addPane(tmux, sessionName, paneMap, serverPath);
    paneMap.set('server', serverPaneId);
  }

  const agent2PaneId = addPane(tmux, sessionName, paneMap, repoRoot);
  paneMap.set('agent2', agent2PaneId);

  applyLayout(tmux, sessionName, paneMap);
  savePaneMap(tmux, sessionName, paneMap);

  const agentCommand = tmux.getSessionEnv(sessionName, 'DEV_AGENT_COMMAND') || DEFAULT_AGENT;
  tmux.sendKeys(agent2PaneId, agentCommand);
  if (serverPaneId && serverCmd) {
    tmux.sendKeys(serverPaneId, serverCmd);
  }
  console.log(`Added second agent pane to session: ${sessionName}`);
}

export function cmdOpen(
  tmux: TmuxClient,
  sessionName: string,
  serverCmd: string,
  serverDir: string,
  repoRoot: string,
  agentCommand?: string,
  defaultAgent: string = DEFAULT_AGENT,
): void {
  const serverPath = resolveServerPath(repoRoot, serverDir);

  // Reattach to existing session
  if (tmux.hasSession(sessionName)) {
    const sessionDir = tmux.getSessionEnv(sessionName, 'DEV_REPO_ROOT');
    if (sessionDir && sessionDir !== repoRoot) {
      throw new DevError(
        `Session '${sessionName}' exists but belongs to a different repo (${sessionDir}).\nKill it first with: dev -k -n ${sessionName}`,
      );
    }
    const here = tmux.currentPane();
    if (here?.session === sessionName) {
      const panes = tmux.listPaneIds(sessionName);
      if (agentCommand && panes.length === 1 && panes[0] === here.paneId) {
        restoreAgentLayout(tmux, sessionName, here.paneId, repoRoot, agentCommand);
      } else {
        console.log(`Already in session: ${sessionName}`);
      }
      return;
    }
    console.log(`Attaching to existing session: ${sessionName}`);
    attach(tmux, sessionName);
    return;
  }

  agentCommand ??= defaultAgent;

  // Create new session
  const size = tmux.getTerminalSize();
  tmux.newSession(sessionName, repoRoot, size);
  tmux.setEnv(sessionName, 'DEV_REPO_ROOT', repoRoot);
  tmux.setEnv(sessionName, 'DEV_AGENT_COMMAND', agentCommand);

  const paneMap: PaneMap = new Map();

  // First pane runs the selected agent.
  const agentPane = tmux.displayMessage(sessionName, '#{pane_id}');
  paneMap.set('agent', agentPane);

  // Shell pane (always)
  const shellPaneId = addPane(tmux, sessionName, paneMap, repoRoot);
  paneMap.set('shell', shellPaneId);

  // Server pane (if command provided)
  let serverPaneId: string | undefined;
  if (serverCmd) {
    serverPaneId = addPane(tmux, sessionName, paneMap, serverPath);
    paneMap.set('server', serverPaneId);
  }

  applyLayout(tmux, sessionName, paneMap);
  savePaneMap(tmux, sessionName, paneMap);

  // Start commands after layout is applied
  tmux.sendKeys(agentPane, agentCommand);
  if (serverPaneId && serverCmd) {
    tmux.sendKeys(serverPaneId, serverCmd);
  }

  attach(tmux, sessionName);
}
