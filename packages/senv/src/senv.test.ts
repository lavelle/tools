import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { describeEntry, fingerprint } from './describe.ts';
import {
  type Entry,
  findEnvFiles,
  loadEntries,
  parseEnv,
  quoteValue,
  removeKey,
  setKey,
} from './envfile.ts';
import { buildNeedles, maskText, MaskStream } from './mask.ts';
import { placeholderKeys, refusalReason, resolveKey, runMasked, substitute } from './run.ts';

// Fake values only.
const SECRET = 'sk-or-v1-0123456789abcdef0123456789abcdef';
const OTHER = 'sk_live_fedcba9876543210';

const entry = (key: string, value: string, file = '.env', example = false): Entry => ({
  file,
  key,
  value,
  example,
});

describe('envfile', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'senv-test-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('finds env files and skips node_modules', () => {
    mkdirSync(path.join(root, 'apps/web'), { recursive: true });
    mkdirSync(path.join(root, 'node_modules/pkg'), { recursive: true });
    for (const file of [
      '.env',
      '.env.local',
      '.envrc',
      'apps/web/.dev.vars',
      'apps/web/.env.example',
      'node_modules/pkg/.env',
      'notes.env',
      '.environment',
    ]) {
      writeFileSync(path.join(root, file), `KEY=${SECRET}\n`);
    }
    expect(findEnvFiles(root)).toEqual([
      '.env',
      '.env.local',
      '.envrc',
      'apps/web/.dev.vars',
      'apps/web/.env.example',
    ]);
    const entries = loadEntries(root, findEnvFiles(root));
    expect(entries.find((e) => e.file === 'apps/web/.env.example')?.example).toBe(true);
    expect(entries.find((e) => e.file === '.env')?.example).toBe(false);
  });

  it('parses quotes, export and multiline values', () => {
    const parsed = parseEnv(
      ['# comment', 'export A=plain', 'B="dq value"', "C='sq'", 'D="line1\\nline2"'].join('\n'),
    );
    expect(parsed).toEqual({ A: 'plain', B: 'dq value', C: 'sq', D: 'line1\nline2' });
  });

  it.each([SECRET, 'has space', 'has#hash', `it's`, 'say "hi"', 'two\nlines', ''])(
    'quotes %j so it parses back unchanged',
    (value) => {
      expect(parseEnv(`K=${quoteValue(value)}`).K).toBe(value);
    },
  );

  it('refuses a value with both quote characters', () => {
    expect(() => quoteValue(`'"`)).toThrow();
  });

  it('replaces a key in place, keeping comments, order and export', () => {
    const before = '# top\nA=1\nexport B=old\nC=3';
    expect(setKey(before, 'B', 'new value')).toBe("# top\nA=1\nexport B='new value'\nC=3");
  });

  it('appends a new key', () => {
    expect(setKey('A=1', 'B', '2')).toBe('A=1\nB=2\n');
    expect(setKey('', 'B', '2')).toBe('B=2\n');
  });

  it('does not touch a key that only shares a prefix', () => {
    expect(setKey('API_KEY_2=x\n', 'API_KEY', 'y')).toBe('API_KEY_2=x\nAPI_KEY=y\n');
  });

  it('refuses to edit a multiline value', () => {
    expect(() => setKey('K="a\nb"\n', 'K', 'x')).toThrow(/multiline/);
  });

  it('removes a key', () => {
    expect(removeKey('A=1\nB=2\n', 'A')).toBe('B=2\n');
    expect(removeKey('A=1\n', 'Z')).toBeNull();
  });
});

describe('describe', () => {
  it('shows a prefix only for long values', () => {
    expect(describeEntry(entry('K', SECRET)).prefix).toBe('sk-or-v1');
    expect(describeEntry(entry('K', 'hunter2hunter2')).prefix).toBeNull();
  });

  it('gives equal values equal fingerprints', () => {
    expect(fingerprint(SECRET)).toBe(fingerprint(SECRET));
    expect(fingerprint(SECRET)).not.toBe(fingerprint(OTHER));
  });
});

describe('mask', () => {
  const needles = buildNeedles([entry('API_KEY', SECRET), entry('PORT', '3000')]);

  it('masks the value and its encoded forms', () => {
    const base64 = Buffer.from(SECRET).toString('base64');
    const text = `a ${SECRET} b ${base64} c ${encodeURIComponent(SECRET)}`;
    expect(maskText(text, needles)).toBe('a [senv:API_KEY] b [senv:API_KEY] c [senv:API_KEY]');
  });

  it('leaves short values alone', () => {
    expect(maskText('listening on 3000', needles)).toBe('listening on 3000');
  });

  async function streamThrough(chunks: string[]): Promise<string> {
    const stream = new MaskStream(needles);
    const out: string[] = [];
    stream.on('data', (d: Buffer | string) => out.push(d.toString()));
    const done = new Promise((resolve) => stream.on('end', resolve));
    for (const chunk of chunks) stream.write(Buffer.from(chunk));
    stream.end();
    await done;
    return out.join('');
  }

  it('masks a value split across chunks', async () => {
    const text = `token=${SECRET} done`;
    const out = await streamThrough([text.slice(0, 15), text.slice(15, 30), text.slice(30)]);
    expect(out).toBe('token=[senv:API_KEY] done');
  });

  it('flushes a held tail that turned out not to be a secret', async () => {
    expect(await streamThrough(['ends with sk-or', '-nope'])).toBe('ends with sk-or-nope');
    expect(await streamThrough(['ends with sk-or'])).toBe('ends with sk-or');
  });
});

describe('resolveKey', () => {
  it('picks the value when every file agrees', () => {
    const entries = [entry('K', SECRET, '.env'), entry('K', SECRET, '.env.local')];
    expect(resolveKey(entries, 'K').value).toBe(SECRET);
  });

  it('refuses when files disagree, without printing either value', () => {
    const entries = [entry('K', SECRET, '.env'), entry('K', OTHER, '.env.local')];
    expect(() => resolveKey(entries, 'K')).toThrow(/--file/);
    try {
      resolveKey(entries, 'K');
    } catch (err) {
      expect(String(err)).not.toContain(SECRET);
      expect(String(err)).not.toContain(OTHER);
    }
    expect(resolveKey(entries, 'K', '.env.local').value).toBe(OTHER);
  });

  it('ignores example files unless named', () => {
    const entries = [entry('K', 'placeholder-value', '.env.example', true)];
    expect(() => resolveKey(entries, 'K')).toThrow(/not set/);
  });
});

describe('placeholders', () => {
  it('finds and substitutes keys', () => {
    const args = ['cf', '--text', '{{API_KEY}}', 'prefix-{{OTHER}}-suffix'];
    expect(placeholderKeys(args)).toEqual(['API_KEY', 'OTHER']);
    const values = new Map([
      ['API_KEY', SECRET],
      ['OTHER', 'x'],
    ]);
    expect(substitute(args, values)).toEqual(['cf', '--text', SECRET, 'prefix-x-suffix']);
  });
});

describe('refusalReason', () => {
  it.each([
    ['echo', '{{K}}'],
    ['/bin/cat'],
    ['printenv'],
    ['bash', '-c', 'echo $K'],
    ['python3', '-c', 'print(1)'],
    ['env'],
    ['env', 'FOO=1'],
    ['env', 'FOO=1', 'echo', '{{K}}'],
    ['sudo', '-E', 'printf', '%s', '{{K}}'],
    ['xargs', '-I', '{}', 'sh', '-c', 'echo {}'],
    ['nice', '-n', '10', 'tee', 'out'],
    ['pbcopy'],
    [],
  ])('refuses %j', (...args) => {
    expect(refusalReason(args)).not.toBeNull();
  });

  it.each([
    ['curl', '-o', '{{K}}'],
    ['tool', '--output={{K}}'],
  ])('refuses a value as an output path in %j', (...args) => {
    expect(refusalReason(args)).toMatch(/output path/);
  });

  it.each([
    ['cf', 'workers', 'secrets', 'update', 'K', '--text', '{{K}}'],
    ['wrangler', 'secret', 'put', 'K'],
    ['env', 'FOO=1', 'wrangler', 'secret', 'put', 'K'],
    ['curl', '-H', 'Authorization: Bearer {{K}}', 'https://api.example.test'],
  ])('allows %j', (...args) => {
    expect(refusalReason(args)).toBeNull();
  });
});

describe('runMasked', () => {
  function collect(): { stream: Writable; text: () => string } {
    const chunks: string[] = [];
    const stream = new PassThrough();
    stream.on('data', (d: Buffer) => chunks.push(d.toString()));
    return { stream, text: () => chunks.join('') };
  }

  it('masks output, passes stdin and returns the exit code', async () => {
    const out = collect();
    const err = collect();
    // A shell is refused by `senv run`, but runMasked itself is policy free.
    const code = await runMasked({
      args: ['sh', '-c', 'read v; echo "got $v"; echo "env $K" >&2; exit 3'],
      env: new Map([['K', SECRET]]),
      stdin: `${SECRET}\n`,
      needles: buildNeedles([entry('K', SECRET)]),
      stdout: out.stream,
      stderr: err.stream,
    });
    expect(code).toBe(3);
    expect(out.text()).toBe('got [senv:K]\n');
    expect(err.text()).toBe('env [senv:K]\n');
  });

  it('reports a missing command without the arguments', async () => {
    await expect(
      runMasked({
        args: ['senv-no-such-command', SECRET],
        env: new Map(),
        needles: [],
      }),
    ).rejects.toThrow(/^Could not run senv-no-such-command: ENOENT$/);
  });
});

describe('remote', async () => {
  const { isRemoteEnvFile, remotePath, shellQuote, splitBundle } = await import('./remote.ts');

  it('splits the bundle of file names and contents', () => {
    const files = splitBundle('a.env\0KEY=1\n\0b.env\0\0');
    expect([...files]).toEqual([
      ['a.env', 'KEY=1\n'],
      ['b.env', ''],
    ]);
    expect(splitBundle('').size).toBe(0);
  });

  it('counts *.env and ordinary env file names as env files', () => {
    expect(isRemoteEnvFile('agent-proxy.env')).toBe(true);
    expect(isRemoteEnvFile('.env')).toBe(true);
    expect(isRemoteEnvFile('ntfy-alice-password')).toBe(false);
  });

  it('resolves bare names in the directory and refuses relative paths', () => {
    expect(remotePath('agent-proxy.env', '/var/lib/secrets')).toBe(
      '/var/lib/secrets/agent-proxy.env',
    );
    expect(remotePath('/etc/x.env', '/var/lib/secrets')).toBe('/etc/x.env');
    expect(() => remotePath('sub/x.env', '/var/lib/secrets')).toThrow();
  });

  it('quotes arguments for the remote shell', () => {
    expect(shellQuote("it's")).toBe(`'it'\\''s'`);
  });
});
