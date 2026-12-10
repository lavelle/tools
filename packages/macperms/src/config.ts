import type { NotifsConfig } from './notifs/ncprefs.ts';
import type { StartupConfig } from './startup/types.ts';

export interface MacpermsConfig {
  notifs: NotifsConfig;
  startup: StartupConfig;
}

export type { NotifsConfig, StartupConfig };

/** Identity function that gives a config file its types. */
export function defineConfig(config: MacpermsConfig): MacpermsConfig {
  return config;
}
