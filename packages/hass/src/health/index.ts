import type { HealthSection } from '@lavelle/diag/healthcheck';
import { hueAutomationsSection } from './checks/hue-automations.ts';
import { hueReachabilitySection } from './checks/hue-reachability.ts';
import { configEntriesSection } from './checks/config-entries.ts';

/**
 * Registry of Home Assistant health checks, run in order by `hass healthcheck`.
 * To add one, create a module under checks/ exporting a HealthSection and add
 * it here. Checks that need live data should get it from loadHome() in
 * home.ts, which fetches states and registries once per run.
 */
export const sections: HealthSection[] = [
  configEntriesSection,
  hueReachabilitySection,
  hueAutomationsSection,
];

export const sectionNames = sections.map((s) => s.name);
