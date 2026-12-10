import chalk from 'chalk';
import { recordAndFormat, type Observation } from '../diaglog/index.ts';
import { fail, worstSeverity, type Finding, type HealthSection, type Severity } from './types.ts';

export interface SectionResult {
  name: string;
  title: string;
  findings: Finding[];
  severity: Severity;
}

const MARKERS: Record<Severity, string> = {
  ok: '[ok]',
  warn: '[--]',
  fail: '[!!]',
};

function colourFor(severity: Severity): (s: string) => string {
  if (severity === 'ok') return chalk.green;
  if (severity === 'warn') return chalk.yellow;
  return chalk.red;
}

function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

export function printFinding(finding: Finding): void {
  const colour = colourFor(finding.severity);
  console.log(colour(`  ${MARKERS[finding.severity]} ${finding.message}`));

  if (finding.detail) {
    console.log(chalk.gray(indent(finding.detail, '       ')));
  }
  if (finding.fix) {
    console.log(chalk.yellow(indent(finding.fix, '       ')));
  }
}

/**
 * Collapse a section to a single loggable observation. Findings have no stable
 * identity across runs, but sections do, so the section is the right granularity
 * for history.
 */
export function toObservation(result: SectionResult): Observation {
  const counts: Record<Severity, number> = { ok: 0, warn: 0, fail: 0 };
  for (const finding of result.findings) counts[finding.severity]++;

  return {
    key: result.name,
    status: result.severity,
    message: result.findings.find((f) => f.severity === result.severity)?.message,
    attributes: { ok: counts.ok, warn: counts.warn, fail: counts.fail },
  };
}

/** Filter a section registry by --only slugs; an empty filter keeps everything. */
export function selectSections(sections: HealthSection[], only?: string[]): HealthSection[] {
  if (!only || only.length === 0) return sections;
  const wanted = new Set(only.map((s) => s.toLowerCase()));
  return sections.filter((s) => wanted.has(s.name));
}

/** Run a section, turning a thrown error into a 'fail' finding so one broken
 *  check cannot take the rest of the report down with it. */
async function runSection(section: HealthSection): Promise<Finding[]> {
  try {
    return await section.run();
  } catch (err) {
    return [fail('Check crashed', err instanceof Error ? err.message : String(err))];
  }
}

export interface HealthcheckOptions {
  /** Name the diaglog history is filed under (e.g. 'netutil') */
  tool: string;
  /** Every registered section, in the order they should run */
  sections: HealthSection[];
  only?: string[] | undefined;
  json?: boolean | undefined;
  quiet?: boolean | undefined;
  stats?: boolean | undefined;
}

export async function runHealthcheck(options: HealthcheckOptions): Promise<number> {
  const selected = selectSections(options.sections, options.only);

  if (selected.length === 0) {
    const available = options.sections.map((s) => s.name).join(', ');
    console.error(chalk.red(`No matching sections. Available: ${available}`));
    return 1;
  }

  const results: SectionResult[] = [];

  for (const section of selected) {
    if (!options.json) {
      console.log(chalk.bold.cyan(`\n${section.title}`));
      console.log(chalk.gray('-'.repeat(section.title.length)));
    }

    const findings = await runSection(section);
    const severity = worstSeverity(findings);
    results.push({ name: section.name, title: section.title, findings, severity });

    if (!options.json) {
      const visible = options.quiet ? findings.filter((f) => f.severity !== 'ok') : findings;
      if (visible.length === 0) {
        console.log(chalk.green('  [ok] nothing to report'));
      }
      for (const finding of visible) {
        printFinding(finding);
      }
    }
  }

  const overall = worstSeverity(results.flatMap((r) => r.findings));

  if (options.json) {
    console.log(JSON.stringify({ overall, sections: results }, null, 2));
  } else {
    const failures = results.filter((r) => r.severity === 'fail');
    const warnings = results.filter((r) => r.severity === 'warn');

    console.log();
    if (overall === 'ok') {
      console.log(chalk.green.bold('All checks passed'));
    } else if (overall === 'warn') {
      console.log(chalk.yellow.bold(`Warnings in: ${warnings.map((r) => r.title).join(', ')}`));
    } else {
      console.log(chalk.red.bold(`Problems found in: ${failures.map((r) => r.title).join(', ')}`));
    }
  }

  // Only whole-house runs are logged: a --only run would make every section it
  // skipped look like it had disappeared when the next run diffs against it.
  if (!options.only || options.only.length === 0) {
    const report = await recordAndFormat(options.tool, 'healthcheck', results.map(toObservation));
    if (report && !options.json && options.stats !== false) {
      console.log(`\n${report}`);
    }
  }

  return overall === 'fail' ? 1 : 0;
}
