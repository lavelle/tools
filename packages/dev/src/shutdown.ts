import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline/promises';
import chalk from 'chalk';

export interface Pane {
  session: string;
  /** window.pane, e.g. "1.3" */
  index: string;
  pid: number;
  currentCommand: string;
  path: string;
}

export interface Proc {
  pid: number;
  ppid: number;
  command: string;
}

export interface Listener {
  pid: number;
  port: number;
}

export interface PaneReport {
  pane: Pane;
  /** Command line of the pane's first child, or its current command if it has none. */
  command: string;
  /** Every process under the pane, the pane process included. */
  pids: number[];
  listeners: { port: number; pid: number; command: string }[];
}

export interface ShutdownSystem {
  listPanes(): Pane[];
  listProcesses(): Proc[];
  listListeners(): Listener[];
  signal(pid: number, signal: NodeJS.Signals): void;
  killServer(): void;
  sleep(ms: number): Promise<void>;
}

const PANE_FORMAT = [
  '#{session_name}',
  '#{window_index}.#{pane_index}',
  '#{pane_pid}',
  '#{pane_current_command}',
  '#{pane_current_path}',
].join('\t');

export function parsePanes(output: string): Pane[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [session, index, pid, currentCommand, path] = line.split('\t');
      return { session, index, pid: parseInt(pid, 10), currentCommand, path };
    });
}

export function parseProcesses(output: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    if (match) {
      procs.push({ pid: parseInt(match[1], 10), ppid: parseInt(match[2], 10), command: match[3] });
    }
  }
  return procs;
}

/** Parse `lsof -F pn` output: a `p<pid>` line followed by `n<address>` lines for its sockets. */
export function parseLsof(output: string): Listener[] {
  const seen = new Set<string>();
  const listeners: Listener[] = [];
  let pid = 0;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) {
      pid = parseInt(line.slice(1), 10);
    } else if (line.startsWith('n')) {
      const port = parseInt(line.slice(line.lastIndexOf(':') + 1), 10);
      const key = `${pid}:${port}`;
      if (!Number.isNaN(port) && !seen.has(key)) {
        seen.add(key);
        listeners.push({ pid, port });
      }
    }
  }
  return listeners;
}

/** The root and every process below it. */
export function descendants(procs: Proc[], root: number): number[] {
  const children = new Map<number, number[]>();
  for (const p of procs) {
    const list = children.get(p.ppid) ?? [];
    list.push(p.pid);
    children.set(p.ppid, list);
  }
  const result: number[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    result.push(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return result;
}

/** A pid and all of its parents, so shutdown never signals the process running it. */
export function ancestors(procs: Proc[], pid: number): Set<number> {
  const parent = new Map(procs.map((p) => [p.pid, p.ppid]));
  const result = new Set<number>();
  let walk: number | undefined = pid;
  while (walk !== undefined && walk > 1 && !result.has(walk)) {
    result.add(walk);
    walk = parent.get(walk);
  }
  return result;
}

export function buildReport(panes: Pane[], procs: Proc[], listeners: Listener[]): PaneReport[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  return panes.map((pane) => {
    const pids = descendants(procs, pane.pid);
    const pidSet = new Set(pids);
    const firstChild = procs.find((p) => p.ppid === pane.pid);
    return {
      pane,
      command: firstChild?.command ?? pane.currentCommand,
      pids,
      listeners: listeners
        .filter((l) => pidSet.has(l.pid))
        .sort((a, b) => a.port - b.port)
        .map((l) => ({ ...l, command: byPid.get(l.pid)?.command ?? '?' })),
    };
  });
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 3)}...` : text;
}

function tildify(path: string): string {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export function formatReport(reports: PaneReport[]): string {
  const lines: string[] = [];
  let session = '';
  for (const r of reports) {
    if (r.pane.session !== session) {
      session = r.pane.session;
      lines.push(chalk.bold(session));
    }
    lines.push(
      `  ${r.pane.index.padEnd(5)}${truncate(r.command, 60)}  ${chalk.dim(tildify(r.pane.path))}`,
    );
    for (const l of r.listeners) {
      lines.push(
        `       ${chalk.cyan(`:${l.port}`.padEnd(7))}${truncate(l.command, 50)} ${chalk.dim(
          `(pid ${l.pid})`,
        )}`,
      );
    }
  }

  const sessions = new Set(reports.map((r) => r.pane.session)).size;
  const ports = reports.reduce((n, r) => n + r.listeners.length, 0);
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  lines.push(
    '',
    `${plural(sessions, 'session')}, ${plural(reports.length, 'pane')}, ${plural(
      ports,
      'listening port',
    )}.`,
  );
  return lines.join('\n');
}

/** Empty or y/yes confirms; anything else declines. */
export function isConfirmed(answer: string): boolean {
  return ['', 'y', 'yes'].includes(answer.trim().toLowerCase());
}

/**
 * TERM every process in the panes, wait for them to exit, KILL whatever is left,
 * then kill the tmux server.
 *
 * Processes are signalled directly rather than left to the SIGHUP from kill-server,
 * because supervisor scripts that restart their server (and servers that detach
 * from the terminal) can outlive the session. Interactive shells ignore TERM, so
 * the pane processes themselves are not waited on; kill-server hangs them up.
 */
export async function terminate(
  sys: ShutdownSystem,
  panes: Pane[],
  selfPid: number,
  graceMs = 5000,
): Promise<void> {
  const panePids = new Set(panes.map((p) => p.pid));
  // A process whose parent exits is reparented to launchd and drops out of the
  // pane's tree, so every pid seen so far stays a target while it is alive.
  const targets = new Set<number>();
  const collect = (): number[] => {
    const procs = sys.listProcesses();
    const protectedPids = ancestors(procs, selfPid);
    for (const pane of panes) {
      for (const pid of descendants(procs, pane.pid)) {
        if (!protectedPids.has(pid)) targets.add(pid);
      }
    }
    const alive = new Set(procs.map((p) => p.pid));
    return [...targets].filter((pid) => alive.has(pid));
  };

  for (const pid of collect()) sys.signal(pid, 'SIGTERM');

  const stepMs = 250;
  const survivors = (): number[] => collect().filter((pid) => !panePids.has(pid));
  let remaining = survivors();
  for (let waited = 0; remaining.length > 0 && waited < graceMs; waited += stepMs) {
    await sys.sleep(stepMs);
    remaining = survivors();
  }
  for (const pid of remaining) sys.signal(pid, 'SIGKILL');

  sys.killServer();
}

function run(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] });
  } catch {
    // tmux with no server and lsof with no matches both exit non-zero.
    return '';
  }
}

export const realSystem: ShutdownSystem = {
  listPanes: () => parsePanes(run('tmux', ['list-panes', '-a', '-F', PANE_FORMAT])),
  listProcesses: () => parseProcesses(run('ps', ['-Ao', 'pid=,ppid=,command='])),
  listListeners: () => parseLsof(run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pn'])),
  signal: (pid, signal) => {
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited.
    }
  },
  killServer: () => {
    run('tmux', ['kill-server']);
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export async function cmdShutdown(sys: ShutdownSystem = realSystem): Promise<void> {
  const panes = sys.listPanes();
  if (panes.length === 0) {
    console.log('No tmux sessions running.');
    return;
  }

  const reports = buildReport(panes, sys.listProcesses(), sys.listListeners());
  console.log(formatReport(reports));

  if (!process.stdin.isTTY) {
    console.error('Refusing to shut down without a terminal to confirm on.');
    process.exitCode = 1;
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question('Kill all tmux sessions and the processes in them? [Y/n] ');
  rl.close();
  if (!isConfirmed(answer)) {
    console.log('Aborted.');
    return;
  }

  // Inside tmux, kill-server ends this process too, so report before it runs.
  console.log('Shutting down...');
  await terminate(sys, panes, process.pid);
  console.log('Done.');
}
