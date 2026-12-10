import { describe, expect, it } from 'vitest';
import type { HAState } from '../ha-client.ts';
import { analyseCoverage, type Resolver } from './light-coverage.ts';
import type { ConfigFiles } from './home.ts';

function state(entity_id: string, attributes: Record<string, unknown> = {}, s = 'on'): HAState {
  return { entity_id, state: s, attributes, last_changed: '', last_updated: '' };
}

const home: Resolver = {
  states: new Map(
    [
      state('light.spot_1'),
      state('light.spot_2'),
      state('light.lamp'),
      state('light.office', {
        entity_id: ['light.spot_1', 'light.spot_2'],
        friendly_name: 'Office',
      }),
      state('scene.office_bright', { group_name: 'Office', group_type: 'room' }),
      state('scene.lamp_off', { id: 'lamp_off', entity_id: ['light.lamp'] }),
      state('automation.disabled_in_ui', { id: '3' }, 'off'),
    ].map((s) => [s.entity_id, s]),
  ),
  entitiesInArea: (area) => (area === 'study' ? ['light.lamp'] : []),
  entitiesOnDevice: () => [],
};

function config(automations: unknown[], extra: Partial<ConfigFiles> = {}): ConfigFiles {
  return { automations, scripts: {}, scenes: [], ...extra };
}

function directions(cfg: ConfigFiles, light: string): { on: string[]; off: string[] } {
  const entry = analyseCoverage(cfg, home).coverage.get(light);
  return { on: [...(entry?.on ?? [])], off: [...(entry?.off ?? [])] };
}

describe('analyseCoverage', () => {
  it('expands a Hue room group to its member bulbs', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'On',
        actions: [{ action: 'light.turn_on', target: { entity_id: 'light.office' } }],
      },
    ]);
    expect(directions(cfg, 'light.spot_2').on).toEqual(['On']);
  });

  it('resolves a Hue scene through its group name', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'Scene',
        actions: [{ action: 'hue.activate_scene', target: { entity_id: 'scene.office_bright' } }],
      },
    ]);
    expect(directions(cfg, 'light.spot_1').on).toEqual(['Scene']);
  });

  it('reads the light state a YAML scene sets', () => {
    const cfg = config(
      [
        {
          id: '1',
          alias: 'Off scene',
          actions: [{ action: 'scene.turn_on', target: { entity_id: 'scene.lamp_off' } }],
        },
      ],
      { scenes: [{ id: 'lamp_off', entities: { 'light.lamp': { state: 'off' } } }] },
    );
    expect(directions(cfg, 'light.lamp')).toEqual({ on: [], off: ['Off scene'] });
  });

  it('follows nested choose branches into scripts', () => {
    const cfg = config(
      [
        {
          id: '1',
          alias: 'Chooser',
          actions: [{ choose: [{ conditions: [], sequence: [{ action: 'script.lamp_on' }] }] }],
        },
      ],
      {
        scripts: {
          lamp_on: { sequence: [{ action: 'light.turn_on', target: { area_id: 'study' } }] },
        },
      },
    );
    expect(directions(cfg, 'light.lamp').on).toEqual(['Chooser']);
  });

  it('counts entity_id: all as turning every light off', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'Night',
        actions: [{ action: 'light.turn_off', target: { entity_id: 'all' } }],
      },
    ]);
    expect(directions(cfg, 'light.lamp').off).toEqual(['Night']);
  });

  it('treats toggle as both directions', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'Toggle',
        actions: [{ action: 'light.toggle', target: { entity_id: 'light.lamp' } }],
      },
    ]);
    expect(directions(cfg, 'light.lamp')).toEqual({ on: ['Toggle'], off: ['Toggle'] });
  });

  it('ignores restoring a snapshot taken with scene.create', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'Snapshot',
        actions: [
          {
            action: 'scene.create',
            data: { scene_id: 'office_bright', snapshot_entities: ['light.office'] },
          },
          { action: 'scene.turn_on', target: { entity_id: 'scene.office_bright' } },
        ],
      },
    ]);
    expect(directions(cfg, 'light.spot_1').on).toEqual([]);
  });

  it('skips automations disabled in config or in the UI, and disabled actions', () => {
    const turnOn = { action: 'light.turn_on', target: { entity_id: 'light.lamp' } };
    const cfg = config([
      { id: '2', alias: 'Config off', enabled: false, actions: [turnOn] },
      { id: '3', alias: 'UI off', actions: [turnOn] },
      { id: '4', alias: 'Action off', actions: [{ ...turnOn, enabled: false }] },
    ]);
    const result = analyseCoverage(cfg, home);
    expect(result.coverage.get('light.lamp')).toBeUndefined();
    expect(result.disabled).toEqual(['Config off', 'UI off']);
  });

  it('pulls light ids out of templated targets', () => {
    const cfg = config([
      {
        id: '1',
        alias: 'Template',
        actions: [
          {
            action: 'light.turn_on',
            target: { entity_id: "{{ 'light.lamp' if x else 'light.spot_1' }}" },
          },
        ],
      },
    ]);
    expect(directions(cfg, 'light.lamp').on).toEqual(['Template']);
    expect(directions(cfg, 'light.spot_1').on).toEqual(['Template']);
  });
});
