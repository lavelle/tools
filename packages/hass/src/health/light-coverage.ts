import type { HAState } from '../ha-client.ts';
import type { ConfigFiles } from './home.ts';

/**
 * Works out which lights each automation can turn on and which it can turn
 * off, following every indirection an action can use to reach a bulb: Hue
 * room and zone groups, Hue scenes (which name a group, not lights), YAML
 * scenes, scripts, area and device targets, and `entity_id: all`.
 */

export type Direction = 'on' | 'off';

export interface Coverage {
  /** Aliases of automations that can turn the light on */
  on: Set<string>;
  /** Aliases of automations that can turn the light off */
  off: Set<string>;
}

/** The parts of the live system the analysis needs to resolve targets. */
export interface Resolver {
  states: Map<string, HAState>;
  entitiesInArea(areaId: string): string[];
  entitiesOnDevice(deviceId: string): string[];
}

export interface CoverageResult {
  coverage: Map<string, Coverage>;
  /** Aliases of automations skipped because they are disabled */
  disabled: string[];
}

type Node = Record<string, unknown>;

const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keys under which HA nests further actions. `conditions` and `if` hold
 *  conditions, so they are deliberately absent. */
const NESTED_KEYS = ['sequence', 'default', 'then', 'else', 'parallel', 'choose', 'repeat'];

const ENTITY_IN_TEMPLATE = /\b(?:light|scene|script)\.[a-z0-9_]+/g;

function asList(value: unknown): string[] {
  if (typeof value === 'string') {
    if (value.includes('{{') || value.includes('{%')) return value.match(ENTITY_IN_TEMPLATE) ?? [];
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) return value.flatMap(asList);
  return [];
}

function targetsOf(call: Node): { entities: string[]; areas: string[]; devices: string[] } {
  const target = isNode(call['target']) ? call['target'] : {};
  const data = isNode(call['data']) ? call['data'] : {};
  return {
    entities: [
      ...asList(target['entity_id']),
      ...asList(data['entity_id']),
      ...asList(call['entity_id']),
    ],
    areas: [...asList(target['area_id']), ...asList(data['area_id'])],
    devices: [...asList(target['device_id']), ...asList(data['device_id'])],
  };
}

export function analyseCoverage(config: ConfigFiles, home: Resolver): CoverageResult {
  const allLights = [...home.states.keys()].filter((id) => id.startsWith('light.'));

  /** Expand groups (Hue rooms, zones, HA light groups) to their member lights. */
  const expand = (ids: string[], seen = new Set<string>()): string[] => {
    const out: string[] = [];
    for (const id of ids) {
      if (id === 'all') {
        out.push(...expand(allLights, seen));
        continue;
      }
      if (!id.startsWith('light.') || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      const members = home.states.get(id)?.attributes['entity_id'];
      if (Array.isArray(members)) out.push(...expand(members.map(String), seen));
    }
    return out;
  };

  // scene.create builds a snapshot at run time. Restoring one puts lights back
  // the way they were, which is neither a deliberate on nor a deliberate off.
  const snapshotScenes = new Set<string>();
  const findSnapshots = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(findSnapshots);
    if (!isNode(value)) return;
    if (value['action'] === 'scene.create' || value['service'] === 'scene.create') {
      const data = isNode(value['data']) ? value['data'] : {};
      if (typeof data['scene_id'] === 'string') snapshotScenes.add(`scene.${data['scene_id']}`);
    }
    Object.values(value).forEach(findSnapshots);
  };
  findSnapshots(config.automations);
  findSnapshots(config.scripts);

  const yamlScenes = new Map<string, Node>();
  for (const scene of config.scenes) {
    if (isNode(scene) && typeof scene['id'] === 'string') yamlScenes.set(scene['id'], scene);
  }

  const hueGroupByName = new Map<string, string>();
  for (const [id, state] of home.states) {
    if (id.startsWith('light.') && Array.isArray(state.attributes['entity_id'])) {
      hueGroupByName.set(String(state.attributes['friendly_name']), id);
    }
  }

  const sceneEffects = (sceneId: string): Array<[string, Direction]> => {
    if (snapshotScenes.has(sceneId)) return [];
    const attrs = home.states.get(sceneId)?.attributes ?? {};

    const groupName = attrs['group_name'];
    if (typeof groupName === 'string') {
      const group = hueGroupByName.get(groupName);
      return group ? expand([group]).map((id) => [id, 'on']) : [];
    }

    const yaml = typeof attrs['id'] === 'string' ? yamlScenes.get(attrs['id']) : undefined;
    const entities = yaml && isNode(yaml['entities']) ? yaml['entities'] : {};
    return Object.entries(entities).flatMap(([entityId, spec]) => {
      const state = isNode(spec) ? spec['state'] : spec;
      const direction: Direction = state === 'off' ? 'off' : 'on';
      return expand([entityId]).map((id): [string, Direction] => [id, direction]);
    });
  };

  const coverage = new Map<string, Coverage>();
  const record = (lightId: string, direction: Direction, alias: string): void => {
    let entry = coverage.get(lightId);
    if (!entry) {
      entry = { on: new Set(), off: new Set() };
      coverage.set(lightId, entry);
    }
    entry[direction].add(alias);
  };

  const walk = (value: unknown, alias: string, scriptsSeen: Set<string>): void => {
    if (Array.isArray(value)) {
      value.forEach((v) => walk(v, alias, scriptsSeen));
      return;
    }
    if (!isNode(value) || value['enabled'] === false) return;

    const service = value['action'] ?? value['service'];
    if (typeof service === 'string') applyCall(service, value, alias, scriptsSeen);

    for (const key of NESTED_KEYS) {
      if (key in value) walk(value[key], alias, scriptsSeen);
    }
  };

  const runScript = (name: string, alias: string, scriptsSeen: Set<string>): void => {
    if (scriptsSeen.has(name)) return;
    scriptsSeen.add(name);
    const script = config.scripts[name];
    if (isNode(script)) walk(script['sequence'], alias, scriptsSeen);
  };

  const applyCall = (
    service: string,
    call: Node,
    alias: string,
    scriptsSeen: Set<string>,
  ): void => {
    const [domain, verb] = service.split('.');
    const { entities, areas, devices } = targetsOf(call);
    const targeted = [
      ...entities,
      ...areas.flatMap((a) => home.entitiesInArea(a)),
      ...devices.flatMap((d) => home.entitiesOnDevice(d)),
    ];

    if (domain === 'light' || domain === 'homeassistant') {
      const directions: Direction[] =
        verb === 'turn_on'
          ? ['on']
          : verb === 'turn_off'
            ? ['off']
            : verb === 'toggle'
              ? ['on', 'off']
              : [];
      // homeassistant.turn_on can also target scenes and scripts.
      if (domain === 'homeassistant' && verb === 'turn_on') {
        for (const id of targeted.filter((t) => t.startsWith('scene.'))) {
          for (const [light, dir] of sceneEffects(id)) record(light, dir, alias);
        }
      }
      for (const light of expand(targeted)) {
        for (const dir of directions) record(light, dir, alias);
      }
      return;
    }

    if (service === 'scene.turn_on' || service === 'hue.activate_scene') {
      for (const id of targeted.filter((t) => t.startsWith('scene.'))) {
        for (const [light, dir] of sceneEffects(id)) record(light, dir, alias);
      }
      return;
    }

    if (domain === 'script' && verb) {
      if (verb === 'turn_on' || verb === 'toggle') {
        for (const id of targeted.filter((t) => t.startsWith('script.'))) {
          runScript(id.slice('script.'.length), alias, scriptsSeen);
        }
      } else if (verb !== 'turn_off' && verb !== 'reload') {
        runScript(verb, alias, scriptsSeen);
      }
    }
  };

  // Automations switched off in the UI keep their config, so the live state is
  // the only place that records it.
  const liveOff = new Set<string>();
  for (const [id, state] of home.states) {
    if (id.startsWith('automation.') && state.state === 'off' && state.attributes['id']) {
      liveOff.add(String(state.attributes['id']));
    }
  }

  const disabled: string[] = [];
  for (const automation of config.automations) {
    if (!isNode(automation)) continue;
    const alias = String(automation['alias'] ?? automation['id'] ?? 'unnamed automation');
    if (automation['enabled'] === false || liveOff.has(String(automation['id']))) {
      disabled.push(alias);
      continue;
    }
    walk(automation['actions'] ?? automation['action'], alias, new Set());
  }

  return { coverage, disabled };
}
