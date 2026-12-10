import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { execSync } from 'node:child_process';

export interface DevConfig {
  server?: string;
  serverDir?: string;
  name?: string;
  /**
   * A portly group or service (@lavelle/portly). The server pane then starts it through
   * portly and follows its logs, so the servers outlive the session and keep their
   * fixed ports. Ignored when `server` or -s is set.
   */
  portly?: string;
  /** Agent command for new sessions, e.g. "claude", "opencode", "codex". */
  agent?: string;
}

/** The agent a new session runs when nothing else names one. */
export const DEFAULT_AGENT = 'claude';

/** --agent, then .dev.json's agent, then $DEV_AGENT, then the default. */
export function resolveAgent(
  flag: string | undefined,
  config: DevConfig,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return flag ?? config.agent ?? env.DEV_AGENT ?? DEFAULT_AGENT;
}

/** Server pane command for a portly target. Ctrl-C in the pane stops the tail, not the servers. */
export function portlyServerCommand(target: string): string {
  return `portly ensure ${target} && portly logs -f ${target}`;
}

export interface ResolvedOptions {
  sessionName: string;
  serverCmd: string;
  serverDir: string;
  repoRoot: string;
}

export function getRepoRoot(): string {
  try {
    return execSync('git rev-parse --show-toplevel', {
      encoding: 'utf-8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return process.cwd();
  }
}

export function loadConfig(repoRoot: string): DevConfig {
  const configPath = join(repoRoot, '.dev.json');
  try {
    const raw = readFileSync(configPath, 'utf-8');
    return JSON.parse(raw) as DevConfig;
  } catch {
    return {};
  }
}

export function getSessionName(override: string | undefined, repoRoot: string): string {
  if (override) return override;
  return basename(repoRoot);
}

/** tmux session names can't contain dots */
export function sanitizeSessionName(name: string): string {
  return name.replace(/\./g, '_');
}

export function resolveServerPath(repoRoot: string, serverDir: string): string {
  if (!serverDir) return repoRoot;
  return resolve(repoRoot, serverDir);
}

export function resolveOptions(
  args: { server?: string; dir?: string; name?: string },
  config: DevConfig,
  repoRoot: string,
): ResolvedOptions {
  const portlyCmd = config.portly ? portlyServerCommand(config.portly) : undefined;
  const serverCmd = args.server ?? config.server ?? portlyCmd ?? '';
  const serverDir = args.dir ?? config.serverDir ?? '';
  const rawName = getSessionName(args.name ?? config.name, repoRoot);
  const sessionName = sanitizeSessionName(rawName);
  return { sessionName, serverCmd, serverDir, repoRoot };
}
