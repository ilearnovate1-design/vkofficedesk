import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { Paperclip, Plus, Search, Trash2, Upload, ExternalLink, Lock } from 'lucide-react';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type CurrentUserContext,
  type StaffDirectoryEntry,
  type TaskItem,
  type TaskPriority,
  type TaskStatus,
  type TaskUpdateItem,
} from '../types';
import { db, formatFriendlyFirebaseError, handleFirestoreError, OperationType, uploadOfficeFile } from '../lib/firebase';
import {
  addTaskComment,
  createTask,
  deleteTask,
  updateTaskDetails,
  updateTaskStatus,
} from '../lib/workspaceData';
import { formatRelativeTime, formatShortDate, isOverdue, offsetDateISO } from '../lib/dateUtils';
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

function statusTextClass(status: TaskStatus): string {
  if (status === 'Completed') return 'text-blue-700';
  if (status === 'In Progress') return 'text-amber-700';
  if (status === 'Blocked') return 'text-orange-700';
  return 'text-gray-600';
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

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'All' | 'Overdue'>('All');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'All'>('All');

  const [createOpen, setCreateOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TaskItem | null>(null);
  const [busy, setBusy] = useState(false);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deliverables, setDeliverables] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('Medium');
  const [deadline, setDeadline] = useState(offsetDateISO(3));
  const [editStatus, setEditStatus] = useState<TaskStatus>('Pending');

  // Detail modal state
  const [updates, setUpdates] = useState<TaskUpdateItem[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [detailStatus, setDetailStatus] = useState<TaskStatus>('Pending');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceLink, setEvidenceLink] = useState('');

  useEffect(() => {
    if (openCreateSignal > 0 && canAssign) {
      openCreateModal();
    }
  }, [openCreateSignal, canAssign]);

  const visibleTasks = useMemo(() => {
    const base = canAssign ? tasks : tasks.filter((t) => t.assigneeId === user.uid);
    return base
      .filter((t) => {
        if (statusFilter === 'Overdue') return isOverdue(t.deadline, t.status);
        if (statusFilter !== 'All' && t.status !== statusFilter) return false;
        if (priorityFilter !== 'All' && t.priority !== priorityFilter) return false;
        const q = search.trim().toLowerCase();
        if (q) {
          return (
            t.title.toLowerCase().includes(q) ||
            t.assigneeName.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => a.deadline.localeCompare(b.deadline));
  }, [tasks, canAssign, user.uid, statusFilter, priorityFilter, search]);

  const openCreateModal = () => {
    setEditingTask(null);
    setTitle('');
    setDescription('');
    setDeliverables('');
    setAssigneeId(staff[0]?.uid || user.uid);
    setPriority('Medium');
    setDeadline(offsetDateISO(3));
    setEditStatus('Pending');
    setCreateOpen(true);
  };

  const openEditModal = (task: TaskItem) => {
    setEditingTask(task);
    setTitle(task.title);
    setDescription(task.description);
    setDeliverables(task.deliverables);
    setAssigneeId(task.assigneeId);
    setPriority(task.priority);
    setDeadline(task.deadline);
    setEditStatus(task.status);
    setCreateOpen(true);
  };

  const openDetailModal = async (task: TaskItem) => {
    setSelectedTask(task);
    setDetailStatus(task.status);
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

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please enter a task title.', 'error');
      return;
    }
    const targetStaff = staff.find((s) => s.uid === assigneeId);
    const resolvedAssigneeId = targetStaff?.uid || user.uid;
    const resolvedAssigneeName = targetStaff?.displayName || user.displayName;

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
                    priority,
                    status: editStatus,
                    deadline,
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
            priority,
            status: 'Pending',
            deadline,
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
          priority,
          status: editStatus,
          deadline,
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
          priority,
          deadline,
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

  const handleUpdateStatus = async () => {
    if (!selectedTask) return;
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

      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((t) =>
            t.id === selectedTask.id
              ? {
                  ...t,
                  status: detailStatus,
                  ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
                }
              : t,
          ),
        );
        setSelectedTask((prev) =>
          prev
            ? {
                ...prev,
                status: detailStatus,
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
            note: evidence
              ? `Status updated to ${detailStatus} with evidence (${evidence.name}).`
              : `Status updated to ${detailStatus}.`,
            statusChange: detailStatus,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
        showToast('Task status updated (sample preview).');
      } else {
        await updateTaskStatus(user, selectedTask.id, selectedTask.title, detailStatus, evidence);
        setSelectedTask((prev) =>
          prev
            ? {
                ...prev,
                status: detailStatus,
                ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
              }
            : null,
        );
        showToast('Task status saved.');
        onRefresh();
        await openDetailModal({
          ...selectedTask,
          status: detailStatus,
          ...(evidence ? { evidenceName: evidence.name, evidenceUrl: evidence.url } : {}),
        });
      }
      setEvidenceFile(null);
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

  const isLockedForUser = (task: TaskItem) =>
    task.status === 'Completed' && user.role !== 'Admin';

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks or assignee…"
            aria-label="Search tasks"
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="All">All priorities</option>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>{p} priority</option>
            ))}
          </select>

          {canAssign && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              New task
            </button>
          )}
        </div>
      </div>

      {/* Status Segmented Filter */}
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

      {/* Tasks List */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        {visibleTasks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-gray-900">No tasks match your view</p>
            <p className="mt-1 text-sm text-gray-500">
              {canAssign
                ? 'Create a task to assign daily hub activities and track progress.'
                : 'Tasks assigned to you will appear here.'}
            </p>
            {canAssign && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Create first task
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="px-5 py-3">Task</th>
                  <th className="px-4 py-3">Assignee</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-5 py-3 text-right">Deadline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visibleTasks.map((task) => {
                  const late = isOverdue(task.deadline, task.status);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => openDetailModal(task)}
                      className="cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-gray-900">{task.title}</p>
                        <p className="mt-0.5 text-xs text-gray-500">
                          {task.evidenceName ? `Evidence: ${task.evidenceName}` : task.deliverables || 'Click to view details'}
                          {task.isSample ? ' · Sample' : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-gray-700 whitespace-nowrap">
                        {task.assigneeName}
                      </td>
                      <td className={`px-4 py-3.5 font-medium whitespace-nowrap ${statusTextClass(task.status)}`}>
                        {task.status}
                      </td>
                      <td className="px-4 py-3.5 text-gray-600 whitespace-nowrap">
                        <span className={task.priority === 'High' ? 'font-medium text-orange-700' : ''}>
                          {task.priority}
                        </span>
                      </td>
                      <td
                        className={`px-5 py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap ${
                          late ? 'font-semibold text-orange-700' : 'text-gray-600'
                        }`}
                      >
                        {late ? `Overdue · ${formatShortDate(task.deadline)}` : formatShortDate(task.deadline)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Task Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editingTask ? 'Edit task' : 'Create new task'}
        subtitle="Keep descriptions concise and specify what done looks like."
      >
        <form onSubmit={handleSaveTask} className="space-y-4">
          <div>
            <label htmlFor="task-title" className="block text-sm font-medium text-gray-700">
              Task title
            </label>
            <input
              id="task-title"
              required
              maxLength={140}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Confirm vendor invoices for January"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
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
                      {member.displayName} ({member.role})
                    </option>
                  ))
                )}
              </select>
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
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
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
            {editingTask && (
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
            )}
          </div>

          <div>
            <label htmlFor="task-desc" className="block text-sm font-medium text-gray-700">
              Description
            </label>
            <textarea
              id="task-desc"
              rows={3}
              maxLength={1200}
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
              maxLength={600}
              value={deliverables}
              onChange={(e) => setDeliverables(e.target.value)}
              placeholder="e.g. Signed receipt uploaded to Records"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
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
            ? `${selectedTask.assigneeName} · ${selectedTask.priority} priority · Due ${formatShortDate(selectedTask.deadline)}`
            : ''
        }
        size="lg"
      >
        {selectedTask && (
          <div className="space-y-6">
            <div className="space-y-2 text-sm">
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
                    onClick={handleUpdateStatus}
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
                  maxLength={800}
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
