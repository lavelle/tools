import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { configCandidates, loadConfig } from './config.ts';
import { daemonCommand, launchdPlist, systemdUnit } from './daemon.ts';
import { DAEMON_LABEL, portlyPaths } from './paths.ts';

describe('configCandidates', () => {
  it('uses PORTLY_CONFIG alone when set', () => {
    expect(configCandidates({ PORTLY_CONFIG: '~/p.ts' }, '/h')).toEqual(['/h/p.ts']);
  });

  it('looks in XDG_CONFIG_HOME, then ~/.config, TypeScript first', () => {
    expect(configCandidates({ XDG_CONFIG_HOME: '/x' }, '/h')[0]).toBe('/x/portly/portly.config.ts');
    expect(configCandidates({}, '/h')).toContain('/h/.config/portly/portly.config.json5');
  });
});

describe('loadConfig', () => {
  const dir = mkdtempSync(join(tmpdir(), 'portly-config-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('loads a TypeScript config that imports defineConfig by package name', async () => {
    const file = join(dir, 'portly.config.ts');
    writeFileSync(
      file,
      `import { defineConfig } from '@lavelle/portly';
       const port: number = 3110;
       export default defineConfig({ groups: { a: { name: 'A', services: {
         web: { description: '', dir: '~', command: 'x', port } } } } });`,
    );
    const { config } = await loadConfig({ PORTLY_CONFIG: file }, '/h');
    expect(config.groups.a!.services.web!.port).toBe(3110);
  });

  it('loads JSON5', async () => {
    const file = join(dir, 'portly.config.json5');
    writeFileSync(file, `{ groups: {}, dashboard: false, }`);
    expect((await loadConfig({ PORTLY_CONFIG: file }, '/h')).config.dashboard).toBe(false);
  });

  it('explains a missing config', async () => {
    await expect(loadConfig({ PORTLY_CONFIG: join(dir, 'nope.ts') }, '/h')).rejects.toThrow(
      'No portly config found',
    );
  });
});

describe('portlyPaths', () => {
  it('logs to ~/Library/Logs on macOS and under the state dir elsewhere', () => {
    expect(portlyPaths('/h', 'darwin', {}).logDir).toBe('/h/Library/Logs/portly');
    expect(portlyPaths('/h', 'linux', {}).logDir).toBe('/h/.local/state/portly/logs');
    expect(portlyPaths('/h', 'linux', { XDG_STATE_HOME: '/s' }).socket).toBe('/s/portly/pc.sock');
  });
});

describe('service files', () => {
  const command = daemonCommand('/usr/bin/node', ['--import', 'tsx'], '/opt/portly/index.ts');

  it('runs the daemon the way portly itself was run', () => {
    expect(command).toEqual(['/usr/bin/node', '--import', 'tsx', '/opt/portly/index.ts', 'daemon']);
  });

  it('writes a launchd agent that keeps the PATH and escapes XML', () => {
    const plist = launchdPlist(command, '/a&b/bin:/usr/bin', '/h/Library/Logs/portly');
    expect(plist).toContain(`<string>${DAEMON_LABEL}</string>`);
    expect(plist).toContain('<string>/a&amp;b/bin:/usr/bin</string>');
    expect(plist).toContain('<string>daemon</string>');
    expect(plist).toContain('<string>/h/Library/Logs/portly/daemon.log</string>');
  });

  it('writes a systemd unit with the command quoted where needed', () => {
    const unit = systemdUnit(['/usr/bin/node', '/my dir/portly.js', 'daemon'], '/usr/bin');
    expect(unit).toContain('ExecStart=/usr/bin/node "/my dir/portly.js" daemon');
    expect(unit).toContain('Environment="PATH=/usr/bin"');
    expect(unit).toContain('Restart=always');
  });
});
