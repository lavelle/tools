import { describe, expect, it } from 'vitest';
import { classify, findMissing, findUnreviewed, findViolations, matchesRule } from './audit.ts';
import { parseDisabledOverrides, startsAutomatically } from './launchagents.ts';
import { parseLoginItems } from './loginitems.ts';
import type { StartupConfig, StartupItem } from './types.ts';

function item(overrides: Partial<StartupItem> & { name: string }): StartupItem {
  return {
    source: 'login-item',
    enabled: true,
    manualOnly: false,
    ...overrides,
  };
}

const config: StartupConfig = {
  blocked: ['Spotify', 'Notion'],
  allowed: ['Hammerspoon', 'karabiner'],
  ignore: ['com.apple.'],
};

describe('matchesRule', () => {
  it('matches on name, case-insensitively', () => {
    expect(matchesRule(item({ name: 'Spotify' }), 'spotify')).toBe(true);
  });

  it('matches a login item by its path', () => {
    const login = item({ name: 'Music thing', path: '/Applications/Spotify.app' });
    expect(matchesRule(login, 'Spotify')).toBe(true);
  });

  it('matches an SMAppService helper by its launchd label', () => {
    const helper = item({
      name: 'com.spotify.client.startuphelper',
      identifier: 'com.spotify.client.startuphelper',
      source: 'background-item',
    });
    expect(matchesRule(helper, 'Spotify')).toBe(true);
  });

  it('does not match an empty rule', () => {
    expect(matchesRule(item({ name: 'Spotify' }), '')).toBe(false);
  });
});

describe('classify', () => {
  it('puts a blocklist hit ahead of an allowlist hit', () => {
    const overlap: StartupConfig = { blocked: ['Spotify'], allowed: ['Spotify'] };
    expect(classify(item({ name: 'Spotify' }), overlap)).toBe('blocked');
  });

  it('reports anything in no list as unreviewed', () => {
    expect(classify(item({ name: 'Splice' }), config)).toBe('unreviewed');
  });

  it('honours the ignore list', () => {
    expect(classify(item({ name: 'com.apple.Siri.agent' }), config)).toBe('ignored');
  });
});

describe('findViolations', () => {
  it('reports blocked items that are switched on', () => {
    const items = [item({ name: 'Spotify' }), item({ name: 'Hammerspoon' })];
    expect(findViolations(items, config).map((i) => i.name)).toEqual(['Spotify']);
  });

  it('ignores a blocked item that is already disabled', () => {
    const items = [item({ name: 'Spotify', enabled: false })];
    expect(findViolations(items, config)).toEqual([]);
  });
});

describe('findMissing', () => {
  it('flags an allowed rule with nothing behind it', () => {
    const items = [item({ name: 'Hammerspoon' })];
    expect(findMissing(items, config)).toEqual(['karabiner']);
  });

  it('does not count a disabled item as present', () => {
    const items = [item({ name: 'Hammerspoon', enabled: false }), item({ name: 'karabiner' })];
    expect(findMissing(items, config)).toEqual(['Hammerspoon']);
  });
});

describe('findUnreviewed', () => {
  it('surfaces enabled items matching no rule', () => {
    const items = [item({ name: 'Splice' }), item({ name: 'Spotify' })];
    expect(findUnreviewed(items, config).map((i) => i.name)).toEqual(['Splice']);
  });
});

describe('parseLoginItems', () => {
  it('parses tab-delimited name/path pairs', () => {
    const raw = 'Notion\t/Applications/Notion.app\nSplice\t/Applications/Splice.app\n';
    expect(parseLoginItems(raw)).toEqual([
      {
        name: 'Notion',
        path: '/Applications/Notion.app',
        source: 'login-item',
        enabled: true,
        manualOnly: false,
      },
      {
        name: 'Splice',
        path: '/Applications/Splice.app',
        source: 'login-item',
        enabled: true,
        manualOnly: false,
      },
    ]);
  });

  it('keeps commas in a name intact', () => {
    const [parsed] = parseLoginItems('Acrobat, Reader\t/Applications/Acrobat.app\n');
    expect(parsed.name).toBe('Acrobat, Reader');
  });

  it('skips blank lines', () => {
    expect(parseLoginItems('\n\n')).toEqual([]);
  });
});

describe('parseDisabledOverrides', () => {
  const raw = `\tdisabled services = {
\t\t"com.spotify.client.startuphelper" => enabled
\t\t"com.apple.Siri.agent" => disabled
\t}`;

  it('maps each label to whether it is disabled', () => {
    const overrides = parseDisabledOverrides(raw);
    expect(overrides.get('com.spotify.client.startuphelper')).toBe(false);
    expect(overrides.get('com.apple.Siri.agent')).toBe(true);
  });

  it('ignores lines that are not entries', () => {
    expect(parseDisabledOverrides(raw).size).toBe(2);
  });
});

describe('startsAutomatically', () => {
  it('is true for RunAtLoad', () => {
    expect(startsAutomatically({ RunAtLoad: true })).toBe(true);
  });

  it('is true for a dictionary KeepAlive, which launchd still evaluates at load', () => {
    expect(startsAutomatically({ KeepAlive: { SuccessfulExit: false } })).toBe(true);
  });

  it('is false for an on-demand job', () => {
    expect(startsAutomatically({ Label: 'x' })).toBe(false);
  });

  it('is false when the plist disables itself, even with RunAtLoad', () => {
    expect(startsAutomatically({ RunAtLoad: true, Disabled: true })).toBe(false);
  });
});
