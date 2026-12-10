import { execSync } from 'node:child_process';

export function getClipboardHtml(): string {
  const raw = execSync("osascript -e 'the clipboard as «class HTML»'", {
    encoding: 'utf-8',
  });
  // osascript returns hex-encoded data like «data HTML...»
  const hex = raw
    .trim()
    .replace(/^«data HTML/, '')
    .replace(/»$/, '');
  return Buffer.from(hex, 'hex').toString('utf-8');
}

export function setClipboardHtml(html: string, plainText?: string): void {
  // Set both HTML and plain text on the clipboard via JXA + NSPasteboard.
  // Many apps need a text fallback; setting only «class HTML» causes silent
  // paste failures. Base64-encode both values to avoid shell escaping issues.
  const htmlB64 = Buffer.from(html, 'utf-8').toString('base64');
  const textB64 = Buffer.from(plainText ?? html, 'utf-8').toString('base64');
  const jxa = [
    'ObjC.import("AppKit");',
    'var pb = $.NSPasteboard.generalPasteboard;',
    'pb.clearContents;',
    `var htmlData = $.NSData.alloc.initWithBase64EncodedStringOptions("${htmlB64}", 0);`,
    `var textData = $.NSData.alloc.initWithBase64EncodedStringOptions("${textB64}", 0);`,
    'var textStr = $.NSString.alloc.initWithDataEncoding(textData, $.NSUTF8StringEncoding);',
    'pb.setDataForType(htmlData, "public.html");',
    'pb.setStringForType(textStr, "public.utf8-plain-text");',
  ].join(' ');
  execSync(`osascript -l JavaScript -e '${jxa}'`);
}
