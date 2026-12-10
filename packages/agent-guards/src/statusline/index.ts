// The status line shared by pi (src/pi/statusline.ts) and opencode
// (src/opencode/statusline/tui.tsx), laid out like the Claude Code one in
// claude/statusline/statusline.sh so the three agents read the same.
//
// buildStatusLine returns coloured segments rather than a string: pi draws
// raw ANSI, while opencode's TUI colours text through JSX props. Each wrapper
// only gathers the data and draws the segments.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** The colours statusline.sh uses, by name. */
export type Colour =
  'dim' | 'blue' | 'magenta' | 'cyan' | 'yellow' | 'green' | 'red' | 'white' | 'orange';

export interface Segment {
  text: string;
  colour: Colour;
}

/** SGR codes, matching statusline.sh. */
export const ANSI: Record<Colour, string> = {
  dim: '2',
  blue: '1;34',
  magenta: '1;35',
  cyan: '1;36',
  yellow: '1;33',
  green: '1;32',
  red: '1;31',
  white: '1;37',
  orange: '1;38;5;173',
};

/** Hex equivalents of ANSI, for renderers that take a colour value. */
export const HEX: Record<Colour, string> = {
  dim: '#808080',
  blue: '#5c9cf5',
  magenta: '#c678dd',
  cyan: '#56b6c2',
  yellow: '#e5c07b',
  green: '#98c379',
  red: '#e06c75',
  white: '#ffffff',
  orange: '#d7875f',
};

/** Spend on the OpenRouter key in use, from GET /api/v1/key. */
export interface OpenRouterSpend {
  /** True when the key belongs to an organisation, false for a personal key. */
  org: boolean;
  day: number;
  month: number;
  /** The key's spending limit in USD, or null when it has none. */
  limit: number | null;
}

export interface StatusLineData {
  user: string;
  host: string;
  cwd: string;
  home: string;
  branch: string | null | undefined;
  model: string | undefined;
  thinking: string | undefined;
  /** Context tokens, or null when unknown (straight after a compaction, say). */
  tokens: number | null;
  percent: number | null;
  /** Present only while the model is served through OpenRouter. */
  openrouter: OpenRouterSpend | null;
  version: string;
  latest: string | undefined;
}

/** Same glyphs and colours as statusline.sh, so a given model looks the same in all three. */
export function modelStyle(model: string): { icon: string; colour: Colour } {
  const m = model.toLowerCase();
  if (m.includes('haiku')) return { icon: '✧', colour: 'cyan' };
  if (m.includes('sonnet')) return { icon: '✦', colour: 'green' };
  if (m.includes('opus')) return { icon: '❖', colour: 'orange' };
  if (m.includes('fable')) return { icon: '❈', colour: 'yellow' };
  return { icon: '◆', colour: 'white' };
}

export function displayDir(cwd: string, home: string): string {
  if (cwd === home) return '~';
  return cwd.startsWith(`${home}/`) ? `~${cwd.slice(home.length)}` : cwd;
}

/** Green well inside the allowance, amber approaching it, red near the cap. */
export function limitColour(percent: number): Colour {
  if (percent >= 90) return 'red';
  if (percent >= 60) return 'yellow';
  return 'green';
}

const usd = (amount: number): string => `$${amount.toFixed(2)}`;

/** The segments of one status line, separated by plain spaces. */
export function buildStatusLine(d: StatusLineData): Segment[] {
  const out: Segment[] = [];
  const push = (colour: Colour, text: string): void => {
    out.push({ colour, text });
  };
  const gap = (): void => push('dim', ' ');

  push('dim', `${d.user}@${d.host}`);
  push('dim', ':');
  push('blue', displayDir(d.cwd, d.home));
  if (d.branch) {
    push('dim', ' (');
    push('magenta', d.branch);
    push('dim', ')');
  }

  // In place of the Claude account: whose OpenRouter key is in use.
  if (d.openrouter) {
    gap();
    push('dim', '[key:');
    push('cyan', d.openrouter.org ? 'org' : 'own');
    push('dim', ']');
  }

  const model = d.model ?? 'no model';
  const { icon, colour } = modelStyle(model);
  gap();
  push('dim', '[');
  push(colour, `${icon} ${model}`);
  if (d.thinking) {
    push('dim', '@');
    push(colour, d.thinking);
  }
  push('dim', ']');

  gap();
  push('dim', '[');
  push('yellow', `${d.tokens === null ? '?' : d.tokens.toLocaleString('en-GB')} tok`);
  if (d.percent !== null) {
    push('dim', ' (');
    push('yellow', `${Math.round(d.percent)}%`);
    push('dim', ')');
  }
  push('dim', ']');

  // In place of the Claude 5h/7d rate limits: today's and this month's spend,
  // coloured by the month's share of the key's limit.
  if (d.openrouter) {
    const { day, month, limit } = d.openrouter;
    const share = limit ? (month / limit) * 100 : 0;
    gap();
    push('dim', '[day: ');
    push(limitColour(share), usd(day));
    push('dim', '/mo: ');
    push(limitColour(share), usd(month));
    if (limit) push('dim', ` of ${usd(limit)}`);
    push('dim', ']');
  }

  gap();
  push('dim', '[v');
  if (!d.latest || d.latest === d.version) {
    push('green', d.version);
  } else {
    push('yellow', d.version);
    push('dim', ' -> ');
    push('green', d.latest);
  }
  push('dim', ']');

  return out;
}

export function toAnsi(segments: Segment[]): string {
  return segments.map(({ text, colour }) => `\x1b[${ANSI[colour]}m${text}\x1b[0m`).join('');
}

export function whoami(): { user: string; host: string; home: string } {
  return {
    user: os.userInfo().username,
    host: os.hostname().split('.')[0] ?? os.hostname(),
    home: os.homedir(),
  };
}

/** The `version` field of an npm package's latest release, or undefined on any failure. */
export async function latestNpmVersion(pkg: string): Promise<string | undefined> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${pkg}/latest`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    const { version } = (await res.json()) as { version?: string };
    return version && /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/** OPENROUTER_API_KEY, else the key opencode stores after `opencode auth login`. */
export async function openRouterKey(): Promise<string | undefined> {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY;
  const file = path.join(os.homedir(), '.local', 'share', 'opencode', 'auth.json');
  try {
    const auth = JSON.parse(await fs.readFile(file, 'utf8')) as { openrouter?: { key?: string } };
    return auth.openrouter?.key;
  } catch {
    return undefined;
  }
}

interface KeyResponse {
  data?: {
    organization_id?: string | null;
    usage_daily?: number;
    usage_monthly?: number;
    limit?: number | null;
  };
}

/** Reads the key's spend from OpenRouter. This is an account call: no model runs. */
export async function fetchOpenRouterSpend(key: string): Promise<OpenRouterSpend | undefined> {
  try {
    const res = await fetch('https://openrouter.ai/api/v1/key', {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    return parseKeyResponse((await res.json()) as KeyResponse);
  } catch {
    return undefined;
  }
}

export function parseKeyResponse(body: KeyResponse): OpenRouterSpend | undefined {
  const data = body.data;
  if (!data) return undefined;
  return {
    org: !!data.organization_id,
    day: data.usage_daily ?? 0,
    month: data.usage_monthly ?? 0,
    limit: data.limit ?? null,
  };
}

/**
 * Calls `refresh` now and every `ms` after, keeping the last good value, so a
 * render never waits on the network. Returns the getter and a stop function.
 */
export function poll<T>(
  ms: number,
  refresh: () => Promise<T | undefined>,
  onChange?: () => void,
): { get: () => T | undefined; stop: () => void } {
  let value: T | undefined;
  const run = async (): Promise<void> => {
    const next = await refresh();
    if (next !== undefined) {
      value = next;
      onChange?.();
    }
  };
  void run();
  const timer = setInterval(() => void run(), ms);
  timer.unref();
  return { get: () => value, stop: () => clearInterval(timer) };
}
