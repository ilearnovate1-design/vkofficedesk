import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Download,
  ExternalLink,
  Kanban,
  List,
  Lock,
  Paperclip,
  Plus,
  Repeat,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  LIMITS,
  TASK_CATEGORIES,
  TASK_PRIORITIES,
  TASK_RECURRENCES,
  TASK_STATUSES,
  type CurrentUserContext,
  type StaffDirectoryEntry,
  type TaskCategory,
  type TaskItem,
  type TaskPriority,
  type TaskRecurrence,
  type TaskStatus,
  type TaskSubtask,
  type TaskUpdateItem,
} from '../types';
import {
  db,
  formatFriendlyFirebaseError,
  handleFirestoreError,
  OperationType,
  uploadOfficeFile,
} from '../lib/firebase';
import {
  addTaskComment,
  cloneNextRecurringTask,
  createTask,
  deleteTask,
  updateTaskDetails,
  updateTaskStatus,
  updateTaskSubtasks,
} from '../lib/workspaceData';
import {
  daysUntil,
  formatRelativeTime,
  formatShortDate,
  isOverdue,
  offsetDateISO,
  todayISO,
} from '../lib/dateUtils';
import {
  buildTasksCsv,
  dueLabelInfo,
  getNextRecurringDate,
  sanitizeSubtasks,
  sortTasks,
  subtaskProgress,
  type TaskSortBy,
} from '../lib/taskUtils';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface TasksViewProps {
  user: CurrentUserContext;
  tasks: TaskItem[];
  staff: StaffDirectoryEntry[];
  openCreateSignal: number;
  onPreviewMutate?: (updater: (prev: TaskItem[]) => TaskItem[]) => void;
  onRefresh: () => void;
}

type ViewMode = 'board' | 'list';
type ScopeMode = 'all' | 'mine';

function statusTextClass(status: TaskStatus): string {
  if (status === 'Completed') return 'text-blue-700';
  if (status === 'In Progress') return 'text-amber-700';
  if (status === 'Blocked') return 'text-orange-700';
  return 'text-gray-600';
}

function priorityTextClass(priority: TaskPriority): string {
  if (priority === 'High') return 'font-medium text-orange-700';
  if (priority === 'Medium') return 'text-amber-700';
  return 'text-gray-500';
}

function dueToneClass(tone: 'overdue' | 'today' | 'soon' | 'normal' | 'done'): string {
  if (tone === 'overdue') return 'font-semibold text-orange-700';
  if (tone === 'today') return 'font-medium text-amber-800';
  if (tone === 'soon') return 'text-amber-700';
  if (tone === 'done') return 'text-gray-400';
  return 'text-gray-600';
}

function columnHeaderAccent(status: TaskStatus): string {
  if (status === 'Completed') return 'text-blue-700';
  if (status === 'In Progress') return 'text-amber-800';
  if (status === 'Blocked') return 'text-orange-700';
  return 'text-gray-700';
}

export function TasksView({
  user,
  tasks,
  staff,
  openCreateSignal,
  onPreviewMutate,
  onRefresh,
}: TasksViewProps) {
  const { showToast } = useToast();
  const canAssign = user.role === 'Admin' || user.role === 'Management';

  const [viewMode, setViewMode] = useState<ViewMode>('board');
  const [scopeMode, setScopeMode] = useState<ScopeMode>('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'All' | 'Overdue'>('All');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'All'>('All');
  const [categoryFilter, setCategoryFilter] = useState<TaskCategory | 'All'>('All');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('All');
  const [sortBy, setSortBy] = useState<TaskSortBy>('deadline');

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [dragOverColumn, setDragOverColumn] = useState<TaskStatus | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TaskItem | null>(null);
  const [blockerPromptTask, setBlockerPromptTask] = useState<TaskItem | null>(null);
  const [blockerPromptReason, setBlockerPromptReason] = useState('');
  const [busy, setBusy] = useState(false);

  // Create / Edit form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deliverables, setDeliverables] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [category, setCategory] = useState<TaskCategory>('Operations');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [startDate, setStartDate] = useState(todayISO());
  const [deadline, setDeadline] = useState(offsetDateISO(3));
  const [recurrence, setRecurrence] = useState<TaskRecurrence>('None');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [editStatus, setEditStatus] = useState<TaskStatus>('Pending');
  const [editBlockedReason, setEditBlockedReason] = useState('');
  const [formSubtasks, setFormSubtasks] = useState<TaskSubtask[]>([]);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');

  // Detail modal state
  const [updates, setUpdates] = useState<TaskUpdateItem[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [detailStatus, setDetailStatus] = useState<TaskStatus>('Pending');
  const [detailBlockedReason, setDetailBlockedReason] = useState('');
  const [detailNewSubtask, setDetailNewSubtask] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceLink, setEvidenceLink] = useState('');

  useEffect(() => {
    if (openCreateSignal > 0 && canAssign) {
      openCreateModal();
    }
  }, [openCreateSignal, canAssign]);

  const scopedTasks = useMemo(() => {
    if (!canAssign) return tasks.filter((t) => t.assigneeId === user.uid);
    if (scopeMode === 'mine') return tasks.filter((t) => t.assigneeId === user.uid);
    return tasks;
  }, [tasks, canAssign, scopeMode, user.uid]);

  const kpis = useMemo(() => {
    const total = scopedTasks.length;
    const completed = scopedTasks.filter((t) => t.status === 'Completed').length;
    const open = total - completed;
    const inProgress = scopedTasks.filter((t) => t.status === 'In Progress').length;
    const blocked = scopedTasks.filter((t) => t.status === 'Blocked').length;
    const overdue = scopedTasks.filter((t) => isOverdue(t.deadline, t.status)).length;
    const dueSoon = scopedTasks.filter((t) => {
      if (t.status === 'Completed') return false;
      const d = daysUntil(t.deadline);
      return d >= 0 && d <= 2;
    }).length;
    const completionRate = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, open, inProgress, blocked, overdue, dueSoon, completionRate };
  }, [scopedTasks]);

  const visibleTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = scopedTasks.filter((t) => {
      if (statusFilter === 'Overdue' && !isOverdue(t.deadline, t.status)) return false;
      if (statusFilter !== 'All' && statusFilter !== 'Overdue' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'All' && t.priority !== priorityFilter) return false;
      if (categoryFilter !== 'All' && (t.category || 'General') !== categoryFilter) return false;
      if (canAssign && assigneeFilter !== 'All' && t.assigneeId !== assigneeFilter) return false;
      if (q) {
        return (
          t.title.toLowerCase().includes(q) ||
          t.assigneeName.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.deliverables.toLowerCase().includes(q) ||
          (t.category || '').toLowerCase().includes(q) ||
          (t.blockedReason || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
    return sortTasks(filtered, sortBy);
  }, [scopedTasks, statusFilter, priorityFilter, categoryFilter, assigneeFilter, canAssign, search, sortBy]);

  const tasksByStatus = useMemo(() => {
    const grouped: Record<TaskStatus, TaskItem[]> = {
      Pending: [],
      'In Progress': [],
      Blocked: [],
      Completed: [],
    };
    for (const t of visibleTasks) {
      grouped[t.status].push(t);
    }
    return grouped;
  }, [visibleTasks]);

  const activeFiltersCount =
    (statusFilter !== 'All' ? 1 : 0) +
    (priorityFilter !== 'All' ? 1 : 0) +
    (categoryFilter !== 'All' ? 1 : 0) +
    (assigneeFilter !== 'All' ? 1 : 0) +
    (search.trim() ? 1 : 0);

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('All');
    setPriorityFilter('All');
    setCategoryFilter('All');
    setAssigneeFilter('All');
  };

  const isLockedForUser = (task: TaskItem) =>
    task.status === 'Completed' && user.role !== 'Admin';

  const openCreateModal = (initialStatus: TaskStatus = 'Pending') => {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setDeliverables('');
    setAssigneeId(staff[0]?.uid || user.uid);
    setCategory('Operations');
    setPriority('Medium');
    setStartDate(todayISO());
    setDeadline(offsetDateISO(3));
    setRecurrence('None');
    setEstimatedHours('');
    setEditStatus(initialStatus);
    setEditBlockedReason('');
    setFormSubtasks([]);
    setNewSubtaskTitle('');
    setCreateOpen(true);
  };

  const openEditModal = (task: TaskItem) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setDeliverables(task.deliverables);
    setAssigneeId(task.assigneeId);
    setCategory(task.category || 'General');
    setPriority(task.priority);
    setStartDate(task.startDate || '');
    setDeadline(task.deadline);
    setRecurrence(task.recurrence || 'None');
    setEstimatedHours(typeof task.estimatedHours === 'number' ? String(task.estimatedHours) : '');
    setEditStatus(task.status);
    setEditBlockedReason(task.blockedReason || '');
    setFormSubtasks(task.subtasks ? task.subtasks.map((s) => ({ ...s })) : []);
    setNewSubtaskTitle('');
    setCreateOpen(true);
  };

  const openDetailModal = async (task: TaskItem) => {
    setSelectedTask(task);
    setDetailStatus(task.status);
    setDetailBlockedReason(task.blockedReason || '');
    setDetailNewSubtask('');
    setCommentText('');
    setEvidenceFile(null);
    setEvidenceLink(task.evidenceUrl || '');
    if (user.isPreviewMode) {
      setUpdates([
        {
          id: 'preview_u1',
          taskId: task.id,
          authorId: task.createdBy,
          authorName: task.createdByName,
          note: 'Please share a quick update once the deliverable is ready for review.',
          createdAt: task.createdAt || new Date().toISOString(),
        },
      ]);
      return;
    }
    setLoadingUpdates(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'tasks', task.id, 'updates'), orderBy('createdAt', 'desc'), limit(30)),
      );
      setUpdates(
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskUpdateItem, 'id'>) })),
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `tasks/${task.id}/updates`);
    } finally {
      setLoadingUpdates(false);
    }
  };

  const handleAddFormSubtask = () => {
    const clean = newSubtaskTitle.trim();
    if (!clean) return;
    if (formSubtasks.length >= LIMITS.maxSubtasks) {
      showToast(`Maximum ${LIMITS.maxSubtasks} subtasks per task.`, 'error');
      return;
    }
    setFormSubtasks((prev) => [
      ...prev,
      { id: `st_${Date.now()}_${prev.length}`, title: clean.slice(0, LIMITS.subtaskTitle), done: false },
    ]);
    setNewSubtaskTitle('');
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please enter a task title.', 'error');
      return;
    }
    if (editStatus === 'Blocked' && !editBlockedReason.trim()) {
      showToast('Please note why this task is blocked.', 'error');
      return;
    }
    const targetStaff = staff.find((s) => s.uid === assigneeId);
    const resolvedAssigneeId = targetStaff?.uid || user.uid;
    const resolvedAssigneeName = targetStaff?.displayName || user.displayName;
    const parsedHours =
      estimatedHours.trim() !== '' && !Number.isNaN(Number(estimatedHours))
        ? Math.max(0, Math.min(LIMITS.maxEstimatedHours, Number(estimatedHours)))
        : undefined;
    const cleanSubtasks = sanitizeSubtasks(formSubtasks);

    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        if (editingTask) {
          onPreviewMutate((prev) =>
            prev.map((t) =>
              t.id === editingTask.id
                ? {
                    ...t,
                    title: title.trim(),
                    description: description.trim(),
                    deliverables: deliverables.trim(),
                    assigneeId: resolvedAssigneeId,
                    assigneeName: resolvedAssigneeName,
                    category,
                    priority,
                    status: editStatus,
                    startDate,
                    deadline,
                    recurrence,
                    estimatedHours: parsedHours,
                    subtasks: cleanSubtasks,
                    blockedReason: editStatus === 'Blocked' ? editBlockedReason.trim() : '',
                    completedAt:
                      editStatus === 'Completed'
                        ? t.completedAt || new Date().toISOString()
                        : '',
                    updatedAt: new Date().toISOString(),
                  }
                : t,
            ),
          );
        } else {
          const newTask: TaskItem = {
            id: `preview_task_${Date.now()}`,
            title: title.trim(),
            description: description.trim(),
            deliverables: deliverables.trim(),
            assigneeId: resolvedAssigneeId,
            assigneeName: resolvedAssigneeName,
            createdBy: user.uid,
            createdByName: user.displayName,
            category,
            priority,
            status: editStatus,
            startDate,
            deadline,
            recurrence,
            estimatedHours: parsedHours,
            subtasks: cleanSubtasks,
            blockedReason: editStatus === 'Blocked' ? editBlockedReason.trim() : '',
            completedAt: editStatus === 'Completed' ? new Date().toISOString() : '',
            isSample: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          onPreviewMutate((prev) => [newTask, ...prev]);
        }
        showToast(editingTask ? 'Task updated (sample preview).' : 'Task created (sample preview).');
      } else if (editingTask) {
        await updateTaskDetails(user, editingTask.id, {
          title,
          description,
          deliverables,
          assigneeId: resolvedAssigneeId,
          assigneeName: resolvedAssigneeName,
          category,
          priority,
          status: editStatus,
          startDate,
          deadline,
          recurrence,
          estimatedHours: parsedHours,
          subtasks: cleanSubtasks,
          blockedReason: editBlockedReason,
          existingCompletedAt: editingTask.completedAt,
        });
        showToast('Task updated.');
        onRefresh();
      } else {
        await createTask(user, {
          title,
          description,
          deliverables,
          assigneeId: resolvedAssigneeId,
          assigneeName: resolvedAssigneeName,
          category,
          priority,
          status: editStatus,
          startDate,
          deadline,
          recurrence,
          estimatedHours: parsedHours,
          subtasks: cleanSubtasks,
          blockedReason: editBlockedReason,
        });
        showToast('Task created and assigned.');
        onRefresh();
      }
      setCreateOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyQuickStatusChange = async (
    task: TaskItem,
    nextStatus: TaskStatus,
    blockedReason = '',
  ) => {
    if (task.status === nextStatus) return;
    if (isLockedForUser(task)) {
      showToast('Completed tasks require Admin access to reopen.', 'error');
      return;
    }
    if (nextStatus === 'Blocked' && !blockedReason.trim()) {
      setBlockerPromptTask(task);
      setBlockerPromptReason(task.blockedReason || '');
      return;
    }

    setBusy(true);
    try {
      const completedAt = nextStatus === 'Completed' ? new Date().toISOString() : '';
      const cleanReason = nextStatus === 'Blocked' ? blockedReason.trim() : '';

      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((t) =>
            t.id === task.id
              ? {
                  ...t,
                  status: nextStatus,
                  blockedReason: cleanReason,
                  completedAt,
                  updatedAt: new Date().toISOString(),
                }
              : t,
          ),
        );
        if (selectedTask?.id === task.id) {
          setSelectedTask((prev) =>
            prev ? { ...prev, status: nextStatus, blockedReason: cleanReason, completedAt } : null,
          );
          setDetailStatus(nextStatus);
          setDetailBlockedReason(cleanReason);
        }
        showToast(`Moved to ${nextStatus} (sample preview).`);
      } else {
        await updateTaskStatus(user, task.id, task.title, nextStatus, {
          blockedReason: cleanReason,
        });
        if (selectedTask?.id === task.id) {
          setSelectedTask((prev) =>
            prev ? { ...prev, status: nextStatus, blockedReason: cleanReason, completedAt } : null,
          );
          setDetailStatus(nextStatus);
          setDetailBlockedReason(cleanReason);
        }
        showToast(`Task moved to ${nextStatus}.`);
        onRefresh();
      }
      setBlockerPromptTask(null);
      setBlockerPromptReason('');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateStatusFromDetail = async () => {
    if (!selectedTask) return;
    if (detailStatus === 'Blocked' && !detailBlockedReason.trim()) {
      showToast('Please enter a brief blocker reason.', 'error');
      return;
    }
    setBusy(true);
    try {
      let evidence: { name: string; url: string } | undefined;
      if (evidenceFile && !user.isPreviewMode) {
        try {
          const uploaded = await uploadOfficeFile('evidence', selectedTask.id, evidenceFile);
          evidence = { name: uploaded.name, url: uploaded.url };
        } catch (err) {
          showToast(formatFriendlyFirebaseError(err), 'error');
          setBusy(false);
          return;
        }
      } else if (evidenceFile && user.isPreviewMode) {
        evidence = { name: evidenceFile.name, url: '' };
      } else if (evidenceLink.trim() && evidenceLink.trim() !== (selectedTask.evidenceUrl || '')) {
        evidence = { name: evidenceLink.trim().slice(0, 120), url: evidenceLink.trim() };
      }

      const cleanReason = detailStatus === 'Blocked' ? detailBlockedReason.trim() : '';
      const completedAt =
        detailStatus === 'Completed'
          ? selectedTask.completedAt || new Date().toISOString()
          : '';

      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((t) =>
            t.id === selectedTask.id
              ? {
                  ...t,
                  status: detailStatus,
                  blockedReason: cleanReason,
                  completedAt,
                  ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
                  updatedAt: new Date().toISOString(),
                }
              : t,
          ),
        );
        setSelectedTask((prev) =>
          prev
            ? {
                ...prev,
                status: detailStatus,
                blockedReason: cleanReason,
                completedAt,
                ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
              }
            : null,
        );
        setUpdates((prev) => [
          {
            id: `u_${Date.now()}`,
            taskId: selectedTask.id,
            authorId: user.uid,
            authorName: user.displayName,
            note:
              detailStatus === 'Blocked' && cleanReason
                ? `Marked Blocked: ${cleanReason}`
                : evidence
                  ? `Status updated to ${detailStatus} with evidence (${evidence.name}).`
                  : `Status updated to ${detailStatus}.`,
            statusChange: detailStatus,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        showToast('Task status updated (sample preview).');
      } else {
        await updateTaskStatus(user, selectedTask.id, selectedTask.title, detailStatus, {
          evidence,
          blockedReason: cleanReason,
        });
        const nextTask: TaskItem = {
          ...selectedTask,
          status: detailStatus,
          blockedReason: cleanReason,
          completedAt,
          ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
        };
        setSelectedTask(nextTask);
        showToast('Task status saved.');
        onRefresh();
        await openDetailModal(nextTask);
      }
      setEvidenceFile(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const persistSubtasks = async (task: TaskItem, nextSubtasks: TaskSubtask[]) => {
    const clean = sanitizeSubtasks(nextSubtasks);
    if (user.isPreviewMode && onPreviewMutate) {
      onPreviewMutate((prev) =>
        prev.map((t) =>
          t.id === task.id ? { ...t, subtasks: clean, updatedAt: new Date().toISOString() } : t,
        ),
      );
      setSelectedTask((prev) => (prev?.id === task.id ? { ...prev, subtasks: clean } : prev));
      return;
    }
    try {
      await updateTaskSubtasks(user, task.id, task.title, clean);
      setSelectedTask((prev) => (prev?.id === task.id ? { ...prev, subtasks: clean } : prev));
      onRefresh();
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    }
  };

  const handleToggleSubtask = async (subtaskId: string) => {
    if (!selectedTask || isLockedForUser(selectedTask)) return;
    const current = selectedTask.subtasks || [];
    const next = current.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s));
    await persistSubtasks(selectedTask, next);
  };

  const handleAddDetailSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || isLockedForUser(selectedTask)) return;
    const clean = detailNewSubtask.trim();
    if (!clean) return;
    const current = selectedTask.subtasks || [];
    if (current.length >= LIMITS.maxSubtasks) {
      showToast(`Maximum ${LIMITS.maxSubtasks} subtasks per task.`, 'error');
      return;
    }
    const next: TaskSubtask[] = [
      ...current,
      { id: `st_${Date.now()}_${current.length}`, title: clean.slice(0, LIMITS.subtaskTitle), done: false },
    ];
    setDetailNewSubtask('');
    await persistSubtasks(selectedTask, next);
  };

  const handleCloneNextOccurrence = async (task: TaskItem) => {
    if (!task.recurrence || task.recurrence === 'None') return;
    setBusy(true);
    try {
      const nextDeadline = getNextRecurringDate(task.deadline, task.recurrence);
      if (user.isPreviewMode && onPreviewMutate) {
        const cloned: TaskItem = {
          ...task,
          id: `preview_task_${Date.now()}`,
          status: 'Pending',
          blockedReason: '',
          completedAt: '',
          evidenceName: undefined,
          evidenceUrl: undefined,
          startDate: task.startDate ? getNextRecurringDate(task.startDate, task.recurrence) : '',
          deadline: nextDeadline,
          subtasks: (task.subtasks || []).map((s, idx) => ({
            id: `st_next_${Date.now()}_${idx}`,
            title: s.title,
            done: false,
          })),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        onPreviewMutate((prev) => [cloned, ...prev]);
        showToast(`Next occurrence scheduled for ${formatShortDate(nextDeadline)} (preview).`);
      } else {
        await cloneNextRecurringTask(user, task);
        showToast(`Next occurrence scheduled for ${formatShortDate(nextDeadline)}.`);
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTask || !commentText.trim()) return;
    setBusy(true);
    try {
      if (user.isPreviewMode) {
        setUpdates((prev) => [
          {
            id: `u_${Date.now()}`,
            taskId: selectedTask.id,
            authorId: user.uid,
            authorName: user.displayName,
            note: commentText.trim(),
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        setCommentText('');
        showToast('Progress note added (sample preview).');
      } else {
        await addTaskComment(user, selectedTask.id, selectedTask.title, commentText.trim());
        setCommentText('');
        showToast('Progress note added.');
        const snap = await getDocs(
          query(collection(db, 'tasks', selectedTask.id, 'updates'), orderBy('createdAt', 'desc'), limit(30)),
        );
        setUpdates(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TaskUpdateItem, 'id'>) })),
        );
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) => prev.filter((t) => t.id !== confirmDelete.id));
        showToast('Task removed (sample preview).');
      } else {
        await deleteTask(confirmDelete.id);
        showToast('Task deleted.');
        onRefresh();
      }
      setConfirmDelete(null);
      setSelectedTask(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (visibleTasks.length === 0) {
      showToast('No tasks to export.', 'error');
      return;
    }
    const csv = buildTasksCsv(visibleTasks);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vk-tasks-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${visibleTasks.length} tasks to CSV.`);
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Open tasks</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
            {kpis.open}
          </p>
          <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
            {kpis.total} total assigned
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">In progress</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-amber-800 tabular-nums">
            {kpis.inProgress}
          </p>
          <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
            {kpis.dueSoon} due within 2 days
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Blocked</p>
          <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${kpis.blocked > 0 ? 'text-orange-700' : 'text-gray-900'}`}>
            {kpis.blocked}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Needs attention</p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3.5">
          <p className="text-xs font-medium text-gray-500">Overdue</p>
          <p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${kpis.overdue > 0 ? 'text-orange-700' : 'text-gray-900'}`}>
            {kpis.overdue}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">Past deadline</p>
        </div>

        <div className="col-span-2 rounded-xl border border-gray-200 bg-white px-4 py-3.5 sm:col-span-1">
          <div className="flex items-baseline justify-between">
            <p className="text-xs font-medium text-gray-500">Completion rate</p>
            <span className="font-mono text-xs text-gray-500 tabular-nums">
              {kpis.completed}/{kpis.total}
            </span>
          </div>
          <p className="mt-1 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {kpis.completionRate}%
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
            <div
              className="h-full rounded-full bg-blue-600 transition-all"
              style={{ width: `${kpis.completionRate}%` }}
            />
          </div>
        </div>
      </div>

      {/* Primary Action Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks, assignee, blocker…"
              aria-label="Search tasks"
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {canAssign && (
            <div className="inline-flex rounded-lg bg-gray-200/70 p-1">
              {([
                ['all', 'All team'],
                ['mine', 'My tasks'],
              ] as const).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setScopeMode(val)}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    scopeMode === val ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-gray-200/70 p-1">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'board' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              Board
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                viewMode === 'list' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              List
            </button>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>

          {canAssign && (
            <button
              type="button"
              onClick={() => openCreateModal('Pending')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New task
            </button>
          )}
        </div>
      </div>

      {/* Filters & Sort Row */}
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-gray-200/70 p-1 w-fit max-w-full overflow-x-auto">
          {(['All', ...TASK_STATUSES, 'Overdue'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as TaskCategory | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="All">All categories</option>
            {TASK_CATEGORIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          {canAssign && scopeMode === 'all' && (
            <select
              aria-label="Filter by assignee"
              value={assigneeFilter}
              onChange={(e) => setAssigneeFilter(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="All">All staff</option>
              {staff.map((m) => (
                <option key={m.uid} value={m.uid}>{m.displayName}</option>
              ))}
            </select>
          )}

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="All">All priorities</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>{p} priority</option>
            ))}
          </select>

          <select
            aria-label="Sort tasks"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TaskSortBy)}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="deadline">Sort: Deadline</option>
            <option value="priority">Sort: Priority</option>
            <option value="status">Sort: Status</option>
            <option value="assignee">Sort: Assignee</option>
            <option value="updated">Sort: Recently updated</option>
          </select>

          {activeFiltersCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap"
            >
              Reset ({activeFiltersCount})
            </button>
          )}
        </div>
      </div>

      {/* Empty State */}
      {visibleTasks.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-gray-900">No tasks match your current filters</p>
          <p className="mt-1 text-sm text-gray-500">
            {activeFiltersCount > 0
              ? 'Try clearing a filter or search term.'
              : canAssign
                ? 'Create a task to assign daily hub activities and track subtasks.'
                : 'Tasks assigned to you will appear here.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-lg border border-gray-200 px-3.5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Clear filters
              </button>
            )}
            {canAssign && (
              <button
                type="button"
                onClick={() => openCreateModal('Pending')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                New task
              </button>
            )}
          </div>
        </div>
      ) : viewMode === 'board' ? (
        /* Kanban Board View */
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {(['Pending', 'In Progress', 'Blocked', 'Completed'] as TaskStatus[]).map((col) => {
            const colTasks = tasksByStatus[col];
            const isOver = dragOverColumn === col;
            return (
              <div
                key={col}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverColumn !== col) setDragOverColumn(col);
                }}
                onDragLeave={() => {
                  if (dragOverColumn === col) setDragOverColumn(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverColumn(null);
                  const id = e.dataTransfer.getData('text/plain') || draggedTaskId;
                  setDraggedTaskId(null);
                  const target = tasks.find((t) => t.id === id);
                  if (target) applyQuickStatusChange(target, col);
                }}
                className={`flex min-h-[260px] flex-col rounded-xl border p-3 transition-colors ${
                  isOver
                    ? 'border-blue-400 bg-blue-50/40'
                    : 'border-gray-200 bg-gray-100/70'
                }`}
              >
                <div className="mb-3 flex items-center justify-between px-1">
                  <div className="flex items-center gap-2">
                    <h3 className={`text-xs font-semibold uppercase tracking-wide ${columnHeaderAccent(col)}`}>
                      {col}
                    </h3>
                    <span className="font-mono text-xs text-gray-500 tabular-nums">
                      {colTasks.length}
                    </span>
                  </div>
                  {canAssign && col !== 'Completed' && (
                    <button
                      type="button"
                      onClick={() => openCreateModal(col)}
                      aria-label={`Add task to ${col}`}
                      className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-2.5">
                  {colTasks.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-gray-300 px-3 py-6 text-center text-xs text-gray-400">
                      Drop tasks here
                    </div>
                  ) : (
                    colTasks.map((task) => {
                      const prog = subtaskProgress(task.subtasks);
                      const due = dueLabelInfo(task.deadline, task.status);
                      const locked = isLockedForUser(task);
                      return (
                        <article
                          key={task.id}
                          draggable={!locked}
                          onDragStart={(e) => {
                            setDraggedTaskId(task.id);
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setDragOverColumn(null);
                          }}
                          onClick={() => openDetailModal(task)}
                          className={`group cursor-pointer rounded-lg border border-gray-200 bg-white p-3.5 transition-colors hover:border-gray-300 ${
                            draggedTaskId === task.id ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[11px] font-medium text-gray-500">
                              {task.category || 'General'}
                              {task.recurrence && task.recurrence !== 'None' && (
                                <span className="ml-1.5 inline-flex items-center gap-0.5 text-blue-700">
                                  <Repeat className="h-3 w-3" />
                                  {task.recurrence}
                                </span>
                              )}
                            </p>
                            <span className={`text-[11px] shrink-0 ${priorityTextClass(task.priority)}`}>
                              {task.priority}
                            </span>
                          </div>

                          <h4 className="mt-1.5 text-sm font-medium leading-snug text-gray-900">
                            {task.title}
                          </h4>

                          {task.status === 'Blocked' && task.blockedReason && (
                            <p className="mt-2 flex items-start gap-1.5 text-xs text-orange-700">
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span className="line-clamp-2">{task.blockedReason}</span>
                            </p>
                          )}

                          {prog.total > 0 && (
                            <div className="mt-2.5">
                              <div className="flex items-center justify-between text-[11px] text-gray-500 tabular-nums">
                                <span>Checklist</span>
                                <span>{prog.done}/{prog.total}</span>
                              </div>
                              <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-gray-100">
                                <div
                                  className={`h-full rounded-full ${
                                    prog.pct === 100 ? 'bg-blue-600' : 'bg-amber-500'
                                  }`}
                                  style={{ width: `${prog.pct}%` }}
                                />
                              </div>
                            </div>
                          )}

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-gray-100 pt-2.5 text-xs">
                            <span className="truncate text-gray-600">{task.assigneeName}</span>
                            <span className={`shrink-0 font-mono text-[11px] tabular-nums ${dueToneClass(due.tone)}`}>
                              {due.label}
                            </span>
                          </div>

                          <div
                            className="mt-2 flex items-center justify-between gap-2 text-[11px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center gap-2 text-gray-400">
                              {task.evidenceName && (
                                <span className="inline-flex items-center gap-0.5 text-blue-600">
                                  <Paperclip className="h-3 w-3" />
                                  File
                                </span>
                              )}
                              {typeof task.estimatedHours === 'number' && task.estimatedHours > 0 && (
                                <span className="font-mono tabular-nums">{task.estimatedHours}h</span>
                              )}
                              {task.isSample && <span>Sample</span>}
                            </div>

                            {!locked && (
                              <div className="flex items-center gap-1.5">
                                {task.status === 'Pending' && (
                                  <button
                                    type="button"
                                    onClick={() => applyQuickStatusChange(task, 'In Progress')}
                                    className="font-medium text-amber-700 hover:underline"
                                  >
                                    Start
                                  </button>
                                )}
                                {task.status !== 'Completed' && (
                                  <button
                                    type="button"
                                    onClick={() => applyQuickStatusChange(task, 'Completed')}
                                    className="font-medium text-blue-700 hover:underline"
                                  >
                                    Done
                                  </button>
                                )}
                                {task.status === 'Completed' && user.role === 'Admin' && (
                                  <button
                                    type="button"
                                    onClick={() => applyQuickStatusChange(task, 'In Progress')}
                                    className="font-medium text-gray-600 hover:underline"
                                  >
                                    Reopen
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Sortable List Table View */
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="w-10 px-4 py-3" aria-label="Quick complete" />
                  <th className="px-3 py-3">Task</th>
                  <th className="px-4 py-3">Assignee</th>
                  <th className="px-4 py-3">Checklist</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-5 py-3 text-right">Deadline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleTasks.map((task) => {
                  const prog = subtaskProgress(task.subtasks);
                  const due = dueLabelInfo(task.deadline, task.status);
                  const locked = isLockedForUser(task);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => openDetailModal(task)}
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-4 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          disabled={locked || busy}
                          onClick={() =>
                            applyQuickStatusChange(
                              task,
                              task.status === 'Completed' ? 'In Progress' : 'Completed',
                            )
                          }
                          aria-label={
                            task.status === 'Completed' ? `Reopen ${task.title}` : `Complete ${task.title}`
                          }
                          className={`flex h-5 w-5 items-center justify-center rounded border transition-colors ${
                            task.status === 'Completed'
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-gray-300 text-transparent hover:border-blue-500'
                          } disabled:opacity-50`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </td>
                      <td className="px-3 py-3.5">
                        <p className={`font-medium ${task.status === 'Completed' ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                          {task.title}
                        </p>
                        <p className="mt-0.5 text-xs text-gray-500">
                          {task.category || 'General'}
                          {task.recurrence && task.recurrence !== 'None' ? ` · ${task.recurrence}` : ''}
                          {typeof task.estimatedHours === 'number' && task.estimatedHours > 0 ? ` · ${task.estimatedHours}h` : ''}
                          {task.status === 'Blocked' && task.blockedReason
                            ? ` · Blocked: ${task.blockedReason}`
                            : task.evidenceName
                              ? ` · Evidence: ${task.evidenceName}`
                              : ''}
                          {task.isSample ? ' · Sample' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-gray-700 whitespace-nowrap">
                        {task.assigneeName}
                      </td>
                      <td className="px-4 py-3.5 whitespace-nowrap">
                        {prog.total === 0 ? (
                          <span className="text-xs text-gray-400">—</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-14 overflow-hidden rounded-full bg-gray-100">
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
                      <td className="px-4 py-3.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {locked ? (
                          <span className={`font-medium ${statusTextClass(task.status)}`}>
                            {task.status}
                          </span>
                        ) : (
                          <select
                            aria-label={`Change status for ${task.title}`}
                            value={task.status}
                            onChange={(e) => applyQuickStatusChange(task, e.target.value as TaskStatus)}
                            className={`rounded border border-transparent bg-transparent py-0.5 pr-1 text-sm font-medium hover:border-gray-200 focus:border-blue-500 focus:outline-none ${statusTextClass(task.status)}`}
                          >
                            {TASK_STATUSES.map((s) => (
                              <option key={s} value={s} className="text-gray-900">
                                {s}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className={`px-4 py-3.5 whitespace-nowrap ${priorityTextClass(task.priority)}`}>
                        {task.priority}
                      </td>
                      <td className={`px-5 py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap ${dueToneClass(due.tone)}`}>
                        {due.label}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Task Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editingTask ? 'Edit task' : 'Create new task'}
        subtitle="Set clear ownership, dates, recurrence, and an actionable checklist."
        size="lg"
      >
        <form onSubmit={handleSaveTask} className="space-y-4">
          <div>
            <label htmlFor="task-title" className="block text-sm font-medium text-gray-700">
              Task title
            </label>
            <input
              id="task-title"
              required
              maxLength={LIMITS.taskTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Confirm vendor invoices for January"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="task-assignee" className="block text-sm font-medium text-gray-700">
                Assign to
              </label>
              <select
                id="task-assignee"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {staff.length === 0 ? (
                  <option value={user.uid}>{user.displayName}</option>
                ) : (
                  staff.map((member) => (
                    <option key={member.uid} value={member.uid}>
                      {member.displayName}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="task-category" className="block text-sm font-medium text-gray-700">
                Category
              </label>
              <select
                id="task-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as TaskCategory)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {TASK_CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-priority" className="block text-sm font-medium text-gray-700">
                Priority
              </label>
              <select
                id="task-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {TASK_PRIORITIES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-4">
            <div>
              <label htmlFor="task-start" className="block text-sm font-medium text-gray-700">
                Start date
              </label>
              <input
                id="task-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="task-deadline" className="block text-sm font-medium text-gray-700">
                Deadline
              </label>
              <input
                id="task-deadline"
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="task-recurrence" className="block text-sm font-medium text-gray-700">
                Recurrence
              </label>
              <select
                id="task-recurrence"
                value={recurrence}
                onChange={(e) => setRecurrence(e.target.value as TaskRecurrence)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {TASK_RECURRENCES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-hours" className="block text-sm font-medium text-gray-700">
                Est. hours
              </label>
              <input
                id="task-hours"
                type="number"
                min="0"
                max={LIMITS.maxEstimatedHours}
                step="0.5"
                value={estimatedHours}
                onChange={(e) => setEstimatedHours(e.target.value)}
                placeholder="e.g. 2"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="task-edit-status" className="block text-sm font-medium text-gray-700">
                Status
              </label>
              <select
                id="task-edit-status"
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as TaskStatus)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
              >
                {TASK_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>
            {editStatus === 'Blocked' && (
              <div>
                <label htmlFor="task-blocked-reason" className="block text-sm font-medium text-orange-700">
                  Blocker reason
                </label>
                <input
                  id="task-blocked-reason"
                  maxLength={LIMITS.taskBlockedReason}
                  value={editBlockedReason}
                  onChange={(e) => setEditBlockedReason(e.target.value)}
                  placeholder="What is holding this up?"
                  className="mt-1 w-full rounded-lg border border-orange-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
                />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="task-desc" className="block text-sm font-medium text-gray-700">
              Description
            </label>
            <textarea
              id="task-desc"
              rows={2}
              maxLength={LIMITS.taskDescription}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief context or instructions"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="task-deliverables" className="block text-sm font-medium text-gray-700">
              Expected deliverables
            </label>
            <input
              id="task-deliverables"
              maxLength={LIMITS.taskDeliverables}
              value={deliverables}
              onChange={(e) => setDeliverables(e.target.value)}
              placeholder="e.g. Signed receipt uploaded to Records"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          {/* Subtasks Builder */}
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-gray-700">
                Subtasks checklist ({formSubtasks.length}/{LIMITS.maxSubtasks})
              </p>
            </div>
            <div className="mt-2 flex gap-2">
              <input
                value={newSubtaskTitle}
                maxLength={LIMITS.subtaskTitle}
                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddFormSubtask();
                  }
                }}
                placeholder="Add a step or check item…"
                className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleAddFormSubtask}
                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100"
              >
                Add
              </button>
            </div>
            {formSubtasks.length > 0 && (
              <ul className="mt-2.5 space-y-1.5">
                {formSubtasks.map((st) => (
                  <li
                    key={st.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm"
                  >
                    <label className="flex flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={st.done}
                        onChange={() =>
                          setFormSubtasks((prev) =>
                            prev.map((item) =>
                              item.id === st.id ? { ...item, done: !item.done } : item,
                            ),
                          )
                        }
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span className={st.done ? 'text-gray-400 line-through' : 'text-gray-800'}>
                        {st.title}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setFormSubtasks((prev) => prev.filter((item) => item.id !== st.id))
                      }
                      aria-label={`Remove subtask ${st.title}`}
                      className="text-gray-400 hover:text-orange-700"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? 'Saving…' : editingTask ? 'Save changes' : 'Create task'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Task Detail Modal */}
      <Modal
        open={Boolean(selectedTask)}
        onClose={() => setSelectedTask(null)}
        title={selectedTask?.title || ''}
        subtitle={
          selectedTask
            ? `${selectedTask.assigneeName} · ${selectedTask.category || 'General'} · ${selectedTask.priority} priority · Due ${formatShortDate(selectedTask.deadline)}`
            : ''
        }
        size="lg"
      >
        {selectedTask && (
          <div className="space-y-6">
            {/* Metadata & description */}
            <div className="space-y-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                <span className={`font-semibold ${statusTextClass(selectedTask.status)}`}>
                  {selectedTask.status}
                </span>
                {selectedTask.startDate && (
                  <span className="font-mono tabular-nums">
                    Start: {formatShortDate(selectedTask.startDate)}
                  </span>
                )}
                {typeof selectedTask.estimatedHours === 'number' && selectedTask.estimatedHours > 0 && (
                  <span className="font-mono tabular-nums">
                    Est: {selectedTask.estimatedHours}h
                  </span>
                )}
                {selectedTask.recurrence && selectedTask.recurrence !== 'None' && (
                  <span className="inline-flex items-center gap-1 text-blue-700">
                    <Repeat className="h-3 w-3" />
                    Repeats {selectedTask.recurrence.toLowerCase()}
                  </span>
                )}
                {selectedTask.completedAt && (
                  <span className="inline-flex items-center gap-1 text-blue-700 tabular-nums">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Completed {formatShortDate(selectedTask.completedAt.slice(0, 10))}
                  </span>
                )}
              </div>

              {selectedTask.status === 'Blocked' && selectedTask.blockedReason && (
                <div className="flex items-start gap-2 rounded-lg border border-orange-200 bg-orange-50/70 px-3 py-2 text-sm text-orange-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>
                    <span className="font-medium">Blocker:</span> {selectedTask.blockedReason}
                  </p>
                </div>
              )}

              <p className="text-gray-700 leading-relaxed">
                {selectedTask.description || 'No description provided.'}
              </p>

              {selectedTask.deliverables && (
                <p className="text-gray-600">
                  <span className="font-medium text-gray-900">Expected deliverable:</span>{' '}
                  {selectedTask.deliverables}
                </p>
              )}

              {selectedTask.evidenceName && (
                <div className="flex items-center gap-2 pt-1 text-sm text-blue-700">
                  <Paperclip className="h-4 w-4 shrink-0" />
                  {selectedTask.evidenceUrl ? (
                    <a
                      href={selectedTask.evidenceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                    >
                      {selectedTask.evidenceName}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : (
                    <span>{selectedTask.evidenceName}</span>
                  )}
                </div>
              )}

              {/* Recurring Task Next Cycle Action */}
              {selectedTask.status === 'Completed' &&
                selectedTask.recurrence &&
                selectedTask.recurrence !== 'None' &&
                canAssign && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5">
                    <p className="text-xs text-blue-900">
                      This is a recurring ({selectedTask.recurrence.toLowerCase()}) task. Next due date would be{' '}
                      <span className="font-mono font-semibold tabular-nums">
                        {formatShortDate(getNextRecurringDate(selectedTask.deadline, selectedTask.recurrence))}
                      </span>
                      .
                    </p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleCloneNextOccurrence(selectedTask)}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Repeat className="h-3.5 w-3.5" />
                      Schedule next
                    </button>
                  </div>
                )}
            </div>

            {/* Interactive Subtasks Checklist */}
            <div className="border-t border-gray-200 pt-4">
              {(() => {
                const prog = subtaskProgress(selectedTask.subtasks);
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-gray-900">
                        Subtasks checklist
                      </h3>
                      {prog.total > 0 && (
                        <span className="font-mono text-xs text-gray-500 tabular-nums">
                          {prog.done}/{prog.total} done ({prog.pct}%)
                        </span>
                      )}
                    </div>
                    {prog.total > 0 && (
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                        <div
                          className={`h-full rounded-full transition-all ${
                            prog.pct === 100 ? 'bg-blue-600' : 'bg-amber-500'
                          }`}
                          style={{ width: `${prog.pct}%` }}
                        />
                      </div>
                    )}
                  </>
                );
              })()}

              {(selectedTask.subtasks || []).length === 0 ? (
                <p className="mt-2 text-xs text-gray-500">No subtasks added yet.</p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {(selectedTask.subtasks || []).map((st) => (
                    <li key={st.id} className="flex items-center justify-between gap-2 text-sm">
                      <label className={`flex flex-1 items-center gap-2.5 ${isLockedForUser(selectedTask) ? 'opacity-75' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          checked={st.done}
                          disabled={isLockedForUser(selectedTask)}
                          onChange={() => handleToggleSubtask(st.id)}
                          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span className={st.done ? 'text-gray-400 line-through' : 'text-gray-800'}>
                          {st.title}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              {!isLockedForUser(selectedTask) && (selectedTask.subtasks || []).length < LIMITS.maxSubtasks && (
                <form onSubmit={handleAddDetailSubtask} className="mt-3 flex gap-2">
                  <input
                    value={detailNewSubtask}
                    maxLength={LIMITS.subtaskTitle}
                    onChange={(e) => setDetailNewSubtask(e.target.value)}
                    placeholder="Add a subtask item…"
                    className="flex-1 rounded-lg border border-gray-300 px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={!detailNewSubtask.trim()}
                    className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-50"
                  >
                    Add
                  </button>
                </form>
              )}
            </div>

            {/* Status & Completion Evidence */}
            <div className="border-t border-gray-200 pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-gray-900">Status &amp; completion evidence</h3>
                {isLockedForUser(selectedTask) && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                    <Lock className="h-3.5 w-3.5" />
                    Completed (Admin override to reopen)
                  </span>
                )}
              </div>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="detail-status" className="block text-xs font-medium text-gray-600">
                    Task status
                  </label>
                  <select
                    id="detail-status"
                    disabled={isLockedForUser(selectedTask)}
                    value={detailStatus}
                    onChange={(e) => setDetailStatus(e.target.value as TaskStatus)}
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm disabled:bg-gray-100"
                  >
                    {TASK_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="evidence-file" className="block text-xs font-medium text-gray-600">
                    Attach evidence file (optional)
                  </label>
                  <label
                    htmlFor="evidence-file"
                    className={`mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 ${
                      isLockedForUser(selectedTask) ? 'pointer-events-none opacity-60' : ''
                    }`}
                  >
                    <Upload className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="truncate">
                      {evidenceFile ? evidenceFile.name : 'Choose PDF, image, or document'}
                    </span>
                    <input
                      id="evidence-file"
                      type="file"
                      className="sr-only"
                      disabled={isLockedForUser(selectedTask)}
                      onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                    />
                  </label>
                </div>
              </div>

              {detailStatus === 'Blocked' && (
                <div className="mt-3">
                  <label htmlFor="detail-blocker" className="block text-xs font-medium text-orange-700">
                    Why is this task blocked?
                  </label>
                  <input
                    id="detail-blocker"
                    disabled={isLockedForUser(selectedTask)}
                    maxLength={LIMITS.taskBlockedReason}
                    value={detailBlockedReason}
                    onChange={(e) => setDetailBlockedReason(e.target.value)}
                    placeholder="e.g. Waiting for vendor quote or management approval"
                    className="mt-1 w-full rounded-lg border border-orange-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none disabled:bg-gray-100"
                  />
                </div>
              )}

              <div className="mt-3">
                <label htmlFor="evidence-link" className="block text-xs font-medium text-gray-600">
                  Or paste evidence link (optional)
                </label>
                <input
                  id="evidence-link"
                  type="url"
                  disabled={isLockedForUser(selectedTask)}
                  value={evidenceLink}
                  onChange={(e) => setEvidenceLink(e.target.value)}
                  placeholder="https://..."
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100"
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {canAssign && !isLockedForUser(selectedTask) && (
                    <button
                      type="button"
                      onClick={() => {
                        const t = selectedTask;
                        setSelectedTask(null);
                        openEditModal(t);
                      }}
                      className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                    >
                      Edit details
                    </button>
                  )}
                  {user.role === 'Admin' && (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(selectedTask)}
                      className="inline-flex items-center gap-1 rounded-lg border border-orange-200 px-3 py-1.5 text-xs font-medium text-orange-700 hover:bg-orange-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>

                {!isLockedForUser(selectedTask) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleUpdateStatusFromDetail}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {busy ? 'Updating…' : 'Save status'}
                  </button>
                )}
              </div>
            </div>

            {/* Progress updates & comments */}
            <div className="border-t border-gray-200 pt-4">
              <h3 className="text-sm font-semibold text-gray-900">Progress updates &amp; comments</h3>
              <form onSubmit={handleAddComment} className="mt-3 flex gap-2">
                <input
                  value={commentText}
                  maxLength={LIMITS.taskUpdateNote}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a brief progress update…"
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !commentText.trim()}
                  className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-50"
                >
                  Post
                </button>
              </form>

              <div className="mt-4 space-y-3">
                {loadingUpdates ? (
                  <p className="text-xs text-gray-500">Loading updates…</p>
                ) : updates.length === 0 ? (
                  <p className="text-xs text-gray-500">No updates yet.</p>
                ) : (
                  updates.map((u) => (
                    <div key={u.id} className="border-b border-gray-100 pb-2.5 text-sm">
                      <p className="text-gray-800">{u.note}</p>
                      <p className="mt-0.5 text-xs text-gray-500 tabular-nums">
                        {u.authorName} · {formatRelativeTime(u.createdAt)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Quick Blocker Reason Prompt */}
      <Modal
        open={Boolean(blockerPromptTask)}
        onClose={() => {
          setBlockerPromptTask(null);
          setBlockerPromptReason('');
        }}
        title="Mark task as blocked"
        subtitle={blockerPromptTask?.title || ''}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!blockerPromptTask) return;
            if (!blockerPromptReason.trim()) {
              showToast('Please enter a brief blocker reason.', 'error');
              return;
            }
            applyQuickStatusChange(blockerPromptTask, 'Blocked', blockerPromptReason.trim());
          }}
          className="space-y-4"
        >
          <div>
            <label htmlFor="quick-blocker-reason" className="block text-sm font-medium text-gray-700">
              What is blocking progress?
            </label>
            <textarea
              id="quick-blocker-reason"
              rows={3}
              required
              maxLength={LIMITS.taskBlockedReason}
              value={blockerPromptReason}
              onChange={(e) => setBlockerPromptReason(e.target.value)}
              placeholder="e.g. Awaiting petty cash approval or vendor delivery."
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setBlockerPromptTask(null);
                setBlockerPromptReason('');
              }}
              className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50"
            >
              Mark blocked
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete task"
        message={`Delete "${confirmDelete?.title}"? This cannot be undone.`}
        onConfirm={handleDeleteTask}
        onCancel={() => setConfirmDelete(null)}
        busy={busy}
      />
    </div>
  );
}
