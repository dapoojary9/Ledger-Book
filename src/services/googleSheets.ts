import type {
  CustomerRecord,
  ExpenseRecord,
  InventoryItem,
  InvoiceRecord,
  LedgerState,
  VendorRecord,
} from '../types/accounting';
import { computeMonthlyProfitReports, computeQuarterlyTaxSummary, getStockStatus, roundMoney } from '../utils/accounting';

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheetTitles: string[];
  spreadsheetUrl: string;
}

const REQUIRED_TABS = [
  'Invoices',
  'Expenses',
  'Inventory',
  'Vendors',
  'Customers',
  'Monthly_Profit',
  'Tax_Summary',
];

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match && match[1]) return match[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

async function sheetsFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.error?.message || `Google Sheets API error (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  const data = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`,
    accessToken
  );

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Untitled Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}`,
    sheetTitles: (data.sheets || [])
      .map((s) => s.properties?.title)
      .filter((t): t is string => Boolean(t)),
  };
}

export async function createAccountingWorkbook(
  accessToken: string,
  title: string
): Promise<SpreadsheetMetadata> {
  const created = await sheetsFetch<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { sheetId?: number; title?: string } }>;
  }>('https://sheets.googleapis.com/v4/spreadsheets', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title },
      sheets: REQUIRED_TABS.map((tabName) => ({
        properties: {
          title: tabName,
          gridProperties: { frozenRowCount: 1 },
        },
      })),
    }),
  });

  // Apply bold header formatting to row 1 of each tab
  const requests = (created.sheets || []).map((s) => ({
    repeatCell: {
      range: {
        sheetId: s.properties?.sheetId,
        startRowIndex: 0,
        endRowIndex: 1,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.06, green: 0.46, blue: 0.43 },
          textFormat: {
            foregroundColor: { red: 1, green: 1, blue: 1 },
            bold: true,
          },
        },
      },
      fields: 'userEnteredFormat(backgroundColor,textFormat)',
    },
  }));

  if (requests.length > 0) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );
  }

  return {
    spreadsheetId: created.spreadsheetId,
    title: created.properties?.title || title,
    spreadsheetUrl:
      created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}`,
    sheetTitles: REQUIRED_TABS,
  };
}

export async function pushLedgerToGoogleSheets(
  accessToken: string,
  spreadsheetId: string,
  state: LedgerState
): Promise<SpreadsheetMetadata> {
  // 1. Fetch existing tabs so we never assume tab names
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const missingTabs = REQUIRED_TABS.filter((tab) => !meta.sheetTitles.includes(tab));

  if (missingTabs.length > 0) {
    await sheetsFetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: missingTabs.map((title) => ({
            addSheet: {
              properties: {
                title,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          })),
        }),
      }
    );
  }

  const monthlyReports = computeMonthlyProfitReports(state.invoices, state.expenses, 'accrual');
  const taxSummary = computeQuarterlyTaxSummary(state.invoices, state.expenses, 'accrual');

  const invoiceRows: (string | number)[][] = [
    [
      'Invoice #',
      'Date',
      'Due Date',
      'Customer Name',
      'Description',
      'Subtotal',
      'Tax Rate %',
      'Tax Amount',
      'Total',
      'Payment Status',
      'Paid Amount',
      'Paid Date',
      'Customer Address',
    ],
    ...state.invoices.map((i) => [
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
      i.paidDate || '',
      i.buyerAddress || '',
    ]),
  ];

  const expenseRows: (string | number)[][] = [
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
    ...state.expenses.map((e) => [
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
    ]),
  ];

  const inventoryRows: (string | number)[][] = [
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
      'Stock Status',
    ],
    ...state.inventory.map((item) => [
      item.sku,
      item.name,
      item.category,
      item.vendorName,
      item.stockQty,
      item.reorderPoint,
      item.unit,
      item.unitCost,
      item.sellingPrice,
      roundMoney(item.stockQty * item.unitCost),
      getStockStatus(item),
    ]),
  ];

  const vendorRows: (string | number)[][] = [
    ['Vendor ID', 'Vendor Name', 'Contact Name', 'Email', 'Phone', 'Category', 'Payment Terms', 'Notes'],
    ...state.vendors.map((v) => [
      v.id,
      v.name,
      v.contactName,
      v.email,
      v.phone,
      v.category,
      v.paymentTerms,
      v.notes,
    ]),
  ];

  const customerRows: (string | number)[][] = [
    ['Customer ID', 'Customer Name', 'Contact Name', 'Email', 'Phone', 'Address', 'GSTIN', 'State', 'State Code', 'Payment Terms', 'Notes'],
    ...(state.customers || []).map((c) => [
      c.id,
      c.name,
      c.contactName,
      c.email,
      c.phone,
      c.address,
      c.gstin,
      c.state,
      c.stateCode,
      c.paymentTerms,
      c.notes,
    ]),
  ];

  const monthlyRows: (string | number)[][] = [
    [
      'Month',
      'Invoiced Revenue',
      'Collected Revenue',
      'COGS',
      'Operating Expenses',
      'Total Expenses',
      'Gross Profit',
      'Net Profit',
      'Margin %',
      'Sales Tax Collected',
      'Input Tax Paid',
      'Net Tax Liability',
    ],
    ...monthlyReports.map((m) => [
      m.monthLabel,
      m.invoicedRevenue,
      m.collectedRevenue,
      m.cogsExpenses,
      m.operatingExpenses,
      m.totalExpenses,
      m.grossProfit,
      m.netProfit,
      m.profitMarginPct,
      m.salesTaxCollected,
      m.inputTaxPaid,
      m.netTaxLiability,
    ]),
  ];

  const taxRows: (string | number)[][] = [
    [
      'Period',
      'Taxable Sales',
      'Sales Tax Collected',
      'Deductible Expenses',
      'Input Tax Credit',
      'Net Tax Liability',
      'Effective Tax Rate %',
    ],
    ...taxSummary.map((t) => [
      t.periodLabel,
      t.taxableSales,
      t.salesTaxCollected,
      t.deductibleExpenses,
      t.inputTaxCredit,
      t.netTaxLiability,
      t.effectiveTaxRatePct,
    ]),
  ];

  // Clear existing ranges first so deleted rows don't linger
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: REQUIRED_TABS.map((t) => `'${t}'!A1:Z1000`),
      }),
    }
  );

  // Batch write all 7 tabs
  await sheetsFetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: "'Invoices'!A1", values: invoiceRows },
          { range: "'Expenses'!A1", values: expenseRows },
          { range: "'Inventory'!A1", values: inventoryRows },
          { range: "'Vendors'!A1", values: vendorRows },
          { range: "'Customers'!A1", values: customerRows },
          { range: "'Monthly_Profit'!A1", values: monthlyRows },
          { range: "'Tax_Summary'!A1", values: taxRows },
        ],
      }),
    }
  );

  return await getSpreadsheetMetadata(accessToken, spreadsheetId);
}

export async function pullLedgerFromGoogleSheet(
  accessToken: string,
  spreadsheetId: string
): Promise<{
  invoices?: InvoiceRecord[];
  expenses?: ExpenseRecord[];
  inventory?: InventoryItem[];
  vendors?: VendorRecord[];
  customers?: CustomerRecord[];
}> {
  const meta = await getSpreadsheetMetadata(accessToken, spreadsheetId);
  const tabsToRead = REQUIRED_TABS.filter((t) => meta.sheetTitles.includes(t));
  if (tabsToRead.length === 0 && meta.sheetTitles.length > 0) {
    // Fallback: read the first sheet as Invoices if user connected a custom sheet
    tabsToRead.push(meta.sheetTitles[0]);
  }

  const query = tabsToRead.map((t) => `ranges=${encodeURIComponent(`'${t}'!A1:M500`)}`).join('&');
  const batchData = await sheetsFetch<{
    valueRanges: Array<{ range: string; values?: string[][] }>;
  }>(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${query}`,
    accessToken
  );

  const now = new Date().toISOString();
  const result: {
    invoices?: InvoiceRecord[];
    expenses?: ExpenseRecord[];
    inventory?: InventoryItem[];
    vendors?: VendorRecord[];
    customers?: CustomerRecord[];
  } = {};

  for (const vr of batchData.valueRanges || []) {
    const rows = vr.values || [];
    if (rows.length < 2) continue;
    const rangeLower = vr.range.toLowerCase();
    const dataRows = rows.slice(1).filter((r) => r.some((c) => String(c || '').trim() !== ''));

    if (rangeLower.includes('invoices') || tabsToRead.length === 1) {
      result.invoices = dataRows.map((r, idx) => {
        const amount = Number(String(r[5] || '0').replace(/[^0-9.-]/g, '')) || 0;
        const taxRate = Number(String(r[6] || '8.5').replace(/[^0-9.-]/g, '')) || 0;
        const taxAmount =
          Number(String(r[7] || '').replace(/[^0-9.-]/g, '')) ||
          roundMoney((amount * taxRate) / 100);
        const total =
          Number(String(r[8] || '').replace(/[^0-9.-]/g, '')) || roundMoney(amount + taxAmount);
        const rawStatus = String(r[9] || 'Pending').trim();
        const status: InvoiceRecord['status'] =
          rawStatus === 'Paid' || rawStatus === 'Overdue' || rawStatus === 'Partial'
            ? rawStatus
            : 'Pending';
        const paidAmount =
          Number(String(r[10] || '').replace(/[^0-9.-]/g, '')) ||
          (status === 'Paid' ? total : 0);

        return {
          id: `gs-inv-${idx + 1}-${Date.now()}`,
          invoiceNumber: String(r[0] || `INV-${100 + idx}`),
          date: String(r[1] || now.slice(0, 10)),
          dueDate: String(r[2] || now.slice(0, 10)),
          customerName: String(r[3] || 'Unnamed Customer'),
          buyerAddress: r[12] ? String(r[12]) : '',
          description: String(r[4] || ''),
          amount: roundMoney(amount),
          taxRate: roundMoney(taxRate),
          taxAmount: roundMoney(taxAmount),
          total: roundMoney(total),
          status,
          paidAmount: roundMoney(paidAmount),
          paidDate: r[11] ? String(r[11]) : status === 'Paid' ? now.slice(0, 10) : null,
          updatedAt: now,
        };
      });
    } else if (rangeLower.includes('expenses')) {
      result.expenses = dataRows.map((r, idx) => {
        const netAmount = Number(String(r[5] || '0').replace(/[^0-9.-]/g, '')) || 0;
        const taxAmount = Number(String(r[6] || '0').replace(/[^0-9.-]/g, '')) || 0;
        const totalAmount =
          Number(String(r[7] || '').replace(/[^0-9.-]/g, '')) || roundMoney(netAmount + taxAmount);
        return {
          id: `gs-exp-${idx + 1}-${Date.now()}`,
          expenseNumber: String(r[0] || `EXP-${200 + idx}`),
          date: String(r[1] || now.slice(0, 10)),
          vendorId: '',
          vendorName: String(r[2] || 'General Vendor'),
          category: (String(r[3] || 'Office & Supplies') as ExpenseRecord['category']),
          description: String(r[4] || ''),
          netAmount: roundMoney(netAmount),
          taxAmount: roundMoney(taxAmount),
          totalAmount: roundMoney(totalAmount),
          paymentMethod: (String(r[8] || 'Bank Transfer') as ExpenseRecord['paymentMethod']),
          taxDeductible: String(r[9] || 'Yes').toLowerCase() !== 'no',
          updatedAt: now,
        };
      });
    } else if (rangeLower.includes('inventory')) {
      result.inventory = dataRows.map((r, idx) => ({
        id: `gs-stk-${idx + 1}-${Date.now()}`,
        sku: String(r[0] || `SKU-${idx + 1}`),
        name: String(r[1] || 'Item'),
        category: String(r[2] || 'General'),
        vendorId: '',
        vendorName: String(r[3] || 'Unassigned'),
        stockQty: Number(r[4] || 0),
        reorderPoint: Number(r[5] || 5),
        unit: String(r[6] || 'pcs'),
        unitCost: Number(String(r[7] || '0').replace(/[^0-9.-]/g, '')) || 0,
        sellingPrice: Number(String(r[8] || '0').replace(/[^0-9.-]/g, '')) || 0,
        updatedAt: now,
      }));
    } else if (rangeLower.includes('vendors')) {
      result.vendors = dataRows.map((r, idx) => ({
        id: String(r[0] || `gs-vnd-${idx + 1}`),
        name: String(r[1] || 'Vendor'),
        contactName: String(r[2] || ''),
        email: String(r[3] || ''),
        phone: String(r[4] || ''),
        category: (String(r[5] || 'Inventory & COGS') as VendorRecord['category']),
        paymentTerms: (String(r[6] || 'Net 30') as VendorRecord['paymentTerms']),
        notes: String(r[7] || ''),
        updatedAt: now,
      }));
    } else if (rangeLower.includes('customers')) {
      result.customers = dataRows.map((r, idx) => ({
        id: String(r[0] || `gs-cust-${idx + 1}`),
        name: String(r[1] || 'Customer'),
        contactName: String(r[2] || ''),
        email: String(r[3] || ''),
        phone: String(r[4] || ''),
        address: String(r[5] || ''),
        gstin: String(r[6] || ''),
        state: String(r[7] || 'Karnataka'),
        stateCode: String(r[8] || '29'),
        paymentTerms: (String(r[9] || 'Net 15') as CustomerRecord['paymentTerms']),
        notes: String(r[10] || ''),
        updatedAt: now,
      }));
    }
  }

  return result;
}
