import { describe, expect, it } from 'vitest';
import {
  getSessionName,
  loadConfig,
  resolveAgent,
  resolveOptions,
  resolveServerPath,
  sanitizeSessionName,
} from './config.ts';

describe('loadConfig', () => {
  it('returns empty object for missing file', () => {
    expect(loadConfig('/nonexistent/path')).toEqual({});
  });

  it('returns empty object for invalid JSON', () => {
    // /tmp won't have a .dev.json, but even if it did, this tests the fallback
    expect(loadConfig('/dev')).toEqual({});
  });
});

describe('getSessionName', () => {
  it('uses override when provided', () => {
    expect(getSessionName('custom', '/home/user/myapp')).toBe('custom');
  });

  it('falls back to basename of repoRoot', () => {
    expect(getSessionName(undefined, '/home/user/myapp')).toBe('myapp');
  });

  it('handles nested paths', () => {
    expect(getSessionName(undefined, '/a/b/c/deep-repo')).toBe('deep-repo');
  });
});

describe('sanitizeSessionName', () => {
  it('replaces dots with underscores', () => {
    expect(sanitizeSessionName('my.app')).toBe('my_app');
  });

  it('replaces multiple dots', () => {
    expect(sanitizeSessionName('my.cool.app')).toBe('my_cool_app');
  });

  it('leaves names without dots unchanged', () => {
    expect(sanitizeSessionName('myapp')).toBe('myapp');
  });

  it('handles names with hyphens and underscores', () => {
    expect(sanitizeSessionName('my-app_v2.0')).toBe('my-app_v2_0');
  });
});

describe('resolveServerPath', () => {
  it('returns repoRoot when serverDir is empty', () => {
    expect(resolveServerPath('/home/user/app', '')).toBe('/home/user/app');
  });

  it('resolves relative serverDir against repoRoot', () => {
    expect(resolveServerPath('/home/user/app', './frontend')).toBe('/home/user/app/frontend');
  });

  it('resolves serverDir without leading dot', () => {
    expect(resolveServerPath('/home/user/app', 'packages/web')).toBe('/home/user/app/packages/web');
  });

  it('handles absolute serverDir', () => {
    expect(resolveServerPath('/home/user/app', '/tmp/server')).toBe('/tmp/server');
  });
});

describe('resolveOptions', () => {
  const repoRoot = '/home/user/shop';

  it('uses CLI args over config', () => {
    const result = resolveOptions(
      { server: 'npm start', dir: './src', name: 'custom' },
      { server: 'pnpm dev', serverDir: './frontend', name: 'shop' },
      repoRoot,
    );
    expect(result).toEqual({
      sessionName: 'custom',
      serverCmd: 'npm start',
      serverDir: './src',
      repoRoot,
    });
  });

  it('falls back to config when args are undefined', () => {
    const result = resolveOptions(
      {},
      { server: 'pnpm dev', serverDir: './frontend', name: 'shop' },
      repoRoot,
    );
    expect(result).toEqual({
      sessionName: 'shop',
      serverCmd: 'pnpm dev',
      serverDir: './frontend',
      repoRoot,
    });
  });

  it('falls back to basename when no name in args or config', () => {
    const result = resolveOptions({}, {}, repoRoot);
    expect(result).toEqual({
      sessionName: 'shop',
      serverCmd: '',
      serverDir: '',
      repoRoot,
    });
  });

  it('runs the server pane through portly when the config names a portly target', () => {
    const result = resolveOptions({}, { portly: 'shop', name: 'shop' }, repoRoot);
    expect(result.serverCmd).toBe('portly ensure shop && portly logs -f shop');
  });

  it('prefers -s over a portly target', () => {
    const result = resolveOptions({ server: 'pnpm build' }, { portly: 'shop' }, repoRoot);
    expect(result.serverCmd).toBe('pnpm build');
  });

  it('sanitizes dots in session name from config', () => {
    const result = resolveOptions({}, { name: 'my.app' }, '/home/user/my.app');
    expect(result.sessionName).toBe('my_app');
  });

  it('sanitizes dots in session name from basename', () => {
    const result = resolveOptions({}, {}, '/home/user/my.cool.project');
    expect(result.sessionName).toBe('my_cool_project');
  });
});

describe('resolveAgent', () => {
  it('prefers the flag, then .dev.json, then $DEV_AGENT, then claude', () => {
    expect(resolveAgent('pi', { agent: 'opencode' }, { DEV_AGENT: 'codex' })).toBe('pi');
    expect(resolveAgent(undefined, { agent: 'opencode' }, { DEV_AGENT: 'codex' })).toBe('opencode');
    expect(resolveAgent(undefined, {}, { DEV_AGENT: 'codex' })).toBe('codex');
    expect(resolveAgent(undefined, {}, {})).toBe('claude');
  });
});
