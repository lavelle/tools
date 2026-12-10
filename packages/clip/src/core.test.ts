import { describe, expect, it } from 'vitest';
import { csvEscape, htmlTableToCsv, markdownToRichHtml } from './core.ts';

describe('markdownToRichHtml', () => {
  it('converts basic markdown to HTML', () => {
    const result = markdownToRichHtml('**bold** and *italic*', false);
    expect(result).toContain('<strong>bold</strong>');
    expect(result).toContain('<em>italic</em>');
  });

  it('converts headings to HTML headings by default', () => {
    const result = markdownToRichHtml('# Title\n\n## Subtitle', false);
    expect(result).toContain('<h1>Title</h1>');
    expect(result).toContain('<h2>Subtitle</h2>');
  });

  it('replaces headings with bold when stripHeaders is true', () => {
    const result = markdownToRichHtml('# Title\n\n## Subtitle\n\nBody text', true);
    expect(result).not.toMatch(/<h[1-6]/);
    expect(result).toContain('<br><p><b>Title</b></p>');
    expect(result).toContain('<br><p><b>Subtitle</b></p>');
    expect(result).toContain('Body text');
  });

  it('converts markdown lists', () => {
    const result = markdownToRichHtml('- one\n- two\n- three', false);
    expect(result).toContain('<li>');
    expect(result).toContain('one');
  });

  it('converts markdown links', () => {
    const result = markdownToRichHtml('[example](https://example.com)', false);
    expect(result).toContain('href="https://example.com"');
    expect(result).toContain('example');
  });

  it('converts code blocks', () => {
    const result = markdownToRichHtml('```\nconst x = 1;\n```', false);
    expect(result).toContain('<code>');
    expect(result).toContain('const x = 1;');
  });
});

describe('csvEscape', () => {
  it('returns plain fields unchanged', () => {
    expect(csvEscape('hello')).toBe('hello');
  });

  it('quotes fields containing commas', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
  });

  it('quotes and doubles internal double-quotes', () => {
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
  });

  it('quotes fields containing newlines', () => {
    expect(csvEscape('line1\nline2')).toBe('"line1\nline2"');
  });
});

describe('htmlTableToCsv', () => {
  it('converts a simple single table', () => {
    const html = `
      <table>
        <tr><th>Name</th><th>Age</th><th>City</th></tr>
        <tr><td>Alice</td><td>30</td><td>London</td></tr>
        <tr><td>Bob</td><td>25</td><td>Paris</td></tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(
      ['Name,Age,City', 'Alice,30,London', 'Bob,25,Paris', ''].join('\n'),
    );
  });

  it('handles a table with no headers', () => {
    const html = `
      <table>
        <tr><td>Lorem</td><td>42.50</td></tr>
        <tr><td>Ipsum</td><td>99.10</td></tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(['Lorem,42.50', 'Ipsum,99.10', ''].join('\n'));
  });

  it('escapes fields containing commas and quotes', () => {
    const html = `
      <table>
        <tr><th>Item</th><th>Note</th></tr>
        <tr><td>Widget</td><td>size "large", heavy</td></tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(
      ['Item,Note', 'Widget,"size ""large"", heavy"', ''].join('\n'),
    );
  });

  it('returns empty string when no table data exists', () => {
    expect(htmlTableToCsv('<div>no tables here</div>')).toBe('');
  });

  it('skips icon-only cells (img with no text)', () => {
    const html = `
      <table>
        <tr><th>Product</th><th>Price</th></tr>
        <tr>
          <td>Gadget</td>
          <td width="16"><a href="#"><img src="icon.gif" alt="Info"></a></td>
          <td>55.00</td>
        </tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(['Product,Price', 'Gadget,55.00', ''].join('\n'));
  });

  it('merges headers and data from separate tables', () => {
    const html = `
      <div>
        <table>
          <tr><th>Date</th><th>Item</th><th>Type</th><th>Cost (EUR)</th><th>Qty</th></tr>
        </table>
      </div>
      <div>
        <table><tbody>
          <tr>
            <td>01/03/2025</td>
            <td><a href="#">Acme Widget</a></td>
            <td width="16"><a href="#"><img src="info.gif" alt="Details"></a></td>
            <td>Monthly Fee</td>
            <td>24.50</td>
            <td>3.000</td>
          </tr>
          <tr>
            <td>15/02/2025</td>
            <td><a href="#">Acme Widget</a></td>
            <td width="16"><a href="#"><img src="info.gif" alt="Details"></a></td>
            <td>Bulk Purchase</td>
            <td>500.00</td>
            <td>147.200</td>
          </tr>
        </tbody></table>
      </div>`;

    expect(htmlTableToCsv(html)).toBe(
      [
        'Date,Item,Type,Cost (EUR),Qty',
        '01/03/2025,Acme Widget,Monthly Fee,24.50,3.000',
        '15/02/2025,Acme Widget,Bulk Purchase,500.00,147.200',
        '',
      ].join('\n'),
    );
  });

  it('trims whitespace from cells', () => {
    const html = `
      <table>
        <tr><th>  Col A  </th><th>  Col B  </th></tr>
        <tr><td>  lorem   </td><td>   ipsum   </td></tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(['Col A,Col B', 'lorem,ipsum', ''].join('\n'));
  });

  it('preserves empty cells that are not icon-only', () => {
    const html = `
      <table>
        <tr><th>A</th><th>B</th><th>C</th></tr>
        <tr><td>x</td><td></td><td>z</td></tr>
      </table>`;

    expect(htmlTableToCsv(html)).toBe(['A,B,C', 'x,,z', ''].join('\n'));
  });
});
