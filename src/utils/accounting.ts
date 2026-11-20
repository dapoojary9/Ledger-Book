import type {
  ExpenseCategory,
  ExpenseRecord,
  InventoryItem,
  InvoiceLineItem,
  InvoiceRecord,
  MonthlyProfitRow,
  TaxQuarterRow,
} from '../types/accounting';

export function getInvoiceItems(invoice: InvoiceRecord): InvoiceLineItem[] {
  if (invoice.items && invoice.items.length > 0) {
    return invoice.items.map((it) => ({
      ...it,
      hsnCode: it.hsnCode || '4819',
      gstRate: it.gstRate ?? invoice.taxRate,
    }));
  }
  return [
    {
      id: `${invoice.id}-item-1`,
      name: invoice.description || 'Goods & services',
      hsnCode: '4819',
      gstRate: invoice.taxRate,
      quantity: 1,
      unitPrice: invoice.amount,
      lineTotal: invoice.amount,
    },
  ];
}

export function summarizeInvoiceItems(items: InvoiceLineItem[]): string {
  if (!items.length) return 'Goods & services';
  if (items.length === 1) {
    const it = items[0];
    return it.quantity > 1 ? `${it.name} (x${it.quantity})` : it.name;
  }
  return items
    .map((it) => (it.quantity > 1 ? `${it.name} (x${it.quantity})` : it.name))
    .join(', ');
}

export function getNextEpInvoiceNumber(invoices: InvoiceRecord[]): string {
  let maxNum = 60;
  for (const inv of invoices) {
    const match = inv.invoiceNumber.match(/^EP\s*0*(\d+)$/i);
    if (match && match[1]) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  const next = maxNum + 1;
  return `EP ${String(next).padStart(3, '0')}`;
}

export function formatDateDDMMYYYY(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function amountToIndianWords(value: number): string {
  const safe = Math.max(0, Number.isFinite(value) ? value : 0);
  const whole = Math.floor(safe);
  const paise = Math.round((safe - whole) * 100);

  const ones = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const tens = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];

  const twoDigits = (n: number): string => {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    const t = Math.floor(n / 10);
    const o = n % 10;
    return o > 0 ? `${tens[t]} ${ones[o]}` : tens[t];
  };

  const intToWords = (num: number): string => {
    if (num === 0) return 'Zero';
    const parts: string[] = [];
    const crore = Math.floor(num / 10000000);
    const lakh = Math.floor((num % 10000000) / 100000);
    const thousand = Math.floor((num % 100000) / 1000);
    const hundred = Math.floor((num % 1000) / 100);
    const rest = num % 100;

    if (crore > 0) parts.push(`${intToWords(crore)} Crore`);
    if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`);
    if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`);
    if (hundred > 0) parts.push(`${ones[hundred]} Hundred`);
    if (rest > 0) {
      if (parts.length > 0) parts.push(`and ${twoDigits(rest)}`);
      else parts.push(twoDigits(rest));
    }
    return parts.join(' ').trim();
  };

  const wholeWords = intToWords(whole);
  if (paise > 0) {
    return `${wholeWords} and ${twoDigits(paise)} Paise Only`;
  }
  return `${wholeWords} Only`;
}

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Inventory & COGS',
  'Payroll & Contractors',
  'Rent & Utilities',
  'Software & Tools',
  'Shipping & Logistics',
  'Marketing',
  'Office & Supplies',
];

export function formatCurrency(value: number, compact = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (compact && Math.abs(safe) >= 1000) {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(safe);
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function formatInrPdf(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const formatted = new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(safe);
  return `INR ${formatted}`;
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getMonthLabel(monthKey: string): string {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month) return monthKey;
  const date = new Date(year, month - 1, 1);
  return date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

export function getStockStatus(item: InventoryItem): 'Out of Stock' | 'Low Stock' | 'In Stock' {
  if (item.stockQty <= 0) return 'Out of Stock';
  if (item.stockQty <= item.reorderPoint) return 'Low Stock';
  return 'In Stock';
}

export function computeMonthlyProfitReports(
  invoices: InvoiceRecord[],
  expenses: ExpenseRecord[],
  basis: 'accrual' | 'cash' = 'accrual'
): MonthlyProfitRow[] {
  const monthSet = new Set<string>();
  for (const inv of invoices) {
    if (inv.date?.length >= 7) monthSet.add(inv.date.slice(0, 7));
  }
  for (const exp of expenses) {
    if (exp.date?.length >= 7) monthSet.add(exp.date.slice(0, 7));
  }

  const sortedMonths = Array.from(monthSet).sort();

  return sortedMonths.map((monthKey) => {
    const monthInvoices = invoices.filter((i) => i.date.startsWith(monthKey));
    const monthExpenses = expenses.filter((e) => e.date.startsWith(monthKey));

    const invoicedRevenue = roundMoney(monthInvoices.reduce((acc, i) => acc + i.amount, 0));
    const collectedRevenue = roundMoney(
      monthInvoices.reduce((acc, i) => {
        if (i.status === 'Paid') return acc + i.amount;
        if (i.status === 'Partial' && i.total > 0) {
          const ratio = Math.min(1, i.paidAmount / i.total);
          return acc + i.amount * ratio;
        }
        return acc;
      }, 0)
    );

    const activeRevenue = basis === 'cash' ? collectedRevenue : invoicedRevenue;

    const cogsExpenses = roundMoney(
      monthExpenses
        .filter((e) => e.category === 'Inventory & COGS')
        .reduce((acc, e) => acc + e.netAmount, 0)
    );
    const operatingExpenses = roundMoney(
      monthExpenses
        .filter((e) => e.category !== 'Inventory & COGS')
        .reduce((acc, e) => acc + e.netAmount, 0)
    );
    const totalExpenses = roundMoney(cogsExpenses + operatingExpenses);
    const grossProfit = roundMoney(activeRevenue - cogsExpenses);
    const netProfit = roundMoney(activeRevenue - totalExpenses);
    const profitMarginPct = activeRevenue > 0 ? roundMoney((netProfit / activeRevenue) * 100) : 0;

    const salesTaxCollected = roundMoney(
      monthInvoices.reduce((acc, i) => {
        if (basis === 'cash') {
          if (i.status === 'Paid') return acc + i.taxAmount;
          if (i.status === 'Partial' && i.total > 0) {
            return acc + i.taxAmount * Math.min(1, i.paidAmount / i.total);
          }
          return acc;
        }
        return acc + i.taxAmount;
      }, 0)
    );

    const inputTaxPaid = roundMoney(
      monthExpenses
        .filter((e) => e.taxDeductible)
        .reduce((acc, e) => acc + e.taxAmount, 0)
    );

    const netTaxLiability = roundMoney(salesTaxCollected - inputTaxPaid);

    return {
      monthKey,
      monthLabel: getMonthLabel(monthKey),
      invoicedRevenue,
      collectedRevenue,
      cogsExpenses,
      operatingExpenses,
      totalExpenses,
      grossProfit,
      netProfit,
      profitMarginPct,
      salesTaxCollected,
      inputTaxPaid,
      netTaxLiability,
      invoiceCount: monthInvoices.length,
      expenseCount: monthExpenses.length,
    };
  });
}

export function computeQuarterlyTaxSummary(
  invoices: InvoiceRecord[],
  expenses: ExpenseRecord[],
  basis: 'accrual' | 'cash' = 'accrual'
): TaxQuarterRow[] {
  const monthly = computeMonthlyProfitReports(invoices, expenses, basis);
  const map = new Map<string, TaxQuarterRow>();

  for (const row of monthly) {
    const [yearStr, monthStr] = row.monthKey.split('-');
    const q = Math.ceil(Number(monthStr) / 3);
    const quarterKey = `${yearStr}-Q${q}`;
    const existing = map.get(quarterKey) ?? {
      quarterKey,
      periodLabel: `Q${q} ${yearStr}`,
      taxableSales: 0,
      salesTaxCollected: 0,
      deductibleExpenses: 0,
      inputTaxCredit: 0,
      netTaxLiability: 0,
      effectiveTaxRatePct: 0,
    };

    const sales = basis === 'cash' ? row.collectedRevenue : row.invoicedRevenue;
    existing.taxableSales = roundMoney(existing.taxableSales + sales);
    existing.salesTaxCollected = roundMoney(existing.salesTaxCollected + row.salesTaxCollected);
    existing.deductibleExpenses = roundMoney(existing.deductibleExpenses + row.totalExpenses);
    existing.inputTaxCredit = roundMoney(existing.inputTaxCredit + row.inputTaxPaid);
    existing.netTaxLiability = roundMoney(existing.netTaxLiability + row.netTaxLiability);
    existing.effectiveTaxRatePct =
      existing.taxableSales > 0
        ? roundMoney((existing.salesTaxCollected / existing.taxableSales) * 100)
        : 0;

    map.set(quarterKey, existing);
  }

  return Array.from(map.values()).sort((a, b) => a.quarterKey.localeCompare(b.quarterKey));
}

export function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
