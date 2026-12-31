import { useEffect, useMemo, useState } from 'react';
import { CheckSquare, ExternalLink, FileText, Lock, Plus, Search, Square, Trash2, Upload } from 'lucide-react';
import {
  emptyChecklist,
  READINESS_ITEMS,
  RECORD_CATEGORIES,
  type AccessLevel,
  type AccountingSettings,
  type CurrentUserContext,
  type FinanceEntry,
  type OfficeRecord,
  type ReadinessChecklist,
  type RecordCategory,
} from '../types';
import { formatFriendlyFirebaseError, uploadOfficeFile } from '../lib/firebase';
import { deleteOfficeRecord, saveOfficeRecord } from '../lib/workspaceData';
import { formatFileSize, formatShortDate, todayISO } from '../lib/dateUtils';
import { AccountingView } from './AccountingView';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

type RecordsTab = 'documents' | 'accounting';

interface RecordsViewProps {
  user: CurrentUserContext;
  records: OfficeRecord[];
  financeEntries: FinanceEntry[];
  accountingSettings: AccountingSettings;
  initialTab?: RecordsTab;
  openCreateSignal: number;
  openFinanceCreateSignal: number;
  onAccountingSettingsChange: (next: AccountingSettings) => void;
  onPreviewMutate?: (updater: (prev: OfficeRecord[]) => OfficeRecord[]) => void;
  onPreviewFinanceMutate?: (updater: (prev: FinanceEntry[]) => FinanceEntry[]) => void;
  onRefresh: () => void;
}

export function RecordsView({
  user,
  records,
  financeEntries,
  accountingSettings,
  initialTab = 'documents',
  openCreateSignal,
  openFinanceCreateSignal,
  onAccountingSettingsChange,
  onPreviewMutate,
  onPreviewFinanceMutate,
  onRefresh,
}: RecordsViewProps) {
  const { showToast } = useToast();
  const isAdmin = user.role === 'Admin';
  const isManagement = user.role === 'Admin' || user.role === 'Management';

  const [tab, setTab] = useState<RecordsTab>(initialTab);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<RecordCategory | 'All'>('All');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OfficeRecord | null>(null);
  const [viewing, setViewing] = useState<OfficeRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<OfficeRecord | null>(null);
  const [busy, setBusy] = useState(false);

  // Form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<RecordCategory>('Administrative documents');
  const [description, setDescription] = useState('');
  const [recordDate, setRecordDate] = useState(todayISO());
  const [accessLevel, setAccessLevel] = useState<AccessLevel>('all');
  const [file, setFile] = useState<File | null>(null);
  const [fileLink, setFileLink] = useState('');
  const [checklist, setChecklist] = useState<ReadinessChecklist>(emptyChecklist());

  useEffect(() => {
    if (openCreateSignal > 0) {
      setTab('documents');
      openAdd();
    }
  }, [openCreateSignal]);

  useEffect(() => {
    if (openFinanceCreateSignal > 0) {
      setTab('accounting');
    }
  }, [openFinanceCreateSignal]);

  const visibleRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => {
        if (r.accessLevel === 'admin' && !isAdmin) return false;
        if (r.accessLevel === 'management' && !isManagement) return false;
        if (categoryFilter !== 'All' && r.category !== categoryFilter) return false;
        if (q) {
          return (
            r.title.toLowerCase().includes(q) ||
            r.description.toLowerCase().includes(q) ||
            (r.fileName || '').toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => b.recordDate.localeCompare(a.recordDate));
  }, [records, isAdmin, isManagement, categoryFilter, search]);

  const openAdd = (presetCategory?: RecordCategory) => {
    setEditing(null);
    setTitle('');
    setCategory(presetCategory || 'Administrative documents');
    setDescription('');
    setRecordDate(todayISO());
    setAccessLevel('all');
    setFile(null);
    setFileLink('');
    setChecklist(emptyChecklist());
    setModalOpen(true);
  };

  const openEdit = (rec: OfficeRecord) => {
    setEditing(rec);
    setTitle(rec.title);
    setCategory(rec.category);
    setDescription(rec.description);
    setRecordDate(rec.recordDate);
    setAccessLevel(rec.accessLevel);
    setFile(null);
    setFileLink(rec.fileUrl || '');
    setChecklist(rec.checklist ? { ...rec.checklist } : emptyChecklist());
    setModalOpen(true);
  };

  const toggleChecklistItem = (key: keyof ReadinessChecklist) => {
    setChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const checklistProgress = (c?: ReadinessChecklist) => {
    if (!c) return { done: 0, total: READINESS_ITEMS.length };
    const done = READINESS_ITEMS.filter((item) => c[item.key]).length;
    return { done, total: READINESS_ITEMS.length };
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please enter a record title.', 'error');
      return;
    }
    setBusy(true);
    try {
      let fileName = editing?.fileName;
      let fileUrl = editing?.fileUrl;
      let filePath = editing?.filePath;
      let fileSize = editing?.fileSize;

      if (file) {
        if (user.isPreviewMode) {
          fileName = file.name;
          fileSize = file.size;
        } else {
          try {
            const up = await uploadOfficeFile('records', editing?.id || `rec_${Date.now()}`, file);
            fileName = up.name;
            fileUrl = up.url;
            filePath = up.path;
            fileSize = up.size;
          } catch (err) {
            showToast(formatFriendlyFirebaseError(err), 'error');
            setBusy(false);
            return;
          }
        }
      } else if (fileLink.trim()) {
        fileUrl = fileLink.trim();
        if (!fileName) fileName = fileLink.trim().slice(0, 120);
      }

      const finalChecklist =
        category === 'Programme readiness checklists' ? checklist : undefined;

      if (user.isPreviewMode && onPreviewMutate) {
        if (editing) {
          onPreviewMutate((prev) =>
            prev.map((r) =>
              r.id === editing.id
                ? {
                    ...r,
                    title: title.trim(),
                    category,
                    description: description.trim(),
                    recordDate,
                    accessLevel,
                    fileName,
                    fileUrl,
                    fileSize,
                    checklist: finalChecklist,
                  }
                : r,
            ),
          );
          showToast('Record updated (sample preview).');
        } else {
          onPreviewMutate((prev) => [
            {
              id: `rec_${Date.now()}`,
              title: title.trim(),
              category,
              description: description.trim(),
              recordDate,
              accessLevel,
              fileName,
              fileUrl,
              fileSize,
              checklist: finalChecklist,
              uploadedBy: user.uid,
              uploadedByName: user.displayName,
              isSample: true,
            },
            ...prev,
          ]);
          showToast('Record saved (sample preview).');
        }
      } else {
        await saveOfficeRecord(user, {
          id: editing?.id,
          title,
          category,
          description,
          recordDate,
          accessLevel,
          fileName,
          fileUrl,
          filePath,
          fileSize,
          checklist: finalChecklist,
        });
        showToast(editing ? 'Record updated.' : 'Record added.');
        onRefresh();
      }
      setModalOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLiveChecklist = async (rec: OfficeRecord, key: keyof ReadinessChecklist) => {
    if (!isManagement && rec.uploadedBy !== user.uid) return;
    const nextChecklist: ReadinessChecklist = {
      ...(rec.checklist || emptyChecklist()),
      [key]: !rec.checklist?.[key],
    };
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) =>
          prev.map((r) => (r.id === rec.id ? { ...r, checklist: nextChecklist } : r)),
        );
        setViewing({ ...rec, checklist: nextChecklist });
      } else {
        await saveOfficeRecord(user, {
          id: rec.id,
          title: rec.title,
          category: rec.category,
          description: rec.description,
          recordDate: rec.recordDate,
          accessLevel: rec.accessLevel,
          fileName: rec.fileName,
          fileUrl: rec.fileUrl,
          filePath: rec.filePath,
          fileSize: rec.fileSize,
          checklist: nextChecklist,
        });
        setViewing({ ...rec, checklist: nextChecklist });
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewMutate) {
        onPreviewMutate((prev) => prev.filter((r) => r.id !== confirmDelete.id));
        showToast('Record deleted (sample preview).');
      } else {
        await deleteOfficeRecord(confirmDelete.id);
        showToast('Record deleted.');
        onRefresh();
      }
      setConfirmDelete(null);
      setViewing(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top-level Records / Accounting Switch */}
      <div className="no-print flex items-center gap-1 rounded-lg bg-gray-200/70 p-1 w-fit">
        <button
          type="button"
          onClick={() => setTab('documents')}
          className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
            tab === 'documents' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          Documents
        </button>
        <button
          type="button"
          onClick={() => setTab('accounting')}
          className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
            tab === 'accounting' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          Accounting
        </button>
      </div>

      {tab === 'accounting' ? (
        <AccountingView
          user={user}
          entries={financeEntries}
          settings={accountingSettings}
          openCreateSignal={openFinanceCreateSignal}
          onSettingsChange={onAccountingSettingsChange}
          onPreviewEntriesMutate={onPreviewFinanceMutate}
          onPreviewSaveRecord={
            user.isPreviewMode && onPreviewMutate
              ? (rec) => onPreviewMutate((prev) => [rec, ...prev])
              : undefined
          }
          onRefresh={onRefresh}
        />
      ) : (
        <>
      {/* Toolbar */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents or checklists…"
            aria-label="Search records"
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openAdd('Programme readiness checklists')}
            className="rounded-lg border border-gray-200 bg-white px-3.5 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
          >
            New readiness checklist
          </button>
          <button
            type="button"
            onClick={() => openAdd()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Upload record
          </button>
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-gray-200/70 p-1 w-fit max-w-full overflow-x-auto">
        <button
          type="button"
          onClick={() => setCategoryFilter('All')}
          className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
            categoryFilter === 'All' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          All
        </button>
        {RECORD_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategoryFilter(cat)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
              categoryFilter === cat ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Records List */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        {visibleRecords.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-gray-900">No office records found</p>
            <p className="mt-1 text-sm text-gray-500">
              Upload documents, meeting minutes, invoices, or start a programme readiness checklist.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {visibleRecords.map((rec) => {
              const prog = rec.checklist ? checklistProgress(rec.checklist) : null;
              return (
                <li
                  key={rec.id}
                  onClick={() => setViewing(rec)}
                  className="flex cursor-pointer flex-col gap-2 px-5 py-4 transition-colors hover:bg-gray-50 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 shrink-0 text-gray-400">
                      {rec.category === 'Programme readiness checklists' ? (
                        <CheckSquare className="h-4 w-4 text-amber-600" />
                      ) : (
                        <FileText className="h-4 w-4 text-blue-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-900">
                        {rec.title}
                        {rec.isSample && (
                          <span className="ml-2 text-xs font-normal text-gray-400">Sample</span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {rec.category}
                        {rec.fileName ? ` · ${rec.fileName}` : ''}
                        {rec.fileSize ? ` (${formatFileSize(rec.fileSize)})` : ''}
                        {rec.accessLevel !== 'all' && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 text-orange-700">
                            · <Lock className="inline h-3 w-3" />{' '}
                            {rec.accessLevel === 'admin' ? 'Admin only' : 'Management'}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-4 text-xs text-gray-500 sm:text-right">
                    {prog && (
                      <span className={`font-mono font-medium tabular-nums ${prog.done === prog.total ? 'text-blue-700' : 'text-amber-700'}`}>
                        {prog.done}/{prog.total} ready
                      </span>
                    )}
                    <span className="font-mono tabular-nums whitespace-nowrap">
                      {formatShortDate(rec.recordDate)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* View Record / Interactive Readiness Checklist Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing?.title || ''}
        subtitle={
          viewing
            ? `${viewing.category} · ${formatShortDate(viewing.recordDate)} · Uploaded by ${viewing.uploadedByName}`
            : ''
        }
        size="lg"
      >
        {viewing && (
          <div className="space-y-5">
            <p className="text-sm leading-relaxed text-gray-700">
              {viewing.description || 'No description provided.'}
            </p>

            {viewing.fileName && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{viewing.fileName}</p>
                  {viewing.fileSize && (
                    <p className="text-xs text-gray-500 tabular-nums">{formatFileSize(viewing.fileSize)}</p>
                  )}
                </div>
                {viewing.fileUrl && (
                  <a
                    href={viewing.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    Open file
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}

            {viewing.category === 'Programme readiness checklists' && (
              <div className="border-t border-gray-200 pt-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-gray-900">Programme readiness checklist</h3>
                  <span className="font-mono text-xs font-medium text-gray-600 tabular-nums">
                    {checklistProgress(viewing.checklist).done} / {READINESS_ITEMS.length} complete
                  </span>
                </div>
                <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200">
                  {READINESS_ITEMS.map((item) => {
                    const checked = Boolean(viewing.checklist?.[item.key]);
                    const editable = isManagement || viewing.uploadedBy === user.uid;
                    return (
                      <li key={item.key}>
                        <button
                          type="button"
                          disabled={!editable}
                          onClick={() => handleToggleLiveChecklist(viewing, item.key)}
                          className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50 disabled:cursor-default"
                        >
                          {checked ? (
                            <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                          ) : (
                            <Square className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
                          )}
                          <div>
                            <p className={`text-sm font-medium ${checked ? 'text-gray-900' : 'text-gray-700'}`}>
                              {item.label}
                            </p>
                            <p className="text-xs text-gray-500">{item.hint}</p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {(isManagement || viewing.uploadedBy === user.uid) && (
              <div className="flex items-center justify-between border-t border-gray-100 pt-4">
                {isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(viewing)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:text-orange-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete record
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => {
                    const r = viewing;
                    setViewing(null);
                    openEdit(r);
                  }}
                  className="rounded-lg border border-gray-200 px-3.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                >
                  Edit record
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Add / Edit Record Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit office record' : 'Upload office record'}
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="rec-title" className="block text-sm font-medium text-gray-700">Title</label>
            <input id="rec-title" required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="rec-cat" className="block text-sm font-medium text-gray-700">Category</label>
              <select id="rec-cat" value={category} onChange={(e) => setCategory(e.target.value as RecordCategory)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {RECORD_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="rec-date" className="block text-sm font-medium text-gray-700">Document date</label>
              <input id="rec-date" type="date" required value={recordDate} onChange={(e) => setRecordDate(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>

          {isManagement && (
            <div>
              <label htmlFor="rec-access" className="block text-sm font-medium text-gray-700">Access permission</label>
              <select id="rec-access" value={accessLevel} onChange={(e) => setAccessLevel(e.target.value as AccessLevel)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                <option value="all">All staff</option>
                <option value="management">Management &amp; Admin only</option>
                {isAdmin && <option value="admin">Admin only (confidential)</option>}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="rec-desc" className="block text-sm font-medium text-gray-700">Description</label>
            <textarea id="rec-desc" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>

          {category === 'Programme readiness checklists' && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <p className="text-xs font-semibold text-gray-800">Programme readiness checklist</p>
              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                {READINESS_ITEMS.map((item) => (
                  <label key={item.key} className="flex cursor-pointer items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={checklist[item.key]}
                      onChange={() => toggleChecklistItem(item.key)}
                      className="mt-0.5 h-4 w-4 rounded border-gray-300 text-blue-600"
                    />
                    <span>
                      <span className="font-medium text-gray-900">{item.label}</span>
                      <span className="block text-xs text-gray-500">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="rec-file" className="block text-sm font-medium text-gray-700">Upload file (optional)</label>
              <label htmlFor="rec-file" className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
                <Upload className="h-4 w-4 shrink-0 text-gray-400" />
                <span className="truncate">{file ? file.name : 'Choose PDF, Doc, or Image'}</span>
                <input id="rec-file" type="file" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </label>
            </div>
            <div>
              <label htmlFor="rec-link" className="block text-sm font-medium text-gray-700">Or document link</label>
              <input id="rec-link" type="url" value={fileLink} onChange={(e) => setFileLink(e.target.value)} placeholder="https://..." className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Save record'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete record"
        message={`Delete "${confirmDelete?.title}"? This cannot be undone.`}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
        busy={busy}
      />
        </>
      )}
    </div>
  );
}
