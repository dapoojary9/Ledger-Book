export type PaymentStatus = 'Paid' | 'Pending' | 'Overdue' | 'Partial';

export type ExpenseCategory =
  | 'Inventory & COGS'
  | 'Payroll & Contractors'
  | 'Rent & Utilities'
  | 'Software & Tools'
  | 'Shipping & Logistics'
  | 'Marketing'
  | 'Office & Supplies';

export type PaymentMethod = 'Bank Transfer' | 'Corporate Card' | 'ACH' | 'Cash' | 'Check';

export interface InvoiceLineItem {
  id: string;
  inventoryItemId?: string;
  name: string;
  hsnCode?: string;
  gstRate?: number;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string; // Format: EP 061
  date: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  customerId?: string;
  customerName: string;
  buyerAddress?: string;
  buyerGstin?: string;
  buyerState?: string;
  buyerStateCode?: string;
  transportMode?: string;
  vehicleNumber?: string;
  dateOfSupply?: string;
  placeOfSupply?: string;
  reverseCharge?: 'No' | 'Yes';
  forwardingCharges?: number;
  description: string;
  items?: InvoiceLineItem[];
  amount: number; // pre-tax subtotal (items + forwarding)
  taxRate: number; // total GST percentage e.g. 12 (CGST 6% + SGST 6%)
  taxAmount: number;
  total: number;
  status: PaymentStatus;
  paidAmount: number;
  paidDate: string | null;
  updatedAt: string;
}

export interface ExpenseRecord {
  id: string;
  expenseNumber: string;
  date: string; // YYYY-MM-DD
  vendorId: string;
  vendorName: string;
  category: ExpenseCategory;
  description: string;
  netAmount: number;
  taxAmount: number;
  totalAmount: number;
  paymentMethod: PaymentMethod;
  taxDeductible: boolean;
  updatedAt: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  vendorId: string;
  vendorName: string;
  unitCost: number;
  sellingPrice: number;
  stockQty: number;
  reorderPoint: number;
  unit: string;
  updatedAt: string;
}

export interface CustomerRecord {
  id: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  gstin: string;
  state: string;
  stateCode: string;
  paymentTerms: 'Due on Receipt' | 'Net 15' | 'Net 30' | 'Net 45';
  notes: string;
  updatedAt: string;
}

export interface VendorRecord {
  id: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  category: ExpenseCategory;
  paymentTerms: 'Due on Receipt' | 'Net 15' | 'Net 30' | 'Net 45';
  notes: string;
  updatedAt: string;
}

export interface InvoiceTextFormatting {
  fontFamily: 'helvetica' | 'times' | 'courier';
  fontSize: 'compact' | 'standard' | 'large';
  companyNameBold: boolean;
  companyNameItalic: boolean;
  companyNameUppercase: boolean;
  companyNameColor: string;
  headingUppercase: boolean;
  termsBold: boolean;
  termsItalic: boolean;
  textAlign: 'left' | 'center';
}

export interface BusinessSettings {
  businessName: string;
  businessAddress?: string;
  businessPhone?: string;
  businessEmail?: string;
  companyLogoDataUrl?: string | null;
  gstin?: string;
  stateName?: string;
  stateCode?: string;
  uan?: string;
  bankName?: string;
  bankBranch?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  invoiceTitle?: string;
  termsConditions?: string;
  declarationText?: string;
  signatoryLabel?: string;
  customerSealLabel?: string;
  invoiceFormatting?: InvoiceTextFormatting;
  defaultTaxRate: number;
  currency: string;
  linkedSpreadsheetId: string | null;
  linkedSpreadsheetTitle: string | null;
  lastGoogleSyncAt: string | null;
  authorizedEmails?: string[];
}

export interface LedgerState {
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  inventory: InventoryItem[];
  vendors: VendorRecord[];
  customers: CustomerRecord[];
  settings: BusinessSettings;
  revision: number;
}

export interface ConnectedDevice {
  clientId: string;
  deviceType: 'desktop' | 'mobile';
  connectedAt: string;
}

export type WsServerMessage =
  | { type: 'sync:state'; state: LedgerState; devices: ConnectedDevice[] }
  | { type: 'presence:update'; devices: ConnectedDevice[] }
  | { type: 'invoice:upsert'; invoice: InvoiceRecord; revision: number }
  | { type: 'invoice:delete'; id: string; revision: number }
  | { type: 'expense:upsert'; expense: ExpenseRecord; revision: number }
  | { type: 'expense:delete'; id: string; revision: number }
  | { type: 'inventory:upsert'; item: InventoryItem; revision: number }
  | { type: 'inventory:delete'; id: string; revision: number }
  | { type: 'vendor:upsert'; vendor: VendorRecord; revision: number }
  | { type: 'vendor:delete'; id: string; revision: number }
  | { type: 'customer:upsert'; customer: CustomerRecord; revision: number }
  | { type: 'customer:delete'; id: string; revision: number }
  | { type: 'settings:update'; settings: BusinessSettings; revision: number };

export interface MonthlyProfitRow {
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g. Nov 2026
  invoicedRevenue: number;
  collectedRevenue: number;
  cogsExpenses: number;
  operatingExpenses: number;
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
  profitMarginPct: number;
  salesTaxCollected: number;
  inputTaxPaid: number;
  netTaxLiability: number;
  invoiceCount: number;
  expenseCount: number;
}

export interface TaxQuarterRow {
  quarterKey: string; // e.g. 2026-Q4
  periodLabel: string;
  taxableSales: number;
  salesTaxCollected: number;
  deductibleExpenses: number;
  inputTaxCredit: number;
  netTaxLiability: number;
  effectiveTaxRatePct: number;
}
