import { ArrowRight, BarChart3, Clock, FileUp, Plus, Wallet } from 'lucide-react';
import type {
  ActivityEntry,
  AttendanceRecord,
  CalendarEvent,
  CurrentUserContext,
  FinanceCurrency,
  FinanceEntry,
  NavSection,
  TaskItem,
} from '../types';
import { formatFullDate, formatRelativeTime, formatShortDate, getPeriodRange, inDateRange, isOverdue, todayISO } from '../lib/dateUtils';
import { formatMoney, summarizeFinance } from '../lib/financeUtils';

interface DashboardViewProps {
  user: CurrentUserContext;
  tasks: TaskItem[];
  attendance: AttendanceRecord[];
  events: CalendarEvent[];
  activities: ActivityEntry[];
  financeEntries: FinanceEntry[];
  accountingCurrency: FinanceCurrency;
  onNavigate: (section: NavSection) => void;
  onQuickCreateTask: () => void;
  onQuickAttendance: () => void;
  onQuickUploadRecord: () => void;
  onQuickFinance: () => void;
  onOpenAccounting: () => void;
  onQuickReports: () => void;
  hasSampleRecords: boolean;
  onLoadSampleData?: () => void;
}

export function DashboardView({
  user,
  tasks,
  attendance,
  events,
  activities,
  financeEntries,
  accountingCurrency,
  onNavigate,
  onQuickCreateTask,
  onQuickAttendance,
  onQuickUploadRecord,
  onQuickFinance,
  onOpenAccounting,
  onQuickReports,
  hasSampleRecords,
  onLoadSampleData,
}: DashboardViewProps) {
  const today = todayISO();
  const canAssign = user.role === 'Admin' || user.role === 'Management';

  const relevantTasks = canAssign ? tasks : tasks.filter((t) => t.assigneeId === user.uid);
  const inProgressCount = relevantTasks.filter((t) => t.status === 'In Progress').length;
  const pendingCount = relevantTasks.filter((t) => t.status === 'Pending').length;
  const overdueTasks = relevantTasks.filter((t) => isOverdue(t.deadline, t.status));

  const todayAttendance = attendance.filter((a) => a.date === today);
  const presentToday = todayAttendance.filter((a) => a.status === 'Present' || a.status === 'Remote');
  const myTodayRecord = todayAttendance.find((a) => a.staffId === user.uid);

  const upcomingEvents = [...events]
    .filter((e) => e.status !== 'Cancelled' && (e.endDate && e.endDate >= e.date ? e.endDate : e.date) >= today)
    .sort((a, b) => (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')))
    .slice(0, 5);

  const recentActivities = activities.slice(0, 6);

  const monthRange = getPeriodRange('monthly', today);
  const monthFinance = summarizeFinance(
    financeEntries.filter((e) => inDateRange(e.date, monthRange.start, monthRange.end)),
    accountingCurrency,
  );

  return (
    <div className="space-y-6">
      {/* Greeting + Quick Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm text-gray-500">{formatFullDate(today)}</p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-gray-900">
            Welcome back, {user.displayName.split(' ')[0]}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canAssign && (
            <button
              type="button"
              onClick={onQuickCreateTask}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New task
            </button>
          )}
          <button
            type="button"
            onClick={onQuickAttendance}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 whitespace-nowrap"
          >
            <Clock className="h-4 w-4 text-amber-600" />
            {myTodayRecord?.checkInTime && !myTodayRecord?.checkOutTime ? 'QR clock out' : 'QR clock in'}
          </button>
          <button
            type="button"
            onClick={onQuickFinance}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 whitespace-nowrap"
          >
            <Wallet className="h-4 w-4 text-blue-600" />
            {canAssign ? 'Log income / expense' : 'Submit expense'}
          </button>
          <button
            type="button"
            onClick={onQuickUploadRecord}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 whitespace-nowrap"
          >
            <FileUp className="h-4 w-4 text-orange-600" />
            Upload document
          </button>
          {canAssign && (
            <button
              type="button"
              onClick={onQuickReports}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-50 whitespace-nowrap"
            >
              <BarChart3 className="h-4 w-4 text-blue-600" />
              Reports
            </button>
          )}
        </div>
      </div>

      {/* Subtle sample-data notice if workspace is empty or using sample records */}
      {!user.isPreviewMode && user.role === 'Admin' && tasks.length === 0 && !hasSampleRecords && onLoadSampleData && (
        <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-gray-200 bg-white px-5 py-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-medium text-gray-900">Your hub desk is ready and empty.</p>
            <p className="mt-0.5 text-sm text-gray-500">
              Start adding real tasks and staff, or load clearly labelled sample records to explore how everything works.
            </p>
          </div>
          <button
            type="button"
            onClick={onLoadSampleData}
            className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2 text-sm font-medium text-gray-800 transition-colors hover:bg-gray-100 whitespace-nowrap shrink-0"
          >
            Load sample data
          </button>
        </div>
      )}

      {/* Key Operational Counts — clean flat 4-column summary */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300"
        >
          <p className="text-xs font-medium text-gray-500">Tasks assigned</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-gray-900 tabular-nums">
            {relevantTasks.length}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            {canAssign ? 'Across the team' : 'Assigned to you'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300"
        >
          <p className="text-xs font-medium text-gray-500">In progress</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-blue-700 tabular-nums">
            {inProgressCount}
          </p>
          <p className="mt-1 text-xs text-gray-500">Active work right now</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300"
        >
          <p className="text-xs font-medium text-gray-500">Pending &amp; overdue</p>
          <p className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${overdueTasks.length > 0 ? 'text-orange-700' : 'text-amber-700'}`}>
            {pendingCount + overdueTasks.length}
          </p>
          <p className="mt-1 text-xs text-gray-500 tabular-nums">
            {pendingCount} pending · {overdueTasks.length} overdue
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('staff')}
          className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300"
        >
          <p className="text-xs font-medium text-gray-500">Attendance today</p>
          <p className="mt-2 font-mono text-3xl font-semibold text-gray-900 tabular-nums">
            {presentToday.length}
          </p>
          <p className="mt-1 text-xs text-gray-500 tabular-nums">
            {todayAttendance.length} logged today
          </p>
        </button>
      </div>

      {/* Compact Office Accounts Strip (Admin & Management) */}
      {canAssign && (
        <section className="flex flex-col gap-4 rounded-xl border border-gray-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
            <div>
              <p className="text-xs text-gray-500">Income ({monthRange.label})</p>
              <p className="font-mono text-lg font-semibold text-blue-700 tabular-nums">
                {formatMoney(monthFinance.income, accountingCurrency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Expenses ({monthRange.label})</p>
              <p className="font-mono text-lg font-semibold text-orange-700 tabular-nums">
                {formatMoney(monthFinance.expense, accountingCurrency)}
              </p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Net cashflow</p>
              <p className={`font-mono text-lg font-semibold tabular-nums ${monthFinance.net >= 0 ? 'text-gray-900' : 'text-orange-700'}`}>
                {formatMoney(monthFinance.net, accountingCurrency, true)}
              </p>
            </div>
            {monthFinance.pendingCount > 0 && (
              <div>
                <p className="text-xs text-amber-800">Pending approval</p>
                <p className="font-mono text-sm font-semibold text-amber-800 tabular-nums">
                  {monthFinance.pendingCount} ({formatMoney(monthFinance.pendingAmount, accountingCurrency)})
                </p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenAccounting}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
          >
            Open accounts
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      )}

      {/* Main 2-column operational overview */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Today's Attendance & Upcoming Events */}
        <div className="space-y-6 lg:col-span-7">
          <section className="rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-gray-900">Upcoming meetings &amp; events</h3>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                Open calendar
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {upcomingEvents.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-gray-500">
                No upcoming meetings or deadlines scheduled yet.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {upcomingEvents.map((evt) => (
                  <li key={evt.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-900">{evt.title}</p>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {evt.category}
                        {evt.location ? ` · ${evt.location}` : ''}
                        {evt.isSample ? ' · Sample' : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-xs font-medium text-gray-900 tabular-nums">
                        {evt.date === today ? 'Today' : formatShortDate(evt.date)}
                      </p>
                      {evt.startTime && (
                        <p className="mt-0.5 font-mono text-xs text-gray-500 tabular-nums">
                          {evt.startTime}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-gray-900">Overdue &amp; urgent tasks</h3>
              <button
                type="button"
                onClick={() => onNavigate('tasks')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                View all tasks
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {overdueTasks.length === 0 && relevantTasks.filter((t) => t.status !== 'Completed').length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-gray-500">
                Everything is clear. No open tasks right now.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {(overdueTasks.length > 0
                  ? overdueTasks
                  : relevantTasks.filter((t) => t.status !== 'Completed')
                )
                  .slice(0, 5)
                  .map((task) => {
                    const late = isOverdue(task.deadline, task.status);
                    return (
                      <li key={task.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-gray-900">{task.title}</p>
                          <p className="mt-0.5 text-xs text-gray-500">
                            {task.assigneeName} · {task.status} · {task.priority} priority
                            {task.subtasks && task.subtasks.length > 0
                              ? ` · ${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length} steps`
                              : ''}
                            {task.status === 'Blocked' && task.blockedReason
                              ? ` · ${task.blockedReason}`
                              : ''}
                            {task.isSample ? ' · Sample' : ''}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-xs tabular-nums ${
                            late ? 'font-semibold text-orange-700' : 'text-gray-500'
                          }`}
                        >
                          {late ? `Overdue (${formatShortDate(task.deadline)})` : formatShortDate(task.deadline)}
                        </span>
                      </li>
                    );
                  })}
              </ul>
            )}
          </section>
        </div>

        {/* Right: Today's Attendance & Recent Activity */}
        <div className="space-y-6 lg:col-span-5">
          <section className="rounded-xl border border-gray-200 bg-white">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-gray-900">Staff attendance today</h3>
              <button
                type="button"
                onClick={() => onNavigate('staff')}
                className="text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                Manage
              </button>
            </div>
            {todayAttendance.length === 0 ? (
              <div className="px-5 py-7 text-center text-sm text-gray-500">
                No check-ins recorded yet today.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {todayAttendance.map((rec) => (
                  <li key={rec.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-900">{rec.staffName}</p>
                      <p className="text-xs text-gray-500">
                        {rec.status}
                        {rec.isSample ? ' · Sample' : ''}
                      </p>
                    </div>
                    <p className="shrink-0 font-mono text-xs text-gray-600 tabular-nums">
                      {rec.checkInTime ? `In ${rec.checkInTime}` : '—'}
                      {rec.checkOutTime ? ` · Out ${rec.checkOutTime}` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-gray-200 bg-white">
            <div className="border-b border-gray-100 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-gray-900">Recent activity</h3>
            </div>
            {recentActivities.length === 0 ? (
              <div className="px-5 py-7 text-center text-sm text-gray-500">
                Team activity will appear here as you use the desk.
              </div>
            ) : (
              <ul className="divide-y divide-gray-100">
                {recentActivities.map((act) => (
                  <li key={act.id} className="px-5 py-3">
                    <p className="text-sm text-gray-800">
                      <span className="font-medium text-gray-900">{act.actorName}</span>{' '}
                      {act.action}{' '}
                      <span className="text-gray-700">{act.targetTitle}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
                      {formatRelativeTime(act.createdAt)}
                      {act.isSample ? ' · Sample' : ''}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
