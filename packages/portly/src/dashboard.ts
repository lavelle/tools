import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ensureOne, OpError, restart, snapshot, stop, type System } from './ops.ts';
import { RegistryError, type Registry } from './registry.ts';
import { snapshotProblems } from './status.ts';

// The butler, drawn in logo.svg at the package root: the favicon and the page header.
const LOGO = readFileSync(new URL('../logo.svg', import.meta.url), 'utf8');

export function isAllowedHost(host: string | undefined, port: number): boolean {
  return host === `localhost:${port}` || host === `127.0.0.1:${port}`;
}

/** JSON the page renders from; also `portly status --json`. */
export async function statusJson(registry: Registry, sys: System): Promise<unknown> {
  const snap = await snapshot(registry, sys);
  return {
    daemonUp: snap.daemonUp,
    groups: registry.groups,
    services: snap.services.map((s) => ({
      name: s.service.name,
      group: s.service.group,
      description: s.service.description,
      port: s.service.port,
      url: s.service.url,
      optional: s.service.optional ?? false,
      state: s.state,
      pid: s.pid ?? null,
      uptime: s.uptime ?? null,
      restarts: s.restarts ?? 0,
      problems: s.problems,
    })),
    problems: snapshotProblems(snap),
  };
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

export function startDashboard(registry: Registry, sys: System, port: number): void {
  const actions: Record<string, (name: string) => Promise<void>> = {
    start: async (name) => {
      const svc = registry.services.find((s) => s.name === name);
      if (!svc) throw new RegistryError(`no service ${name}`);
      const deps = (svc.dependsOn ?? []).map((d) => registry.services.find((s) => s.name === d)!);
      for (const dep of deps) await ensureOne(dep, sys, () => {});
      await ensureOne(svc, sys, () => {});
    },
    stop: (name) =>
      stop(
        registry.services.filter((s) => s.name === name),
        sys,
        () => {},
      ),
    restart: async (name) => {
      const svcs = registry.services.filter((s) => s.name === name);
      await restart(svcs, sys, () => {});
      for (const svc of svcs) await ensureOne(svc, sys, () => {});
    },
  };
  // Errors from the last action per service, shown until the next action on it.
  const lastError = new Map<string, string>();

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!isAllowedHost(req.headers.host, port)) {
      send(res, 403, 'text/plain', 'Forbidden host\n');
      return;
    }
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);
    if (req.method === 'GET' && url.pathname === '/') {
      send(res, 200, 'text/html; charset=utf-8', PAGE);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/favicon.svg') {
      send(res, 200, 'image/svg+xml', LOGO);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/status') {
      const body = (await statusJson(registry, sys)) as Record<string, unknown>;
      send(
        res,
        200,
        'application/json',
        JSON.stringify({ ...body, errors: Object.fromEntries(lastError) }),
      );
      return;
    }
    const logMatch = url.pathname.match(/^\/api\/logs\/([\w-]+)$/);
    if (req.method === 'GET' && logMatch) {
      const svc = registry.services.find((s) => s.name === logMatch[1]);
      if (!svc) return send(res, 404, 'text/plain', 'No such service\n');
      send(res, 200, 'text/plain; charset=utf-8', (await sys.logTail(svc, 300)).join('\n'));
      return;
    }
    const actionMatch = url.pathname.match(/^\/api\/(start|stop|restart)\/([\w-]+)$/);
    if (req.method === 'POST' && actionMatch) {
      const origin = req.headers.origin;
      if (origin && !isAllowedHost(origin.replace(/^https?:\/\//, ''), port)) {
        send(res, 403, 'text/plain', 'Forbidden origin\n');
        return;
      }
      const [, action, name] = actionMatch as [string, string, string];
      lastError.delete(name);
      // Starting can take minutes; the page follows progress through /api/status.
      actions[action]!(name).catch((err: unknown) => {
        lastError.set(
          name,
          err instanceof OpError || err instanceof Error ? err.message : String(err),
        );
      });
      send(res, 202, 'application/json', '{"ok":true}');
      return;
    }
    send(res, 404, 'text/plain', 'Not found\n');
  };

  createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      send(res, 500, 'text/plain', `${err instanceof Error ? err.message : String(err)}\n`);
    });
  }).listen(port, '127.0.0.1', () => {
    console.log(`portly dashboard on http://localhost:${port}`);
  });
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>portly</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
  :root { color-scheme: light dark; --dim: #8888; --ok: #2a9d4b; --warn: #c98a00; --bad: #d33; }
  body { font: 14px/1.4 -apple-system, system-ui, sans-serif; max-width: 980px; margin: 2rem auto; padding: 0 1rem; }
  h1 { font-size: 1.3rem; margin: 0 0 1rem; display: flex; align-items: center; gap: 0.6rem; }
  h1 img { width: 48px; height: 48px; }
  h2 { font-size: 1rem; margin: 1.6rem 0 0.4rem; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 0.35rem 0.5rem; border-top: 1px solid var(--dim); vertical-align: top; }
  td.port, td.state { font-variant-numeric: tabular-nums; white-space: nowrap; width: 1%; }
  .desc, .dim { color: GrayText; font-size: 0.9em; }
  .ready { color: var(--ok); } .starting, .stopping { color: var(--warn); } .crashed { color: var(--bad); }
  .stopped, .blocked, .unknown { color: GrayText; }
  .problem { color: var(--bad); font-size: 0.9em; white-space: pre-wrap; }
  button { font: inherit; padding: 0.1rem 0.5rem; margin-left: 0.2rem; }
  td.actions { white-space: nowrap; text-align: right; width: 1%; }
  #banner { color: var(--bad); }
  pre#log { white-space: pre-wrap; font-size: 12px; max-height: 60vh; overflow: auto; border: 1px solid var(--dim); padding: 0.5rem; }
</style>
</head>
<body>
<h1><img src="/favicon.svg" alt="">portly</h1>
<div id="banner"></div>
<div id="groups"></div>
<div id="problems"></div>
<h2 id="logtitle" hidden></h2>
<pre id="log" hidden></pre>
<script>
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const up = (s) => s == null ? '' : s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm' : Math.floor(s / 3600) + 'h';
let logName = null;

async function act(action, name) {
  await fetch('/api/' + action + '/' + name, { method: 'POST' });
  refresh();
}
async function showLog(name) {
  logName = logName === name ? null : name;
  refreshLog();
}
async function refreshLog() {
  const title = document.getElementById('logtitle'), log = document.getElementById('log');
  title.hidden = log.hidden = !logName;
  if (!logName) return;
  title.textContent = 'Log: ' + logName;
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 4;
  log.textContent = (await (await fetch('/api/logs/' + logName)).text()).replace(/\\x1b\\[[0-9;]*m/g, '');
  if (atBottom) log.scrollTop = log.scrollHeight;
}
async function refresh() {
  const data = await (await fetch('/api/status')).json();
  document.getElementById('banner').textContent = data.daemonUp ? '' : 'The process-compose daemon is not running.';
  document.getElementById('groups').innerHTML = data.groups.map((g) => {
    const rows = data.services.filter((s) => s.group === g.id).map((s) => {
      const running = ['ready', 'starting'].includes(s.state);
      const link = s.state === 'ready' ? '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.name) + '</a>' : esc(s.name);
      const problems = s.problems.concat(data.errors[s.name] ? [data.errors[s.name]] : []);
      const buttons = s.state === 'blocked' || s.group === 'portly' ? '' :
        (running ? '<button onclick="act(\\'restart\\',\\'' + s.name + '\\')">Restart</button><button onclick="act(\\'stop\\',\\'' + s.name + '\\')">Stop</button>'
                 : '<button onclick="act(\\'start\\',\\'' + s.name + '\\')">Start</button>') +
        '<button onclick="showLog(\\'' + s.name + '\\')">Log</button>';
      return '<tr><td class="port">' + s.port + '</td><td>' + link + ' <span class="desc">' + esc(s.description) + '</span>' +
        problems.map((p) => '<div class="problem">' + esc(p) + '</div>').join('') + '</td>' +
        '<td class="state ' + s.state + '">' + s.state + (s.uptime != null ? ' <span class="dim">' + up(s.uptime) + '</span>' : '') + '</td>' +
        '<td class="actions">' + buttons + '</td></tr>';
    }).join('');
    return '<h2>' + esc(g.name) + '</h2><table>' + rows + '</table>';
  }).join('');
  const strays = data.problems.filter((p) => p.includes('not in the registry'));
  document.getElementById('problems').innerHTML = strays.length ? '<h2>Not in the registry</h2>' + strays.map((p) => '<div class="problem">' + esc(p) + '</div>').join('') : '';
  refreshLog();
}
refresh();
setInterval(refresh, 2000);
</script>
</body>
</html>
`;
