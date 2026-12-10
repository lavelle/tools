import type { Argv } from 'yargs';
import chalk from 'chalk';
import { authenticate } from './auth.ts';
import {
  applyEdits,
  getPerson,
  listContacts,
  matchesQuery,
  toContact,
  updateContact,
  type Contact,
} from './contacts.ts';

function printContact(c: Contact): void {
  console.log(chalk.bold(c.name ?? '(no name)'));
  for (const e of c.emails) console.log(chalk.gray(`  Email:    ${e}`));
  for (const p of c.phones) console.log(chalk.gray(`  Phone:    ${p}`));
  for (const a of c.addresses) console.log(chalk.gray(`  Address:  ${a}`));
  for (const r of c.relations) console.log(chalk.gray(`  Relation: ${r}`));
  if (c.updatedAt) console.log(chalk.gray(`  Updated:  ${c.updatedAt}`));
  console.log(chalk.gray(`  Id:       ${c.resourceName}`));
  console.log();
}

export function registerContactsCommands(yargs: Argv): Argv {
  return yargs
    .command(
      'list [query]',
      'List Google Contacts, optionally filtered by name, email or phone',
      (yargs) =>
        yargs
          .positional('query', {
            describe: 'Only contacts whose name, email or phone contains this',
            type: 'string',
          })
          .option('json', {
            type: 'boolean',
            default: false,
            describe: 'Print the contacts as a JSON array',
          }),
      async (argv) => {
        try {
          const auth = await authenticate();
          const query = argv.query as string | undefined;
          const all = await listContacts(auth);
          const contacts = query ? all.filter((c) => matchesQuery(c, query)) : all;
          if (argv.json) {
            console.log(JSON.stringify(contacts, null, 2));
            return;
          }
          for (const c of contacts) printContact(c);
          console.log(chalk.gray(`${contacts.length} of ${all.length} contacts`));
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'update <contact>',
      'Add or remove emails, phones, addresses and relations on one contact; everything else is kept',
      (yargs) =>
        yargs
          .positional('contact', {
            describe: 'Resource name (people/c...) or a name, email or phone matching one contact',
            type: 'string',
            demandOption: true,
          })
          .option('add-email', { type: 'string', array: true, describe: 'Email to add' })
          .option('remove-email', {
            type: 'string',
            array: true,
            describe: 'Remove the one email containing this',
          })
          .option('add-phone', { type: 'string', array: true, describe: 'Phone number to add' })
          .option('remove-phone', {
            type: 'string',
            array: true,
            describe: 'Remove the one phone whose digits contain these digits',
          })
          .option('add-address', {
            type: 'string',
            array: true,
            describe: 'Address to add, written on one line',
          })
          .option('remove-address', {
            type: 'string',
            array: true,
            describe: 'Remove the one address containing this',
          })
          .option('add-relation', {
            type: 'string',
            array: true,
            describe: 'Relation to add as TYPE=NAME, e.g. spouse=Sophie or child=Clara',
          })
          .option('remove-relation', {
            type: 'string',
            array: true,
            describe: 'Remove the one relation whose name contains this',
          })
          .option('dry-run', {
            type: 'boolean',
            default: false,
            describe: 'Show the contact before and after without saving',
          }),
      async (argv) => {
        try {
          const auth = await authenticate();
          const target = argv.contact as string;
          let resourceName = target;
          if (!target.startsWith('people/')) {
            const hits = (await listContacts(auth)).filter((c) => matchesQuery(c, target));
            if (hits.length !== 1) {
              const names = hits.map((c) => `${c.name} (${c.resourceName})`).join(', ');
              throw new Error(
                hits.length === 0
                  ? `No contact matches "${target}"`
                  : `"${target}" matches ${hits.length} contacts: ${names}. Pass the resource name instead.`,
              );
            }
            resourceName = hits[0].resourceName;
          }

          const before = await getPerson(auth, resourceName);
          const { person, fields } = applyEdits(before, {
            addEmails: argv['add-email'] as string[] | undefined,
            removeEmails: argv['remove-email'] as string[] | undefined,
            addPhones: argv['add-phone'] as string[] | undefined,
            removePhones: argv['remove-phone'] as string[] | undefined,
            addAddresses: argv['add-address'] as string[] | undefined,
            removeAddresses: argv['remove-address'] as string[] | undefined,
            addRelations: ((argv['add-relation'] as string[] | undefined) ?? []).map((r) => {
              const i = r.indexOf('=');
              if (i <= 0 || i === r.length - 1) {
                throw new Error(`--add-relation "${r}" must be TYPE=NAME, e.g. spouse=Sophie`);
              }
              return { type: r.slice(0, i).trim(), person: r.slice(i + 1).trim() };
            }),
            removeRelations: argv['remove-relation'] as string[] | undefined,
          });
          if (fields.length === 0)
            throw new Error('Nothing to change: pass an --add-* or --remove-* option');

          console.log(chalk.gray('Before:'));
          printContact(toContact(before));
          if (argv['dry-run']) {
            console.log(chalk.gray('After (not saved):'));
            printContact(toContact(person));
            return;
          }
          const after = await updateContact(auth, person, fields);
          console.log(chalk.green('Saved:'));
          printContact(after);
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .demandCommand(1, 'Please specify a contacts command');
}
