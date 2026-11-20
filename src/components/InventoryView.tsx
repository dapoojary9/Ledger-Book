import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Minus,
  PackageMinus,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import type {
  ExpenseRecord,
  InventoryItem,
  VendorRecord,
} from '../types/accounting';
import {
  exportToCsv,
  formatCurrency,
  getStockStatus,
  roundMoney,
} from '../utils/accounting';

interface InventoryViewProps {
  inventory: InventoryItem[];
  vendors: VendorRecord[];
  defaultTaxRate: number;
  expenseCount: number;
  onUpsertInventory: (item: InventoryItem) => Promise<unknown>;
  onRequestDeleteInventory: (item: InventoryItem) => void;
  onCreateRestockExpense: (expense: ExpenseRecord) => Promise<unknown>;
}

export function InventoryView({
  inventory,
  vendors,
  defaultTaxRate,
  expenseCount,
  onUpsertInventory,
  onRequestDeleteInventory,
  onCreateRestockExpense,
}: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [alertOnly, setAlertOnly] = useState(false);

  // Add SKU form
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Hardware');
  const [vendorId, setVendorId] = useState(vendors[0]?.id || '');
  const [unitCost, setUnitCost] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [stockQty, setStockQty] = useState('15');
  const [reorderPoint, setReorderPoint] = useState('10');
  const [unit, setUnit] = useState('pcs');
  const [submitting, setSubmitting] = useState(false);

  // Restock PO modal state
  const [restockTarget, setRestockTarget] = useState<InventoryItem | null>(null);
  const [restockQty, setRestockQty] = useState('20');
  const [restocking, setRestocking] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inventory.filter((item) => {
      if (alertOnly && getStockStatus(item) === 'In Stock') return false;
      if (!q) return true;
      return (
        item.sku.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.vendorName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [inventory, search, alertOnly]);

  const metrics = useMemo(() => {
    const lowCount = inventory.filter((i) => getStockStatus(i) === 'Low Stock').length;
    const outCount = inventory.filter((i) => getStockStatus(i) === 'Out of Stock').length;
    const totalValuation = roundMoney(
      inventory.reduce((acc, i) => acc + i.stockQty * i.unitCost, 0)
    );
    const totalRetail = roundMoney(
      inventory.reduce((acc, i) => acc + i.stockQty * i.sellingPrice, 0)
    );
    return { lowCount, outCount, totalValuation, totalRetail };
  }, [inventory]);

  const handleAdjustStock = async (item: InventoryItem, delta: number) => {
    const nextQty = Math.max(0, item.stockQty + delta);
    await onUpsertInventory({ ...item, stockQty: nextQty });
  };

  const handleAddSku = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku.trim() || !name.trim()) return;
    const vendor = vendors.find((v) => v.id === vendorId);
    setSubmitting(true);
    try {
      await onUpsertInventory({
        id: `inv-${Date.now().toString(36)}`,
        sku: sku.trim().toUpperCase(),
        name: name.trim(),
        category: category.trim() || 'General',
        vendorId: vendor?.id || '',
        vendorName: vendor?.name || 'Unassigned',
        unitCost: roundMoney(Number(unitCost) || 0),
        sellingPrice: roundMoney(Number(sellingPrice) || 0),
        stockQty: Math.max(0, Number(stockQty) || 0),
        reorderPoint: Math.max(0, Number(reorderPoint) || 5),
        unit: unit.trim() || 'pcs',
        updatedAt: new Date().toISOString(),
      });
      setSku('');
      setName('');
      setUnitCost('');
      setSellingPrice('');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRestockPO = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockTarget) return;
    const qty = Math.max(1, Number(restockQty) || 0);
    setRestocking(true);
    try {
      const netAmount = roundMoney(qty * restockTarget.unitCost);
      const taxAmount = roundMoney((netAmount * defaultTaxRate) / 100);
      const totalAmount = roundMoney(netAmount + taxAmount);
      const todayStr = new Date().toISOString().slice(0, 10);

      await onCreateRestockExpense({
        id: `exp-${Date.now().toString(36)}`,
        expenseNumber: `EXP-2026-${201 + expenseCount}`,
        date: todayStr,
        vendorId: restockTarget.vendorId,
        vendorName: restockTarget.vendorName,
        category: 'Inventory & COGS',
        description: `Restock PO: ${qty} ${restockTarget.unit} of ${restockTarget.name} (${restockTarget.sku})`,
        netAmount,
        taxAmount,
        totalAmount,
        paymentMethod: 'Bank Transfer',
        taxDeductible: true,
        updatedAt: new Date().toISOString(),
      });

      await onUpsertInventory({
        ...restockTarget,
        stockQty: restockTarget.stockQty + qty,
      });

      setRestockTarget(null);
    } finally {
      setRestocking(false);
    }
  };

  const handleExport = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    exportToCsv(
      `inventory-stock-${todayStr}.csv`,
      [
        'SKU',
        'Item Name',
        'Category',
        'Vendor',
        'Stock Qty',
        'Reorder Point',
        'Unit',
        'Unit Cost',
        'Selling Price',
        'Stock Value',
        'Status',
      ],
      filtered.map((i) => [
        i.sku,
        i.name,
        i.category,
        i.vendorName,
        i.stockQty,
        i.reorderPoint,
        i.unit,
        i.unitCost,
        i.sellingPrice,
        roundMoney(i.stockQty * i.unitCost),
        getStockStatus(i),
      ])
    );
  };

  return (
    <div className="space-y-4">
      {/* Stock Valuation & Alert Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">
            Inventory Cost Valuation
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatCurrency(metrics.totalValuation)}
          </div>
          <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Retail potential: {formatCurrency(metrics.totalRetail)}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">
            Low-Inventory Alerts
          </div>
          <div className="mt-1.5 flex items-baseline gap-3">
            <span className="font-mono text-xl font-semibold text-amber-700 tabular-nums">
              {metrics.lowCount} Low Stock
            </span>
            <span className="font-mono text-sm font-semibold text-red-700 tabular-nums">
              {metrics.outCount} Out of Stock
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Compared against per-SKU reorder thresholds
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-500">Total Tracked SKUs</div>
            <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {inventory.length}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Linked to {vendors.length} active vendors
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAlertOnly(!alertOnly)}
            className={`whitespace-nowrap shrink-0 rounded-md border px-3 py-2 text-xs font-medium transition-colors ${
              alertOnly
                ? 'border-amber-600 bg-amber-50 text-amber-800'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            {alertOnly ? 'Showing Alerts Only' : 'Filter Low Stock'}
          </button>
        </div>
      </div>

      {/* Filter & Export Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search SKU, item name, vendor..."
            className="h-9 w-72 rounded-md border border-slate-300 bg-white pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-700 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export Stock CSV
        </button>
      </div>

      {/* Add Inventory Item Form */}
      <form
        onSubmit={handleAddSku}
        className="rounded-lg border border-slate-200 bg-white p-4"
      >
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Add Inventory SKU
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-8">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              SKU Code
            </label>
            <input
              type="text"
              required
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="OAK-SHF-48"
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Item Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder='48" Oak Floating Shelf'
              className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Vendor
            </label>
            <select
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Unit Cost (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={unitCost}
              onChange={(e) => setUnitCost(e.target.value)}
              placeholder="0.00"
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Sell Price (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0"
              required
              value={sellingPrice}
              onChange={(e) => setSellingPrice(e.target.value)}
              placeholder="0.00"
              className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Stock / Alert
            </label>
            <div className="flex gap-1.5">
              <input
                type="number"
                min="0"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
                title="Initial Stock Quantity"
                className="h-9 w-1/2 rounded-md border border-slate-300 px-2 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
              />
              <input
                type="number"
                min="0"
                value={reorderPoint}
                onChange={(e) => setReorderPoint(e.target.value)}
                title="Reorder Point Threshold"
                className="h-9 w-1/2 rounded-md border border-slate-300 px-2 font-mono text-xs text-slate-600 tabular-nums focus:border-teal-700 focus:outline-none"
              />
            </div>
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add SKU
            </button>
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-4 text-xs text-slate-500">
          <label className="inline-flex items-center gap-1.5">
            <span>Category:</span>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-28 rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-700"
            />
          </label>
          <label className="inline-flex items-center gap-1.5">
            <span>Unit:</span>
            <input
              type="text"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              className="w-20 rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-700"
            />
          </label>
        </div>
      </form>

      {/* Desktop Inventory Table */}
      <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white md:block">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-3 py-2 font-mono">SKU</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Item Name</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Linked Vendor</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Unit Cost</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Sell Price</th>
                <th className="border-r border-slate-200 px-3 py-2 text-center font-mono">In Stock</th>
                <th className="border-r border-slate-200 px-3 py-2 text-right font-mono">Min Alert</th>
                <th className="border-r border-slate-200 px-3 py-2 font-mono">Health</th>
                <th className="px-3 py-2 text-right font-mono">Restock / Act</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.map((item) => {
                const status = getStockStatus(item);
                const isOut = status === 'Out of Stock';
                const isLow = status === 'Low Stock';
                return (
                  <tr key={item.id} className="h-11 hover:bg-slate-50">
                    <td className="border-r border-slate-200 px-3 font-mono text-xs font-medium text-slate-700 whitespace-nowrap">
                      {item.sku}
                    </td>
                    <td className="border-r border-slate-200 px-3 font-medium text-slate-900">
                      <div>{item.name}</div>
                      <div className="text-[11px] font-normal text-slate-500">
                        {item.category}
                      </div>
                    </td>
                    <td className="max-w-[180px] truncate border-r border-slate-200 px-3 text-xs text-slate-600">
                      {item.vendorName}
                    </td>
                    <td className="border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {formatCurrency(item.unitCost)}
                    </td>
                    <td className="border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-900 tabular-nums">
                      {formatCurrency(item.sellingPrice)}
                    </td>
                    <td className="border-r border-slate-200 px-3">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAdjustStock(item, -1)}
                          className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                          aria-label={`Decrease ${item.sku} stock`}
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="w-12 text-center font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {item.stockQty} {item.unit}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAdjustStock(item, 1)}
                          className="flex h-6 w-6 items-center justify-center rounded border border-slate-300 bg-white text-slate-600 hover:bg-slate-100"
                          aria-label={`Increase ${item.sku} stock`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    <td className="border-r border-slate-200 px-3 text-right font-mono text-xs text-slate-500 tabular-nums">
                      {item.reorderPoint}
                    </td>
                    <td className="border-r border-slate-200 px-3 whitespace-nowrap">
                      {isOut ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                          <PackageMinus className="h-3.5 w-3.5" />
                          Out of Stock
                        </span>
                      ) : isLow ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Low Stock
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          In Stock
                        </span>
                      )}
                    </td>
                    <td className="px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setRestockTarget(item);
                            setRestockQty(String(Math.max(10, item.reorderPoint * 2)));
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <ShoppingCart className="h-3 w-3" />
                          Order PO
                        </button>
                        <button
                          type="button"
                          onClick={() => onRequestDeleteInventory(item)}
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                          aria-label={`Delete ${item.sku}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile Inventory Cards */}
      <div className="space-y-3 md:hidden">
        {filtered.map((item) => {
          const status = getStockStatus(item);
          return (
            <div
              key={item.id}
              className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900">{item.name}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    <span className="font-mono">{item.sku}</span> · {item.vendorName}
                  </div>
                </div>
                <span
                  className={`text-xs font-medium ${
                    status === 'Out of Stock'
                      ? 'text-red-700'
                      : status === 'Low Stock'
                        ? 'text-amber-700'
                        : 'text-emerald-700'
                  }`}
                >
                  {status}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleAdjustStock(item, -1)}
                    className="flex h-11 w-11 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700"
                    aria-label="Decrease stock"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="min-w-[68px] text-center font-mono text-sm font-semibold tabular-nums">
                    {item.stockQty} {item.unit}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAdjustStock(item, 1)}
                    className="flex h-11 w-11 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-700"
                    aria-label="Increase stock"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRestockTarget(item);
                    setRestockQty('20');
                  }}
                  className="h-11 rounded-md bg-teal-700 px-3.5 text-xs font-medium text-white"
                >
                  Order PO
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Vendor Purchase Order Modal */}
      {restockTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 px-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmRestockPO}
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white shadow-xl"
          >
            <div className="border-b border-slate-200 px-5 py-4">
              <h3 className="text-base font-semibold text-slate-900">
                Create Vendor Restock Purchase Order
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Updates stock count and logs an Inventory & COGS expense to {restockTarget.vendorName}
              </p>
            </div>
            <div className="space-y-4 px-5 py-4 text-sm">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-900">{restockTarget.name}</div>
                <div className="text-slate-600">
                  SKU: <span className="font-mono">{restockTarget.sku}</span> · Unit Cost:{' '}
                  <span className="font-mono">{formatCurrency(restockTarget.unitCost)}</span>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Order Quantity ({restockTarget.unit})
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  className="h-10 w-full rounded-md border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-3 text-xs">
                <span className="text-slate-600">Estimated PO Subtotal + {defaultTaxRate}% Tax</span>
                <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(
                    roundMoney(
                      (Number(restockQty) || 0) *
                        restockTarget.unitCost *
                        (1 + defaultTaxRate / 100)
                    )
                  )}
                </span>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setRestockTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={restocking}
                className="rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {restocking ? 'Recording PO...' : 'Confirm Restock & Log Expense'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
