import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Observation, RunRecord } from './types.ts';

/** Runs kept per tool before the oldest are dropped. */
export const DEFAULT_MAX_RUNS = 500;

export interface StoreOptions {
  /** Override the log directory (used by tests) */
  dir?: string;
  maxRuns?: number;
}

/** `$XDG_STATE_HOME/diaglog`, falling back to `~/.local/state/diaglog`. */
export function logDir(options: StoreOptions = {}): string {
  if (options.dir) return options.dir;
  const state = process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
  return join(state, 'diaglog');
}

export function logPath(tool: string, options: StoreOptions = {}): string {
  return join(logDir(options), `${tool}.jsonl`);
}

/**
 * Read a tool's run history, oldest first. Malformed lines are skipped rather than
 * throwing -- a corrupt log should never take a diagnostic tool down.
 */
export async function readRuns(tool: string, options: StoreOptions = {}): Promise<RunRecord[]> {
  let raw: string;
  try {
    raw = await readFile(logPath(tool, options), 'utf-8');
  } catch {
    return [];
  }

  const runs: RunRecord[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as RunRecord;
      if (parsed && typeof parsed.timestamp === 'string' && Array.isArray(parsed.observations)) {
        runs.push(parsed);
      }
    } catch {
      continue;
    }
  }
  return runs;
}

/** Drop the oldest runs once the log exceeds `maxRuns`. */
async function trim(tool: string, options: StoreOptions): Promise<void> {
  const max = options.maxRuns ?? DEFAULT_MAX_RUNS;
  const runs = await readRuns(tool, options);
  if (runs.length <= max) return;

  const kept = runs.slice(-max).map((r) => JSON.stringify(r));
  await writeFile(logPath(tool, options), `${kept.join('\n')}\n`, 'utf-8');
}

/**
 * Append one run to the tool's log and return the full history (oldest first,
 * current run last), ready for `summariseRun`.
 */
export async function recordRun(
  tool: string,
  command: string | undefined,
  observations: Observation[],
  options: StoreOptions = {},
): Promise<{ record: RunRecord; history: RunRecord[] }> {
  const record: RunRecord = {
    tool,
    command,
    timestamp: new Date().toISOString(),
    observations,
  };

  const path = logPath(tool, options);
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(record)}\n`, 'utf-8');
  await trim(tool, options);

  return { record, history: await readRuns(tool, options) };
}
