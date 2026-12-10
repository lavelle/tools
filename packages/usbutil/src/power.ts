import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { createInterface } from 'readline';

/**
 * uhubctl's full path, which a sudoers rule has to name: Homebrew's on Apple
 * silicon, then on Intel. $UHUBCTL overrides both.
 */
export const UHUBCTL_PATH =
  process.env.UHUBCTL ??
  ['/opt/homebrew/bin/uhubctl', '/usr/local/bin/uhubctl'].find((p) => existsSync(p)) ??
  '/opt/homebrew/bin/uhubctl';

/**
 * Run under one `sudo` with uhubctl's path as $0. Reads one "<location> <port> <on|off>"
 * request per line, runs uhubctl for it with its output on stderr, and answers on stdout
 * with uhubctl's exit status.
 */
export const HELPER_SCRIPT =
  'while read -r location port action; do ' +
  '"$0" -l "$location" -p "$port" -a "$action" -e >&2; echo "$?"; done';

const ARG_RE = /^[0-9][0-9.-]*$/;

/**
 * A root shell started once per run, so that switching several ports asks for the sudo
 * password once. Needed where sudo caches no credentials (`timestamp_timeout=0`), which would otherwise prompt for every uhubctl call.
 */
export class PowerHelper {
  private child: ChildProcess;
  private lines: AsyncIterator<string>;

  constructor(command: string[]) {
    // stderr is inherited so uhubctl's output shows; sudo prompts on /dev/tty, not stdin.
    this.child = spawn(command[0], command.slice(1), { stdio: ['pipe', 'pipe', 'inherit'] });
    // Writing after the helper has exited (e.g. a wrong password) raises EPIPE here;
    // run() reports that as the stdout closing instead.
    this.child.stdin!.on('error', () => {});
    this.lines = createInterface({ input: this.child.stdout! })[Symbol.asyncIterator]();
  }

  async run(location: string, port: string, action: 'on' | 'off'): Promise<void> {
    if (!ARG_RE.test(location) || !ARG_RE.test(port)) {
      throw new Error(`invalid hub location or port: ${location} ${port}`);
    }
    this.child.stdin!.write(`${location} ${port} ${action}\n`);
    const { value, done } = await this.lines.next();
    if (done) throw new Error('the sudo helper exited before switching the port');
    if (value !== '0') throw new Error(`uhubctl exited with status ${value}`);
  }

  close(): void {
    this.child.stdin!.end();
  }
}

let helper: PowerHelper | null = null;
let passwordless: boolean | undefined;

/** True when sudoers lets uhubctl run without a password. */
function uhubctlIsPasswordless(): boolean {
  if (passwordless === undefined) {
    try {
      execFileSync('sudo', ['-n', '-l', UHUBCTL_PATH, '-l', '0', '-p', '1', '-a', 'on', '-e'], {
        stdio: 'ignore',
      });
      passwordless = true;
    } catch {
      passwordless = false;
    }
  }
  return passwordless;
}

export async function setPortPower(location: string, port: string, on: boolean): Promise<void> {
  const action = on ? 'on' : 'off';
  if (uhubctlIsPasswordless()) {
    execFileSync('sudo', [UHUBCTL_PATH, '-l', location, '-p', port, '-a', action, '-e'], {
      stdio: 'inherit',
    });
    return;
  }
  helper ??= new PowerHelper(['sudo', '/bin/sh', '-c', HELPER_SCRIPT, UHUBCTL_PATH]);
  await helper.run(location, port, action);
}

/** Stop the root helper, if one was started, so the process can exit. */
export function closePortPower(): void {
  helper?.close();
  helper = null;
}
