import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { apiCall, getHAConfig, type HAState, type HomeAssistantConfig } from '../ha-client.ts';
import { listAreas, listDevices, listEntitiesRegistry, type Device } from '../registry.ts';
import { expandHome, settings } from '../settings.ts';

/** Hue reports rooms and zones as devices with these models. */
const HUE_GROUP_MODELS = new Set(['Room', 'Zone']);

export interface HueBulb {
  entityId: string;
  name: string;
  model: string | null;
  area: string | null;
  state: HAState;
}

/**
 * Everything the checks need from the live system, fetched once per run.
 * Checks share it through loadHome() so a suite of N checks does not make N
 * round trips for the same states and registries.
 */
export interface Home {
  config: HomeAssistantConfig;
  states: Map<string, HAState>;
  bulbs: HueBulb[];
  entitiesInArea(areaId: string): string[];
  entitiesOnDevice(deviceId: string): string[];
}

let cached: Promise<Home> | undefined;

export function loadHome(): Promise<Home> {
  cached ??= fetchHome();
  return cached;
}

async function fetchHome(): Promise<Home> {
  const config = getHAConfig();
  const [stateList, entries, devices, areas] = await Promise.all([
    apiCall(config, 'GET', '/api/states') as Promise<HAState[]>,
    listEntitiesRegistry(config),
    listDevices(config),
    listAreas(config),
  ]);

  const states = new Map(stateList.map((s) => [s.entity_id, s]));
  const deviceById = new Map<string, Device>(devices.map((d) => [d.id, d]));
  const areaName = new Map(areas.map((a) => [a.area_id, a.name]));
  const entryById = new Map(entries.map((e) => [e.entity_id, e]));

  const areaOf = (entityId: string): string | null => {
    const entry = entryById.get(entityId);
    if (!entry) return null;
    return (
      entry.area_id ?? (entry.device_id ? deviceById.get(entry.device_id)?.area_id : null) ?? null
    );
  };

  const bulbs: HueBulb[] = [];
  for (const entry of entries) {
    if (entry.platform !== 'hue' || !entry.entity_id.startsWith('light.')) continue;
    if (entry.disabled_by) continue;
    const state = states.get(entry.entity_id);
    if (!state) continue;

    const device = entry.device_id ? deviceById.get(entry.device_id) : undefined;
    // An unavailable group loses its is_hue_group attribute, so the device
    // model is the reliable signal and the attribute only a backup.
    if (state.attributes['is_hue_group'] === true) continue;
    if (device?.model && HUE_GROUP_MODELS.has(device.model)) continue;

    const area = areaOf(entry.entity_id);
    bulbs.push({
      entityId: entry.entity_id,
      name: String(
        state.attributes['friendly_name'] ??
          device?.name_by_user ??
          device?.name ??
          entry.entity_id,
      ).trim(),
      model: device?.model ?? null,
      area: area ? (areaName.get(area) ?? area) : null,
      state,
    });
  }
  bulbs.sort((a, b) => a.name.localeCompare(b.name));

  return {
    config,
    states,
    bulbs,
    entitiesInArea: (areaId) =>
      entries.filter((e) => areaOf(e.entity_id) === areaId).map((e) => e.entity_id),
    entitiesOnDevice: (deviceId) =>
      entries.filter((e) => e.device_id === deviceId).map((e) => e.entity_id),
  };
}

export interface ConfigFiles {
  automations: unknown[];
  scripts: Record<string, unknown>;
  scenes: unknown[];
}

async function readYaml(dir: string, name: string): Promise<unknown> {
  const text = await readFile(join(dir, name), 'utf-8');
  return parse(text, { logLevel: 'error' }) as unknown;
}

/**
 * Reads automations, scripts and scenes from the local copy of HA's config
 * directory (configDir in the settings), or null when none is set.
 */
export async function loadConfigFiles(): Promise<ConfigFiles | null> {
  const dir = settings().configDir;
  if (!dir) return null;
  const root = expandHome(dir);
  const [automations, scripts, scenes] = await Promise.all([
    readYaml(root, 'automations.yaml'),
    readYaml(root, 'scripts.yaml'),
    readYaml(root, 'scenes.yaml'),
  ]);
  return {
    automations: Array.isArray(automations) ? automations : [],
    scripts: scripts && typeof scripts === 'object' ? (scripts as Record<string, unknown>) : {},
    scenes: Array.isArray(scenes) ? scenes : [],
  };
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function describeBulb(bulb: HueBulb): string {
  const extras = [bulb.model, bulb.area].filter(Boolean).join(', ');
  return extras ? `${bulb.name} (${extras})` : bulb.name;
}
