import { describe, expect, it } from 'vitest';
import { unreachableSince } from './hue-reachability.ts';

const entry = (state: string, last_changed: string): { state: string; last_changed: string } => ({
  state,
  last_changed,
});

describe('unreachableSince', () => {
  it('dates the outage from the change after the last reachable state', () => {
    const history = [
      entry('on', '2026-11-01T00:00:00Z'),
      entry('unavailable', '2026-11-02T08:00:00Z'),
      // An HA restart writes a fresh row; it must not reset the outage.
      entry('unavailable', '2026-11-05T16:00:00Z'),
    ];
    expect(unreachableSince(history, '2026-11-05T16:00:00Z')).toEqual({
      since: new Date('2026-11-02T08:00:00Z'),
      exact: true,
    });
  });

  it('reports a lower bound when the bulb was never reachable in the window', () => {
    const history = [entry('unavailable', '2026-11-01T00:00:00Z')];
    expect(unreachableSince(history, '2026-11-09T00:00:00Z')).toEqual({
      since: new Date('2026-11-01T00:00:00Z'),
      exact: false,
    });
  });

  it('falls back to last_changed when there is no history at all', () => {
    expect(unreachableSince([], '2026-11-09T00:00:00Z')).toEqual({
      since: new Date('2026-11-09T00:00:00Z'),
      exact: false,
    });
  });
});
