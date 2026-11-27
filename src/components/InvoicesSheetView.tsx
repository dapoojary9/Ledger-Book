import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  CustomerRecord,
  InventoryItem,
  InvoiceLineItem,
  InvoiceRecord,
  PaymentStatus,
} from '../types/accounting';
import {
  exportToCsv,
  formatCurrency,
  getNextEpInvoiceNumber,
  roundMoney,
  summarizeInvoiceItems,
} from '../utils/accounting';

interface InvoicesSheetViewProps {
  invoices: InvoiceRecord[];
  customers: CustomerRecord[];
  inventory: InventoryItem[];
  defaultTaxRate: number;
  onUpsertInvoice: (invoice: InvoiceRecord) => Promise<unknown>;
  onRequestDeleteInvoice: (invoice: InvoiceRecord) => void;
  onPrintInvoice: (invoice: InvoiceRecord) => void;
  onEditInvoice: (invoice: InvoiceRecord) => void;
}

const STATUS_FILTERS: Array<'All' | PaymentStatus> = [
  'All',
  'Paid',
  'Pending',
  'Overdue',
  'Partial',
];

function StatusLabel({ status }: { status: PaymentStatus }) {
  if (status === 'Paid') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        Paid
      </span>
    );
  }
  if (status === 'Overdue') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        Overdue
      </span>
    );
  }
  if (status === 'Partial') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        Partial
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
      <Clock className="h-3.5 w-3.5 shrink-0" />
      Pending
    </span>
  );
}

export function InvoicesSheetView({
  invoices,
  customers,
  inventory,
  defaultTaxRate,
  onUpsertInvoice,
  onRequestDeleteInvoice,
  onPrintInvoice,
  onEditInvoice,
}: InvoicesSheetViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | PaymentStatus>('All');

  // Quick-add multi-item state
  const todayStr = new Date().toISOString().slice(0, 10);
  const dueStr = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);

  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [newCustomer, setNewCustomer] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newBuyerGstin, setNewBuyerGstin] = useState('');
  const [newBuyerState, setNewBuyerState] = useState('Karnataka');
  const [newBuyerStateCode, setNewBuyerStateCode] = useState('29');
  const [newItems, setNewItems] = useState<InvoiceLineItem[]>([
    { id: 'draft-1', name: '', hsnCode: '4819', quantity: 1, unitPrice: 0, lineTotal: 0 },
  ]);
  const [newTaxRate, setNewTaxRate] = useState(String(defaultTaxRate));
  const [newDate, setNewDate] = useState(todayStr);
  const [newDueDate, setNewDueDate] = useState(dueStr);
  const [newStatus, setNewStatus] = useState<PaymentStatus>('Pending');
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedInvoice, setLastSavedInvoice] = useState<InvoiceRecord | null>(null);

  // Inline cell editing state
  const [editingCell, setEditingCell] = useState<{
    id: string;
    field: 'customerName' | 'description' | 'amount' | 'taxRate' | 'date' | 'dueDate' | 'paidAmount';
    value: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices
      .filter((inv) => {
        if (statusFilter !== 'All' && inv.status !== statusFilter) return false;
        if (!q) return true;
        return (
          inv.customerName.toLowerCase().includes(q) ||
          inv.invoiceNumber.toLowerCase().includes(q) ||
          inv.description.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [invoices, search, statusFilter]);

  const sheetSummary = useMemo(() => {
    const subtotal = roundMoney(filtered.reduce((acc, i) => acc + i.amount, 0));
    const tax = roundMoney(filtered.reduce((acc, i) => acc + i.taxAmount, 0));
    const total = roundMoney(filtered.reduce((acc, i) => acc + i.total, 0));
    const paid = roundMoney(filtered.reduce((acc, i) => acc + i.paidAmount, 0));
    const balance = roundMoney(total - paid);
    return { subtotal, tax, total, paid, balance };
  }, [filtered]);

  const draftSubtotal = useMemo(
    () => roundMoney(newItems.reduce((acc, it) => acc + it.lineTotal, 0)),
    [newItems]
  );

  const updateDraftItem = (id: string, patch: Partial<InvoiceLineItem>) => {
    setNewItems((prev) =>
      prev.map((it) => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        const qty = Math.max(0, Number(next.quantity) || 0);
        const price = Math.max(0, Number(next.unitPrice) || 0);
        return {
          ...next,
          quantity: qty,
          unitPrice: price,
          lineTotal: roundMoney(qty * price),
        };
      })
    );
  };

  const handlePickDraftInventory = (lineId: string, inventoryId: string) => {
    if (!inventoryId) {
      updateDraftItem(lineId, { inventoryItemId: undefined });
      return;
    }
    const skuItem = inventory.find((i) => i.id === inventoryId);
    if (!skuItem) return;
    updateDraftItem(lineId, {
      inventoryItemId: skuItem.id,
      name: skuItem.name,
      unitPrice: skuItem.sellingPrice,
    });
  };

  const handleAddDraftItem = () => {
    setNewItems((prev) => [
      ...prev,
      {
        id: `draft-${Date.now().toString(36)}-${prev.length + 1}`,
        name: '',
        hsnCode: '4819',
        quantity: 1,
        unitPrice: 0,
        lineTotal: 0,
      },
    ]);
  };

  const handleRemoveDraftItem = (id: string) => {
    if (newItems.length <= 1) return;
    setNewItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleSelectDraftCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    if (!custId || custId === '__custom__') return;
    const cust = customers.find((c) => c.id === custId);
    if (!cust) return;
    setNewCustomer(cust.name);
    setNewAddress(cust.address || '');
    setNewBuyerGstin(cust.gstin || '');
    setNewBuyerState(cust.state || 'Karnataka');
    setNewBuyerStateCode(cust.stateCode || '29');
  };

  const handleAddRow = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = newCustomer.trim();
    const validItems = newItems
      .map((it) => ({
        ...it,
        name: it.name.trim(),
        hsnCode: (it.hsnCode || '4819').trim(),
      }))
      .filter((it) => it.name.length > 0 && it.lineTotal > 0);
    if (!customer || validItems.length === 0) return;

    setSaveError(null);
    setSubmitting(true);
    try {
      const amountVal = roundMoney(
        validItems.reduce((acc, it) => acc + it.lineTotal, 0)
      );
      const rate = Number(newTaxRate) || 0;
      const taxAmount = roundMoney((amountVal * rate) / 100);
      const total = roundMoney(amountVal + taxAmount);
      const paidAmount =
        newStatus === 'Paid'
          ? total
          : newStatus === 'Partial'
            ? roundMoney(total / 2)
            : 0;

      const matchedCustId =
        selectedCustomerId && selectedCustomerId !== '__custom__'
          ? selectedCustomerId
          : customers.find(
              (c) => c.name.trim().toLowerCase() === customer.toLowerCase()
            )?.id;

      const savedRecord: InvoiceRecord = {
        id: `bill-${Date.now().toString(36)}`,
        invoiceNumber: getNextEpInvoiceNumber(invoices),
        date: newDate || todayStr,
        dueDate: newDueDate || dueStr,
        customerId: matchedCustId,
        customerName: customer,
        buyerAddress: newAddress.trim(),
        buyerGstin: newBuyerGstin.trim(),
        buyerState: newBuyerState.trim() || 'Karnataka',
        buyerStateCode: newBuyerStateCode.trim() || '29',
        dateOfSupply: newDate || todayStr,
        description: summarizeInvoiceItems(validItems).slice(0, 1000),
        items: validItems,
        amount: amountVal,
        taxRate: roundMoney(rate),
        taxAmount,
        total,
        status: newStatus,
        paidAmount,
        paidDate: newStatus === 'Paid' ? todayStr : null,
        updatedAt: new Date().toISOString(),
      };

      await onUpsertInvoice(savedRecord);
      setLastSavedInvoice(savedRecord);

      setSelectedCustomerId('');
      setNewCustomer('');
      setNewAddress('');
      setNewBuyerGstin('');
      setNewBuyerState('Karnataka');
      setNewBuyerStateCode('29');
      setNewItems([
        {
          id: `draft-${Date.now().toString(36)}`,
          name: '',
          hsnCode: '4819',
          quantity: 1,
          unitPrice: 0,
          lineTotal: 0,
        },
      ]);
      setNewStatus('Pending');
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Unable to save invoice. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const commitEdit = async () => {
    if (!editingCell) return;
    const inv = invoices.find((i) => i.id === editingCell.id);
    const cell = editingCell;
    setEditingCell(null);
    if (!inv) return;

    const updated = { ...inv };
    if (cell.field === 'customerName') {
      const trimmed = cell.value.trim();
      if (!trimmed || trimmed === inv.customerName) return;
      updated.customerName = trimmed;
    } else if (cell.field === 'description') {
      updated.description = cell.value.trim();
    } else if (cell.field === 'date') {
      if (!cell.value) return;
      updated.date = cell.value;
    } else if (cell.field === 'dueDate') {
      if (!cell.value) return;
      updated.dueDate = cell.value;
    } else if (cell.field === 'amount') {
      const val = Number(cell.value);
      if (!Number.isFinite(val) || val < 0) return;
      updated.amount = roundMoney(val);
      updated.taxAmount = roundMoney((updated.amount * updated.taxRate) / 100);
      updated.total = roundMoney(updated.amount + updated.taxAmount);
      if (updated.status === 'Paid') updated.paidAmount = updated.total;
    } else if (cell.field === 'taxRate') {
      const rate = Number(cell.value);
      if (!Number.isFinite(rate) || rate < 0) return;
      updated.taxRate = roundMoney(rate);
      updated.taxAmount = roundMoney((updated.amount * updated.taxRate) / 100);
      updated.total = roundMoney(updated.amount + updated.taxAmount);
      if (updated.status === 'Paid') updated.paidAmount = updated.total;
    } else if (cell.field === 'paidAmount') {
      const paid = Number(cell.value);
      if (!Number.isFinite(paid) || paid < 0) return;
      updated.paidAmount = roundMoney(Math.min(updated.total, paid));
      if (updated.paidAmount >= updated.total) {
        updated.status = 'Paid';
        updated.paidDate = updated.paidDate || todayStr;
      } else if (updated.paidAmount > 0) {
        updated.status = 'Partial';
      } else {
        updated.status = 'Pending';
        updated.paidDate = null;
      }
    }

    await onUpsertInvoice(updated);
  };

  const handleStatusChange = async (inv: InvoiceRecord, nextStatus: PaymentStatus) => {
    const paidAmount =
      nextStatus === 'Paid'
        ? inv.total
        : nextStatus === 'Partial'
          ? inv.paidAmount > 0 && inv.paidAmount < inv.total
            ? inv.paidAmount
            : roundMoney(inv.total / 2)
          : 0;
    await onUpsertInvoice({
      ...inv,
      status: nextStatus,
      paidAmount,
      paidDate: nextStatus === 'Paid' ? inv.paidDate || todayStr : null,
    });
  };

  const handleExportCsv = () => {
    exportToCsv(
      `invoices-ledger-${todayStr}.csv`,
      [
        'Invoice #',
        'Date',
        'Due Date',
        'Customer Name',
        'Description',
        'Subtotal',
        'Tax %',
        'Tax Amount',
        'Total',
        'Status',
        'Paid Amount',
      ],
      filtered.map((i) => [
        i.invoiceNumber,
        i.date,
        i.dueDate,
        i.customerName,
        i.description,
        i.amount,
        i.taxRate,
        i.taxAmount,
        i.total,
        i.status,
        i.paidAmount,
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Search, Status Filter Tabs, CSV Export */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, invoice #, item..."
              className="h-9 w-64 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {/* Multi-Item Quick-Add Invoice Form */}
      <form
        onSubmit={handleAddRow}
        className="rounded-lg border border-slate-200 bg-white p-4 space-y-4"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Create Customer Invoice ({newItems.length}{' '}
            {newItems.length === 1 ? 'item' : 'items'})
          </h2>
          <p className="text-xs text-slate-500">
            Add multiple products or services below, or click any ledger row to edit
          </p>
        </div>

        {/* Customer & Invoice Header Fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Select Customer
            </label>
            <div className="flex gap-2">
              <select
                value={selectedCustomerId}
                onChange={(e) => handleSelectDraftCustomer(e.target.value)}
                aria-label="Select Customer"
                className="h-9 w-1/2 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                <option value="">Choose customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__custom__">Custom name...</option>
              </select>
              <input
                type="text"
                required
                value={newCustomer}
                onChange={(e) => setNewCustomer(e.target.value)}
                placeholder="Customer name"
                className="h-9 w-1/2 rounded-md border border-slate-300 px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Invoice Date
            </label>
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Due Date
            </label>
            <input
              type="date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Tax (%)
            </label>
            <input
              type="number"
              step="0.1"
              min="0"
              value={newTaxRate}
              onChange={(e) => setNewTaxRate(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Payment Status
            </label>
            <select
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value as PaymentStatus)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="Pending">Pending</option>
              <option value="Paid">Paid</option>
              <option value="Partial">Partial</option>
              <option value="Overdue">Overdue</option>
            </select>
          </div>
        </div>

        {/* Customer Address & GSTIN Row */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
          <div className="sm:col-span-4">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Customer Address (shown on invoice)
            </label>
            <input
              type="text"
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="Flat / Street, Area, City - PIN (auto-filled from Customers directory)"
              className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Customer GST No (optional)
            </label>
            <input
              type="text"
              value={newBuyerGstin}
              onChange={(e) => setNewBuyerGstin(e.target.value)}
              placeholder="e.g. 29AHPPL1723K1ZY"
              className="h-8 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>

        {/* Dynamic Multi-Item Rows */}
        <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-3">
          {newItems.map((line, idx) => (
            <div
              key={line.id}
              className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center"
            >
              <div className="sm:col-span-3">
                <select
                  value={line.inventoryItemId || ''}
                  onChange={(e) =>
                    handlePickDraftInventory(line.id, e.target.value)
                  }
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-700 focus:border-teal-700 focus:outline-none"
                  aria-label={`Pick stock item for row ${idx + 1}`}
                >
                  <option value="">Pick stock SKU (optional)</option>
                  {inventory.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.sku} — {inv.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-3">
                <input
                  type="text"
                  required
                  value={line.name}
                  onChange={(e) =>
                    updateDraftItem(line.id, { name: e.target.value })
                  }
                  placeholder={`Item #${idx + 1} description`}
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-1">
                <input
                  type="text"
                  value={line.hsnCode || ''}
                  onChange={(e) =>
                    updateDraftItem(line.id, { hsnCode: e.target.value })
                  }
                  placeholder="HSN"
                  title="HSN Code"
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-center font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-1">
                <input
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={line.quantity}
                  onChange={(e) =>
                    updateDraftItem(line.id, {
                      quantity: Number(e.target.value),
                    })
                  }
                  placeholder="Qty"
                  title="Quantity"
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={line.unitPrice || ''}
                  onChange={(e) =>
                    updateDraftItem(line.id, {
                      unitPrice: Number(e.target.value),
                    })
                  }
                  placeholder="Price (₹)"
                  title="Unit Price (₹)"
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-right font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between gap-2 sm:col-span-2 sm:justify-end">
                <span className="font-mono text-xs font-semibold text-slate-800 tabular-nums">
                  {formatCurrency(line.lineTotal)}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveDraftItem(line.id)}
                  disabled={newItems.length <= 1}
                  className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                  aria-label={`Remove item ${idx + 1}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums text-slate-600">
            <span>Subtotal: {formatCurrency(draftSubtotal)}</span>
            <span>
              Total w/ Tax:{' '}
              <strong className="text-slate-900">
                {formatCurrency(
                  roundMoney(
                    draftSubtotal * (1 + (Number(newTaxRate) || 0) / 100)
                  )
                )}
              </strong>
            </span>
          </div>
          <div className="flex flex-col items-end gap-2">
            <button
              type="button"
              onClick={handleAddDraftItem}
              className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Another Item
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 items-center justify-center whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Save Invoice ({newItems.length}{' '}
              {newItems.length === 1 ? 'item' : 'items'})
            </button>
          </div>
        </div>

        {saveError && (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700"
          >
            {saveError}
          </div>
        )}

        {lastSavedInvoice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
              <span>
                Saved <strong className="font-mono">{lastSavedInvoice.invoiceNumber}</strong> for{' '}
                <strong>{lastSavedInvoice.customerName}</strong> (
                <span className="font-mono">{formatCurrency(lastSavedInvoice.total)}</span>)
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPrintInvoice(lastSavedInvoice)}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
              >
                <Printer className="h-3.5 w-3.5" />
                Print / Download PDF
              </button>
              <button
                type="button"
                onClick={() => setLastSavedInvoice(null)}
                className="rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Desktop Excel Spreadsheet Grid */}
      <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white md:block">
        <div className="table-scrollbar max-h-[60vh] overflow-x-auto overflow-y-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="sticky top-0 z-10 bg-slate-100 shadow-[0_1px_0_0_#e2e8f0]">
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="w-10 border-r border-slate-200 px-2 py-1.5 text-center font-mono">
                  #
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  A · Invoice #
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  B · Date
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  C · Due
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  D · Customer Name
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  E · Description
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 text-right font-mono">
                  F · Amount
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 text-right font-mono">
                  G · Tax %
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 text-right font-mono">
                  H · Total
                </th>
                <th className="border-r border-slate-200 px-3 py-1.5 font-mono">
                  I · Payment Status
                </th>
                <th className="w-28 px-2 py-1.5 text-center font-mono">Items / PDF / Del</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-sm text-slate-500">
                    No invoices match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((inv, rowIdx) => (
                  <tr
                    key={inv.id}
                    className="h-10 transition-colors hover:bg-slate-50"
                  >
                    <td className="border-r border-slate-200 bg-slate-50 px-2 text-center font-mono text-xs text-slate-400 tabular-nums">
                      {rowIdx + 1}
                    </td>
                    <td className="border-r border-slate-200 px-3 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>

                    {/* Date */}
                    <td
                      onClick={() =>
                        setEditingCell({ id: inv.id, field: 'date', value: inv.date })
                      }
                      className="cursor-text border-r border-slate-200 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap"
                    >
                      {editingCell?.id === inv.id && editingCell.field === 'date' ? (
                        <input
                          type="date"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full bg-teal-50 px-1 py-0.5 font-mono text-xs focus:outline-none"
                        />
                      ) : (
                        inv.date
                      )}
                    </td>

                    {/* Due Date */}
                    <td
                      onClick={() =>
                        setEditingCell({
                          id: inv.id,
                          field: 'dueDate',
                          value: inv.dueDate,
                        })
                      }
                      className="cursor-text border-r border-slate-200 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap"
                    >
                      {editingCell?.id === inv.id && editingCell.field === 'dueDate' ? (
                        <input
                          type="date"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full bg-teal-50 px-1 py-0.5 font-mono text-xs focus:outline-none"
                        />
                      ) : (
                        inv.dueDate
                      )}
                    </td>

                    {/* Customer Name */}
                    <td
                      onClick={() =>
                        setEditingCell({
                          id: inv.id,
                          field: 'customerName',
                          value: inv.customerName,
                        })
                      }
                      className="max-w-[200px] cursor-text truncate border-r border-slate-200 px-3 font-medium text-slate-900"
                    >
                      {editingCell?.id === inv.id &&
                      editingCell.field === 'customerName' ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full bg-teal-50 px-1 py-0.5 text-sm focus:outline-none"
                        />
                      ) : (
                        <div title={inv.buyerAddress || inv.customerName}>
                          <div className="truncate">{inv.customerName}</div>
                          {inv.buyerAddress && (
                            <div className="truncate text-[10px] font-normal text-slate-400">
                              {inv.buyerAddress}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    {/* Description / Items */}
                    <td
                      onClick={() => {
                        if (inv.items && inv.items.length > 1) {
                          onEditInvoice(inv);
                        } else {
                          setEditingCell({
                            id: inv.id,
                            field: 'description',
                            value: inv.description,
                          });
                        }
                      }}
                      className="max-w-[240px] cursor-pointer truncate border-r border-slate-200 px-3 text-slate-600"
                      title={inv.description}
                    >
                      {editingCell?.id === inv.id &&
                      editingCell.field === 'description' ? (
                        <input
                          type="text"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-full bg-teal-50 px-1 py-0.5 text-sm focus:outline-none"
                        />
                      ) : (
                        <span>
                          {inv.items && inv.items.length > 1 && (
                            <span className="mr-1.5 font-mono text-[11px] font-semibold text-teal-700">
                              [{inv.items.length} items]
                            </span>
                          )}
                          {inv.description}
                        </span>
                      )}
                    </td>

                    {/* Amount */}
                    <td
                      onClick={() =>
                        setEditingCell({
                          id: inv.id,
                          field: 'amount',
                          value: String(inv.amount),
                        })
                      }
                      className="cursor-text border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-800 tabular-nums whitespace-nowrap"
                    >
                      {editingCell?.id === inv.id && editingCell.field === 'amount' ? (
                        <input
                          type="number"
                          step="0.01"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-24 bg-teal-50 px-1 py-0.5 text-right font-mono text-xs focus:outline-none"
                        />
                      ) : (
                        formatCurrency(inv.amount)
                      )}
                    </td>

                    {/* Tax Rate */}
                    <td
                      onClick={() =>
                        setEditingCell({
                          id: inv.id,
                          field: 'taxRate',
                          value: String(inv.taxRate),
                        })
                      }
                      className="cursor-text border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap"
                    >
                      {editingCell?.id === inv.id && editingCell.field === 'taxRate' ? (
                        <input
                          type="number"
                          step="0.1"
                          autoFocus
                          value={editingCell.value}
                          onChange={(e) =>
                            setEditingCell({ ...editingCell, value: e.target.value })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitEdit();
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          className="w-16 bg-teal-50 px-1 py-0.5 text-right font-mono text-xs focus:outline-none"
                        />
                      ) : (
                        `${inv.taxRate.toFixed(1)}%`
                      )}
                    </td>

                    {/* Total */}
                    <td className="border-r border-slate-200 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatCurrency(inv.total)}
                    </td>

                    {/* Payment Status */}
                    <td className="border-r border-slate-200 px-3 whitespace-nowrap">
                      <select
                        aria-label={`Payment status for ${inv.invoiceNumber}`}
                        value={inv.status}
                        onChange={(e) =>
                          handleStatusChange(inv, e.target.value as PaymentStatus)
                        }
                        className={`cursor-pointer rounded border border-transparent bg-transparent py-1 pr-2 text-xs font-medium hover:border-slate-300 focus:border-teal-700 focus:outline-none ${
                          inv.status === 'Paid'
                            ? 'text-emerald-700'
                            : inv.status === 'Overdue'
                              ? 'text-red-700'
                              : inv.status === 'Partial'
                                ? 'text-sky-700'
                                : 'text-amber-700'
                        }`}
                      >
                        <option value="Paid">Paid</option>
                        <option value="Pending">Pending</option>
                        <option value="Partial">Partial</option>
                        <option value="Overdue">Overdue</option>
                      </select>
                    </td>

                    <td className="px-2 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => onEditInvoice(inv)}
                          className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="Edit Invoice Items"
                          aria-label={`Edit items for ${inv.invoiceNumber}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onPrintInvoice(inv)}
                          className="rounded p-1.5 text-slate-500 hover:bg-teal-50 hover:text-teal-700"
                          title="Print / Download PDF"
                          aria-label={`Print or download PDF for ${inv.invoiceNumber}`}
                        >
                          <Printer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteInvoice(inv)}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title="Delete Invoice"
                          aria-label={`Delete ${inv.invoiceNumber}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="sticky bottom-0 z-10 bg-slate-50 shadow-[0_-2px_0_0_#cbd5e1]">
              <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900">
                <td colSpan={6} className="border-r border-slate-200 px-3 py-2.5 text-right font-mono text-slate-600">
                  =SUM(F2:F{filtered.length + 1}) · {filtered.length} rows
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono tabular-nums">
                  {formatCurrency(sheetSummary.subtotal)}
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                  {formatCurrency(sheetSummary.tax)}
                </td>
                <td className="border-r border-slate-200 px-3 py-2.5 text-right font-mono tabular-nums">
                  {formatCurrency(sheetSummary.total)}
                </td>
                <td colSpan={2} className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                  Paid: {formatCurrency(sheetSummary.paid)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Mobile Companion Card List (< md) */}
      <div className="space-y-3 md:hidden">
        <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs">
          <span className="font-medium text-slate-600">
            Total ({filtered.length} invoices)
          </span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatCurrency(sheetSummary.total)}
          </span>
        </div>

        {filtered.map((inv) => (
          <div
            key={inv.id}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {inv.customerName}
                </div>
                <div className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono">{inv.invoiceNumber}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{inv.date}</span>
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(inv.total)}
                </div>
                <div className="mt-0.5">
                  <StatusLabel status={inv.status} />
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-600">{inv.description}</p>

            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <select
                value={inv.status}
                onChange={(e) =>
                  handleStatusChange(inv, e.target.value as PaymentStatus)
                }
                className="h-11 flex-1 rounded-md border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800"
              >
                <option value="Paid">Status: Paid</option>
                <option value="Pending">Status: Pending</option>
                <option value="Partial">Status: Partial</option>
                <option value="Overdue">Status: Overdue</option>
              </select>
              <button
                type="button"
                onClick={() => onEditInvoice(inv)}
                className="flex h-11 items-center gap-1 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-700"
                aria-label={`Edit items for ${inv.invoiceNumber}`}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Items</span>
              </button>
              <button
                type="button"
                onClick={() => onPrintInvoice(inv)}
                className="flex h-11 items-center gap-1.5 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:text-teal-700"
                aria-label={`Print or download PDF for ${inv.invoiceNumber}`}
              >
                <Printer className="h-4 w-4" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={() => onRequestDeleteInvoice(inv)}
                className="flex h-11 w-11 items-center justify-center rounded-md border border-slate-300 text-slate-500 hover:text-red-600"
                aria-label={`Delete ${inv.invoiceNumber}`}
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
