import { fail, ok, type Finding, type HealthSection } from '@lavelle/diag/healthcheck';
import { getHAConfig } from '../../ha-client.ts';
import { findUnsavedEntries } from '../../restart.ts';

/**
 * A config entry HA holds in memory but never wrote to core.config_entries is
 * deleted, with its devices and entities, at the next restart. That happens
 * when a config flow's request is cancelled mid-setup (see restart.ts).
 */
export const configEntriesSection: HealthSection = {
  name: 'config-entries',
  title: 'Integrations saved to disk',
  async run(): Promise<Finding[]> {
    try {
      const unsaved = await findUnsavedEntries(getHAConfig());
      if (unsaved.length === 0) return [ok('Every config entry is saved to core.config_entries')];
      return unsaved.map((e) =>
        fail(
          `${e.domain}: ${e.title} exists only in memory; a restart would delete it`,
          e.entry_id,
          `hass integration save ${e.entry_id}`,
        ),
      );
    } catch (err) {
      return [fail('Could not compare config entries with disk', String(err))];
    }
  },
};
