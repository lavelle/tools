import { resolve } from 'node:path';
import type { Argv } from 'yargs';
import chalk from 'chalk';
import { authenticate } from './auth.ts';
import { createEvent } from './cal.ts';
import { parseIcsFile } from './ics-parser.ts';
import type { ParsedEvent } from './ics-parser.ts';

export function registerCalCommands(yargs: Argv): Argv {
  return yargs
    .command(
      'create <files..>',
      'Import ICS files to Google Calendar',
      (yargs) => {
        return yargs
          .positional('files', {
            describe: 'ICS file path(s) to import',
            type: 'string',
            array: true,
            demandOption: true,
          })
          .option('calendar', {
            alias: 'c',
            type: 'string',
            default: 'primary',
            describe: 'Calendar ID to import into (default: primary)',
          })
          .option('dry-run', {
            type: 'boolean',
            default: false,
            describe: 'Parse and show events without importing',
          });
      },
      async (argv) => {
        try {
          const files = (argv.files as string[]).map((f) => resolve(f));
          const calendarId = argv.calendar as string;
          const dryRun = argv['dry-run'] as boolean;

          // Parse all files first (fail fast on bad input)
          const parsed: { file: string; event: ParsedEvent }[] = [];
          for (const file of files) {
            const event = await parseIcsFile(file);
            parsed.push({ file, event });
          }

          if (dryRun) {
            for (const { file, event } of parsed) {
              console.log(chalk.bold(event.summary));
              console.log(chalk.gray(`  File:     ${file}`));
              console.log(chalk.gray(`  Start:    ${event.dtstart}`));
              console.log(chalk.gray(`  End:      ${event.dtend}`));
              if (event.location) console.log(chalk.gray(`  Location: ${event.location}`));
              if (event.alarmMinutes != null) {
                console.log(chalk.gray(`  Reminder: ${event.alarmMinutes} min before`));
              }
              console.log();
            }
            return;
          }

          const auth = await authenticate();
          for (const { file, event } of parsed) {
            const result = await createEvent(auth, event, calendarId);
            console.log(chalk.green(`Imported: ${result.summary}`) + chalk.gray(` (${file})`));
            if (result.htmlLink) {
              console.log(chalk.gray(`  ${result.htmlLink}`));
            }
          }

          console.log(chalk.bold(`\nImported ${parsed.length} event(s).`));
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .demandCommand(1, 'Please specify a cal subcommand');
}
