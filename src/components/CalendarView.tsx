import { useMemo, useState } from 'react';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  Paperclip,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  CALENDAR_CATEGORIES,
  EVENT_STATUSES,
  LIMITS,
  type CalendarCategory,
  type CalendarEvent,
  type CurrentUserContext,
  type EventAssignment,
  type EventDocument,
  type EventStatus,
  type StaffDirectoryEntry,
} from '../types';
import { formatFriendlyFirebaseError, uploadOfficeFile } from '../lib/firebase';
import {
  deleteCalendarEvent,
  saveCalendarEvent,
  saveEventCompletionReport,
  updateEventDocuments,
} from '../lib/workspaceData';
import {
  daysUntil,
  formatMonthYear,
  formatShortDate,
  getMonthGridDays,
  getWeekDays,
  reminderLabel,
  todayISO,
} from '../lib/dateUtils';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface CalendarViewProps {
  user: CurrentUserContext;
  events: CalendarEvent[];
  staff: StaffDirectoryEntry[];
  onPreviewMutate?: (updater: (prev: CalendarEvent[]) => CalendarEvent[]) => void;
  onRefresh: () => void;
}

function eventAccentClass(category: CalendarCategory): string {
  if (category === 'Deadline') return 'text-orange-700';
  if (category === 'Programme') return 'text-amber-700';
  if (category === 'Office Event') return 'text-gray-700';
  return 'text-blue-700';
}

export function CalendarView({ user, events, staff, onPreviewMutate, onRefresh }: CalendarViewProps) {
  const { showToast } = useToast();
  const canManage = user.role === 'Admin' || user.role === 'Management';
  const today = todayISO();

  const [mode, setMode] = useState<'month' | 'week'>('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(today);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CalendarEvent | null>(null);
  const [busy, setBusy] = useState(false);

  // Create/Edit Event Form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CalendarCategory>('Programme');
  const [date, setDate] = useState(today);
  const [startTime, setStartTime] = useState('09:30');
  const [endTime, setEndTime] = useState('11:00');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [reminderMinutes, setReminderMinutes] = useState(60);
  const [accessLevel, setAccessLevel] = useState<'all' | 'management'>('all');
  const [status, setStatus] = useState<EventStatus>('Scheduled');
  const [assignments, setAssignments] = useState<EventAssignment[]>([]);
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignRole, setAssignRole] = useState('');

  // Event detail: documents & completion report
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docLink, setDocLink] = useState('');
  const [docName, setDocName] = useState('');
  const [repOpen, setRepOpen] = useState(false);
  const [repSummary, setRepSummary] = useState('');
  const [repAttendees, setRepAttendees] = useState(0);
  const [repOutcomes, setRepOutcomes] = useState('');
  const [repLessons, setRepLessons] = useState('');

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    events.forEach((evt) => {
      const list = map.get(evt.date) || [];
      list.push(evt);
      map.set(evt.date, list);
    });
    return map;
  }, [events]);

  const reminders = useMemo(() => {
    return events
      .filter((e) => {
        if (e.status === 'Cancelled' || e.status === 'Completed') return false;
        const diff = daysUntil(e.date);
        return diff >= 0 && diff <= 7;
      })
      .sort((a, b) => (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')))
      .slice(0, 4);
  }, [events]);

  const monthCells = getMonthGridDays(cursor.getFullYear(), cursor.getMonth());
  const weekDays = getWeekDays(cursor);
  const selectedDayEvents = (eventsByDate.get(selectedDate) || []).sort((a, b) =>
    (a.startTime || '').localeCompare(b.startTime || ''),
  );

  const shiftPeriod = (dir: -1 | 1) => {
    const next = new Date(cursor);
    if (mode === 'month') next.setMonth(next.getMonth() + dir);
    else next.setDate(next.getDate() + dir * 7);
    setCursor(next);
  };

  const openAdd = (presetDate?: string) => {
    setEditing(null);
    setTitle('');
    setCategory('Programme');
    setDate(presetDate || selectedDate);
    setStartTime('09:30');
    setEndTime('11:00');
    setLocation('');
    setDescription('');
    setReminderMinutes(60);
    setAccessLevel('all');
    setStatus('Scheduled');
    setAssignments([]);
    setAssignStaffId(staff[0]?.uid || user.uid);
    setAssignRole('');
    setModalOpen(true);
  };

  const openEdit = (evt: CalendarEvent) => {
    setEditing(evt);
    setTitle(evt.title);
    setCategory(evt.category);
    setDate(evt.date);
    setStartTime(evt.startTime || '');
    setEndTime(evt.endTime || '');
    setLocation(evt.location || '');
    setDescription(evt.description || '');
    setReminderMinutes(evt.reminderMinutes);
    setAccessLevel(evt.accessLevel);
    setStatus(evt.status || 'Scheduled');
    setAssignments(evt.assignments ? [...evt.assignments] : []);
    setAssignStaffId(staff[0]?.uid || user.uid);
    setAssignRole('');
    setDetailEvent(null);
    setModalOpen(true);
  };

  const openDetail = (evt: CalendarEvent) => {
    setDetailEvent(evt);
    setDocFile(null);
    setDocLink('');
    setDocName('');
    setRepOpen(false);
    setRepSummary(evt.completionReport?.summary || '');
    setRepAttendees(evt.completionReport?.attendanceCount || 0);
    setRepOutcomes(evt.completionReport?.outcomes || '');
    setRepLessons(evt.completionReport?.lessonsLearned || '');
  };

  const handleAddAssignment = () => {
    if (assignments.length >= LIMITS.maxEventAssignments) {
      showToast(`Maximum ${LIMITS.maxEventAssignments} responsibilities per event.`, 'error');
      return;
    }
    const target = staff.find((s) => s.uid === assignStaffId);
    const roleLabel = assignRole.trim() || 'Coordinator';
    if (!target) return;
    setAssignments((prev) => [
      ...prev,
      { staffId: target.uid, staffName: target.displayName, role: roleLabel },
    ]);
    setAssignRole('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        if (editing) {
          onPreviewMutate((prev) =>
            prev.map((ev) =>
              ev.id === editing.id
                ? {
                    ...ev,
                    title: title.trim(),
                    category,
                    date,
                    startTime,
                    endTime,
                    location,
                    description,
                    reminderMinutes,
                    accessLevel,
                    status,
                    assignments,
                  }
                : ev,
            ),
          );
          showToast('Event updated on calendar (sample preview).');
        } else {
          onPreviewMutate((prev) => [
            ...prev,
            {
              id: `evt_${Date.now()}`,
              title: title.trim(),
              category,
              date,
              startTime,
              endTime,
              location,
              description,
              reminderMinutes,
              accessLevel,
              status,
              assignments,
              documents: [],
              createdBy: user.uid,
              createdByName: user.displayName,
              isSample: true,
            },
          ]);
          showToast('Event created and added to calendar (sample preview).');
        }
      } else {
        await saveCalendarEvent(user, {
          id: editing?.id,
          title,
          category,
          date,
          startTime,
          endTime,
          location,
          description,
          reminderMinutes,
          accessLevel,
          status,
          assignments,
          documents: editing?.documents || [],
        });
        showToast(editing ? 'Event updated.' : 'Event created and synced to calendar.');
        onRefresh();
      }
      setSelectedDate(date);
      setModalOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAttachDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailEvent) return;
    const currentDocs: EventDocument[] = detailEvent.documents ? [...detailEvent.documents] : [];
    if (currentDocs.length >= LIMITS.maxEventDocuments) {
      showToast(`Maximum ${LIMITS.maxEventDocuments} documents per event.`, 'error');
      return;
    }
    if (!docFile && !docLink.trim()) {
      showToast('Select a file or paste a document link.', 'error');
      return;
    }
    setBusy(true);
    try {
      let newDoc: EventDocument;
      if (docFile) {
        if (user.isPreviewMode) {
          newDoc = { name: docFile.name, url: '' };
        } else {
          const uploaded = await uploadOfficeFile('records', `event_${detailEvent.id}`, docFile);
          newDoc = { name: uploaded.name, url: uploaded.url, path: uploaded.path };
        }
      } else {
        newDoc = {
          name: docName.trim() || docLink.trim().slice(0, 120),
          url: docLink.trim(),
        };
      }
      const nextDocs = [...currentDocs, newDoc];
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((ev) => (ev.id === detailEvent.id ? { ...ev, documents: nextDocs } : ev)),
        );
        setDetailEvent({ ...detailEvent, documents: nextDocs });
        showToast('Event document attached (sample preview).');
      } else {
        await updateEventDocuments(user, detailEvent.id, detailEvent.title, nextDocs);
        setDetailEvent({ ...detailEvent, documents: nextDocs });
        showToast('Event document attached.');
        onRefresh();
      }
      setDocFile(null);
      setDocLink('');
      setDocName('');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCompletionReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailEvent || !repSummary.trim()) {
      showToast('Please enter a short summary of how the event went.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        const report = {
          summary: repSummary.trim(),
          attendanceCount: Math.max(0, Math.round(repAttendees)),
          outcomes: repOutcomes.trim(),
          lessonsLearned: repLessons.trim(),
          submittedBy: user.uid,
          submittedByName: user.displayName,
          submittedAt: new Date().toISOString(),
        };
        onPreviewMutate((prev) =>
          prev.map((ev) =>
            ev.id === detailEvent.id
              ? { ...ev, status: 'Completed', completionReport: report }
              : ev,
          ),
        );
        setDetailEvent({ ...detailEvent, status: 'Completed', completionReport: report });
        showToast('Completion report saved (sample preview).');
      } else {
        const saved = await saveEventCompletionReport(user, detailEvent.id, detailEvent.title, {
          summary: repSummary,
          attendanceCount: repAttendees,
          outcomes: repOutcomes,
          lessonsLearned: repLessons,
        });
        setDetailEvent({ ...detailEvent, status: 'Completed', completionReport: saved });
        showToast('Event marked completed and report saved.');
        onRefresh();
      }
      setRepOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) => prev.filter((e) => e.id !== confirmDelete.id));
        showToast('Event deleted (sample preview).');
      } else {
        await deleteCalendarEvent(confirmDelete.id);
        showToast('Event removed.');
        onRefresh();
      }
      setConfirmDelete(null);
      setDetailEvent(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Upcoming Reminders */}
      {reminders.length > 0 && (
        <section className="rounded-xl border border-amber-200 bg-amber-50/70 px-5 py-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <Bell className="h-3.5 w-3.5" />
            Upcoming reminders (next 7 days)
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {reminders.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setSelectedDate(r.date);
                  openDetail(r);
                }}
                className="text-left text-xs text-gray-800 hover:underline"
              >
                <span className="font-medium">{r.title}</span>
                <span className="block text-gray-600 tabular-nums">
                  {r.date === today ? 'Today' : formatShortDate(r.date)}
                  {r.startTime ? ` ${r.startTime}` : ''} · {reminderLabel(r.reminderMinutes)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Calendar Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => shiftPeriod(-1)}
            aria-label="Previous period"
            className="rounded-lg border border-gray-200 bg-white p-2 text-gray-600 hover:bg-gray-50"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h2 className="min-w-[155px] text-center font-display text-base font-semibold text-gray-900">
            {formatMonthYear(cursor)}
          </h2>
          <button
            type="button"
            onClick={() => shiftPeriod(1)}
            aria-label="Next period"
            className="rounded-lg border border-gray-200 bg-white p-2 text-gray-600 hover:bg-gray-50"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setCursor(new Date());
              setSelectedDate(today);
            }}
            className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Today
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-gray-200/70 p-1">
            <button
              type="button"
              onClick={() => setMode('month')}
              className={`rounded-md px-3 py-1 text-xs font-medium ${mode === 'month' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600'}`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => setMode('week')}
              className={`rounded-md px-3 py-1 text-xs font-medium ${mode === 'week' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600'}`}
            >
              Week
            </button>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={() => openAdd()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New event
            </button>
          )}
        </div>
      </div>

      {/* Calendar Grid + Selected Day Panel */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white lg:col-span-8">
          {mode === 'month' ? (
            <>
              <div className="grid grid-cols-7 border-b border-gray-200 bg-gray-50 text-center text-xs font-medium text-gray-500">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                  <div key={d} className="py-2.5">{d}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 divide-x divide-y divide-gray-100">
                {monthCells.map((cell) => {
                  const dayEvents = eventsByDate.get(cell.dateISO) || [];
                  const isToday = cell.dateISO === today;
                  const isSelected = cell.dateISO === selectedDate;
                  return (
                    <button
                      key={cell.dateISO}
                      type="button"
                      onClick={() => setSelectedDate(cell.dateISO)}
                      className={`min-h-[76px] p-1.5 text-left transition-colors sm:min-h-[90px] sm:p-2 ${
                        isSelected ? 'bg-blue-50/70' : 'hover:bg-gray-50'
                      } ${cell.inMonth ? 'text-gray-900' : 'text-gray-400'}`}
                    >
                      <span
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full font-mono text-xs tabular-nums ${
                          isToday ? 'bg-blue-600 font-semibold text-white' : ''
                        }`}
                      >
                        {cell.day}
                      </span>
                      <div className="mt-1 space-y-0.5">
                        {dayEvents.slice(0, 2).map((evt) => (
                          <p
                            key={evt.id}
                            className={`truncate text-[11px] font-medium ${eventAccentClass(evt.category)} ${evt.status === 'Cancelled' ? 'line-through opacity-50' : ''}`}
                          >
                            {evt.title}
                          </p>
                        ))}
                        {dayEvents.length > 2 && (
                          <p className="text-[10px] text-gray-500 tabular-nums">
                            +{dayEvents.length - 2} more
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="divide-y divide-gray-100">
              {weekDays.map((day) => {
                const dayEvents = eventsByDate.get(day.dateISO) || [];
                const isToday = day.dateISO === today;
                return (
                  <div
                    key={day.dateISO}
                    onClick={() => setSelectedDate(day.dateISO)}
                    className={`flex cursor-pointer gap-4 px-5 py-3.5 transition-colors hover:bg-gray-50 ${
                      selectedDate === day.dateISO ? 'bg-blue-50/60' : ''
                    }`}
                  >
                    <div className="w-16 shrink-0">
                      <p className="text-xs text-gray-500">{day.dayName}</p>
                      <p className={`font-mono text-lg font-semibold tabular-nums ${isToday ? 'text-blue-600' : 'text-gray-900'}`}>
                        {day.day}
                      </p>
                    </div>
                    <div className="flex-1 space-y-1.5">
                      {dayEvents.length === 0 ? (
                        <p className="text-xs text-gray-400">No events</p>
                      ) : (
                        dayEvents.map((evt) => (
                          <button
                            key={evt.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openDetail(evt);
                            }}
                            className="block text-left text-sm hover:underline"
                          >
                            <span className="font-medium text-gray-900">{evt.title}</span>
                            <span className={`ml-2 text-xs ${eventAccentClass(evt.category)}`}>
                              {evt.category}
                              {evt.status === 'Completed' ? ' · Completed' : ''}
                            </span>
                            {evt.startTime && (
                              <span className="ml-2 font-mono text-xs text-gray-500 tabular-nums">
                                {evt.startTime}{evt.endTime ? `–${evt.endTime}` : ''}
                              </span>
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Selected Date Agenda */}
        <aside className="rounded-xl border border-gray-200 bg-white lg:col-span-4">
          <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">
                {selectedDate === today ? 'Today' : formatShortDate(selectedDate)}
              </h3>
              <p className="text-xs text-gray-500 tabular-nums">{selectedDayEvents.length} scheduled</p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => openAdd(selectedDate)}
                className="text-xs font-medium text-blue-600 hover:text-blue-700"
              >
                + Add
              </button>
            )}
          </div>
          <div className="divide-y divide-gray-100">
            {selectedDayEvents.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-gray-500">
                Nothing scheduled for this day.
              </p>
            ) : (
              selectedDayEvents.map((evt) => (
                <button
                  key={evt.id}
                  type="button"
                  onClick={() => openDetail(evt)}
                  className="block w-full space-y-1.5 px-5 py-4 text-left transition-colors hover:bg-gray-50"
                >
                  <p className="text-sm font-semibold text-gray-900">{evt.title}</p>
                  <p className="text-xs text-gray-600">
                    <span className={eventAccentClass(evt.category)}>{evt.category}</span>
                    {evt.status && evt.status !== 'Scheduled' ? ` · ${evt.status}` : ''}
                    {evt.startTime ? ` · ${evt.startTime}` : ''}
                    {evt.isSample ? ' · Sample' : ''}
                  </p>
                  <p className="text-xs text-gray-500 tabular-nums">
                    {(evt.assignments?.length || 0)} assigned · {(evt.documents?.length || 0)} docs
                    {evt.completionReport ? ' · Report submitted' : ''}
                  </p>
                </button>
              ))
            )}
          </div>
        </aside>
      </div>

      {/* Integrated Event Detail Workspace Modal */}
      <Modal
        open={Boolean(detailEvent)}
        onClose={() => setDetailEvent(null)}
        title={detailEvent?.title || ''}
        subtitle={
          detailEvent
            ? `${detailEvent.category} · ${formatShortDate(detailEvent.date)}${detailEvent.startTime ? ` ${detailEvent.startTime}` : ''}${detailEvent.endTime ? `–${detailEvent.endTime}` : ''}${detailEvent.location ? ` · ${detailEvent.location}` : ''}`
            : ''
        }
        size="lg"
      >
        {detailEvent && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
              <span>
                Status:{' '}
                <strong className={detailEvent.status === 'Completed' ? 'text-blue-700' : detailEvent.status === 'Cancelled' ? 'text-orange-700' : 'text-gray-900'}>
                  {detailEvent.status || 'Scheduled'}
                </strong>{' '}
                · Reminder: {reminderLabel(detailEvent.reminderMinutes)}
              </span>
              {canManage && (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => openEdit(detailEvent)}
                    className="font-medium text-blue-600 hover:text-blue-700"
                  >
                    Edit event
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(detailEvent)}
                    className="inline-flex items-center gap-1 font-medium text-orange-700 hover:text-orange-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              )}
            </div>

            {detailEvent.description && (
              <p className="text-sm leading-relaxed text-gray-700">{detailEvent.description}</p>
            )}

            {/* Assigned Responsibilities */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <Users className="h-4 w-4 text-gray-500" />
                Assigned responsibilities
              </div>
              {(detailEvent.assignments?.length || 0) === 0 ? (
                <p className="mt-2 text-xs text-gray-500">No staff responsibilities assigned yet.</p>
              ) : (
                <ul className="mt-2.5 divide-y divide-gray-100 rounded-lg border border-gray-200">
                  {detailEvent.assignments?.map((a, idx) => (
                    <li key={`${a.staffId}_${idx}`} className="flex items-center justify-between px-3.5 py-2 text-sm">
                      <span className="font-medium text-gray-900">{a.staffName}</span>
                      <span className="text-xs text-gray-600">{a.role}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Event Documents */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                <Paperclip className="h-4 w-4 text-gray-500" />
                Event documents
              </div>
              {(detailEvent.documents?.length || 0) === 0 ? (
                <p className="mt-2 text-xs text-gray-500">No event documents attached yet.</p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {detailEvent.documents?.map((d, idx) => (
                    <li key={`${d.name}_${idx}`} className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2 text-sm">
                      <span className="truncate font-medium text-gray-800">{d.name}</span>
                      {d.url && (
                        <a
                          href={d.url}
                          target="_blank"
                          rel="noreferrer"
                          className="ml-3 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                        >
                          Open
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canManage && (
                <form onSubmit={handleAttachDocument} className="mt-3 grid gap-2 sm:grid-cols-12">
                  <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-xs text-gray-600 hover:bg-gray-50 sm:col-span-4">
                    <Upload className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                    <span className="truncate">{docFile ? docFile.name : 'Upload file'}</span>
                    <input
                      type="file"
                      className="sr-only"
                      onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  <input
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    placeholder="Label (optional)"
                    className="rounded-lg border border-gray-300 px-3 py-2 text-xs sm:col-span-3"
                  />
                  <input
                    type="url"
                    value={docLink}
                    onChange={(e) => setDocLink(e.target.value)}
                    placeholder="Or paste link…"
                    className="rounded-lg border border-gray-300 px-3 py-2 text-xs sm:col-span-3"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-gray-900 px-3 py-2 text-xs font-medium text-white hover:bg-gray-800 disabled:opacity-50 sm:col-span-2"
                  >
                    Attach
                  </button>
                </form>
              )}
            </div>

            {/* Completion Report */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  <ClipboardCheck className="h-4 w-4 text-blue-600" />
                  Completion report
                </div>
                {canManage && !repOpen && (
                  <button
                    type="button"
                    onClick={() => setRepOpen(true)}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    {detailEvent.completionReport ? 'Update report' : 'Submit report'}
                  </button>
                )}
              </div>

              {repOpen ? (
                <form onSubmit={handleSaveCompletionReport} className="mt-3 space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
                  <div>
                    <label htmlFor="er-summary" className="block text-xs font-medium text-gray-700">Event summary</label>
                    <textarea id="er-summary" required rows={2} value={repSummary} onChange={(e) => setRepSummary(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label htmlFor="er-att" className="block text-xs font-medium text-gray-700">Total attendees</label>
                      <input id="er-att" type="number" min={0} value={repAttendees} onChange={(e) => setRepAttendees(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-mono" />
                    </div>
                    <div>
                      <label htmlFor="er-out" className="block text-xs font-medium text-gray-700">Key outcomes</label>
                      <input id="er-out" value={repOutcomes} onChange={(e) => setRepOutcomes(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="er-lessons" className="block text-xs font-medium text-gray-700">Lessons learned / follow-up</label>
                    <textarea id="er-lessons" rows={2} value={repLessons} onChange={(e) => setRepLessons(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm" />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button type="button" onClick={() => setRepOpen(false)} className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700">Cancel</button>
                    <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50">
                      Save &amp; mark completed
                    </button>
                  </div>
                </form>
              ) : detailEvent.completionReport ? (
                <div className="mt-2.5 space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm">
                  <p className="text-gray-800">{detailEvent.completionReport.summary}</p>
                  <p className="text-xs text-gray-600 tabular-nums">
                    Attendance: <strong className="text-gray-900">{detailEvent.completionReport.attendanceCount}</strong>
                    {' · '}Submitted by {detailEvent.completionReport.submittedByName}
                  </p>
                  {detailEvent.completionReport.outcomes && (
                    <p className="text-xs text-gray-700">
                      <span className="font-medium text-gray-900">Outcomes:</span> {detailEvent.completionReport.outcomes}
                    </p>
                  )}
                  {detailEvent.completionReport.lessonsLearned && (
                    <p className="text-xs text-gray-700">
                      <span className="font-medium text-gray-900">Lessons learned:</span> {detailEvent.completionReport.lessonsLearned}
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-xs text-gray-500">
                  No completion report submitted yet. Once submitted, it automatically feeds into Centralised Reports.
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Create / Edit Event Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit event' : 'Create event'}
        subtitle="Saved once — appears automatically on the Calendar, Dashboard, and operational reports."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="ev-title" className="block text-sm font-medium text-gray-700">Event title</label>
            <input id="ev-title" required maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ev-cat" className="block text-sm font-medium text-gray-700">Category</label>
              <select id="ev-cat" value={category} onChange={(e) => setCategory(e.target.value as CalendarCategory)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {CALENDAR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ev-date" className="block text-sm font-medium text-gray-700">Date</label>
              <input id="ev-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="ev-status" className="block text-sm font-medium text-gray-700">Status</label>
              <select id="ev-status" value={status} onChange={(e) => setStatus(e.target.value as EventStatus)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {EVENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ev-start" className="block text-sm font-medium text-gray-700">Start time</label>
              <input id="ev-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="ev-end" className="block text-sm font-medium text-gray-700">End time</label>
              <input id="ev-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ev-loc" className="block text-sm font-medium text-gray-700">Location</label>
              <input id="ev-loc" maxLength={140} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Studio B" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="ev-rem" className="block text-sm font-medium text-gray-700">Reminder</label>
              <select id="ev-rem" value={reminderMinutes} onChange={(e) => setReminderMinutes(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                <option value={0}>At event time</option>
                <option value={15}>15 minutes before</option>
                <option value={30}>30 minutes before</option>
                <option value={60}>1 hour before</option>
                <option value={1440}>1 day before</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="ev-desc" className="block text-sm font-medium text-gray-700">Description</label>
            <textarea id="ev-desc" rows={2} maxLength={800} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>

          {/* Assign Responsibilities */}
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs font-semibold text-gray-800">Assign responsibilities</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-12">
              <select
                aria-label="Staff member"
                value={assignStaffId}
                onChange={(e) => setAssignStaffId(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5"
              >
                {staff.length === 0 ? (
                  <option value={user.uid}>{user.displayName}</option>
                ) : (
                  staff.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)
                )}
              </select>
              <input
                value={assignRole}
                onChange={(e) => setAssignRole(e.target.value)}
                placeholder="Role (e.g. Logistics, Host)"
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-5"
              />
              <button
                type="button"
                onClick={handleAddAssignment}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-100 sm:col-span-2"
              >
                Add
              </button>
            </div>
            {assignments.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {assignments.map((a, idx) => (
                  <li key={`${a.staffId}_${idx}`} className="flex items-center justify-between rounded bg-white px-3 py-1.5 text-xs border border-gray-200">
                    <span>
                      <strong className="text-gray-900">{a.staffName}</strong> — {a.role}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${a.staffName}`}
                      onClick={() => setAssignments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-gray-400 hover:text-orange-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Saving…' : editing ? 'Save event' : 'Create event'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete event"
        message={`Remove "${confirmDelete?.title}" from the calendar?`}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
        busy={busy}
      />
    </div>
  );
}
