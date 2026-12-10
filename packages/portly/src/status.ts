import { descendants, type Listener, type Proc } from './listeners.ts';
import type { ProcessState } from './pc.ts';
import type { Registry, Service } from './registry.ts';

export type ServiceState =
  | 'ready'
  | 'starting'
  | 'stopping'
  | 'stopped'
  | 'crashed'
  | 'blocked'
  /** The daemon is not answering, so nothing is known. */
  | 'unknown';

export interface ServiceStatus {
  service: Service;
  state: ServiceState;
  pid?: number;
  restarts?: number;
  /** Seconds since it started, while it is running. */
  uptime?: number;
  /** Its own process tree listens on its port. */
  listening: boolean;
  /** A process outside its tree that holds its port. */
  squatter?: Listener;
  problems: string[];
}

export interface Snapshot {
  daemonUp: boolean;
  services: ServiceStatus[];
  /** Listeners in the 3000-3999 range that belong to no registered service. */
  strays: Listener[];
}

const RUNNING = new Set(['Running', 'Launching', 'Launched', 'Restarting', 'Foreground']);

export function describeListener(l: Listener): string {
  return `${l.command} (pid ${l.pid}, ${l.cwd})`;
}

export function serviceStatus(
  svc: Service,
  proc: ProcessState | undefined,
  daemonUp: boolean,
  listeners: Listener[],
  procs: Proc[],
): ServiceStatus {
  const running = proc !== undefined && RUNNING.has(proc.status) && proc.pid > 0;
  const tree = running ? descendants(procs, proc.pid) : new Set<number>();
  const own = listeners.filter((l) => tree.has(l.pid));
  const onPort = listeners.filter((l) => l.port === svc.port);
  const listening = own.some((l) => l.port === svc.port);
  const squatter = onPort.find((l) => !tree.has(l.pid));
  const problems: string[] = [];

  let state: ServiceState;
  if (svc.blocked) state = 'blocked';
  else if (!daemonUp || !proc) state = 'unknown';
  else if (running) state = listening ? 'ready' : 'starting';
  else if (proc.status === 'Terminating') state = 'stopping';
  else if (proc.status === 'Error' || (proc.status === 'Completed' && proc.exit_code !== 0)) {
    state = 'crashed';
  } else state = 'stopped';

  if (squatter) problems.push(`port ${svc.port} is held by ${describeListener(squatter)}`);
  if (running && !listening) {
    const elsewhere = own.filter((l) => l.port >= 3000 && l.port < 4000).map((l) => l.port);
    if (elsewhere.length > 0) {
      problems.push(`listening on ${elsewhere.join(', ')} instead of ${svc.port}`);
    }
  }
  if (state === 'crashed') problems.push(`exited with code ${proc?.exit_code}`);

  const status: ServiceStatus = { service: svc, state, listening, problems };
  if (running) {
    status.pid = proc.pid;
    status.uptime = Math.round(proc.age / 1e9);
  }
  if (proc && proc.restarts > 0) status.restarts = proc.restarts;
  if (squatter) status.squatter = squatter;
  return status;
}

export function buildSnapshot(
  registry: Registry,
  procStates: ProcessState[] | null,
  listeners: Listener[],
  procs: Proc[],
): Snapshot {
  const daemonUp = procStates !== null;
  const byName = new Map((procStates ?? []).map((p) => [p.name, p]));
  const services = registry.services.map((svc) =>
    serviceStatus(svc, byName.get(svc.name), daemonUp, listeners, procs),
  );

  const registered = new Set(registry.services.map((s) => s.port));
  const ownedPids = new Set<number>();
  for (const s of services) {
    if (s.pid) for (const pid of descendants(procs, s.pid)) ownedPids.add(pid);
  }
  const strays = listeners.filter(
    (l) => l.port >= 3000 && l.port < 4000 && !registered.has(l.port) && !ownedPids.has(l.pid),
  );
  return { daemonUp, services, strays };
}

export function snapshotProblems(snapshot: Snapshot): string[] {
  const problems = snapshot.services.flatMap((s) =>
    s.problems.map((p) => `${s.service.name}: ${p}`),
  );
  for (const l of snapshot.strays) {
    problems.push(`port ${l.port} is used by ${describeListener(l)}, which is not in the registry`);
  }
  return problems;
}
