/** @jsx h */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { h, JSX } from 'preact';

type RenderMode = 'full' | 'minimal' | 'print';

interface MarkdownPageProps {
  content: string;
  title: string;
  filename: string;
  mode?: RenderMode;
}

const minimalStyles = `
  body {
    max-width: 900px;
    margin: 0 auto;
    padding: 40px;
  }

  .filename {
    display: none;
  }

  .content h1,
  .content h2,
  .content h3,
  .content h4,
  .content h5,
  .content h6 {
    margin-top: 1.5em;
    margin-bottom: 0.5em;
  }

  .content h1 { font-size: 2em; }
  .content h2 { font-size: 1.5em; }
  .content h3 { font-size: 1.25em; }
  .content h4 { font-size: 1em; }

  .content p {
    margin-bottom: 1em;
  }

  .content ul,
  .content ol {
    margin-bottom: 1em;
    padding-left: 2em;
  }

  .content li {
    margin-bottom: 0.5em;
  }

  .content pre {
    white-space: pre-wrap;
    margin-bottom: 1em;
  }

  .content blockquote {
    margin-left: 1em;
    padding-left: 1em;
    border-left: 2px solid #ccc;
  }

  .content table {
    border-collapse: collapse;
    margin-bottom: 1em;
  }

  .content table th,
  .content table td {
    border: 1px solid #ccc;
    padding: 0.5em;
  }
`;

const printStyles = `
  @page {
    margin: 12mm 14mm;
    size: A4;
  }

  * {
    margin: 0;
    padding: 0;
    box-sizing: border-box;
  }

  html, body {
    background: #ffffff;
    color: #1a1a1a;
  }

  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    line-height: 1.4;
    max-width: 880px;
    margin: 0 auto;
    padding: 24px 32px;
    font-size: 12pt;
  }

  .filename {
    font-size: 10pt;
    color: #555;
    margin-bottom: 6px;
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  }

  .content h1,
  .content h2,
  .content h3,
  .content h4,
  .content h5,
  .content h6 {
    font-weight: 600;
    line-height: 1.2;
    color: #111;
    page-break-after: avoid;
    break-after: avoid;
  }

  .content h1 {
    font-size: 20pt;
    margin: 0 0 10px;
    padding-bottom: 4px;
    border-bottom: 1px solid #ddd;
  }

  .content h2 {
    font-size: 15pt;
    margin: 24px 0 8px;
    padding-bottom: 3px;
    border-bottom: 1px solid #eee;
  }

  .content h3 {
    font-size: 13pt;
    margin: 20px 0 6px;
  }

  .content h4 {
    font-size: 12pt;
    margin: 16px 0 6px;
  }

  .content h5,
  .content h6 {
    font-size: 11pt;
    margin: 14px 0 4px;
  }

  .content h1 + h2,
  .content h2 + h3,
  .content h3 + h4 {
    margin-top: 8px;
  }

  .content p {
    margin: 0 0 6px;
    orphans: 3;
    widows: 3;
  }

  .content a {
    color: #0066cc;
    text-decoration: none;
  }

  .content ul,
  .content ol {
    margin: 0 0 6px;
    padding-left: 24px;
  }

  .content li {
    margin-bottom: 2px;
  }

  .content li > p {
    margin-bottom: 2px;
  }

  .content li:has(> input[type='checkbox']) {
    list-style: none;
    margin-left: -20px;
  }

  .content code {
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 10pt;
    background: #f4f4f4;
    border: 1px solid #e2e2e2;
    border-radius: 3px;
    padding: 1px 4px;
  }

  .content pre {
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
    font-size: 10pt;
    background: #f7f7f7;
    border: 1px solid #e2e2e2;
    border-radius: 3px;
    padding: 8px 10px;
    margin: 0 0 8px;
    line-height: 1.35;
    white-space: pre-wrap;
    word-wrap: break-word;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .content pre code {
    padding: 0;
    background: none;
    border: none;
    font-size: 10pt;
  }

  .content blockquote {
    margin: 6px 0;
    padding-left: 10px;
    border-left: 2px solid #ccc;
    color: #444;
  }

  .content blockquote p {
    margin-bottom: 0;
  }

  .content hr {
    border: 0;
    height: 1px;
    background: #ddd;
    margin: 10px 0;
  }

  .content table {
    border-collapse: collapse;
    margin: 0 0 8px;
    width: 100%;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .content table th,
  .content table td {
    border: 1px solid #ccc;
    padding: 4px 8px;
    font-size: 11pt;
  }

  .content table th {
    background: #f4f4f4;
    font-weight: 600;
    text-align: left;
  }

  .content img {
    max-width: 100%;
    height: auto;
    margin: 6px 0;
    page-break-inside: avoid;
    break-inside: avoid;
  }

  .content input[type='checkbox'] {
    margin-right: 6px;
  }

  .content .frontmatter-table {
    width: auto;
    margin-bottom: 10px;
    font-size: 10pt;
  }

  .content .frontmatter-table td:first-child {
    font-weight: 600;
    white-space: nowrap;
    font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
  }

  @media print {
    body {
      padding: 0;
      max-width: none;
    }

    .filename {
      display: none;
    }

    .content a {
      color: #1a1a1a;
      text-decoration: none;
    }

    .content pre,
    .content table,
    .content img,
    .content blockquote {
      page-break-inside: avoid;
      break-inside: avoid;
    }
  }
`;

export function MarkdownPage({
  content,
  title,
  filename,
  mode = 'full',
}: MarkdownPageProps): JSX.Element {
  if (mode === 'minimal') {
    return (
      <html lang="en">
        <head>
          <meta charSet="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{title}</title>
          <style>{minimalStyles}</style>
        </head>
        <body>
          <div className="filename">{filename}</div>
          <div className="content" dangerouslySetInnerHTML={{ __html: content }} />
        </body>
      </html>
    );
  }

  if (mode === 'print') {
    return (
      <html lang="en">
        <head>
          <meta charSet="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>{title}</title>
          <style>{printStyles}</style>
        </head>
        <body>
          <div className="filename">{filename}</div>
          <div className="content" dangerouslySetInnerHTML={{ __html: content }} />
        </body>
      </html>
    );
  }

  return (
    <html lang="en">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>{title}</title>
        <script type="module">{`
          import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
          const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
          mermaid.initialize({
            startOnLoad: true,
            theme: prefersDark ? 'dark' : 'default'
          });
        `}</script>
        <style>{`
          * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
          }

          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif;
            line-height: 1.6;
            max-width: 900px;
            margin: 0 auto;
            padding: 60px 40px;
            font-size: 16px;
          }

          /* Light mode (sepia) */
          @media (prefers-color-scheme: light) {
            body {
              background: #f5f0e6;
              color: #3d3d3d;
            }

            .filename {
              color: #6b6b6b;
            }

            .content h1 {
              color: #2d2d2d;
              border-bottom: 1px solid #d4c5b0;
            }

            .content h2 {
              color: #2d2d2d;
              border-bottom: 1px solid #d4c5b0;
            }

            .content h3,
            .content h4,
            .content h5,
            .content h6 {
              color: #2d2d2d;
            }

            .content a {
              color: #0066cc;
            }

            .content code {
              background: #e8e0d4;
              border: 1px solid #d4c5b0;
              color: #2d2d2d;
            }

            .content pre {
              background: #e8e0d4;
              border: 1px solid #d4c5b0;
            }

            .content blockquote {
              border-left: 3px solid #d4c5b0;
              color: #6b6b6b;
            }

            .content hr {
              background-color: #d4c5b0;
            }

            .content table th {
              border: 1px solid #d4c5b0;
              background-color: #e8e0d4;
            }

            .content table td {
              border: 1px solid #d4c5b0;
            }

            .content table tr {
              background-color: #f5f0e6;
              border-top: 1px solid #d4c5b0;
            }

            .content table tr:nth-child(2n) {
              background-color: #e8e0d4;
            }

            .content .mermaid {
              background: #e8e0d4;
              border: 1px solid #d4c5b0;
            }
          }

          /* Dark mode */
          @media (prefers-color-scheme: dark) {
            body {
              background: #0d1117;
              color: #e6edf3;
            }

            .filename {
              color: #7d8590;
            }

            .content h1 {
              color: #e6edf3;
              border-bottom: 1px solid #21262d;
            }

            .content h2 {
              color: #e6edf3;
              border-bottom: 1px solid #21262d;
            }

            .content h3,
            .content h4,
            .content h5,
            .content h6 {
              color: #e6edf3;
            }

            .content a {
              color: #58a6ff;
            }

            .content code {
              background: #161b22;
              border: 1px solid #30363d;
            }

            .content pre {
              background: #161b22;
              border: 1px solid #30363d;
            }

            .content blockquote {
              border-left: 3px solid #30363d;
              color: #7d8590;
            }

            .content hr {
              background-color: #21262d;
            }

            .content table th {
              border: 1px solid #30363d;
              background-color: #161b22;
            }

            .content table td {
              border: 1px solid #30363d;
            }

            .content table tr {
              background-color: #0d1117;
              border-top: 1px solid #21262d;
            }

            .content table tr:nth-child(2n) {
              background-color: #161b22;
            }

            .content .mermaid {
              background: #161b22;
              border: 1px solid #30363d;
            }
          }

          .filename {
            font-size: 14px;
            margin-bottom: 8px;
            font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
          }

          .content h1 {
            font-size: 32px;
            font-weight: 600;
            line-height: 1.25;
            margin-bottom: 16px;
            padding-bottom: 8px;
          }

          .content h2 {
            font-size: 24px;
            font-weight: 600;
            line-height: 1.25;
            margin-top: 24px;
            margin-bottom: 16px;
            padding-bottom: 8px;
          }

          .content h3 {
            font-size: 20px;
            font-weight: 600;
            line-height: 1.25;
            margin-top: 24px;
            margin-bottom: 16px;
          }

          .content h4 {
            font-size: 16px;
            font-weight: 600;
            line-height: 1.25;
            margin-top: 24px;
            margin-bottom: 16px;
          }

          .content h5,
          .content h6 {
            font-size: 14px;
            font-weight: 600;
            line-height: 1.25;
            margin-top: 24px;
            margin-bottom: 16px;
          }

          .content p {
            margin-bottom: 16px;
            line-height: 1.7;
          }

          .content a {
            text-decoration: none;
          }

          .content a:hover {
            text-decoration: underline;
          }

          .content ul,
          .content ol {
            margin-bottom: 16px;
            padding-left: 32px;
          }

          .content li {
            margin-bottom: 8px;
          }

          .content li > p {
            margin-bottom: 8px;
          }

          .content code {
            padding: 3px 6px;
            border-radius: 6px;
            font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
            font-size: 13.6px;
          }

          .content pre {
            padding: 16px;
            border-radius: 6px;
            overflow-x: auto;
            margin-bottom: 16px;
            line-height: 1.45;
          }

          .content pre code {
            padding: 0;
            background: none;
            border: none;
            font-size: 13.6px;
          }

          .content blockquote {
            padding-left: 16px;
            margin: 16px 0;
          }

          .content blockquote p {
            margin-bottom: 0;
          }

          .content hr {
            height: 2px;
            padding: 0;
            margin: 24px 0;
            border: 0;
          }

          .content table {
            border-spacing: 0;
            border-collapse: collapse;
            margin-bottom: 16px;
            width: 100%;
          }

          .content table th {
            font-weight: 600;
            padding: 6px 13px;
          }

          .content table td {
            padding: 6px 13px;
          }

          .content table tr {
            border-top: 1px solid;
          }

          .content img {
            max-width: 100%;
            height: auto;
            margin: 16px 0;
          }

          .content input[type="checkbox"] {
            margin-right: 8px;
          }

          .content .frontmatter-table {
            width: auto;
            margin-bottom: 24px;
            font-size: 14px;
            border-radius: 6px;
            overflow: hidden;
          }

          .content .frontmatter-table td:first-child {
            font-weight: 600;
            white-space: nowrap;
            font-family: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;
            font-size: 13px;
          }

          .content .mermaid {
            padding: 16px;
            border-radius: 6px;
            margin: 16px 0;
          }

          @media (max-width: 768px) {
            body {
              padding: 30px 20px;
            }

            .content h1 {
              font-size: 28px;
            }

            .content h2 {
              font-size: 22px;
            }

            .content h3 {
              font-size: 18px;
            }
          }
        `}</style>
      </head>
      <body>
        <div className="filename">{filename}</div>
        <div className="content" dangerouslySetInnerHTML={{ __html: content }} />
      </body>
    </html>
  );
}
