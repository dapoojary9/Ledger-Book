import { useMemo, useState } from 'react';
import { Mail, MapPin, Pencil, Phone, Plus, Search, Trash2 } from 'lucide-react';
import type { CustomerRecord, InvoiceRecord } from '../types/accounting';
import { formatCurrency, roundMoney } from '../utils/accounting';

interface CustomersViewProps {
  customers: CustomerRecord[];
  invoices: InvoiceRecord[];
  onUpsertCustomer: (customer: CustomerRecord) => Promise<unknown>;
  onRequestDeleteCustomer: (customer: CustomerRecord) => void;
  onQuickNavigateInvoices: () => void;
}

export function CustomersView({
  customers,
  invoices,
  onUpsertCustomer,
  onRequestDeleteCustomer,
  onQuickNavigateInvoices,
}: CustomersViewProps) {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [gstin, setGstin] = useState('');
  const [state, setState] = useState('Karnataka');
  const [stateCode, setStateCode] = useState('29');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [paymentTerms, setPaymentTerms] =
    useState<CustomerRecord['paymentTerms']>('Net 15');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const enrichedCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers
      .filter((c) => {
        if (!q) return true;
        return (
          c.name.toLowerCase().includes(q) ||
          c.contactName.toLowerCase().includes(q) ||
          c.gstin.toLowerCase().includes(q) ||
          c.address.toLowerCase().includes(q)
        );
      })
      .map((c) => {
        const custInvoices = invoices.filter(
          (inv) =>
            inv.customerId === c.id ||
            inv.customerName.trim().toLowerCase() === c.name.trim().toLowerCase()
        );
        const totalBilled = roundMoney(
          custInvoices.reduce((acc, inv) => acc + inv.total, 0)
        );
        const outstanding = roundMoney(
          custInvoices.reduce(
            (acc, inv) => acc + Math.max(0, inv.total - inv.paidAmount),
            0
          )
        );
        return {
          ...c,
          invoiceCount: custInvoices.length,
          totalBilled,
          outstanding,
        };
      });
  }, [customers, invoices, search]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setContactName('');
    setGstin('');
    setState('Karnataka');
    setStateCode('29');
    setAddress('');
    setEmail('');
    setPhone('');
    setPaymentTerms('Net 15');
    setNotes('');
  };

  const handleEditCustomer = (c: CustomerRecord) => {
    setEditingId(c.id);
    setName(c.name);
    setContactName(c.contactName);
    setGstin(c.gstin);
    setState(c.state || 'Karnataka');
    setStateCode(c.stateCode || '29');
    setAddress(c.address);
    setEmail(c.email);
    setPhone(c.phone);
    setPaymentTerms(c.paymentTerms);
    setNotes(c.notes);
  };

  const handleSubmitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onUpsertCustomer({
        id: editingId || `cust-${Date.now().toString(36)}`,
        name: name.trim(),
        contactName: contactName.trim(),
        email: email.trim(),
        phone: phone.trim(),
        address: address.trim(),
        gstin: gstin.trim().toUpperCase(),
        state: state.trim() || 'Karnataka',
        stateCode: stateCode.trim() || '29',
        paymentTerms,
        notes: notes.trim(),
        updatedAt: new Date().toISOString(),
      });
      resetForm();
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
            placeholder="Search customer, contact, GSTIN, address..."
            className="h-9 w-72 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={onQuickNavigateInvoices}
          className="whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Open Invoices Ledger
        </button>
      </div>

      {/* Add / Edit Customer Form */}
      <form
        onSubmit={handleSubmitCustomer}
        className="rounded-lg border border-slate-200 bg-white p-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            {editingId ? 'Edit Customer' : 'Add Customer / Buyer'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Customer / Buyer Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Raj Packing"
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
              GST No (GSTIN)
            </label>
            <input
              type="text"
              value={gstin}
              onChange={(e) => setGstin(e.target.value)}
              placeholder="29AHPPL1723K1ZY"
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Payment Terms
            </label>
            <select
              value={paymentTerms}
              onChange={(e) =>
                setPaymentTerms(e.target.value as CustomerRecord['paymentTerms'])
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
              {editingId ? 'Update' : 'Add Customer'}
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-6">
          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Customer Billing Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Flat / Street, Area, City, PIN"
              className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              State & Code
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={state}
                onChange={(e) => setState(e.target.value)}
                placeholder="Karnataka"
                className="h-8 w-2/3 rounded-md border border-slate-300 px-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
              <input
                type="text"
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
                placeholder="29"
                className="h-8 w-1/3 rounded-md border border-slate-300 px-2 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Phone
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91-..."
              className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="billing@..."
              className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
        </div>
        <div className="mt-2.5">
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes (optional)"
            className="h-8 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
          />
        </div>
      </form>

      {/* Customers Directory Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">
                  Customer &amp; Address
                </th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">
                  Contact
                </th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">
                  GST No / State
                </th>
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">
                  Terms
                </th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">
                  Invoices
                </th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">
                  Total Billed
                </th>
                <th className="w-20 px-2 py-2.5 text-center font-mono">Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {enrichedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-500">
                    No customers match your search.
                  </td>
                </tr>
              ) : (
                enrichedCustomers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="border-r border-slate-200 px-4 py-3">
                      <div className="font-medium text-slate-900">{c.name}</div>
                      {c.address && (
                        <div className="mt-0.5 flex items-start gap-1 text-xs text-slate-600">
                          <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                          <span>{c.address}</span>
                        </div>
                      )}
                      {c.notes && (
                        <div className="mt-0.5 text-xs text-slate-400">{c.notes}</div>
                      )}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-3 text-xs text-slate-600">
                      <div className="font-medium text-slate-800">
                        {c.contactName || '—'}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-3">
                        {c.email && (
                          <span className="inline-flex items-center gap-1">
                            <Mail className="h-3 w-3 text-slate-400" />
                            {c.email}
                          </span>
                        )}
                        {c.phone && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {c.phone}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="border-r border-slate-200 px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                      <div className="font-mono font-medium">
                        {c.gstin || 'Unregistered'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {c.state} ({c.stateCode})
                      </div>
                    </td>
                    <td className="border-r border-slate-200 px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {c.paymentTerms}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {c.invoiceCount}
                    </td>
                    <td className="border-r border-slate-200 px-4 py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatCurrency(c.totalBilled)}
                      </div>
                      {c.outstanding > 0 && (
                        <div className="text-[11px] text-amber-700">
                          Due: {formatCurrency(c.outstanding)}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => handleEditCustomer(c)}
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                          aria-label={`Edit customer ${c.name}`}
                          title="Edit Customer"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteCustomer(c)}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          aria-label={`Delete customer ${c.name}`}
                          title="Delete Customer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
