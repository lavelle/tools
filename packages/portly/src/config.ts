import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import JSON5 from 'json5';
import { expandHome, RegistryError, type RegistryConfig } from './registry.ts';

export interface PortlyConfig {
  /** Services by group. A service is named `<group>-<key>`, e.g. `shop-web`. */
  groups: RegistryConfig;
  /**
   * The dashboard, which the daemon runs and keeps running. Default port 3010.
   * Set to false to leave it out.
   */
  dashboard?: { port?: number } | false;
  /**
   * '3AP0' enforces a port scheme: every port is 3AP0, where A is the app (one
   * group per hundred) and P the process within it, so the port alone says which
   * app a server belongs to. Off by default.
   */
  portScheme?: '3AP0' | false;
}

/** Identity function that gives a config file its types. */
export function defineConfig(config: PortlyConfig): PortlyConfig {
  return config;
}

export const DEFAULT_DASHBOARD_PORT = 3010;

const NAMES = ['portly.config.ts', 'portly.config.mts', 'portly.config.js', 'portly.config.mjs'];
const JSON_NAMES = ['portly.config.json', 'portly.config.json5'];

/** Where portly looks for its config, in order. */
export function configCandidates(env = process.env, home = homedir()): string[] {
  if (env.PORTLY_CONFIG) return [expandHome(env.PORTLY_CONFIG, home)];
  const dir = join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'portly');
  return [...NAMES, ...JSON_NAMES].map((name) => join(dir, name));
}

/** This module's file: src/config.ts from source, dist/config.js once built. */
function selfModule(): string {
  for (const name of ['./config.ts', './config.js']) {
    const file = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(file)) return file;
  }
  return fileURLToPath(import.meta.url);
}

export async function loadConfig(
  env = process.env,
  home = homedir(),
): Promise<{ config: PortlyConfig; file: string }> {
  const candidates = configCandidates(env, home);
  const file = candidates.find((f) => existsSync(f));
  if (!file) {
    throw new RegistryError(
      `No portly config found. Create ${candidates[0]}; see portly init for an example.`,
    );
  }
  let loaded: unknown;
  if (/\.json5?$/.test(file)) {
    loaded = JSON5.parse(readFileSync(file, 'utf8'));
  } else {
    // jiti loads a TypeScript config without a build step. The alias lets the
    // file import defineConfig from 'portly' even though the package is not
    // installed beside it.
    const jiti = createJiti(import.meta.url, {
      alias: { '@lavelle/portly': selfModule() },
      moduleCache: false,
    });
    const mod = (await jiti.import(file)) as { default?: unknown; config?: unknown };
    loaded = mod.default ?? mod.config;
  }
  if (!loaded || typeof loaded !== 'object' || !('groups' in loaded)) {
    throw new RegistryError(`${file} must export a config with a "groups" object.`);
  }
  return { config: loaded as PortlyConfig, file };
}

/** The registry the config describes, plus the dashboard as group "portly". */
export function registryConfig(config: PortlyConfig): RegistryConfig {
  if ('portly' in config.groups) {
    throw new RegistryError('The group name "portly" is reserved for the dashboard.');
  }
  if (config.dashboard === false) return config.groups;
  return {
    portly: {
      name: 'portly',
      services: {
        dashboard: {
          description: 'Every service, with start and stop',
          dir: '~',
          command: 'portly dashboard',
          port: config.dashboard?.port ?? DEFAULT_DASHBOARD_PORT,
          autostart: true,
        },
      },
    },
    ...config.groups,
  };
}
