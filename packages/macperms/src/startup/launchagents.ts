// launchd-registered startup items: LaunchAgent/LaunchDaemon plists, plus the
// SMAppService helpers that apps register from inside their own bundle.
//
// The per-user override database (`launchctl print-disabled gui/<uid>`) is the
// useful bit: it enumerates SMAppService helpers that have no plist in any of
// the standard directories -- Spotify's `com.spotify.client.startuphelper`, for
// instance -- and `launchctl disable` can switch them off without sudo.

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import type { StartupItem } from './types.ts';

interface AgentDir {
  path: string;
  source: 'launch-agent' | 'launch-daemon';
  /** Root-owned directories need sudo to change, so we can only report them. */
  systemOwned: boolean;
}

export const AGENT_DIRS: AgentDir[] = [
  { path: join(homedir(), 'Library/LaunchAgents'), source: 'launch-agent', systemOwned: false },
  { path: '/Library/LaunchAgents', source: 'launch-agent', systemOwned: true },
  { path: '/Library/LaunchDaemons', source: 'launch-daemon', systemOwned: true },
];

export interface LaunchdPlist {
  Label?: string;
  RunAtLoad?: boolean;
  KeepAlive?: boolean | Record<string, unknown>;
  Disabled?: boolean;
  Program?: string;
  ProgramArguments?: string[];
}

export function guiDomain(): string {
  return `gui/${process.getuid?.() ?? 501}`;
}

/** True when the job launches on its own rather than waiting to be triggered. */
export function startsAutomatically(plist: LaunchdPlist): boolean {
  if (plist.Disabled === true) return false;
  if (plist.RunAtLoad === true) return true;
  // A dictionary KeepAlive is conditional, but launchd still starts the job to
  // evaluate the conditions, so treat any truthy KeepAlive as automatic.
  return plist.KeepAlive !== undefined && plist.KeepAlive !== false;
}

/** Resolve the executable a job runs, for display and rule matching. */
export function jobProgram(plist: LaunchdPlist): string | undefined {
  if (plist.Program) return plist.Program;
  return plist.ProgramArguments?.[0];
}

/**
 * Parse `launchctl print-disabled` into label -> disabled. Lines look like
 * `\t\t"com.spotify.client.startuphelper" => enabled`.
 */
export function parseDisabledOverrides(raw: string): Map<string, boolean> {
  const overrides = new Map<string, boolean>();
  for (const line of raw.split('\n')) {
    const match = line.match(/"([^"]+)"\s*=>\s*(enabled|disabled|true|false)/);
    if (!match) continue;
    overrides.set(match[1], match[2] === 'disabled' || match[2] === 'true');
  }
  return overrides;
}

export function readDisabledOverrides(): Map<string, boolean> {
  try {
    const out = execFileSync('launchctl', ['print-disabled', guiDomain()], {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return parseDisabledOverrides(out);
  } catch {
    return new Map();
  }
}

function readPlist(file: string): LaunchdPlist | undefined {
  try {
    const json = execFileSync('plutil', ['-convert', 'json', '-o', '-', file], {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    return JSON.parse(json) as LaunchdPlist;
  } catch {
    return undefined;
  }
}

export function readLaunchdItems(): StartupItem[] {
  const overrides = readDisabledOverrides();
  const items: StartupItem[] = [];
  const seen = new Set<string>();

  for (const dir of AGENT_DIRS) {
    let entries: string[];
    try {
      entries = readdirSync(dir.path).filter((f) => f.endsWith('.plist'));
    } catch {
      continue;
    }

    for (const file of entries) {
      const full = join(dir.path, file);
      const plist = readPlist(full);
      if (!plist) continue;

      const label = plist.Label ?? basename(file, '.plist');
      seen.add(label);
      // A daemon runs in the system domain, so a user-level disable never
      // reaches it; only the plist itself controls whether it boots.
      const overridden = dir.source === 'launch-daemon' ? false : overrides.get(label) === true;

      items.push({
        name: label,
        source: dir.source,
        path: full,
        identifier: label,
        enabled: startsAutomatically(plist) && !overridden,
        manualOnly: dir.source === 'launch-daemon',
        manualReason:
          dir.source === 'launch-daemon' ? `system daemon, needs sudo: ${full}` : undefined,
      });
    }
  }

  // Labels launchd knows about with no plist of their own are SMAppService
  // helpers registered by an app from inside its bundle.
  for (const [label, disabled] of overrides) {
    if (seen.has(label)) continue;
    items.push({
      name: label,
      source: 'background-item',
      identifier: label,
      enabled: !disabled,
      manualOnly: false,
    });
  }

  return items;
}

/**
 * Unload the job now and persist the disable in the user's launchd override
 * database, so it stays off across reboots without editing a vendor plist.
 */
export function disableLaunchdItem(label: string): void {
  const domain = guiDomain();
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${label}`], { stdio: 'ignore' });
  } catch {
    // Not currently loaded, which is fine -- the disable below is what persists.
  }
  execFileSync('launchctl', ['disable', `${domain}/${label}`], { stdio: 'ignore' });
}
