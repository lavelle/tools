import { StringDecoder } from 'node:string_decoder';
import { Transform, type TransformCallback } from 'node:stream';
import type { Entry } from './envfile.ts';

/** Shorter values (ports, flags, "true") are too common to mask. */
export const MASK_MIN_LENGTH = 8;

export type Needle = { text: string; label: string };

/**
 * Every form of every value that should not appear in output: the literal
 * value, plus its base64 and URL-encoded forms, since APIs often echo a
 * credential back in one of those. Longest first, so a value that contains
 * another is replaced whole.
 */
export function buildNeedles(entries: Entry[]): Needle[] {
  const byText = new Map<string, string>();
  for (const { key, value } of entries) {
    if (value.length < MASK_MIN_LENGTH) continue;
    const base64 = Buffer.from(value).toString('base64');
    const forms = [value, base64, base64.replace(/=+$/, ''), encodeURIComponent(value)];
    for (const text of forms) {
      if (!byText.has(text)) byText.set(text, `[senv:${key}]`);
    }
  }
  return [...byText]
    .map(([text, label]) => ({ text, label }))
    .sort((a, b) => b.text.length - a.text.length);
}

export function maskText(text: string, needles: Needle[]): string {
  let out = text;
  for (const { text: needle, label } of needles) {
    if (out.includes(needle)) out = out.split(needle).join(label);
  }
  return out;
}

/**
 * Length of the longest suffix of text that is a proper prefix of a needle:
 * the part that might turn out to be a secret once the next chunk arrives.
 */
export function pendingSuffixLength(text: string, needles: Needle[]): number {
  let longest = 0;
  for (const { text: needle } of needles) {
    const max = Math.min(needle.length - 1, text.length);
    for (let k = max; k > longest; k--) {
      if (text.endsWith(needle.slice(0, k))) {
        longest = k;
        break;
      }
    }
  }
  return longest;
}

/**
 * Masks a byte stream. Output arrives in arbitrary chunks, so a value can be
 * split across two of them; the tail of each chunk that could be the start of
 * a value is held back until the next chunk or the end of the stream.
 */
export class MaskStream extends Transform {
  private pending = '';
  private decoder = new StringDecoder('utf8');

  constructor(private needles: Needle[]) {
    super();
  }

  _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const masked = maskText(this.pending + this.decoder.write(chunk), this.needles);
    const hold = pendingSuffixLength(masked, this.needles);
    this.pending = masked.slice(masked.length - hold);
    const ready = masked.slice(0, masked.length - hold);
    if (ready) this.push(ready);
    callback();
  }

  _flush(callback: TransformCallback): void {
    const rest = maskText(this.pending + this.decoder.end(), this.needles);
    if (rest) this.push(rest);
    callback();
  }
}
