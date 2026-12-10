import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { listListeners, listProcs, type Listener, type Proc } from './listeners.ts';
import { serviceLog, type PortlyPaths } from './paths.ts';
import { DaemonDownError, type ComposeClient, type ProcessState } from './pc.ts';
import type { Registry, Service } from './registry.ts';
import {
  buildSnapshot,
  describeListener,
  serviceStatus,
  type Snapshot,
  type ServiceStatus,
} from './status.ts';

export interface System {
  client: ComposeClient;
  listListeners(): Listener[];
  listProcs(): Proc[];
  sleep(ms: number): Promise<void>;
  now(): number;
  /** The last lines of a service's log. */
  logTail(svc: Service, lines: number): Promise<string[]>;
  /** Delete a directory and everything in it; nothing happens if it is missing. */
  removeDir(path: string): Promise<void>;
}

export function realSystem(client: ComposeClient, paths: PortlyPaths): System {
  return {
    client,
    listListeners,
    listProcs,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
    logTail: async (svc, lines): Promise<string[]> => {
      try {
        const text = await readFile(serviceLog(paths, svc.name), 'utf-8');
        return text.trimEnd().split('\n').slice(-lines);
      } catch {
        return [];
      }
    },
    removeDir: (path) => rm(path, { recursive: true, force: true }),
  };
}

export class OpError extends Error {
  override name = 'OpError';
}

/** null when the daemon is down, so status can still show the registry. */
export async function procStatesOrNull(client: ComposeClient): Promise<ProcessState[] | null> {
  try {
    return await client.processes();
  } catch (err) {
    if (err instanceof DaemonDownError) return null;
    throw err;
  }
}

export async function snapshot(registry: Registry, sys: System): Promise<Snapshot> {
  return buildSnapshot(
    registry,
    await procStatesOrNull(sys.client),
    sys.listListeners(),
    sys.listProcs(),
  );
}

async function currentStatus(svc: Service, sys: System): Promise<ServiceStatus> {
  const procs = await sys.client.processes();
  return serviceStatus(
    svc,
    procs.find((p) => p.name === svc.name),
    true,
    sys.listListeners(),
    sys.listProcs(),
  );
}

export interface EnsureResult {
  service: Service;
  /** It was ready already. */
  already: boolean;
}

export type Progress = (message: string) => void;

async function failWithLog(svc: Service, sys: System, reason: string): Promise<never> {
  const tail = await sys.logTail(svc, 30);
  const log =
    tail.length > 0
      ? `\n--- last ${tail.length} lines of ${svc.name}'s log ---\n${tail.join('\n')}`
      : '';
  throw new OpError(`${svc.name}: ${reason}${log}`);
}

/** Start one service unless it is ready, and wait until it is. */
export async function ensureOne(
  svc: Service,
  sys: System,
  progress: Progress,
): Promise<EnsureResult> {
  if (svc.blocked) throw new OpError(`${svc.name} is blocked: ${svc.blocked}`);

  let status = await currentStatus(svc, sys);
  if (status.state === 'ready') return { service: svc, already: true };
  if (status.squatter) {
    throw new OpError(
      `${svc.name}: port ${svc.port} is held by ${describeListener(status.squatter)}. ` +
        `Stop that first (portly ports, then ctrl-k), since ${svc.name} must run on ${svc.port}.`,
    );
  }

  if (status.state !== 'starting') {
    progress(`starting ${svc.name} on :${svc.port}`);
    await sys.client.start(svc.name);
  } else {
    progress(`waiting for ${svc.name} on :${svc.port}`);
  }

  const deadline = sys.now() + (svc.readyTimeout ?? 120) * 1000;
  // process-compose reports a just-started process as Pending for a moment.
  let grace = 3;
  while (sys.now() < deadline) {
    await sys.sleep(1000);
    status = await currentStatus(svc, sys);
    if (status.state === 'ready') return { service: svc, already: false };
    const wrongPort = status.problems.find((p) => p.startsWith('listening on'));
    if (wrongPort) {
      await sys.client.stop(svc.name);
      return failWithLog(
        svc,
        sys,
        `${wrongPort}; stopped it. Make its port strict in the project config.`,
      );
    }
    if (status.squatter) {
      await sys.client.stop(svc.name);
      return failWithLog(
        svc,
        sys,
        `port ${svc.port} was taken by ${describeListener(status.squatter)}; stopped it`,
      );
    }
    if (status.state === 'crashed' || (status.state === 'stopped' && --grace <= 0)) {
      return failWithLog(svc, sys, 'exited before it was ready');
    }
  }
  return failWithLog(
    svc,
    sys,
    `not ready after ${svc.readyTimeout ?? 120}s; still running, see portly logs ${svc.name}`,
  );
}

/**
 * Ensure each service, starting a service only once everything it depends on is ready.
 * Services with no dependency between them start at the same time. Services must be in
 * dependency order, as resolveTargets returns them.
 */
export async function ensure(
  services: Service[],
  sys: System,
  progress: Progress,
): Promise<{ results: EnsureResult[]; errors: Error[] }> {
  const pending = new Map<string, Promise<EnsureResult>>();
  for (const svc of services) {
    const deps = (svc.dependsOn ?? []).map((d) => pending.get(d)).filter((p) => p !== undefined);
    pending.set(
      svc.name,
      Promise.all(deps).then(
        () => ensureOne(svc, sys, progress),
        () => {
          throw new OpError(`${svc.name}: not started, as a service it depends on failed`);
        },
      ),
    );
  }
  const settled = await Promise.allSettled(pending.values());
  const results: EnsureResult[] = [];
  const errors: Error[] = [];
  for (const s of settled) {
    if (s.status === 'fulfilled') results.push(s.value);
    else errors.push(s.reason instanceof Error ? s.reason : new Error(String(s.reason)));
  }
  return { results, errors };
}

export async function stop(services: Service[], sys: System, progress: Progress): Promise<void> {
  const procs = await sys.client.processes();
  const running = services.filter((svc) => {
    const proc = procs.find((p) => p.name === svc.name);
    return proc?.is_running;
  });
  if (running.length === 0) {
    progress('nothing to stop');
    return;
  }
  await Promise.all(
    running.map(async (svc) => {
      progress(`stopping ${svc.name}`);
      await sys.client.stop(svc.name);
    }),
  );
}

async function stillRunning(services: Service[], sys: System): Promise<Service[]> {
  const procs = await sys.client.processes();
  return services.filter((svc) => procs.find((p) => p.name === svc.name)?.is_running);
}

/**
 * Stop services and wait for them to exit. With `clean`, then delete each one's
 * cacheDirs, so it rebuilds them from nothing when it next starts.
 */
export async function restart(
  services: Service[],
  sys: System,
  progress: Progress,
  opts: { clean?: boolean } = {},
): Promise<void> {
  const toClean = opts.clean ? services.filter((s) => (s.cacheDirs ?? []).length > 0) : [];
  if (opts.clean && toClean.length === 0) {
    throw new OpError(
      `${services
        .map((s) => s.name)
        .join(', ')}: no cacheDirs in the portly config, so --clean has nothing to delete`,
    );
  }

  await stop(services, sys, progress);
  const deadline = sys.now() + 15_000;
  while (sys.now() < deadline) {
    if ((await stillRunning(services, sys)).length === 0) break;
    await sys.sleep(250);
  }

  if (toClean.length === 0) return;
  const running = await stillRunning(toClean, sys);
  if (running.length > 0) {
    throw new OpError(
      `${running
        .map((s) => s.name)
        .join(', ')}: still running after 15s, so its caches were left alone`,
    );
  }
  for (const svc of toClean) {
    for (const dir of svc.cacheDirs ?? []) {
      progress(`deleting ${svc.name}'s ${dir}`);
      await sys.removeDir(resolve(svc.cwd, dir));
    }
  }
}
