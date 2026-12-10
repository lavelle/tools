import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { ParsedEvent } from './ics-parser.ts';

export interface CreateResult {
  id: string;
  summary: string;
  htmlLink: string;
}

export async function createEvent(
  auth: OAuth2Client,
  event: ParsedEvent,
  calendarId: string = 'primary',
): Promise<CreateResult> {
  const calendar = google.calendar({ version: 'v3', auth });

  const response = await calendar.events.insert({
    calendarId,
    requestBody: {
      summary: event.summary,
      description: event.description,
      location: event.location,
      start: {
        dateTime: event.dtstart,
        timeZone: 'UTC',
      },
      end: {
        dateTime: event.dtend,
        timeZone: 'UTC',
      },
      status: 'confirmed',
      reminders:
        event.alarmMinutes != null
          ? {
              useDefault: false,
              overrides: [{ method: 'popup', minutes: event.alarmMinutes }],
            }
          : { useDefault: true },
    },
  });

  return {
    id: response.data.id!,
    summary: response.data.summary || event.summary,
    htmlLink: response.data.htmlLink || '',
  };
}
