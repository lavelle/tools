import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getBlindEntityId, getBlindNamesForTarget, tiltClosed, tiltOpen } from './blinds.ts';
import { getLightEntityId, getLightNamesForTarget } from './lights.ts';
import { DEFAULT_RADIO, getSpeakerEntityId, loadSonosConfig } from './sonos.ts';
import {
  connection,
  resolveEntity,
  settingsPath,
  sshTarget,
  useSettings,
  type Settings,
} from './settings.ts';

const home: Settings = {
  aliases: {
    lights: { 'living-room': 'light.living_room_2', porch: 'light.front_porch' },
    lightGroups: { outside: ['porch'] },
    blinds: { office: 'cover.office_blind_front', gym: 'cover.gym_front' },
    speakers: { living: 'media_player.living_room' },
  },
  blinds: { tiltOpen: 40 },
  sonos: {
    playlists: { focus: 'https://open.spotify.com/playlist/x' },
    radio: { fip: 'x://mine' },
  },
};

beforeEach(() => useSettings(home));

describe('resolveEntity', () => {
  it('prefers an alias, then an entity ID as given, then domain.name', () => {
    expect(resolveEntity('light', 'hall', { hall: 'light.hallway_group' })).toBe(
      'light.hallway_group',
    );
    expect(resolveEntity('light', 'light.anything')).toBe('light.anything');
    expect(resolveEntity('light', 'Music-Room')).toBe('light.music_room');
  });
});

describe('lights', () => {
  it('resolves aliases and falls back to the entity naming', () => {
    expect(getLightEntityId('living-room')).toBe('light.living_room_2');
    expect(getLightEntityId('kitchen')).toBe('light.kitchen');
  });

  it('expands all and groups', () => {
    expect(getLightNamesForTarget('all')).toEqual(['living-room', 'porch']);
    expect(getLightNamesForTarget('outside')).toEqual(['porch']);
    expect(getLightNamesForTarget('kitchen')).toEqual(['kitchen']);
  });

  it('explains that all needs aliases', () => {
    useSettings({});
    expect(() => getLightNamesForTarget('all')).toThrow('aliases.lights');
  });
});

describe('blinds', () => {
  it('resolves aliases, all, and the tilt positions', () => {
    expect(getBlindEntityId('office')).toBe('cover.office_blind_front');
    expect(getBlindNamesForTarget('all')).toEqual(['office', 'gym']);
    expect(tiltOpen()).toBe(40);
    expect(tiltClosed()).toBe(100);
  });
});

describe('sonos', () => {
  it('resolves speakers, case-insensitively', () => {
    expect(getSpeakerEntityId('Living')).toBe('media_player.living_room');
    expect(getSpeakerEntityId('kitchen')).toBe('media_player.kitchen');
  });

  it('lays configured stations over the defaults', () => {
    const sonos = loadSonosConfig();
    expect(sonos.playlists).toEqual({ focus: 'https://open.spotify.com/playlist/x' });
    expect(sonos.radio['fip']).toBe('x://mine');
    expect(sonos.radio['6music']).toBe(DEFAULT_RADIO['6music']);
  });
});

describe('connection', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hass-settings-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('takes HASS_SERVER and HASS_TOKEN over the file, and trims a trailing slash', () => {
    expect(
      connection(
        { server: 'http://a', token: 't' },
        { HASS_SERVER: 'http://b:8123/', HASS_TOKEN: 'u' },
      ),
    ).toEqual({ server: 'http://b:8123', token: 'u' });
  });

  it('reads the token from tokenFile', () => {
    const file = join(dir, 'token');
    writeFileSync(file, 'secret\n');
    expect(connection({ server: 'http://a', tokenFile: file }, {}).token).toBe('secret');
  });

  it('says how to configure it when nothing is set', () => {
    expect(() => connection({}, {})).toThrow('HASS_SERVER and HASS_TOKEN');
  });
});

describe('sshTarget', () => {
  it('defaults the port and explains a missing host', () => {
    expect(sshTarget({ ssh: { host: 'root@ha.local' } })).toEqual({
      host: 'root@ha.local',
      port: 22,
    });
    expect(() => sshTarget({})).toThrow('SSH add-on');
  });
});

describe('settingsPath', () => {
  it('uses HASS_CONFIG, then XDG_CONFIG_HOME, then ~/.config', () => {
    expect(settingsPath({ HASS_CONFIG: '~/h.yaml' }, '/h')).toBe('/h/h.yaml');
    expect(settingsPath({ XDG_CONFIG_HOME: '/x' }, '/h')).toBe('/x/hass/hass.config.yaml');
    expect(settingsPath({}, '/h')).toBe('/h/.config/hass/hass.config.yaml');
  });
});
