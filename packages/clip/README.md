# clip

Converts what is on the macOS clipboard between rich text, HTML, markdown, tables and CSV.

The clipboard holds rich text as HTML alongside a plain-text copy, and most tools only ever see the plain text. `clip` reads and writes the HTML directly, which makes these round trips one command each:

| Command | From the clipboard | To |
| --- | --- | --- |
| `clip md` | Rich text copied from a web page, Google Docs, Notion or Slack | GitHub-flavoured markdown on stdout |
| `clip rich` | Markdown | Rich text on the clipboard, ready to paste into an email, a doc or Slack. `--strip-headers` turns headings into bold text, for Slack. |
| `clip html` | Rich text | Its HTML, formatted with Prettier, on stdout |
| `clip table2csv` | A table copied from a web page or spreadsheet | CSV on stdout |
| `clip cleantable` | A table with its styling | The same table with only its structure, back on the clipboard |
| `clip list2table` | Lines of text | A one-column table, back on the clipboard |

```sh
clip md > notes.md                  # a copied web page, as markdown
pbcopy < draft.md && clip rich      # then paste the draft as rich text
clip table2csv > prices.csv
```

`clip md` tidies Slack's HTML first: emoji images become `:name:`, its paragraph spans become line breaks and its wrapper divs are removed, so a copied Slack thread comes out as clean markdown. `clip rich` puts a plain-text copy of the markdown on the clipboard beside the HTML, since some apps paste nothing when only HTML is offered.

## Install

```sh
brew install pandoc              # for clip md
pnpm add -g @lavelle/clip
```

macOS only. `clip html` highlights its output with [bat](https://github.com/sharkdp/bat) when it is installed.

## Licence

MIT
