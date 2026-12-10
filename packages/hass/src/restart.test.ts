import { describe, it, expect } from 'vitest';
import { restartBlockReason, unsavedEntries } from './restart.ts';
import { LAN_TIMEOUT_MS, SLOW_TIMEOUT_MS, requestTimeoutMs } from './network.ts';
import type { ConfigEntry } from './inspect.ts';

describe('restartBlockReason', () => {
  it('blocks the restart and stop services', () => {
    expect(restartBlockReason({ service: 'homeassistant.restart' })).toBeDefined();
    expect(restartBlockReason({ service: 'homeassistant.stop' })).toBeDefined();
    expect(restartBlockReason({ service: 'homeassistant.reload_all' })).toBeUndefined();
  });

  it('blocks restart endpoints over REST', () => {
    expect(restartBlockReason({ endpoint: '/api/services/homeassistant/restart' })).toBeDefined();
    expect(restartBlockReason({ endpoint: '/api/hassio/core/restart' })).toBeDefined();
    expect(restartBlockReason({ endpoint: '/api/hassio/host/reboot' })).toBeDefined();
    expect(restartBlockReason({ endpoint: '/api/hassio/core/logs?lines=5' })).toBeUndefined();
    expect(restartBlockReason({ endpoint: '/api/services/light/turn_on' })).toBeUndefined();
  });

  it('blocks restarts over the WebSocket API', () => {
    expect(
      restartBlockReason({
        wsType: 'call_service',
        wsParams: { domain: 'homeassistant', service: 'restart' },
      }),
    ).toBeDefined();
    expect(
      restartBlockReason({
        wsType: 'supervisor/api',
        wsParams: { endpoint: '/core/restart', method: 'post' },
      }),
    ).toBeDefined();
    expect(
      restartBlockReason({ wsType: 'supervisor/api', wsParams: { endpoint: '/addons' } }),
    ).toBeUndefined();
  });

  it('blocks the ha CLI restart commands', () => {
    expect(restartBlockReason({ supervisorArgs: ['core', 'restart'] })).toBeDefined();
    expect(restartBlockReason({ supervisorArgs: ['host', 'reboot'] })).toBeDefined();
    expect(restartBlockReason({ supervisorArgs: ['core', 'info'] })).toBeUndefined();
  });
});

describe('unsavedEntries', () => {
  const entry = (entry_id: string): ConfigEntry =>
    ({ entry_id, domain: 'roborock', title: 't', state: 'loaded' }) as ConfigEntry;

  it('returns running entries missing from disk', () => {
    const running = [entry('a'), entry('b')];
    expect(unsavedEntries(running, new Set(['a'])).map((e) => e.entry_id)).toEqual(['b']);
    expect(unsavedEntries(running, new Set(['a', 'b']))).toEqual([]);
  });
});

describe('requestTimeoutMs', () => {
  it('gives config flow steps and entry reloads the long deadline', () => {
    expect(requestTimeoutMs('POST', '/api/config/config_entries/flow/abc')).toBe(SLOW_TIMEOUT_MS);
    expect(requestTimeoutMs('POST', '/api/config/config_entries/entry/abc/reload')).toBe(
      SLOW_TIMEOUT_MS,
    );
  });

  it('gives Supervisor calls the long deadline', () => {
    expect(requestTimeoutMs('GET', '/api/hassio/core/logs?lines=5')).toBe(SLOW_TIMEOUT_MS);
  });

  it('keeps the LAN deadline for everything else', () => {
    expect(requestTimeoutMs('GET', '/api/config/config_entries/entry')).toBe(LAN_TIMEOUT_MS);
    expect(requestTimeoutMs('POST', '/api/services/light/turn_on')).toBe(LAN_TIMEOUT_MS);
  });
});
