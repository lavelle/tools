import { summariseRun, type RunSummary } from './analyse.ts';
import { formatRunSummary, type FormatOptions } from './format.ts';
import { recordRun, type StoreOptions } from './store.ts';
import type { Observation } from './types.ts';

export * from './types.ts';
export * from './analyse.ts';
export * from './format.ts';
export * from './store.ts';

/** Append a run to the log and summarise it against the tool's history. */
export async function recordAndSummarise(
  tool: string,
  command: string | undefined,
  observations: Observation[],
  options: StoreOptions = {},
): Promise<RunSummary> {
  const { history } = await recordRun(tool, command, observations, options);
  return summariseRun(history);
}

/**
 * The one call a diagnostic tool needs: log this run and return the rendered
 * "how was this different" block, or null if it couldn't be produced.
 *
 * Never throws -- a broken log must not take the diagnostic itself down, since
 * these tools are usually being run precisely when something is already wrong.
 */
export async function recordAndFormat(
  tool: string,
  command: string | undefined,
  observations: Observation[],
  options: StoreOptions & FormatOptions = {},
): Promise<string | null> {
  try {
    const summary = await recordAndSummarise(tool, command, observations, options);
    return formatRunSummary(summary, options);
  } catch {
    return null;
  }
}
