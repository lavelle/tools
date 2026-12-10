/** Health of a single observed thing. Deliberately matches netutil's Severity. */
export type ObservationStatus = 'ok' | 'warn' | 'fail';

/** A value simple enough to compare across runs and store as JSON. */
export type AttributeValue = string | number | boolean | null;

/**
 * One thing a diagnostic tool looked at during a run -- a USB device, a health
 * section, a host. `key` must be stable across runs; that's what lets us say
 * "this broke again".
 */
export interface Observation {
  /** Stable identifier across runs, e.g. 'behringer' or 'sonos' */
  key: string;
  status: ObservationStatus;
  /** One-line human summary, e.g. 'not found in CoreAudio' */
  message?: string;
  /**
   * Structured facts worth diffing between runs, e.g. `{ location: '1-1.2', method: 'sibling' }`.
   * Changes here are reported even when the status is unchanged.
   */
  attributes?: Record<string, AttributeValue>;
}

/** One invocation of a diagnostic tool. Appended to the log as a single JSONL line. */
export interface RunRecord {
  /** Tool name, e.g. 'usbutil' -- also selects the log file */
  tool: string;
  /** Subcommand, e.g. 'fix' or 'health' */
  command?: string;
  /** ISO 8601 */
  timestamp: string;
  observations: Observation[];
}

/** True when a status represents something being wrong. */
export function isBroken(status: ObservationStatus): boolean {
  return status !== 'ok';
}
