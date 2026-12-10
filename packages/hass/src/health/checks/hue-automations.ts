import { fail, ok, warn, type Finding, type HealthSection } from '@lavelle/diag/healthcheck';
import { describeBulb, loadConfigFiles, loadHome } from '../home.ts';
import { analyseCoverage } from '../light-coverage.ts';

/**
 * A bulb no automation turns on is probably never on, and one no automation
 * turns off gets left burning. Reads the automations from configDir, the local
 * copy of HA's config directory, and uses live state only to resolve groups,
 * Hue scenes and automations switched off in the UI.
 */
export const hueAutomationsSection: HealthSection = {
  name: 'hue-automations',
  title: 'Hue bulb automation coverage',
  async run(): Promise<Finding[]> {
    const [home, config] = await Promise.all([loadHome(), loadConfigFiles()]);
    if (!config) {
      return [
        warn(
          'Skipped: no local copy of the HA config to read automations from',
          undefined,
          'Set configDir in the settings file to the directory holding automations.yaml',
        ),
      ];
    }
    const { coverage, disabled } = analyseCoverage(config, home);

    const findings: Finding[] = [];
    let covered = 0;

    for (const bulb of home.bulbs) {
      const entry = coverage.get(bulb.entityId);
      const on = [...(entry?.on ?? [])];
      const off = [...(entry?.off ?? [])];

      if (on.length > 0 && off.length > 0) {
        covered++;
        continue;
      }
      if (on.length === 0 && off.length === 0) {
        findings.push(fail(`${describeBulb(bulb)} has no automation`, bulb.entityId));
        continue;
      }
      const missing = on.length === 0 ? 'on' : 'off';
      const present = on.length === 0 ? off : on;
      findings.push(
        warn(
          `${describeBulb(bulb)} is never turned ${missing} by an automation`,
          `${bulb.entityId}, turned ${missing === 'on' ? 'off' : 'on'} by: ${present.join('; ')}`,
        ),
      );
    }

    findings.unshift(
      ok(
        `${covered} of ${home.bulbs.length} Hue bulbs are turned both on and off by an automation`,
      ),
    );
    if (disabled.length > 0) {
      findings.push(
        ok(`${disabled.length} disabled automations ignored`, disabled.sort().join('\n')),
      );
    }
    return findings;
  },
};
