import { execFile } from 'node:child_process';
import { assertNotRestart } from './restart.ts';
import { sshTarget } from './settings.ts';

/**
 * Run a `ha` CLI command on the Home Assistant machine via SSH.
 * Passes through all arguments and streams stdout/stderr.
 */
export async function runSupervisorCommand(args: string[]): Promise<void> {
  assertNotRestart({ supervisorArgs: args });
  // Force a login shell so /etc/profile.d/ is sourced (sets SUPERVISOR_TOKEN)
  const haCommand = ['source /etc/profile && ha', ...args].join(' ');

  return new Promise((resolve, reject) => {
    const { host, port } = sshTarget();
    const proc = execFile('ssh', ['-p', String(port), host, haCommand], {
      maxBuffer: 10 * 1024 * 1024,
    });

    proc.stdout?.pipe(process.stdout);
    proc.stderr?.pipe(process.stderr);

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ha command exited with code ${code}`));
      }
    });

    proc.on('error', (err) => {
      reject(new Error(`SSH error: ${err.message}`));
    });
  });
}
