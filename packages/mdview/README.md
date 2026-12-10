# mdview

Renders a markdown file, or markdown piped to it, as a styled page and opens it in your browser.

<!-- Screenshot of a rendered page in light and dark mode goes here. -->

```sh
mdview README.md
git log -5 --format='- %s' | mdview
some-agent "write up the plan" | mdview
```

It is handy at the end of a pipeline: an agent's plan, a generated report or `--help` output becomes a readable page with one command, and with no server to start or stop.

- GitHub-flavoured markdown: tables, task lists, fenced code.
- Light and dark styles that follow the system setting.
- [Mermaid](https://mermaid.js.org) diagrams in `mermaid` code blocks, loaded from a CDN when the page opens.
- YAML frontmatter shown as a table rather than as stray text.

## Modes

| Flag | For |
| --- | --- |
| (none) | Reading on screen. |
| `--minimal`, `-m` | Copying into Google Docs or an email: no fonts or colours, so the pasted text takes the destination's styles. |
| `--print`, `-p` | Printing or saving as PDF: white background, sans-serif, tight spacing. |
| `--out FILE`, `-o` | Writing the HTML to a file instead of opening it. Combines with the modes above. |

## Install

```sh
pnpm add -g @lavelle/mdview
```

Opens pages with `open` on macOS and `xdg-open` on Linux.

## Licence

MIT
