import { describe, expect, it } from 'vitest';

import {
  buildStatusLine,
  displayDir,
  modelStyle,
  parseKeyResponse,
  toAnsi,
  type StatusLineData,
} from '../src/statusline/index.ts';

// eslint-disable-next-line no-control-regex
const plain = (s: string): string => s.replace(/\x1b\[[0-9;]*m/g, '');
const line = (d: StatusLineData): string => plain(toAnsi(buildStatusLine(d)));

const base: StatusLineData = {
  user: 'alice',
  host: 'mac',
  cwd: '/Users/alice/code/app',
  home: '/Users/alice',
  branch: 'master',
  model: 'glm-5.3',
  thinking: 'high',
  tokens: 12345,
  percent: 18.8,
  openrouter: null,
  version: '2.3.2',
  latest: '2.3.2',
};

describe('buildStatusLine', () => {
  it('lays out the fields in the same order as statusline.sh', () => {
    expect(line(base)).toBe(
      'alice@mac:~/code/app (master) [◆ glm-5.3@high] [12,345 tok (19%)] [v2.3.2]',
    );
  });

  it('shows whose OpenRouter key is in use and its spend in place of the rate limits', () => {
    const openrouter = { org: true, day: 1.5, month: 12.345, limit: 1000 };
    expect(line({ ...base, openrouter })).toBe(
      'alice@mac:~/code/app (master) [key:org] [◆ glm-5.3@high] [12,345 tok (19%)] ' +
        '[day: $1.50/mo: $12.35 of $1000.00] [v2.3.2]',
    );
    expect(line({ ...base, openrouter: { ...openrouter, org: false, limit: null } })).toContain(
      '[key:own]',
    );
  });

  it('colours spend by the share of the monthly limit', () => {
    const segments = buildStatusLine({
      ...base,
      openrouter: { org: false, day: 1, month: 950, limit: 1000 },
    });
    expect(segments.find((s) => s.text === '$950.00')?.colour).toBe('red');
  });

  it('shows an available update and an unknown token count', () => {
    expect(line({ ...base, latest: '2.4.0', tokens: null, percent: null })).toContain(
      '[? tok] [v2.3.2 -> 2.4.0]',
    );
  });
});

describe('modelStyle', () => {
  it('matches the glyphs in statusline.sh', () => {
    expect(modelStyle('claude-opus-5-5')).toEqual({ icon: '❖', colour: 'orange' });
    expect(modelStyle('z-ai/glm-5.3').icon).toBe('◆');
  });
});

describe('displayDir', () => {
  it('abbreviates the home directory only at a path boundary', () => {
    expect(displayDir('/Users/alice', '/Users/alice')).toBe('~');
    expect(displayDir('/Users/alice/x', '/Users/alice')).toBe('~/x');
    expect(displayDir('/Users/alicex', '/Users/alice')).toBe('/Users/alicex');
  });
});

describe('parseKeyResponse', () => {
  it('treats a key with an organisation as an organisation key', () => {
    expect(
      parseKeyResponse({
        data: { organization_id: 'org_1', usage_daily: 2, usage_monthly: 3, limit: 1000 },
      }),
    ).toEqual({ org: true, day: 2, month: 3, limit: 1000 });
    expect(parseKeyResponse({ data: { organization_id: null } })).toEqual({
      org: false,
      day: 0,
      month: 0,
      limit: null,
    });
  });
});
