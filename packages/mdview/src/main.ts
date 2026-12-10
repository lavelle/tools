import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { renderMarkdown, type RenderMode } from './render.ts';

export function main(): void {
  yargs(hideBin(process.argv))
    .scriptName('mdview')
    .usage('$0 [file]')
    .option('minimal', {
      alias: 'm',
      type: 'boolean',
      description: 'Use minimal styling (no fonts or colours), for pasting into Google Docs',
    })
    .option('print', {
      alias: 'p',
      type: 'boolean',
      description: 'Use print-friendly styling (white background, sans-serif, tight spacing)',
    })
    .option('out', {
      alias: 'o',
      type: 'string',
      description: 'Write the HTML to this file instead of opening it',
    })
    .conflicts('minimal', 'print')
    .command(
      '$0 [file]',
      'View a markdown file in the browser (or read from stdin if no file is given)',
      (y) =>
        y.positional('file', {
          describe: 'Path to the markdown file (reads stdin if not given)',
          type: 'string',
          demandOption: false,
        }),
      (argv) => {
        const mode: RenderMode = argv.minimal ? 'minimal' : argv.print ? 'print' : 'full';
        const { content, filename } = argv.file ? readFile(argv.file) : readStdin();
        output(content, filename, titleOf(content, filename), mode, argv.out);
      },
    )
    .example('$0 README.md', 'View README.md in the browser')
    .example('echo "# Hello" | $0', 'View markdown from stdin')
    .example('$0 --minimal README.md', 'Minimal styling, for copy and paste')
    .example('$0 --print README.md -o readme.html', 'Print styling, written to a file')
    .strict()
    .help()
    .alias('help', 'h')
    .parseSync();
}

/** The command that opens a file in the default browser. */
function opener(): string {
  if (process.platform === 'darwin') return 'open';
  if (process.platform === 'win32') return 'explorer';
  return 'xdg-open';
}

function output(
  markdown: string,
  filename: string,
  title: string,
  mode: RenderMode,
  out: string | undefined,
): void {
  const html = renderMarkdown(markdown, filename, title, mode);
  if (out) {
    writeFileSync(out, html, 'utf-8');
    console.log(`Wrote ${out}`);
    return;
  }
  const file = join(tmpdir(), `mdview-${Date.now()}.html`);
  writeFileSync(file, html, 'utf-8');
  execFileSync(opener(), [file], { stdio: 'inherit' });
  console.log(`Opened ${filename} in the default browser`);
}

function titleOf(markdown: string, fallback: string): string {
  const h1 = markdown.match(/^#\s+(.+)$/m);
  return h1 ? h1[1]! : fallback;
}

function readStdin(): { content: string; filename: string } {
  if (process.stdin.isTTY) {
    console.error('Error: no file given, and nothing piped to stdin');
    process.exit(1);
  }
  // readFileSync on fd 0 reads piped stdin synchronously.
  return { content: readFileSync(0, 'utf-8'), filename: 'stdin' };
}

function readFile(path: string): { content: string; filename: string } {
  if (!existsSync(path)) {
    console.error(`Error: file not found: ${path}`);
    process.exit(1);
  }
  return { content: readFileSync(path, 'utf-8'), filename: basename(path) };
}
