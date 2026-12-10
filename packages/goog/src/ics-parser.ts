import { readFile } from 'node:fs/promises';

export interface ParsedEvent {
  summary: string;
  description: string;
  location: string;
  dtstart: string; // ISO 8601 UTC
  dtend: string; // ISO 8601 UTC
  status: string;
  alarmMinutes: number | null;
}

export async function parseIcsFile(filePath: string): Promise<ParsedEvent> {
  const content = await readFile(filePath, 'utf-8');
  return parseIcsContent(content);
}

export function parseIcsContent(content: string): ParsedEvent {
  // Unfold lines (RFC 5545: lines starting with space/tab are continuations)
  const unfolded = content.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const eventLines: string[] = [];
  let inEvent = false;
  let inAlarm = false;
  let alarmMinutes: number | null = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      continue;
    }
    if (line === 'END:VEVENT') {
      inEvent = false;
      continue;
    }
    if (line === 'BEGIN:VALARM') {
      inAlarm = true;
      continue;
    }
    if (line === 'END:VALARM') {
      inAlarm = false;
      continue;
    }

    if (inAlarm && line.startsWith('TRIGGER:')) {
      const match = line.match(/TRIGGER:-PT(\d+)([HM])/);
      if (match) {
        alarmMinutes = match[2] === 'H' ? parseInt(match[1]) * 60 : parseInt(match[1]);
      }
    }

    if (inEvent && !inAlarm) {
      eventLines.push(line);
    }
  }

  if (eventLines.length === 0) {
    throw new Error('No VEVENT found in ICS content');
  }

  function getProp(name: string): string {
    const line = eventLines.find((l) => l.startsWith(name + ':'));
    return line ? line.slice(name.length + 1) : '';
  }

  return {
    summary: getProp('SUMMARY'),
    description: getProp('DESCRIPTION').replace(/\\n/g, '\n').replace(/\\,/g, ','),
    location: getProp('LOCATION'),
    dtstart: icsDateToIso(getProp('DTSTART')),
    dtend: icsDateToIso(getProp('DTEND')),
    status: getProp('STATUS') || 'CONFIRMED',
    alarmMinutes,
  };
}

/** Convert ICS date like "20260327T065000Z" to ISO 8601 "2026-03-27T06:50:00Z" */
export function icsDateToIso(dt: string): string {
  const m = dt.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) throw new Error(`Cannot parse ICS date: ${dt}`);
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
}
