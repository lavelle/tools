import type { Argv } from 'yargs';
import chalk from 'chalk';
import { authenticate } from './auth.ts';
import {
  listMessages,
  searchMessages,
  getMessage,
  getLabels,
  downloadAttachment,
  getThread,
  getRawMessage,
} from './mail.ts';
import type { GmailMessage } from './mail.ts';

function formatMessage(msg: GmailMessage, index: number): string {
  const date = msg.date ? new Date(msg.date).toLocaleDateString() : '';
  return [
    chalk.gray(`${index + 1}.`) + ' ' + chalk.bold(msg.subject),
    `   ${chalk.cyan(msg.from)}  ${chalk.gray(date)}`,
    msg.snippet ? `   ${chalk.dim(msg.snippet.slice(0, 120))}` : '',
    `   ${chalk.gray(`id: ${msg.id}`)}`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function registerMailCommands(yargs: Argv): Argv {
  return yargs
    .command(
      'list',
      'List recent messages',
      (yargs) => {
        return yargs
          .option('limit', {
            alias: 'n',
            type: 'number',
            default: 10,
            describe: 'Number of messages to show',
          })
          .option('label', {
            alias: 'l',
            type: 'string',
            describe: 'Label/folder to list (default: INBOX)',
          });
      },
      async (argv) => {
        try {
          const auth = await authenticate();
          const messages = await listMessages(auth, {
            limit: argv.limit,
            label: argv.label,
          });

          if (messages.length === 0) {
            console.log(chalk.yellow('No messages found.'));
            return;
          }

          console.log(chalk.bold(`Showing ${messages.length} messages:\n`));
          for (const [i, msg] of messages.entries()) {
            console.log(formatMessage(msg, i));
            if (i < messages.length - 1) console.log();
          }
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'search <query>',
      'Search messages with Gmail query syntax',
      (yargs) => {
        return yargs
          .positional('query', {
            describe: 'Gmail search query (e.g. "from:alice subject:meeting")',
            type: 'string',
            demandOption: true,
          })
          .option('limit', {
            alias: 'n',
            type: 'number',
            default: 10,
            describe: 'Max results to show',
          })
          .option('json', {
            type: 'boolean',
            default: false,
            describe: 'Print results as JSON instead of formatted text',
          });
      },
      async (argv) => {
        try {
          const auth = await authenticate();
          const messages = await searchMessages(auth, argv.query as string, argv.limit);

          if (argv.json) {
            console.log(JSON.stringify(messages));
            return;
          }

          if (messages.length === 0) {
            console.log(chalk.yellow('No messages matched your search.'));
            return;
          }

          console.log(chalk.bold(`Found ${messages.length} messages:\n`));
          for (const [i, msg] of messages.entries()) {
            console.log(formatMessage(msg, i));
            if (i < messages.length - 1) console.log();
          }
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'thread <thread-id>',
      'List all messages in a Gmail thread',
      (yargs) => {
        return yargs
          .positional('thread-id', {
            describe: 'Thread ID (shown as "Thread:" in `mail read` output)',
            type: 'string',
            demandOption: true,
          })
          .option('json', {
            type: 'boolean',
            default: false,
            describe: 'Print results as JSON instead of formatted text',
          });
      },
      async (argv) => {
        try {
          const auth = await authenticate();
          const messages = await getThread(auth, argv['thread-id'] as string);

          if (argv.json) {
            console.log(JSON.stringify(messages));
            return;
          }

          if (messages.length === 0) {
            console.log(chalk.yellow('No messages found in this thread.'));
            return;
          }

          console.log(chalk.bold(`${messages.length} messages in thread:\n`));
          for (const [i, msg] of messages.entries()) {
            console.log(formatMessage(msg, i));
            if (i < messages.length - 1) console.log();
          }
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'raw <message-id>',
      'Save the raw RFC822 source of a message to a file',
      (yargs) => {
        return yargs
          .positional('message-id', {
            describe: 'Message ID (shown in list/search/thread output)',
            type: 'string',
            demandOption: true,
          })
          .option('output', {
            alias: 'o',
            type: 'string',
            demandOption: true,
            describe: 'Path to write the .eml file to',
          });
      },
      async (argv) => {
        const { writeFile, mkdir } = await import('node:fs/promises');
        const { dirname, resolve } = await import('node:path');

        try {
          const auth = await authenticate();
          const raw = await getRawMessage(auth, argv['message-id'] as string);

          const outputPath = resolve(argv.output as string);
          await mkdir(dirname(outputPath), { recursive: true });
          await writeFile(outputPath, raw);
          console.log(chalk.green(`Saved: ${outputPath} (${Math.ceil(raw.length / 1024)} KB)`));
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'read <message-id>',
      'Read a specific message by ID',
      (yargs) => {
        return yargs.positional('message-id', {
          describe: 'Message ID (shown in list/search output)',
          type: 'string',
          demandOption: true,
        });
      },
      async (argv) => {
        try {
          const auth = await authenticate();
          const msg = await getMessage(auth, argv['message-id'] as string);

          console.log(chalk.bold(msg.subject));
          console.log(chalk.cyan(`From: ${msg.from}`));
          console.log(chalk.cyan(`To:   ${msg.to}`));
          console.log(chalk.gray(`Date: ${msg.date}`));
          console.log(chalk.gray(`Thread: ${msg.threadId}`));
          if (msg.labels.length > 0) {
            console.log(chalk.gray(`Labels: ${msg.labels.join(', ')}`));
          }
          if (msg.attachments.length > 0) {
            console.log(chalk.yellow(`Attachments (${msg.attachments.length}):`));
            for (const att of msg.attachments) {
              const size =
                att.size > 1024 * 1024
                  ? `${(att.size / 1024 / 1024).toFixed(1)} MB`
                  : `${Math.ceil(att.size / 1024)} KB`;
              console.log(chalk.yellow(`  - ${att.filename} (${size})`));
            }
          }
          console.log(chalk.gray('---'));
          console.log(msg.body);
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'open <message-id>',
      'Open a message in Gmail in the browser',
      (yargs) => {
        return yargs.positional('message-id', {
          describe: 'Message ID (shown in list/search output)',
          type: 'string',
          demandOption: true,
        });
      },
      async (argv) => {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execFileAsync = promisify(execFile);

        try {
          const auth = await authenticate();
          const msg = await getMessage(auth, argv['message-id'] as string);
          const url = `https://mail.google.com/mail/u/0/#inbox/${msg.threadId}`;
          console.log(chalk.gray(`Opening: ${url}`));
          await execFileAsync('open', [url]);
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'write',
      'Open a Gmail compose window with prefilled fields',
      (yargs) => {
        return yargs
          .option('to', {
            type: 'string',
            describe: 'Recipient email address(es), comma-separated',
          })
          .option('cc', {
            type: 'string',
            describe: 'CC email address(es), comma-separated',
          })
          .option('bcc', {
            type: 'string',
            describe: 'BCC email address(es), comma-separated',
          })
          .option('subject', {
            alias: 's',
            type: 'string',
            describe: 'Email subject line',
          })
          .option('body', {
            alias: 'b',
            type: 'string',
            describe: 'Email body text',
          });
      },
      async (argv) => {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        const execFileAsync = promisify(execFile);

        const params = new URLSearchParams({ view: 'cm', fs: '1' });
        if (argv.to) params.set('to', argv.to as string);
        if (argv.cc) params.set('cc', argv.cc as string);
        if (argv.bcc) params.set('bcc', argv.bcc as string);
        if (argv.subject) params.set('su', argv.subject as string);
        if (argv.body) params.set('body', argv.body as string);

        const url = `https://mail.google.com/mail/?${params.toString()}`;
        console.log(chalk.gray(`Opening: ${url}`));
        await execFileAsync('open', [url]);
      },
    )
    .command(
      'download <message-id>',
      'Download attachments from a message',
      (yargs) => {
        return yargs
          .positional('message-id', {
            describe: 'Message ID (shown in list/search output)',
            type: 'string',
            demandOption: true,
          })
          .option('output-dir', {
            alias: 'o',
            type: 'string',
            default: '.',
            describe: 'Directory to save attachments to',
          })
          .option('filename', {
            alias: 'f',
            type: 'string',
            describe: 'Download only the attachment with this filename',
          });
      },
      async (argv) => {
        const { writeFile, mkdir } = await import('node:fs/promises');
        const { join, resolve } = await import('node:path');

        try {
          const auth = await authenticate();
          const msg = await getMessage(auth, argv['message-id'] as string);

          if (msg.attachments.length === 0) {
            console.log(chalk.yellow('This message has no attachments.'));
            return;
          }

          let toDownload = msg.attachments;
          if (argv.filename) {
            toDownload = toDownload.filter((a) => a.filename === argv.filename);
            if (toDownload.length === 0) {
              console.log(chalk.yellow(`No attachment named "${argv.filename}".`));
              console.log('Available attachments:');
              for (const att of msg.attachments) {
                console.log(`  - ${att.filename}`);
              }
              return;
            }
          }

          const outputDir = resolve(argv['output-dir'] as string);
          await mkdir(outputDir, { recursive: true });

          for (const att of toDownload) {
            const data = await downloadAttachment(auth, msg.id, att.id);
            const outputPath = join(outputDir, att.filename);
            await writeFile(outputPath, data);
            const size =
              data.length > 1024 * 1024
                ? `${(data.length / 1024 / 1024).toFixed(1)} MB`
                : `${Math.ceil(data.length / 1024)} KB`;
            console.log(chalk.green(`Saved: ${outputPath} (${size})`));
          }
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .command(
      'labels',
      'List available labels/folders',
      () => {},
      async () => {
        try {
          const auth = await authenticate();
          const labels = await getLabels(auth);

          labels.sort((a, b) => a.name.localeCompare(b.name));

          for (const label of labels) {
            console.log(`${chalk.bold(label.name)}  ${chalk.gray(label.id)}`);
          }
        } catch (error: unknown) {
          console.error(chalk.red((error as Error).message));
          process.exit(1);
        }
      },
    )
    .demandCommand(1, 'Please specify a mail subcommand');
}
