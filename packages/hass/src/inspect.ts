import chalk from 'chalk';
import { apiCall, type HomeAssistantConfig } from './ha-client.ts';
import { writeJson } from './core.ts';

export interface HistoryEntry {
  state: string;
  last_changed: string;
}

/**
 * State changes per entity between two times. HA's history endpoint returns
 * only one day after the start unless end_time is given, which is easy to
 * miss when calling it through `hass api`.
 */
export async function fetchHistory(
  config: HomeAssistantConfig,
  entityIds: string[],
  start: Date,
  end: Date = new Date(),
): Promise<Map<string, HistoryEntry[]>> {
  const params = new URLSearchParams({
    filter_entity_id: entityIds.join(','),
    end_time: end.toISOString(),
    minimal_response: '',
    no_attributes: '',
  });
  const result = (await apiCall(
    config,
    'GET',
    `/api/history/period/${start.toISOString()}?${params.toString()}`,
  )) as HistoryEntry[][];

  // minimal_response drops entity_id from every entry but the first of each list.
  const byEntity = new Map<string, HistoryEntry[]>();
  for (const list of result) {
    const first = list[0] as (HistoryEntry & { entity_id?: string }) | undefined;
    if (first?.entity_id) byEntity.set(first.entity_id, list);
  }
  return byEntity;
}

export async function printHistory(
  config: HomeAssistantConfig,
  entityIds: string[],
  hours: number,
  json: boolean,
): Promise<void> {
  const start = new Date(Date.now() - hours * 3_600_000);
  const history = await fetchHistory(config, entityIds, start);
  if (json) {
    await writeJson(Object.fromEntries(history));
    return;
  }
  for (const id of entityIds) {
    console.log(chalk.bold(id));
    const entries = history.get(id) ?? [];
    if (entries.length === 0) console.log(chalk.gray('  no history in this window'));
    for (const e of entries) {
      const when = new Date(e.last_changed).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'medium',
      });
      console.log(`  ${when.padEnd(26)} ${e.state}`);
    }
  }
}

export interface ConfigEntry {
  entry_id: string;
  domain: string;
  title: string;
  state: string;
}

export async function listConfigEntries(
  config: HomeAssistantConfig,
  domain?: string,
): Promise<ConfigEntry[]> {
  const entries = (await apiCall(
    config,
    'GET',
    '/api/config/config_entries/entry',
  )) as ConfigEntry[];
  return domain ? entries.filter((e) => e.domain === domain) : entries;
}

/**
 * Reload every config entry for a domain (e.g. 'hue'), or one entry by id.
 * Integrations build some attributes, such as a Hue group's member list, only
 * when they load, so a reload is how those pick up an entity rename.
 */
export async function reloadIntegration(
  config: HomeAssistantConfig,
  target: string,
): Promise<void> {
  const all = await listConfigEntries(config);
  const matches = all.filter((e) => e.domain === target || e.entry_id === target);
  if (matches.length === 0) {
    throw new Error(`No integration matches "${target}". See: hass integration list`);
  }
  for (const entry of matches) {
    await apiCall(config, 'POST', `/api/config/config_entries/entry/${entry.entry_id}/reload`);
    console.log(chalk.green(`Reloaded ${entry.domain}: ${entry.title} (${entry.entry_id})`));
  }
}
