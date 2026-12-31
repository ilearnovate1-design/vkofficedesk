import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Download,
  ExternalLink,
  FileArchive,
  Plus,
  Printer,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CURRENCY_SYMBOLS,
  EXPENSE_CATEGORIES,
  FINANCE_ACCOUNTS,
  FINANCE_CURRENCIES,
  INCOME_CATEGORIES,
  LIMITS,
  type AccountingSettings,
  type CurrentUserContext,
  type FinanceAccount,
  type FinanceCurrency,
  type FinanceEntry,
  type FinanceEntryType,
  type FinanceStatus,
  type OfficeRecord,
} from '../types';
import { formatFriendlyFirebaseError, uploadOfficeFile } from '../lib/firebase';
import {
  approveFinanceEntry,
  deleteFinanceEntry,
  saveAccountingSettings,
  saveFinanceEntry,
  saveOfficeRecord,
  voidFinanceEntry,
} from '../lib/workspaceData';
import {
  filterEntriesByRange,
  formatMoney,
  getLedgerDateRange,
  roundAmount,
  summarizeFinance,
  type LedgerPeriod,
} from '../lib/financeUtils';
import { formatShortDate, todayISO } from '../lib/dateUtils';
import { ConfirmDialog, Modal } from './ui/Modal';
import { useToast } from './ui/Toast';

interface AccountingViewProps {
  user: CurrentUserContext;
  entries: FinanceEntry[];
  settings: AccountingSettings;
  openCreateSignal: number;
  onSettingsChange: (next: AccountingSettings) => void;
  onPreviewEntriesMutate?: (updater: (prev: FinanceEntry[]) => FinanceEntry[]) => void;
  onPreviewSaveRecord?: (rec: OfficeRecord) => void;
  onRefresh: () => void;
}

type AccountingSubView = 'ledger' | 'cashbook' | 'categories';

function escapeCsv(val: string | number): string {
  const s = String(val ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function AccountingView({
  user,
  entries,
  settings,
  openCreateSignal,
  onSettingsChange,
  onPreviewEntriesMutate,
  onPreviewSaveRecord,
  onRefresh,
}: AccountingViewProps) {
  const { showToast } = useToast();
  const isAdmin = user.role === 'Admin';
  const isManagement = user.role === 'Admin' || user.role === 'Management';
  const today = todayISO();

  const [subView, setSubView] = useState<AccountingSubView>('ledger');
  const [period, setPeriod] = useState<LedgerPeriod>('month');
  const [anchorDate, setAnchorDate] = useState(today);
  const [currencyView, setCurrencyView] = useState<FinanceCurrency>(settings.defaultCurrency || 'NGN');

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'All' | FinanceEntryType>('All');
  const [accountFilter, setAccountFilter] = useState<'All' | FinanceAccount>('All');
  const [statusFilter, setStatusFilter] = useState<'Active' | 'Pending' | 'Voided' | 'All'>('All');

  // Modals
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FinanceEntry | null>(null);
  const [viewing, setViewing] = useState<FinanceEntry | null>(null);
  const [voidTarget, setVoidTarget] = useState<FinanceEntry | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<FinanceEntry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  // Entry form
  const [fType, setFType] = useState<FinanceEntryType>('Expense');
  const [fDate, setFDate] = useState(today);
  const [fTitle, setFTitle] = useState('');
  const [fCategory, setFCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [fAmount, setFAmount] = useState('');
  const [fCurrency, setFCurrency] = useState<FinanceCurrency>(settings.defaultCurrency || 'NGN');
  const [fAccount, setFAccount] = useState<FinanceAccount>('Cash / Petty Cash');
  const [fCounterparty, setFCounterparty] = useState('');
  const [fReference, setFReference] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [fStatus, setFStatus] = useState<FinanceStatus>(isManagement ? 'Recorded' : 'Pending');
  const [fFile, setFFile] = useState<File | null>(null);
  const [fLink, setFLink] = useState('');

  // Settings form
  const [sCurrency, setSCurrency] = useState<FinanceCurrency>(settings.defaultCurrency || 'NGN');
  const [sOpenCash, setSOpenCash] = useState(String(settings.openingCashBalance || 0));
  const [sOpenBank, setSOpenBank] = useState(String(settings.openingBankBalance || 0));

  useEffect(() => {
    setCurrencyView(settings.defaultCurrency || 'NGN');
  }, [settings.defaultCurrency]);

  useEffect(() => {
    if (openCreateSignal > 0) {
      openAdd('Expense');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openCreateSignal]);

  const range = useMemo(() => getLedgerDateRange(period, anchorDate), [period, anchorDate]);

  // Base entries scoped by role (Staff only see their own submitted entries)
  const roleScopedEntries = useMemo(
    () => (isManagement ? entries : entries.filter((e) => e.recordedBy === user.uid)),
    [entries, isManagement, user.uid],
  );

  // All-time totals for true account reconciliation balances
  const allTimeSummary = useMemo(
    () => summarizeFinance(roleScopedEntries, currencyView),
    [roleScopedEntries, currencyView],
  );

  // Period-filtered entries before search/status dropdowns (drives KPIs + cashbook + categories)
  const periodEntries = useMemo(
    () => filterEntriesByRange(roleScopedEntries, range.start, range.end),
    [roleScopedEntries, range.start, range.end],
  );

  const periodSummary = useMemo(
    () => summarizeFinance(periodEntries, currencyView),
    [periodEntries, currencyView],
  );

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return periodEntries
      .filter((e) => {
        if (e.currency !== currencyView) return false;
        if (typeFilter !== 'All' && e.type !== typeFilter) return false;
        if (accountFilter !== 'All' && e.account !== accountFilter) return false;
        if (statusFilter === 'Active' && (e.status === 'Voided' || e.status === 'Pending')) return false;
        if (statusFilter === 'Pending' && e.status !== 'Pending') return false;
        if (statusFilter === 'Voided' && e.status !== 'Voided') return false;
        if (q) {
          return (
            e.title.toLowerCase().includes(q) ||
            e.category.toLowerCase().includes(q) ||
            e.counterparty.toLowerCase().includes(q) ||
            e.reference.toLowerCase().includes(q) ||
            e.notes.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.title.localeCompare(a.title));
  }, [periodEntries, currencyView, typeFilter, accountFilter, statusFilter, search]);

  const cashBalance = roundAmount((settings.openingCashBalance || 0) + allTimeSummary.cashNet);
  const bankBalance = roundAmount((settings.openingBankBalance || 0) + allTimeSummary.bankNet);
  const combinedBalance = roundAmount(cashBalance + bankBalance);

  const openAdd = (presetType: FinanceEntryType = 'Expense') => {
    setEditing(null);
    setFType(presetType);
    setFDate(today);
    setFTitle('');
    setFCategory(presetType === 'Income' ? INCOME_CATEGORIES[0] : EXPENSE_CATEGORIES[0]);
    setFAmount('');
    setFCurrency(currencyView);
    setFAccount(presetType === 'Income' ? 'Bank Transfer' : 'Cash / Petty Cash');
    setFCounterparty('');
    setFReference('');
    setFNotes('');
    setFStatus(isManagement ? 'Recorded' : 'Pending');
    setFFile(null);
    setFLink('');
    setModalOpen(true);
  };

  const openEdit = (entry: FinanceEntry) => {
    setViewing(null);
    setEditing(entry);
    setFType(entry.type);
    setFDate(entry.date);
    setFTitle(entry.title);
    setFCategory(entry.category);
    setFAmount(String(entry.amount));
    setFCurrency(entry.currency);
    setFAccount(entry.account);
    setFCounterparty(entry.counterparty);
    setFReference(entry.reference);
    setFNotes(entry.notes);
    setFStatus(entry.status);
    setFFile(null);
    setFLink(entry.receiptUrl || '');
    setModalOpen(true);
  };

  const switchEntryType = (next: FinanceEntryType) => {
    setFType(next);
    const list = next === 'Income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
    if (!list.includes(fCategory)) setFCategory(list[0]);
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = roundAmount(parseFloat(fAmount));
    if (!fTitle.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      showToast('Enter a description and an amount greater than 0.', 'error');
      return;
    }

    setBusy(true);
    try {
      let receiptName = editing?.receiptName;
      let receiptUrl = editing?.receiptUrl;
      let receiptPath = editing?.receiptPath;

      if (fFile) {
        if (user.isPreviewMode) {
          receiptName = fFile.name;
        } else {
          try {
            const up = await uploadOfficeFile('records', `fin_${editing?.id || Date.now()}`, fFile);
            receiptName = up.name;
            receiptUrl = up.url;
            receiptPath = up.path;
          } catch (err) {
            showToast(formatFriendlyFirebaseError(err), 'error');
            setBusy(false);
            return;
          }
        }
      } else if (fLink.trim()) {
        receiptUrl = fLink.trim();
        if (!receiptName) receiptName = 'Attached receipt';
      }

      if (user.isPreviewMode && onPreviewEntriesMutate) {
        const resolvedStatus: FinanceStatus = isManagement ? fStatus : 'Pending';
        if (editing) {
          onPreviewEntriesMutate((prev) =>
            prev.map((item) =>
              item.id === editing.id
                ? {
                    ...item,
                    type: fType,
                    date: fDate,
                    title: fTitle.trim(),
                    category: fCategory,
                    amount: numericAmount,
                    currency: fCurrency,
                    account: fAccount,
                    counterparty: fCounterparty.trim(),
                    reference: fReference.trim(),
                    notes: fNotes.trim(),
                    status: resolvedStatus,
                    receiptName,
                    receiptUrl,
                  }
                : item,
            ),
          );
          showToast('Entry updated (sample preview).');
        } else {
          onPreviewEntriesMutate((prev) => [
            {
              id: `fin_${Date.now()}`,
              type: fType,
              date: fDate,
              title: fTitle.trim(),
              category: fCategory,
              amount: numericAmount,
              currency: fCurrency,
              account: fAccount,
              counterparty: fCounterparty.trim(),
              reference: fReference.trim(),
              notes: fNotes.trim(),
              status: resolvedStatus,
              receiptName,
              receiptUrl,
              recordedBy: user.uid,
              recordedByName: user.displayName,
              isSample: true,
            },
            ...prev,
          ]);
          showToast(
            isManagement
              ? `${fType} recorded (sample preview).`
              : 'Expense claim submitted for approval (sample preview).',
          );
        }
      } else {
        await saveFinanceEntry(user, {
          id: editing?.id,
          type: fType,
          date: fDate,
          title: fTitle,
          category: fCategory,
          amount: numericAmount,
          currency: fCurrency,
          account: fAccount,
          counterparty: fCounterparty,
          reference: fReference,
          notes: fNotes,
          status: isManagement ? fStatus : 'Pending',
          receiptName,
          receiptUrl,
          receiptPath,
        });
        showToast(
          editing
            ? 'Accounting entry updated.'
            : isManagement
              ? `${fType} recorded in ledger.`
              : 'Submitted for Management approval.',
        );
        onRefresh();
      }
      setCurrencyView(fCurrency);
      setModalOpen(false);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (entry: FinanceEntry) => {
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewEntriesMutate) {
        onPreviewEntriesMutate((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? { ...item, status: 'Approved', approvedBy: user.uid, approvedByName: user.displayName }
              : item,
          ),
        );
        setViewing((v) =>
          v && v.id === entry.id
            ? { ...v, status: 'Approved', approvedBy: user.uid, approvedByName: user.displayName }
            : v,
        );
        showToast('Entry approved (sample preview).');
      } else {
        await approveFinanceEntry(user, entry.id, entry.title);
        showToast('Entry approved and posted to balance.');
        setViewing(null);
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || !voidReason.trim()) {
      showToast('Please provide a reason for voiding this entry.', 'error');
      return;
    }
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewEntriesMutate) {
        onPreviewEntriesMutate((prev) =>
          prev.map((item) =>
            item.id === voidTarget.id
              ? { ...item, status: 'Voided', voidReason: voidReason.trim() }
              : item,
          ),
        );
        showToast('Entry voided (sample preview).');
      } else {
        await voidFinanceEntry(user, voidTarget.id, voidTarget.title, voidReason);
        showToast('Entry voided. Audit record retained.');
        onRefresh();
      }
      setVoidTarget(null);
      setVoidReason('');
      setViewing(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      if (user.isPreviewMode && onPreviewEntriesMutate) {
        onPreviewEntriesMutate((prev) => prev.filter((item) => item.id !== deleteTarget.id));
        showToast('Entry removed (sample preview).');
      } else {
        await deleteFinanceEntry(deleteTarget.id);
        showToast('Entry permanently deleted.');
        onRefresh();
      }
      setDeleteTarget(null);
      setViewing(null);
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const openCash = roundAmount(parseFloat(sOpenCash) || 0);
    const openBank = roundAmount(parseFloat(sOpenBank) || 0);
    setBusy(true);
    try {
      if (!user.isPreviewMode) {
        await saveAccountingSettings(user, {
          defaultCurrency: sCurrency,
          openingCashBalance: openCash,
          openingBankBalance: openBank,
        });
      }
      onSettingsChange({
        defaultCurrency: sCurrency,
        openingCashBalance: openCash,
        openingBankBalance: openBank,
        updatedBy: user.uid,
      });
      setCurrencyView(sCurrency);
      setSettingsOpen(false);
      showToast('Accounting settings saved.');
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Type',
      'Title',
      'Category',
      'Account',
      'Counterparty',
      'Reference',
      'Currency',
      'Amount',
      'Status',
      'Recorded By',
      'Notes',
    ].join(',');

    const rows = filteredEntries.map((e) =>
      [
        e.date,
        e.type,
        e.title,
        e.category,
        e.account,
        e.counterparty,
        e.reference,
        e.currency,
        e.type === 'Expense' ? -e.amount : e.amount,
        e.status,
        e.recordedByName,
        e.voidReason ? `${e.notes} [Voided: ${e.voidReason}]`.trim() : e.notes,
      ]
        .map(escapeCsv)
        .join(','),
    );

    const summaryFooter = [
      '',
      ['Summary', range.label, currencyView].map(escapeCsv).join(','),
      `Total Income,${periodSummary.income}`,
      `Total Expenses,${periodSummary.expense}`,
      `Net Cashflow,${periodSummary.net}`,
    ];

    const blob = new Blob([[header, ...rows, ...summaryFooter].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vk-accounts-${period}-${anchorDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Ledger CSV exported.');
  };

  const handleSaveSnapshot = async () => {
    setBusy(true);
    const title = `Financial Summary — ${range.label} (${currencyView})`;
    const desc = [
      `Period: ${range.label}.`,
      `Total Income: ${formatMoney(periodSummary.income, currencyView)}.`,
      `Total Expenses: ${formatMoney(periodSummary.expense, currencyView)}.`,
      `Net Cashflow: ${formatMoney(periodSummary.net, currencyView, true)}.`,
      `Pending Approvals: ${periodSummary.pendingCount} (${formatMoney(periodSummary.pendingAmount, currencyView)}).`,
      `Current Balances — Cash: ${formatMoney(cashBalance, currencyView)}, Bank/POS/Mobile: ${formatMoney(bankBalance, currencyView)}.`,
    ].join(' ');
    try {
      if (user.isPreviewMode && onPreviewSaveRecord) {
        onPreviewSaveRecord({
          id: `rec_fin_${Date.now()}`,
          title,
          category: 'Receipts and invoices',
          description: desc,
          recordDate: today,
          accessLevel: 'management',
          uploadedBy: user.uid,
          uploadedByName: user.displayName,
          isSample: true,
        });
        showToast('Financial snapshot saved to Documents (sample preview).');
      } else {
        await saveOfficeRecord(user, {
          title,
          category: 'Receipts and invoices',
          description: desc,
          recordDate: today,
          accessLevel: 'management',
        });
        showToast('Financial summary archived under Receipts and invoices.');
        onRefresh();
      }
    } catch (error) {
      showToast(formatFriendlyFirebaseError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const categoryMaxExpense = Math.max(1, ...periodSummary.expenseCategories.map((c) => c.total));
  const categoryMaxIncome = Math.max(1, ...periodSummary.incomeCategories.map((c) => c.total));
  const availableCategories = fType === 'Income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  return (
    <div className="space-y-5">
      {/* Top Action & Period Bar */}
      <div className="no-print flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white p-1 overflow-x-auto max-w-full">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'Week' },
                { id: 'month', label: 'Month' },
                { id: 'quarter', label: 'Quarter' },
                { id: 'year', label: 'Year' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  period === p.id ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {period !== 'all' && (
            <input
              type="date"
              aria-label="Reference date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 font-mono text-xs text-gray-700"
            />
          )}

          <select
            aria-label="Display currency"
            value={currencyView}
            onChange={(e) => setCurrencyView(e.target.value as FinanceCurrency)}
            className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700"
          >
            {FINANCE_CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c} ({CURRENCY_SYMBOLS[c]})
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setSCurrency(settings.defaultCurrency || 'NGN');
                setSOpenCash(String(settings.openingCashBalance || 0));
                setSOpenBank(String(settings.openingBankBalance || 0));
                setSettingsOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Balances
            </button>
          )}
          <button
            type="button"
            onClick={() => openAdd('Income')}
            disabled={!isManagement}
            className={`inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap ${
              !isManagement ? 'hidden' : ''
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            Record income
          </button>
          <button
            type="button"
            onClick={() => openAdd('Expense')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {isManagement ? 'Record expense' : 'Submit expense'}
          </button>
        </div>
      </div>

      {/* Staff scope note */}
      {!isManagement && (
        <p className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-xs text-gray-600">
          Submit office expenses or receipts here for Management approval. Full hub income and account balances are restricted to Management and Admin.
        </p>
      )}

      {/* Flat KPI Summary Strip */}
      {isManagement && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs font-medium text-gray-500">Income ({period})</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
              {formatMoney(periodSummary.income, currencyView)}
            </p>
            <p className="mt-1 text-xs text-gray-500">{range.label}</p>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs font-medium text-gray-500">Expenses ({period})</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-orange-700 tabular-nums">
              {formatMoney(periodSummary.expense, currencyView)}
            </p>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              Net: {formatMoney(periodSummary.net, currencyView, true)}
            </p>
          </div>

          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs font-medium text-gray-500">Current cash &amp; bank</p>
            <p className="mt-1.5 font-mono text-2xl font-semibold text-gray-900 tabular-nums">
              {formatMoney(combinedBalance, currencyView)}
            </p>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              Cash {formatMoney(cashBalance, currencyView)} · Bank {formatMoney(bankBalance, currencyView)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setStatusFilter(statusFilter === 'Pending' ? 'All' : 'Pending')}
            className="rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-gray-300"
          >
            <p className="text-xs font-medium text-gray-500">Pending approval</p>
            <p className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${periodSummary.pendingCount > 0 ? 'text-amber-700' : 'text-gray-900'}`}>
              {periodSummary.pendingCount}
            </p>
            <p className="mt-1 text-xs text-gray-500 tabular-nums">
              {formatMoney(periodSummary.pendingAmount, currencyView)} awaiting review
            </p>
          </button>
        </div>
      )}

      {/* Sub-view Switcher & Export Buttons */}
      <div className="no-print flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 rounded-lg bg-gray-200/70 p-1 w-fit">
          {(
            [
              { id: 'ledger', label: 'Transactions' },
              { id: 'cashbook', label: 'Daily summary' },
              ...(isManagement ? [{ id: 'categories', label: 'By category' }] : []),
            ] as { id: AccountingSubView; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubView(item.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                subView === item.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {isManagement && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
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
              Print
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveSnapshot}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              <FileArchive className="h-3.5 w-3.5" />
              Save snapshot
            </button>
          </div>
        )}
      </div>

      {/* Ledger Sub-view */}
      {subView === 'ledger' && (
        <div className="space-y-3">
          {/* Search & Filters */}
          <div className="no-print grid gap-2 sm:grid-cols-12">
            <div className="relative sm:col-span-5">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search title, category, vendor, or receipt ref…"
                aria-label="Search accounting entries"
                className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'All' | FinanceEntryType)}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 sm:col-span-2"
            >
              <option value="All">All types</option>
              <option value="Income">Income</option>
              <option value="Expense">Expense</option>
            </select>
            <select
              aria-label="Filter by payment account"
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value as 'All' | FinanceAccount)}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 sm:col-span-3"
            >
              <option value="All">All payment accounts</option>
              {FINANCE_ACCOUNTS.map((acc) => (
                <option key={acc} value={acc}>{acc}</option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'Active' | 'Pending' | 'Voided' | 'All')}
              className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium text-gray-700 sm:col-span-2"
            >
              <option value="All">All statuses</option>
              <option value="Active">Posted only</option>
              <option value="Pending">Pending</option>
              <option value="Voided">Voided</option>
            </select>
          </div>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                  <tr>
                    <th className="px-5 py-3">Date</th>
                    <th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Account</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-5 py-12 text-center text-sm text-gray-500">
                        No {currencyView} entries match this period or filter.
                      </td>
                    </tr>
                  ) : (
                    filteredEntries.map((entry) => {
                      const isIncome = entry.type === 'Income';
                      const isVoided = entry.status === 'Voided';
                      return (
                        <tr
                          key={entry.id}
                          onClick={() => setViewing(entry)}
                          className="cursor-pointer transition-colors hover:bg-gray-50"
                        >
                          <td className="px-5 py-3 font-mono text-xs text-gray-600 tabular-nums whitespace-nowrap">
                            {formatShortDate(entry.date)}
                          </td>
                          <td className="px-4 py-3">
                            <p className={`font-medium text-gray-900 ${isVoided ? 'line-through text-gray-400' : ''}`}>
                              {entry.title}
                              {entry.isSample && (
                                <span className="ml-2 text-xs font-normal text-gray-400">Sample</span>
                              )}
                            </p>
                            <p className="text-xs text-gray-500">
                              {entry.counterparty || entry.recordedByName}
                              {entry.reference ? ` · Ref ${entry.reference}` : ''}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-700 whitespace-nowrap">
                            {entry.category}
                          </td>
                          <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap">
                            {entry.account}
                          </td>
                          <td
                            className={`px-4 py-3 text-xs font-medium whitespace-nowrap ${
                              entry.status === 'Pending'
                                ? 'text-amber-700'
                                : entry.status === 'Voided'
                                  ? 'text-gray-400'
                                  : 'text-gray-700'
                            }`}
                          >
                            {entry.status}
                          </td>
                          <td
                            className={`px-5 py-3 text-right font-mono text-sm font-semibold tabular-nums whitespace-nowrap ${
                              isVoided
                                ? 'line-through text-gray-400'
                                : isIncome
                                  ? 'text-blue-700'
                                  : 'text-orange-700'
                            }`}
                          >
                            {formatMoney(isIncome ? entry.amount : -entry.amount, entry.currency, true)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Daily Closing Cashbook Sub-view */}
      {subView === 'cashbook' && (
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="border-b border-gray-100 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-gray-900">Daily income &amp; expense summary</h3>
            <p className="mt-0.5 text-xs text-gray-500">
              Posted entries ({currencyView}) grouped by day for quick end-of-day balancing.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium text-gray-500">
                <tr>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Entries</th>
                  <th className="px-4 py-3 text-right">Income</th>
                  <th className="px-4 py-3 text-right">Expenses</th>
                  <th className="px-5 py-3 text-right">Daily net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {periodSummary.dailyRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-10 text-center text-gray-500">
                      No posted transactions in this period.
                    </td>
                  </tr>
                ) : (
                  periodSummary.dailyRows.map((row) => {
                    const net = roundAmount(row.income - row.expense);
                    return (
                      <tr key={row.date} className="hover:bg-gray-50">
                        <td className="px-5 py-3 font-mono text-xs font-medium text-gray-900 tabular-nums">
                          {formatShortDate(row.date)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-gray-600 tabular-nums">
                          {row.count}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-medium text-blue-700 tabular-nums">
                          {row.income > 0 ? formatMoney(row.income, currencyView, true) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-medium text-orange-700 tabular-nums">
                          {row.expense > 0 ? formatMoney(-row.expense, currencyView, true) : '—'}
                        </td>
                        <td className={`px-5 py-3 text-right font-mono text-xs font-semibold tabular-nums ${net >= 0 ? 'text-gray-900' : 'text-orange-700'}`}>
                          {formatMoney(net, currencyView, true)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Category Breakdown Sub-view */}
      {subView === 'categories' && isManagement && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-semibold text-gray-900">Income by category</h3>
              <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                {formatMoney(periodSummary.income, currencyView)}
              </span>
            </div>
            {periodSummary.incomeCategories.length === 0 ? (
              <p className="py-8 text-center text-xs text-gray-500">No posted income in this period.</p>
            ) : (
              <ul className="mt-4 space-y-3.5">
                {periodSummary.incomeCategories.map((c) => {
                  const pct = Math.max(4, Math.round((c.total / categoryMaxIncome) * 100));
                  return (
                    <li key={c.category}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-gray-800">{c.category}</span>
                        <span className="font-mono font-medium text-gray-900 tabular-nums">
                          {formatMoney(c.total, currencyView)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full rounded-full bg-gray-100">
                        <div className="h-2 rounded-full bg-blue-600" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-semibold text-gray-900">Expenses by category</h3>
              <span className="font-mono text-xs font-semibold text-orange-700 tabular-nums">
                {formatMoney(periodSummary.expense, currencyView)}
              </span>
            </div>
            {periodSummary.expenseCategories.length === 0 ? (
              <p className="py-8 text-center text-xs text-gray-500">No posted expenses in this period.</p>
            ) : (
              <ul className="mt-4 space-y-3.5">
                {periodSummary.expenseCategories.map((c) => {
                  const pct = Math.max(4, Math.round((c.total / categoryMaxExpense) * 100));
                  return (
                    <li key={c.category}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-gray-800">{c.category}</span>
                        <span className="font-mono font-medium text-gray-900 tabular-nums">
                          {formatMoney(c.total, currencyView)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full rounded-full bg-gray-100">
                        <div className="h-2 rounded-full bg-orange-600" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Detail Modal */}
      <Modal
        open={Boolean(viewing)}
        onClose={() => setViewing(null)}
        title={viewing?.title || ''}
        subtitle={
          viewing
            ? `${viewing.type} · ${formatShortDate(viewing.date)} · ${viewing.account} · Recorded by ${viewing.recordedByName}`
            : ''
        }
        size="md"
      >
        {viewing && (
          <div className="space-y-4">
            <div className="flex items-baseline justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
              <span className="text-xs font-medium text-gray-600">
                {viewing.category} · {viewing.status}
              </span>
              <span
                className={`font-mono text-xl font-bold tabular-nums ${
                  viewing.status === 'Voided'
                    ? 'line-through text-gray-400'
                    : viewing.type === 'Income'
                      ? 'text-blue-700'
                      : 'text-orange-700'
                }`}
              >
                {formatMoney(viewing.type === 'Income' ? viewing.amount : -viewing.amount, viewing.currency, true)}
              </span>
            </div>

            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-gray-500">{viewing.type === 'Income' ? 'Received from' : 'Paid to / Vendor'}</dt>
                <dd className="mt-0.5 font-medium text-gray-900">{viewing.counterparty || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Receipt / Ref #</dt>
                <dd className="mt-0.5 font-mono text-xs text-gray-800">{viewing.reference || '—'}</dd>
              </div>
            </dl>

            {viewing.notes && (
              <div>
                <p className="text-xs text-gray-500">Notes</p>
                <p className="mt-1 text-sm text-gray-700">{viewing.notes}</p>
              </div>
            )}

            {viewing.approvedByName && (
              <p className="text-xs text-blue-800">
                Approved by <span className="font-medium">{viewing.approvedByName}</span>
              </p>
            )}

            {viewing.voidReason && (
              <p className="rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-900">
                <span className="font-medium">Voided:</span> {viewing.voidReason}
              </p>
            )}

            {viewing.receiptName && (
              <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-sm">
                <span className="truncate font-medium text-gray-800">{viewing.receiptName}</span>
                {viewing.receiptUrl && (
                  <a
                    href={viewing.receiptUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-3 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                  >
                    Open
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-4">
              <div className="flex items-center gap-3">
                {isManagement && viewing.status !== 'Voided' && (
                  <button
                    type="button"
                    onClick={() => {
                      setVoidTarget(viewing);
                      setVoidReason('');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:text-orange-800"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    Void entry
                  </button>
                )}
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(viewing)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-orange-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isManagement && viewing.status === 'Pending' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleApprove(viewing)}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Approve
                  </button>
                )}
                {(isManagement || (viewing.recordedBy === user.uid && viewing.status === 'Pending')) && (
                  <button
                    type="button"
                    onClick={() => openEdit(viewing)}
                    className="rounded-lg border border-gray-200 px-3.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                  >
                    Edit
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Add / Edit Entry Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Edit accounting entry' : fType === 'Income' ? 'Record income' : isManagement ? 'Record expense' : 'Submit expense claim'}
        subtitle={
          !isManagement
            ? 'Submitted as Pending for Management review and approval.'
            : 'Updates daily balances, cashbook summary, and operational reports automatically.'
        }
        size="lg"
      >
        <form onSubmit={handleSaveEntry} className="space-y-4">
          {/* Income / Expense Switch */}
          {isManagement && (
            <div className="grid grid-cols-2 gap-2 rounded-lg bg-gray-100 p-1">
              <button
                type="button"
                onClick={() => switchEntryType('Expense')}
                className={`rounded-md py-2 text-sm font-medium transition-colors ${
                  fType === 'Expense' ? 'bg-white text-orange-700 shadow-sm' : 'text-gray-600'
                }`}
              >
                Expense (Money Out)
              </button>
              <button
                type="button"
                onClick={() => switchEntryType('Income')}
                className={`rounded-md py-2 text-sm font-medium transition-colors ${
                  fType === 'Income' ? 'bg-white text-blue-700 shadow-sm' : 'text-gray-600'
                }`}
              >
                Income (Money In)
              </button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="fin-amount" className="block text-sm font-medium text-gray-700">Amount</label>
              <input
                id="fin-amount"
                type="number"
                required
                min="0.01"
                step="0.01"
                value={fAmount}
                onChange={(e) => setFAmount(e.target.value)}
                placeholder="0.00"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label htmlFor="fin-curr" className="block text-sm font-medium text-gray-700">Currency</label>
              <select
                id="fin-curr"
                value={fCurrency}
                onChange={(e) => setFCurrency(e.target.value as FinanceCurrency)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {FINANCE_CURRENCIES.map((c) => (
                  <option key={c} value={c}>{c} ({CURRENCY_SYMBOLS[c]})</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fin-date" className="block text-sm font-medium text-gray-700">Date</label>
              <input
                id="fin-date"
                type="date"
                required
                value={fDate}
                onChange={(e) => setFDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="fin-title" className="block text-sm font-medium text-gray-700">Description</label>
            <input
              id="fin-title"
              required
              maxLength={LIMITS.financeTitle}
              value={fTitle}
              onChange={(e) => setFTitle(e.target.value)}
              placeholder={fType === 'Income' ? 'e.g. Coworking weekly desk pass' : 'e.g. Diesel refill for generator'}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fin-cat" className="block text-sm font-medium text-gray-700">Category</label>
              <select
                id="fin-cat"
                value={fCategory}
                onChange={(e) => setFCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {availableCategories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fin-acc" className="block text-sm font-medium text-gray-700">Payment account</label>
              <select
                id="fin-acc"
                value={fAccount}
                onChange={(e) => setFAccount(e.target.value as FinanceAccount)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {FINANCE_ACCOUNTS.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fin-party" className="block text-sm font-medium text-gray-700">
                {fType === 'Income' ? 'Received from (optional)' : 'Paid to / Vendor (optional)'}
              </label>
              <input
                id="fin-party"
                maxLength={LIMITS.financeCounterparty}
                value={fCounterparty}
                onChange={(e) => setFCounterparty(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="fin-ref" className="block text-sm font-medium text-gray-700">Receipt / Ref # (optional)</label>
              <input
                id="fin-ref"
                maxLength={LIMITS.financeReference}
                value={fReference}
                onChange={(e) => setFReference(e.target.value)}
                placeholder="e.g. RCP-2045"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          {isManagement && (
            <div>
              <label htmlFor="fin-status" className="block text-sm font-medium text-gray-700">Posting status</label>
              <select
                id="fin-status"
                value={fStatus}
                onChange={(e) => setFStatus(e.target.value as FinanceStatus)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="Recorded">Recorded (post to balance)</option>
                <option value="Approved">Approved (post to balance)</option>
                <option value="Pending">Pending approval</option>
              </select>
            </div>
          )}

          <div>
            <label htmlFor="fin-notes" className="block text-sm font-medium text-gray-700">Notes (optional)</label>
            <textarea
              id="fin-notes"
              rows={2}
              maxLength={LIMITS.financeNotes}
              value={fNotes}
              onChange={(e) => setFNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fin-file" className="block text-sm font-medium text-gray-700">Receipt photo / PDF (optional)</label>
              <label htmlFor="fin-file" className="mt-1 flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
                <Upload className="h-4 w-4 shrink-0 text-gray-400" />
                <span className="truncate">{fFile ? fFile.name : 'Choose receipt file'}</span>
                <input id="fin-file" type="file" accept="image/*,.pdf" className="sr-only" onChange={(e) => setFFile(e.target.files?.[0] || null)} />
              </label>
            </div>
            <div>
              <label htmlFor="fin-link" className="block text-sm font-medium text-gray-700">Or receipt link</label>
              <input
                id="fin-link"
                type="url"
                value={fLink}
                onChange={(e) => setFLink(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? 'Saving…' : editing ? 'Save changes' : fType === 'Income' ? 'Save income' : isManagement ? 'Save expense' : 'Submit claim'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Void Reason Modal (Proper Accounting Audit Trail) */}
      <Modal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title="Void accounting entry"
        subtitle="Voided entries are excluded from totals while preserving the audit history."
        size="sm"
      >
        <form onSubmit={handleVoid} className="space-y-4">
          <p className="text-sm text-gray-700">
            Void <strong>{voidTarget?.title}</strong>?
          </p>
          <div>
            <label htmlFor="void-reason" className="block text-sm font-medium text-gray-700">Reason</label>
            <textarea
              id="void-reason"
              required
              rows={2}
              maxLength={LIMITS.financeVoidReason}
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g. Duplicate entry or payment refunded"
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setVoidTarget(null)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50"
            >
              Void entry
            </button>
          </div>
        </form>
      </Modal>

      {/* Opening Balances & Currency Settings Modal (Admin) */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Accounting balances & currency"
        subtitle="Set the hub default currency and opening balances to track live cash on hand and bank totals."
        size="sm"
      >
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div>
            <label htmlFor="set-curr" className="block text-sm font-medium text-gray-700">Default currency</label>
            <select
              id="set-curr"
              value={sCurrency}
              onChange={(e) => setSCurrency(e.target.value as FinanceCurrency)}
              className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              {FINANCE_CURRENCIES.map((c) => (
                <option key={c} value={c}>{c} ({CURRENCY_SYMBOLS[c]})</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="set-cash" className="block text-sm font-medium text-gray-700">Opening cash / petty cash balance</label>
            <input
              id="set-cash"
              type="number"
              step="0.01"
              value={sOpenCash}
              onChange={(e) => setSOpenCash(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label htmlFor="set-bank" className="block text-sm font-medium text-gray-700">Opening bank / POS / mobile balance</label>
            <input
              id="set-bank"
              type="number"
              step="0.01"
              value={sOpenBank}
              onChange={(e) => setSOpenBank(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setSettingsOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Save settings
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Permanently delete entry"
        message={`Delete "${deleteTarget?.title}"? For audit history, consider using Void instead.`}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        busy={busy}
      />
    </div>
  );
}
