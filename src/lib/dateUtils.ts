import type { TimestampLike } from '../types';

export function todayISO(): string {
  const d = new Date();
  return toISODate(d);
}

export function toISODate(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function offsetDateISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

export function currentTimeHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function getMondayISO(referenceISO?: string): string {
  const d = referenceISO ? parseISODate(referenceISO) : new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return toISODate(d);
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatShortDate(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const d = parseISODate(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function formatFullDate(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const d = parseISODate(iso);
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatMonthYear(date: Date): string {
  return date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function formatWeekRange(weekStartISO: string): string {
  const start = parseISODate(weekStartISO);
  const end = new Date(start);
  end.setDate(start.getDate() + 4);
  const s = start.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const e = end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${s} – ${e}`;
}

export function isOverdue(deadlineISO: string, status: string): boolean {
  if (status === 'Completed') return false;
  return deadlineISO < todayISO();
}

export function daysUntil(dateISO: string): number {
  const today = parseISODate(todayISO());
  const target = parseISODate(dateISO);
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function formatRelativeTime(value?: TimestampLike | string | null): string {
  if (!value) return 'Just now';
  let date: Date | null = null;
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) date = parsed;
  } else if (typeof value.toDate === 'function') {
    date = value.toDate();
  } else if (typeof value.seconds === 'number') {
    date = new Date(value.seconds * 1000);
  }
  if (!date) return 'Recently';
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getMonthGridDays(year: number, month: number): { dateISO: string; day: number; inMonth: boolean }[] {
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7; // Monday start
  const cells: { dateISO: string; day: number; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(year, month, 1 - startOffset + i);
    cells.push({
      dateISO: toISODate(d),
      day: d.getDate(),
      inMonth: d.getMonth() === month,
    });
  }
  return cells;
}

export function getWeekDays(referenceDate: Date): { dateISO: string; dayName: string; day: number }[] {
  const mon = parseISODate(getMondayISO(toISODate(referenceDate)));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    return {
      dateISO: toISODate(d),
      dayName: d.toLocaleDateString('en-GB', { weekday: 'short' }),
      day: d.getDate(),
    };
  });
}

export function reminderLabel(minutes: number): string {
  if (minutes === 0) return 'At event time';
  if (minutes === 15) return '15 min before';
  if (minutes === 30) return '30 min before';
  if (minutes === 60) return '1 hour before';
  if (minutes === 1440) return '1 day before';
  return `${minutes} min before`;
}

export type ReportPeriod = 'weekly' | 'monthly' | 'quarterly';

export function getPeriodRange(period: ReportPeriod, anchorISO: string): {
  start: string;
  end: string;
  label: string;
} {
  const anchor = parseISODate(anchorISO);
  if (period === 'weekly') {
    const mon = parseISODate(getMondayISO(anchorISO));
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    const start = toISODate(mon);
    const end = toISODate(sun);
    return {
      start,
      end,
      label: `Weekly (${formatShortDate(start)} – ${formatShortDate(end)} ${sun.getFullYear()})`,
    };
  }
  if (period === 'monthly') {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    return {
      start: toISODate(first),
      end: toISODate(last),
      label: `Monthly (${anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })})`,
    };
  }
  const quarter = Math.floor(anchor.getMonth() / 3);
  const qStart = new Date(anchor.getFullYear(), quarter * 3, 1);
  const qEnd = new Date(anchor.getFullYear(), quarter * 3 + 3, 0);
  return {
    start: toISODate(qStart),
    end: toISODate(qEnd),
    label: `Q${quarter + 1} ${anchor.getFullYear()} (${formatShortDate(toISODate(qStart))} – ${formatShortDate(toISODate(qEnd))})`,
  };
}

export function inDateRange(dateISO: string, start: string, end: string): boolean {
  return Boolean(dateISO && dateISO >= start && dateISO <= end);
}

