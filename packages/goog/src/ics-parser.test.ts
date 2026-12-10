import { describe, it, expect } from 'vitest';
import { parseIcsContent, icsDateToIso } from './ics-parser.ts';

describe('icsDateToIso', () => {
  it('converts UTC ICS date to ISO 8601', () => {
    expect(icsDateToIso('20260327T065000Z')).toBe('2026-03-27T06:50:00Z');
  });

  it('throws on invalid format', () => {
    expect(() => icsDateToIso('not-a-date')).toThrow('Cannot parse ICS date');
  });

  it('throws on non-UTC date', () => {
    expect(() => icsDateToIso('20260327T065000')).toThrow('Cannot parse ICS date');
  });
});

describe('parseIcsContent', () => {
  const sampleIcs = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Flight ICS Generator//EN',
    'BEGIN:VEVENT',
    'DTSTART:20260327T065000Z',
    'DTEND:20260327T091000Z',
    'SUMMARY:BA8483 London (LCY) -> Palma (PMI)',
    'LOCATION:London City Airport (LCY)',
    'DESCRIPTION:Booking ref: ABC123\\nPassenger: Alice',
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'TRIGGER:-PT3H',
    'ACTION:DISPLAY',
    'DESCRIPTION:Departs in 3 hours',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\n');

  it('parses summary', () => {
    const event = parseIcsContent(sampleIcs);
    expect(event.summary).toBe('BA8483 London (LCY) -> Palma (PMI)');
  });

  it('parses location', () => {
    const event = parseIcsContent(sampleIcs);
    expect(event.location).toBe('London City Airport (LCY)');
  });

  it('converts dates to ISO 8601', () => {
    const event = parseIcsContent(sampleIcs);
    expect(event.dtstart).toBe('2026-03-27T06:50:00Z');
    expect(event.dtend).toBe('2026-03-27T09:10:00Z');
  });

  it('unescapes description newlines and commas', () => {
    const event = parseIcsContent(sampleIcs);
    expect(event.description).toBe('Booking ref: ABC123\nPassenger: Alice');
  });

  it('parses VALARM trigger in hours', () => {
    const event = parseIcsContent(sampleIcs);
    expect(event.alarmMinutes).toBe(180);
  });

  it('parses VALARM trigger in minutes', () => {
    const ics = sampleIcs.replace('TRIGGER:-PT3H', 'TRIGGER:-PT30M');
    const event = parseIcsContent(ics);
    expect(event.alarmMinutes).toBe(30);
  });

  it('returns null alarmMinutes when no VALARM', () => {
    const noAlarm = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20260327T065000Z',
      'DTEND:20260327T091000Z',
      'SUMMARY:Test Event',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');
    const event = parseIcsContent(noAlarm);
    expect(event.alarmMinutes).toBeNull();
  });

  it('throws when no VEVENT found', () => {
    expect(() => parseIcsContent('BEGIN:VCALENDAR\nEND:VCALENDAR')).toThrow('No VEVENT found');
  });

  it('handles line unfolding', () => {
    const folded = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20260327T065000Z',
      'DTEND:20260327T091000Z',
      'SUMMARY:A very long',
      '  summary that wraps',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');
    const event = parseIcsContent(folded);
    expect(event.summary).toBe('A very long summary that wraps');
  });

  it('defaults status to CONFIRMED when missing', () => {
    const noStatus = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'DTSTART:20260327T065000Z',
      'DTEND:20260327T091000Z',
      'SUMMARY:No status',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\n');
    const event = parseIcsContent(noStatus);
    expect(event.status).toBe('CONFIRMED');
  });
});
