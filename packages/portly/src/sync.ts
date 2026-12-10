import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { composeYaml } from './compose.ts';
import type { PortlyPaths } from './paths.ts';
import type { Registry } from './registry.ts';

/** Write the process-compose config if it differs. True when it changed. */
export async function syncComposeFile(registry: Registry, paths: PortlyPaths): Promise<boolean> {
  const yaml = composeYaml(registry, paths);
  const current = await readFile(paths.composeFile, 'utf-8').catch(() => null);
  if (current === yaml) return false;
  await mkdir(paths.stateDir, { recursive: true });
  await mkdir(paths.logDir, { recursive: true });
  await writeFile(paths.composeFile, yaml);
  return true;
}
