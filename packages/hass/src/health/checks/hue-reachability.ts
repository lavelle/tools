import { fail, ok, type Finding, type HealthSection } from '@lavelle/diag/healthcheck';
import { fetchHistory, type HistoryEntry } from '../../inspect.ts';
import { describeBulb, formatDuration, loadHome } from '../home.ts';

/**
 * How far back to look for the start of an outage. The recorder keeps 90
 * days (configuration.yaml); a bulb out for longer is reported with this as a
 * lower bound, which is enough to say it needs attention.
 */
const HISTORY_DAYS = 10;

const formatDate = (d: Date): string =>
  d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export interface UnreachableSince {
  since: Date;
  /** False when the bulb was already unavailable at the start of the history
   *  window, so `since` is only a lower bound. */
  exact: boolean;
}

/**
 * Pure: when did a bulb that is unavailable now become unavailable? Finds the
 * last entry in which it was reachable and takes the change after it. HA
 * restarts write fresh 'unavailable' rows, so the latest row's last_changed
 * alone would report a restart, not the outage.
 */
export function unreachableSince(history: HistoryEntry[], fallback: string): UnreachableSince {
  let lastGood = -1;
  history.forEach((h, i) => {
    if (h.state !== 'unavailable') lastGood = i;
  });
  if (lastGood === -1) {
    const first = history[0]?.last_changed ?? fallback;
    return { since: new Date(first), exact: false };
  }
  const next = history[lastGood + 1];
  if (!next) return { since: new Date(fallback), exact: true };
  return { since: new Date(next.last_changed), exact: true };
}

export const hueReachabilitySection: HealthSection = {
  name: 'hue-reachability',
  title: 'Hue bulb reachability',
  async run(): Promise<Finding[]> {
    const home = await loadHome();
    const down = home.bulbs.filter((b) => b.state.state === 'unavailable');
    const findings: Finding[] = [
      ok(`${home.bulbs.length - down.length} of ${home.bulbs.length} Hue bulbs reachable`),
    ];
    if (down.length === 0) return findings;

    const now = Date.now();
    const history = await fetchHistory(
      home.config,
      down.map((b) => b.entityId),
      new Date(now - HISTORY_DAYS * 86_400_000),
    );

    const outages = down
      .map((bulb) => ({
        bulb,
        ...unreachableSince(history.get(bulb.entityId) ?? [], bulb.state.last_changed),
      }))
      .sort((a, b) => a.since.getTime() - b.since.getTime());

    for (const { bulb, since, exact } of outages) {
      const duration = formatDuration(now - since.getTime());
      const forHow = exact ? `for ${duration}` : `for over ${duration}`;
      const when = exact
        ? `since ${formatDate(since)}`
        : `no reachable state on record; its history starts ${formatDate(since)}`;
      findings.push(
        fail(`${describeBulb(bulb)} unreachable ${forHow}`, `${bulb.entityId}, ${when}`),
      );
    }
    return findings;
  },
};
