import { useMemo, useState } from 'react';
import { Download, FileArchive, Printer } from 'lucide-react';
import {
  READINESS_ITEMS,
  type AttendanceRecord,
  type CalendarEvent,
  type CurrentUserContext,
  type FinanceCurrency,
  type FinanceEntry,
  type InventoryItem,
  type OfficeRecord,
  type StaffDirectoryEntry,
  type TaskItem,
  type WeeklyReport,
} from '../types';
import {
  formatShortDate,
  getPeriodRange,
  inDateRange,
  isOverdue,
  todayISO,
  type ReportPeriod,
} from '../lib/dateUtils';
import { formatMoney, summarizeFinance } from '../lib/financeUtils';
import { saveOfficeRecord } from '../lib/workspaceData';
import { formatFriendlyFirebaseError } from '../lib/firebase';
import { useToast } from './ui/Toast';

interface CentralisedReportsPanelProps {
  user: CurrentUserContext;
  directory: StaffDirectoryEntry[];
  tasks: TaskItem[];
  attendance: AttendanceRecord[];
  events: CalendarEvent[];
  weeklyReports: WeeklyReport[];
  inventory: InventoryItem[];
  records: OfficeRecord[];
  financeEntries: FinanceEntry[];
  accountingCurrency: FinanceCurrency;
  onRefresh: () => void;
  onSaveSnapshotPreview?: (rec: OfficeRecord) => void;
}

function escapeCsv(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function CentralisedReportsPanel({
  user,
  directory,
  tasks,
  attendance,
  events,
  weeklyReports,
  inventory,
  records,
  financeEntries,
  accountingCurrency,
  onRefresh,
  onSaveSnapshotPreview,
}: CentralisedReportsPanelProps) {
  const { showToast } = useToast();
  const [period, setPeriod] = useState<ReportPeriod>('weekly');
  const [anchorDate, setAnchorDate] = useState(todayISO());
  const [saving, setSaving] = useState(false);

  const range = useMemo(() => getPeriodRange(period, anchorDate), [period, anchorDate]);

  const summary = useMemo(() => {
    const periodTasks = tasks.filter((t) => inDateRange(t.deadline, range.start, range.end));
    const taskStats = {
      total: periodTasks.length,
      completed: periodTasks.filter((t) => t.status === 'Completed').length,
      inProgress: periodTasks.filter((t) => t.status === 'In Progress').length,
      pending: periodTasks.filter((t) => t.status === 'Pending').length,
      blocked: periodTasks.filter((t) => t.status === 'Blocked').length,
      overdue: periodTasks.filter((t) => isOverdue(t.deadline, t.status)).length,
    };
    const taskCompletionRate =
      taskStats.total > 0 ? Math.round((taskStats.completed / taskStats.total) * 100) : 0;

    const periodAttendance = attendance.filter((a) => inDateRange(a.date, range.start, range.end));
    const attStats = {
      total: periodAttendance.length,
      present: periodAttendance.filter((a) => a.status === 'Present').length,
      remote: periodAttendance.filter((a) => a.status === 'Remote').length,
      leave: periodAttendance.filter((a) => a.status === 'Leave').length,
      absent: periodAttendance.filter((a) => a.status === 'Absent').length,
      qrVerified: periodAttendance.filter((a) => a.verificationMethod === 'QR Scan').length,
      corrected: periodAttendance.filter((a) => Boolean(a.correctionReason)).length,
    };

    const periodEvents = events.filter((e) => inDateRange(e.date, range.start, range.end));
    const completedEvents = periodEvents.filter((e) => e.status === 'Completed' || Boolean(e.completionReport));
    const eventAttendees = completedEvents.reduce(
      (sum, e) => sum + (e.completionReport?.attendanceCount || 0),
      0,
    );

    const periodWeeklyReports = weeklyReports.filter((r) =>
      inDateRange(r.weekStart, range.start, range.end),
    );
    const reviewedReports = periodWeeklyReports.filter((r) => r.status === 'Reviewed').length;

    const periodRecords = records.filter((r) => inDateRange(r.recordDate, range.start, range.end));
    const checklists = periodRecords.filter((r) => r.checklist);
    const readyChecklists = checklists.filter((r) =>
      READINESS_ITEMS.every((item) => r.checklist?.[item.key]),
    ).length;

    const repairAssets = inventory.filter(
      (i) => i.condition === 'Needs Repair' || i.condition === 'Out of Service',
    );

    const staffBreakdown = directory.map((member) => {
      const mTasks = periodTasks.filter((t) => t.assigneeId === member.uid);
      const mDone = mTasks.filter((t) => t.status === 'Completed').length;
      const mAtt = periodAttendance.filter((a) => a.staffId === member.uid);
      const mPresent = mAtt.filter((a) => a.status === 'Present' || a.status === 'Remote').length;
      const mQr = mAtt.filter((a) => a.verificationMethod === 'QR Scan').length;
      const mRep = periodWeeklyReports.filter((r) => r.staffId === member.uid).length;
      return {
        uid: member.uid,
        name: member.displayName,
        position: member.position,
        tasksTotal: mTasks.length,
        tasksDone: mDone,
        daysLogged: mAtt.length,
        presentDays: mPresent,
        qrVerified: mQr,
        reportsSubmitted: mRep,
      };
    });

    const periodFinance = summarizeFinance(
      financeEntries.filter((f) => inDateRange(f.date, range.start, range.end)),
      accountingCurrency,
    );

    return {
      taskStats,
      taskCompletionRate,
      attStats,
      periodEvents,
      completedEvents,
      eventAttendees,
      periodWeeklyReports,
      reviewedReports,
      periodRecords,
      checklistsCount: checklists.length,
      readyChecklists,
      repairAssets,
      staffBreakdown,
      periodFinance,
    };
  }, [directory, tasks, attendance, events, weeklyReports, inventory, records, financeEntries, accountingCurrency, range]);

  const handleDownloadCsv = () => {
    const lines: string[] = [
      ['VK Office Desk Operational Report', range.label].map(escapeCsv).join(','),
      ['Date Range', `${range.start} to ${range.end}`].map(escapeCsv).join(','),
      '',
      'Section,Metric,Value',
      `Tasks,Total in Period,${summary.taskStats.total}`,
      `Tasks,Completed,${summary.taskStats.completed}`,
      `Tasks,In Progress,${summary.taskStats.inProgress}`,
      `Tasks,Pending,${summary.taskStats.pending}`,
      `Tasks,Blocked,${summary.taskStats.blocked}`,
      `Tasks,Overdue,${summary.taskStats.overdue}`,
      `Tasks,Completion Rate,${summary.taskCompletionRate}%`,
      `Attendance,Total Logged,${summary.attStats.total}`,
      `Attendance,Present,${summary.attStats.present}`,
      `Attendance,Remote,${summary.attStats.remote}`,
      `Attendance,Leave,${summary.attStats.leave}`,
      `Attendance,Absent,${summary.attStats.absent}`,
      `Attendance,QR Verified,${summary.attStats.qrVerified}`,
      `Attendance,Admin Corrections,${summary.attStats.corrected}`,
      `Events,Scheduled in Period,${summary.periodEvents.length}`,
      `Events,Completed with Reports,${summary.completedEvents.length}`,
      `Events,Total Reported Attendees,${summary.eventAttendees}`,
      `Weekly Reports,Submitted,${summary.periodWeeklyReports.length}`,
      `Weekly Reports,Reviewed,${summary.reviewedReports}`,
      `Inventory,Total Assets Tracked,${inventory.length}`,
      `Inventory,Needs Repair / Out of Service,${summary.repairAssets.length}`,
      `Records,Documents Added in Period,${summary.periodRecords.length}`,
      `Records,Readiness Checklists Complete,${summary.readyChecklists}/${summary.checklistsCount}`,
      `Accounting (${accountingCurrency}),Income,${summary.periodFinance.income}`,
      `Accounting (${accountingCurrency}),Expenses,${summary.periodFinance.expense}`,
      `Accounting (${accountingCurrency}),Net Cashflow,${summary.periodFinance.net}`,
      `Accounting (${accountingCurrency}),Pending Approvals,${summary.periodFinance.pendingCount}`,
      '',
      'Staff Name,Position,Tasks Done,Tasks Total,Present/Remote Days,QR Verified Scans,Weekly Reports',
      ...summary.staffBreakdown.map((s) =>
        [
          s.name,
          s.position,
          s.tasksDone,
          s.tasksTotal,
          s.presentDays,
          s.qrVerified,
          s.reportsSubmitted,
        ]
          .map(escapeCsv)
          .join(','),
      ),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vk-office-report-${period}-${range.start}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Operational report CSV downloaded.');
  };

  const handleSaveSnapshot = async () => {
    setSaving(true);
    const title = `VK Operational Report — ${range.label}`;
    const desc = [
      `Period: ${range.start} to ${range.end}.`,
      `Tasks: ${summary.taskStats.completed}/${summary.taskStats.total} completed (${summary.taskCompletionRate}%), ${summary.taskStats.overdue} overdue.`,
      `Attendance: ${summary.attStats.present} present, ${summary.attStats.remote} remote, ${summary.attStats.leave} leave, ${summary.attStats.absent} absent (${summary.attStats.qrVerified} QR-verified).`,
      `Events: ${summary.periodEvents.length} in period, ${summary.completedEvents.length} completed (${summary.eventAttendees} attendees).`,
      `Weekly reports: ${summary.periodWeeklyReports.length} submitted (${summary.reviewedReports} reviewed).`,
      `Inventory needing attention: ${summary.repairAssets.length}.`,
      `Accounts (${accountingCurrency}): Income ${formatMoney(summary.periodFinance.income, accountingCurrency)}, Expenses ${formatMoney(summary.periodFinance.expense, accountingCurrency)}, Net ${formatMoney(summary.periodFinance.net, accountingCurrency, true)}.`,
    ].join(' ');

    try {
      if (user.isPreviewMode && onSaveSnapshotPreview) {
        onSaveSnapshotPreview({
          id: `rec_snap_${Date.now()}`,
          title,
          category: 'Administrative documents',
          description: desc,
          recordDate: todayISO(),
          accessLevel: 'management',
          uploadedBy: user.uid,
          uploadedByName: user.displayName,
          isSample: true,
        });
        showToast('Report snapshot saved to Records (sample preview).');
      } else {
        await saveOfficeRecord(user, {
          title,
          category: 'Administrative documents',
          description: desc,
          recordDate: todayISO(),
          accessLevel: 'management',
        });
        showToast('Report summary saved to Records (Management & Admin).');
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="no-print flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-1">
            {(['weekly', 'monthly', 'quarterly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                  period === p ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <input
            type="date"
            aria-label="Report reference date"
            value={anchorDate}
            onChange={(e) => setAnchorDate(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-1.5 font-mono text-xs text-gray-800"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            <Printer className="h-3.5 w-3.5" />
            Print / PDF
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSaveSnapshot}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <FileArchive className="h-3.5 w-3.5" />
            {saving ? 'Saving…' : 'Save to Records'}
          </button>
        </div>
      </div>

      {/* Report Body */}
      <div className="space-y-6 rounded-xl border border-gray-200 bg-white p-6">
        <div className="border-b border-gray-100 pb-4">
          <p className="text-xs font-medium text-gray-500">
            Value Konnect Innovation Hub · Operational Report
          </p>
          <h2 className="mt-1 text-lg font-bold text-gray-900">{range.label}</h2>
          <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
            Covering {formatShortDate(range.start)} to {formatShortDate(range.end)} · Generated automatically by {user.displayName}
          </p>
        </div>

        {/* Summary Numbers */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs text-gray-500">Tasks completed</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
              {summary.taskStats.completed}/{summary.taskStats.total}
            </p>
            <p className="mt-0.5 text-xs text-gray-600 tabular-nums">
              {summary.taskCompletionRate}% complete · {summary.taskStats.overdue} overdue
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs text-gray-500">Attendance logs</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
              {summary.attStats.present + summary.attStats.remote}
            </p>
            <p className="mt-0.5 text-xs text-gray-600 tabular-nums">
              {summary.attStats.qrVerified} QR-verified · {summary.attStats.leave} leave
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs text-gray-500">Events completed</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
              {summary.completedEvents.length}/{summary.periodEvents.length}
            </p>
            <p className="mt-0.5 text-xs text-gray-600 tabular-nums">
              {summary.eventAttendees} total attendees reported
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs text-gray-500">Reports &amp; assets</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
              {summary.periodWeeklyReports.length}
            </p>
            <p className="mt-0.5 text-xs text-gray-600 tabular-nums">
              {summary.reviewedReports} reviewed · {summary.repairAssets.length} repair flags
            </p>
          </div>
        </div>

        {/* Financial Summary */}
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs font-semibold text-gray-700">
              Financial summary ({accountingCurrency})
            </p>
            <div className="flex flex-wrap items-baseline gap-6 text-xs">
              <span>
                Income:{' '}
                <strong className="font-mono text-sm text-blue-700 tabular-nums">
                  {formatMoney(summary.periodFinance.income, accountingCurrency)}
                </strong>
              </span>
              <span>
                Expenses:{' '}
                <strong className="font-mono text-sm text-orange-700 tabular-nums">
                  {formatMoney(summary.periodFinance.expense, accountingCurrency)}
                </strong>
              </span>
              <span>
                Net:{' '}
                <strong className={`font-mono text-sm tabular-nums ${summary.periodFinance.net >= 0 ? 'text-gray-900' : 'text-orange-700'}`}>
                  {formatMoney(summary.periodFinance.net, accountingCurrency, true)}
                </strong>
              </span>
              {summary.periodFinance.pendingCount > 0 && (
                <span className="text-amber-800 tabular-nums">
                  {summary.periodFinance.pendingCount} pending approval
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Staff Performance & Attendance Table */}
        <div>
          <h3 className="text-sm font-semibold text-gray-900">Team breakdown</h3>
          <div className="mt-2.5 overflow-x-auto rounded-lg border border-gray-200">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="px-4 py-2.5">Staff member</th>
                  <th className="px-4 py-2.5 text-right">Tasks done</th>
                  <th className="px-4 py-2.5 text-right">Present / Remote</th>
                  <th className="px-4 py-2.5 text-right">QR verified</th>
                  <th className="px-4 py-2.5 text-right">Weekly reports</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {summary.staffBreakdown.map((row) => (
                  <tr key={row.uid}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-gray-900">{row.name}</p>
                      <p className="text-xs text-gray-500">{row.position}</p>
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-gray-800 tabular-nums">
                      {row.tasksDone}/{row.tasksTotal}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-gray-800 tabular-nums">
                      {row.presentDays}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-blue-700 tabular-nums">
                      {row.qrVerified}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs text-gray-800 tabular-nums">
                      {row.reportsSubmitted}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Integrated Event Outcomes + Challenges */}
        <div className="grid gap-5 border-t border-gray-100 pt-5 lg:grid-cols-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">Event completion reports</h3>
            {summary.completedEvents.length === 0 ? (
              <p className="mt-2 text-xs text-gray-500">No completed event reports in this period.</p>
            ) : (
              <ul className="mt-2 space-y-2.5">
                {summary.completedEvents.map((e) => (
                  <li key={e.id} className="border-b border-gray-100 pb-2 text-sm">
                    <p className="font-medium text-gray-900">
                      {e.title}{' '}
                      <span className="font-mono text-xs font-normal text-gray-500 tabular-nums">
                        · {e.completionReport?.attendanceCount ?? 0} attended
                      </span>
                    </p>
                    {e.completionReport?.outcomes && (
                      <p className="mt-0.5 text-xs text-gray-600">{e.completionReport.outcomes}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-gray-900">Reported challenges &amp; follow-ups</h3>
            {summary.periodWeeklyReports.filter((r) => r.challenges).length === 0 &&
            summary.repairAssets.length === 0 ? (
              <p className="mt-2 text-xs text-gray-500">No challenges or repair items flagged in this period.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-xs text-gray-700">
                {summary.periodWeeklyReports
                  .filter((r) => r.challenges)
                  .map((r) => (
                    <li key={r.id} className="border-b border-gray-100 pb-2">
                      <span className="font-medium text-gray-900">{r.staffName}:</span> {r.challenges}
                    </li>
                  ))}
                {summary.repairAssets.map((a) => (
                  <li key={a.id} className="text-orange-800">
                    <span className="font-medium">Inventory ({a.condition}):</span> {a.name} — {a.location}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
