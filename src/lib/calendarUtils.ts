import {
  clampString,
  LIMITS,
  sanitizeId,
  type CalendarEvent,
  type EventChecklistItem,
  type EventRecurrence,
} from '../types';
import { parseISODate, toISODate } from './dateUtils';

export function getEventEndDate(evt: CalendarEvent): string {
  if (evt.endDate && evt.endDate >= evt.date) return evt.endDate;
  return evt.date;
}

export function eventSpansDate(evt: CalendarEvent, dateISO: string): boolean {
  const end = getEventEndDate(evt);
  return dateISO >= evt.date && dateISO <= end;
}

export function getEventDayPosition(evt: CalendarEvent, dateISO: string): { day: number; total: number } | null {
  const end = getEventEndDate(evt);
  if (end === evt.date) return null;
  const startMs = parseISODate(evt.date).getTime();
  const endMs = parseISODate(end).getTime();
  const curMs = parseISODate(dateISO).getTime();
  const msPerDay = 1000 * 60 * 60 * 24;
  return {
    day: Math.round((curMs - startMs) / msPerDay) + 1,
    total: Math.round((endMs - startMs) / msPerDay) + 1,
  };
}

export function getNextEventDate(dateISO: string, recurrence: EventRecurrence): string {
  const base = parseISODate(dateISO);
  if (recurrence === 'Daily') base.setDate(base.getDate() + 1);
  else if (recurrence === 'Weekly') base.setDate(base.getDate() + 7);
  else if (recurrence === 'Monthly') base.setMonth(base.getMonth() + 1);
  return toISODate(base);
}

export function getNextEventSpan(
  startISO: string,
  endISO: string | undefined,
  recurrence: EventRecurrence,
): { nextStart: string; nextEnd: string } {
  const nextStart = getNextEventDate(startISO, recurrence);
  if (!endISO || endISO <= startISO) {
    return { nextStart, nextEnd: '' };
  }
  const diffDays = Math.round(
    (parseISODate(endISO).getTime() - parseISODate(startISO).getTime()) / (1000 * 60 * 60 * 24),
  );
  const shiftedEnd = parseISODate(nextStart);
  shiftedEnd.setDate(shiftedEnd.getDate() + Math.max(0, diffDays));
  return { nextStart, nextEnd: toISODate(shiftedEnd) };
}

export function eventChecklistProgress(items?: EventChecklistItem[]): {
  total: number;
  done: number;
  pct: number;
} {
  const list = items || [];
  const total = list.length;
  if (total === 0) return { total: 0, done: 0, pct: 0 };
  const done = list.filter((i) => i.done).length;
  return { total, done, pct: Math.round((done / total) * 100) };
}

export function sanitizeEventChecklist(items?: EventChecklistItem[]): EventChecklistItem[] {
  if (!items || items.length === 0) return [];
  return items
    .map((item, idx) => ({
      id: sanitizeId(item.id || `ec_${idx}_${Date.now()}`).slice(0, 64) || `ec_${idx}`,
      title: clampString(item.title, LIMITS.eventChecklistTitle),
      done: Boolean(item.done),
    }))
    .filter((item) => item.title.length > 0)
    .slice(0, LIMITS.maxEventChecklist);
}

function toMinutes(hhmm?: string): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function findLocationConflicts(
  candidate: {
    id?: string;
    date: string;
    endDate?: string;
    startTime?: string;
    endTime?: string;
    location?: string;
  },
  allEvents: CalendarEvent[],
): CalendarEvent[] {
  const loc = (candidate.location || '').trim().toLowerCase();
  if (!loc) return [];
  const candEnd = candidate.endDate && candidate.endDate >= candidate.date ? candidate.endDate : candidate.date;
  const candStartMin = toMinutes(candidate.startTime);
  const candEndMin = toMinutes(candidate.endTime) ?? (candStartMin !== null ? candStartMin + 60 : null);

  return allEvents.filter((evt) => {
    if (evt.id === candidate.id) return false;
    if (evt.status === 'Cancelled') return false;
    if ((evt.location || '').trim().toLowerCase() !== loc) return false;
    const evtEnd = getEventEndDate(evt);
    // Check date range overlap
    if (candidate.date > evtEnd || candEnd < evt.date) return false;
    // Check time overlap if both have start times
    const evtStartMin = toMinutes(evt.startTime);
    if (candStartMin === null || evtStartMin === null) return true;
    const evtEndMin = toMinutes(evt.endTime) ?? evtStartMin + 60;
    return candStartMin < evtEndMin && (candEndMin ?? candStartMin + 60) > evtStartMin;
  });
}

function icsEscape(str: string): string {
  return str.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function toIcsDate(iso: string): string {
  return iso.replace(/-/g, '');
}

function toIcsDateTime(iso: string, hhmm: string): string {
  return `${toIcsDate(iso)}T${hhmm.replace(':', '')}00`;
}

export function buildEventIcs(evt: CalendarEvent): string {
  const endDate = getEventEndDate(evt);
  const hasTime = Boolean(evt.startTime && /^\d{2}:\d{2}$/.test(evt.startTime));
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Value Konnect Innovation Hub//VK Office Desk//EN',
    'BEGIN:VEVENT',
    `UID:${evt.id}@vk-office-desk`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`,
  ];

  if (hasTime) {
    lines.push(`DTSTART:${toIcsDateTime(evt.date, evt.startTime!)}`);
    const endTime = evt.endTime && /^\d{2}:\d{2}$/.test(evt.endTime) ? evt.endTime : evt.startTime!;
    lines.push(`DTEND:${toIcsDateTime(endDate, endTime)}`);
  } else {
    const exclusiveEnd = parseISODate(endDate);
    exclusiveEnd.setDate(exclusiveEnd.getDate() + 1);
    lines.push(`DTSTART;VALUE=DATE:${toIcsDate(evt.date)}`);
    lines.push(`DTEND;VALUE=DATE:${toIcsDate(toISODate(exclusiveEnd))}`);
  }

  lines.push(`SUMMARY:${icsEscape(evt.title)}`);
  const descParts = [
    evt.description || '',
    evt.meetingLink ? `Meeting link: ${evt.meetingLink}` : '',
    evt.assignments && evt.assignments.length > 0
      ? `Responsibilities: ${evt.assignments.map((a) => `${a.staffName} (${a.role})`).join(', ')}`
      : '',
  ].filter(Boolean);
  if (descParts.length > 0) lines.push(`DESCRIPTION:${icsEscape(descParts.join('\n'))}`);
  if (evt.location) lines.push(`LOCATION:${icsEscape(evt.location)}`);
  if (evt.reminderMinutes > 0) {
    lines.push('BEGIN:VALARM', `TRIGGER:-PT${evt.reminderMinutes}M`, 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(evt.title)}`, 'END:VALARM');
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.join('\r\n');
}

function csvEscape(val: string | number | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildEventsCsv(events: CalendarEvent[]): string {
  const header = [
    'Title',
    'Category',
    'Status',
    'Start Date',
    'End Date',
    'Start Time',
    'End Time',
    'Location',
    'Recurrence',
    'Visibility',
    'Expected Attendees',
    'Actual Attendees',
    'Prep Checklist Done',
    'Prep Checklist Total',
    'Assigned Staff',
    'Documents',
    'Outcomes',
  ];
  const rows = events.map((e) => {
    const prog = eventChecklistProgress(e.eventChecklist);
    return [
      e.title,
      e.category,
      e.status || 'Scheduled',
      e.date,
      e.endDate || e.date,
      e.startTime || '',
      e.endTime || '',
      e.location || '',
      e.recurrence || 'None',
      e.accessLevel,
      typeof e.expectedAttendees === 'number' ? e.expectedAttendees : '',
      e.completionReport ? e.completionReport.attendanceCount : '',
      prog.done,
      prog.total,
      (e.assignments || []).map((a) => `${a.staffName} (${a.role})`).join('; '),
      (e.documents || []).length,
      e.completionReport?.outcomes || '',
    ].map(csvEscape);
  });
  return [header.map(csvEscape).join(','), ...rows.map((r) => r.join(','))].join('\n');
}
