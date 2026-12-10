#!/usr/bin/env tsx
import { execSync, spawnSync } from 'node:child_process';
import prettier from 'prettier';
import clipboardy from 'clipboardy';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import {
  cleanHtmlForMarkdown,
  cleanTableHtml,
  htmlTableToCsv,
  listToTableHtml,
  markdownToRichHtml,
} from './src/core.ts';

// ---------------------------------------------------------------------------
// Clipboard helpers (HTML format requires osascript on macOS)
// ---------------------------------------------------------------------------

import { getClipboardHtml, setClipboardHtml } from './src/clipboard.ts';

// ---------------------------------------------------------------------------
// Subcommands
// ---------------------------------------------------------------------------

function cmdMarkdown(raw: boolean): void {
  const html = raw ? clipboardy.readSync() : getClipboardHtml();
  const cleaned = cleanHtmlForMarkdown(html);
  if (spawnSync('pandoc', ['--version']).status !== 0) {
    console.error('clip md needs pandoc (brew install pandoc).');
    process.exit(1);
  }
  const md = execSync('pandoc -f html -t gfm', {
    input: cleaned,
    encoding: 'utf-8',
  });
  process.stdout.write(md);
}

async function cmdHtml(): Promise<void> {
  const html = getClipboardHtml();
  const formatted = await prettier.format(html, { parser: 'html' });
  // Highlighted with bat when it is installed and the output is a terminal.
  const bat = process.stdout.isTTY && spawnSync('bat', ['--version']).status === 0;
  if (!bat) {
    process.stdout.write(formatted);
    return;
  }
  execSync('bat -l html --paging=never', {
    input: formatted,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
}

function cmdList2table(): void {
  const text = clipboardy.readSync();
  const table = listToTableHtml(text);
  setClipboardHtml(table);
  console.log('Converted list to HTML table and copied to clipboard');
}

function cmdCleantable(): void {
  const html = getClipboardHtml();
  const cleaned = cleanTableHtml(html);
  if (!cleaned) {
    console.error('No <table> found in clipboard HTML');
    process.exit(1);
  }
  setClipboardHtml(cleaned);
  console.log('Cleaned table formatting and copied to clipboard');
}

function cmdRichtext(stripHeaders: boolean): void {
  const markdown = clipboardy.readSync();
  const html = markdownToRichHtml(markdown, stripHeaders);
  setClipboardHtml(html, markdown);
  console.log('Converted markdown to rich text and copied to clipboard');
}

function cmdTable2csv(): void {
  const html = getClipboardHtml();
  const csv = htmlTableToCsv(html);
  if (!csv) {
    console.error('No table data found in clipboard HTML');
    process.exit(1);
  }
  process.stdout.write(csv);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

if (process.platform !== 'darwin') {
  console.error('clip reads and writes the macOS pasteboard, so it runs on macOS only.');
  process.exit(1);
}

yargs(hideBin(process.argv))
  .scriptName('clip')
  .usage('$0 <command>')
  .command(
    ['md', 'markdown'],
    'Convert rich text clipboard to markdown (GitHub-flavored)',
    {
      raw: {
        type: 'boolean',
        default: false,
        describe: 'Treat clipboard as raw HTML text instead of rich text',
      },
    },
    (argv) => cmdMarkdown(argv.raw as boolean),
  )
  .command('html', 'Convert rich text clipboard to HTML (pretty-printed)', {}, () => cmdHtml())
  .command('list2table', 'Convert newline-separated list to HTML table', {}, () => cmdList2table())
  .command('cleantable', 'Strip all formatting from a table, keeping structure', {}, () =>
    cmdCleantable(),
  )
  .command(
    ['rich', 'richtext'],
    'Convert markdown clipboard to pasteable rich text',
    {
      'strip-headers': {
        type: 'boolean',
        default: false,
        describe: 'Replace <h*> tags with <b> (for Slack which lacks header support)',
      },
    },
    (argv) => cmdRichtext(argv['strip-headers'] as boolean),
  )
  .command('table2csv', 'Convert HTML table in clipboard to CSV', {}, () => cmdTable2csv())
  .demandCommand(1, 'Please specify a command')
  .strict()
  .help()
  .parse();
