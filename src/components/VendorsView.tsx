import { useMemo, useState } from 'react';
import { Mail, Phone, Plus, Search, Trash2 } from 'lucide-react';
import type {
  ExpenseCategory,
  ExpenseRecord,
  InventoryItem,
  VendorRecord,
} from '../types/accounting';
import { EXPENSE_CATEGORIES, formatCurrency, roundMoney } from '../utils/accounting';

interface VendorsViewProps {
  vendors: VendorRecord[];
  expenses: ExpenseRecord[];
  inventory: InventoryItem[];
  onUpsertVendor: (vendor: VendorRecord) => Promise<unknown>;
  onRequestDeleteVendor: (vendor: VendorRecord) => void;
  onQuickNavigateExpenses: () => void;
}

export function VendorsView({
  vendors,
  expenses,
  inventory,
  onUpsertVendor,
  onRequestDeleteVendor,
  onQuickNavigateExpenses,
}: VendorsViewProps) {
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Inventory & COGS');
  const [paymentTerms, setPaymentTerms] = useState<VendorRecord['paymentTerms']>('Net 30');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const enrichedVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vendors
      .filter((v) => {
        if (!q) return true;
        return (
          v.name.toLowerCase().includes(q) ||
          v.contactName.toLowerCase().includes(q) ||
          v.category.toLowerCase().includes(q)
        );
      })
      .map((v) => {
        const linkedSkus = inventory.filter(
          (i) => i.vendorId === v.id || i.vendorName === v.name
        );
        const vendorExpenses = expenses.filter(
          (e) => e.vendorId === v.id || e.vendorName === v.name
        );
        const totalSpend = roundMoney(
          vendorExpenses.reduce((acc, e) => acc + e.totalAmount, 0)
        );
        return {
          ...v,
          skuCount: linkedSkus.length,
          expenseCount: vendorExpenses.length,
          totalSpend,
        };
      });
  }, [vendors, expenses, inventory, search]);

  const handleAddVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onUpsertVendor({
        id: `vnd-${Date.now().toString(36)}`,
        name: name.trim(),
        contactName: contactName.trim() || 'Accounts Team',
        email: email.trim(),
        phone: phone.trim(),
        category,
        paymentTerms,
        notes: notes.trim(),
        updatedAt: new Date().toISOString(),
      });
      setName('');
      setContactName('');
      setEmail('');
      setPhone('');
      setNotes('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vendor, contact, category..."
            className="h-9 w-72 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={onQuickNavigateExpenses}
          className="whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Open Expense Ledger
        </button>
      </div>

      {/* Add Vendor Form */}
      <form
        onSubmit={handleAddVendor}
        className="rounded-lg border border-slate-200 bg-white p-4"
      >
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Add Vendor / Supplier
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Vendor Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Summit Packaging Co."
              className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Contact Person
            </label>
            <input
              type="text"
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Full name"
              className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Payment Terms
            </label>
            <select
              value={paymentTerms}
              onChange={(e) =>
                setPaymentTerms(e.target.value as VendorRecord['paymentTerms'])
              }
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="Due on Receipt">Due on Receipt</option>
              <option value="Net 15">Net 15</option>
              <option value="Net 30">Net 30</option>
              <option value="Net 45">Net 45</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add Vendor
            </button>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Billing email (optional)"
            className="h-8 rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number (optional)"
            className="h-8 rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Supply notes or account # (optional)"
            className="h-8 rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
      </form>

      {/* Vendors Directory Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Vendor</th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Contact</th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Category</th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Terms</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Linked SKUs</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Total Spend</th>
                <th className="w-12 px-2 py-2.5 text-center font-mono">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {enrichedVendors.map((v) => (
                <tr key={v.id} className="hover:bg-slate-50">
                  <td className="border-r border-slate-200 px-4 py-3">
                    <div className="font-medium text-slate-900">{v.name}</div>
                    {v.notes && (
                      <div className="mt-0.5 text-xs text-slate-500">{v.notes}</div>
                    )}
                  </td>
                  <td className="border-r border-slate-200 px-4 py-3 text-xs text-slate-600">
                    <div className="font-medium text-slate-800">{v.contactName}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-3">
                      {v.email && (
                        <span className="inline-flex items-center gap-1">
                          <Mail className="h-3 w-3 text-slate-400" />
                          {v.email}
                        </span>
                      )}
                      {v.phone && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          <Phone className="h-3 w-3 text-slate-400" />
                          {v.phone}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="border-r border-slate-200 px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                    {v.category}
                  </td>
                  <td className="border-r border-slate-200 px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                    {v.paymentTerms}
                  </td>
                  <td className="border-r border-slate-200 px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                    {v.skuCount}
                  </td>
                  <td className="border-r border-slate-200 px-4 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {formatCurrency(v.totalSpend)}
                  </td>
                  <td className="px-2 py-3 text-center">
                    <button
                      type="button"
                      onClick={() => onRequestDeleteVendor(v)}
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label={`Delete vendor ${v.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
