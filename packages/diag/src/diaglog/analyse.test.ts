import { describe, it, expect } from 'vitest';
import { diffRuns, statsForKey, summariseRun, formatAgo, diffAttributes } from './analyse.ts';
import type { Observation, RunRecord } from './types.ts';

function run(timestamp: string, observations: Observation[]): RunRecord {
  return { tool: 'usbutil', command: 'fix', timestamp, observations };
}

const present: Observation = {
  key: 'behringer',
  status: 'ok',
  message: 'visible in CoreAudio',
  attributes: { location: '1-1.2', port: '2', method: 'discovered' },
};

const missing: Observation = {
  key: 'behringer',
  status: 'fail',
  message: 'not found in CoreAudio',
  attributes: { location: '1-1.2', port: '2', method: 'sibling' },
};

describe('diffAttributes', () => {
  it('reports only the attributes that moved', () => {
    expect(diffAttributes(present, missing)).toEqual([
      { name: 'method', from: 'discovered', to: 'sibling' },
    ]);
  });

  it('returns nothing for identical attributes', () => {
    expect(diffAttributes(present, { ...present })).toEqual([]);
  });

  it('handles an attribute being added or removed', () => {
    const withExtra = { ...present, attributes: { ...present.attributes, cycles: 1 } };
    expect(diffAttributes(present, withExtra)).toEqual([
      { name: 'cycles', from: undefined, to: 1 },
    ]);
  });
});

describe('diffRuns', () => {
  it('reports a device going from ok to broken as "broke"', () => {
    const deltas = diffRuns(
      run('2026-08-13T10:00:00Z', [present]),
      run('2026-08-13T12:00:00Z', [missing]),
    );
    expect(deltas).toHaveLength(1);
    expect(deltas[0].kind).toBe('broke');
    expect(deltas[0].attributeChanges).toEqual([
      { name: 'method', from: 'discovered', to: 'sibling' },
    ]);
  });

  it('reports the reverse transition as "recovered"', () => {
    const deltas = diffRuns(
      run('2026-08-13T10:00:00Z', [missing]),
      run('2026-08-13T12:00:00Z', [present]),
    );
    expect(deltas[0].kind).toBe('recovered');
  });

  it('reports attribute drift even when the status is unchanged', () => {
    const moved = { ...present, attributes: { ...present.attributes, location: '2-1.2' } };
    const deltas = diffRuns(
      run('2026-08-13T10:00:00Z', [present]),
      run('2026-08-13T12:00:00Z', [moved]),
    );
    expect(deltas[0].kind).toBe('changed');
    expect(deltas[0].attributeChanges).toEqual([{ name: 'location', from: '1-1.2', to: '2-1.2' }]);
  });

  it('treats warn and fail as equivalently broken, but still reports the shift', () => {
    const warned = { ...missing, status: 'warn' as const };
    const deltas = diffRuns(
      run('2026-08-13T10:00:00Z', [warned]),
      run('2026-08-13T12:00:00Z', [missing]),
    );
    expect(deltas[0].kind).toBe('changed');
  });

  it('says nothing when a run is identical to the previous one', () => {
    expect(
      diffRuns(run('2026-08-13T10:00:00Z', [present]), run('2026-08-13T12:00:00Z', [present])),
    ).toEqual([]);
  });

  it('reports keys appearing and disappearing', () => {
    const c920: Observation = { key: 'c920', status: 'ok' };
    const added = diffRuns(
      run('2026-08-13T10:00:00Z', [present]),
      run('2026-08-13T12:00:00Z', [present, c920]),
    );
    expect(added).toEqual([{ key: 'c920', kind: 'appeared', to: c920, attributeChanges: [] }]);

    const removed = diffRuns(
      run('2026-08-13T10:00:00Z', [present, c920]),
      run('2026-08-13T12:00:00Z', [present]),
    );
    expect(removed[0]).toMatchObject({ key: 'c920', kind: 'disappeared' });
  });

  it('treats the very first run as a baseline rather than all-appeared', () => {
    expect(diffRuns(undefined, run('2026-08-13T12:00:00Z', [present]))).toEqual([]);
  });
});

describe('statsForKey', () => {
  const history = [
    run('2026-08-01T10:00:00Z', [present]),
    run('2026-08-02T10:00:00Z', [missing]),
    run('2026-08-03T10:00:00Z', [present]),
    run('2026-08-04T10:00:00Z', [present]),
  ];

  it('counts how often the key has been broken', () => {
    const stats = statsForKey('behringer', history)!;
    expect(stats.runsSeen).toBe(4);
    expect(stats.brokenRuns).toBe(1);
    expect(stats.status).toBe('ok');
  });

  it('records when it last broke, excluding the current run', () => {
    const stats = statsForKey('behringer', history)!;
    expect(stats.lastBrokenAt).toBe('2026-08-02T10:00:00Z');
    expect(stats.lastOkAt).toBe('2026-08-03T10:00:00Z');
  });

  it('counts the current unbroken streak', () => {
    expect(statsForKey('behringer', history)!.streak).toBe(2);
  });

  it('ignores runs where the key was not observed at all', () => {
    const sparse = [run('2026-08-01T10:00:00Z', []), ...history];
    expect(statsForKey('behringer', sparse)!.runsSeen).toBe(4);
  });

  it('returns null for a key that never appears', () => {
    expect(statsForKey('nonexistent', history)).toBeNull();
  });
});

describe('summariseRun', () => {
  it('summarises the last run against the ones before it', () => {
    const summary = summariseRun([
      run('2026-08-01T10:00:00Z', [present]),
      run('2026-08-02T10:00:00Z', [missing]),
    ]);
    expect(summary.runsOnRecord).toBe(2);
    expect(summary.previous?.timestamp).toBe('2026-08-01T10:00:00Z');
    expect(summary.deltas[0].kind).toBe('broke');
    expect(summary.stats[0].brokenRuns).toBe(1);
  });

  it('handles the very first run, with no previous to compare against', () => {
    const summary = summariseRun([run('2026-08-01T10:00:00Z', [present])]);
    expect(summary.previous).toBeUndefined();
    expect(summary.deltas).toEqual([]);
    expect(summary.stats[0].runsSeen).toBe(1);
  });

  it('throws if given no runs at all', () => {
    expect(() => summariseRun([])).toThrow(/at least the current run/);
  });
});

describe('formatAgo', () => {
  const now = new Date('2026-08-13T12:00:00Z');

  it.each([
    ['2026-08-13T11:59:30Z', 'just now'],
    ['2026-08-13T11:30:00Z', '30m ago'],
    ['2026-08-13T09:00:00Z', '3h ago'],
    ['2026-08-10T12:00:00Z', '3d ago'],
    ['2026-05-13T12:00:00Z', '3mo ago'],
  ])('renders %s as %s', (iso, expected) => {
    expect(formatAgo(iso, now)).toBe(expected);
  });

  it('does not throw on an unparseable timestamp', () => {
    expect(formatAgo('not-a-date', now)).toBe('unknown');
  });
});
