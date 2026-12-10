import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import type { MacpermsConfig } from './config.ts';

/** $MACPERMS_CONFIG, else macperms.config.ts or .js in ~/.config/macperms. */
export function configCandidates(env = process.env, home = homedir()): string[] {
  if (env.MACPERMS_CONFIG) {
    const p = env.MACPERMS_CONFIG;
    return [p.startsWith('~/') ? resolve(home, p.slice(2)) : p];
  }
  const dir = join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'macperms');
  return ['macperms.config.ts', 'macperms.config.js', 'macperms.config.mjs'].map((n) =>
    join(dir, n),
  );
}

/** This package's config module, from source or from dist/. */
function selfModule(): string {
  for (const name of ['./config.ts', './config.js']) {
    const file = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(file)) return file;
  }
  return fileURLToPath(import.meta.url);
}

export async function loadConfig(): Promise<MacpermsConfig> {
  const candidates = configCandidates();
  const file = candidates.find((f) => existsSync(f));
  if (!file) {
    throw new Error(
      `No macperms config found. Create ${candidates[0]}; run macperms init for an example.`,
    );
  }
  const jiti = createJiti(import.meta.url, {
    alias: { '@lavelle/macperms': selfModule() },
    moduleCache: false,
  });
  const mod = (await jiti.import(file)) as { default?: MacpermsConfig };
  if (!mod.default?.notifs || !mod.default.startup) {
    throw new Error(`${file} must default-export a config with "notifs" and "startup".`);
  }
  return mod.default;
}
