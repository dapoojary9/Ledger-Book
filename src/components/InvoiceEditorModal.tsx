import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Plus, Printer, Trash2, X } from 'lucide-react';
import type {
  CustomerRecord,
  InventoryItem,
  InvoiceLineItem,
  InvoiceRecord,
  PaymentStatus,
} from '../types/accounting';
import {
  formatCurrency,
  getInvoiceItems,
  getNextEpInvoiceNumber,
  roundMoney,
  summarizeInvoiceItems,
} from '../utils/accounting';

interface InvoiceEditorModalProps {
  open: boolean;
  editingInvoice: InvoiceRecord | null;
  allInvoices: InvoiceRecord[];
  customers: CustomerRecord[];
  inventory: InventoryItem[];
  defaultTaxRate: number;
  onSave: (invoice: InvoiceRecord) => Promise<unknown>;
  onPrintInvoice?: (invoice: InvoiceRecord) => void;
  onClose: () => void;
}

function createEmptyLine(idx: number, gstRate = 12): InvoiceLineItem {
  return {
    id: `line-${Date.now().toString(36)}-${idx}`,
    name: '',
    hsnCode: '4819',
    gstRate,
    quantity: 1,
    unitPrice: 0,
    lineTotal: 0,
  };
}

export function InvoiceEditorModal({
  open,
  editingInvoice,
  allInvoices,
  customers,
  inventory,
  defaultTaxRate,
  onSave,
  onPrintInvoice,
  onClose,
}: InvoiceEditorModalProps) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const defaultDueStr = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [buyerGstin, setBuyerGstin] = useState('');
  const [buyerState, setBuyerState] = useState('Karnataka');
  const [buyerStateCode, setBuyerStateCode] = useState('29');

  const [date, setDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState(defaultDueStr);
  const [dateOfSupply, setDateOfSupply] = useState(todayStr);
  const [taxRate, setTaxRate] = useState(String(defaultTaxRate));
  const [status, setStatus] = useState<PaymentStatus>('Pending');
  const [items, setItems] = useState<InvoiceLineItem[]>([
    createEmptyLine(1, defaultTaxRate),
  ]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedInvoice, setSavedInvoice] = useState<InvoiceRecord | null>(null);
  const editingId = editingInvoice?.id ?? null;

  useEffect(() => {
    if (!open) return;
    setSaveError(null);
    setSavedInvoice(null);
    if (editingInvoice) {
      const matched = customers.find(
        (c) =>
          c.id === editingInvoice.customerId ||
          c.name.trim().toLowerCase() ===
            editingInvoice.customerName.trim().toLowerCase()
      );
      setInvoiceNumber(editingInvoice.invoiceNumber);
      setSelectedCustomerId(matched?.id || '__custom__');
      setCustomerName(editingInvoice.customerName);
      setBuyerAddress(editingInvoice.buyerAddress || matched?.address || '');
      setBuyerGstin(editingInvoice.buyerGstin || matched?.gstin || '');
      setBuyerState(editingInvoice.buyerState || matched?.state || 'Karnataka');
      setBuyerStateCode(editingInvoice.buyerStateCode || matched?.stateCode || '29');
      setDate(editingInvoice.date);
      setDueDate(editingInvoice.dueDate);
      setDateOfSupply(editingInvoice.dateOfSupply || editingInvoice.date);
      setTaxRate(String(editingInvoice.taxRate));
      setStatus(editingInvoice.status);
      setItems(
        getInvoiceItems(editingInvoice).map((it, idx) => ({
          ...it,
          hsnCode: it.hsnCode || '4819',
          gstRate: it.gstRate ?? editingInvoice.taxRate,
          id: it.id || `line-${idx}-${Date.now()}`,
        }))
      );
    } else {
      const freshToday = new Date().toISOString().slice(0, 10);
      const freshDue = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
      setInvoiceNumber(getNextEpInvoiceNumber(allInvoices));
      setSelectedCustomerId('');
      setCustomerName('');
      setBuyerAddress('');
      setBuyerGstin('');
      setBuyerState('Karnataka');
      setBuyerStateCode('29');
      setDate(freshToday);
      setDueDate(freshDue);
      setDateOfSupply(freshToday);
      setTaxRate(String(defaultTaxRate));
      setStatus('Pending');
      setItems([createEmptyLine(1, defaultTaxRate)]);
    }
    // Only reset form fields when modal opens or switches target invoice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingId]);

  const parsedTaxRate = Math.max(0, Number(taxRate) || 0);
  const itemsSubtotal = useMemo(
    () => roundMoney(items.reduce((acc, it) => acc + it.lineTotal, 0)),
    [items]
  );
  const taxAmount = useMemo(
    () =>
      roundMoney(
        items.reduce((acc, it) => {
          const r = it.gstRate ?? parsedTaxRate;
          return acc + (it.lineTotal * r) / 100;
        }, 0)
      ),
    [items, parsedTaxRate]
  );
  const effectiveTaxRate =
    itemsSubtotal > 0 ? roundMoney((taxAmount / itemsSubtotal) * 100) : parsedTaxRate;
  const total = roundMoney(itemsSubtotal + taxAmount);

  if (!open) return null;

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    if (!custId || custId === '__custom__') return;
    const cust = customers.find((c) => c.id === custId);
    if (!cust) return;
    setCustomerName(cust.name);
    setBuyerAddress(cust.address || '');
    setBuyerGstin(cust.gstin || '');
    setBuyerState(cust.state || 'Karnataka');
    setBuyerStateCode(cust.stateCode || '29');
  };

  const updateItem = (id: string, patch: Partial<InvoiceLineItem>) => {
    setItems((prev) =>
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

  const handlePickInventory = (lineId: string, inventoryId: string) => {
    if (!inventoryId) {
      updateItem(lineId, { inventoryItemId: undefined });
      return;
    }
    const skuItem = inventory.find((i) => i.id === inventoryId);
    if (!skuItem) return;
    updateItem(lineId, {
      inventoryItemId: skuItem.id,
      name: skuItem.name,
      unitPrice: skuItem.sellingPrice,
    });
  };

  const handleAddLine = () => {
    setItems((prev) => [...prev, createEmptyLine(prev.length + 1, parsedTaxRate)]);
  };

  const handleRemoveLine = (id: string) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    const cleanedItems = items
      .map((it) => ({
        ...it,
        name: it.name.trim(),
        hsnCode: (it.hsnCode || '4819').trim(),
        gstRate: Math.max(0, Number(it.gstRate ?? parsedTaxRate) || 0),
      }))
      .filter((it) => it.name.length > 0 && it.lineTotal >= 0);

    if (!customerName.trim()) {
      setSaveError('Please select or enter a customer name before saving.');
      return;
    }
    if (cleanedItems.length === 0) {
      setSaveError('Please enter at least one product description.');
      return;
    }

    const finalItemsSub = roundMoney(
      cleanedItems.reduce((acc, it) => acc + it.lineTotal, 0)
    );
    const finalTax = roundMoney(
      cleanedItems.reduce(
        (acc, it) => acc + (it.lineTotal * (it.gstRate ?? parsedTaxRate)) / 100,
        0
      )
    );
    const finalRate =
      finalItemsSub > 0
        ? roundMoney((finalTax / finalItemsSub) * 100)
        : roundMoney(parsedTaxRate);
    const finalTotal = roundMoney(finalItemsSub + finalTax);

    let paidAmount = 0;
    if (status === 'Paid') {
      paidAmount = finalTotal;
    } else if (status === 'Partial') {
      paidAmount =
        editingInvoice &&
        editingInvoice.paidAmount > 0 &&
        editingInvoice.paidAmount < finalTotal
          ? editingInvoice.paidAmount
          : roundMoney(finalTotal / 2);
    }

    const matchedCustId =
      selectedCustomerId && selectedCustomerId !== '__custom__'
        ? selectedCustomerId
        : customers.find(
            (c) =>
              c.name.trim().toLowerCase() === customerName.trim().toLowerCase()
          )?.id;

    setSaving(true);
    try {
      const nextInvoice: InvoiceRecord = {
        id: editingInvoice?.id || `bill-${Date.now().toString(36)}`,
        invoiceNumber:
          invoiceNumber.trim() || getNextEpInvoiceNumber(allInvoices),
        date: date || todayStr,
        dueDate: dueDate || defaultDueStr,
        customerId: matchedCustId,
        customerName: customerName.trim(),
        buyerAddress: buyerAddress.trim(),
        buyerGstin: buyerGstin.trim().toUpperCase(),
        buyerState: buyerState.trim(),
        buyerStateCode: buyerStateCode.trim(),
        dateOfSupply: dateOfSupply || date || todayStr,
        forwardingCharges: 0,
        description: summarizeInvoiceItems(cleanedItems).slice(0, 1000),
        items: cleanedItems,
        amount: finalItemsSub,
        taxRate: finalRate,
        taxAmount: finalTax,
        total: finalTotal,
        status,
        paidAmount,
        paidDate:
          status === 'Paid'
            ? editingInvoice?.paidDate || todayStr
            : null,
        updatedAt: new Date().toISOString(),
      };
      await onSave(nextInvoice);
      setSavedInvoice(nextInvoice);
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Unable to save invoice. Please check your connection and try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleStartAnother = () => {
    const freshToday = new Date().toISOString().slice(0, 10);
    const freshDue = new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
    setSavedInvoice(null);
    setSaveError(null);
    setInvoiceNumber(getNextEpInvoiceNumber(allInvoices));
    setSelectedCustomerId('');
    setCustomerName('');
    setBuyerAddress('');
    setBuyerGstin('');
    setBuyerState('Karnataka');
    setBuyerStateCode('29');
    setDate(freshToday);
    setDueDate(freshDue);
    setDateOfSupply(freshToday);
    setTaxRate(String(defaultTaxRate));
    setStatus('Pending');
    setItems([createEmptyLine(1, defaultTaxRate)]);
  };

  if (savedInvoice) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Invoice Saved"
      >
        <div className="my-auto w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-2xl overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0" />
              <h2 className="text-base font-semibold text-slate-900">
                Invoice Saved &amp; Synced
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close saved dialog"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-4 px-6 py-5 text-sm">
            <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-bold text-slate-900">
                  {savedInvoice.invoiceNumber}
                </span>
                <span className="font-mono text-sm font-semibold text-emerald-800 tabular-nums">
                  {formatCurrency(savedInvoice.total)}
                </span>
              </div>
              <div className="text-xs font-medium text-slate-700">
                {savedInvoice.customerName}
              </div>
              <div className="text-xs text-slate-500">
                {savedInvoice.items?.length || 1}{' '}
                {(savedInvoice.items?.length || 1) === 1 ? 'item' : 'items'} · Date{' '}
                {savedInvoice.date} · Status {savedInvoice.status}
              </div>
            </div>

            <p className="text-xs text-slate-600">
              Your invoice has been saved to Cloud Firestore. Would you like to print or download the PDF tax invoice now?
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
            {!editingInvoice && (
              <button
                type="button"
                onClick={handleStartAnother}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                New Invoice
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Done
            </button>
            {onPrintInvoice && (
              <button
                type="button"
                onClick={() => {
                  const target = savedInvoice;
                  onClose();
                  onPrintInvoice(target);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800"
              >
                <Printer className="h-3.5 w-3.5" />
                Print / Download PDF
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={editingInvoice ? `Edit ${editingInvoice.invoiceNumber}` : 'Create Multi-Item Invoice'}
    >
      <form
        onSubmit={handleSubmit}
        className="my-auto w-full max-w-4xl rounded-lg border border-slate-200 bg-white shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {editingInvoice
                ? `Edit Tax Invoice ${editingInvoice.invoiceNumber}`
                : 'New GST Tax Invoice'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Select a saved customer or enter buyer details, HSN codes, due date &amp; payment status
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close invoice editor"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] overflow-y-auto space-y-5 px-6 py-5 text-sm">
          {/* Customer Selection & Invoice Dates */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Invoice No
              </label>
              <input
                type="text"
                required
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                placeholder="EP 062"
                className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs font-semibold text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Select Customer
              </label>
              <select
                value={selectedCustomerId}
                onChange={(e) => handleSelectCustomer(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                <option value="">-- Choose saved customer --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__custom__">+ Enter custom customer name</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Invoice Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Payment Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PaymentStatus)}
                className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-teal-700 focus:outline-none"
              >
                <option value="Pending">Pending</option>
                <option value="Paid">Paid</option>
                <option value="Partial">Partial</option>
                <option value="Overdue">Overdue</option>
              </select>
            </div>
          </div>

          {/* Customer Name, Billing Address, GSTIN & Supply Date */}
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-6 text-xs">
            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-700">
                Customer Name (on Invoice)
              </label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Raj Packing"
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-4">
              <label className="mb-1 block font-medium text-slate-700">
                Customer Address
              </label>
              <input
                type="text"
                value={buyerAddress}
                onChange={(e) => setBuyerAddress(e.target.value)}
                placeholder="Flat / Street, Area, City - PIN (auto-filled when customer selected)"
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-600">
                Customer GST No
              </label>
              <input
                type="text"
                value={buyerGstin}
                onChange={(e) => setBuyerGstin(e.target.value)}
                placeholder="e.g. 29AHPPL1723K1ZY"
                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 font-mono text-slate-900"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-600">
                Customer State / Code
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={buyerState}
                  onChange={(e) => setBuyerState(e.target.value)}
                  placeholder="Karnataka"
                  className="h-8 w-2/3 rounded border border-slate-300 bg-white px-2.5 text-slate-900"
                />
                <input
                  type="text"
                  value={buyerStateCode}
                  onChange={(e) => setBuyerStateCode(e.target.value)}
                  placeholder="29"
                  className="h-8 w-1/3 rounded border border-slate-300 bg-white px-2 font-mono text-slate-900"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-600">
                Date of Supply
              </label>
              <input
                type="date"
                value={dateOfSupply}
                onChange={(e) => setDateOfSupply(e.target.value)}
                className="h-8 w-full rounded border border-slate-300 bg-white px-2 font-mono text-slate-900"
              />
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-800">
                Product &amp; Service Line Items ({items.length})
              </div>
              <button
                type="button"
                onClick={handleAddLine}
                className="inline-flex items-center gap-1.5 rounded-md border border-teal-700 bg-teal-50 px-3 py-1.5 text-xs font-medium text-teal-800 hover:bg-teal-100"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Item
              </button>
            </div>

            <div className="table-scrollbar max-h-[38vh] overflow-x-auto overflow-y-auto rounded-md border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_#e2e8f0]">
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="w-8 px-2 py-2 text-center font-mono">Sl</th>
                    <th className="min-w-[130px] px-2 py-2">Stock SKU</th>
                    <th className="min-w-[180px] px-2 py-2">Product Description</th>
                    <th className="w-24 min-w-[92px] px-1.5 py-2 font-mono">HSN Code</th>
                    <th className="w-20 min-w-[78px] px-1.5 py-2 text-right font-mono">GST (%)</th>
                    <th className="w-28 min-w-[112px] px-1.5 py-2 text-right font-mono">Unit Rate (₹)</th>
                    <th className="w-20 min-w-[82px] px-1.5 py-2 text-right font-mono">Qty</th>
                    <th className="w-24 px-2 py-2 text-right font-mono">Total</th>
                    <th className="w-9 px-2 py-2 text-center" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {items.map((line, idx) => (
                    <tr key={line.id} className="bg-white">
                      <td className="px-2 py-2 text-center font-mono text-slate-400 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={line.inventoryItemId || ''}
                          onChange={(e) => handlePickInventory(line.id, e.target.value)}
                          className="h-8 w-full rounded border border-slate-300 bg-white px-2 text-xs text-slate-700 focus:border-teal-700 focus:outline-none"
                        >
                          <option value="">Custom item...</option>
                          {inventory.map((inv) => (
                            <option key={inv.id} value={inv.id}>
                              {inv.sku} — {inv.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        <input
                          type="text"
                          required
                          value={line.name}
                          onChange={(e) => updateItem(line.id, { name: e.target.value })}
                          placeholder="e.g. 4kg size Gusset paper bag"
                          className="h-8 w-full rounded border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-2 min-w-[92px]">
                        <input
                          type="text"
                          value={line.hsnCode || ''}
                          onChange={(e) => updateItem(line.id, { hsnCode: e.target.value })}
                          placeholder="4819"
                          className="h-8 w-full min-w-[76px] rounded border border-slate-300 bg-white px-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-2 min-w-[78px]">
                        <input
                          type="number"
                          min="0"
                          max="40"
                          step="0.5"
                          value={line.gstRate ?? parsedTaxRate}
                          onChange={(e) =>
                            updateItem(line.id, { gstRate: Number(e.target.value) })
                          }
                          className="h-8 w-full min-w-[64px] rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:border-teal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-2 min-w-[112px]">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          required
                          value={line.unitPrice}
                          onChange={(e) =>
                            updateItem(line.id, { unitPrice: Number(e.target.value) })
                          }
                          className="h-8 w-full min-w-[96px] rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:border-teal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-1.5 py-2 min-w-[82px]">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          required
                          value={line.quantity}
                          onChange={(e) =>
                            updateItem(line.id, { quantity: Number(e.target.value) })
                          }
                          className="h-8 w-full min-w-[68px] rounded border border-slate-300 bg-white px-2 text-right font-mono text-xs text-slate-900 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus:border-teal-700 focus:outline-none"
                        />
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                        {formatCurrency(line.lineTotal)}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveLine(line.id)}
                          disabled={items.length <= 1}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"
                          aria-label={`Remove line item ${idx + 1}`}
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

          {/* Totals & GST Summary */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <label className="inline-flex items-center gap-2">
                <span>Default GST (%):</span>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={taxRate}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const num = Math.max(0, Number(nextVal) || 0);
                    setTaxRate(nextVal);
                    setItems((prev) => prev.map((it) => ({ ...it, gstRate: num })));
                  }}
                  className="h-8 w-20 rounded border border-slate-300 px-2 font-mono text-xs text-slate-900 tabular-nums"
                />
              </label>
            </div>

            <div className="w-full max-w-xs space-y-1.5 text-xs">
              <div className="flex items-center justify-between text-slate-600">
                <span>Sub Total ({items.length} items)</span>
                <span className="font-mono tabular-nums">{formatCurrency(itemsSubtotal)}</span>
              </div>
              <div className="flex items-center justify-between text-slate-600">
                <span>Total GST ({effectiveTaxRate.toFixed(1).replace(/\.0$/, '')}%)</span>
                <span className="font-mono tabular-nums">{formatCurrency(taxAmount)}</span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 text-sm font-semibold text-slate-900">
                <span>NET VALUE</span>
                <span className="font-mono tabular-nums">{formatCurrency(total)}</span>
              </div>
            </div>
          </div>

          {saveError && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              {saveError}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving
              ? 'Saving...'
              : editingInvoice
                ? 'Update & Sync Invoice'
                : 'Save & Sync Invoice'}
          </button>
        </div>
      </form>
    </div>
  );
}
