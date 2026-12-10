import { homedir } from 'node:os';
import { resolve } from 'node:path';

export interface ServiceConfig {
  /** Shell command, run with bash from `dir`, under the PATH the daemon was installed with. */
  command: string;
  /** Working directory; a leading ~ is the home directory. */
  dir: string;
  port: number;
  description: string;
  /** Path the dashboard links to. Default `/`. */
  path?: string;
  /** Other services this one needs; `ensure` starts them first. */
  dependsOn?: string[];
  /** Not started when its whole group is, only when named. */
  optional?: boolean;
  /** Started by process-compose as it starts, and restarted if it exits. */
  autostart?: boolean;
  /** Seconds `ensure` waits for the port to open. Default 120. */
  readyTimeout?: number;
  /** When set, portly refuses to start it and prints this. The port stays reserved. */
  blocked?: string;
  /**
   * Build caches, relative to `dir`, that `portly restart --clean` deletes while the
   * service is stopped, e.g. `.next`.
   */
  cacheDirs?: string[];
}

export interface GroupConfig {
  /** Display name, e.g. "Shop". */
  name: string;
  services: Record<string, ServiceConfig>;
}

export type RegistryConfig = Record<string, GroupConfig>;

export interface Service extends ServiceConfig {
  /** `<group>-<key>`, e.g. shop-web. The name process-compose knows it by. */
  name: string;
  group: string;
  groupName: string;
  /** `dir` with ~ expanded. */
  cwd: string;
  url: string;
}

export interface Registry {
  services: Service[];
  groups: { id: string; name: string }[];
}

export class RegistryError extends Error {
  override name = 'RegistryError';
}

export function expandHome(path: string, home = homedir()): string {
  return path === '~' || path.startsWith('~/') ? resolve(home, path.slice(2)) : path;
}

/** Ports are 3AP0: app A (0 is portly itself), process P, both 1-9 except app 0. */
export function portIsInScheme(port: number): boolean {
  return port >= 3010 && port <= 3990 && port % 10 === 0;
}

/** A relative path below the service's dir, so cleaning it cannot reach anything else. */
export function cacheDirIsSafe(dir: string): boolean {
  const parts = dir.split('/');
  return (
    !dir.startsWith('/') &&
    !dir.startsWith('~') &&
    parts.every((p) => p !== '' && p !== '.' && p !== '..')
  );
}

export function buildRegistry(config: RegistryConfig, home = homedir()): Registry {
  const services: Service[] = [];
  const groups: Registry['groups'] = [];
  for (const [group, groupConfig] of Object.entries(config)) {
    groups.push({ id: group, name: groupConfig.name });
    for (const [key, svc] of Object.entries(groupConfig.services)) {
      services.push({
        ...svc,
        name: `${group}-${key}`,
        group,
        groupName: groupConfig.name,
        cwd: expandHome(svc.dir, home),
        url: `http://localhost:${svc.port}${svc.path ?? '/'}`,
      });
    }
  }
  return { services, groups };
}

/** Every problem with the registry itself, as messages. Empty when it is sound. */
export function validateRegistry(
  registry: Registry,
  options: { portScheme?: '3AP0' | false } = {},
): string[] {
  const problems: string[] = [];
  const byPort = new Map<number, string[]>();
  const names = new Set(registry.services.map((s) => s.name));
  const groupIds = new Set(registry.groups.map((g) => g.id));

  for (const svc of registry.services) {
    byPort.set(svc.port, [...(byPort.get(svc.port) ?? []), svc.name]);
    if (options.portScheme === '3AP0' && !portIsInScheme(svc.port)) {
      problems.push(`${svc.name}: port ${svc.port} is outside the 3AP0 scheme`);
    }
    if (groupIds.has(svc.name)) {
      problems.push(`${svc.name}: name is also a group id`);
    }
    for (const dep of svc.dependsOn ?? []) {
      if (!names.has(dep)) problems.push(`${svc.name}: depends on unknown service ${dep}`);
    }
    for (const dir of svc.cacheDirs ?? []) {
      if (!cacheDirIsSafe(dir)) {
        problems.push(`${svc.name}: cache dir ${dir} must be a path inside its dir`);
      }
    }
  }
  for (const [port, owners] of byPort) {
    if (owners.length > 1) problems.push(`port ${port} is claimed by ${owners.join(', ')}`);
  }

  if (options.portScheme !== '3AP0') return problems;

  // Under the scheme, each hundred belongs to one app.
  const apps = new Map<number, string>();
  for (const svc of registry.services) {
    const app = Math.floor(svc.port / 100);
    const owner = apps.get(app);
    if (owner && owner !== svc.group) {
      problems.push(`${svc.name}: port ${svc.port} is in the ${app}xx block of ${owner}`);
    }
    apps.set(app, owner ?? svc.group);
  }
  return problems;
}

/**
 * Services named by targets, each either a service name or a group id. A group means
 * its members that are not optional. Dependencies come before the services needing
 * them, and nothing appears twice.
 */
export function resolveTargets(registry: Registry, targets: string[]): Service[] {
  const byName = new Map(registry.services.map((s) => [s.name, s]));
  const picked: Service[] = [];
  for (const target of targets) {
    const svc = byName.get(target);
    if (svc) {
      picked.push(svc);
      continue;
    }
    const members = registry.services.filter((s) => s.group === target && !s.optional);
    if (members.length === 0) {
      throw new RegistryError(
        `No service or group called '${target}'. Run 'portly status' for the list.`,
      );
    }
    picked.push(...members);
  }

  const ordered: Service[] = [];
  const seen = new Set<string>();
  const visit = (svc: Service, path: string[]): void => {
    if (seen.has(svc.name)) return;
    if (path.includes(svc.name)) {
      throw new RegistryError(`Dependency cycle: ${[...path, svc.name].join(' -> ')}`);
    }
    for (const dep of svc.dependsOn ?? []) {
      const depSvc = byName.get(dep);
      if (depSvc) visit(depSvc, [...path, svc.name]);
    }
    seen.add(svc.name);
    ordered.push(svc);
  };
  for (const svc of picked) visit(svc, []);
  return ordered;
}

/** Services named by targets, without dependencies: what `stop` and `logs` act on. */
export function resolveExact(registry: Registry, targets: string[]): Service[] {
  const result = new Map<string, Service>();
  for (const target of targets) {
    const matches = registry.services.filter((s) => s.name === target || s.group === target);
    if (matches.length === 0) {
      throw new RegistryError(
        `No service or group called '${target}'. Run 'portly status' for the list.`,
      );
    }
    for (const svc of matches) result.set(svc.name, svc);
  }
  return [...result.values()];
}
