import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  findAllClaudeRoots,
  findAllSkillRoots,
  lintAgents,
  lintCommands,
  lintRules,
  lintSkills,
  validateAgentFrontmatter,
  validateFrontmatter,
  validateRuleFrontmatter,
} from './lint.ts';

function skillContent(yamlBlock: string): string {
  return `---\n${yamlBlock}\n---\nBody text`;
}

function yaml(fields: Record<string, unknown>): string {
  return Object.entries(fields)
    .map(([k, v]) => {
      if (typeof v === 'string') return `${k}: ${v}`;
      if (typeof v === 'boolean') return `${k}: ${v}`;
      return `${k}: ${v}`;
    })
    .join('\n');
}

describe('lintSkills', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns no errors for a valid skill', async () => {
    const skillDir = join(root, '.claude', 'skills', 'my-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      skillContent(yaml({ name: 'my-skill', description: 'A skill' })),
    );

    const { errors } = await lintSkills(root);
    expect(errors).toEqual([]);
  });

  it('returns empty array when .claude/skills/ does not exist', async () => {
    const { errors } = await lintSkills(root);
    expect(errors).toEqual([]);
  });

  it('reports missing SKILL.md', async () => {
    const skillDir = join(root, '.claude', 'skills', 'empty-skill');
    await mkdir(skillDir, { recursive: true });

    const { errors } = await lintSkills(root);
    expect(errors).toEqual([{ skill: 'empty-skill', message: 'Missing SKILL.md file' }]);
  });

  it('reports wrong filename casing', async () => {
    const skillDir = join(root, '.claude', 'skills', 'bad-case');
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, 'skill.md'),
      skillContent(yaml({ name: 'bad-case', description: 'A skill' })),
    );

    const { errors } = await lintSkills(root);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('must be exactly "SKILL.md"');
  });

  it('reports missing frontmatter', async () => {
    const skillDir = join(root, '.claude', 'skills', 'no-fm');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), 'Just body text, no frontmatter');

    const { errors } = await lintSkills(root);
    expect(errors).toEqual([{ skill: 'no-fm', message: 'Missing YAML frontmatter' }]);
  });

  it('reports missing required fields', async () => {
    const skillDir = join(root, '.claude', 'skills', 'partial');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), skillContent(yaml({ name: 'partial' })));

    const { errors } = await lintSkills(root);
    expect(errors).toEqual([{ skill: 'partial', message: 'Missing required field "description"' }]);
  });

  it('reports stray files in .claude/skills/', async () => {
    const skillsDir = join(root, '.claude', 'skills');
    await mkdir(skillsDir, { recursive: true });
    await writeFile(join(skillsDir, 'my-skill.md'), 'Some content');

    const { errors } = await lintSkills(root);
    expect(errors).toContainEqual({
      skill: 'my-skill.md',
      message:
        'Stray file "my-skill.md" in .claude/skills/ -- skills must be directories (e.g. .claude/skills/my-skill/SKILL.md)',
    });
  });

  it('reports multiple stray files', async () => {
    const skillsDir = join(root, '.claude', 'skills');
    await mkdir(skillsDir, { recursive: true });
    await writeFile(join(skillsDir, 'foo.md'), 'Foo');
    await writeFile(join(skillsDir, 'bar.txt'), 'Bar');

    const { errors } = await lintSkills(root);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.skill).sort()).toEqual(['bar.txt', 'foo.md']);
  });

  it('returns correct skillCount', async () => {
    const skillsDir = join(root, '.claude', 'skills');
    for (const name of ['alpha', 'beta', 'gamma']) {
      const dir = join(skillsDir, name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'SKILL.md'), skillContent(yaml({ name, description: 'A skill' })));
    }

    const { skillCount } = await lintSkills(root);
    expect(skillCount).toBe(3);
  });

  it('does not report stray files alongside valid skill dirs', async () => {
    const skillsDir = join(root, '.claude', 'skills');
    const skillDir = join(skillsDir, 'valid');
    await mkdir(skillDir, { recursive: true });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      skillContent(yaml({ name: 'valid', description: 'OK' })),
    );
    await writeFile(join(skillsDir, 'stray.md'), 'Stray');

    const { errors } = await lintSkills(root);
    expect(errors).toHaveLength(1);
    expect(errors[0].skill).toBe('stray.md');
  });
});

describe('validateFrontmatter', () => {
  const skill = 'test-skill';

  // -- name field --

  it('reports name containing whitespace', () => {
    const errors = validateFrontmatter(skill, { name: 'PDF Reader', description: 'Read PDFs' });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "name" must not contain whitespace (got "PDF Reader")',
    });
  });

  it('reports name with uppercase letters', () => {
    const errors = validateFrontmatter(skill, { name: 'MySkill', description: 'A skill' });
    expect(errors).toContainEqual({
      skill,
      message: expect.stringContaining('lowercase letters, numbers, and hyphens'),
    });
  });

  it('reports name with special characters', () => {
    const errors = validateFrontmatter(skill, { name: 'my_skill!', description: 'A skill' });
    expect(errors).toContainEqual({
      skill,
      message: expect.stringContaining('lowercase letters, numbers, and hyphens'),
    });
  });

  it('reports name exceeding 64 characters', () => {
    const longName = 'a'.repeat(65);
    const errors = validateFrontmatter(skill, { name: longName, description: 'A skill' });
    expect(errors).toContainEqual({
      skill,
      message: expect.stringContaining('max 64 characters'),
    });
  });

  it('accepts valid hyphenated name', () => {
    const errors = validateFrontmatter(skill, { name: 'my-cool-skill-2', description: 'A skill' });
    expect(errors).toEqual([]);
  });

  // -- argument-hint --

  it('accepts valid argument-hint string', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'argument-hint': '[issue-number]',
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string argument-hint', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'argument-hint': 42,
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "argument-hint" must be a string',
    });
  });

  // -- disable-model-invocation --

  it('accepts boolean disable-model-invocation', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'disable-model-invocation': true,
    });
    expect(errors).toEqual([]);
  });

  it('reports non-boolean disable-model-invocation', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'disable-model-invocation': 'yes',
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "disable-model-invocation" must be a boolean',
    });
  });

  // -- user-invocable --

  it('accepts boolean user-invocable', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'user-invocable': false,
    });
    expect(errors).toEqual([]);
  });

  it('reports non-boolean user-invocable', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'user-invocable': 'false',
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "user-invocable" must be a boolean',
    });
  });

  // -- allowed-tools --

  it('accepts string allowed-tools', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'allowed-tools': 'Read, Grep, Glob',
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string allowed-tools', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'allowed-tools': ['Read', 'Grep'],
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "allowed-tools" must be a string',
    });
  });

  // -- model --

  it('accepts string model', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      model: 'claude-sonnet-4-6',
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string model', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      model: 123,
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "model" must be a string',
    });
  });

  // -- context --

  it('accepts context: fork', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      context: 'fork',
    });
    expect(errors).toEqual([]);
  });

  it('reports invalid context value', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      context: 'parallel',
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "context" must be "fork"',
    });
  });

  // -- agent --

  it('accepts string agent', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      agent: 'code-review',
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string agent', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      agent: true,
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "agent" must be a string',
    });
  });

  // -- hooks --

  it('accepts object hooks', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      hooks: { PreToolUse: { command: 'echo hello' } },
    });
    expect(errors).toEqual([]);
  });

  it('reports non-object hooks', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      hooks: 'PreToolUse',
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Field "hooks" must be an object',
    });
  });

  // -- unknown keys --

  it('reports unknown frontmatter keys', () => {
    const errors = validateFrontmatter(skill, {
      name: 'test',
      description: 'A skill',
      'auto-invoke': true,
      priority: 5,
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Unknown field "auto-invoke"',
    });
    expect(errors).toContainEqual({
      skill,
      message: 'Unknown field "priority"',
    });
  });

  // -- all valid optional fields together --

  it('accepts all valid optional fields together', () => {
    const errors = validateFrontmatter(skill, {
      name: 'my-skill',
      description: 'A full skill',
      'argument-hint': '[filename]',
      'disable-model-invocation': true,
      'user-invocable': false,
      'allowed-tools': 'Read, Grep',
      model: 'claude-sonnet-4-6',
      context: 'fork',
      agent: 'code-review',
      hooks: { PreToolUse: {} },
    });
    expect(errors).toEqual([]);
  });
});

describe('lintCommands', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns no warnings when no commands directory exists', async () => {
    const warnings = await lintCommands(root);
    expect(warnings).toEqual([]);
  });

  it('returns no warnings when commands directory is empty', async () => {
    await mkdir(join(root, '.claude', 'commands'), { recursive: true });
    const warnings = await lintCommands(root);
    expect(warnings).toEqual([]);
  });

  it('warns about commands that could be migrated to skills', async () => {
    const commandsDir = join(root, '.claude', 'commands');
    await mkdir(commandsDir, { recursive: true });
    await writeFile(join(commandsDir, 'deploy.md'), 'Deploy the app');

    const warnings = await lintCommands(root);
    expect(warnings).toEqual([
      {
        skill: 'deploy',
        level: 'warn',
        message: 'Command "deploy" can be migrated to a skill at .claude/skills/deploy/SKILL.md',
      },
    ]);
  });

  it('warns about multiple commands', async () => {
    const commandsDir = join(root, '.claude', 'commands');
    await mkdir(commandsDir, { recursive: true });
    await writeFile(join(commandsDir, 'deploy.md'), 'Deploy');
    await writeFile(join(commandsDir, 'review.md'), 'Review');

    const warnings = await lintCommands(root);
    expect(warnings).toHaveLength(2);
    expect(warnings.map((w) => w.skill).sort()).toEqual(['deploy', 'review']);
  });

  it('does not warn about commands that already have a matching skill', async () => {
    const commandsDir = join(root, '.claude', 'commands');
    const skillDir = join(root, '.claude', 'skills', 'deploy');
    await mkdir(commandsDir, { recursive: true });
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(commandsDir, 'deploy.md'), 'Deploy');
    await writeFile(
      join(skillDir, 'SKILL.md'),
      '---\nname: deploy\ndescription: Deploy\n---\nDeploy',
    );

    const warnings = await lintCommands(root);
    expect(warnings).toEqual([]);
  });

  it('ignores non-.md files in commands directory', async () => {
    const commandsDir = join(root, '.claude', 'commands');
    await mkdir(commandsDir, { recursive: true });
    await writeFile(join(commandsDir, 'notes.txt'), 'Not a command');
    await writeFile(join(commandsDir, '.gitkeep'), '');

    const warnings = await lintCommands(root);
    expect(warnings).toEqual([]);
  });
});

describe('findAllSkillRoots', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds root-level .claude/skills/', async () => {
    const skillDir = join(root, '.claude', 'skills', 'my-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '---\nname: my-skill\ndescription: test\n---\n');

    const roots = await findAllSkillRoots(root);
    expect(roots).toEqual([root]);
  });

  it('finds nested .claude/skills/ in subdirectories', async () => {
    const nestedRoot = join(root, 'packages', 'frontend');
    const skillDir = join(nestedRoot, '.claude', 'skills', 'ui-skill');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '---\nname: ui-skill\ndescription: test\n---\n');

    const roots = await findAllSkillRoots(root);
    expect(roots).toContain(nestedRoot);
  });

  it('finds both root and nested skills', async () => {
    const rootSkill = join(root, '.claude', 'skills', 'root-skill');
    await mkdir(rootSkill, { recursive: true });
    await writeFile(join(rootSkill, 'SKILL.md'), '---\nname: root-skill\ndescription: test\n---\n');

    const nestedRoot = join(root, 'packages', 'api');
    const nestedSkill = join(nestedRoot, '.claude', 'skills', 'api-skill');
    await mkdir(nestedSkill, { recursive: true });
    await writeFile(
      join(nestedSkill, 'SKILL.md'),
      '---\nname: api-skill\ndescription: test\n---\n',
    );

    const roots = await findAllSkillRoots(root);
    expect(roots.sort()).toEqual([root, nestedRoot].sort());
  });

  it('returns empty array when no .claude/skills/ exist', async () => {
    await mkdir(join(root, 'packages', 'lib'), { recursive: true });

    const roots = await findAllSkillRoots(root);
    expect(roots).toEqual([]);
  });

  it('skips node_modules', async () => {
    const nmSkill = join(root, 'node_modules', 'some-pkg', '.claude', 'skills', 'bad');
    await mkdir(nmSkill, { recursive: true });
    await writeFile(join(nmSkill, 'SKILL.md'), '---\nname: bad\ndescription: bad\n---\n');

    const roots = await findAllSkillRoots(root);
    expect(roots).toEqual([]);
  });
});

describe('lintSkills with nested roots', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('reports errors in nested skill directories', async () => {
    const nestedRoot = join(root, 'packages', 'frontend');
    const skillDir = join(nestedRoot, '.claude', 'skills', 'broken');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), 'No frontmatter');

    const { errors } = await lintSkills(nestedRoot);
    expect(errors).toContainEqual({ skill: 'broken', message: 'Missing YAML frontmatter' });
  });

  it('prefixes nested skill names with relative path', async () => {
    const allRoots = [root];
    const nestedRoot = join(root, 'packages', 'frontend');
    const skillDir = join(nestedRoot, '.claude', 'skills', 'broken');
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), 'No frontmatter');
    allRoots.push(nestedRoot);

    const allErrors = [];
    for (const r of allRoots) {
      const prefix = r === root ? '' : r.slice(root.length + 1) + '/';
      const { errors } = await lintSkills(r);
      allErrors.push(...errors.map((e) => ({ ...e, skill: prefix + e.skill })));
    }
    expect(allErrors).toContainEqual({
      skill: 'packages/frontend/broken',
      message: 'Missing YAML frontmatter',
    });
  });
});

// ── Agents ──────────────────────────────────────────────────────────

describe('validateAgentFrontmatter', () => {
  const agent = 'test-agent';

  it('accepts minimal valid agent', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'my-agent',
      description: 'A helpful agent',
    });
    expect(errors).toEqual([]);
  });

  it('reports missing name', () => {
    const errors = validateAgentFrontmatter(agent, { description: 'A helpful agent' });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Missing required field "name"',
    });
  });

  it('reports missing description', () => {
    const errors = validateAgentFrontmatter(agent, { name: 'my-agent' });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Missing required field "description"',
    });
  });

  it('reports invalid name format', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'My Agent',
      description: 'A helpful agent',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: expect.stringContaining('must not contain whitespace'),
    });
  });

  // -- model --

  it('accepts valid model values', () => {
    for (const model of ['sonnet', 'opus', 'haiku', 'inherit']) {
      const errors = validateAgentFrontmatter(agent, {
        name: 'test',
        description: 'test',
        model,
      });
      expect(errors).toEqual([]);
    }
  });

  it('reports invalid model value', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      model: 'gpt-4',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "model" must be one of: sonnet, opus, haiku, inherit',
    });
  });

  // -- permissionMode --

  it('accepts valid permissionMode values', () => {
    for (const permissionMode of [
      'default',
      'acceptEdits',
      'dontAsk',
      'bypassPermissions',
      'plan',
    ]) {
      const errors = validateAgentFrontmatter(agent, {
        name: 'test',
        description: 'test',
        permissionMode,
      });
      expect(errors).toEqual([]);
    }
  });

  it('reports invalid permissionMode', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      permissionMode: 'yolo',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message:
        'Field "permissionMode" must be one of: default, acceptEdits, dontAsk, bypassPermissions, plan',
    });
  });

  // -- maxTurns --

  it('accepts positive integer maxTurns', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      maxTurns: 10,
    });
    expect(errors).toEqual([]);
  });

  it('reports non-number maxTurns', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      maxTurns: 'ten',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "maxTurns" must be a positive integer',
    });
  });

  it('reports negative maxTurns', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      maxTurns: -5,
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "maxTurns" must be a positive integer',
    });
  });

  // -- tools / disallowedTools --

  it('accepts string tools', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      tools: 'Read, Grep, Glob',
    });
    expect(errors).toEqual([]);
  });

  it('accepts array tools', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      tools: ['Read', 'Grep', 'Glob'],
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string/array tools', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      tools: 42,
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "tools" must be a string or array of strings',
    });
  });

  it('accepts string disallowedTools', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      disallowedTools: 'Bash',
    });
    expect(errors).toEqual([]);
  });

  it('reports non-string/array disallowedTools', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      disallowedTools: true,
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "disallowedTools" must be a string or array of strings',
    });
  });

  // -- skills --

  it('accepts array of strings for skills', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      skills: ['code-review', 'testing'],
    });
    expect(errors).toEqual([]);
  });

  it('reports non-array skills', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      skills: 'code-review',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "skills" must be an array of strings',
    });
  });

  // -- memory --

  it('accepts valid memory values', () => {
    for (const memory of ['user', 'project', 'local']) {
      const errors = validateAgentFrontmatter(agent, {
        name: 'test',
        description: 'test',
        memory,
      });
      expect(errors).toEqual([]);
    }
  });

  it('reports invalid memory value', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      memory: 'global',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "memory" must be one of: user, project, local',
    });
  });

  // -- background --

  it('accepts boolean background', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      background: true,
    });
    expect(errors).toEqual([]);
  });

  it('reports non-boolean background', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      background: 'yes',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "background" must be a boolean',
    });
  });

  // -- isolation --

  it('accepts isolation: worktree', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      isolation: 'worktree',
    });
    expect(errors).toEqual([]);
  });

  it('reports invalid isolation value', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      isolation: 'docker',
    });
    expect(errors).toContainEqual({
      skill: agent,
      message: 'Field "isolation" must be "worktree"',
    });
  });

  // -- mcpServers --

  it('accepts object mcpServers', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      mcpServers: { myServer: { command: 'node server.js' } },
    });
    expect(errors).toEqual([]);
  });

  it('accepts array mcpServers', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      mcpServers: [{ name: 'myServer', command: 'node server.js' }],
    });
    expect(errors).toEqual([]);
  });

  // -- hooks --

  it('accepts object hooks', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo' }] }] },
    });
    expect(errors).toEqual([]);
  });

  // -- unknown fields --

  it('reports unknown fields', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'test',
      description: 'test',
      priority: 5,
      timeout: 30,
    });
    expect(errors).toContainEqual({ skill: agent, message: 'Unknown field "priority"' });
    expect(errors).toContainEqual({ skill: agent, message: 'Unknown field "timeout"' });
  });

  // -- all valid fields together --

  it('accepts all valid optional fields together', () => {
    const errors = validateAgentFrontmatter(agent, {
      name: 'my-agent',
      description: 'A full agent',
      tools: ['Read', 'Grep'],
      disallowedTools: 'Bash',
      model: 'sonnet',
      permissionMode: 'acceptEdits',
      maxTurns: 25,
      skills: ['code-review'],
      mcpServers: { myServer: {} },
      hooks: { PreToolUse: {} },
      memory: 'project',
      background: false,
      isolation: 'worktree',
    });
    expect(errors).toEqual([]);
  });
});

describe('lintAgents', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns empty when .claude/agents/ does not exist', async () => {
    const { errors, warnings, agentCount } = await lintAgents(root);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(agentCount).toBe(0);
  });

  it('returns no errors for a valid agent', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(
      join(agentsDir, 'reviewer.md'),
      '---\nname: reviewer\ndescription: Code reviewer\n---\nYou are a code reviewer.',
    );

    const { errors, agentCount } = await lintAgents(root);
    expect(errors).toEqual([]);
    expect(agentCount).toBe(1);
  });

  it('reports non-.md files', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(join(agentsDir, 'notes.txt'), 'Not an agent');

    const { errors } = await lintAgents(root);
    expect(errors).toContainEqual({
      skill: 'notes.txt',
      message: 'Non-markdown file "notes.txt" in .claude/agents/ (only .md files are loaded)',
    });
  });

  it('reports missing frontmatter', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(join(agentsDir, 'broken.md'), 'Just text, no frontmatter');

    const { errors } = await lintAgents(root);
    expect(errors).toContainEqual({
      skill: 'broken',
      message: 'Missing YAML frontmatter',
    });
  });

  it('reports missing required fields', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(join(agentsDir, 'partial.md'), '---\nname: partial\n---\nBody');

    const { errors } = await lintAgents(root);
    expect(errors).toContainEqual({
      skill: 'partial',
      message: 'Missing required field "description"',
    });
  });

  it('warns about empty body', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(
      join(agentsDir, 'empty.md'),
      '---\nname: empty\ndescription: Empty agent\n---\n',
    );

    const { warnings } = await lintAgents(root);
    expect(warnings).toContainEqual({
      skill: 'empty',
      level: 'warn',
      message: 'Agent has no system prompt after frontmatter',
    });
  });

  it('recurses into subdirectories', async () => {
    const subDir = join(root, '.claude', 'agents', 'team');
    await mkdir(subDir, { recursive: true });
    await writeFile(
      join(subDir, 'reviewer.md'),
      '---\nname: reviewer\ndescription: Team reviewer\n---\nReview code.',
    );

    const { errors, agentCount } = await lintAgents(root);
    expect(errors).toEqual([]);
    expect(agentCount).toBe(1);
  });
});

// ── Rules ───────────────────────────────────────────────────────────

describe('validateRuleFrontmatter', () => {
  const rule = 'test-rule.md';

  it('accepts empty frontmatter (no paths)', () => {
    const errors = validateRuleFrontmatter(rule, {});
    expect(errors).toEqual([]);
  });

  it('accepts valid paths array', () => {
    const errors = validateRuleFrontmatter(rule, {
      paths: ['src/**/*.ts', 'lib/**/*.ts'],
    });
    expect(errors).toEqual([]);
  });

  it('reports non-array paths', () => {
    const errors = validateRuleFrontmatter(rule, { paths: 'src/**/*.ts' });
    expect(errors).toContainEqual({
      skill: rule,
      message: 'Field "paths" must be an array of strings',
    });
  });

  it('reports unknown fields', () => {
    const errors = validateRuleFrontmatter(rule, {
      paths: ['src/**/*.ts'],
      priority: 5,
    });
    expect(errors).toContainEqual({ skill: rule, message: 'Unknown field "priority"' });
  });
});

describe('lintRules', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('returns empty when .claude/rules/ does not exist', async () => {
    const { errors, warnings, ruleCount } = await lintRules(root);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(ruleCount).toBe(0);
  });

  it('returns no errors for a valid rule with frontmatter', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(
      join(rulesDir, 'testing.md'),
      '---\npaths:\n  - "src/**/*.test.ts"\n---\nAlways write tests.',
    );

    const { errors, ruleCount } = await lintRules(root);
    expect(errors).toEqual([]);
    expect(ruleCount).toBe(1);
  });

  it('returns no errors for a rule without frontmatter', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(join(rulesDir, 'style.md'), 'Use 2-space indentation.');

    const { errors } = await lintRules(root);
    expect(errors).toEqual([]);
  });

  it('reports non-.md files', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(join(rulesDir, 'notes.txt'), 'Not a rule');

    const { errors } = await lintRules(root);
    expect(errors).toContainEqual({
      skill: 'notes.txt',
      message: 'Non-markdown file "notes.txt" in .claude/rules/ (only .md files are loaded)',
    });
  });

  it('warns about empty rule files', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(join(rulesDir, 'empty.md'), '');

    const { warnings } = await lintRules(root);
    expect(warnings).toContainEqual({
      skill: 'empty.md',
      level: 'warn',
      message: 'Rule file is empty',
    });
  });

  it('warns about rule with frontmatter but no body', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(join(rulesDir, 'paths-only.md'), '---\npaths:\n  - "src/**/*.ts"\n---\n');

    const { warnings } = await lintRules(root);
    expect(warnings).toContainEqual({
      skill: 'paths-only.md',
      level: 'warn',
      message: 'Rule file has no content after frontmatter',
    });
  });

  it('recurses into subdirectories', async () => {
    const subDir = join(root, '.claude', 'rules', 'frontend');
    await mkdir(subDir, { recursive: true });
    await writeFile(join(subDir, 'react.md'), 'Use functional components.');

    const { errors, ruleCount } = await lintRules(root);
    expect(errors).toEqual([]);
    expect(ruleCount).toBe(1);
  });

  it('reports invalid frontmatter fields', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(
      join(rulesDir, 'bad.md'),
      '---\npaths: "src/**/*.ts"\npriority: 5\n---\nSome rule.',
    );

    const { errors } = await lintRules(root);
    expect(errors).toContainEqual({
      skill: 'bad.md',
      message: 'Field "paths" must be an array of strings',
    });
    expect(errors).toContainEqual({
      skill: 'bad.md',
      message: 'Unknown field "priority"',
    });
  });
});

// ── findAllClaudeRoots ──────────────────────────────────────────────

describe('findAllClaudeRoots', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'lint-agent-test-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds root with .claude/skills/', async () => {
    const skillDir = join(root, '.claude', 'skills', 'my-skill');
    await mkdir(skillDir, { recursive: true });

    const roots = await findAllClaudeRoots(root);
    expect(roots).toContain(root);
  });

  it('finds root with .claude/agents/', async () => {
    const agentsDir = join(root, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(join(agentsDir, 'test.md'), 'test');

    const roots = await findAllClaudeRoots(root);
    expect(roots).toContain(root);
  });

  it('finds root with .claude/rules/', async () => {
    const rulesDir = join(root, '.claude', 'rules');
    await mkdir(rulesDir, { recursive: true });
    await writeFile(join(rulesDir, 'test.md'), 'test');

    const roots = await findAllClaudeRoots(root);
    expect(roots).toContain(root);
  });

  it('finds nested roots', async () => {
    const nestedRoot = join(root, 'packages', 'api');
    const agentsDir = join(nestedRoot, '.claude', 'agents');
    await mkdir(agentsDir, { recursive: true });
    await writeFile(join(agentsDir, 'test.md'), 'test');

    const roots = await findAllClaudeRoots(root);
    expect(roots).toContain(nestedRoot);
  });

  it('returns empty when no .claude/ directories exist', async () => {
    await mkdir(join(root, 'packages', 'lib'), { recursive: true });

    const roots = await findAllClaudeRoots(root);
    expect(roots).toEqual([]);
  });

  it('skips node_modules', async () => {
    const nmDir = join(root, 'node_modules', 'pkg', '.claude', 'agents');
    await mkdir(nmDir, { recursive: true });

    const roots = await findAllClaudeRoots(root);
    expect(roots).toEqual([]);
  });
});
