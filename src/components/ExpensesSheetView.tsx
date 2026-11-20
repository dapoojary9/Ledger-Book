import { useMemo, useState } from 'react';
import { Download, Plus, Search, Trash2 } from 'lucide-react';
import type {
  ExpenseCategory,
  ExpenseRecord,
  VendorRecord,
} from '../types/accounting';
import {
  EXPENSE_CATEGORIES,
  exportToCsv,
  formatCurrency,
  roundMoney,
} from '../utils/accounting';

interface ExpensesSheetViewProps {
  expenses: ExpenseRecord[];
  vendors: VendorRecord[];
  defaultTaxRate: number;
  onUpsertExpense: (expense: ExpenseRecord) => Promise<unknown>;
  onRequestDeleteExpense: (expense: ExpenseRecord) => void;
}

export function ExpensesSheetView({
  expenses,
  vendors,
  defaultTaxRate,
  onUpsertExpense,
  onRequestDeleteExpense,
}: ExpensesSheetViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | ExpenseCategory>('All');

  const todayStr = new Date().toISOString().slice(0, 10);
  const [newVendorId, setNewVendorId] = useState(vendors[0]?.id || '');
  const [newCategory, setNewCategory] = useState<ExpenseCategory>('Inventory & COGS');
  const [newDesc, setNewDesc] = useState('');
  const [newNet, setNewNet] = useState('');
  const [newDate, setNewDate] = useState(todayStr);
  const [submitting, setSubmitting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses
      .filter((exp) => {
        if (categoryFilter !== 'All' && exp.category !== categoryFilter) return false;
        if (!q) return true;
        return (
          exp.vendorName.toLowerCase().includes(q) ||
          exp.description.toLowerCase().includes(q) ||
          exp.expenseNumber.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [expenses, search, categoryFilter]);

  const totals = useMemo(() => {
    const net = roundMoney(filtered.reduce((acc, e) => acc + e.netAmount, 0));
    const tax = roundMoney(filtered.reduce((acc, e) => acc + e.taxAmount, 0));
    const total = roundMoney(filtered.reduce((acc, e) => acc + e.totalAmount, 0));
    return { net, tax, total };
  }, [filtered]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const netAmount = Number(newNet);
    if (!Number.isFinite(netAmount) || netAmount <= 0) return;

    const vendor = vendors.find((v) => v.id === newVendorId);
    const taxAmount = roundMoney((netAmount * defaultTaxRate) / 100);
    const totalAmount = roundMoney(netAmount + taxAmount);

    setSubmitting(true);
    try {
      await onUpsertExpense({
        id: `exp-${Date.now().toString(36)}`,
        expenseNumber: `EXP-2026-${201 + expenses.length}`,
        date: newDate || todayStr,
        vendorId: vendor?.id || '',
        vendorName: vendor?.name || 'General Vendor',
        category: newCategory,
        description: newDesc.trim() || `${newCategory} expense`,
        netAmount: roundMoney(netAmount),
        taxAmount,
        totalAmount,
        paymentMethod: 'Bank Transfer',
        taxDeductible: true,
        updatedAt: new Date().toISOString(),
      });
      setNewDesc('');
      setNewNet('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExport = () => {
    exportToCsv(
      `expenses-ledger-${todayStr}.csv`,
      [
        'Expense #',
        'Date',
        'Vendor',
        'Category',
        'Description',
        'Net Amount',
        'Tax Amount',
        'Total Amount',
        'Payment Method',
        'Tax Deductible',
      ],
      filtered.map((e) => [
        e.expenseNumber,
        e.date,
        e.vendorName,
        e.category,
        e.description,
        e.netAmount,
        e.taxAmount,
        e.totalAmount,
        e.paymentMethod,
        e.taxDeductible ? 'Yes' : 'No',
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vendor, expense #, note..."
              className="h-9 w-64 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) =>
              setCategoryFilter(e.target.value as 'All' | ExpenseCategory)
            }
            className="h-9 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 focus:border-teal-700 focus:outline-none"
          >
            <option value="All">All Categories</option>
            {EXPENSE_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleExport}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* Add Expense Row */}
      <form
        onSubmit={handleAdd}
        className="rounded-lg border border-slate-200 bg-white p-4"
      >
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Log Business Expense
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Vendor
            </label>
            <select
              value={newVendorId}
              onChange={(e) => setNewVendorId(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
              <option value="">Other / Walk-In</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Category
            </label>
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as ExpenseCategory)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Description
            </label>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="e.g. Monthly timber restock"
              className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Net Amount (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={newNet}
              onChange={(e) => setNewNet(e.target.value)}
              placeholder="0.00"
              className="h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Date
            </label>
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add Expense
            </button>
          </div>
        </div>
      </form>

      {/* Desktop Expenses Table */}
      <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Expense #</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Date</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Vendor</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Category</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Description</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Net</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Input Tax</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Total</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Method</th>
                <th className="w-12 px-2 py-2 text-center font-mono">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((exp) => (
                <tr key={exp.id} className="h-10 hover:bg-slate-50">
                  <td className="border-r border-slate-200 px-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                    {exp.expenseNumber}
                  </td>
                  <td className="border-r border-slate-200 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                    {exp.date}
                  </td>
                  <td className="max-w-[180px] truncate border-r border-slate-200 px-3 font-medium text-slate-900">
                    {exp.vendorName}
                  </td>
                  <td className="border-r border-slate-200 px-3 text-xs text-slate-600 whitespace-nowrap">
                    <select
                      value={exp.category}
                      onChange={(e) =>
                        onUpsertExpense({
                          ...exp,
                          category: e.target.value as ExpenseCategory,
                        })
                      }
                      className="bg-transparent text-xs text-slate-700 focus:outline-none"
                    >
                      {EXPENSE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="max-w-[220px] truncate border-r border-slate-200 px-3 text-slate-600">
                    {exp.description}
                  </td>
                  <td className="border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap">
                    {formatCurrency(exp.netAmount)}
                  </td>
                  <td className="border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                    {formatCurrency(exp.taxAmount)}
                  </td>
                  <td className="border-r border-slate-200 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCurrency(exp.totalAmount)}
                  </td>
                  <td className="border-r border-slate-200 px-3 text-xs text-slate-600 whitespace-nowrap">
                    {exp.paymentMethod}
                  </td>
                  <td className="px-2 text-center">
                    <button
                      type="button"
                      onClick={() => onRequestDeleteExpense(exp)}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label={`Delete ${exp.expenseNumber}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900">
                <td colSpan={5} className="border-r border-slate-200 px-3 py-2.5 text-right font-mono text-slate-600">
                  Total ({filtered.length} rows)
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono tabular-nums">
                  {formatCurrency(totals.net)}
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                  {formatCurrency(totals.tax)}
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono tabular-nums">
                  {formatCurrency(totals.total)}
                </td>
                <td colSpan={2} className="px-3 py-2.5" />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Mobile Expense Cards */}
      <div className="space-y-3 md:hidden">
        {filtered.map((exp) => (
          <div
            key={exp.id}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {exp.vendorName}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  {exp.category} · <span className="font-mono">{exp.date}</span>
                </div>
              </div>
              <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums shrink-0">
                {formatCurrency(exp.totalAmount)}
              </div>
            </div>
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="truncate">{exp.description}</span>
              <button
                type="button"
                onClick={() => onRequestDeleteExpense(exp)}
                className="ml-2 p-2 text-slate-400 hover:text-red-600"
                aria-label={`Delete ${exp.expenseNumber}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
