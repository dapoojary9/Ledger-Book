import { useMemo, useState } from 'react';
import { Download, FileSpreadsheet } from 'lucide-react';
import type { BusinessSettings, LedgerState } from '../types/accounting';
import {
  computeMonthlyProfitReports,
  computeQuarterlyTaxSummary,
  exportToCsv,
  formatCurrency,
  roundMoney,
} from '../utils/accounting';

interface ReportsTaxViewProps {
  state: LedgerState;
  onUpdateSettings: (patch: Partial<BusinessSettings>) => Promise<unknown>;
  onOpenGoogleSheets: () => void;
}

export function ReportsTaxView({
  state,
  onUpdateSettings,
  onOpenGoogleSheets,
}: ReportsTaxViewProps) {
  const [basis, setBasis] = useState<'accrual' | 'cash'>('accrual');
  const [taxRateInput, setTaxRateInput] = useState(
    String(state.settings.defaultTaxRate)
  );

  const monthlyReports = useMemo(
    () => computeMonthlyProfitReports(state.invoices, state.expenses, basis),
    [state.invoices, state.expenses, basis]
  );

  const taxQuarters = useMemo(
    () => computeQuarterlyTaxSummary(state.invoices, state.expenses, basis),
    [state.invoices, state.expenses, basis]
  );

  const annualTotals = useMemo(() => {
    const rev = roundMoney(
      monthlyReports.reduce(
        (acc, m) =>
          acc + (basis === 'cash' ? m.collectedRevenue : m.invoicedRevenue),
        0
      )
    );
    const cogs = roundMoney(
      monthlyReports.reduce((acc, m) => acc + m.cogsExpenses, 0)
    );
    const opex = roundMoney(
      monthlyReports.reduce((acc, m) => acc + m.operatingExpenses, 0)
    );
    const gross = roundMoney(rev - cogs);
    const net = roundMoney(rev - cogs - opex);
    const salesTax = roundMoney(
      monthlyReports.reduce((acc, m) => acc + m.salesTaxCollected, 0)
    );
    const inputTax = roundMoney(
      monthlyReports.reduce((acc, m) => acc + m.inputTaxPaid, 0)
    );
    const netTax = roundMoney(salesTax - inputTax);
    const margin = rev > 0 ? roundMoney((net / rev) * 100) : 0;
    return { rev, cogs, opex, gross, net, salesTax, inputTax, netTax, margin };
  }, [monthlyReports, basis]);

  const handleSaveTaxRate = async () => {
    const parsed = Number(taxRateInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 40) return;
    await onUpdateSettings({ defaultTaxRate: roundMoney(parsed) });
  };

  const handleExportMonthly = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    exportToCsv(
      `monthly-profit-report-${basis}-${todayStr}.csv`,
      [
        'Month',
        'Revenue',
        'COGS',
        'Gross Profit',
        'Operating Expenses',
        'Net Profit',
        'Margin %',
        'Sales Tax Collected',
        'Input Tax Credit',
        'Net Tax Liability',
      ],
      monthlyReports.map((m) => [
        m.monthLabel,
        basis === 'cash' ? m.collectedRevenue : m.invoicedRevenue,
        m.cogsExpenses,
        m.grossProfit,
        m.operatingExpenses,
        m.netProfit,
        m.profitMarginPct,
        m.salesTaxCollected,
        m.inputTaxPaid,
        m.netTaxLiability,
      ])
    );
  };

  const handleExportTax = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    exportToCsv(
      `quarterly-tax-summary-${basis}-${todayStr}.csv`,
      [
        'Quarter',
        'Taxable Sales',
        'Sales Tax Collected',
        'Deductible Expenses',
        'Input Tax Credit',
        'Net Tax Liability',
        'Effective Tax Rate %',
      ],
      taxQuarters.map((q) => [
        q.periodLabel,
        q.taxableSales,
        q.salesTaxCollected,
        q.deductibleExpenses,
        q.inputTaxCredit,
        q.netTaxLiability,
        q.effectiveTaxRatePct,
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Controls & Accounting Basis Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setBasis('accrual')}
              className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                basis === 'accrual'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Accrual Basis (Invoiced)
            </button>
            <button
              type="button"
              onClick={() => setBasis('cash')}
              className={`whitespace-nowrap shrink-0 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                basis === 'cash'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cash Basis (Collected)
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Default Tax Rate (%):</span>
            <input
              type="number"
              step="0.1"
              min="0"
              max="40"
              value={taxRateInput}
              onChange={(e) => setTaxRateInput(e.target.value)}
              onBlur={handleSaveTaxRate}
              className="h-8 w-20 rounded border border-slate-300 px-2 font-mono text-xs text-slate-900 tabular-nums"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenGoogleSheets}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          Sync Reports to Google Sheets
        </button>
      </div>

      {/* Automated Monthly Profit & Loss Statement */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Automated Monthly Profit & Loss (P&L)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Calculated live from {state.invoices.length} customer invoices and{' '}
              {state.expenses.length} business expenses
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportMonthly}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export P&L CSV
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Month</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Revenue</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">COGS</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Gross Profit</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Operating Exp.</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Net Profit</th>
                <th className="px-4 py-2.5 text-right font-mono">Margin %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {monthlyReports.map((row) => {
                const rev =
                  basis === 'cash' ? row.collectedRevenue : row.invoicedRevenue;
                return (
                  <tr key={row.monthKey} className="h-10 hover:bg-slate-50">
                    <td className="border-r border-slate-200 px-4 font-medium text-slate-900 whitespace-nowrap">
                      {row.monthLabel}
                      <span className="ml-2 text-[11px] font-normal text-slate-400">
                        ({row.invoiceCount} inv / {row.expenseCount} exp)
                      </span>
                    </td>
                    <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                      {formatCurrency(rev)}
                    </td>
                    <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {formatCurrency(row.cogsExpenses)}
                    </td>
                    <td className="border-r border-slate-200 px-4 text-right font-mono text-xs font-medium text-slate-800 tabular-nums">
                      {formatCurrency(row.grossProfit)}
                    </td>
                    <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                      {formatCurrency(row.operatingExpenses)}
                    </td>
                    <td
                      className={`border-r border-slate-200 px-4 text-right font-mono text-xs font-semibold tabular-nums ${
                        row.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatCurrency(row.netProfit)}
                    </td>
                    <td className="px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {row.profitMarginPct.toFixed(1)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900">
                <td className="border-r border-slate-200 px-4 py-3 font-mono">
                  Total Period
                </td>
                <td className="border-r border-slate-200 px-4 py-3 text-right font-mono tabular-nums">
                  {formatCurrency(annualTotals.rev)}
                </td>
                <td className="border-r border-slate-200 px-4 py-3 text-right font-mono tabular-nums">
                  {formatCurrency(annualTotals.cogs)}
                </td>
                <td className="border-r border-slate-200 px-4 py-3 text-right font-mono tabular-nums">
                  {formatCurrency(annualTotals.gross)}
                </td>
                <td className="border-r border-slate-200 px-4 py-3 text-right font-mono tabular-nums">
                  {formatCurrency(annualTotals.opex)}
                </td>
                <td className="border-r border-slate-200 px-4 py-3 text-right font-mono text-emerald-700 tabular-nums">
                  {formatCurrency(annualTotals.net)}
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  {annualTotals.margin.toFixed(1)}%
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Automated Tax Summary */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Automated Quarterly Tax Summary
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Sales tax collected minus deductible input tax credits on vendor purchases
            </p>
          </div>
          <button
            type="button"
            onClick={handleExportTax}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export Tax CSV
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 border-b border-slate-200 bg-slate-50/70 p-5 sm:grid-cols-3">
          <div>
            <div className="text-xs text-slate-500">Sales Tax Collected</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {formatCurrency(annualTotals.salesTax)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Deductible Input Tax Credit</div>
            <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
              − {formatCurrency(annualTotals.inputTax)}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Estimated Net Tax Liability</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
              {formatCurrency(annualTotals.netTax)}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-medium text-slate-500">
                <th className="border-r border-slate-200 px-4 py-2.5 font-mono">Quarter</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Taxable Sales</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Sales Tax Collected</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Deductible Expenses</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Input Tax Credit</th>
                <th className="border-r border-slate-200 px-4 py-2.5 text-right font-mono">Net Tax Due</th>
                <th className="px-4 py-2.5 text-right font-mono">Eff. Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {taxQuarters.map((q) => (
                <tr key={q.quarterKey} className="h-10 hover:bg-slate-50">
                  <td className="border-r border-slate-200 px-4 font-semibold text-slate-900">
                    {q.periodLabel}
                  </td>
                  <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                    {formatCurrency(q.taxableSales)}
                  </td>
                  <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-800 tabular-nums">
                    {formatCurrency(q.salesTaxCollected)}
                  </td>
                  <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {formatCurrency(q.deductibleExpenses)}
                  </td>
                  <td className="border-r border-slate-200 px-4 text-right font-mono text-xs text-emerald-700 tabular-nums">
                    {formatCurrency(q.inputTaxCredit)}
                  </td>
                  <td className="border-r border-slate-200 px-4 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {formatCurrency(q.netTaxLiability)}
                  </td>
                  <td className="px-4 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {q.effectiveTaxRatePct.toFixed(2)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
