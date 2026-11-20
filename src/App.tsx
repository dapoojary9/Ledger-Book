import { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  FileSpreadsheet,
  LayoutDashboard,
  Package,
  Plus,
  Receipt,
  Settings,
  Smartphone,
  Truck,
  UserCheck,
  Users,
} from 'lucide-react';
import { ConfirmModal } from './components/ConfirmModal';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import { ExpensesSheetView } from './components/ExpensesSheetView';
import { GoogleSheetsModal } from './components/GoogleSheetsModal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { InventoryView } from './components/InventoryView';
import { InvoiceEditorModal } from './components/InvoiceEditorModal';
import { InvoicePrintModal } from './components/InvoicePrintModal';
import { InvoicesSheetView } from './components/InvoicesSheetView';
import { MobileSyncModal } from './components/MobileSyncModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReportsTaxView } from './components/ReportsTaxView';
import { SettingsView } from './components/SettingsView';
import { VendorsView } from './components/VendorsView';
import {
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from './services/firebaseAuth';
import { useRealtimeLedger } from './services/realtimeClient';
import type {
  CustomerRecord,
  ExpenseRecord,
  InventoryItem,
  InvoiceRecord,
  VendorRecord,
} from './types/accounting';
import { getStockStatus } from './utils/accounting';

type ActiveTab =
  | 'overview'
  | 'invoices'
  | 'expenses'
  | 'inventory'
  | 'customers'
  | 'vendors'
  | 'reports'
  | 'settings';

const TAB_LABELS: Record<ActiveTab, string> = {
  overview: 'Overview',
  invoices: 'Invoices Ledger',
  expenses: 'Expenses',
  inventory: 'Stock & Alerts',
  customers: 'Customers',
  vendors: 'Vendors',
  reports: 'Profit & Tax Reports',
  settings: 'Invoice Settings',
};

export default function App() {
  const {
    state,
    devices,
    connectionStatus,
    lastSyncTime,
    error: serverError,
    upsertInvoice,
    deleteInvoice,
    upsertExpense,
    deleteExpense,
    upsertInventory,
    deleteInventory,
    upsertVendor,
    deleteVendor,
    upsertCustomer,
    deleteCustomer,
    updateSettings,
    importLedgerData,
  } = useRealtimeLedger();

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [invoiceEditorOpen, setInvoiceEditorOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRecord | null>(null);
  const [printInvoiceTarget, setPrintInvoiceTarget] = useState<InvoiceRecord | null>(null);

  // Firebase Auth / Google Sheets OAuth state
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<
    | null
    | { kind: 'invoice'; item: InvoiceRecord }
    | { kind: 'expense'; item: ExpenseRecord }
    | { kind: 'inventory'; item: InventoryItem }
    | { kind: 'vendor'; item: VendorRecord }
    | { kind: 'customer'; item: CustomerRecord }
  >(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser) => {
        setUser(authedUser);
        setNeedsAuth(false);
      },
      (maybeUser) => {
        setUser(maybeUser);
        setNeedsAuth(true);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = async (): Promise<string | null> => {
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setNeedsAuth(false);
      return result.accessToken;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setNeedsAuth(true);
  };

  const lowStockCount = useMemo(() => {
    if (!state) return 0;
    return state.inventory.filter((i) => getStockStatus(i) !== 'In Stock').length;
  }, [state]);

  const handleMarkInvoicePaid = async (inv: InvoiceRecord) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    await upsertInvoice({
      ...inv,
      status: 'Paid',
      paidAmount: inv.total,
      paidDate: todayStr,
    });
  };

  const handleQuickRestock = async (item: InventoryItem, delta: number) => {
    await upsertInventory({
      ...item,
      stockQty: item.stockQty + delta,
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'invoice') {
      await deleteInvoice(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'expense') {
      await deleteExpense(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'inventory') {
      await deleteInventory(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'vendor') {
      await deleteVendor(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'customer') {
      await deleteCustomer(deleteTarget.item.id);
    }
    setDeleteTarget(null);
  };

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white p-6 text-center">
          <div className="font-display text-lg font-semibold text-slate-900">
            LedgerSheet
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {serverError
              ? `Connection issue: ${serverError}`
              : 'Loading accounting workbook...'}
          </p>
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    suffix?: string;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'invoices', label: 'Invoices Ledger', icon: Receipt },
    { id: 'expenses', label: 'Expenses', icon: Truck },
    {
      id: 'inventory',
      label: 'Stock & Alerts',
      icon: Package,
      suffix: lowStockCount > 0 ? `${lowStockCount}` : undefined,
    },
    { id: 'customers', label: 'Customers', icon: UserCheck },
    { id: 'vendors', label: 'Vendors', icon: Users },
    { id: 'reports', label: 'Profit & Tax', icon: BarChart3 },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const mobileTabs: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'invoices', label: 'Invoices', icon: Receipt },
    { id: 'expenses', label: 'Expenses', icon: Truck },
    { id: 'inventory', label: 'Stock', icon: Package },
    { id: 'reports', label: 'Reports', icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Left Sidebar (248px) */}
      <aside className="hidden lg:flex lg:w-[248px] lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white">
        <div className="flex h-16 items-center border-b border-slate-200 px-6">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            LedgerSheet
          </span>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary Sidebar">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-teal-50 text-teal-800'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.suffix && (
                  <span className="font-mono text-xs font-semibold text-amber-700 tabular-nums">
                    {item.suffix}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar Sync & Google Workspace Footer */}
        <div className="space-y-3 border-t border-slate-200 p-4">
          <button
            type="button"
            onClick={() => setSyncModalOpen(true)}
            className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:bg-slate-100"
          >
            <span className="flex items-center gap-2 font-medium text-slate-700">
              <span
                className={`h-2 w-2 rounded-full ${
                  connectionStatus === 'connected'
                    ? 'bg-emerald-500'
                    : 'bg-amber-500'
                }`}
              />
              Live Device Sync
            </span>
            <span className="font-mono text-slate-500 tabular-nums">
              {devices.length} online
            </span>
          </button>

          {needsAuth ? (
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-500">
                Connect Google Sheets
              </div>
              <div className="overflow-hidden">
                <GoogleSignInButton
                  onClick={() => {
                    handleGoogleLogin().catch(() => {});
                  }}
                  disabled={isLoggingIn}
                />
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSheetsModalOpen(true)}
              className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <span className="flex items-center gap-2 truncate">
                <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                <span className="truncate">
                  {state.settings.linkedSpreadsheetTitle || 'Google Sheets Ready'}
                </span>
              </span>
            </button>
          )}
          <PWAInstallButton variant="sidebar" />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0">
        {/* Clean Top Header Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6 lg:h-16">
          <div className="flex items-center gap-3 min-w-0">
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 lg:hidden">
              LedgerSheet
            </span>
            <span className="hidden text-sm text-slate-500 lg:inline-flex lg:items-center lg:gap-2 truncate">
              <span className="font-medium text-slate-900">
                {state.settings.businessName}
              </span>
              <span aria-hidden="true">/</span>
              <span>{TAB_LABELS[activeTab]}</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden"
              aria-label="Mobile Sync Status"
            >
              <Smartphone className="h-3.5 w-3.5 text-teal-700" />
              <span className="font-mono tabular-nums">{devices.length}</span>
            </button>

            <PWAInstallButton variant="header" />

            <button
              type="button"
              onClick={() => setSheetsModalOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
              <span className="hidden sm:inline">Google Sheets</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingInvoice(null);
                setInvoiceEditorOpen(true);
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Invoice</span>
            </button>
          </div>
        </header>

        {/* Mobile Sub-nav shortcut for Vendors (since bottom bar has 5 primary tabs) */}
        <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2 lg:hidden">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${
                activeTab === item.id
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1360px] flex-1 p-4 sm:p-6">
          {activeTab === 'overview' && (
            <DashboardView
              state={state}
              onMarkInvoicePaid={handleMarkInvoicePaid}
              onQuickRestock={handleQuickRestock}
              onNavigateTab={(t) => setActiveTab(t)}
              onOpenNewInvoice={() => {
                setEditingInvoice(null);
                setInvoiceEditorOpen(true);
              }}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoicesSheetView
              invoices={state.invoices}
              customers={state.customers || []}
              inventory={state.inventory}
              defaultTaxRate={state.settings.defaultTaxRate}
              onUpsertInvoice={upsertInvoice}
              onRequestDeleteInvoice={(item) =>
                setDeleteTarget({ kind: 'invoice', item })
              }
              onPrintInvoice={(inv) => setPrintInvoiceTarget(inv)}
              onEditInvoice={(inv) => {
                setEditingInvoice(inv);
                setInvoiceEditorOpen(true);
              }}
            />
          )}

          {activeTab === 'expenses' && (
            <ExpensesSheetView
              expenses={state.expenses}
              vendors={state.vendors}
              defaultTaxRate={state.settings.defaultTaxRate}
              onUpsertExpense={upsertExpense}
              onRequestDeleteExpense={(item) =>
                setDeleteTarget({ kind: 'expense', item })
              }
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryView
              inventory={state.inventory}
              vendors={state.vendors}
              defaultTaxRate={state.settings.defaultTaxRate}
              expenseCount={state.expenses.length}
              onUpsertInventory={upsertInventory}
              onRequestDeleteInventory={(item) =>
                setDeleteTarget({ kind: 'inventory', item })
              }
              onCreateRestockExpense={upsertExpense}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              customers={state.customers || []}
              invoices={state.invoices}
              onUpsertCustomer={upsertCustomer}
              onRequestDeleteCustomer={(item) =>
                setDeleteTarget({ kind: 'customer', item })
              }
              onQuickNavigateInvoices={() => setActiveTab('invoices')}
            />
          )}

          {activeTab === 'vendors' && (
            <VendorsView
              vendors={state.vendors}
              expenses={state.expenses}
              inventory={state.inventory}
              onUpsertVendor={upsertVendor}
              onRequestDeleteVendor={(item) =>
                setDeleteTarget({ kind: 'vendor', item })
              }
              onQuickNavigateExpenses={() => setActiveTab('expenses')}
            />
          )}

          {activeTab === 'reports' && (
            <ReportsTaxView
              state={state}
              onUpdateSettings={updateSettings}
              onOpenGoogleSheets={() => setSheetsModalOpen(true)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={state.settings}
              onUpdateSettings={updateSettings}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Thumb Navigation (<= 56px / <= 15% mobile viewport height) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-slate-200 bg-white lg:hidden"
        aria-label="Mobile Navigation"
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Multi-Item Invoice Creator / Editor Modal */}
      <InvoiceEditorModal
        open={invoiceEditorOpen}
        editingInvoice={editingInvoice}
        allInvoices={state.invoices}
        customers={state.customers || []}
        inventory={state.inventory}
        defaultTaxRate={state.settings.defaultTaxRate}
        onSave={upsertInvoice}
        onClose={() => {
          setInvoiceEditorOpen(false);
          setEditingInvoice(null);
        }}
      />

      {/* Google Sheets Modal */}
      <GoogleSheetsModal
        open={sheetsModalOpen}
        onClose={() => setSheetsModalOpen(false)}
        user={user}
        needsAuth={needsAuth}
        isLoggingIn={isLoggingIn}
        onGoogleLogin={handleGoogleLogin}
        onLogout={handleLogout}
        getToken={getAccessToken}
        state={state}
        onUpdateSettings={updateSettings}
        onImportLedger={importLedgerData}
      />

      {/* Mobile & Desktop Real-Time Sync Modal */}
      <MobileSyncModal
        open={syncModalOpen}
        onClose={() => setSyncModalOpen(false)}
        devices={devices}
        connectionStatus={connectionStatus}
        lastSyncTime={lastSyncTime}
        revision={state.revision}
      />

      {/* Printable Invoice & PDF Modal */}
      <InvoicePrintModal
        invoice={printInvoiceTarget}
        invoices={state.invoices}
        customers={state.customers || []}
        settings={state.settings}
        onClose={() => setPrintInvoiceTarget(null)}
      />

      {/* Record Deletion Confirmation Modal */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.kind === 'invoice'
            ? `Delete invoice ${deleteTarget.item.invoiceNumber}?`
            : deleteTarget?.kind === 'expense'
              ? `Delete expense ${deleteTarget.item.expenseNumber}?`
              : deleteTarget?.kind === 'inventory'
                ? `Remove SKU ${deleteTarget.item.sku}?`
                : deleteTarget?.kind === 'vendor'
                  ? `Delete vendor ${deleteTarget.item.name}?`
                  : deleteTarget?.kind === 'customer'
                    ? `Delete customer ${deleteTarget.item.name}?`
                    : 'Confirm Delete'
        }
        description="This will remove the record from the accounting ledger and sync the change to all connected desktop and mobile devices."
        confirmLabel="Delete Record"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <OfflineIndicator />
    </div>
  );
}
