// One list of MCP servers, written into the config of each coding agent, so a
// server is added or changed once instead of once per agent in that agent's
// own format.

import os from 'node:os';
import path from 'node:path';
import JSON5 from 'json5';
import { z } from 'zod';

const RemoteServer = z.object({
  name: z.string().min(1),
  type: z.literal('remote'),
  url: z.string().url(),
  /**
   * opencode only: request headers, e.g. a bearer token from an env var with
   * opencode's {env:VAR} syntax. Claude Code servers authenticate through its
   * built-in OAuth flow instead, so no secret is kept in ~/.claude.json.
   */
  headers: z.record(z.string(), z.string()).optional(),
  /** opencode only: force its OAuth flow for this server. */
  oauth: z.boolean().optional(),
});

const LocalServer = z.object({
  name: z.string().min(1),
  type: z.literal('local'),
  /** Full command including the binary, e.g. ["chrome-devtools-mcp", "--flag"]. */
  command: z.array(z.string()).min(1),
  env: z.record(z.string(), z.string()).optional(),
});

export const McpServer = z.discriminatedUnion('type', [RemoteServer, LocalServer]);
export type McpServer = z.infer<typeof McpServer>;

export const Config = z.object({
  servers: z.array(McpServer),
  /**
   * Extra Claude Code config directories to sync as well as the default one,
   * for people who run several accounts with CLAUDE_CONFIG_DIR.
   */
  claudeConfigDirs: z.array(z.string()).default([]),
  /** opencode's config file. Defaults to $OPENCODE_CONFIG or ~/.config/opencode/opencode.json. */
  opencodeConfig: z.string().optional(),
});
export type Config = z.infer<typeof Config>;

export function expandHome(p: string, home = os.homedir()): string {
  return p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}

export function defaultConfigPath(env = process.env, home = os.homedir()): string {
  if (env.AGENT_MCP_CONFIG) return expandHome(env.AGENT_MCP_CONFIG, home);
  const base = env.XDG_CONFIG_HOME ?? path.join(home, '.config');
  return path.join(base, 'agent-mcp', 'agent-mcp.config.json');
}

export function parseConfig(text: string): Config {
  const parsed = Config.parse(JSON5.parse(text));
  const names = parsed.servers.map((s) => s.name);
  const duplicate = names.find((n, i) => names.indexOf(n) !== i);
  if (duplicate) throw new Error(`Server "${duplicate}" is listed twice.`);
  return parsed;
}

// ── Claude Code ────────────────────────────────────────────────────────────

/** The entry `claude mcp add` writes to ~/.claude.json's mcpServers. */
export type ClaudeEntry =
  | { type: 'http'; url: string }
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, string> };

export function claudeEntry(server: McpServer): ClaudeEntry {
  if (server.type === 'remote') return { type: 'http', url: server.url };
  const [command, ...args] = server.command;
  return { type: 'stdio', command: command!, args, env: server.env ?? {} };
}

export function claudeAddArgs(server: McpServer): string[] {
  if (server.type === 'remote') {
    return ['mcp', 'add', '--transport', 'http', '--scope', 'user', server.name, server.url];
  }
  // -e takes several values, so it goes after the name, where it cannot swallow it.
  const envFlags = Object.entries(server.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]);
  return [
    'mcp',
    'add',
    '--transport',
    'stdio',
    '--scope',
    'user',
    server.name,
    ...envFlags,
    '--',
    ...server.command,
  ];
}

/** Compares entries by their JSON, with keys sorted, so key order does not matter. */
export function sameEntry(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown): unknown =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
        )
      : Array.isArray(v)
        ? v.map(canonical)
        : v;
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

// ── opencode ───────────────────────────────────────────────────────────────

export function opencodeEntry(server: McpServer): Record<string, unknown> {
  if (server.type === 'remote') {
    return {
      type: 'remote',
      url: server.url,
      ...(server.headers ? { headers: server.headers } : {}),
      ...(server.oauth ? { oauth: {} } : {}),
    };
  }
  return {
    type: 'local',
    command: server.command,
    ...(server.env ? { environment: server.env } : {}),
  };
}

/**
 * opencode's config with each listed server set under mcp.servers. Every other
 * key, and any server not in the list, is left as it was.
 */
export function mergeOpencodeConfig(
  current: Record<string, unknown>,
  servers: McpServer[],
): { config: Record<string, unknown>; changed: string[] } {
  const mcp = { ...((current.mcp as Record<string, unknown> | undefined) ?? {}) };
  const existing = { ...((mcp.servers as Record<string, unknown> | undefined) ?? {}) };
  const changed: string[] = [];
  for (const server of servers) {
    const entry = opencodeEntry(server);
    if (!sameEntry(existing[server.name], entry)) changed.push(server.name);
    existing[server.name] = entry;
  }
  return { config: { ...current, mcp: { ...mcp, servers: existing } }, changed };
}
