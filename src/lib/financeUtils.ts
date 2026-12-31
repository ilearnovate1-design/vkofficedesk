import { CURRENCY_SYMBOLS, type FinanceCurrency, type FinanceEntry } from '../types';
import { getPeriodRange, inDateRange, todayISO } from './dateUtils';

export type LedgerPeriod = 'today' | 'week' | 'month' | 'quarter' | 'year' | 'all';

export function formatMoney(amount: number, currency: FinanceCurrency = 'NGN', showSign = false): string {
  const sym = CURRENCY_SYMBOLS[currency] || '';
  const abs = Math.abs(Number.isFinite(amount) ? amount : 0);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (amount < 0) return `-${sym}${formatted}`;
  if (showSign && amount > 0) return `+${sym}${formatted}`;
  return `${sym}${formatted}`;
}

export function roundAmount(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.round(raw * 100) / 100;
}

export function getLedgerDateRange(
  period: LedgerPeriod,
  anchorDate = todayISO(),
): { start: string; end: string; label: string } {
  if (period === 'today') {
    return { start: anchorDate, end: anchorDate, label: `Today (${anchorDate})` };
  }
  if (period === 'week') {
    return getPeriodRange('weekly', anchorDate);
  }
  if (period === 'month') {
    return getPeriodRange('monthly', anchorDate);
  }
  if (period === 'quarter') {
    return getPeriodRange('quarterly', anchorDate);
  }
  if (period === 'year') {
    const year = anchorDate.slice(0, 4);
    return { start: `${year}-01-01`, end: `${year}-12-31`, label: `Year ${year}` };
  }
  return { start: '0000-01-01', end: '9999-12-31', label: 'All recorded dates' };
}

export function isPostedEntry(entry: FinanceEntry): boolean {
  return entry.status === 'Recorded' || entry.status === 'Approved';
}

export function summarizeFinance(entries: FinanceEntry[], currency?: FinanceCurrency) {
  const scoped = currency ? entries.filter((e) => e.currency === currency) : entries;
  let income = 0;
  let expense = 0;
  let pendingAmount = 0;
  let pendingCount = 0;
  let voidedCount = 0;
  let cashNet = 0;
  let bankNet = 0;

  const incomeByCategory = new Map<string, number>();
  const expenseByCategory = new Map<string, number>();
  const dailyMap = new Map<string, { date: string; income: number; expense: number; count: number }>();

  scoped.forEach((e) => {
    if (e.status === 'Voided') {
      voidedCount++;
      return;
    }
    if (e.status === 'Pending') {
      pendingCount++;
      pendingAmount += e.amount;
      return;
    }
    const day = dailyMap.get(e.date) || { date: e.date, income: 0, expense: 0, count: 0 };
    day.count++;
    if (e.type === 'Income') {
      income += e.amount;
      day.income += e.amount;
      incomeByCategory.set(e.category, (incomeByCategory.get(e.category) || 0) + e.amount);
      if (e.account === 'Cash / Petty Cash') cashNet += e.amount;
      else bankNet += e.amount;
    } else {
      expense += e.amount;
      day.expense += e.amount;
      expenseByCategory.set(e.category, (expenseByCategory.get(e.category) || 0) + e.amount);
      if (e.account === 'Cash / Petty Cash') cashNet -= e.amount;
      else bankNet -= e.amount;
    }
    dailyMap.set(e.date, day);
  });

  const dailyRows = [...dailyMap.values()].sort((a, b) => b.date.localeCompare(a.date));
  const incomeCategories = [...incomeByCategory.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);
  const expenseCategories = [...expenseByCategory.entries()]
    .map(([category, total]) => ({ category, total }))
    .sort((a, b) => b.total - a.total);

  return {
    income: roundAmount(income),
    expense: roundAmount(expense),
    net: roundAmount(income - expense),
    pendingCount,
    pendingAmount: roundAmount(pendingAmount),
    voidedCount,
    cashNet: roundAmount(cashNet),
    bankNet: roundAmount(bankNet),
    dailyRows,
    incomeCategories,
    expenseCategories,
  };
}

export function filterEntriesByRange(entries: FinanceEntry[], start: string, end: string): FinanceEntry[] {
  return entries.filter((e) => inDateRange(e.date, start, end));
}
