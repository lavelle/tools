import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import yaml from 'yaml';
import { z } from 'zod';

export interface LintError {
  skill: string;
  message: string;
  level?: 'error' | 'warn';
}

const NAME_PATTERN = /^[a-z0-9-]+$/;

export interface CheckInfo {
  id: string;
  level: 'error' | 'warn';
  description: string;
}

export const CHECKS: CheckInfo[] = [
  // Skill checks
  {
    id: 'stray-file',
    level: 'error',
    description: 'Files placed directly in .claude/skills/ instead of in a subdirectory',
  },
  {
    id: 'missing-skill-md',
    level: 'error',
    description: 'Skill directory missing a SKILL.md file',
  },
  {
    id: 'skill-md-casing',
    level: 'error',
    description: 'SKILL.md filename has wrong casing (e.g. skill.md)',
  },
  {
    id: 'missing-frontmatter',
    level: 'error',
    description: 'SKILL.md missing YAML frontmatter (--- block)',
  },
  { id: 'invalid-yaml', level: 'error', description: 'YAML frontmatter cannot be parsed' },
  {
    id: 'required-field',
    level: 'error',
    description: 'Missing required frontmatter field (name, description)',
  },
  {
    id: 'name-format',
    level: 'error',
    description: 'Name must be lowercase letters, numbers, and hyphens only (max 64 chars)',
  },
  {
    id: 'field-type',
    level: 'error',
    description: 'Frontmatter field has wrong type (e.g. string instead of boolean)',
  },
  {
    id: 'unknown-field',
    level: 'error',
    description: 'Unrecognized frontmatter field that has no effect',
  },
  {
    id: 'command-migration',
    level: 'warn',
    description: 'Command in .claude/commands/ can be migrated to a skill',
  },
  // Agent checks
  {
    id: 'agent-non-md',
    level: 'error',
    description: 'Non-markdown file in .claude/agents/ (will not be loaded)',
  },
  {
    id: 'agent-missing-frontmatter',
    level: 'error',
    description: 'Agent file missing YAML frontmatter',
  },
  {
    id: 'agent-required-field',
    level: 'error',
    description: 'Missing required agent field (name, description)',
  },
  {
    id: 'agent-name-format',
    level: 'error',
    description: 'Agent name format (same rules as skills)',
  },
  {
    id: 'agent-field-type',
    level: 'error',
    description: 'Agent frontmatter field has wrong type or invalid value',
  },
  {
    id: 'agent-unknown-field',
    level: 'error',
    description: 'Unrecognized agent frontmatter field',
  },
  {
    id: 'agent-empty-body',
    level: 'warn',
    description: 'Agent has no system prompt after frontmatter',
  },
  // Rule checks
  {
    id: 'rule-non-md',
    level: 'error',
    description: 'Non-markdown file in .claude/rules/ (will not be loaded)',
  },
  {
    id: 'rule-field-type',
    level: 'error',
    description: 'Rule frontmatter field has wrong type (paths must be string array)',
  },
  {
    id: 'rule-unknown-field',
    level: 'error',
    description: 'Unrecognized rule frontmatter field',
  },
  {
    id: 'rule-empty',
    level: 'warn',
    description: 'Rule file is empty or has no content after frontmatter',
  },
];

// ── Shared fields ───────────────────────────────────────────────────

const nameField = z
  .string()
  .min(1, 'Field "name" must be a non-empty string')
  .max(64, 'Field "name" must be max 64 characters')
  .superRefine((v, ctx) => {
    if (/\s/.test(v)) {
      ctx.addIssue({
        code: 'custom',
        message: `Field "name" must not contain whitespace (got "${v}")`,
      });
    }
    if (!NAME_PATTERN.test(v)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Field "name" must contain only lowercase letters, numbers, and hyphens',
      });
    }
  });

const descriptionField = z.string().min(1, 'Field "description" must be a non-empty string');

const hooksField = z
  .record(z.string(), z.unknown(), { message: 'Field "hooks" must be an object' })
  .optional();

function stringOrStringArray(field: string) {
  return z
    .union([z.string(), z.array(z.string())], {
      message: `Field "${field}" must be a string or array of strings`,
    })
    .optional();
}

// ── Skill frontmatter schema ────────────────────────────────────────

const skillFrontmatterSchema = z
  .object({
    name: nameField,
    description: descriptionField,
    'argument-hint': z.string({ message: 'Field "argument-hint" must be a string' }).optional(),
    'disable-model-invocation': z
      .boolean({ message: 'Field "disable-model-invocation" must be a boolean' })
      .optional(),
    'user-invocable': z.boolean({ message: 'Field "user-invocable" must be a boolean' }).optional(),
    'allowed-tools': z.string({ message: 'Field "allowed-tools" must be a string' }).optional(),
    model: z.string({ message: 'Field "model" must be a string' }).optional(),
    context: z.literal('fork', { message: 'Field "context" must be "fork"' }).optional(),
    agent: z.string({ message: 'Field "agent" must be a string' }).optional(),
    hooks: hooksField,
  })
  .strict();

// ── Agent frontmatter schema ────────────────────────────────────────

const agentFrontmatterSchema = z
  .object({
    name: nameField,
    description: descriptionField,
    tools: stringOrStringArray('tools'),
    disallowedTools: stringOrStringArray('disallowedTools'),
    model: z
      .enum(['sonnet', 'opus', 'haiku', 'inherit'], {
        message: 'Field "model" must be one of: sonnet, opus, haiku, inherit',
      })
      .optional(),
    permissionMode: z
      .enum(['default', 'acceptEdits', 'dontAsk', 'bypassPermissions', 'plan'], {
        message:
          'Field "permissionMode" must be one of: default, acceptEdits, dontAsk, bypassPermissions, plan',
      })
      .optional(),
    maxTurns: z
      .number({ message: 'Field "maxTurns" must be a positive integer' })
      .int({ message: 'Field "maxTurns" must be a positive integer' })
      .positive({ message: 'Field "maxTurns" must be a positive integer' })
      .optional(),
    skills: z
      .array(z.string(), { message: 'Field "skills" must be an array of strings' })
      .optional(),
    mcpServers: z
      .union([z.record(z.string(), z.unknown()), z.array(z.unknown())], {
        message: 'Field "mcpServers" must be an object or array',
      })
      .optional(),
    hooks: hooksField,
    memory: z
      .enum(['user', 'project', 'local'], {
        message: 'Field "memory" must be one of: user, project, local',
      })
      .optional(),
    background: z.boolean({ message: 'Field "background" must be a boolean' }).optional(),
    isolation: z
      .literal('worktree', { message: 'Field "isolation" must be "worktree"' })
      .optional(),
  })
  .strict();

// ── Rule frontmatter schema ────────────────────────────────────────

const ruleFrontmatterSchema = z
  .object({
    paths: z.array(z.string(), { message: 'Field "paths" must be an array of strings' }).optional(),
  })
  .strict();

// ── Validation helpers ──────────────────────────────────────────────

function mapZodErrors(label: string, result: z.ZodSafeParseError<unknown>): LintError[] {
  return result.error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ skill: label, message: `Unknown field "${key}"` }));
    }

    const field = issue.path[0];
    if (field === undefined) return [{ skill: label, message: issue.message }];

    if (issue.code === 'invalid_type' && issue.message.includes('received undefined')) {
      return [{ skill: label, message: `Missing required field "${String(field)}"` }];
    }

    return [{ skill: label, message: issue.message }];
  });
}

export function validateFrontmatter(
  skill: string,
  frontmatter: Record<string, unknown>,
): LintError[] {
  const result = skillFrontmatterSchema.safeParse(frontmatter);
  if (result.success) return [];
  return mapZodErrors(skill, result);
}

export function validateAgentFrontmatter(
  agent: string,
  frontmatter: Record<string, unknown>,
): LintError[] {
  const result = agentFrontmatterSchema.safeParse(frontmatter);
  if (result.success) return [];
  return mapZodErrors(agent, result);
}

export function validateRuleFrontmatter(
  rule: string,
  frontmatter: Record<string, unknown>,
): LintError[] {
  const result = ruleFrontmatterSchema.safeParse(frontmatter);
  if (result.success) return [];
  return mapZodErrors(rule, result);
}

export interface LintResult {
  errors: LintError[];
  skillCount: number;
}

export async function lintSkills(root: string): Promise<LintResult> {
  const skillsDir = join(root, '.claude', 'skills');
  const errors: LintError[] = [];

  let entries;
  try {
    entries = await readdir(skillsDir, { withFileTypes: true });
  } catch {
    return { errors: [], skillCount: 0 };
  }

  const strayFiles = entries.filter((e) => e.isFile());
  for (const file of strayFiles) {
    errors.push({
      skill: file.name,
      message: `Stray file "${
        file.name
      }" in .claude/skills/ -- skills must be directories (e.g. .claude/skills/${file.name.replace(
        /\.[^.]+$/,
        '',
      )}/SKILL.md)`,
    });
  }

  const skillDirs = entries.filter((e) => e.isDirectory());

  for (const dir of skillDirs) {
    const skillName = dir.name;
    const dirPath = join(skillsDir, skillName);

    const files = await readdir(dirPath);
    const skillFile = files.find((f) => f.toLowerCase() === 'skill.md');

    if (!skillFile) {
      errors.push({ skill: skillName, message: 'Missing SKILL.md file' });
      continue;
    }

    if (skillFile !== 'SKILL.md') {
      const from = join('.claude/skills', skillName, skillFile);
      const to = join('.claude/skills', skillName, 'SKILL.md');
      errors.push({
        skill: skillName,
        message: `Filename is "${skillFile}" but must be exactly "SKILL.md"\n    Fix: git mv ${from} ${to}`,
      });
    }

    const content = await readFile(join(dirPath, skillFile), 'utf-8');
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);

    if (!frontmatterMatch) {
      errors.push({ skill: skillName, message: 'Missing YAML frontmatter' });
      continue;
    }

    let frontmatter: Record<string, unknown>;
    try {
      frontmatter = yaml.parse(frontmatterMatch[1]);
    } catch (e) {
      errors.push({
        skill: skillName,
        message: `Invalid YAML frontmatter: ${e instanceof Error ? e.message : e}`,
      });
      continue;
    }

    if (!frontmatter || typeof frontmatter !== 'object') {
      errors.push({ skill: skillName, message: 'Frontmatter is empty or not an object' });
      continue;
    }

    errors.push(...validateFrontmatter(skillName, frontmatter));
  }

  return { errors, skillCount: skillDirs.length };
}

export async function findAllSkillRoots(root: string): Promise<string[]> {
  const roots: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const skillsDir = join(dir, '.claude', 'skills');
    try {
      const skillEntries = await readdir(skillsDir, { withFileTypes: true });
      if (skillEntries.some((e) => e.isDirectory())) {
        roots.push(dir);
      }
    } catch {
      // no .claude/skills/ here
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name === '.claude') continue;
      await walk(join(dir, entry.name));
    }
  }

  await walk(root);
  return roots;
}

export async function findAllClaudeRoots(root: string): Promise<string[]> {
  const roots: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const claudeDir = join(dir, '.claude');
    try {
      const claudeEntries = await readdir(claudeDir);
      if (claudeEntries.some((e) => ['skills', 'agents', 'rules', 'commands'].includes(e))) {
        roots.push(dir);
      }
    } catch {
      // no .claude/ here
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name === 'node_modules' || entry.name === '.claude') continue;
      await walk(join(dir, entry.name));
    }
  }

  await walk(root);
  return roots;
}

// ── Agent linting ───────────────────────────────────────────────────

export interface AgentLintResult {
  errors: LintError[];
  warnings: LintError[];
  agentCount: number;
}

async function findMdFiles(
  dir: string,
  prefix: string,
  dirLabel: string,
  errors: LintError[],
): Promise<{ path: string; name: string }[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: { path: string; name: string }[] = [];
  for (const entry of entries) {
    if (entry.isFile()) {
      if (entry.name.endsWith('.md')) {
        files.push({
          path: join(dir, entry.name),
          name: prefix + entry.name,
        });
      } else {
        errors.push({
          skill: prefix + entry.name,
          message: `Non-markdown file "${entry.name}" in ${dirLabel} (only .md files are loaded)`,
        });
      }
    } else if (entry.isDirectory()) {
      files.push(
        ...(await findMdFiles(join(dir, entry.name), prefix + entry.name + '/', dirLabel, errors)),
      );
    }
  }
  return files;
}

export async function lintAgents(root: string): Promise<AgentLintResult> {
  const agentsDir = join(root, '.claude', 'agents');
  const errors: LintError[] = [];
  const warnings: LintError[] = [];

  const mdFiles = await findMdFiles(agentsDir, '', '.claude/agents/', errors);

  for (const { path, name } of mdFiles) {
    const agentName = name.replace(/\.md$/, '');
    const content = await readFile(path, 'utf-8');
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);

    if (!frontmatterMatch) {
      errors.push({ skill: agentName, message: 'Missing YAML frontmatter' });
      continue;
    }

    let frontmatter: Record<string, unknown>;
    try {
      frontmatter = yaml.parse(frontmatterMatch[1]);
    } catch (e) {
      errors.push({
        skill: agentName,
        message: `Invalid YAML frontmatter: ${e instanceof Error ? e.message : e}`,
      });
      continue;
    }

    if (!frontmatter || typeof frontmatter !== 'object') {
      errors.push({ skill: agentName, message: 'Frontmatter is empty or not an object' });
      continue;
    }

    errors.push(...validateAgentFrontmatter(agentName, frontmatter));

    const body = content.slice(frontmatterMatch[0].length).trim();
    if (!body) {
      warnings.push({
        skill: agentName,
        level: 'warn',
        message: 'Agent has no system prompt after frontmatter',
      });
    }
  }

  return { errors, warnings, agentCount: mdFiles.length };
}

// ── Rule linting ────────────────────────────────────────────────────

export interface RuleLintResult {
  errors: LintError[];
  warnings: LintError[];
  ruleCount: number;
}

export async function lintRules(root: string): Promise<RuleLintResult> {
  const rulesDir = join(root, '.claude', 'rules');
  const errors: LintError[] = [];
  const warnings: LintError[] = [];

  const mdFiles = await findMdFiles(rulesDir, '', '.claude/rules/', errors);

  for (const { path, name } of mdFiles) {
    const content = await readFile(path, 'utf-8');
    const frontmatterMatch = content.match(/^---\n([\s\S]*?)\n---/);

    if (frontmatterMatch) {
      let frontmatter: Record<string, unknown>;
      try {
        frontmatter = yaml.parse(frontmatterMatch[1]);
      } catch (e) {
        errors.push({
          skill: name,
          message: `Invalid YAML frontmatter: ${e instanceof Error ? e.message : e}`,
        });
        continue;
      }

      if (frontmatter && typeof frontmatter === 'object') {
        errors.push(...validateRuleFrontmatter(name, frontmatter));
      }

      const body = content.slice(frontmatterMatch[0].length).trim();
      if (!body) {
        warnings.push({
          skill: name,
          level: 'warn',
          message: 'Rule file has no content after frontmatter',
        });
      }
    } else {
      if (!content.trim()) {
        warnings.push({
          skill: name,
          level: 'warn',
          message: 'Rule file is empty',
        });
      }
    }
  }

  return { errors, warnings, ruleCount: mdFiles.length };
}

// ── Command linting ─────────────────────────────────────────────────

export async function lintCommands(root: string): Promise<LintError[]> {
  const commandsDir = join(root, '.claude', 'commands');
  const skillsDir = join(root, '.claude', 'skills');

  let entries;
  try {
    entries = await readdir(commandsDir);
  } catch {
    return [];
  }

  const commandFiles = entries.filter((f) => f.endsWith('.md'));
  if (commandFiles.length === 0) return [];

  let existingSkills: Set<string>;
  try {
    const skillEntries = await readdir(skillsDir, { withFileTypes: true });
    existingSkills = new Set(skillEntries.filter((e) => e.isDirectory()).map((e) => e.name));
  } catch {
    existingSkills = new Set();
  }

  const warnings: LintError[] = [];
  for (const file of commandFiles) {
    const name = file.replace(/\.md$/, '');
    if (existingSkills.has(name)) continue;

    warnings.push({
      skill: name,
      level: 'warn',
      message: `Command "${name}" can be migrated to a skill at .claude/skills/${name}/SKILL.md`,
    });
  }

  return warnings;
}
