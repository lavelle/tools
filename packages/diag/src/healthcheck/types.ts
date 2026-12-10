export type Severity = 'ok' | 'warn' | 'fail';

export interface Finding {
  severity: Severity;
  /** One-line summary shown in the report */
  message: string;
  /** Optional extra context, printed indented under the message */
  detail?: string;
  /** Optional remediation hint, printed in yellow under the detail */
  fix?: string;
}

export interface HealthSection {
  /** Slug used by --only (e.g. 'sonos') */
  name: string;
  /** Heading shown in the report (e.g. 'Sonos') */
  title: string;
  /** Runs the checks. Should never throw -- return a 'fail' finding instead. */
  run(): Promise<Finding[]>;
}

export function ok(message: string, detail?: string): Finding {
  return { severity: 'ok', message, detail };
}

export function warn(message: string, detail?: string, fix?: string): Finding {
  return { severity: 'warn', message, detail, fix };
}

export function fail(message: string, detail?: string, fix?: string): Finding {
  return { severity: 'fail', message, detail, fix };
}

/** Worst severity across a set of findings, defaulting to 'ok'. */
export function worstSeverity(findings: Finding[]): Severity {
  if (findings.some((f) => f.severity === 'fail')) return 'fail';
  if (findings.some((f) => f.severity === 'warn')) return 'warn';
  return 'ok';
}
