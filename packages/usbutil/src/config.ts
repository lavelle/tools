import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import type { UsbDeviceMapping } from './types.ts';

export type { UsbDeviceMapping } from './types.ts';

/** $USBUTIL_CONFIG, else usbutil.config.ts or .js in ~/.config/usbutil. */
export function configCandidates(env = process.env, home = homedir()): string[] {
  if (env.USBUTIL_CONFIG) {
    const p = env.USBUTIL_CONFIG;
    return [p.startsWith('~/') ? resolve(home, p.slice(2)) : p];
  }
  const dir = join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'usbutil');
  return ['usbutil.config.ts', 'usbutil.config.js', 'usbutil.config.mjs'].map((n) => join(dir, n));
}

/** The types module a config imports, from source or from dist/. */
function typesModule(): string {
  for (const name of ['./types.ts', './types.ts']) {
    const file = fileURLToPath(new URL(name, import.meta.url));
    if (existsSync(file)) return file;
  }
  return fileURLToPath(import.meta.url);
}

/** The registered devices, or none when there is no config (as in the tests). */
async function loadDevices(): Promise<UsbDeviceMapping[]> {
  const file = configCandidates().find((f) => existsSync(f));
  if (!file) return [];
  const jiti = createJiti(import.meta.url, {
    alias: { '@lavelle/usbutil': typesModule() },
    moduleCache: false,
  });
  const mod = (await jiti.import(file)) as { default?: { devices?: UsbDeviceMapping[] } };
  if (!Array.isArray(mod.default?.devices)) {
    throw new Error(`${file} must default-export a config with a "devices" array.`);
  }
  return mod.default.devices;
}

export const devices: readonly UsbDeviceMapping[] = await loadDevices();
export const configPath = configCandidates()[0]!;

/** Find a device mapping by name (case-insensitive). */
export function findDeviceByName(name: string): UsbDeviceMapping | undefined {
  return devices.find((d) => d.name.toLowerCase() === name.toLowerCase());
}
