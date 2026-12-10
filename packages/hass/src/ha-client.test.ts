import { describe, it, expect, vi, beforeEach } from 'vitest';
import { apiCall, resolveKnownEntity, type HomeAssistantConfig } from './ha-client.ts';

vi.mock('dns/promises', () => ({
  lookup: vi.fn().mockResolvedValue({ address: '192.0.2.10', family: 4 }),
}));

const mockConfig: HomeAssistantConfig = {
  server: 'http://homeassistant.local:8123',
  token: 'test-token-123',
};

describe('apiCall', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('makes GET request with correct headers', async () => {
    const mockResponse = {
      ok: true,
      json: (): Promise<[{ entity_id: string }]> => Promise.resolve([{ entity_id: 'light.test' }]),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

    await apiCall(mockConfig, 'GET', '/api/states');

    expect(fetch).toHaveBeenCalledWith('http://192.0.2.10:8123/api/states', {
      signal: expect.any(AbortSignal),
      method: 'GET',
      headers: {
        Authorization: 'Bearer test-token-123',
        'Content-Type': 'application/json',
      },
    });
  });

  it('makes POST request with body', async () => {
    const mockResponse = {
      ok: true,
      json: (): Promise<Record<string, never>> => Promise.resolve({}),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

    await apiCall(mockConfig, 'POST', '/api/services/light/turn_on', {
      entity_id: 'light.office',
    });

    expect(fetch).toHaveBeenCalledWith('http://192.0.2.10:8123/api/services/light/turn_on', {
      signal: expect.any(AbortSignal),
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token-123',
        'Content-Type': 'application/json',
      },
      body: '{"entity_id":"light.office"}',
    });
  });

  it('throws on non-ok response', async () => {
    const mockResponse = {
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      text: (): Promise<string> => Promise.resolve('Invalid token'),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

    await expect(apiCall(mockConfig, 'GET', '/api/states')).rejects.toThrow(
      'API call failed: 401 Unauthorized',
    );
  });

  it('omits body for GET requests', async () => {
    const mockResponse = {
      ok: true,
      json: (): Promise<Record<string, never>> => Promise.resolve({}),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

    await apiCall(mockConfig, 'GET', '/api/states');

    const callArgs = vi.mocked(fetch).mock.calls[0][1]!;
    expect(callArgs.body).toBeUndefined();
  });

  it('returns plain text from endpoints that do not answer in JSON', async () => {
    const mockResponse = {
      ok: true,
      headers: new Headers({ 'content-type': 'text/plain; charset=utf-8' }),
      text: (): Promise<string> => Promise.resolve('on'),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(mockResponse as Response);

    expect(await apiCall(mockConfig, 'POST', '/api/template', { template: '{{ 1 }}' })).toBe('on');
  });
});

describe('resolveKnownEntity', () => {
  const aliases = { kitchen: 'light.kitchen_group' };
  const respond = (status: number): void => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: status === 200,
      status,
      statusText: status === 404 ? 'Not Found' : 'OK',
      json: () => Promise.resolve({}),
      text: () => Promise.resolve(''),
    } as Response);
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an alias without asking HA', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      resolveKnownEntity(mockConfig, 'light', 'light', 'kitchen', aliases),
    ).resolves.toBe('light.kitchen_group');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('accepts a name with no alias when HA has the entity', async () => {
    respond(200);
    await expect(
      resolveKnownEntity(mockConfig, 'light', 'light', 'music-room', aliases),
    ).resolves.toBe('light.music_room');
  });

  it('rejects a name HA does not know, listing the aliases', async () => {
    respond(404);
    await expect(
      resolveKnownEntity(mockConfig, 'light', 'light', 'nosuchroom', aliases),
    ).rejects.toThrow(
      "Unknown light 'nosuchroom': it has no alias and light.nosuchroom does not exist. Aliases: kitchen.",
    );
  });
});
