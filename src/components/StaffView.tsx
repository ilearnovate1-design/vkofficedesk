import { useEffect, useMemo, useState } from 'react';
import { Clock, Edit2, Plus, QrCode, ScanLine, UserPlus } from 'lucide-react';
import {
  ATTENDANCE_STATUSES,
  type AttendanceRecord,
  type AttendanceStatus,
  type CalendarEvent,
  type CurrentUserContext,
  type FinanceCurrency,
  type FinanceEntry,
  type InventoryItem,
  type OfficeRecord,
  type QrAttendanceToken,
  type StaffDirectoryEntry,
  type StaffPrivateInfo,
  type TaskItem,
  type UserRole,
  type WeeklyReport,
} from '../types';
import { formatFriendlyFirebaseError } from '../lib/firebase';
import {
  addOrUpdateStaffMember,
  adminCorrectAttendance,
  recordAttendanceCheckIn,
  recordAttendanceCheckOut,
  reviewWeeklyReport,
  submitWeeklyReport,
  updateOwnContactInfo,
} from '../lib/workspaceData';
import { currentTimeHHMM, formatShortDate, formatWeekRange, getMondayISO, todayISO } from '../lib/dateUtils';
import { Modal } from './ui/Modal';
import { useToast } from './ui/Toast';
import { OfficeQrDeskModal, QrScanModal } from './QrAttendanceModals';
import { CentralisedReportsPanel } from './CentralisedReportsPanel';

type StaffTab = 'directory' | 'attendance' | 'reports';

interface StaffViewProps {
  user: CurrentUserContext;
  directory: StaffDirectoryEntry[];
  privateInfo: StaffPrivateInfo[];
  attendance: AttendanceRecord[];
  reports: WeeklyReport[];
  tasks: TaskItem[];
  events: CalendarEvent[];
  inventory: InventoryItem[];
  records: OfficeRecord[];
  financeEntries: FinanceEntry[];
  accountingCurrency: FinanceCurrency;
  activeQrToken: QrAttendanceToken | null;
  onQrTokenChange: (token: QrAttendanceToken | null) => void;
  initialTab?: StaffTab;
  initialReportSubTab?: 'weekly' | 'centralised';
  onRefresh: () => void;
  onPreviewUpdate?: {
    setDirectory: React.Dispatch<React.SetStateAction<StaffDirectoryEntry[]>>;
    setPrivateInfo: React.Dispatch<React.SetStateAction<StaffPrivateInfo[]>>;
    setAttendance: React.Dispatch<React.SetStateAction<AttendanceRecord[]>>;
    setReports: React.Dispatch<React.SetStateAction<WeeklyReport[]>>;
    setRecords: React.Dispatch<React.SetStateAction<OfficeRecord[]>>;
  };
}

export function StaffView({
  user,
  directory,
  privateInfo,
  attendance,
  reports,
  tasks,
  events,
  inventory,
  records,
  financeEntries,
  accountingCurrency,
  activeQrToken,
  onQrTokenChange,
  initialTab = 'directory',
  initialReportSubTab = 'weekly',
  onRefresh,
  onPreviewUpdate,
}: StaffViewProps) {
  const { showToast } = useToast();
  const isAdmin = user.role === 'Admin';
  const isManagement = user.role === 'Admin' || user.role === 'Management';
  const today = todayISO();

  const [tab, setTab] = useState<StaffTab>(initialTab);
  const [reportMode, setReportMode] = useState<'weekly' | 'centralised'>(
    isManagement ? initialReportSubTab : 'weekly',
  );
  const [busy, setBusy] = useState(false);

  // QR modals
  const [qrDeskOpen, setQrDeskOpen] = useState(false);
  const [qrScanMode, setQrScanMode] = useState<'in' | 'out' | null>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (isManagement) setReportMode(initialReportSubTab);
    else setReportMode('weekly');
  }, [initialReportSubTab, isManagement]);

  // Directory modal
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [mName, setMName] = useState('');
  const [mPosition, setMPosition] = useState('');
  const [mEmail, setMEmail] = useState('');
  const [mPhone, setMPhone] = useState('');
  const [mEmergency, setMEmergency] = useState('');
  const [mRole, setMRole] = useState<UserRole>('Staff');
  const [mJoined, setMJoined] = useState(today);

  // Attendance state
  const [attStatus, setAttStatus] = useState<AttendanceStatus>('Present');
  const [attNotes, setAttNotes] = useState('');
  const [correctingRecord, setCorrectingRecord] = useState<AttendanceRecord | null>(null);
  const [corrStatus, setCorrStatus] = useState<AttendanceStatus>('Present');
  const [corrIn, setCorrIn] = useState('');
  const [corrOut, setCorrOut] = useState('');
  const [corrReason, setCorrReason] = useState('');

  // Own contact modal
  const [ownContactOpen, setOwnContactOpen] = useState(false);
  const [ownPhone, setOwnPhone] = useState('');
  const [ownEmergency, setOwnEmergency] = useState('');

  // Weekly Report state
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [rWeekStart, setRWeekStart] = useState(getMondayISO(today));
  const [rPlanned, setRPlanned] = useState('');
  const [rCompleted, setRCompleted] = useState('');
  const [rOutstanding, setROutstanding] = useState('');
  const [rChallenges, setRChallenges] = useState('');
  const [rNext, setRNext] = useState('');

  const [reviewingReport, setReviewingReport] = useState<WeeklyReport | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const privateMap = useMemo(() => {
    const map = new Map<string, StaffPrivateInfo>();
    privateInfo.forEach((p) => map.set(p.uid, p));
    return map;
  }, [privateInfo]);

  const myTodayAttendance = attendance.find((a) => a.staffId === user.uid && a.date === today);

  const visibleAttendance = useMemo(() => {
    const base = isManagement ? attendance : attendance.filter((a) => a.staffId === user.uid);
    return [...base].sort((a, b) => b.date.localeCompare(a.date));
  }, [attendance, isManagement, user.uid]);

  const visibleReports = useMemo(() => {
    const base = isManagement ? reports : reports.filter((r) => r.staffId === user.uid);
    return [...base].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  }, [reports, isManagement, user.uid]);

  const openAddMember = () => {
    setEditingUid(null);
    setMName('');
    setMPosition('');
    setMEmail('');
    setMPhone('');
    setMEmergency('');
    setMRole('Staff');
    setMJoined(today);
    setMemberModalOpen(true);
  };

  const openEditMember = (member: StaffDirectoryEntry) => {
    const priv = privateMap.get(member.uid);
    setEditingUid(member.uid);
    setMName(member.displayName);
    setMPosition(member.position);
    setMEmail(priv?.email || '');
    setMPhone(priv?.phone || '');
    setMEmergency(priv?.emergencyContact || '');
    setMRole(member.role);
    setMJoined(member.joinedDate);
    setMemberModalOpen(true);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mName.trim() || !mPosition.trim() || !mEmail.trim()) {
      showToast('Name, position, and email are required.', 'error');
      return;
    }
    const uid = editingUid || `staff_${Date.now()}`;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        const entry: StaffDirectoryEntry = {
          uid,
          displayName: mName.trim(),
          position: mPosition.trim(),
          role: mRole,
          isActive: true,
          joinedDate: mJoined,
          isSample: true,
        };
        const priv: StaffPrivateInfo = {
          uid,
          email: mEmail.trim(),
          phone: mPhone.trim(),
          emergencyContact: mEmergency.trim(),
          isSample: true,
        };
        onPreviewUpdate.setDirectory((prev) =>
          editingUid ? prev.map((d) => (d.uid === uid ? entry : d)) : [...prev, entry],
        );
        onPreviewUpdate.setPrivateInfo((prev) =>
          editingUid ? prev.map((p) => (p.uid === uid ? priv : p)) : [...prev, priv],
        );
        showToast(editingUid ? 'Staff profile updated (sample preview).' : 'Staff member added (sample preview).');
      } else {
        await addOrUpdateStaffMember(user, {
          uid,
          displayName: mName,
          position: mPosition,
          role: mRole,
          email: mEmail,
          phone: mPhone,
          emergencyContact: mEmergency,
          joinedDate: mJoined,
          isNew: !editingUid,
        });
        showToast(editingUid ? 'Staff profile updated.' : 'Staff member added.');
        onRefresh();
      }
      setMemberModalOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveOwnContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        onPreviewUpdate.setPrivateInfo((prev) =>
          prev.map((p) =>
            p.uid === user.uid ? { ...p, phone: ownPhone.trim(), emergencyContact: ownEmergency.trim() } : p,
          ),
        );
        showToast('Contact info updated (sample preview).');
      } else {
        await updateOwnContactInfo(user, ownPhone, ownEmergency);
        showToast('Your contact info was updated.');
        onRefresh();
      }
      setOwnContactOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        const docId = `${user.uid}_${today}`;
        const existing = attendance.find((a) => a.id === docId);
        const rec: AttendanceRecord = {
          id: docId,
          staffId: user.uid,
          staffName: user.displayName,
          date: today,
          status: attStatus,
          checkInTime:
            attStatus === 'Present' || attStatus === 'Remote'
              ? existing?.checkInTime || currentTimeHHMM()
              : undefined,
          checkOutTime: existing?.checkOutTime,
          notes: attNotes.trim(),
          isSample: true,
        };
        onPreviewUpdate.setAttendance((prev) =>
          existing ? prev.map((a) => (a.id === docId ? rec : a)) : [rec, ...prev],
        );
        showToast(`Attendance logged: ${attStatus} (sample preview).`);
      } else {
        await recordAttendanceCheckIn(user, attStatus, attNotes);
        showToast(`Attendance recorded as ${attStatus}.`);
        onRefresh();
      }
      setAttNotes('');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckOut = async () => {
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        const time = currentTimeHHMM();
        const docId = `${user.uid}_${today}`;
        onPreviewUpdate.setAttendance((prev) =>
          prev.map((a) => (a.id === docId ? { ...a, checkOutTime: time } : a)),
        );
        showToast(`Checked out at ${time} (sample preview).`);
      } else {
        await recordAttendanceCheckOut(user);
        showToast('Check-out recorded.');
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingRecord || !corrReason.trim()) {
      showToast('A correction reason is required.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        onPreviewUpdate.setAttendance((prev) =>
          prev.map((a) =>
            a.id === correctingRecord.id
              ? {
                  ...a,
                  status: corrStatus,
                  checkInTime: corrIn,
                  checkOutTime: corrOut,
                  correctionReason: corrReason.trim(),
                  correctedBy: user.uid,
                }
              : a,
          ),
        );
        showToast('Attendance corrected (sample preview).');
      } else {
        await adminCorrectAttendance(user, correctingRecord.id, correctingRecord.staffName, {
          status: corrStatus,
          checkInTime: corrIn,
          checkOutTime: corrOut,
          correctionReason: corrReason,
        });
        showToast('Attendance record corrected with reason logged.');
        onRefresh();
      }
      setCorrectingRecord(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rPlanned.trim() || !rCompleted.trim() || !rNext.trim()) {
      showToast('Please complete planned activities, completed activities, and next week priorities.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        const rep: WeeklyReport = {
          id: `rep_${Date.now()}`,
          staffId: user.uid,
          staffName: user.displayName,
          weekStart: rWeekStart,
          plannedActivities: rPlanned.trim(),
          completedActivities: rCompleted.trim(),
          outstandingTasks: rOutstanding.trim(),
          challenges: rChallenges.trim(),
          nextWeekPriorities: rNext.trim(),
          status: 'Submitted',
          isSample: true,
        };
        onPreviewUpdate.setReports((prev) => [rep, ...prev]);
        showToast('Weekly report submitted (sample preview).');
      } else {
        await submitWeeklyReport(user, {
          weekStart: rWeekStart,
          plannedActivities: rPlanned,
          completedActivities: rCompleted,
          outstandingTasks: rOutstanding,
          challenges: rChallenges,
          nextWeekPriorities: rNext,
        });
        showToast('Weekly report submitted.');
        onRefresh();
      }
      setReportModalOpen(false);
      setRPlanned('');
      setRCompleted('');
      setROutstanding('');
      setRChallenges('');
      setRNext('');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReviewReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingReport) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewUpdate) {
        onPreviewUpdate.setReports((prev) =>
          prev.map((r) =>
            r.id === reviewingReport.id
              ? { ...r, status: 'Reviewed', reviewNote: reviewNote.trim(), reviewedBy: user.uid }
              : r,
          ),
        );
        showToast('Report marked as reviewed (sample preview).');
      } else {
        await reviewWeeklyReport(user, reviewingReport.id, reviewingReport.staffName, reviewNote);
        showToast('Report reviewed.');
        onRefresh();
      }
      setReviewingReport(null);
      setReviewNote('');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation Tabs */}
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg bg-gray-200/70 p-1 w-fit">
          {(
            [
              { id: 'directory', label: 'Directory' },
              { id: 'attendance', label: 'Attendance' },
              { id: 'reports', label: 'Reports' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                tab === item.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'directory' && isAdmin && (
          <button
            type="button"
            onClick={openAddMember}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 w-fit"
          >
            <UserPlus className="h-4 w-4" />
            Add staff member
          </button>
        )}
        {tab === 'reports' && reportMode === 'weekly' && (
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 w-fit"
          >
            <Plus className="h-4 w-4" />
            Submit weekly report
          </button>
        )}
      </div>

      {/* Directory Tab */}
      {tab === 'directory' && (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="px-5 py-3">Name &amp; Position</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {directory.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-gray-500">
                      No staff profiles recorded yet.
                    </td>
                  </tr>
                ) : (
                  directory.map((member) => {
                    const isSelf = member.uid === user.uid;
                    const canSeePii = isManagement || isSelf;
                    const priv = canSeePii ? privateMap.get(member.uid) : undefined;
                    return (
                      <tr key={member.uid} className="hover:bg-gray-50">
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-gray-900">
                            {member.displayName}
                            {member.isSample && (
                              <span className="ml-2 text-xs font-normal text-gray-400">Sample</span>
                            )}
                          </p>
                          <p className="text-xs text-gray-500">{member.position}</p>
                        </td>
                        <td className="px-4 py-3.5 text-gray-700 whitespace-nowrap">{member.role}</td>
                        <td className="px-4 py-3.5 text-gray-600 whitespace-nowrap">
                          {canSeePii ? priv?.email || '—' : 'Restricted'}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-gray-600 tabular-nums whitespace-nowrap">
                          {canSeePii ? priv?.phone || '—' : 'Restricted'}
                        </td>
                        <td className="px-5 py-3.5 text-right whitespace-nowrap">
                          {isAdmin ? (
                            <button
                              type="button"
                              onClick={() => openEditMember(member)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          ) : isSelf ? (
                            <button
                              type="button"
                              onClick={() => {
                                setOwnPhone(priv?.phone || '');
                                setOwnEmergency(priv?.emergencyContact || '');
                                setOwnContactOpen(true);
                              }}
                              className="text-xs font-medium text-blue-600 hover:text-blue-700"
                            >
                              Update contact
                            </button>
                          ) : (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {!isManagement && (
            <p className="border-t border-gray-100 bg-gray-50 px-5 py-2.5 text-xs text-gray-500">
              Email addresses and phone numbers for colleagues are restricted to Management and Admin.
            </p>
          )}
        </div>
      )}

      {/* Attendance Tab */}
      {tab === 'attendance' && (
        <div className="space-y-5">
          {/* Today's QR Verified Clock-In / Clock-Out */}
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Secure QR attendance</h3>
                <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
                  {myTodayAttendance
                    ? `${myTodayAttendance.status}${myTodayAttendance.checkInTime ? ` · In ${myTodayAttendance.checkInTime}` : ''}${myTodayAttendance.checkOutTime ? ` · Out ${myTodayAttendance.checkOutTime}` : ''}${myTodayAttendance.verificationMethod ? ` · ${myTodayAttendance.verificationMethod}` : ''}`
                    : 'Scan the rotating office QR code to verify and record your attendance.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isManagement && (
                  <button
                    type="button"
                    onClick={() => setQrDeskOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 whitespace-nowrap"
                  >
                    <QrCode className="h-4 w-4 text-gray-700" />
                    Office QR
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setQrScanMode('in')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <ScanLine className="h-4 w-4" />
                  Scan QR in
                </button>
                <button
                  type="button"
                  onClick={() => setQrScanMode('out')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-orange-700 whitespace-nowrap"
                >
                  <Clock className="h-4 w-4" />
                  Scan QR out
                </button>
              </div>
            </div>

            {/* Leave / Absence / Remote fallback log */}
            <form onSubmit={handleCheckIn} className="mt-4 grid gap-3 border-t border-gray-100 pt-4 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label htmlFor="att-status" className="sr-only">Manual status</label>
                <select
                  id="att-status"
                  value={attStatus}
                  onChange={(e) => setAttStatus(e.target.value as AttendanceStatus)}
                  className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                >
                  {ATTENDANCE_STATUSES.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-6">
                <label htmlFor="att-notes" className="sr-only">Notes</label>
                <input
                  id="att-notes"
                  maxLength={400}
                  value={attNotes}
                  onChange={(e) => setAttNotes(e.target.value)}
                  placeholder="Optional leave, absence, or remote note"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
                >
                  Log manually
                </button>
              </div>
            </form>
            {myTodayAttendance?.checkInTime && !myTodayAttendance?.checkOutTime && (
              <div className="mt-2.5 text-right">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCheckOut}
                  className="text-xs font-medium text-gray-500 underline underline-offset-2 hover:text-gray-800"
                >
                  No QR nearby? Record manual check-out
                </button>
              </div>
            )}
          </section>

          {/* Attendance History */}
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="border-b border-gray-100 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-gray-900">
                {isManagement ? 'Team attendance history' : 'Your attendance history'}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                  <tr>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-4 py-3">Staff</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">In / Out</th>
                    <th className="px-4 py-3">Verification</th>
                    <th className="px-4 py-3">Notes</th>
                    {isAdmin && <th className="px-5 py-3 text-right">Correction</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {visibleAttendance.length === 0 ? (
                    <tr>
                      <td colSpan={isAdmin ? 7 : 6} className="px-5 py-10 text-center text-gray-500">
                        No attendance records yet.
                      </td>
                    </tr>
                  ) : (
                    visibleAttendance.map((rec) => (
                      <tr key={rec.id} className="hover:bg-gray-50">
                        <td className="px-5 py-3 font-mono text-xs text-gray-700 tabular-nums whitespace-nowrap">
                          {formatShortDate(rec.date)}
                        </td>
                        <td className="px-4 py-3 font-medium text-gray-900 whitespace-nowrap">
                          {rec.staffName}
                          {rec.isSample && (
                            <span className="ml-1.5 text-xs font-normal text-gray-400">Sample</span>
                          )}
                        </td>
                        <td
                          className={`px-4 py-3 font-medium whitespace-nowrap ${
                            rec.status === 'Absent'
                              ? 'text-orange-700'
                              : rec.status === 'Leave'
                                ? 'text-amber-700'
                                : 'text-blue-700'
                          }`}
                        >
                          {rec.status}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-gray-600 tabular-nums whitespace-nowrap">
                          {rec.checkInTime || '—'} / {rec.checkOutTime || '—'}
                        </td>
                        <td className={`px-4 py-3 text-xs whitespace-nowrap ${rec.verificationMethod === 'QR Scan' ? 'font-medium text-blue-700' : 'text-gray-500'}`}>
                          {rec.verificationMethod || 'Manual'}
                        </td>
                        <td className="px-4 py-3 text-xs text-gray-600">
                          {rec.notes || '—'}
                          {rec.correctionReason && (
                            <span className="block text-amber-800">
                              Corrected: {rec.correctionReason}
                            </span>
                          )}
                        </td>
                        {isAdmin && (
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setCorrectingRecord(rec);
                                setCorrStatus(rec.status);
                                setCorrIn(rec.checkInTime || '');
                                setCorrOut(rec.checkOutTime || '');
                                setCorrReason(rec.correctionReason || '');
                              }}
                              className="text-xs font-medium text-blue-600 hover:text-blue-700"
                            >
                              Correct
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Reports Tab (Staff weekly reports + Centralised Operational Reports) */}
      {tab === 'reports' && (
        <div className="space-y-4">
          {isManagement && (
            <div className="no-print flex items-center gap-1 rounded-lg border border-gray-200 bg-white p-1 w-fit">
              <button
                type="button"
                onClick={() => setReportMode('weekly')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  reportMode === 'weekly' ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Staff weekly reports
              </button>
              <button
                type="button"
                onClick={() => setReportMode('centralised')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  reportMode === 'centralised' ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                Centralised operational reports
              </button>
            </div>
          )}

          {reportMode === 'centralised' && isManagement ? (
            <CentralisedReportsPanel
              user={user}
              directory={directory}
              tasks={tasks}
              attendance={attendance}
              events={events}
              weeklyReports={reports}
              inventory={inventory}
              records={records}
              financeEntries={financeEntries}
              accountingCurrency={accountingCurrency}
              onRefresh={onRefresh}
              onSaveSnapshotPreview={
                user.isPreviewMode && onPreviewUpdate
                  ? (rec) => onPreviewUpdate.setRecords((prev) => [rec, ...prev])
                  : undefined
              }
            />
          ) : visibleReports.length === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center">
              <p className="text-sm font-medium text-gray-900">No weekly reports submitted yet</p>
              <p className="mt-1 text-sm text-gray-500">
                Submit a concise summary covering planned, completed, outstanding work, challenges, and next week priorities.
              </p>
              <button
                type="button"
                onClick={() => setReportModalOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Write weekly report
              </button>
            </div>
          ) : (
            visibleReports.map((rep) => (
              <article key={rep.id} className="rounded-xl border border-gray-200 bg-white p-5">
                <div className="flex flex-col gap-2 border-b border-gray-100 pb-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-gray-900">
                      {rep.staffName} · Week of {formatWeekRange(rep.weekStart)}
                      {rep.isSample && (
                        <span className="ml-2 text-xs font-normal text-gray-400">Sample</span>
                      )}
                    </h3>
                    <p className={`mt-0.5 text-xs font-medium ${rep.status === 'Reviewed' ? 'text-blue-700' : 'text-amber-700'}`}>
                      {rep.status}
                    </p>
                  </div>
                  {isManagement && (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewingReport(rep);
                        setReviewNote(rep.reviewNote || '');
                      }}
                      className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 w-fit"
                    >
                      {rep.status === 'Reviewed' ? 'Edit review note' : 'Mark reviewed'}
                    </button>
                  )}
                </div>

                <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs font-medium text-gray-500">Planned activities</dt>
                    <dd className="mt-1 text-gray-800">{rep.plannedActivities}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-gray-500">Completed activities</dt>
                    <dd className="mt-1 text-gray-800">{rep.completedActivities}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-gray-500">Outstanding tasks</dt>
                    <dd className="mt-1 text-gray-700">{rep.outstandingTasks || 'None'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-gray-500">Challenges</dt>
                    <dd className="mt-1 text-gray-700">{rep.challenges || 'None noted'}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-medium text-gray-500">Next week's priorities</dt>
                    <dd className="mt-1 text-gray-800">{rep.nextWeekPriorities}</dd>
                  </div>
                </dl>

                {rep.reviewNote && (
                  <p className="mt-4 border-t border-gray-100 pt-3 text-xs text-blue-800">
                    <span className="font-medium">Management feedback:</span> {rep.reviewNote}
                  </p>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {/* QR Modals */}
      <OfficeQrDeskModal
        open={qrDeskOpen}
        onClose={() => setQrDeskOpen(false)}
        user={user}
        activeToken={activeQrToken}
        onTokenChange={onQrTokenChange}
      />

      <QrScanModal
        open={Boolean(qrScanMode)}
        onClose={() => setQrScanMode(null)}
        user={user}
        mode={qrScanMode || 'in'}
        activePreviewToken={activeQrToken}
        onVerified={(res) => {
          if (user.isPreviewMode && onPreviewUpdate) {
            const docId = `${user.uid}_${today}`;
            const existing = attendance.find((a) => a.id === docId);
            if (res.mode === 'out') {
              onPreviewUpdate.setAttendance((prev) =>
                prev.map((a) =>
                  a.id === docId
                    ? { ...a, checkOutTime: res.time, verificationMethod: 'QR Scan', qrTokenId: res.tokenId }
                    : a,
                ),
              );
            } else {
              const rec: AttendanceRecord = {
                id: docId,
                staffId: user.uid,
                staffName: user.displayName,
                date: today,
                status: 'Present',
                checkInTime: existing?.checkInTime || res.time,
                checkOutTime: existing?.checkOutTime,
                verificationMethod: 'QR Scan',
                qrTokenId: res.tokenId,
                notes: `Verified at ${res.label}`,
                isSample: true,
              };
              onPreviewUpdate.setAttendance((prev) =>
                existing ? prev.map((a) => (a.id === docId ? rec : a)) : [rec, ...prev],
              );
            }
          } else {
            onRefresh();
          }
        }}
      />

      {/* Add/Edit Staff Member Modal */}
      <Modal
        open={memberModalOpen}
        onClose={() => setMemberModalOpen(false)}
        title={editingUid ? 'Edit staff profile' : 'Add staff member'}
      >
        <form onSubmit={handleSaveMember} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="m-name" className="block text-sm font-medium text-gray-700">Full name</label>
              <input id="m-name" required value={mName} onChange={(e) => setMName(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="m-pos" className="block text-sm font-medium text-gray-700">Position</label>
              <input id="m-pos" required value={mPosition} onChange={(e) => setMPosition(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="m-email" className="block text-sm font-medium text-gray-700">Email</label>
              <input id="m-email" type="email" required value={mEmail} onChange={(e) => setMEmail(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="m-phone" className="block text-sm font-medium text-gray-700">Phone number</label>
              <input id="m-phone" value={mPhone} onChange={(e) => setMPhone(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="m-role" className="block text-sm font-medium text-gray-700">Role</label>
              <select id="m-role" value={mRole} onChange={(e) => setMRole(e.target.value as UserRole)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                <option value="Staff">Staff</option>
                <option value="Management">Management</option>
                <option value="Admin">Admin</option>
              </select>
            </div>
            <div>
              <label htmlFor="m-joined" className="block text-sm font-medium text-gray-700">Date joined</label>
              <input id="m-joined" type="date" value={mJoined} onChange={(e) => setMJoined(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label htmlFor="m-emerg" className="block text-sm font-medium text-gray-700">Emergency contact (private)</label>
            <input id="m-emerg" value={mEmergency} onChange={(e) => setMEmergency(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setMemberModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Saving…' : 'Save profile'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Own Contact Modal */}
      <Modal open={ownContactOpen} onClose={() => setOwnContactOpen(false)} title="Update your contact details" size="sm">
        <form onSubmit={handleSaveOwnContact} className="space-y-4">
          <div>
            <label htmlFor="own-phone" className="block text-sm font-medium text-gray-700">Phone number</label>
            <input id="own-phone" value={ownPhone} onChange={(e) => setOwnPhone(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="own-emerg" className="block text-sm font-medium text-gray-700">Emergency contact</label>
            <input id="own-emerg" value={ownEmergency} onChange={(e) => setOwnEmergency(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOwnContactOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Save</button>
          </div>
        </form>
      </Modal>

      {/* Admin Attendance Correction Modal */}
      <Modal
        open={Boolean(correctingRecord)}
        onClose={() => setCorrectingRecord(null)}
        title="Correct attendance record"
        subtitle={correctingRecord ? `${correctingRecord.staffName} · ${correctingRecord.date}` : ''}
        size="sm"
      >
        <form onSubmit={handleSaveCorrection} className="space-y-4">
          <div>
            <label htmlFor="corr-status" className="block text-sm font-medium text-gray-700">Status</label>
            <select id="corr-status" value={corrStatus} onChange={(e) => setCorrStatus(e.target.value as AttendanceStatus)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
              {ATTENDANCE_STATUSES.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="corr-in" className="block text-sm font-medium text-gray-700">Check-in time</label>
              <input id="corr-in" placeholder="08:45" value={corrIn} onChange={(e) => setCorrIn(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="corr-out" className="block text-sm font-medium text-gray-700">Check-out time</label>
              <input id="corr-out" placeholder="17:00" value={corrOut} onChange={(e) => setCorrOut(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label htmlFor="corr-reason" className="block text-sm font-medium text-gray-700">Reason for correction</label>
            <textarea id="corr-reason" required rows={2} value={corrReason} onChange={(e) => setCorrReason(e.target.value)} placeholder="Explain why this record is being adjusted" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCorrectingRecord(null)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Save correction</button>
          </div>
        </form>
      </Modal>

      {/* Weekly Report Submission Modal */}
      <Modal
        open={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        title="Submit weekly report"
        subtitle="Keep each field short and clear."
      >
        <form onSubmit={handleSubmitReport} className="space-y-4">
          <div>
            <label htmlFor="r-week" className="block text-sm font-medium text-gray-700">Week starting (Monday)</label>
            <input id="r-week" type="date" required value={rWeekStart} onChange={(e) => setRWeekStart(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div>
            <label htmlFor="r-planned" className="block text-sm font-medium text-gray-700">Planned activities</label>
            <textarea id="r-planned" required rows={2} value={rPlanned} onChange={(e) => setRPlanned(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="r-completed" className="block text-sm font-medium text-gray-700">Completed activities</label>
            <textarea id="r-completed" required rows={2} value={rCompleted} onChange={(e) => setRCompleted(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="r-out" className="block text-sm font-medium text-gray-700">Outstanding tasks</label>
            <textarea id="r-out" rows={2} value={rOutstanding} onChange={(e) => setROutstanding(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="r-chal" className="block text-sm font-medium text-gray-700">Challenges</label>
            <textarea id="r-chal" rows={2} value={rChallenges} onChange={(e) => setRChallenges(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="r-next" className="block text-sm font-medium text-gray-700">Next week's priorities</label>
            <textarea id="r-next" required rows={2} value={rNext} onChange={(e) => setRNext(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setReportModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Submitting…' : 'Submit report'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Review Weekly Report Modal */}
      <Modal
        open={Boolean(reviewingReport)}
        onClose={() => setReviewingReport(null)}
        title="Review weekly report"
        subtitle={reviewingReport ? `${reviewingReport.staffName} · Week of ${formatWeekRange(reviewingReport.weekStart)}` : ''}
        size="sm"
      >
        <form onSubmit={handleReviewReport} className="space-y-4">
          <div>
            <label htmlFor="rev-note" className="block text-sm font-medium text-gray-700">Feedback note (optional)</label>
            <textarea id="rev-note" rows={3} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} placeholder="Brief follow-up or acknowledgement" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setReviewingReport(null)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Save review</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
