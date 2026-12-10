import { describe, expect, it } from 'vitest';

// Deliberately not alongside the extension: pi auto-discovers every *.ts in
// pi/extensions/ and tries to load it, so a test file living there fails to
// import vitest and errors on every session start.
import { isQueryCommand, redirectTarget } from '../src/pi/tool-guards.ts';

describe('redirectTarget', () => {
  it('redirects the fumbled rg that motivated the guard', () => {
    // `-r` silently eats "n" as a replacement string, so this matches nothing
    // and looks identical to "the repo does not contain this".
    expect(redirectTarget('rg -rn "notification\\|popup" README.md')).toBe('grep');
  });

  it('is not fooled by a pipe character inside the quoted pattern', () => {
    expect(redirectTarget('rg -r "a\\|b" /etc/hosts')).toBe('grep');
    expect(redirectTarget("grep 'a|b' file")).toBe('grep');
  });

  it.each([
    ['rg pattern src', 'grep'],
    ['grep -n foo file', 'grep'],
    ['find . -name "*.ts"', 'find'],
    ['fd -e ts', 'find'],
    ['cat package.json', 'read'],
    ['head -20 file.txt', 'read'],
    ['FOO=1 BAR=2 rg pattern src', 'grep'],
  ])('redirects %s', (command, expected) => {
    expect(redirectTarget(command)).toBe(expected);
  });

  it.each([
    // Real composition the typed tools cannot express.
    'rg foo src | head -5',
    'rg "a|b" src | wc -l',
    'find . -name "*.ts" > /tmp/list',
    'cat a.txt && cat b.txt',
    'rg -c $(cat pattern.txt) src',
    // Not a search tool at all.
    'pnpm typecheck',
    'git status',
    // Deliberately allowed: modes and mtimes are not in the ls tool's output.
    'ls -la /tmp',
  ])('allows %s', (command) => {
    expect(redirectTarget(command)).toBeNull();
  });
});

describe('isQueryCommand', () => {
  it.each([
    // Searches: empty output is a claim that nothing matched.
    'rg pattern src',
    'rg "a|b" src',
    'grep -rn foo .',
    'find . -name "*.ts"',
    'fd -e ts',
    'ls /tmp',
    'cat missing.txt',
    '/usr/bin/grep foo file',
    'FOO=1 rg pattern src',
    'sudo rg pattern /etc',
    'sudo -u nobody ls /root',
    'ps aux | rg node',
    'cat log.txt | grep ERROR',
    'mkdir -p out && ls out',
    'git grep TODO',
    "bash -c 'rg pattern src'",
    // Searches on the far side of ssh, including through its options.
    "ssh nas 'ls /volume1/media'",
    'ssh nas ls /volume1/media',
    "ssh -p 2222 -i ~/.ssh/id_ed25519 nas 'rg pattern /volume1'",
    "ssh nas 'cd /volume1 && rg pattern .'",
  ])('treats %s as a query', (command) => {
    expect(isQueryCommand(command)).toBe(true);
  });

  it.each([
    // The regression this gate exists for: silent-on-success commands.
    'cp a.txt b.txt',
    'mkdir -p some/dir',
    'chmod +x script.sh',
    "ssh nas 'cp a.txt b.txt'",
    "ssh nas 'mkdir -p /volume1/media/films'",
    'ssh nas mkdir -p /volume1/media/films',
    "ssh -p 2222 nas 'cp a.txt b.txt'",
    "bash -c 'cp a.txt b.txt'",
    'sudo systemctl restart nginx',
    'ssh nas',
    // Empty because it is a no-op state, not because a search missed.
    'git diff',
    'git status --short',
    // Output went to a file, so an empty result says nothing.
    'rg pattern src > /tmp/hits.txt',
    // The last stage decides: sed is a transformer, not a question.
    'rg -l pattern src | xargs sed -i "s/a/b/"',
  ])('treats %s as not a query', (command) => {
    expect(isQueryCommand(command)).toBe(false);
  });

  it('does not recurse forever through nested wrappers', () => {
    expect(isQueryCommand('ssh a ssh b ssh c ssh d ssh e rg pattern src')).toBe(false);
  });
});
