import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

// The PreToolUse hooks are shell scripts that read the tool call as JSON on
// stdin and print a deny decision (or nothing at all) on stdout. They are
// pattern matching against arbitrary shell commands, which is exactly the kind
// of thing that quietly stops matching after an edit, so drive the real
// scripts rather than reimplementing the patterns here.

const pluginsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'claude');

/** The path of a hook script, in whichever plugin's hooks/ directory holds it. */
function hookPath(script: string): string {
  for (const plugin of readdirSync(pluginsDir)) {
    const candidate = join(pluginsDir, plugin, 'hooks', script);
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`No hook named ${script}`);
}

// Assembled rather than written out, so a Bash tool call carrying this file's
// contents does not trip the email guard of whoever is editing it.
const EMAIL = `someone${'@'}example.com`;

// A stand-in senv on PATH, so deny-env-read gives its senv advice. The global
// git config is hidden, so the email guard protects only EMAIL.
const fakeBin = mkdtempSync(join(tmpdir(), 'agent-guards-bin-'));
writeFileSync(join(fakeBin, 'senv'), '#!/bin/sh\n');
chmodSync(join(fakeBin, 'senv'), 0o755);
const hookEnv: NodeJS.ProcessEnv = {
  ...process.env,
  PATH: `${fakeBin}:${process.env.PATH}`,
  GIT_CONFIG_GLOBAL: '/dev/null',
  AGENT_GUARDS_EMAILS: EMAIL,
  AGENT_GUARDS_DISABLE: '',
  AGENT_GUARDS_PROTECTED_BRANCHES: '',
};
delete hookEnv.AGENT_GUARDS_PROTECTED_BRANCHES;

afterAll(() => rmSync(fakeBin, { recursive: true, force: true }));

type ToolInput = Record<string, string>;

function runHook(
  script: string,
  toolName: string,
  toolInput: ToolInput,
  env: NodeJS.ProcessEnv = hookEnv,
): string | null {
  const result = spawnSync('bash', [hookPath(script)], {
    input: JSON.stringify({ tool_name: toolName, tool_input: toolInput }),
    encoding: 'utf8',
    env,
  });

  expect(result.status, result.stderr).toBe(0);

  if (result.stdout.trim() === '') return null;

  const output = JSON.parse(result.stdout).hookSpecificOutput;
  expect(output.hookEventName).toBe('PreToolUse');
  expect(output.permissionDecision).toBe('deny');
  return output.permissionDecisionReason;
}

const kill = (command: string): string | null => runHook('deny-kill.sh', 'Bash', { command });
const todoBash = (command: string): string | null =>
  runHook('deny-todo-write.sh', 'Bash', { command });
const todoFile = (toolName: string, filePath: string): string | null =>
  runHook('deny-todo-write.sh', toolName, { file_path: filePath });

// Assembled rather than written out, so running the test suite does not itself
// trip the hook when a Bash tool call carries this file's contents.
const TODO = `TODO${'.'}md`;

describe('deny-kill.sh', () => {
  it.each([
    'kill 123',
    'kill -9 $(pgrep node)',
    'pkill -f espanso',
    'killall Finder',
    'sudo killall -HUP mDNSResponder',
    // The point of matching the whole command rather than its first word.
    'ps aux | grep node | xargs kill',
    'docker kill web',
    'systemctl kill nginx',
    'launchctl kill SIGTERM gui/501/com.example',
    '/bin/kill 123',
    'echo $(kill 123)',
    'for p in 1 2; do kill "$p"; done',
    "bash -c 'kill 123'",
    'sh -c "sleep 1 && pkill node"',
    `bash -c "sh -c 'kill 1'"`,
    'eval kill 123',
    // shfmt cannot parse this, so the hook falls back to matching raw text.
    'kill 123 (',
  ])('denies %s', (command) => {
    expect(kill(command)).toContain('Killing processes is not allowed');
  });

  it('tells the model not to route around the block', () => {
    expect(kill('kill 123')).toMatch(/do NOT look for a way around/i);
  });

  it.each([
    // "kill" inside a longer word, or as part of a path or flag.
    'pnpm lint:agent-config',
    'ls .claude/skills',
    'rg "skill" .agents',
    'git commit -m "add skill"',
    'echo overkill',
    'timeout --kill-after=5 10 sleep 30',
    'pnpm test',
    // The word inside quoted text, which is one word to the shell.
    'git commit -m "dev: add shutdown command to kill all tmux sessions"',
    `git commit -m "$(printf 'kill\\nall')"`,
    "rg -n -i 'killing processes|kill' src",
    `bash -c "echo 'will not kill anything'"`,
  ])('allows %s', (command) => {
    expect(kill(command)).toBeNull();
  });
});

describe('deny-stdin-wait.sh', () => {
  const stdin = (command: string): string | null =>
    runHook('deny-stdin-wait.sh', 'Bash', { command });

  it.each([
    'cat > a.txt',
    'cat >> a.txt; echo done',
    'cat -',
    'tee out.log',
    'sd foo bar',
    'sd -f i foo bar',
    'x=$(cat)',
    'echo "$(cat)"',
  ])('denies %s', (command) => {
    expect(stdin(command)).toContain('would hang');
  });

  it.each([
    'cat a.txt',
    'cat -n a.txt',
    'cat "$f"',
    "cat <<'EOF' > a.txt\nhi\nEOF",
    'cat <<< hi',
    'cat < in.txt > out.txt',
    'echo x | tee b',
    'make |& tee build.log',
    'sd foo bar file.ts',
    'sd -f i foo bar file.ts',
    'sd foo bar < f',
    '{ cat; tee x; } < f',
    'while read -r l; do cat; done < f',
    'git commit -m "cat > x"',
  ])('allows %s', (command) => {
    expect(stdin(command)).toBeNull();
  });
});

describe('deny-rm-recursive.sh', () => {
  const rm = (command: string): string | null =>
    runHook('deny-rm-recursive.sh', 'Bash', { command });

  it.each([
    'rm -rf node_modules',
    'rm -fr dist',
    'rm -r build',
    'rm -R build',
    'rm --recursive build',
    'rm -f -r build',
    'rm -vrf build',
    'sudo rm -rf /opt/thing',
    '/bin/rm -rf build',
    'fd -t d cache | xargs rm -rf',
    'cd foo && rm -rf bar',
    'echo $(rm -rf x)',
    "bash -c 'rm -rf x'",
    'eval rm -rf x',
    // shfmt cannot parse this, so the hook falls back to matching raw text.
    'rm -rf x (',
  ])('denies %s', (command) => {
    expect(rm(command)).toContain('trash');
  });

  it.each([
    'rm file.txt',
    'rm -f a.txt b.txt',
    'rm -- -r',
    'rmdir build',
    'trash build',
    'git rm -r --cached dist',
    'git commit -m "stop using rm -rf in setup"',
    "rg 'rm -rf' scripts",
    'pnpm test',
  ])('allows %s', (command) => {
    expect(rm(command)).toBeNull();
  });
});

describe('deny-todo-write.sh', () => {
  it.each([
    ['Write', `/Users/alice/code/app/${TODO}`],
    ['Write', TODO],
    ['Edit', `./${TODO}`],
    ['Edit', `docs/${TODO.toLowerCase()}`],
    ['MultiEdit', `nested/dir/${TODO}`],
    ['NotebookEdit', TODO],
  ])('denies %s on %s', (toolName, filePath) => {
    expect(todoFile(toolName, filePath)).toContain('belongs to the user');
  });

  it.each([
    ['Write', 'NOTES.md'],
    ['Write', `docs/${TODO}S.md`],
    ['Write', `${TODO}.bak`],
    // Reading is explicitly allowed.
    ['Read', TODO],
    ['Glob', TODO],
  ])('allows %s on %s', (toolName, filePath) => {
    expect(todoFile(toolName, filePath)).toBeNull();
  });

  it('tells the model not to route around the block', () => {
    const reason = todoFile('Write', TODO);
    expect(reason).toMatch(/do NOT look for a way around/i);
    expect(reason).toMatch(/reading .* is fine/i);
  });

  describe('bash write routes', () => {
    it.each([
      // The heredoc that motivated widening this hook past redirection.
      [`python3 - <<'PY'\np='${TODO}'\nopen(p,'w').write(s)\nPY`],
      [`echo hi > ${TODO}`],
      [`cat >> docs/${TODO}`],
      [`touch ${TODO}`],
      [`sed -i '' 's/a/b/' ${TODO}`],
      [`sd '\\[ \\]' '[x]' ${TODO}`],
      [`perl -pi -e 's/a/b/' ${TODO}`],
      [`uv run edit.py ${TODO}`],
      [`node -e "require('fs').writeFileSync('${TODO}','x')"`],
      [`bun run patch.ts ${TODO}`],
      [`cp /tmp/new.md ${TODO}`],
      [`mv ${TODO}.bak ${TODO}`],
      [`tee ${TODO} < /tmp/x`],
    ])('denies %s', (command) => {
      expect(todoBash(command)).toContain('belongs to the user');
    });
  });

  describe('bash reads', () => {
    it.each([
      [`cat ${TODO}`],
      [`rg -n vocab ${TODO}`],
      // Read-only sed must survive, or the model gets denied while obeying.
      [`sed -n 28,42p ${TODO}`],
      [`bat docs/${TODO}`],
      [`wc -l ${TODO}`],
      [`grep -c '\\[ \\]' ${TODO}`],
      [`git diff ${TODO}`],
      [`ls -l ${TODO}`],
    ])('allows %s', (command) => {
      expect(todoBash(command)).toBeNull();
    });
  });

  it.each([['echo x > NOTES.md'], ['python3 build.py'], ['pnpm typecheck']])(
    'ignores unrelated command %s',
    (command) => {
      expect(todoBash(command)).toBeNull();
    },
  );
});

describe('deny-email-leak.sh', () => {
  const leak = (toolName: string, toolInput: Record<string, string>): string | null =>
    runHook('deny-email-leak.sh', toolName, toolInput);

  it.each([
    // The call that motivated this hook.
    `curl -sSfL -A 'icon-fetch/1.0 (${EMAIL})' -o x.svg "https://commons.wikimedia.org/x.svg"`,
    `wget --header "From: ${EMAIL}" example.com`,
    `curl "https://api.example.com/?email=${EMAIL.replace('@', '%40')}"`,
    `curl -A "${EMAIL.toUpperCase()}" example.com`,
    `uv run python -c "import requests; requests.get(u, headers={'UA': '${EMAIL}'})"`,
    `ssh host "echo ${EMAIL}"`,
  ])('denies %s', (command) => {
    expect(leak('Bash', { command })).toContain('email address');
  });

  it('denies WebFetch with the address in the URL', () => {
    expect(leak('WebFetch', { url: `https://example.com/?e=${EMAIL}`, prompt: 'x' })).toContain(
      'email address',
    );
  });

  it('denies WebSearch with the address in the query', () => {
    expect(leak('WebSearch', { query: `${EMAIL} breach` })).toContain('email address');
  });

  it.each([
    `rg ${EMAIL} .`,
    `git config user.email ${EMAIL}`,
    `git log --author=${EMAIL}`,
    'curl -A "my-script/1.0" https://example.com',
  ])('allows %s', (command) => {
    expect(leak('Bash', { command })).toBeNull();
  });

  it('allows WebFetch without the address', () => {
    expect(leak('WebFetch', { url: 'https://example.com', prompt: 'x' })).toBeNull();
  });

  it('protects nothing when no address is configured', () => {
    const env = { ...hookEnv, AGENT_GUARDS_EMAILS: '' };
    expect(
      runHook('deny-email-leak.sh', 'Bash', { command: `curl -A "${EMAIL}" x.com` }, env),
    ).toBeNull();
  });
});

describe('AGENT_GUARDS_DISABLE', () => {
  it('skips a guard named in the list', () => {
    const env = { ...hookEnv, AGENT_GUARDS_DISABLE: 'deny-stdin-wait,deny-kill' };
    expect(runHook('deny-kill.sh', 'Bash', { command: 'kill 123' }, env)).toBeNull();
  });

  it('leaves guards not named in the list alone', () => {
    const env = { ...hookEnv, AGENT_GUARDS_DISABLE: 'deny-killall' };
    expect(runHook('deny-kill.sh', 'Bash', { command: 'kill 123' }, env)).not.toBeNull();
  });
});

describe('deny-env-read.sh', () => {
  const envBash = (command: string): string | null =>
    runHook('deny-env-read.sh', 'Bash', { command });
  const envTool = (toolName: string, toolInput: Record<string, string>): string | null =>
    runHook('deny-env-read.sh', toolName, toolInput);

  it.each([
    'cat .env',
    'cat ./.env.local',
    `grep '^OPENROUTER_NUMBERS_KEY=' .env | cut -d= -f2-`,
    // The command that motivated the hook.
    `KEY=$(grep '^OPENROUTER_NUMBERS_KEY=' .env | cut -d= -f2- | tr -d '"'"'"); cf workers secrets update OPENROUTER_NUMBERS_KEY --worker my-worker --type secret_text --text "$KEY"`,
    'source .env',
    '. apps/web/.env.production',
    'set -a; . ./.env; set +a',
    'X=$(< .env)',
    'while read -r line; do :; done < .dev.vars',
    'cat "$HOME/project/.envrc"',
    'docker run --env-file=.env image',
    'ls .env*',
    'git diff .env',
    `bash -c 'cat .env'`,
    `sh -c "grep KEY .dev.vars"`,
    'eval cat .env',
    'senv run -- cf "$(cat .env)"',
    // shfmt cannot parse this, so the hook falls back to matching raw text.
    'cat .env (',
  ])('denies %s', (command) => {
    expect(envBash(command)).toContain('senv');
  });

  it('tells the model not to route around the block', () => {
    expect(envBash('cat .env')).toMatch(/do NOT look for a way around/i);
  });

  it.each([
    'senv ls',
    'senv ls --file .env.local',
    `senv run -- cf workers secrets update K --text '{{K}}'`,
    'senv set .env PORT=3000',
    'cat .env.example',
    'cp .env.example /dev/null',
    'rg process.env src',
    'rg -n "import.meta.env" .',
    'git commit -m "read config from .env"',
    'cat .environment',
    'cat notes.env',
    'pnpm test',
  ])('allows %s', (command) => {
    expect(envBash(command)).toBeNull();
  });

  it.each([
    ['Read', { file_path: '/repo/.env' }],
    ['Read', { file_path: 'apps/web/.dev.vars' }],
    ['Edit', { file_path: '/repo/.env.local' }],
    ['Write', { file_path: '.envrc' }],
    ['MultiEdit', { file_path: '/repo/.env' }],
    ['Grep', { pattern: 'KEY', path: '/repo/.env' }],
    ['Grep', { pattern: 'KEY', glob: '.env*' }],
  ])('denies %s on %j', (toolName, toolInput) => {
    expect(envTool(toolName, toolInput)).toContain('senv');
  });

  it.each([
    ['Read', { file_path: '/repo/.env.example' }],
    ['Read', { file_path: '/repo/src/env.ts' }],
    ['Grep', { pattern: '.env', path: 'src' }],
    ['Glob', { pattern: '**/.env*' }],
  ])('allows %s on %j', (toolName, toolInput) => {
    expect(envTool(toolName, toolInput)).toBeNull();
  });
});

describe('ask-push-protected.sh', () => {
  const repos = new Map<string, string>();

  function repoOn(branch: string): string {
    const existing = repos.get(branch);
    if (existing) return existing;
    const dir = mkdtempSync(join(tmpdir(), 'ask-push-'));
    spawnSync('git', ['init', '-q', '-b', branch, dir]);
    repos.set(branch, dir);
    return dir;
  }

  afterAll(() => {
    for (const dir of repos.values()) rmSync(dir, { recursive: true, force: true });
  });

  function push(command: string, branch = 'feature', env = hookEnv): string | null {
    const result = spawnSync('bash', [hookPath('ask-push-protected.sh')], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: repoOn(branch) }),
      encoding: 'utf8',
      env,
    });
    expect(result.status, result.stderr).toBe(0);
    if (result.stdout.trim() === '') return null;
    const output = JSON.parse(result.stdout).hookSpecificOutput;
    expect(output.permissionDecision).toBe('ask');
    return output.permissionDecisionReason;
  }

  it.each([
    'git push origin main',
    'git push origin master',
    'git push origin dev',
    'git push -u origin feature:main',
    'git push origin HEAD:refs/heads/master',
    'git push --force origin +main',
    'git push origin --delete dev',
    'git push origin feature main',
    'git push --all origin',
    'git push --mirror origin',
    'git push origin "$BRANCH"',
    'git push origin $(git branch --show-current):main',
    `bash -c 'git push origin main'`,
    'cd ../other && git push',
    'git add . && git commit -m wip && git push origin main',
  ])('asks for %s', (command) => {
    expect(push(command)).toContain('approval');
  });

  it.each(['git push', 'git push origin', 'git push -u origin HEAD', 'git push origin @'])(
    'asks for %s on master',
    (command) => {
      expect(push(command, 'master')).toContain('current branch is master');
    },
  );

  it.each([
    'git push',
    'git push origin',
    'git push -u origin HEAD',
    'git push origin feature',
    'git push --force-with-lease origin feature',
    'git push origin main:feature',
    'git push origin dev/new-thing',
    'git push origin maintenance',
    'git commit -m "push to main later"',
    'echo push',
    'pnpm test',
  ])('allows %s on a feature branch', (command) => {
    expect(push(command)).toBeNull();
  });

  it('allows an explicit feature push while on master', () => {
    expect(push('git push origin feature', 'master')).toBeNull();
  });

  describe('with AGENT_GUARDS_PROTECTED_BRANCHES', () => {
    const env = { ...hookEnv, AGENT_GUARDS_PROTECTED_BRANCHES: 'trunk, release/1.x' };

    it.each(['git push origin trunk', 'git push origin HEAD:release/1.x'])(
      'asks for %s',
      (command) => {
        expect(push(command, 'feature', env)).toContain('trunk, release/1.x');
      },
    );

    it.each(['git push origin main', 'git push origin release/1x'])('allows %s', (command) => {
      expect(push(command, 'feature', env)).toBeNull();
    });
  });
});

describe('deny-env-read.sh without senv installed', () => {
  it('tells the agent to ask the user instead', () => {
    const env = { ...hookEnv, PATH: '/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin' };
    const reason = runHook('deny-env-read.sh', 'Read', { file_path: '/repo/.env' }, env);
    expect(reason).toContain('ask the user');
    expect(reason).not.toContain('senv');
  });
});
