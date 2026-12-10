import { execFileSync } from 'node:child_process';

export interface Listener {
  port: number;
  pid: number;
  command: string;
  /** Working directory of the process, or "?" when lsof could not read it. */
  cwd: string;
}

export interface Proc {
  pid: number;
  ppid: number;
}

/**
 * `lsof -iTCP -sTCP:LISTEN -nP +c 0 -F pcn`: a p<pid> line, then c<command>, then an
 * n<address> line per socket. One entry per port and pid, since IPv4 and IPv6 listeners
 * on the same port appear twice.
 */
export function parseListeners(output: string): Omit<Listener, 'cwd'>[] {
  const seen = new Set<string>();
  const result: Omit<Listener, 'cwd'>[] = [];
  let pid = 0;
  let command = '';
  for (const line of output.split('\n')) {
    const value = line.slice(1);
    if (line.startsWith('p')) pid = parseInt(value, 10);
    else if (line.startsWith('c')) command = value.replace(/\\x20/g, ' ');
    else if (line.startsWith('n')) {
      const port = parseInt(value.slice(value.lastIndexOf(':') + 1), 10);
      const key = `${port}:${pid}`;
      if (!Number.isNaN(port) && !seen.has(key)) {
        seen.add(key);
        result.push({ port, pid, command });
      }
    }
  }
  return result.sort((a, b) => a.port - b.port || a.pid - b.pid);
}

/** `lsof -a -d cwd -p <pids> -Fn`: p<pid> then n<path>. */
export function parseCwds(output: string): Map<number, string> {
  const cwds = new Map<number, string>();
  let pid = 0;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = parseInt(line.slice(1), 10);
    else if (line.startsWith('n')) cwds.set(pid, line.slice(1));
  }
  return cwds;
}

export function parseProcs(output: string): Proc[] {
  const procs: Proc[] = [];
  for (const line of output.split('\n')) {
    const match = line.match(/^\s*(\d+)\s+(\d+)/);
    if (match) procs.push({ pid: parseInt(match[1]!, 10), ppid: parseInt(match[2]!, 10) });
  }
  return procs;
}

/** The root and every process below it. */
export function descendants(procs: Proc[], root: number): Set<number> {
  const children = new Map<number, number[]>();
  for (const p of procs) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
  const result = new Set<number>();
  const queue = [root];
  while (queue.length > 0) {
    const pid = queue.shift()!;
    if (result.has(pid)) continue;
    result.add(pid);
    queue.push(...(children.get(pid) ?? []));
  }
  return result;
}

function run(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (err) {
    // lsof exits 1 when nothing matches, and still prints what it found.
    const stdout = (err as { stdout?: string }).stdout;
    return typeof stdout === 'string' ? stdout : '';
  }
}

export function listListeners(): Listener[] {
  const listeners = parseListeners(
    run('lsof', ['-iTCP', '-sTCP:LISTEN', '-nP', '+c', '0', '-F', 'pcn']),
  );
  if (listeners.length === 0) return [];
  const pids = [...new Set(listeners.map((l) => l.pid))].join(',');
  const cwds = parseCwds(run('lsof', ['-a', '-d', 'cwd', '-p', pids, '-Fn']));
  return listeners.map((l) => ({ ...l, cwd: cwds.get(l.pid) ?? '?' }));
}

export function listProcs(): Proc[] {
  return parseProcs(run('ps', ['-Ao', 'pid=,ppid=']));
}
