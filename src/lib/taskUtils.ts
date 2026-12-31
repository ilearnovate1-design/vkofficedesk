import {
  clampString,
  LIMITS,
  sanitizeId,
  type TaskItem,
  type TaskPriority,
  type TaskRecurrence,
  type TaskStatus,
  type TaskSubtask,
  type TimestampLike,
} from '../types';
import { daysUntil, formatShortDate, isOverdue, parseISODate, toISODate } from './dateUtils';

export type TaskSortBy = 'deadline' | 'priority' | 'status' | 'assignee' | 'updated';

export function subtaskProgress(subtasks?: TaskSubtask[]): {
  total: number;
  done: number;
  pct: number;
} {
  const list = subtasks || [];
  const total = list.length;
  if (total === 0) return { total: 0, done: 0, pct: 0 };
  const done = list.filter((s) => s.done).length;
  return { total, done, pct: Math.round((done / total) * 100) };
}

export function priorityRank(priority: TaskPriority): number {
  if (priority === 'High') return 0;
  if (priority === 'Medium') return 1;
  return 2;
}

export function statusRank(status: TaskStatus): number {
  if (status === 'Blocked') return 0;
  if (status === 'In Progress') return 1;
  if (status === 'Pending') return 2;
  return 3;
}

function timestampToMs(value?: TimestampLike | string | null): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  return 0;
}

export function sortTasks(tasks: TaskItem[], sortBy: TaskSortBy): TaskItem[] {
  return [...tasks].sort((a, b) => {
    if (sortBy === 'priority') {
      const diff = priorityRank(a.priority) - priorityRank(b.priority);
      return diff !== 0 ? diff : a.deadline.localeCompare(b.deadline);
    }
    if (sortBy === 'status') {
      const diff = statusRank(a.status) - statusRank(b.status);
      return diff !== 0 ? diff : a.deadline.localeCompare(b.deadline);
    }
    if (sortBy === 'assignee') {
      const diff = a.assigneeName.localeCompare(b.assigneeName);
      return diff !== 0 ? diff : a.deadline.localeCompare(b.deadline);
    }
    if (sortBy === 'updated') {
      return timestampToMs(b.updatedAt || b.createdAt) - timestampToMs(a.updatedAt || a.createdAt);
    }
    // Default: deadline (open tasks with earliest deadlines first, completed last)
    const aDone = a.status === 'Completed' ? 1 : 0;
    const bDone = b.status === 'Completed' ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone;
    return a.deadline.localeCompare(b.deadline);
  });
}

export function getNextRecurringDate(deadlineISO: string, recurrence: TaskRecurrence): string {
  const base = parseISODate(deadlineISO);
  if (recurrence === 'Daily') {
    base.setDate(base.getDate() + 1);
  } else if (recurrence === 'Weekly') {
    base.setDate(base.getDate() + 7);
  } else if (recurrence === 'Monthly') {
    base.setMonth(base.getMonth() + 1);
  }
  return toISODate(base);
}

export function dueLabelInfo(
  deadlineISO: string,
  status: TaskStatus,
): { label: string; tone: 'overdue' | 'today' | 'soon' | 'normal' | 'done' } {
  if (status === 'Completed') {
    return { label: formatShortDate(deadlineISO), tone: 'done' };
  }
  if (isOverdue(deadlineISO, status)) {
    const overdueDays = Math.abs(daysUntil(deadlineISO));
    return {
      label: overdueDays === 1 ? '1d overdue' : `${overdueDays}d overdue`,
      tone: 'overdue',
    };
  }
  const diff = daysUntil(deadlineISO);
  if (diff === 0) return { label: 'Due today', tone: 'today' };
  if (diff === 1) return { label: 'Tomorrow', tone: 'soon' };
  if (diff <= 3) return { label: `In ${diff}d`, tone: 'soon' };
  return { label: formatShortDate(deadlineISO), tone: 'normal' };
}

export function sanitizeSubtasks(subtasks?: TaskSubtask[]): TaskSubtask[] {
  if (!subtasks || subtasks.length === 0) return [];
  return subtasks
    .map((s, idx) => ({
      id: sanitizeId(s.id || `st_${idx}_${Date.now()}`).slice(0, 64) || `st_${idx}`,
      title: clampString(s.title, LIMITS.subtaskTitle),
      done: Boolean(s.done),
    }))
    .filter((s) => s.title.length > 0)
    .slice(0, LIMITS.maxSubtasks);
}

function csvEscape(value: string | number | undefined): string {
  const str = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTasksCsv(tasks: TaskItem[]): string {
  const header = [
    'Title',
    'Category',
    'Assignee',
    'Priority',
    'Status',
    'Start Date',
    'Deadline',
    'Recurrence',
    'Est. Hours',
    'Subtasks Done',
    'Subtasks Total',
    'Blocker Reason',
    'Completed At',
    'Deliverables',
    'Evidence',
  ];
  const rows = tasks.map((t) => {
    const prog = subtaskProgress(t.subtasks);
    return [
      t.title,
      t.category || 'General',
      t.assigneeName,
      t.priority,
      t.status,
      t.startDate || '',
      t.deadline,
      t.recurrence || 'None',
      typeof t.estimatedHours === 'number' ? t.estimatedHours : '',
      prog.done,
      prog.total,
      t.blockedReason || '',
      t.completedAt ? t.completedAt.slice(0, 10) : '',
      t.deliverables,
      t.evidenceName || '',
    ].map(csvEscape);
  });
  return [header.map(csvEscape).join(','), ...rows.map((r) => r.join(','))].join('\n');
}
