import { describe, expect, it } from 'vitest';

import {
  killViolation,
  patchPaths,
  pdfViolation,
  rmViolation,
  todoCommandViolation,
  todoPathViolation,
} from '../src/opencode/deny-dangerous/rules.ts';

// The cases here track test/hooks.test.ts, since the point of the plugin
// is that opencode refuses the same things Claude Code does. Keep them in step.

// Assembled rather than written out, so running the test suite does not itself trip the
// plugin when a bash tool call carries this file's contents.
const TODO = `TODO${'.'}md`;

describe('killViolation', () => {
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
  ])('denies %s', (command) => {
    expect(killViolation(command)).toContain('Killing processes is not allowed');
  });

  it('tells the model not to route around the block', () => {
    expect(killViolation('kill 123')).toMatch(/do NOT look for a way around/i);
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
  ])('allows %s', (command) => {
    expect(killViolation(command)).toBeNull();
  });
});

describe('rmViolation', () => {
  it.each([
    'rm -rf node_modules',
    'rm -fr dist',
    'rm -r -f build',
    'rm -f -r build',
    'rm -vrf tmp',
    'rm --recursive --force tmp',
    'sudo rm -rf /var/cache',
    '/bin/rm -rf coverage',
    // Past a separator, where a whole-string prefix match would miss it.
    'pnpm build && rm -rf dist',
    'cd /tmp; rm -rf scratch',
  ])('denies %s', (command) => {
    expect(rmViolation(command)).toContain('Recursive forced deletion is not allowed');
  });

  it.each([
    'rm file.txt',
    'rm -f stale.lock',
    'rm -r emptydir',
    'rm -i secrets.txt',
    // Flags belonging to a later operand are not this rm's flags.
    'rm dist -r',
    'git rm -r --cached .',
    'echo rm',
    'pnpm test',
  ])('allows %s', (command) => {
    expect(rmViolation(command)).toBeNull();
  });
});

describe('todoPathViolation', () => {
  it.each([`/Users/alice/code/app/${TODO}`, TODO, `./${TODO}`, `nested/dir/${TODO}`])(
    'denies %s',
    (filePath) => {
      expect(todoPathViolation(filePath)).toContain('belongs to the user');
    },
  );

  it('matches regardless of case', () => {
    expect(todoPathViolation(`docs/${TODO.toLowerCase()}`)).toContain('belongs to the user');
  });

  it.each(['NOTES.md', `docs/${TODO}S.md`, `${TODO}.bak`, 'src/todo.ts'])(
    'allows %s',
    (filePath) => {
      expect(todoPathViolation(filePath)).toBeNull();
    },
  );

  it('tells the model not to route around the block', () => {
    const reason = todoPathViolation(TODO);
    expect(reason).toMatch(/do NOT look for a way around/i);
    expect(reason).toMatch(/reading .* is fine/i);
  });
});

describe('todoCommandViolation', () => {
  it.each([
    // The heredoc that motivated widening this past redirection.
    `python3 - <<'PY'\np='${TODO}'\nopen(p,'w').write(s)\nPY`,
    `echo hi > ${TODO}`,
    `cat >> docs/${TODO}`,
    `touch ${TODO}`,
    `sed -i '' 's/a/b/' ${TODO}`,
    `sd '\\[ \\]' '[x]' ${TODO}`,
    `perl -pi -e 's/a/b/' ${TODO}`,
    `uv run edit.py ${TODO}`,
    `node -e "require('fs').writeFileSync('${TODO}','x')"`,
    `bun run patch.ts ${TODO}`,
    `cp /tmp/new.md ${TODO}`,
    `mv ${TODO}.bak ${TODO}`,
    `tee ${TODO} < /tmp/x`,
  ])('denies %s', (command) => {
    expect(todoCommandViolation(command)).toContain('belongs to the user');
  });

  it.each([
    `cat ${TODO}`,
    `rg -n vocab ${TODO}`,
    // Read-only sed must survive, or the model gets denied while obeying.
    `sed -n 28,42p ${TODO}`,
    `bat docs/${TODO}`,
    `wc -l ${TODO}`,
    `grep -c '\\[ \\]' ${TODO}`,
    `git diff ${TODO}`,
    `ls -l ${TODO}`,
  ])('allows the read %s', (command) => {
    expect(todoCommandViolation(command)).toBeNull();
  });

  it.each(['echo x > NOTES.md', 'python3 build.py', 'pnpm typecheck'])(
    'ignores unrelated command %s',
    (command) => {
      expect(todoCommandViolation(command)).toBeNull();
    },
  );
});

describe('pdfViolation', () => {
  it.each(['/Users/alice/Downloads/statement.pdf', 'docs/spec.PDF'])('denies %s', (filePath) => {
    expect(pdfViolation(filePath)).toContain('Do not read PDFs directly');
  });

  it.each(['notes.md', 'pdf.ts', 'report.pdf.txt'])('allows %s', (filePath) => {
    expect(pdfViolation(filePath)).toBeNull();
  });
});

describe('patchPaths', () => {
  it('lists every file a patch adds, updates, moves or deletes', () => {
    const patch = [
      '*** Begin Patch',
      `*** Update File: notes/${TODO}`,
      '@@',
      '-old',
      '+new',
      '*** Add File: src/new.ts',
      '+export {};',
      '*** Update File: src/old.ts',
      '*** Move to: src/renamed.ts',
      '*** Delete File: src/gone.ts',
      '*** End Patch',
    ].join('\n');
    expect(patchPaths(patch)).toEqual([
      `notes/${TODO}`,
      'src/new.ts',
      'src/old.ts',
      'src/renamed.ts',
      'src/gone.ts',
    ]);
  });
});
