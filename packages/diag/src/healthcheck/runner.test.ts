import { describe, it, expect } from 'vitest';
import { toObservation, type SectionResult } from './runner.ts';
import { ok, warn, fail, worstSeverity } from './types.ts';

function section(name: string, findings: SectionResult['findings']): SectionResult {
  return { name, title: name, findings, severity: worstSeverity(findings) };
}

describe('toObservation', () => {
  it('keys on the section name so history lines up across runs', () => {
    expect(toObservation(section('sonos', [ok('all speakers reachable')])).key).toBe('sonos');
  });

  it('carries the section severity through as the observation status', () => {
    const result = section('sonos', [ok('one'), fail('speaker unreachable')]);
    expect(toObservation(result).status).toBe('fail');
  });

  it('surfaces the message of the worst finding', () => {
    const result = section('sonos', [ok('one'), warn('slow'), fail('speaker unreachable')]);
    expect(toObservation(result).message).toBe('speaker unreachable');
  });

  it('records severity counts so changes show up even at the same status', () => {
    const result = section('devices', [ok('a'), ok('b'), warn('c'), fail('d')]);
    expect(toObservation(result).attributes).toEqual({ ok: 2, warn: 1, fail: 1 });
  });

  it('reports an all-clear section as ok with zero warns and fails', () => {
    const observation = toObservation(section('vpn', [ok('tunnel up')]));
    expect(observation.status).toBe('ok');
    expect(observation.attributes).toEqual({ ok: 1, warn: 0, fail: 0 });
  });

  it('handles a section that produced no findings at all', () => {
    const observation = toObservation(section('empty', []));
    expect(observation.status).toBe('ok');
    expect(observation.message).toBeUndefined();
  });
});
