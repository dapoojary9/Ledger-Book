import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  PackageMinus,
  Plus,
} from 'lucide-react';
import type { InventoryItem, InvoiceRecord, LedgerState } from '../types/accounting';
import {
  computeMonthlyProfitReports,
  EXPENSE_CATEGORIES,
  formatCurrency,
  getStockStatus,
  roundMoney,
} from '../utils/accounting';

interface DashboardViewProps {
  state: LedgerState;
  onMarkInvoicePaid: (invoice: InvoiceRecord) => void;
  onQuickRestock: (item: InventoryItem, delta: number) => void;
  onNavigateTab: (tab: 'invoices' | 'expenses' | 'inventory' | 'vendors' | 'reports') => void;
  onOpenNewInvoice: () => void;
}

export function DashboardView({
  state,
  onMarkInvoicePaid,
  onQuickRestock,
  onNavigateTab,
  onOpenNewInvoice,
}: DashboardViewProps) {
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);

  const monthlyData = useMemo(
    () => computeMonthlyProfitReports(state.invoices, state.expenses, basis),
    [state.invoices, state.expenses, basis]
  );

  const totals = useMemo(() => {
    const invoicedTotal = state.invoices.reduce((acc, i) => acc + i.total, 0);
    const collectedTotal = state.invoices.reduce((acc, i) => acc + i.paidAmount, 0);
    const outstandingTotal = roundMoney(invoicedTotal - collectedTotal);
    const overdueInvoices = state.invoices.filter((i) => i.status === 'Overdue');
    const overdueAmount = overdueInvoices.reduce(
      (acc, i) => acc + Math.max(0, i.total - i.paidAmount),
      0
    );

    const netRevenue = monthlyData.reduce(
      (acc, m) => acc + (basis === 'cash' ? m.collectedRevenue : m.invoicedRevenue),
      0
    );
    const totalExpenses = monthlyData.reduce((acc, m) => acc + m.totalExpenses, 0);
    const netProfit = roundMoney(netRevenue - totalExpenses);
    const profitMargin = netRevenue > 0 ? roundMoney((netProfit / netRevenue) * 100) : 0;
    const netTaxLiability = roundMoney(
      monthlyData.reduce((acc, m) => acc + m.netTaxLiability, 0)
    );

    return {
      netRevenue: roundMoney(netRevenue),
      totalExpenses: roundMoney(totalExpenses),
      netProfit,
      profitMargin,
      outstandingTotal,
      overdueCount: overdueInvoices.length,
      overdueAmount: roundMoney(overdueAmount),
      netTaxLiability,
    };
  }, [state.invoices, monthlyData, basis]);

  const expenseBreakdown = useMemo(() => {
    const total = state.expenses.reduce((acc, e) => acc + e.netAmount, 0);
    return EXPENSE_CATEGORIES.map((category) => {
      const matching = state.expenses.filter((e) => e.category === category);
      const amount = roundMoney(matching.reduce((acc, e) => acc + e.netAmount, 0));
      const pct = total > 0 ? roundMoney((amount / total) * 100) : 0;
      return { category, amount, pct, count: matching.length };
    })
      .filter((c) => c.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  }, [state.expenses]);

  const lowStockItems = useMemo(
    () =>
      state.inventory
        .filter((item) => getStockStatus(item) !== 'In Stock')
        .sort((a, b) => a.stockQty - b.stockQty),
    [state.inventory]
  );

  const actionInvoices = useMemo(
    () =>
      state.invoices
        .filter((i) => i.status === 'Overdue' || i.status === 'Pending' || i.status === 'Partial')
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        .slice(0, 6),
    [state.invoices]
  );

  // Chart scaling
  const maxChartValue = useMemo(() => {
    const vals = monthlyData.flatMap((m) => [
      basis === 'cash' ? m.collectedRevenue : m.invoicedRevenue,
      m.totalExpenses,
      Math.max(0, m.netProfit),
    ]);
    return Math.max(1000, ...vals) * 1.15;
  }, [monthlyData, basis]);

  const activeHoverRow = useMemo(() => {
    if (hoveredMonth) {
      return monthlyData.find((m) => m.monthKey === hoveredMonth) || null;
    }
    return monthlyData[monthlyData.length - 1] || null;
  }, [hoveredMonth, monthlyData]);

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <section aria-label="Key Financial Metrics">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Net Profit ({basis === 'cash' ? 'Cash' : 'Accrual'})</span>
              <span className="font-mono tabular-nums text-emerald-700">
                {totals.profitMargin.toFixed(1)}% margin
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCurrency(totals.netProfit)}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
              <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600" />
              <span>Across {monthlyData.length} active months</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>{basis === 'cash' ? 'Collected Revenue' : 'Invoiced Revenue'}</span>
              <span className="font-mono tabular-nums text-slate-600">
                {state.invoices.length} invoices
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCurrency(totals.netRevenue)}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
              <span>Pre-tax net sales</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Tax {formatCurrency(totals.netTaxLiability)}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Total Operating & COGS</span>
              <span className="font-mono tabular-nums text-slate-600">
                {state.expenses.length} entries
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCurrency(totals.totalExpenses)}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-xs text-slate-500">
              <ArrowDownRight className="h-3.5 w-3.5 text-slate-500" />
              <span>{expenseBreakdown[0]?.category || 'No expenses'} is largest</span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Outstanding Receivables</span>
              {totals.overdueCount > 0 ? (
                <span className="font-medium text-red-700">
                  {totals.overdueCount} Overdue
                </span>
              ) : (
                <span className="font-medium text-emerald-700">All Current</span>
              )}
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {formatCurrency(totals.outstandingTotal)}
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
              <span className="font-mono tabular-nums">
                Overdue: {formatCurrency(totals.overdueAmount)}
              </span>
              <button
                type="button"
                onClick={() => onNavigateTab('invoices')}
                className="font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
              >
                Open Ledger
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Main Analytics Split: Income vs Expense Trends + Expense Category Breakdown */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Income & Expense Trend Chart */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Monthly Income & Expense Trends
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Revenue vs. total expenditure with net profit trajectory
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setBasis('accrual')}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  basis === 'accrual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Invoiced (Accrual)
              </button>
              <button
                type="button"
                onClick={() => setBasis('cash')}
                className={`whitespace-nowrap shrink-0 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  basis === 'cash'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Collected (Cash)
              </button>
            </div>
          </div>

          {monthlyData.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center text-center">
              <p className="text-sm text-slate-500">
                No invoice or expense records yet to plot monthly trends.
              </p>
              <button
                type="button"
                onClick={onOpenNewInvoice}
                className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add First Invoice
              </button>
            </div>
          ) : (
            <div className="mt-4">
              {/* Interactive Selected/Hovered Month Summary Strip */}
              {activeHoverRow && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    {activeHoverRow.monthLabel}
                  </span>
                  <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                    <span className="text-teal-800">
                      Income:{' '}
                      {formatCurrency(
                        basis === 'cash'
                          ? activeHoverRow.collectedRevenue
                          : activeHoverRow.invoicedRevenue
                      )}
                    </span>
                    <span className="text-slate-700">
                      Expenses: {formatCurrency(activeHoverRow.totalExpenses)}
                    </span>
                    <span
                      className={
                        activeHoverRow.netProfit >= 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'
                      }
                    >
                      Net: {formatCurrency(activeHoverRow.netProfit)}
                    </span>
                  </div>
                </div>
              )}

              {/* Crisp Responsive SVG Bar + Line Chart */}
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 640 240"
                  className="h-56 w-full min-w-[460px]"
                  role="img"
                  aria-label="Monthly Income vs Expenses Chart"
                >
                  {/* Horizontal Gridlines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
                    const y = 200 - tick * 170;
                    const val = maxChartValue * tick;
                    return (
                      <g key={tick}>
                        <line
                          x1={56}
                          y1={y}
                          x2={624}
                          y2={y}
                          stroke="#E2E8F0"
                          strokeWidth={1}
                        />
                        <text
                          x={48}
                          y={y + 4}
                          textAnchor="end"
                          className="fill-slate-400 text-[10px] font-mono"
                        >
                          {formatCurrency(val, true)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Bars */}
                  {monthlyData.map((row, idx) => {
                    const plotWidth = 556;
                    const slotWidth = plotWidth / monthlyData.length;
                    const centerX = 60 + idx * slotWidth + slotWidth / 2;
                    const barWidth = Math.min(26, slotWidth * 0.28);

                    const incomeVal =
                      basis === 'cash' ? row.collectedRevenue : row.invoicedRevenue;
                    const incomeHeight = Math.max(2, (incomeVal / maxChartValue) * 170);
                    const expenseHeight = Math.max(
                      2,
                      (row.totalExpenses / maxChartValue) * 170
                    );
                    const isHovered = activeHoverRow?.monthKey === row.monthKey;

                    return (
                      <g
                        key={row.monthKey}
                        onMouseEnter={() => setHoveredMonth(row.monthKey)}
                        onMouseLeave={() => setHoveredMonth(null)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={centerX - slotWidth / 2 + 4}
                          y={20}
                          width={slotWidth - 8}
                          height={185}
                          fill={isHovered ? '#F1F5F9' : 'transparent'}
                          rx={4}
                        />
                        {/* Income Bar */}
                        <rect
                          x={centerX - barWidth - 2}
                          y={200 - incomeHeight}
                          width={barWidth}
                          height={incomeHeight}
                          fill="#0F766E"
                          rx={2}
                        />
                        {/* Expense Bar */}
                        <rect
                          x={centerX + 2}
                          y={200 - expenseHeight}
                          width={barWidth}
                          height={expenseHeight}
                          fill="#94A3B8"
                          rx={2}
                        />
                        {/* Month Label */}
                        <text
                          x={centerX}
                          y={222}
                          textAnchor="middle"
                          className={`text-[11px] ${
                            isHovered ? 'fill-slate-900 font-semibold' : 'fill-slate-500'
                          }`}
                        >
                          {row.monthLabel.split(' ')[0]}
                        </text>
                      </g>
                    );
                  })}

                  {/* Net Profit Line */}
                  {monthlyData.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#059669"
                      strokeWidth={2}
                      points={monthlyData
                        .map((row, idx) => {
                          const plotWidth = 556;
                          const slotWidth = plotWidth / monthlyData.length;
                          const centerX = 60 + idx * slotWidth + slotWidth / 2;
                          const clamped = Math.max(0, row.netProfit);
                          const y = 200 - (clamped / maxChartValue) * 170;
                          return `${centerX},${y}`;
                        })
                        .join(' ')}
                    />
                  )}
                  {monthlyData.map((row, idx) => {
                    const plotWidth = 556;
                    const slotWidth = plotWidth / monthlyData.length;
                    const centerX = 60 + idx * slotWidth + slotWidth / 2;
                    const clamped = Math.max(0, row.netProfit);
                    const y = 200 - (clamped / maxChartValue) * 170;
                    return (
                      <circle
                        key={`pt-${row.monthKey}`}
                        cx={centerX}
                        cy={y}
                        r={3.5}
                        fill="#ffffff"
                        stroke="#059669"
                        strokeWidth={2}
                      />
                    );
                  })}
                </svg>
              </div>

              <div className="mt-2 flex items-center gap-6 text-xs text-slate-600">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-xs bg-teal-700" />
                  Income
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-xs bg-slate-400" />
                  Expenses
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-0.5 w-4 bg-emerald-600" />
                  Net Profit
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Expense Categories Visualization */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Expense Categories
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Spend distribution across operational cost centers
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('expenses')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
            >
              View All
            </button>
          </div>

          {expenseBreakdown.length === 0 ? (
            <div className="flex h-56 items-center justify-center text-sm text-slate-500">
              No categorized expenses recorded yet.
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              {expenseBreakdown.map((cat, idx) => {
                const barColors = [
                  'bg-teal-700',
                  'bg-slate-700',
                  'bg-amber-600',
                  'bg-sky-700',
                  'bg-emerald-600',
                  'bg-slate-500',
                  'bg-slate-400',
                ];
                return (
                  <div key={cat.category} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">{cat.category}</span>
                      <div className="flex items-center gap-2 font-mono tabular-nums">
                        <span className="text-slate-500">{cat.pct.toFixed(1)}%</span>
                        <span className="font-semibold text-slate-900">
                          {formatCurrency(cat.amount)}
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-xs bg-slate-100">
                      <div
                        className={`h-full ${barColors[idx % barColors.length]}`}
                        style={{ width: `${Math.min(100, Math.max(3, cat.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="border-t border-slate-200 pt-3 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-500">Total Categorized Spend</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(
                    expenseBreakdown.reduce((acc, c) => acc + c.amount, 0)
                  )}
                </span>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Operational Action Queues: Low-Inventory Alerts & Payment Tracking */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Low-Inventory Alerts */}
        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Low-Inventory Alerts
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                SKUs at or below reorder threshold requiring vendor restock
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('inventory')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
            >
              Manage Stock
            </button>
          </div>

          {lowStockItems.length === 0 ? (
            <div className="flex items-center gap-2.5 px-5 py-8 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>All inventory SKUs are healthy above reorder points.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {lowStockItems.map((item) => {
                const status = getStockStatus(item);
                const isOut = status === 'Out of Stock';
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                        <span className="truncate">{item.name}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono">{item.sku}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.vendorName}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isOut ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {isOut ? (
                            <PackageMinus className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {status} ({item.stockQty}/{item.reorderPoint} {item.unit})
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onQuickRestock(item, 15)}
                      className="whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      +15 Restock
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Unpaid & Overdue Invoices */}
        <div className="rounded-lg border border-slate-200 bg-white lg:col-span-6">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Payment Status Follow-Ups
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Overdue, pending, and partial customer balances
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('invoices')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
            >
              All Invoices
            </button>
          </div>

          {actionInvoices.length === 0 ? (
            <div className="flex items-center gap-2.5 px-5 py-8 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>All customer invoices are paid in full.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {actionInvoices.map((inv) => {
                const balance = roundMoney(inv.total - inv.paidAmount);
                const isOverdue = inv.status === 'Overdue';
                return (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                        <span className="truncate">{inv.customerName}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono">{inv.invoiceNumber}</span>
                        <span aria-hidden="true">·</span>
                        <span>Due {inv.dueDate}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            isOverdue ? 'text-red-700' : 'text-amber-700'
                          }`}
                        >
                          {isOverdue ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" />
                          )}
                          {inv.status}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {formatCurrency(balance)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onMarkInvoicePaid(inv)}
                        className="whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800"
                      >
                        Mark Paid
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
