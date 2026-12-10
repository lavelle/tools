import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

/**
 * Everything specific to one home, from ~/.config/hass/hass.config.yaml (or
 * $HASS_CONFIG). Only the server and token are required, and those can come
 * from HASS_SERVER and HASS_TOKEN instead, the same variables
 * home-assistant-cli reads.
 */
export interface Settings {
  /** e.g. http://homeassistant.local:8123 */
  server?: string;
  /** A long-lived access token. Prefer tokenFile, or HASS_TOKEN. */
  token?: string;
  /** A file holding the token, so the config file itself holds no secret. */
  tokenFile?: string;
  /**
   * SSH access to the HA host, through the SSH add-on, for `hass ha ...`
   * (the Supervisor CLI) and for the check `hass restart` makes that every
   * integration is saved to disk.
   */
  ssh?: { host: string; port?: number };
  /**
   * A local copy of HA's config directory (automations.yaml, scripts.yaml,
   * scenes.yaml), as kept in git by many people. The automation coverage health
   * check reads it; without it, that check is skipped.
   */
  configDir?: string;
  /**
   * Refuse to run while Tailscale is up. Some networks stop answering on the LAN
   * address while it is, and the failure looks like HA being down.
   */
  failOnTailscale?: boolean;
  /** Short names for entities, so `hass lights kitchen on` works. */
  aliases?: {
    lights?: Record<string, string>;
    /** Named sets of light aliases, e.g. all-inside: [kitchen, landing]. */
    lightGroups?: Record<string, string[]>;
    blinds?: Record<string, string>;
    speakers?: Record<string, string>;
  };
  blinds?: {
    /** Tilt positions for open and closed (default 50 and 100). */
    tiltOpen?: number;
    tiltClosed?: number;
  };
  sonos?: {
    playlists?: Record<string, string>;
    radio?: Record<string, string>;
  };
}

export function settingsPath(env = process.env, home = homedir()): string {
  if (env.HASS_CONFIG) return expandHome(env.HASS_CONFIG, home);
  return join(env.XDG_CONFIG_HOME ?? join(home, '.config'), 'hass', 'hass.config.yaml');
}

export function expandHome(path: string, home = homedir()): string {
  return path === '~' || path.startsWith('~/') ? resolve(home, path.slice(2)) : path;
}

let cached: Settings | undefined;

/** The settings file, parsed once per run. An absent file is an empty one. */
export function settings(): Settings {
  if (cached) return cached;
  const file = settingsPath();
  cached = existsSync(file) ? ((parse(readFileSync(file, 'utf8')) as Settings | null) ?? {}) : {};
  return cached;
}

/** Replaces the settings for the rest of the run. For tests. */
export function useSettings(value: Settings): void {
  cached = value;
}

/** Server and token, from the environment first, then the settings file. */
export function connection(
  s: Settings = settings(),
  env = process.env,
): { server: string; token: string } {
  const server = env.HASS_SERVER ?? s.server;
  let token = env.HASS_TOKEN ?? s.token;
  if (!token && s.tokenFile) token = readFileSync(expandHome(s.tokenFile), 'utf8').trim();
  if (!server || !token) {
    throw new Error(
      `Home Assistant is not configured. Set HASS_SERVER and HASS_TOKEN, or server and token (or tokenFile) in ${settingsPath()}. ` +
        'Create a token under your HA profile, Security, Long-lived access tokens.',
    );
  }
  return { server: server.replace(/\/+$/, ''), token };
}

/** The SSH target for the HA host, or an error saying how to set one. */
export function sshTarget(s: Settings = settings()): { host: string; port: number } {
  if (!s.ssh?.host) {
    throw new Error(
      `This needs SSH access to the Home Assistant host. Install the SSH add-on, then set ssh.host (e.g. root@homeassistant.local) in ${settingsPath()}.`,
    );
  }
  return { host: s.ssh.host, port: s.ssh.port ?? 22 };
}

/**
 * Resolves a short name to an entity ID: an alias if one is set, an entity ID
 * as given, or `<domain>.<name>` with dashes turned into underscores.
 */
export function resolveEntity(
  domain: string,
  name: string,
  aliases: Record<string, string> = {},
): string {
  const alias = aliases[name] ?? aliases[name.toLowerCase()];
  if (alias) return alias;
  if (name.includes('.')) return name;
  return `${domain}.${name.toLowerCase().replace(/[-\s]+/g, '_')}`;
}
