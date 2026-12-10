import { execFile } from 'node:child_process';
import path from 'node:path';
import { type Entry, isEnvFileName, parseEnv } from './envfile.ts';
import { SenvError } from './run.ts';

/** Where a host keeps its secrets, unless --dir says otherwise. */
export const DEFAULT_REMOTE_DIR = '/var/lib/secrets';

/**
 * Run a script on the host as root, with sudo -n so a password prompt fails
 * instead of hanging. stdin carries any value written; stdout any value read.
 * Neither is ever printed: errors report the exit status and stderr only.
 */
export function sshRoot(host: string, script: string, args: string[], input = ''): Promise<Buffer> {
  // ssh joins its arguments into one remote command line, so each is quoted.
  const remote = ['sudo', '-n', 'sh', '-c', script, 'senv', ...args].map(shellQuote).join(' ');
  return new Promise((resolve, reject) => {
    const child = execFile(
      'ssh',
      ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, remote],
      { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = stderr.toString().trim().split('\n').slice(-3).join(' ');
          reject(new SenvError(`ssh to ${host} failed${detail ? `: ${detail}` : ''}.`));
        } else resolve(stdout);
      },
    );
    child.stdin?.end(input);
  });
}

export function shellQuote(arg: string): string {
  return `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** Each file's name and contents, NUL-separated, from one root shell. */
const READ_ALL = `cd "$1" || exit 1
for f in *; do
  [ -f "$f" ] || continue
  printf '%s\\0' "$f"; cat "$f"; printf '\\0'
done`;

/** Splits READ_ALL's output into file name and contents. */
export function splitBundle(bundle: string): Map<string, string> {
  const parts = bundle.split('\0');
  const files = new Map<string, string>();
  for (let i = 0; i + 1 < parts.length; i += 2) files.set(parts[i], parts[i + 1]);
  return files;
}

/** A remote file counts as an env file by name (.env, foo.env) or as `*.env`. */
export function isRemoteEnvFile(name: string): boolean {
  return isEnvFileName(name) || name.endsWith('.env');
}

/** Entries of every env file in the host's directory; `file` is the file name. */
export async function remoteEntries(host: string, dir: string): Promise<Entry[]> {
  const files = splitBundle((await sshRoot(host, READ_ALL, [dir])).toString('utf-8'));
  return [...files]
    .filter(([name]) => isRemoteEnvFile(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([file, contents]) =>
      Object.entries(parseEnv(contents)).map(([key, value]) => ({
        file,
        key,
        value,
        example: false,
      })),
    );
}

export async function readRemoteFile(host: string, file: string): Promise<string | null> {
  const out = await sshRoot(host, 'if [ -f "$1" ]; then printf 1; cat "$1"; fi', [file]);
  return out.length === 0 ? null : out.subarray(1).toString('utf-8');
}

/**
 * Replace the file with stdin, keeping its owner and mode (root, 0600 for a
 * new one), through a temporary file so a failed write leaves the old one.
 */
const WRITE = `umask 077
t="$1.senv-tmp"
cat > "$t" || { rm -f "$t"; exit 1; }
if [ -f "$1" ]; then chown --reference="$1" "$t" && chmod --reference="$1" "$t"; fi
mv "$t" "$1"`;

export async function writeRemoteFile(host: string, file: string, contents: string): Promise<void> {
  await sshRoot(host, WRITE, [file], contents);
}

/** A file argument with --host: a bare name lives in the directory. */
export function remotePath(file: string, dir: string): string {
  if (file.includes('/')) {
    if (!path.isAbsolute(file))
      throw new SenvError(`Give ${file} as a bare name or an absolute path.`);
    return file;
  }
  return path.posix.join(dir, file);
}
