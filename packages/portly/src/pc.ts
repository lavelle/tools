import { request } from 'node:http';
import { startHint } from './paths.ts';

/** The parts of process-compose's types.ProcessState that portly reads. */
export interface ProcessState {
  name: string;
  namespace: string[];
  /** Disabled, Pending, Running, Launching, Launched, Restarting, Terminating, Completed, Skipped, Error, ... */
  status: string;
  is_running: boolean;
  pid: number;
  restarts: number;
  exit_code: number;
  age: number;
}

export interface ComposeClient {
  processes(): Promise<ProcessState[]>;
  start(name: string): Promise<void>;
  stop(name: string): Promise<void>;
  restart(name: string): Promise<void>;
  reloadConfig(): Promise<void>;
}

export class DaemonDownError extends Error {
  override name = 'DaemonDownError';
  constructor(socket: string) {
    super(`The portly daemon is not running (no answer on ${socket}).\n` + startHint());
  }
}

export class ComposeApiError extends Error {
  override name = 'ComposeApiError';
}

export class SocketComposeClient implements ComposeClient {
  constructor(private readonly socket: string) {}

  private call<T>(method: string, path: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const req = request(
        { socketPath: this.socket, method, path, headers: { accept: 'application/json' } },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => (body += chunk));
          res.on('end', () => {
            const status = res.statusCode ?? 0;
            let parsed: unknown = undefined;
            try {
              parsed = body ? JSON.parse(body) : undefined;
            } catch {
              parsed = body;
            }
            if (status >= 400) {
              const message =
                parsed && typeof parsed === 'object' && 'error' in parsed
                  ? String((parsed as { error: unknown }).error)
                  : body;
              reject(new ComposeApiError(`${method} ${path}: ${status} ${message}`));
            } else {
              resolve(parsed as T);
            }
          });
        },
      );
      req.on('error', (err: NodeJS.ErrnoException) => {
        // FailedToOpenSocket is bun's code for both.
        if (['ENOENT', 'ECONNREFUSED', 'FailedToOpenSocket'].includes(err.code ?? '')) {
          reject(new DaemonDownError(this.socket));
        } else {
          reject(err);
        }
      });
      req.setTimeout(10_000, () => req.destroy(new Error(`${method} ${path}: timed out`)));
      req.end();
    });
  }

  async processes(): Promise<ProcessState[]> {
    const res = await this.call<{ data: ProcessState[] | null }>('GET', '/processes');
    return res.data ?? [];
  }

  async start(name: string): Promise<void> {
    await this.call('POST', `/process/start/${encodeURIComponent(name)}`);
  }

  async stop(name: string): Promise<void> {
    await this.call('PATCH', `/process/stop/${encodeURIComponent(name)}`);
  }

  async restart(name: string): Promise<void> {
    await this.call('POST', `/process/restart/${encodeURIComponent(name)}`);
  }

  async reloadConfig(): Promise<void> {
    await this.call('POST', '/project/configuration');
  }
}
