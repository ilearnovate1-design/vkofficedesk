import { useMemo, useState } from 'react';
import { Package, Plus, Search, Trash2, Upload } from 'lucide-react';
import {
  INVENTORY_CATEGORIES,
  INVENTORY_CONDITIONS,
  type CurrentUserContext,
  type InventoryCondition,
  type InventoryItem,
} from '../types';
import { formatFriendlyFirebaseError, uploadOfficeFile } from '../lib/firebase';
import { deleteInventoryItem, saveInventoryItem } from '../lib/workspaceData';
import { formatShortDate, todayISO } from '../lib/dateUtils';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface InventoryViewProps {
  user: CurrentUserContext;
  items: InventoryItem[];
  onPreviewMutate?: (updater: (prev: InventoryItem[]) => InventoryItem[]) => void;
  onRefresh: () => void;
}

function conditionColor(condition: InventoryCondition): string {
  if (condition === 'Needs Repair' || condition === 'Out of Service') return 'text-orange-700 font-medium';
  if (condition === 'Fair') return 'text-amber-700';
  return 'text-gray-700';
}

export function InventoryView({ user, items, onPreviewMutate, onRefresh }: InventoryViewProps) {
  const { showToast } = useToast();
  const canManage = user.role === 'Admin' || user.role === 'Management';

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [conditionFilter, setConditionFilter] = useState<InventoryCondition | 'All'>('All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<InventoryItem | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<InventoryItem | null>(null);
  const [busy, setBusy] = useState(false);

  // Form
  const [name, setName] = useState('');
  const [category, setCategory] = useState(INVENTORY_CATEGORIES[0]);
  const [quantity, setQuantity] = useState(1);
  const [condition, setCondition] = useState<InventoryCondition>('Good');
  const [location, setLocation] = useState('');
  const [dateRecorded, setDateRecorded] = useState(todayISO());
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (conditionFilter !== 'All' && item.condition !== conditionFilter) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.location.toLowerCase().includes(q) ||
          item.notes.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [items, search, categoryFilter, conditionFilter]);

  const openAdd = () => {
    setEditing(null);
    setName('');
    setCategory(INVENTORY_CATEGORIES[0]);
    setQuantity(1);
    setCondition('Good');
    setLocation('');
    setDateRecorded(todayISO());
    setNotes('');
    setPhotoFile(null);
    setModalOpen(true);
  };

  const openEdit = (item: InventoryItem) => {
    setEditing(item);
    setName(item.name);
    setCategory(item.category);
    setQuantity(item.quantity);
    setCondition(item.condition);
    setLocation(item.location);
    setDateRecorded(item.dateRecorded);
    setNotes(item.notes);
    setPhotoFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !location.trim()) {
      showToast('Item name and location are required.', 'error');
      return;
    }
    setBusy(true);
    try {
      let photoUrl = editing?.photoUrl;
      let photoPath = editing?.photoPath;

      if (photoFile) {
        if (user.isPreviewMode) {
          photoUrl = URL.createObjectURL(photoFile);
        } else {
          try {
            const up = await uploadOfficeFile('inventory', editing?.id || `item_${Date.now()}`, photoFile);
            photoUrl = up.url;
            photoPath = up.path;
          } catch (err) {
            showToast(formatFriendlyFirebaseError(err), 'error');
            setBusy(false);
            return;
          }
        }
      }

      if (user.isPreviewMode && onPreviewMutate) {
        if (editing) {
          onPreviewMutate((prev) =>
            prev.map((i) =>
              i.id === editing.id
                ? { ...i, name: name.trim(), category, quantity, condition, location: location.trim(), dateRecorded, notes: notes.trim(), photoUrl }
                : i,
            ),
          );
          showToast('Asset updated (sample preview).');
        } else {
          onPreviewMutate((prev) => [
            {
              id: `inv_${Date.now()}`,
              name: name.trim(),
              category,
              quantity,
              condition,
              location: location.trim(),
              dateRecorded,
              notes: notes.trim(),
              photoUrl,
              accessLevel: 'all',
              recordedBy: user.uid,
              isSample: true,
            },
            ...prev,
          ]);
          showToast('Asset recorded (sample preview).');
        }
      } else {
        await saveInventoryItem(user, {
          id: editing?.id,
          name,
          category,
          quantity,
          condition,
          location,
          dateRecorded,
          notes,
          photoUrl,
          photoPath,
        });
        showToast(editing ? 'Asset updated.' : 'Asset added to register.');
        onRefresh();
      }
      setModalOpen(false);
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
        onPreviewMutate((prev) => prev.filter((i) => i.id !== confirmDelete.id));
        showToast('Asset removed (sample preview).');
      } else {
        await deleteInventoryItem(confirmDelete.id);
        showToast('Asset deleted.');
        onRefresh();
      }
      setConfirmDelete(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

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
            placeholder="Search asset or location…"
            aria-label="Search inventory"
            className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700"
          >
            <option value="All">All categories</option>
            {INVENTORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select
            aria-label="Filter by condition"
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value as InventoryCondition | 'All')}
            className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700"
          >
            <option value="All">All conditions</option>
            {INVENTORY_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          {canManage && (
            <button
              type="button"
              onClick={openAdd}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Add asset
            </button>
          )}
        </div>
      </div>

      {/* Register Table */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-gray-900">No inventory items recorded</p>
            <p className="mt-1 text-sm text-gray-500">
              Track hub laptops, chairs, AV equipment, and supplies in one simple register.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={openAdd}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-4 w-4" />
                Record first asset
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="px-5 py-3">Item</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3">Condition</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Recorded</th>
                  {canManage && <th className="px-5 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        {item.photoUrl ? (
                          <img
                            src={item.photoUrl}
                            alt={item.name}
                            referrerPolicy="no-referrer"
                            className="h-10 w-10 shrink-0 rounded-lg border border-gray-200 object-cover"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-gray-50 text-gray-400">
                            <Package className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900">
                            {item.name}
                            {item.isSample && (
                              <span className="ml-1.5 text-xs font-normal text-gray-400">Sample</span>
                            )}
                          </p>
                          {item.notes && <p className="truncate text-xs text-gray-500 max-w-xs">{item.notes}</p>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3.5 text-gray-600 whitespace-nowrap">{item.category}</td>
                    <td className="px-4 py-3.5 text-right font-mono text-gray-900 tabular-nums">{item.quantity}</td>
                    <td className={`px-4 py-3.5 whitespace-nowrap ${conditionColor(item.condition)}`}>{item.condition}</td>
                    <td className="px-4 py-3.5 text-gray-700 whitespace-nowrap">{item.location}</td>
                    <td className="px-4 py-3.5 font-mono text-xs text-gray-500 tabular-nums whitespace-nowrap">
                      {formatShortDate(item.dateRecorded)}
                    </td>
                    {canManage && (
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEdit(item)}
                            className="text-xs font-medium text-blue-600 hover:text-blue-700"
                          >
                            Edit
                          </button>
                          {user.role === 'Admin' && (
                            <button
                              type="button"
                              aria-label={`Delete ${item.name}`}
                              onClick={() => setConfirmDelete(item)}
                              className="text-gray-400 hover:text-orange-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Asset Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit asset' : 'Add office asset'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label htmlFor="inv-name" className="block text-sm font-medium text-gray-700">Item name</label>
            <input id="inv-name" required maxLength={140} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="inv-cat" className="block text-sm font-medium text-gray-700">Category</label>
              <select id="inv-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {INVENTORY_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="inv-qty" className="block text-sm font-medium text-gray-700">Quantity</label>
              <input id="inv-qty" type="number" min={0} max={100000} required value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="inv-cond" className="block text-sm font-medium text-gray-700">Condition</label>
              <select id="inv-cond" value={condition} onChange={(e) => setCondition(e.target.value as InventoryCondition)} className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">
                {INVENTORY_CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="inv-date" className="block text-sm font-medium text-gray-700">Date recorded</label>
              <input id="inv-date" type="date" required value={dateRecorded} onChange={(e) => setDateRecorded(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label htmlFor="inv-loc" className="block text-sm font-medium text-gray-700">Location</label>
            <input id="inv-loc" required maxLength={120} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Studio B, Reception" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="inv-notes" className="block text-sm font-medium text-gray-700">Notes</label>
            <textarea id="inv-notes" rows={2} maxLength={800} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="inv-photo" className="block text-sm font-medium text-gray-700">Optional photograph</label>
            <label htmlFor="inv-photo" className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
              <Upload className="h-4 w-4 text-gray-400" />
              <span className="truncate">{photoFile ? photoFile.name : 'Choose an image file'}</span>
              <input id="inv-photo" type="file" accept="image/*" className="sr-only" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">Cancel</button>
            <button type="submit" disabled={busy} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Saving…' : 'Save asset'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete asset"
        message={`Delete "${confirmDelete?.name}" from the inventory register?`}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(null)}
        busy={busy}
      />
    </div>
  );
}
