import { describe, expect, it } from 'vitest';
import example from '../examples/portly.config.ts';
import { registryConfig } from './config.ts';
import { composeProject } from './compose.ts';
import { parseCwds, parseListeners, type Listener, type Proc } from './listeners.ts';
import { ensure, restart, type System } from './ops.ts';
import { portlyPaths } from './paths.ts';
import type { ComposeClient, ProcessState } from './pc.ts';
import {
  buildRegistry,
  portIsInScheme,
  resolveExact,
  resolveTargets,
  validateRegistry,
  type Registry,
  type RegistryConfig,
} from './registry.ts';
import { buildSnapshot } from './status.ts';

const HOME = '/Users/test';

const small: RegistryConfig = {
  app: {
    name: 'App',
    services: {
      web: {
        description: '',
        dir: '~/code/app',
        command: 'pnpm dev:web',
        port: 3110,
        dependsOn: ['app-api'],
        cacheDirs: ['.next', 'node_modules/.cache'],
      },
      api: { description: '', dir: '~/code/app', command: 'pnpm dev:api', port: 3120 },
      extra: {
        description: '',
        dir: '~/code/app',
        command: 'pnpm extra',
        port: 3130,
        optional: true,
      },
    },
  },
};

const config = registryConfig(example);

describe('the example config', () => {
  it('is valid under its port scheme', () => {
    expect(validateRegistry(buildRegistry(config, HOME), { portScheme: '3AP0' })).toEqual([]);
  });

  it('gets the dashboard as group portly, unless turned off', () => {
    expect(Object.keys(config)[0]).toBe('portly');
    expect(Object.keys(registryConfig({ ...example, dashboard: false }))).toEqual(['shop', 'blog']);
    expect(
      registryConfig({ ...example, dashboard: { port: 3990 } }).portly!.services.dashboard!.port,
    ).toBe(3990);
  });

  it('refuses a group called portly', () => {
    expect(() => registryConfig({ groups: { portly: { name: 'x', services: {} } } })).toThrow(
      'reserved',
    );
  });
});

describe('validateRegistry', () => {
  it('reports a duplicate port, a port outside the scheme and an unknown dependency', () => {
    const bad: RegistryConfig = {
      a: {
        name: 'A',
        services: {
          one: { description: '', dir: '/', command: 'x', port: 3110, dependsOn: ['a-nope'] },
          two: { description: '', dir: '/', command: 'x', port: 3110 },
          three: { description: '', dir: '/', command: 'x', port: 5173 },
        },
      },
    };
    expect(validateRegistry(buildRegistry(bad, HOME), { portScheme: '3AP0' })).toEqual([
      'a-one: depends on unknown service a-nope',
      'a-three: port 5173 is outside the 3AP0 scheme',
      'port 3110 is claimed by a-one, a-two',
    ]);
  });

  it('reports a group using another group’s block of 100', () => {
    const bad: RegistryConfig = {
      a: { name: 'A', services: { one: { description: '', dir: '/', command: 'x', port: 3110 } } },
      b: { name: 'B', services: { one: { description: '', dir: '/', command: 'x', port: 3120 } } },
    };
    expect(validateRegistry(buildRegistry(bad, HOME), { portScheme: '3AP0' })).toEqual([
      'b-one: port 3120 is in the 31xx block of a',
    ]);
  });

  it('allows any port when no scheme is set', () => {
    const ok: RegistryConfig = {
      a: { name: 'A', services: { one: { description: '', dir: '/', command: 'x', port: 5173 } } },
      b: { name: 'B', services: { one: { description: '', dir: '/', command: 'x', port: 5174 } } },
    };
    expect(validateRegistry(buildRegistry(ok, HOME))).toEqual([]);
  });

  it('reports a cache dir that reaches outside the service dir', () => {
    const bad: RegistryConfig = {
      a: {
        name: 'A',
        services: {
          one: {
            description: '',
            dir: '/',
            command: 'x',
            port: 3110,
            cacheDirs: ['.next', '../x', '/tmp', '.', ''],
          },
        },
      },
    };
    expect(validateRegistry(buildRegistry(bad, HOME))).toEqual([
      'a-one: cache dir ../x must be a path inside its dir',
      'a-one: cache dir /tmp must be a path inside its dir',
      'a-one: cache dir . must be a path inside its dir',
      'a-one: cache dir  must be a path inside its dir',
    ]);
  });
});

describe('portIsInScheme', () => {
  it.each([
    [3010, true],
    [3110, true],
    [3990, true],
    [3000, false],
    [3111, false],
    [8080, false],
  ])('%i -> %s', (port, ok) => expect(portIsInScheme(port)).toBe(ok));
});

describe('resolveTargets', () => {
  const registry = buildRegistry(small, HOME);
  const names = (targets: string[]): string[] =>
    resolveTargets(registry, targets).map((s) => s.name);

  it('expands a group to its services that are not optional, dependencies first', () => {
    expect(names(['app'])).toEqual(['app-api', 'app-web']);
  });

  it('adds the dependencies of a named service', () => {
    expect(names(['app-web'])).toEqual(['app-api', 'app-web']);
  });

  it('includes an optional service when named', () => {
    expect(names(['app', 'app-extra'])).toEqual(['app-api', 'app-web', 'app-extra']);
  });

  it('throws on an unknown target', () => {
    expect(() => names(['nope'])).toThrow(/No service or group called 'nope'/);
  });

  it('resolveExact leaves dependencies out and includes optional services of a group', () => {
    expect(resolveExact(registry, ['app-web']).map((s) => s.name)).toEqual(['app-web']);
    expect(resolveExact(registry, ['app']).map((s) => s.name)).toEqual([
      'app-web',
      'app-api',
      'app-extra',
    ]);
  });
});

describe('composeProject', () => {
  it('disables every service, sets PORT, and leaves blocked ones out', () => {
    const registry = buildRegistry(config, HOME);
    const project = composeProject(registry, portlyPaths(HOME)) as {
      processes: Record<string, Record<string, unknown>>;
    };
    const web = project.processes['shop-web']!;
    expect(web['disabled']).toBe(true);
    expect(web['working_dir']).toBe('/Users/test/code/shop');
    expect(web['environment']).toContain('PORT=3110');
    expect(project.processes['portly-dashboard']!['disabled']).toBe(false);
    expect(project.processes['blog-search']).toBeUndefined();
  });
});

describe('parsing lsof', () => {
  it('reads one listener per port and pid', () => {
    const out = [
      'p100',
      'cnode',
      'n127.0.0.1:3110',
      'n[::1]:3110',
      'p200',
      'cGoogle\\x20Chrome',
      'n*:9222',
      '',
    ].join('\n');
    expect(parseListeners(out)).toEqual([
      { port: 3110, pid: 100, command: 'node' },
      { port: 9222, pid: 200, command: 'Google Chrome' },
    ]);
    expect(parseCwds('p100\nfcwd\nn/Users/test/code/app\n').get(100)).toBe('/Users/test/code/app');
  });
});

const proc = (name: string, over: Partial<ProcessState> = {}): ProcessState => ({
  name,
  namespace: ['app'],
  status: 'Disabled',
  is_running: false,
  pid: 0,
  restarts: 0,
  exit_code: 0,
  age: 0,
  ...over,
});
const listener = (port: number, pid: number): Listener => ({
  port,
  pid,
  command: 'node',
  cwd: '/Users/test/code/app',
});

describe('buildSnapshot', () => {
  const registry = buildRegistry(small, HOME);
  // 10 is the shell process-compose runs; 11 is the server under it.
  const procs: Proc[] = [
    { pid: 10, ppid: 1 },
    { pid: 11, ppid: 10 },
    { pid: 50, ppid: 1 },
  ];

  it('is ready when its own tree listens on its port and the probe passes', () => {
    const snap = buildSnapshot(
      registry,
      [proc('app-api', { status: 'Running', is_running: true, pid: 10 })],
      [listener(3120, 11)],
      procs,
    );
    const api = snap.services.find((s) => s.service.name === 'app-api')!;
    expect(api.state).toBe('ready');
    expect(api.problems).toEqual([]);
  });

  it('reports a process outside the tree on the port, even when the service is stopped', () => {
    const snap = buildSnapshot(registry, [proc('app-web')], [listener(3110, 50)], procs);
    const web = snap.services.find((s) => s.service.name === 'app-web')!;
    expect(web.state).toBe('stopped');
    expect(web.problems).toEqual(['port 3110 is held by node (pid 50, /Users/test/code/app)']);
  });

  it('reports a service that moved to another port', () => {
    const snap = buildSnapshot(
      registry,
      [proc('app-web', { status: 'Running', is_running: true, pid: 10 })],
      [listener(3111, 11), listener(3110, 50)],
      procs,
    );
    const web = snap.services.find((s) => s.service.name === 'app-web')!;
    expect(web.state).toBe('starting');
    expect(web.problems).toContain('listening on 3111 instead of 3110');
  });

  it('lists listeners in the 3000s that are not registered, and is unknown with the daemon down', () => {
    const snap = buildSnapshot(registry, null, [listener(3000, 50), listener(8080, 50)], procs);
    expect(snap.daemonUp).toBe(false);
    expect(snap.strays.map((l) => l.port)).toEqual([3000]);
    expect(snap.services.every((s) => s.state === 'unknown')).toBe(true);
  });
});

/** A fake process-compose where a started process listens on its port after `bootTicks` polls. */
function fakeSystem(opts: { bootTicks: number; crash?: string[]; squat?: Listener[] }): {
  registry: Registry;
  sys: System;
  started: string[];
  removed: string[];
} {
  const registry = buildRegistry(small, HOME);
  const states = new Map<string, ProcessState>();
  const listeners: Listener[] = [...(opts.squat ?? [])];
  const started: string[] = [];
  const removed: string[] = [];
  let pid = 100;
  let clock = 0;
  const boot = new Map<string, number>();

  const client: ComposeClient = {
    processes: async () => registry.services.map((s) => states.get(s.name) ?? proc(s.name)),
    start: async (name) => {
      started.push(name);
      pid += 10;
      states.set(name, proc(name, { status: 'Running', is_running: true, pid }));
      boot.set(name, opts.bootTicks);
    },
    stop: async (name) => {
      states.set(name, proc(name, { status: 'Completed' }));
    },
    restart: async () => {},
    reloadConfig: async () => {},
  };
  const sys: System = {
    client,
    listListeners: () => listeners,
    listProcs: () =>
      [...states.values()].filter((s) => s.pid).map((s) => ({ pid: s.pid, ppid: 1 })),
    sleep: async () => {
      clock += 1000;
      for (const [name, ticks] of boot) {
        if (ticks > 1) {
          boot.set(name, ticks - 1);
          continue;
        }
        boot.delete(name);
        const state = states.get(name)!;
        if (opts.crash?.includes(name)) {
          states.set(name, proc(name, { status: 'Completed', exit_code: 1 }));
        } else {
          states.set(name, { ...state });
          listeners.push(listener(registry.services.find((s) => s.name === name)!.port, state.pid));
        }
      }
    },
    now: () => clock,
    logTail: async () => ['boom'],
    removeDir: async (path) => {
      const running = [...states.values()].filter((p) => p.is_running).map((p) => p.name);
      removed.push(running.length > 0 ? `${path} while ${running.join(',')} ran` : path);
    },
  };
  return { registry, sys, started, removed };
}

describe('ensure', () => {
  it('starts dependencies first and returns once everything is ready', async () => {
    const { registry, sys, started } = fakeSystem({ bootTicks: 2 });
    const { results, errors } = await ensure(resolveTargets(registry, ['app']), sys, () => {});
    expect(errors).toEqual([]);
    expect(started).toEqual(['app-api', 'app-web']);
    expect(results.map((r) => [r.service.name, r.already])).toEqual([
      ['app-api', false],
      ['app-web', false],
    ]);
  });

  it('does nothing for a service that is ready already', async () => {
    const { registry, sys, started } = fakeSystem({ bootTicks: 1 });
    await ensure(resolveTargets(registry, ['app-api']), sys, () => {});
    const { results } = await ensure(resolveTargets(registry, ['app-api']), sys, () => {});
    expect(started).toEqual(['app-api']);
    expect(results[0]!.already).toBe(true);
  });

  it('refuses to start on a port something else holds', async () => {
    const { registry, sys, started } = fakeSystem({ bootTicks: 1, squat: [listener(3120, 999)] });
    const { errors } = await ensure(resolveTargets(registry, ['app']), sys, () => {});
    expect(started).toEqual([]);
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringMatching(/app-api: port 3120 is held by node \(pid 999/),
      'app-web: not started, as a service it depends on failed',
    ]);
  });

  it('fails with the end of the log when a service exits', async () => {
    const { registry, sys } = fakeSystem({ bootTicks: 1, crash: ['app-api'] });
    const { errors } = await ensure(resolveTargets(registry, ['app-api']), sys, () => {});
    expect(errors[0]!.message).toMatch(/app-api: exited before it was ready[\s\S]*boom/);
  });
});

describe('restart --clean', () => {
  it('deletes the cache dirs only once the service has stopped', async () => {
    const { registry, sys, removed } = fakeSystem({ bootTicks: 1 });
    await ensure(resolveTargets(registry, ['app']), sys, () => {});
    await restart(resolveExact(registry, ['app']), sys, () => {}, { clean: true });
    expect(removed).toEqual([`${HOME}/code/app/.next`, `${HOME}/code/app/node_modules/.cache`]);
  });

  it('refuses when no named service has cache dirs', async () => {
    const { registry, sys, removed } = fakeSystem({ bootTicks: 1 });
    await expect(
      restart(resolveExact(registry, ['app-api']), sys, () => {}, { clean: true }),
    ).rejects.toThrow(/app-api: no cacheDirs/);
    expect(removed).toEqual([]);
  });

  it('leaves the caches alone on a plain restart', async () => {
    const { registry, sys, removed } = fakeSystem({ bootTicks: 1 });
    await restart(resolveExact(registry, ['app']), sys, () => {});
    expect(removed).toEqual([]);
  });
});
