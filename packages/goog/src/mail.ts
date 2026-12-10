import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import { load as cheerioLoad } from 'cheerio';

export interface GmailMessage {
  id: string;
  threadId: string;
  snippet: string;
  from: string;
  subject: string;
  date: string;
  labels: string[];
}

export interface GmailAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface GmailFullMessage extends GmailMessage {
  to: string;
  body: string;
  attachments: GmailAttachment[];
}

function parseHeaders(headers: { name?: string | null; value?: string | null }[]): {
  from: string;
  subject: string;
  date: string;
} {
  const from = headers.find((h) => h.name?.toLowerCase() === 'from')?.value || 'Unknown';
  const subject = headers.find((h) => h.name?.toLowerCase() === 'subject')?.value || '(No Subject)';
  const date = headers.find((h) => h.name?.toLowerCase() === 'date')?.value || '';
  return { from, subject, date };
}

export async function listMessages(
  auth: OAuth2Client,
  options: { limit?: number; label?: string } = {},
): Promise<GmailMessage[]> {
  const gmail = google.gmail({ version: 'v1', auth });
  const limit = options.limit || 10;
  const labelIds = options.label ? [options.label] : ['INBOX'];

  const response = await gmail.users.messages.list({
    userId: 'me',
    labelIds,
    maxResults: limit,
  });

  const messages = response.data.messages || [];
  if (messages.length === 0) return [];

  const fullMessages = await Promise.all(
    messages.map(async (msg) => {
      const detail = await gmail.users.messages.get({
        userId: 'me',
        id: msg.id!,
        format: 'metadata',
        metadataHeaders: ['From', 'Subject', 'Date'],
      });

      const { from, subject, date } = parseHeaders(detail.data.payload?.headers || []);

      return {
        id: detail.data.id!,
        threadId: detail.data.threadId!,
        snippet: detail.data.snippet || '',
        from,
        subject,
        date,
        labels: detail.data.labelIds || [],
      };
    }),
  );

  return fullMessages;
}

export async function searchMessages(
  auth: OAuth2Client,
  query: string,
  limit: number = 10,
): Promise<GmailMessage[]> {
  const gmail = google.gmail({ version: 'v1', auth });

  // The API returns at most 500 IDs per page, so follow nextPageToken until
  // the limit is reached or the results run out.
  const messages: { id?: string | null }[] = [];
  let pageToken: string | undefined;
  do {
    const response = await gmail.users.messages.list({
      userId: 'me',
      q: query,
      maxResults: Math.min(limit - messages.length, 500),
      pageToken,
    });
    messages.push(...(response.data.messages || []));
    pageToken = response.data.nextPageToken || undefined;
  } while (pageToken && messages.length < limit);

  if (messages.length === 0) return [];

  // Fetch metadata in batches so a large limit does not fire thousands of
  // concurrent requests at the per-user rate limit.
  const fullMessages: GmailMessage[] = [];
  for (let i = 0; i < messages.length; i += 100) {
    const batch = await Promise.all(
      messages.slice(i, i + 100).map(async (msg) => {
        const detail = await gmail.users.messages.get({
          userId: 'me',
          id: msg.id!,
          format: 'metadata',
          metadataHeaders: ['From', 'Subject', 'Date'],
        });

        const { from, subject, date } = parseHeaders(detail.data.payload?.headers || []);

        return {
          id: detail.data.id!,
          threadId: detail.data.threadId!,
          snippet: detail.data.snippet || '',
          from,
          subject,
          date,
          labels: detail.data.labelIds || [],
        };
      }),
    );
    fullMessages.push(...batch);
  }

  return fullMessages;
}

function htmlToText(html: string): string {
  const $ = cheerioLoad(html);

  // Remove style/script tags entirely
  $('style, script').remove();

  // Convert <br> and block-level elements to newlines
  $('br').replaceWith('\n');
  $('p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });

  // Extract links as "text (url)" when the link text differs from the URL
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    const text = $(el).text().trim();
    if (href && text && text !== href && !href.startsWith('mailto:')) {
      $(el).replaceWith(`${text} (${href})`);
    }
  });

  return $.text()
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractBody(payload: {
  mimeType?: string | null;
  body?: { data?: string | null } | null;
  parts?: Array<{
    mimeType?: string | null;
    body?: { data?: string | null } | null;
    parts?: Array<{
      mimeType?: string | null;
      body?: { data?: string | null } | null;
    }>;
  }>;
}): string {
  // Try to find text/plain in parts (including nested multipart/alternative)
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return Buffer.from(part.body.data, 'base64url').toString('utf-8');
      }
      // Check nested parts (e.g. multipart/alternative inside multipart/mixed)
      if (part.parts) {
        for (const nested of part.parts) {
          if (nested.mimeType === 'text/plain' && nested.body?.data) {
            return Buffer.from(nested.body.data, 'base64url').toString('utf-8');
          }
        }
      }
    }
    // Fall back to text/html if no plain text, converting to plain text
    for (const part of payload.parts) {
      if (part.mimeType === 'text/html' && part.body?.data) {
        const html = Buffer.from(part.body.data, 'base64url').toString('utf-8');
        return htmlToText(html);
      }
      if (part.parts) {
        for (const nested of part.parts) {
          if (nested.mimeType === 'text/html' && nested.body?.data) {
            const html = Buffer.from(nested.body.data, 'base64url').toString('utf-8');
            return htmlToText(html);
          }
        }
      }
    }
  }

  // Simple (non-multipart) message
  if (payload.body?.data) {
    const raw = Buffer.from(payload.body.data, 'base64url').toString('utf-8');
    if (payload.mimeType === 'text/html') {
      return htmlToText(raw);
    }
    return raw;
  }

  return '';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractAttachments(payload: any): GmailAttachment[] {
  const attachments: GmailAttachment[] = [];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function walkParts(parts: any[]): void {
    for (const part of parts) {
      if (part.filename && part.body?.attachmentId) {
        attachments.push({
          id: part.body.attachmentId,
          filename: part.filename,
          mimeType: part.mimeType || 'application/octet-stream',
          size: part.body.size || 0,
        });
      }
      if (part.parts) {
        walkParts(part.parts);
      }
    }
  }

  if (payload.parts) {
    walkParts(payload.parts);
  }

  return attachments;
}

export async function getMessage(auth: OAuth2Client, messageId: string): Promise<GmailFullMessage> {
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.messages.get({
    userId: 'me',
    id: messageId,
    format: 'full',
  });

  const message = response.data;
  const headers = message.payload?.headers || [];

  const from = headers.find((h) => h.name?.toLowerCase() === 'from')?.value || 'Unknown';
  const to = headers.find((h) => h.name?.toLowerCase() === 'to')?.value || 'Unknown';
  const subject = headers.find((h) => h.name?.toLowerCase() === 'subject')?.value || '(No Subject)';
  const date = headers.find((h) => h.name?.toLowerCase() === 'date')?.value || '';

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const body = extractBody(message.payload as any) || message.snippet || '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const attachments = extractAttachments(message.payload as any);

  return {
    id: message.id!,
    threadId: message.threadId!,
    snippet: message.snippet || '',
    from,
    to,
    subject,
    date,
    body,
    attachments,
    labels: message.labelIds || [],
  };
}

export async function downloadAttachment(
  auth: OAuth2Client,
  messageId: string,
  attachmentId: string,
): Promise<Buffer> {
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.messages.attachments.get({
    userId: 'me',
    messageId,
    id: attachmentId,
  });

  return Buffer.from(response.data.data!, 'base64url');
}

export async function getThread(auth: OAuth2Client, threadId: string): Promise<GmailMessage[]> {
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.threads.get({
    userId: 'me',
    id: threadId,
    format: 'metadata',
    metadataHeaders: ['From', 'Subject', 'Date'],
  });

  const messages = response.data.messages || [];

  return messages.map((msg) => {
    const { from, subject, date } = parseHeaders(msg.payload?.headers || []);
    return {
      id: msg.id!,
      threadId: msg.threadId!,
      snippet: msg.snippet || '',
      from,
      subject,
      date,
      labels: msg.labelIds || [],
    };
  });
}

export async function getRawMessage(auth: OAuth2Client, messageId: string): Promise<Buffer> {
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.messages.get({
    userId: 'me',
    id: messageId,
    format: 'raw',
  });

  return Buffer.from(response.data.raw!, 'base64url');
}

export async function getLabels(auth: OAuth2Client): Promise<{ id: string; name: string }[]> {
  const gmail = google.gmail({ version: 'v1', auth });

  const response = await gmail.users.labels.list({
    userId: 'me',
  });

  return (response.data.labels || []).map((label) => ({
    id: label.id!,
    name: label.name!,
  }));
}

// Removing INBOX archives the message; removing UNREAD marks it as read.
export async function markReadAndArchive(auth: OAuth2Client, messageId: string): Promise<void> {
  const gmail = google.gmail({ version: 'v1', auth });
  await gmail.users.messages.modify({
    userId: 'me',
    id: messageId,
    requestBody: { removeLabelIds: ['UNREAD', 'INBOX'] },
  });
}
