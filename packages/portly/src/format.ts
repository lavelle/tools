import chalk from 'chalk';
import { homedir } from 'node:os';
import type { Listener } from './listeners.ts';
import { startHint } from './paths.ts';
import type { Registry } from './registry.ts';
import { snapshotProblems, type ServiceState, type Snapshot } from './status.ts';

const STATE_COLOUR: Record<ServiceState, (s: string) => string> = {
  ready: chalk.green,
  starting: chalk.yellow,
  stopping: chalk.yellow,
  stopped: chalk.dim,
  crashed: chalk.red,
  blocked: chalk.dim,
  unknown: chalk.dim,
};

export function tildify(path: string, home = homedir()): string {
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

export function formatUptime(seconds: number | undefined): string {
  if (seconds === undefined) return '';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d${Math.floor((seconds % 86400) / 3600)}h`;
}

export function formatStatus(registry: Registry, snap: Snapshot): string {
  const lines: string[] = [];
  if (!snap.daemonUp) {
    lines.push(
      chalk.red('The portly daemon is not running, so states are unknown.'),
      chalk.dim(startHint()),
      '',
    );
  }
  const nameWidth = Math.max(...registry.services.map((s) => s.name.length)) + 2;
  lines.push(
    chalk.dim(
      `${'SERVICE'.padEnd(nameWidth)}${'PORT'.padEnd(6)}${'STATE'.padEnd(10)}${'PID'.padEnd(
        8,
      )}${'UP'.padEnd(8)}URL`,
    ),
  );
  for (const group of registry.groups) {
    lines.push(chalk.bold(group.name));
    for (const s of snap.services.filter((x) => x.service.group === group.id)) {
      const colour = STATE_COLOUR[s.state];
      const restarts = s.restarts ? chalk.yellow(` (${s.restarts} restarts)`) : '';
      lines.push(
        `${s.service.name.padEnd(nameWidth)}${String(s.service.port).padEnd(6)}${colour(
          s.state.padEnd(10),
        )}${String(s.pid ?? '').padEnd(8)}${formatUptime(s.uptime).padEnd(8)}${
          s.state === 'ready' ? chalk.cyan(s.service.url) : chalk.dim(s.service.url)
        }${restarts}`,
      );
      for (const p of s.problems) lines.push(chalk.red(`  ! ${p}`));
    }
  }
  if (snap.strays.length > 0) {
    lines.push('', chalk.bold('Not in the registry'));
    for (const l of snap.strays) {
      lines.push(chalk.red(`  ! port ${l.port}: ${l.command} (pid ${l.pid}, ${tildify(l.cwd)})`));
    }
  }
  const problems = snapshotProblems(snap).length;
  lines.push(
    '',
    problems === 0
      ? chalk.dim('No conflicts.')
      : chalk.red(`${problems} problem${problems === 1 ? '' : 's'}.`),
  );
  return lines.join('\n');
}

export interface PortRow {
  port: number;
  pid: number;
  command: string;
  cwd: string;
  /** The registered service on this port, if any. */
  service: string;
}

/** Rows of `portly ports`: every listener, with the service registered on its port. */
export function portRows(registry: Registry, listeners: Listener[], showAll: boolean): PortRow[] {
  const byPort = new Map(registry.services.map((s) => [s.port, s.name]));
  return listeners
    .filter((l) => showAll || l.cwd !== '/')
    .map((l) => ({ ...l, service: byPort.get(l.port) ?? '' }));
}

export function formatPortRows(rows: PortRow[]): string {
  return rows
    .map(
      (r) =>
        `${String(r.port).padEnd(7)}${String(r.pid).padEnd(8)}${r.command
          .slice(0, 22)
          .padEnd(23)}${r.service.padEnd(22)}${tildify(r.cwd)}`,
    )
    .join('\n');
}
