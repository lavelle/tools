import { isBroken, type AttributeValue, type Observation, type RunRecord } from './types.ts';

export interface AttributeChange {
  name: string;
  from: AttributeValue | undefined;
  to: AttributeValue | undefined;
}

export type DeltaKind =
  /** Was ok last run, is not now */
  | 'broke'
  /** Was broken last run, is ok now */
  | 'recovered'
  /** Status unchanged, but attributes moved (e.g. it's on a different hub) */
  | 'changed'
  /** Not present in the previous run at all */
  | 'appeared'
  /** Present last run, absent from this one */
  | 'disappeared';

export interface ObservationDelta {
  key: string;
  kind: DeltaKind;
  from?: Observation;
  to?: Observation;
  attributeChanges: AttributeChange[];
}

/** Per-key history, answering "how often does this break, and when did it last break?". */
export interface KeyStats {
  key: string;
  status: Observation['status'];
  /** Runs in which this key appeared at all */
  runsSeen: number;
  /** Runs in which it was warn or fail */
  brokenRuns: number;
  /** Timestamp of the most recent *earlier* run where it was broken */
  lastBrokenAt?: string;
  /** Timestamp of the most recent *earlier* run where it was ok */
  lastOkAt?: string;
  /** How many consecutive most-recent runs share the current status */
  streak: number;
}

export interface RunSummary {
  current: RunRecord;
  /** The run immediately before this one, if any */
  previous?: RunRecord;
  deltas: ObservationDelta[];
  stats: KeyStats[];
  /** Total runs on record, including the current one */
  runsOnRecord: number;
}

function attributesOf(observation: Observation | undefined): Record<string, AttributeValue> {
  return observation?.attributes ?? {};
}

/** Attribute-level differences between two observations of the same key. */
export function diffAttributes(from: Observation, to: Observation): AttributeChange[] {
  const before = attributesOf(from);
  const after = attributesOf(to);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();

  return names
    .filter((name) => before[name] !== after[name])
    .map((name) => ({ name, from: before[name], to: after[name] }));
}

/**
 * Compare two runs. Keys are matched by `key`; anything added, removed, or whose
 * status or attributes moved is reported.
 */
export function diffRuns(previous: RunRecord | undefined, current: RunRecord): ObservationDelta[] {
  const before = new Map(previous?.observations.map((o) => [o.key, o]) ?? []);
  const after = new Map(current.observations.map((o) => [o.key, o]));
  const deltas: ObservationDelta[] = [];

  for (const [key, to] of after) {
    const from = before.get(key);

    // With no previous run at all there's nothing to compare against, so treat the
    // whole run as a baseline rather than reporting every key as newly appeared.
    if (!previous) continue;

    if (!from) {
      deltas.push({ key, kind: 'appeared', to, attributeChanges: [] });
      continue;
    }

    const attributeChanges = diffAttributes(from, to);

    if (isBroken(from.status) !== isBroken(to.status)) {
      deltas.push({
        key,
        kind: isBroken(to.status) ? 'broke' : 'recovered',
        from,
        to,
        attributeChanges,
      });
    } else if (from.status !== to.status || attributeChanges.length > 0) {
      deltas.push({ key, kind: 'changed', from, to, attributeChanges });
    }
  }

  for (const [key, from] of before) {
    if (!after.has(key)) {
      deltas.push({ key, kind: 'disappeared', from, attributeChanges: [] });
    }
  }

  return deltas;
}

/**
 * Build history stats for one key. `history` must be oldest-first and include the
 * current run as its last element.
 */
export function statsForKey(key: string, history: RunRecord[]): KeyStats | null {
  const appearances = history
    .map((run) => ({ run, observation: run.observations.find((o) => o.key === key) }))
    .filter((entry): entry is { run: RunRecord; observation: Observation } =>
      Boolean(entry.observation),
    );

  if (appearances.length === 0) return null;

  const latest = appearances[appearances.length - 1];
  const earlier = appearances.slice(0, -1);

  let streak = 0;
  for (let i = appearances.length - 1; i >= 0; i--) {
    if (appearances[i].observation.status !== latest.observation.status) break;
    streak++;
  }

  const lastWhere = (predicate: (o: Observation) => boolean): string | undefined =>
    earlier.filter((e) => predicate(e.observation)).pop()?.run.timestamp;

  return {
    key,
    status: latest.observation.status,
    runsSeen: appearances.length,
    brokenRuns: appearances.filter((e) => isBroken(e.observation.status)).length,
    lastBrokenAt: lastWhere((o) => isBroken(o.status)),
    lastOkAt: lastWhere((o) => !isBroken(o.status)),
    streak,
  };
}

/**
 * Summarise the current run against everything on record. `history` must be
 * oldest-first and include the current run as its last element.
 */
export function summariseRun(history: RunRecord[]): RunSummary {
  if (history.length === 0) {
    throw new Error('summariseRun requires at least the current run');
  }

  const current = history[history.length - 1];
  const previous = history.length > 1 ? history[history.length - 2] : undefined;

  return {
    current,
    previous,
    deltas: diffRuns(previous, current),
    stats: current.observations
      .map((o) => statsForKey(o.key, history))
      .filter((s): s is KeyStats => s !== null),
    runsOnRecord: history.length,
  };
}

/** Compact relative time, e.g. '3d ago'. Returns 'just now' under a minute. */
export function formatAgo(iso: string, now: Date = new Date()): string {
  const elapsed = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return 'unknown';
  if (elapsed < 60_000) return 'just now';

  const units: [limit: number, size: number, suffix: string][] = [
    [3_600_000, 60_000, 'm'],
    [86_400_000, 3_600_000, 'h'],
    [2_592_000_000, 86_400_000, 'd'],
    [Infinity, 2_592_000_000, 'mo'],
  ];

  for (const [limit, size, suffix] of units) {
    if (elapsed < limit) return `${Math.floor(elapsed / size)}${suffix} ago`;
  }
  return 'unknown';
}
