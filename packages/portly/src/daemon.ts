import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { DAEMON_LABEL, type PortlyPaths, SYSTEMD_UNIT } from './paths.ts';

/**
 * Runs process-compose in the foreground on portly's socket. This is what the
 * launchd agent or systemd unit runs. Every service inherits this process's
 * environment, which is why `portly install` records PATH.
 */
export async function runDaemon(paths: PortlyPaths, writeComposeFile: () => Promise<unknown>) {
  await mkdir(paths.stateDir, { recursive: true });
  await mkdir(paths.logDir, { recursive: true });
  await writeComposeFile();
  // A socket left by a daemon that was killed outright would stop the new one binding.
  await rm(paths.socket, { force: true });
  const child = spawn(
    'process-compose',
    [
      'up',
      '--config',
      paths.composeFile,
      '--unix-socket',
      paths.socket,
      '--keep-project',
      // Each project loads its own .env; process-compose must not hand one
      // project's keys to every service.
      '--disable-dotenv',
    ],
    { stdio: 'inherit' },
  );
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('error', (err) => {
    console.error(`portly: could not run process-compose: ${err.message}`);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}

/** The command that runs `portly daemon`, the same way this process was run. */
export function daemonCommand(
  execPath = process.execPath,
  execArgv = process.execArgv,
  script = process.argv[1] ?? '',
): string[] {
  return [execPath, ...execArgv, script, 'daemon'];
}

const xml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function launchdPlist(command: string[], path: string, logDir: string): string {
  const args = command.map((a) => `    <string>${xml(a)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- Written by portly install. Remove with portly uninstall. -->
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${DAEMON_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(path)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(join(logDir, 'daemon.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(join(logDir, 'daemon.log'))}</string>
</dict>
</plist>
`;
}

const quote = (a: string): string =>
  /^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`;

export function systemdUnit(command: string[], path: string): string {
  return `# Written by portly install. Remove with portly uninstall.
[Unit]
Description=portly: every dev server on a fixed port

[Service]
ExecStart=${command.map(quote).join(' ')}
Environment="PATH=${path}"
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;
}

function run(cmd: string, args: string[]): void {
  const result = spawnSync(cmd, args, { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
}

const plistPath = (home: string): string =>
  join(home, 'Library/LaunchAgents', `${DAEMON_LABEL}.plist`);
const unitPath = (home: string): string => join(home, '.config/systemd/user', SYSTEMD_UNIT);

/** Writes and loads the launchd agent (macOS) or systemd user unit (Linux). */
export async function install(paths: PortlyPaths, home = homedir()): Promise<string> {
  const command = daemonCommand();
  const path = process.env.PATH ?? '/usr/bin:/bin';
  await mkdir(paths.logDir, { recursive: true });
  if (process.platform === 'darwin') {
    const file = plistPath(home);
    const domain = `gui/${userInfo().uid}`;
    if (existsSync(file)) spawnSync('launchctl', ['bootout', `${domain}/${DAEMON_LABEL}`]);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, launchdPlist(command, path, paths.logDir));
    run('launchctl', ['bootstrap', domain, file]);
    return file;
  }
  if (process.platform === 'linux') {
    const file = unitPath(home);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, systemdUnit(command, path));
    run('systemctl', ['--user', 'daemon-reload']);
    run('systemctl', ['--user', 'enable', '--now', SYSTEMD_UNIT]);
    return file;
  }
  throw new Error(`portly install supports macOS and Linux, not ${process.platform}.`);
}

export async function uninstall(home = homedir()): Promise<string | null> {
  if (process.platform === 'darwin') {
    const file = plistPath(home);
    if (!existsSync(file)) return null;
    spawnSync('launchctl', ['bootout', `gui/${userInfo().uid}/${DAEMON_LABEL}`]);
    await rm(file);
    return file;
  }
  if (process.platform === 'linux') {
    const file = unitPath(home);
    if (!existsSync(file)) return null;
    spawnSync('systemctl', ['--user', 'disable', '--now', SYSTEMD_UNIT]);
    await rm(file);
    spawnSync('systemctl', ['--user', 'daemon-reload']);
    return file;
  }
  return null;
}
