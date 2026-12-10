import chalk from 'chalk';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { authenticate, clearToken } from './auth.ts';
import { registerMailCommands } from './mail-commands.ts';
import { registerCalCommands } from './cal-commands.ts';
import { registerContactsCommands } from './contacts-commands.ts';

export function main(): void {
  yargs(hideBin(process.argv))
    .scriptName('goog')
    .usage('$0 <command> [options]')
    .command('mail', 'Gmail operations', (yargs) => registerMailCommands(yargs))
    .command('cal', 'Google Calendar operations', (yargs) => registerCalCommands(yargs))
    .command('contacts', 'Google Contacts', (yargs) => registerContactsCommands(yargs))
    .command(
      'auth',
      'Re-authorize (clear saved token and start fresh)',
      () => {},
      async () => {
        try {
          const cleared = await clearToken();
          if (cleared) {
            console.log(chalk.gray('Cleared saved token.'));
          }
          await authenticate();
          console.log(chalk.green('Re-authorized successfully.'));
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .demandCommand(1, 'Please specify a command')
    .strict()
    .help()
    .parse();
}
