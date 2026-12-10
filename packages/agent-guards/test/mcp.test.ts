import { describe, expect, it } from 'vitest';

import {
  claudeAddArgs,
  claudeEntry,
  defaultConfigPath,
  mergeOpencodeConfig,
  parseConfig,
  sameEntry,
  type McpServer,
} from '../src/mcp/core.ts';

const remote: McpServer = { name: 'linear', type: 'remote', url: 'https://mcp.linear.app/mcp' };
const local: McpServer = {
  name: 'devtools',
  type: 'local',
  command: ['chrome-devtools-mcp', '--autoConnect'],
  env: { DEBUG: '1' },
};

describe('parseConfig', () => {
  it('reads JSON5 with comments and trailing commas', () => {
    const config = parseConfig(`{
      // a comment
      servers: [{ name: "linear", type: "remote", url: "https://mcp.linear.app/mcp" },],
    }`);
    expect(config.servers).toEqual([remote]);
    expect(config.claudeConfigDirs).toEqual([]);
  });

  it('rejects a server listed twice', () => {
    expect(() =>
      parseConfig(JSON.stringify({ servers: [remote, { ...remote, url: 'https://x.dev' }] })),
    ).toThrow('listed twice');
  });

  it('rejects a local server with no command', () => {
    expect(() =>
      parseConfig(JSON.stringify({ servers: [{ name: 'x', type: 'local', command: [] }] })),
    ).toThrow();
  });
});

describe('defaultConfigPath', () => {
  it('uses AGENT_MCP_CONFIG, then XDG_CONFIG_HOME, then ~/.config', () => {
    expect(defaultConfigPath({ AGENT_MCP_CONFIG: '~/m.json' }, '/h')).toBe('/h/m.json');
    expect(defaultConfigPath({ XDG_CONFIG_HOME: '/x' }, '/h')).toBe(
      '/x/agent-mcp/agent-mcp.config.json',
    );
    expect(defaultConfigPath({}, '/h')).toBe('/h/.config/agent-mcp/agent-mcp.config.json');
  });
});

describe('Claude Code', () => {
  it('builds the entry claude mcp add writes', () => {
    expect(claudeEntry(remote)).toEqual({ type: 'http', url: remote.url });
    expect(claudeEntry(local)).toEqual({
      type: 'stdio',
      command: 'chrome-devtools-mcp',
      args: ['--autoConnect'],
      env: { DEBUG: '1' },
    });
  });

  it('puts env flags after the name, where the variadic -e cannot swallow it', () => {
    expect(claudeAddArgs(local)).toEqual([
      'mcp',
      'add',
      '--transport',
      'stdio',
      '--scope',
      'user',
      'devtools',
      '-e',
      'DEBUG=1',
      '--',
      'chrome-devtools-mcp',
      '--autoConnect',
    ]);
  });

  it('compares entries regardless of key order', () => {
    expect(sameEntry({ url: 'u', type: 'http' }, { type: 'http', url: 'u' })).toBe(true);
    expect(sameEntry({ type: 'http', url: 'u' }, { type: 'http', url: 'v' })).toBe(false);
  });
});

describe('mergeOpencodeConfig', () => {
  it('sets listed servers and keeps everything else', () => {
    const current = {
      theme: 'dark',
      mcp: { timeout: 5000, servers: { mine: { type: 'remote', url: 'https://mine.dev' } } },
    };
    const { config, changed } = mergeOpencodeConfig(current, [
      { ...remote, headers: { Authorization: 'Bearer {env:T}' }, oauth: true },
      local,
    ]);
    expect(changed).toEqual(['linear', 'devtools']);
    expect(config).toEqual({
      theme: 'dark',
      mcp: {
        timeout: 5000,
        servers: {
          mine: { type: 'remote', url: 'https://mine.dev' },
          linear: {
            type: 'remote',
            url: remote.url,
            headers: { Authorization: 'Bearer {env:T}' },
            oauth: {},
          },
          devtools: {
            type: 'local',
            command: ['chrome-devtools-mcp', '--autoConnect'],
            environment: { DEBUG: '1' },
          },
        },
      },
    });
  });

  it('reports nothing changed on a second run', () => {
    const first = mergeOpencodeConfig({}, [remote, local]).config;
    expect(mergeOpencodeConfig(first, [remote, local]).changed).toEqual([]);
  });
});
