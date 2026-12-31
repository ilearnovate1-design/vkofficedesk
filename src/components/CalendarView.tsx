import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  ExternalLink,
  ListChecks,
  Lock,
  Paperclip,
  Plus,
  Repeat,
  Search,
  Trash2,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  CALENDAR_CATEGORIES,
  EVENT_RECURRENCES,
  EVENT_STATUSES,
  LIMITS,
  TASK_PRIORITIES,
  type CalendarCategory,
  type CalendarEvent,
  type CurrentUserContext,
  type EventAssignment,
  type EventChecklistItem,
  type EventDocument,
  type EventRecurrence,
  type EventStatus,
  type StaffDirectoryEntry,
  type TaskItem,
  type TaskPriority,
} from '../types';
import { formatFriendlyFirebaseError, uploadOfficeFile } from '../lib/firebase';
import {
  cloneNextRecurringEvent,
  createTask,
  deleteCalendarEvent,
  saveCalendarEvent,
  saveEventCompletionReport,
  updateEventChecklist,
  updateEventDocuments,
  updateEventStatus,
} from '../lib/workspaceData';
import {
  daysUntil,
  formatMonthYear,
  formatShortDate,
  getMonthGridDays,
  getWeekDays,
  isOverdue,
  offsetDateISO,
  reminderLabel,
  todayISO,
} from '../lib/dateUtils';
import {
  buildEventIcs,
  buildEventsCsv,
  eventChecklistProgress,
  eventSpansDate,
  findLocationConflicts,
  getEventDayPosition,
  getEventEndDate,
  getNextEventSpan,
  sanitizeEventChecklist,
} from '../lib/calendarUtils';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface CalendarViewProps {
  user: CurrentUserContext;
  events: CalendarEvent[];
  tasks: TaskItem[];
  staff: StaffDirectoryEntry[];
  onPreviewMutate?: (updater: (prev: CalendarEvent[]) => CalendarEvent[]) => void;
  onPreviewTaskAdd?: (task: TaskItem) => void;
  onOpenTasks: () => void;
  onRefresh: () => void;
}

type ViewMode = 'month' | 'week' | 'agenda';
type ScopeMode = 'all' | 'mine';

function eventAccentClass(category: CalendarCategory): string {
  if (category === 'Deadline') return 'text-orange-700';
  if (category === 'Programme') return 'text-amber-800';
  if (category === 'Office Event') return 'text-gray-700';
  return 'text-blue-700';
}

function eventStatusClass(status?: EventStatus): string {
  if (status === 'Completed') return 'text-blue-700';
  if (status === 'Cancelled') return 'text-orange-700';
  return 'text-gray-700';
}

export function CalendarView({
  user,
  events,
  tasks,
  staff,
  onPreviewMutate,
  onPreviewTaskAdd,
  onOpenTasks,
  onRefresh,
}: CalendarViewProps) {
  const { showToast } = useToast();
  const canManage = user.role === 'Admin' || user.role === 'Management';
  const today = todayISO();

  const [mode, setMode] = useState<ViewMode>('month');
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(today);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CalendarCategory | 'All'>('All');
  const [statusFilter, setStatusFilter] = useState<EventStatus | 'All'>('All');
  const [scopeMode, setScopeMode] = useState<ScopeMode>('all');
  const [showTaskDeadlines, setShowTaskDeadlines] = useState(true);

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CalendarEvent | null>(null);
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CalendarEvent | null>(null);
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Create / Edit Event Form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CalendarCategory>('Programme');
  const [date, setDate] = useState(today);
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('09:30');
  const [endTime, setEndTime] = useState('11:00');
  const [location, setLocation] = useState('');
  const [meetingLink, setMeetingLink] = useState('');
  const [description, setDescription] = useState('');
  const [reminderMinutes, setReminderMinutes] = useState(60);
  const [accessLevel, setAccessLevel] = useState<'all' | 'management'>('all');
  const [status, setStatus] = useState<EventStatus>('Scheduled');
  const [recurrence, setRecurrence] = useState<EventRecurrence>('None');
  const [expectedAttendees, setExpectedAttendees] = useState('');
  const [assignments, setAssignments] = useState<EventAssignment[]>([]);
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignRole, setAssignRole] = useState('');
  const [formChecklist, setFormChecklist] = useState<EventChecklistItem[]>([]);
  const [newChecklistTitle, setNewChecklistTitle] = useState('');

  // Event Detail: checklist, documents, completion report
  const [detailNewCheck, setDetailNewCheck] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docLink, setDocLink] = useState('');
  const [docName, setDocName] = useState('');
  const [repOpen, setRepOpen] = useState(false);
  const [repSummary, setRepSummary] = useState('');
  const [repAttendees, setRepAttendees] = useState(0);
  const [repOutcomes, setRepOutcomes] = useState('');
  const [repLessons, setRepLessons] = useState('');

  // Follow-up Task modal state
  const [fuTitle, setFuTitle] = useState('');
  const [fuAssigneeId, setFuAssigneeId] = useState('');
  const [fuPriority, setFuPriority] = useState<TaskPriority>('Medium');
  const [fuDeadline, setFuDeadline] = useState(offsetDateISO(3));
  const [fuDesc, setFuDesc] = useState('');

  // Filtered events
  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (categoryFilter !== 'All' && e.category !== categoryFilter) return false;
      if (statusFilter !== 'All' && (e.status || 'Scheduled') !== statusFilter) return false;
      if (scopeMode === 'mine') {
        const isAssigned = (e.assignments || []).some((a) => a.staffId === user.uid);
        if (!isAssigned && e.createdBy !== user.uid) return false;
      }
      if (q) {
        const staffText = (e.assignments || []).map((a) => `${a.staffName} ${a.role}`).join(' ');
        return (
          e.title.toLowerCase().includes(q) ||
          (e.location || '').toLowerCase().includes(q) ||
          (e.description || '').toLowerCase().includes(q) ||
          staffText.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [events, categoryFilter, statusFilter, scopeMode, user.uid, search]);

  const openTasksForOverlay = useMemo(() => {
    if (!showTaskDeadlines) return [];
    const base = canManage ? tasks : tasks.filter((t) => t.assigneeId === user.uid);
    return base.filter((t) => t.status !== 'Completed');
  }, [tasks, showTaskDeadlines, canManage, user.uid]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    openTasksForOverlay.forEach((t) => {
      const list = map.get(t.deadline) || [];
      list.push(t);
      map.set(t.deadline, list);
    });
    return map;
  }, [openTasksForOverlay]);

  // KPI metrics across all visible events
  const kpis = useMemo(() => {
    const upcoming7 = events.filter((e) => {
      if (e.status === 'Cancelled' || e.status === 'Completed') return false;
      const end = getEventEndDate(e);
      const d = daysUntil(e.date);
      return (d >= 0 && d <= 7) || (e.date <= today && end >= today);
    }).length;

    const yearMonth = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`;
    const thisMonth = events.filter((e) => e.date.startsWith(yearMonth) && e.status !== 'Cancelled').length;

    const completed = events.filter((e) => e.status === 'Completed' || Boolean(e.completionReport));
    const reported = completed.filter((e) => Boolean(e.completionReport));
    const totalAttendees = reported.reduce(
      (sum, e) => sum + (e.completionReport?.attendanceCount || 0),
      0,
    );

    return {
      upcoming7,
      thisMonth,
      completedCount: completed.length,
      reportedCount: reported.length,
      totalAttendees,
    };
  }, [events, cursor, today]);

  const reminders = useMemo(() => {
    return events
      .filter((e) => {
        if (e.status === 'Cancelled' || e.status === 'Completed') return false;
        const end = getEventEndDate(e);
        const diff = daysUntil(e.date);
        return (diff >= 0 && diff <= 7) || (e.date <= today && end >= today);
      })
      .sort((a, b) => (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')))
      .slice(0, 4);
  }, [events, today]);

  // Real-time room/time conflict check inside Create/Edit modal
  const conflicts = useMemo(() => {
    if (!modalOpen || status === 'Cancelled') return [];
    return findLocationConflicts(
      { id: editing?.id, date, endDate: endDate || undefined, startTime, endTime, location },
      events,
    );
  }, [modalOpen, status, editing?.id, date, endDate, startTime, endTime, location, events]);

  const monthCells = getMonthGridDays(cursor.getFullYear(), cursor.getMonth());
  const weekDays = getWeekDays(cursor);

  const getEventsForDate = (iso: string) =>
    filteredEvents
      .filter((evt) => eventSpansDate(evt, iso))
      .sort((a, b) => (a.startTime || '').localeCompare(b.startTime || ''));

  const selectedDayEvents = getEventsForDate(selectedDate);
  const selectedDayTasks = tasksByDate.get(selectedDate) || [];

  const agendaEvents = useMemo(
    () =>
      [...filteredEvents].sort((a, b) =>
        (a.date + (a.startTime || '')).localeCompare(b.date + (b.startTime || '')),
      ),
    [filteredEvents],
  );

  const activeFilterCount =
    (search.trim() ? 1 : 0) +
    (categoryFilter !== 'All' ? 1 : 0) +
    (statusFilter !== 'All' ? 1 : 0) +
    (scopeMode === 'mine' ? 1 : 0);

  const resetFilters = () => {
    setSearch('');
    setCategoryFilter('All');
    setStatusFilter('All');
    setScopeMode('all');
  };

  const shiftPeriod = (dir: -1 | 1) => {
    const next = new Date(cursor);
    if (mode === 'week') next.setDate(next.getDate() + dir * 7);
    else next.setMonth(next.getMonth() + dir);
    setCursor(next);
  };

  const openAdd = (presetDate?: string) => {
    setEditing(null);
    setTitle('');
    setCategory('Programme');
    setDate(presetDate || selectedDate);
    setEndDate('');
    setStartTime('09:30');
    setEndTime('11:00');
    setLocation('');
    setMeetingLink('');
    setDescription('');
    setReminderMinutes(60);
    setAccessLevel('all');
    setStatus('Scheduled');
    setRecurrence('None');
    setExpectedAttendees('');
    setAssignments([]);
    setAssignStaffId(staff[0]?.uid || user.uid);
    setAssignRole('');
    setFormChecklist([]);
    setNewChecklistTitle('');
    setModalOpen(true);
  };

  const openEdit = (evt: CalendarEvent) => {
    setEditing(evt);
    setTitle(evt.title);
    setCategory(evt.category);
    setDate(evt.date);
    setEndDate(evt.endDate && evt.endDate !== evt.date ? evt.endDate : '');
    setStartTime(evt.startTime || '');
    setEndTime(evt.endTime || '');
    setLocation(evt.location || '');
    setMeetingLink(evt.meetingLink || '');
    setDescription(evt.description || '');
    setReminderMinutes(evt.reminderMinutes);
    setAccessLevel(evt.accessLevel);
    setStatus(evt.status || 'Scheduled');
    setRecurrence(evt.recurrence || 'None');
    setExpectedAttendees(
      typeof evt.expectedAttendees === 'number' ? String(evt.expectedAttendees) : '',
    );
    setAssignments(evt.assignments ? [...evt.assignments] : []);
    setAssignStaffId(staff[0]?.uid || user.uid);
    setAssignRole('');
    setFormChecklist(evt.eventChecklist ? evt.eventChecklist.map((c) => ({ ...c })) : []);
    setNewChecklistTitle('');
    setDetailEvent(null);
    setModalOpen(true);
  };

  const openDetail = (evt: CalendarEvent) => {
    setDetailEvent(evt);
    setDetailNewCheck('');
    setDocFile(null);
    setDocLink('');
    setDocName('');
    setRepOpen(false);
    setRepSummary(evt.completionReport?.summary || '');
    setRepAttendees(evt.completionReport?.attendanceCount ?? evt.expectedAttendees ?? 0);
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

  const handleAddFormChecklist = () => {
    const clean = newChecklistTitle.trim();
    if (!clean) return;
    if (formChecklist.length >= LIMITS.maxEventChecklist) {
      showToast(`Maximum ${LIMITS.maxEventChecklist} prep items per event.`, 'error');
      return;
    }
    setFormChecklist((prev) => [
      ...prev,
      { id: `ec_${Date.now()}_${prev.length}`, title: clean.slice(0, LIMITS.eventChecklistTitle), done: false },
    ]);
    setNewChecklistTitle('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const cleanEnd = endDate && endDate >= date ? endDate : '';
    const parsedExpected =
      expectedAttendees.trim() !== '' && !Number.isNaN(Number(expectedAttendees))
        ? Math.max(0, Math.min(100000, Math.round(Number(expectedAttendees))))
        : undefined;
    const cleanChecklist = sanitizeEventChecklist(formChecklist);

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
                    endDate: cleanEnd,
                    startTime,
                    endTime,
                    location: location.trim(),
                    meetingLink: meetingLink.trim(),
                    description: description.trim(),
                    reminderMinutes,
                    accessLevel,
                    status,
                    recurrence,
                    expectedAttendees: parsedExpected,
                    eventChecklist: cleanChecklist,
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
              endDate: cleanEnd,
              startTime,
              endTime,
              location: location.trim(),
              meetingLink: meetingLink.trim(),
              description: description.trim(),
              reminderMinutes,
              accessLevel,
              status,
              recurrence,
              expectedAttendees: parsedExpected,
              eventChecklist: cleanChecklist,
              assignments,
              documents: [],
              createdBy: user.uid,
              createdByName: user.displayName,
              isSample: true,
            },
          ]);
          showToast('Event created and synced to calendar (sample preview).');
        }
      } else {
        await saveCalendarEvent(user, {
          id: editing?.id,
          title,
          category,
          date,
          endDate: cleanEnd,
          startTime,
          endTime,
          location,
          meetingLink,
          description,
          reminderMinutes,
          accessLevel,
          status,
          recurrence,
          expectedAttendees: parsedExpected,
          eventChecklist: cleanChecklist,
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

  const handleQuickStatusChange = async (evt: CalendarEvent, nextStatus: EventStatus) => {
    if ((evt.status || 'Scheduled') === nextStatus) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((ev) => (ev.id === evt.id ? { ...ev, status: nextStatus } : ev)),
        );
        setDetailEvent((prev) => (prev?.id === evt.id ? { ...prev, status: nextStatus } : prev));
        showToast(`Event marked ${nextStatus} (sample preview).`);
      } else {
        await updateEventStatus(user, evt.id, evt.title, nextStatus);
        setDetailEvent((prev) => (prev?.id === evt.id ? { ...prev, status: nextStatus } : prev));
        showToast(`Event marked ${nextStatus}.`);
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const persistEventChecklist = async (evt: CalendarEvent, nextList: EventChecklistItem[]) => {
    const clean = sanitizeEventChecklist(nextList);
    if (user.isPreviewMode && onPreviewMutate) {
      onPreviewMutate((prev) =>
        prev.map((ev) => (ev.id === evt.id ? { ...ev, eventChecklist: clean } : ev)),
      );
      setDetailEvent((prev) => (prev?.id === evt.id ? { ...prev, eventChecklist: clean } : prev));
      return;
    }
    try {
      await updateEventChecklist(user, evt.id, evt.title, clean);
      setDetailEvent((prev) => (prev?.id === evt.id ? { ...prev, eventChecklist: clean } : prev));
      onRefresh();
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    }
  };

  const handleToggleChecklistItem = async (itemId: string) => {
    if (!detailEvent || !canManage) return;
    const next = (detailEvent.eventChecklist || []).map((i) =>
      i.id === itemId ? { ...i, done: !i.done } : i,
    );
    await persistEventChecklist(detailEvent, next);
  };

  const handleAddDetailChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailEvent || !canManage) return;
    const clean = detailNewCheck.trim();
    if (!clean) return;
    const current = detailEvent.eventChecklist || [];
    if (current.length >= LIMITS.maxEventChecklist) {
      showToast(`Maximum ${LIMITS.maxEventChecklist} prep items per event.`, 'error');
      return;
    }
    setDetailNewCheck('');
    await persistEventChecklist(detailEvent, [
      ...current,
      { id: `ec_${Date.now()}_${current.length}`, title: clean.slice(0, LIMITS.eventChecklistTitle), done: false },
    ]);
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

  const handleRemoveDocument = async (idx: number) => {
    if (!detailEvent || !canManage) return;
    const nextDocs = (detailEvent.documents || []).filter((_, i) => i !== idx);
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((ev) => (ev.id === detailEvent.id ? { ...ev, documents: nextDocs } : ev)),
        );
        setDetailEvent({ ...detailEvent, documents: nextDocs });
        showToast('Document removed (sample preview).');
      } else {
        await updateEventDocuments(user, detailEvent.id, detailEvent.title, nextDocs);
        setDetailEvent({ ...detailEvent, documents: nextDocs });
        showToast('Document removed.');
        onRefresh();
      }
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

  const handleCloneNextOccurrence = async (evt: CalendarEvent) => {
    if (!evt.recurrence || evt.recurrence === 'None') return;
    setBusy(true);
    try {
      const { nextStart, nextEnd } = getNextEventSpan(evt.date, evt.endDate, evt.recurrence);
      if (user.isPreviewMode && onPreviewMutate) {
        const cloned: CalendarEvent = {
          ...evt,
          id: `evt_${Date.now()}`,
          date: nextStart,
          endDate: nextEnd,
          status: 'Scheduled',
          documents: [],
          completionReport: undefined,
          eventChecklist: (evt.eventChecklist || []).map((c, idx) => ({
            id: `ec_next_${Date.now()}_${idx}`,
            title: c.title,
            done: false,
          })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        onPreviewMutate((prev) => [...prev, cloned]);
        showToast(`Next occurrence scheduled for ${formatShortDate(nextStart)} (preview).`);
      } else {
        await cloneNextRecurringEvent(user, evt);
        showToast(`Next occurrence scheduled for ${formatShortDate(nextStart)}.`);
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const openFollowUpModal = (evt: CalendarEvent) => {
    setFuTitle(`Follow-up: ${evt.title}`.slice(0, LIMITS.taskTitle));
    setFuAssigneeId(evt.assignments?.[0]?.staffId || staff[0]?.uid || user.uid);
    setFuPriority('Medium');
    setFuDeadline(offsetDateISO(3));
    setFuDesc(
      evt.completionReport?.lessonsLearned
        ? `From event report: ${evt.completionReport.lessonsLearned}`
        : `Action item from ${evt.title} (${formatShortDate(evt.date)}).`,
    );
    setFollowUpOpen(true);
  };

  const handleCreateFollowUpTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fuTitle.trim()) return;
    const target = staff.find((s) => s.uid === fuAssigneeId);
    const resolvedAssigneeId = target?.uid || user.uid;
    const resolvedAssigneeName = target?.displayName || user.displayName;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewTaskAdd) {
        onPreviewTaskAdd({
          id: `preview_task_${Date.now()}`,
          title: fuTitle.trim(),
          description: fuDesc.trim(),
          deliverables: detailEvent ? `Linked to calendar event: ${detailEvent.title}` : '',
          assigneeId: resolvedAssigneeId,
          assigneeName: resolvedAssigneeName,
          createdBy: user.uid,
          createdByName: user.displayName,
          category: detailEvent?.category === 'Programme' ? 'Programmes' : 'Operations',
          priority: fuPriority,
          status: 'Pending',
          deadline: fuDeadline,
          recurrence: 'None',
          isSample: true,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        showToast('Follow-up task added to Tasks (sample preview).');
      } else {
        await createTask(user, {
          title: fuTitle,
          description: fuDesc,
          deliverables: detailEvent ? `Linked to calendar event: ${detailEvent.title}` : '',
          assigneeId: resolvedAssigneeId,
          assigneeName: resolvedAssigneeName,
          category: detailEvent?.category === 'Programme' ? 'Programmes' : 'Operations',
          priority: fuPriority,
          deadline: fuDeadline,
        });
        showToast('Follow-up task created and assigned.');
        onRefresh();
      }
      setFollowUpOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadIcs = (evt: CalendarEvent) => {
    const ics = buildEventIcs(evt);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${evt.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'event'}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Calendar invite (.ics) downloaded.');
  };

  const handleExportCsv = () => {
    if (agendaEvents.length === 0) {
      showToast('No events to export.', 'error');
      return;
    }
    const csv = buildEventsCsv(agendaEvents);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vk-events-${today}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${agendaEvents.length} events to CSV.`);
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

  const formatDateRangeLabel = (evt: CalendarEvent) => {
    const end = getEventEndDate(evt);
    if (end === evt.date) return formatShortDate(evt.date);
    return `${formatShortDate(evt.date)} – ${formatShortDate(end)}`;
  };

  return (
    <div className="space-y-5">
      {/* Flat KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Upcoming (7 days)</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
            {kpis.upcoming7}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Active scheduled</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">In {cursor.toLocaleDateString('en-GB', { month: 'long' })}</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-amber-800 tabular-nums">
            {kpis.thisMonth}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Non-cancelled events</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Completed &amp; reported</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {kpis.reportedCount}/{kpis.completedCount}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Post-event reports filed</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Total attendees</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
            {kpis.totalAttendees}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">From completion reports</p>
        </div>
      </div>

      {/* Upcoming Reminders Strip */}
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
                  {r.date === today ? 'Today' : formatDateRangeLabel(r)}
                  {r.startTime ? ` ${r.startTime}` : ''} · {reminderLabel(r.reminderMinutes)}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Primary Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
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

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-gray-200/70 p-1">
            {([
              ['month', 'Month'],
              ['week', 'Week'],
              ['agenda', 'Agenda'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setMode(val)}
                className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  mode === val ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>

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

      {/* Filters Row */}
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search events, venue, staff…"
              aria-label="Search events"
              className="w-full rounded-lg border border-gray-200 bg-white py-1.5 pl-8 pr-3 text-xs text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="inline-flex rounded-lg bg-gray-200/70 p-0.5">
            {([
              ['all', 'All events'],
              ['mine', 'My responsibilities'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setScopeMode(val)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  scopeMode === val ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as CalendarCategory | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700"
          >
            <option value="All">All categories</option>
            {CALENDAR_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as EventStatus | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700"
          >
            <option value="All">All statuses</option>
            {EVENT_STATUSES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 select-none">
            <input
              type="checkbox"
              checked={showTaskDeadlines}
              onChange={(e) => setShowTaskDeadlines(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-gray-300 text-blue-600"
            />
            Show task deadlines
          </label>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
            >
              Reset ({activeFilterCount})
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area: Month / Week / Agenda */}
      {mode === 'agenda' ? (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          {agendaEvents.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-gray-900">No events match your filters</p>
              <p className="mt-1 text-sm text-gray-500">
                Try clearing a filter or create a new event for the hub calendar.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                  <tr>
                    <th className="px-5 py-3">Date &amp; Time</th>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Prep</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Turnout</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {agendaEvents.map((evt) => {
                    const prog = eventChecklistProgress(evt.eventChecklist);
                    const actual = evt.completionReport?.attendanceCount;
                    const expected = evt.expectedAttendees;
                    return (
                      <tr
                        key={evt.id}
                        onClick={() => openDetail(evt)}
                        className="cursor-pointer transition-colors hover:bg-gray-50"
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <p className="font-mono text-xs font-medium text-gray-900 tabular-nums">
                            {formatDateRangeLabel(evt)}
                          </p>
                          {evt.startTime && (
                            <p className="font-mono text-[11px] text-gray-500 tabular-nums">
                              {evt.startTime}{evt.endTime ? `–${evt.endTime}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className={`font-medium ${evt.status === 'Cancelled' ? 'line-through text-gray-400' : 'text-gray-900'}`}>
                            {evt.title}
                            {evt.accessLevel === 'management' && (
                              <Lock className="ml-1.5 inline h-3 w-3 text-orange-600" />
                            )}
                          </p>
                          <p className="mt-0.5 text-xs text-gray-500">
                            <span className={eventAccentClass(evt.category)}>{evt.category}</span>
                            {evt.recurrence && evt.recurrence !== 'None' ? ` · ${evt.recurrence}` : ''}
                            {(evt.assignments?.length || 0) > 0 ? ` · ${evt.assignments!.length} assigned` : ''}
                            {(evt.documents?.length || 0) > 0 ? ` · ${evt.documents!.length} docs` : ''}
                            {evt.isSample ? ' · Sample' : ''}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-gray-600 whitespace-nowrap">
                          {evt.location || (evt.meetingLink ? 'Virtual' : '—')}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {prog.total === 0 ? (
                            <span className="text-xs text-gray-400">—</span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-12 overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className={`h-full rounded-full ${prog.pct === 100 ? 'bg-blue-600' : 'bg-amber-500'}`}
                                  style={{ width: `${prog.pct}%` }}
                                />
                              </div>
                              <span className="font-mono text-xs text-gray-600 tabular-nums">
                                {prog.done}/{prog.total}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className={`px-4 py-3.5 text-xs font-medium whitespace-nowrap ${eventStatusClass(evt.status)}`}>
                          {evt.status || 'Scheduled'}
                        </td>
                        <td className="px-5 py-3.5 text-right font-mono text-xs text-gray-700 tabular-nums whitespace-nowrap">
                          {typeof actual === 'number'
                            ? `${actual}${typeof expected === 'number' && expected > 0 ? `/${expected}` : ''}`
                            : typeof expected === 'number' && expected > 0
                              ? `Exp ${expected}`
                              : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Month / Week Grid + Selected Day Panel */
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
                    const dayEvents = getEventsForDate(cell.dateISO);
                    const dayTasks = tasksByDate.get(cell.dateISO) || [];
                    const isToday = cell.dateISO === today;
                    const isSelected = cell.dateISO === selectedDate;
                    const combinedCount = dayEvents.length + dayTasks.length;
                    return (
                      <button
                        key={cell.dateISO}
                        type="button"
                        onClick={() => setSelectedDate(cell.dateISO)}
                        className={`min-h-[82px] p-1.5 text-left transition-colors sm:min-h-[96px] sm:p-2 ${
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
                          {dayEvents.slice(0, 2).map((evt) => {
                            const pos = getEventDayPosition(evt, cell.dateISO);
                            return (
                              <p
                                key={evt.id}
                                className={`truncate text-[11px] font-medium ${eventAccentClass(evt.category)} ${evt.status === 'Cancelled' ? 'line-through opacity-50' : ''}`}
                              >
                                {pos && pos.day > 1 ? `↳ ${evt.title}` : evt.title}
                              </p>
                            );
                          })}
                          {dayEvents.length < 2 &&
                            dayTasks.slice(0, 2 - dayEvents.length).map((t) => (
                              <p
                                key={t.id}
                                className={`truncate text-[11px] ${isOverdue(t.deadline, t.status) ? 'font-medium text-orange-700' : 'text-gray-500'}`}
                              >
                                • {t.title}
                              </p>
                            ))}
                          {combinedCount > 2 && (
                            <p className="text-[10px] text-gray-500 tabular-nums">
                              +{combinedCount - 2} more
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
                  const dayEvents = getEventsForDate(day.dateISO);
                  const dayTasks = tasksByDate.get(day.dateISO) || [];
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
                        {dayEvents.length === 0 && dayTasks.length === 0 ? (
                          <p className="text-xs text-gray-400">No events or deadlines</p>
                        ) : (
                          <>
                            {dayEvents.map((evt) => {
                              const pos = getEventDayPosition(evt, day.dateISO);
                              return (
                                <button
                                  key={evt.id}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openDetail(evt);
                                  }}
                                  className="block text-left text-sm hover:underline"
                                >
                                  <span className={`font-medium ${evt.status === 'Cancelled' ? 'line-through text-gray-400' : 'text-gray-900'}`}>
                                    {evt.title}
                                  </span>
                                  {pos && (
                                    <span className="ml-1.5 font-mono text-[11px] text-gray-500 tabular-nums">
                                      (Day {pos.day}/{pos.total})
                                    </span>
                                  )}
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
                              );
                            })}
                            {dayTasks.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenTasks();
                                }}
                                className="block text-left text-xs text-gray-600 hover:underline"
                              >
                                <span className={isOverdue(t.deadline, t.status) ? 'font-medium text-orange-700' : ''}>
                                  Task due: {t.title}
                                </span>{' '}
                                <span className="text-gray-400">({t.assigneeName})</span>
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Date Agenda Sidebar */}
          <aside className="rounded-xl border border-gray-200 bg-white lg:col-span-4">
            <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3.5">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">
                  {selectedDate === today ? 'Today' : formatShortDate(selectedDate)}
                </h3>
                <p className="text-xs text-gray-500 tabular-nums">
                  {selectedDayEvents.length} events
                  {selectedDayTasks.length > 0 ? ` · ${selectedDayTasks.length} task deadlines` : ''}
                </p>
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
              {selectedDayEvents.length === 0 && selectedDayTasks.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-gray-500">
                  Nothing scheduled for this day.
                </p>
              ) : (
                <>
                  {selectedDayEvents.map((evt) => {
                    const prog = eventChecklistProgress(evt.eventChecklist);
                    const pos = getEventDayPosition(evt, selectedDate);
                    return (
                      <button
                        key={evt.id}
                        type="button"
                        onClick={() => openDetail(evt)}
                        className="block w-full space-y-1.5 px-5 py-4 text-left transition-colors hover:bg-gray-50"
                      >
                        <p className={`text-sm font-semibold ${evt.status === 'Cancelled' ? 'line-through text-gray-400' : 'text-gray-900'}`}>
                          {evt.title}
                          {evt.accessLevel === 'management' && (
                            <Lock className="ml-1.5 inline h-3 w-3 text-orange-600" />
                          )}
                        </p>
                        <p className="text-xs text-gray-600">
                          <span className={eventAccentClass(evt.category)}>{evt.category}</span>
                          {pos ? ` · Day ${pos.day}/${pos.total}` : ''}
                          {evt.status && evt.status !== 'Scheduled' ? ` · ${evt.status}` : ''}
                          {evt.startTime ? ` · ${evt.startTime}` : ''}
                          {evt.isSample ? ' · Sample' : ''}
                        </p>
                        <p className="text-xs text-gray-500 tabular-nums">
                          {(evt.assignments?.length || 0)} assigned
                          {(evt.documents?.length || 0) > 0 ? ` · ${evt.documents!.length} docs` : ''}
                          {prog.total > 0 ? ` · ${prog.done}/${prog.total} prep` : ''}
                          {evt.completionReport ? ' · Report filed' : ''}
                        </p>
                      </button>
                    );
                  })}

                  {selectedDayTasks.length > 0 && (
                    <div className="bg-gray-50/70 px-5 py-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                        Task deadlines
                      </p>
                      <ul className="mt-2 space-y-1.5">
                        {selectedDayTasks.map((t) => (
                          <li key={t.id}>
                            <button
                              type="button"
                              onClick={onOpenTasks}
                              className="w-full text-left text-xs hover:underline"
                            >
                              <span className={`font-medium ${isOverdue(t.deadline, t.status) ? 'text-orange-700' : 'text-gray-800'}`}>
                                {t.title}
                              </span>
                              <span className="block text-gray-500">
                                {t.assigneeName} · {t.status} · {t.priority}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Event Detail Workspace Modal */}
      <Modal
        open={Boolean(detailEvent)}
        onClose={() => setDetailEvent(null)}
        title={detailEvent?.title || ''}
        subtitle={
          detailEvent
            ? `${detailEvent.category} · ${formatDateRangeLabel(detailEvent)}${detailEvent.startTime ? ` ${detailEvent.startTime}` : ''}${detailEvent.endTime ? `–${detailEvent.endTime}` : ''}${detailEvent.location ? ` · ${detailEvent.location}` : ''}`
            : ''
        }
        size="lg"
      >
        {detailEvent && (
          <div className="space-y-5">
            {/* Top Status & Quick Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-3 text-xs text-gray-600">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {canManage ? (
                  <select
                    aria-label="Event status"
                    disabled={busy}
                    value={detailEvent.status || 'Scheduled'}
                    onChange={(e) => handleQuickStatusChange(detailEvent, e.target.value as EventStatus)}
                    className={`rounded border border-gray-200 bg-white px-2 py-1 text-xs font-semibold ${eventStatusClass(detailEvent.status)}`}
                  >
                    {EVENT_STATUSES.map((s) => (
                      <option key={s} value={s} className="text-gray-900">
                        {s}
                      </option>
                    ))}
                  </select>
                ) : (
                  <strong className={eventStatusClass(detailEvent.status)}>
                    {detailEvent.status || 'Scheduled'}
                  </strong>
                )}
                <span>Reminder: {reminderLabel(detailEvent.reminderMinutes)}</span>
                {detailEvent.recurrence && detailEvent.recurrence !== 'None' && (
                  <span className="inline-flex items-center gap-1 text-blue-700">
                    <Repeat className="h-3 w-3" />
                    {detailEvent.recurrence}
                  </span>
                )}
                {detailEvent.accessLevel === 'management' && (
                  <span className="inline-flex items-center gap-1 text-orange-700">
                    <Lock className="h-3 w-3" />
                    Management only
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => handleDownloadIcs(detailEvent)}
                  className="inline-flex items-center gap-1 font-medium text-gray-700 hover:text-gray-900"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  Add to calendar (.ics)
                </button>
                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEdit(detailEvent)}
                      className="font-medium text-blue-600 hover:text-blue-700"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(detailEvent)}
                      className="inline-flex items-center gap-1 font-medium text-orange-700 hover:text-orange-800"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </>
                )}
              </div>
            </div>

            {detailEvent.meetingLink && (
              <a
                href={detailEvent.meetingLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100/70"
              >
                <Video className="h-3.5 w-3.5" />
                Join virtual meeting
                <ExternalLink className="h-3 w-3" />
              </a>
            )}

            {detailEvent.description && (
              <p className="text-sm leading-relaxed text-gray-700">{detailEvent.description}</p>
            )}

            {/* Recurring Next Occurrence Trigger */}
            {detailEvent.recurrence && detailEvent.recurrence !== 'None' && canManage && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5">
                <p className="text-xs text-blue-900">
                  Recurring ({detailEvent.recurrence.toLowerCase()}) event. Next occurrence would start{' '}
                  <span className="font-mono font-semibold tabular-nums">
                    {formatShortDate(getNextEventSpan(detailEvent.date, detailEvent.endDate, detailEvent.recurrence).nextStart)}
                  </span>
                  .
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleCloneNextOccurrence(detailEvent)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Repeat className="h-3.5 w-3.5" />
                  Schedule next
                </button>
              </div>
            )}

            {/* Pre-event Preparation Checklist */}
            <div className="border-t border-gray-200 pt-4">
              {(() => {
                const prog = eventChecklistProgress(detailEvent.eventChecklist);
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                        <ListChecks className="h-4 w-4 text-gray-500" />
                        Pre-event checklist
                      </div>
                      {prog.total > 0 && (
                        <span className="font-mono text-xs text-gray-500 tabular-nums">
                          {prog.done}/{prog.total} ready ({prog.pct}%)
                        </span>
                      )}
                    </div>
                    {prog.total > 0 && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                        <div
                          className={`h-full rounded-full transition-all ${prog.pct === 100 ? 'bg-blue-600' : 'bg-amber-500'}`}
                          style={{ width: `${prog.pct}%` }}
                        />
                      </div>
                    )}
                  </>
                );
              })()}

              {(detailEvent.eventChecklist || []).length === 0 ? (
                <p className="mt-2 text-xs text-gray-500">No preparation items added yet.</p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {(detailEvent.eventChecklist || []).map((item) => (
                    <li key={item.id} className="text-sm">
                      <label className={`flex items-center gap-2.5 ${canManage ? 'cursor-pointer' : 'opacity-80'}`}>
                        <input
                          type="checkbox"
                          checked={item.done}
                          disabled={!canManage}
                          onChange={() => handleToggleChecklistItem(item.id)}
                          className="h-4 w-4 rounded border-gray-300 text-blue-600"
                        />
                        <span className={item.done ? 'text-gray-400 line-through' : 'text-gray-800'}>
                          {item.title}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              {canManage && (detailEvent.eventChecklist || []).length < LIMITS.maxEventChecklist && (
                <form onSubmit={handleAddDetailChecklist} className="mt-3 flex gap-2">
                  <input
                    value={detailNewCheck}
                    maxLength={LIMITS.eventChecklistTitle}
                    onChange={(e) => setDetailNewCheck(e.target.value)}
                    placeholder="Add a prep item (e.g. Test microphones)…"
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-xs focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!detailNewCheck.trim()}
                    className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                  >
                    Add
                  </button>
                </form>
              )}
            </div>

            {/* Assigned Responsibilities */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-gray-900">
                  <Users className="h-4 w-4 text-gray-500" />
                  Assigned responsibilities
                </div>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openFollowUpModal(detailEvent)}
                    className="text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    + Create follow-up task
                  </button>
                )}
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
                      <div className="ml-3 flex shrink-0 items-center gap-3">
                        {d.url && (
                          <a
                            href={d.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                          >
                            Open
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDocument(idx)}
                            aria-label={`Remove ${d.name}`}
                            className="text-gray-400 hover:text-orange-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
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

            {/* Completion Report with Turnout Comparison */}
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
                      <label htmlFor="er-att" className="block text-xs font-medium text-gray-700">
                        Total attendees
                        {typeof detailEvent.expectedAttendees === 'number' && detailEvent.expectedAttendees > 0
                          ? ` (expected ${detailEvent.expectedAttendees})`
                          : ''}
                      </label>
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
                    {typeof detailEvent.expectedAttendees === 'number' && detailEvent.expectedAttendees > 0 && (
                      <>
                        {' / '}{detailEvent.expectedAttendees} expected (
                        {Math.round((detailEvent.completionReport.attendanceCount / detailEvent.expectedAttendees) * 100)}% turnout)
                      </>
                    )}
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
          {conflicts.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-orange-200 bg-orange-50/80 px-3.5 py-2.5 text-xs text-orange-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-700" />
              <div>
                <p className="font-semibold">Schedule conflict detected in {location}</p>
                <p className="mt-0.5">
                  Overlaps with: {conflicts.map((c) => `${c.title} (${formatShortDate(c.date)}${c.startTime ? ` ${c.startTime}` : ''})`).join(', ')}
                </p>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="ev-title" className="block text-sm font-medium text-gray-700">Event title</label>
            <input id="ev-title" required maxLength={LIMITS.eventTitle} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ev-cat" className="block text-sm font-medium text-gray-700">Category</label>
              <select id="ev-cat" value={category} onChange={(e) => setCategory(e.target.value as CalendarCategory)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {CALENDAR_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ev-status" className="block text-sm font-medium text-gray-700">Status</label>
              <select id="ev-status" value={status} onChange={(e) => setStatus(e.target.value as EventStatus)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {EVENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ev-access" className="block text-sm font-medium text-gray-700">Visibility</label>
              <select id="ev-access" value={accessLevel} onChange={(e) => setAccessLevel(e.target.value as 'all' | 'management')} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                <option value="all">All staff</option>
                <option value="management">Management &amp; Admin only</option>
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label htmlFor="ev-date" className="block text-sm font-medium text-gray-700">Start date</label>
              <input id="ev-date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="ev-enddate" className="block text-sm font-medium text-gray-700">End date</label>
              <input id="ev-enddate" type="date" min={date} value={endDate} onChange={(e) => setEndDate(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="ev-start" className="block text-sm font-medium text-gray-700">Start time</label>
              <input id="ev-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label htmlFor="ev-end" className="block text-sm font-medium text-gray-700">End time</label>
              <input id="ev-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="ev-loc" className="block text-sm font-medium text-gray-700">Location / Room</label>
              <input id="ev-loc" maxLength={LIMITS.location} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Studio B" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="ev-rec" className="block text-sm font-medium text-gray-700">Recurrence</label>
              <select id="ev-rec" value={recurrence} onChange={(e) => setRecurrence(e.target.value as EventRecurrence)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {EVENT_RECURRENCES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ev-exp" className="block text-sm font-medium text-gray-700">Expected attendees</label>
              <input id="ev-exp" type="number" min={0} max={100000} value={expectedAttendees} onChange={(e) => setExpectedAttendees(e.target.value)} placeholder="Optional" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ev-link" className="block text-sm font-medium text-gray-700">Virtual meeting link (optional)</label>
              <input id="ev-link" type="url" maxLength={500} value={meetingLink} onChange={(e) => setMeetingLink(e.target.value)} placeholder="https://meet.google.com/..." className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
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
            <textarea id="ev-desc" rows={2} maxLength={LIMITS.notes} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>

          {/* Pre-event checklist builder */}
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <p className="text-xs font-semibold text-gray-800">
              Pre-event checklist ({formChecklist.length}/{LIMITS.maxEventChecklist})
            </p>
            <div className="mt-2 flex gap-2">
              <input
                value={newChecklistTitle}
                maxLength={LIMITS.eventChecklistTitle}
                onChange={(e) => setNewChecklistTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddFormChecklist();
                  }
                }}
                placeholder="e.g. Confirm projector & HDMI cable"
                className="flex-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleAddFormChecklist}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800 hover:bg-gray-100"
              >
                Add
              </button>
            </div>
            {formChecklist.length > 0 && (
              <ul className="mt-2 space-y-1.5">
                {formChecklist.map((item) => (
                  <li key={item.id} className="flex items-center justify-between rounded border border-gray-200 bg-white px-3 py-1.5 text-xs">
                    <span className="text-gray-800">{item.title}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${item.title}`}
                      onClick={() => setFormChecklist((prev) => prev.filter((c) => c.id !== item.id))}
                      className="text-gray-400 hover:text-orange-600"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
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
                  <li key={`${a.staffId}_${idx}`} className="flex items-center justify-between rounded border border-gray-200 bg-white px-3 py-1.5 text-xs">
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

      {/* Follow-up Task Creation Modal */}
      <Modal
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        title="Create follow-up task"
        subtitle={detailEvent ? `Linked to ${detailEvent.title}` : ''}
        size="md"
      >
        <form onSubmit={handleCreateFollowUpTask} className="space-y-4">
          <div>
            <label htmlFor="fu-title" className="block text-sm font-medium text-gray-700">Task title</label>
            <input id="fu-title" required maxLength={LIMITS.taskTitle} value={fuTitle} onChange={(e) => setFuTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="fu-assignee" className="block text-sm font-medium text-gray-700">Assign to</label>
              <select id="fu-assignee" value={fuAssigneeId} onChange={(e) => setFuAssigneeId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm">
                {staff.length === 0 ? (
                  <option value={user.uid}>{user.displayName}</option>
                ) : (
                  staff.map((m) => <option key={m.uid} value={m.uid}>{m.displayName}</option>)
                )}
              </select>
            </div>
            <div>
              <label htmlFor="fu-prio" className="block text-sm font-medium text-gray-700">Priority</label>
              <select id="fu-prio" value={fuPriority} onChange={(e) => setFuPriority(e.target.value as TaskPriority)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-sm">
                {TASK_PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="fu-due" className="block text-sm font-medium text-gray-700">Deadline</label>
              <input id="fu-due" type="date" required value={fuDeadline} onChange={(e) => setFuDeadline(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label htmlFor="fu-desc" className="block text-sm font-medium text-gray-700">Context / notes</label>
            <textarea id="fu-desc" rows={3} maxLength={LIMITS.taskDescription} value={fuDesc} onChange={(e) => setFuDesc(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setFollowUpOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Creating…' : 'Create task'}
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
