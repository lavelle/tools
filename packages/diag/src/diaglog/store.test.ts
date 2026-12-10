import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordRun, readRuns, logPath } from './store.ts';
import type { Observation } from './types.ts';

const ok: Observation[] = [{ key: 'behringer', status: 'ok', attributes: { port: '2' } }];
const broken: Observation[] = [{ key: 'behringer', status: 'fail', attributes: { port: '2' } }];

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'diaglog-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('recordRun', () => {
  it('creates the log directory and appends runs oldest-first', async () => {
    await recordRun('usbutil', 'fix', ok, { dir });
    const { history } = await recordRun('usbutil', 'fix', broken, { dir });

    expect(history).toHaveLength(2);
    expect(history[0].observations[0].status).toBe('ok');
    expect(history[1].observations[0].status).toBe('fail');
  });

  it('writes one JSON object per line', async () => {
    await recordRun('usbutil', 'fix', ok, { dir });
    await recordRun('usbutil', 'list', broken, { dir });

    const raw = await readFile(logPath('usbutil', { dir }), 'utf-8');
    const lines = raw.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[1]).command).toBe('list');
  });

  it('keeps separate logs per tool', async () => {
    await recordRun('usbutil', 'fix', ok, { dir });
    await recordRun('netutil', 'health', broken, { dir });

    expect(await readRuns('usbutil', { dir })).toHaveLength(1);
    expect(await readRuns('netutil', { dir })).toHaveLength(1);
  });

  it('drops the oldest runs once maxRuns is exceeded', async () => {
    for (let i = 0; i < 5; i++) {
      await recordRun('usbutil', String(i), ok, { dir, maxRuns: 3 });
    }

    const history = await readRuns('usbutil', { dir });
    expect(history).toHaveLength(3);
    expect(history.map((r) => r.command)).toEqual(['2', '3', '4']);
  });
});

describe('readRuns', () => {
  it('returns an empty history when the log does not exist yet', async () => {
    expect(await readRuns('never-run', { dir })).toEqual([]);
  });

  it('skips malformed lines rather than throwing', async () => {
    await recordRun('usbutil', 'fix', ok, { dir });
    const path = logPath('usbutil', { dir });
    const good = await readFile(path, 'utf-8');
    await writeFile(path, `${good}not json at all\n{"partial":\n`, 'utf-8');

    const history = await readRuns('usbutil', { dir });
    expect(history).toHaveLength(1);
  });

  it('skips well-formed JSON that is not a run record', async () => {
    await writeFile(logPath('usbutil', { dir }), '{"tool":"usbutil"}\n[]\n42\n', 'utf-8');
    expect(await readRuns('usbutil', { dir })).toEqual([]);
  });
});
