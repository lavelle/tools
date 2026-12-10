#!/usr/bin/env tsx
// description: Lint .claude/skills/ for correct filenames and valid frontmatter

import chalk from 'chalk';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { relative } from 'node:path';
import {
  CHECKS,
  findAllClaudeRoots,
  lintAgents,
  lintCommands,
  lintRules,
  lintSkills,
} from './src/lint.ts';

const argv = yargs(hideBin(process.argv))
  .scriptName('lint-agent')
  .usage('Usage: $0 [dir]')
  .positional('dir', {
    type: 'string',
    description: 'Root directory containing .claude/skills/ (defaults to cwd)',
  })
  .option('list-checks', {
    type: 'boolean',
    description: 'List all checks the tool performs',
    default: false,
  })
  .parseSync();

if (argv.listChecks) {
  const idWidth = Math.max(...CHECKS.map((c) => c.id.length));
  for (const check of CHECKS) {
    const level = check.level === 'error' ? chalk.red('error') : chalk.yellow('warn ');
    console.log(`  ${level}  ${chalk.cyan(check.id.padEnd(idWidth))}  ${check.description}`);
  }
  process.exit(0);
}

const root = (argv._[0] as string) || process.cwd();

const roots = await findAllClaudeRoots(root);

if (roots.length === 0) {
  console.log(chalk.yellow('No .claude/ configuration directories found.'));
  process.exit(0);
}

for (const r of roots) {
  const rel = relative(root, r) || '.';
  console.log(chalk.dim(`Scanning ${rel}/.claude/`));
}
console.log();

const allErrors: { skill: string; message: string }[] = [];
const allWarnings: { skill: string; message: string }[] = [];
let totalSkills = 0;
let totalAgents = 0;
let totalRules = 0;

for (const r of roots) {
  const prefix = r === root ? '' : relative(root, r) + '/';
  const [skills, agents, rules, commands] = await Promise.all([
    lintSkills(r),
    lintAgents(r),
    lintRules(r),
    lintCommands(r),
  ]);

  totalSkills += skills.skillCount;
  totalAgents += agents.agentCount;
  totalRules += rules.ruleCount;

  allErrors.push(...skills.errors.map((e) => ({ ...e, skill: prefix + e.skill })));
  allErrors.push(...agents.errors.map((e) => ({ ...e, skill: prefix + e.skill })));
  allErrors.push(...rules.errors.map((e) => ({ ...e, skill: prefix + e.skill })));

  allWarnings.push(...agents.warnings.map((w) => ({ ...w, skill: prefix + w.skill })));
  allWarnings.push(...rules.warnings.map((w) => ({ ...w, skill: prefix + w.skill })));
  allWarnings.push(...commands.map((w) => ({ ...w, skill: prefix + w.skill })));
}

if (allWarnings.length > 0) {
  console.log(chalk.yellow(`${allWarnings.length} warning(s):\n`));
  for (const { skill, message } of allWarnings) {
    console.log(`  ${chalk.yellow(skill)}: ${message}`);
  }
  console.log();
}

if (allErrors.length > 0) {
  console.log(chalk.red(`${allErrors.length} error(s):\n`));
  for (const { skill, message } of allErrors) {
    console.log(`  ${chalk.yellow(skill)}: ${message}`);
  }
  console.log();
  process.exit(1);
}

const parts = [];
if (totalSkills > 0) parts.push(`${totalSkills} skill${totalSkills === 1 ? '' : 's'}`);
if (totalAgents > 0) parts.push(`${totalAgents} agent${totalAgents === 1 ? '' : 's'}`);
if (totalRules > 0) parts.push(`${totalRules} rule${totalRules === 1 ? '' : 's'}`);
const summary = parts.length > 0 ? parts.join(', ') : 'nothing';
console.log(chalk.green(`${summary} passed validation.`));
