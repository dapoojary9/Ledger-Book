import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BarChart3,
  Check,
  ChevronDown,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PanelLeft,
  PanelLeftClose,
  Plus,
  Receipt,
  Settings,
  Truck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  AuthGate,
  DesktopBrowserAuthHandoff,
  type AuthPhase,
} from './components/AuthGate';
import { ConfirmModal } from './components/ConfirmModal';
import { CustomersView } from './components/CustomersView';
import { DashboardView } from './components/DashboardView';
import { ExpensesSheetView } from './components/ExpensesSheetView';
import { GoogleSheetsModal } from './components/GoogleSheetsModal';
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
  cancelDesktopGoogleSignIn,
  checkFirestoreAuthorizedUser,
  clearAccessToken,
  getAccessToken,
  getIdToken,
  googleSignIn,
  hasAccessToken,
  initAuth,
  isElectronDesktop,
  logout,
} from './services/firebaseAuth';
import { pushLedgerToGoogleSheets } from './services/googleSheets';
import {
  clearCachedLedger,
  useRealtimeLedger,
} from './services/realtimeClient';
import type {
  CustomerRecord,
  ExpenseRecord,
  InventoryItem,
  InvoiceRecord,
  LedgerState,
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

const VERIFIED_SESSION_CACHE_KEY = 'ledgersheet_verified_session_v1';
const DEFAULT_PRIMARY_OWNER_EMAIL = 'dapoojary9@gmail.com';

interface CachedVerifiedSession {
  email: string;
  isPrimaryOwner: boolean;
  primaryOwnerEmail: string;
}

function readCachedVerifiedSession(): CachedVerifiedSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(VERIFIED_SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedVerifiedSession>;
    if (!parsed || typeof parsed.email !== 'string') return null;
    return {
      email: parsed.email.trim().toLowerCase(),
      isPrimaryOwner: Boolean(parsed.isPrimaryOwner),
      primaryOwnerEmail:
        typeof parsed.primaryOwnerEmail === 'string' && parsed.primaryOwnerEmail.trim()
          ? parsed.primaryOwnerEmail.trim().toLowerCase()
          : DEFAULT_PRIMARY_OWNER_EMAIL,
    };
  } catch {
    return null;
  }
}

function writeCachedVerifiedSession(session: CachedVerifiedSession) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VERIFIED_SESSION_CACHE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage errors
  }
}

function clearCachedVerifiedSession() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(VERIFIED_SESSION_CACHE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export default function App() {
  const desktopAuthNonce = useMemo(() => {
    if (typeof window === 'undefined' || isElectronDesktop()) return null;
    const param = new URLSearchParams(window.location.search).get('desktopAuthNonce');
    return param && param.trim().length > 0 ? param.trim() : null;
  }, []);

  // Firebase Auth / Owner Allowlist / Google Sheets OAuth state
  const [authPhase, setAuthPhase] = useState<AuthPhase>('checking');
  const [user, setUser] = useState<User | null>(null);
  const [isPrimaryOwner, setIsPrimaryOwner] = useState(false);
  const [primaryOwnerEmail, setPrimaryOwnerEmail] = useState(DEFAULT_PRIMARY_OWNER_EMAIL);
  const [hasSheetsToken, setHasSheetsToken] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const authVerificationSeqRef = useRef(0);

  const verifyOwnerSession = async (targetUser: User | null) => {
    const seq = ++authVerificationSeqRef.current;

    if (!targetUser) {
      clearCachedLedger();
      clearCachedVerifiedSession();
      setUser(null);
      setIsPrimaryOwner(false);
      setPrimaryOwnerEmail(DEFAULT_PRIMARY_OWNER_EMAIL);
      setHasSheetsToken(false);
      setAuthError(null);
      setAuthPhase('unauthenticated');
      return;
    }

    setUser(targetUser);
    setHasSheetsToken(hasAccessToken());

    try {
      const sessionData = await checkFirestoreAuthorizedUser(targetUser);
      if (seq !== authVerificationSeqRef.current) return;

      if (sessionData.authorized) {
        const resolvedPrimaryOwnerEmail = sessionData.primaryOwnerEmail;
        const resolvedEmail = sessionData.email;
        const resolvedIsPrimary = sessionData.isPrimaryOwner;

        setIsPrimaryOwner(resolvedIsPrimary);
        setPrimaryOwnerEmail(resolvedPrimaryOwnerEmail);
        if (resolvedEmail) {
          writeCachedVerifiedSession({
            email: resolvedEmail,
            isPrimaryOwner: resolvedIsPrimary,
            primaryOwnerEmail: resolvedPrimaryOwnerEmail,
          });
        }
        setAuthError(null);
        setAuthPhase('authorized');
        return;
      }

      clearCachedLedger();
      clearCachedVerifiedSession();
      setIsPrimaryOwner(false);
      setHasSheetsToken(false);
      setAuthError(null);
      setAuthPhase('unauthorized');
    } catch {
      if (seq !== authVerificationSeqRef.current) return;
      // Offline PWA fallback only if previously verified email is signed in and offline
      const normalizedEmail = targetUser.email?.trim().toLowerCase() || '';
      const cachedSession = readCachedVerifiedSession();
      if (
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        targetUser.emailVerified &&
        normalizedEmail &&
        ((cachedSession && cachedSession.email === normalizedEmail) ||
          normalizedEmail === DEFAULT_PRIMARY_OWNER_EMAIL)
      ) {
        setIsPrimaryOwner(
          cachedSession && cachedSession.email === normalizedEmail
            ? cachedSession.isPrimaryOwner
            : normalizedEmail === DEFAULT_PRIMARY_OWNER_EMAIL
        );
        setPrimaryOwnerEmail(
          cachedSession?.primaryOwnerEmail || DEFAULT_PRIMARY_OWNER_EMAIL
        );
        setAuthError(null);
        setAuthPhase('authorized');
      } else {
        setAuthError('Could not verify your account with Cloud Firestore. Check your connection and retry.');
        setAuthPhase('unauthenticated');
      }
    }
  };

  useEffect(() => {
    const unsubscribe = initAuth((firebaseUser) => {
      void verifyOwnerSession(firebaseUser);
    });
    return () => unsubscribe();
  }, []);

  const handleAuthRejected = (status: number) => {
    if (status === 403) {
      clearCachedLedger();
      clearCachedVerifiedSession();
      setIsPrimaryOwner(false);
      setHasSheetsToken(false);
      setAuthPhase('unauthorized');
    } else if (status === 401) {
      void verifyOwnerSession(user);
    }
  };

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
    exportLedgerBackup,
    restoreLedgerBackup,
    fetchNetworkInfo,
    addAuthorizedEmail,
    removeAuthorizedEmail,
  } = useRealtimeLedger({
    enabled: authPhase === 'authorized' && !desktopAuthNonce,
    userEmail: user?.email ?? null,
    isPrimaryOwner,
    getIdToken,
    onAuthRejected: handleAuthRejected,
  });

  const latestStateRef = useRef<LedgerState | null>(null);
  latestStateRef.current = state;
  const autoSyncTimerRef = useRef<number | null>(null);
  const sheetSyncInFlightRef = useRef(false);
  const sheetSyncQueuedRef = useRef(false);
  const [autoSheetSyncStatus, setAutoSheetSyncStatus] = useState<
    'idle' | 'syncing' | 'synced' | 'needs-auth' | 'error'
  >('idle');
  const [autoSheetSyncError, setAutoSheetSyncError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, []);

  const runGoogleSheetsBackupNow = useCallback(
    async (explicitToken?: string | null) => {
      const current = latestStateRef.current;
      const spreadsheetId = current?.settings.linkedSpreadsheetId;
      if (!current || !spreadsheetId) return;

      const token = explicitToken ?? (await getAccessToken());
      if (!token) {
        setHasSheetsToken(false);
        setAutoSheetSyncStatus('needs-auth');
        setAutoSheetSyncError(
          'Reconnect your Google account in Personal Backup to resume automatic Google Sheets sync.'
        );
        return;
      }

      if (sheetSyncInFlightRef.current) {
        sheetSyncQueuedRef.current = true;
        return;
      }

      sheetSyncInFlightRef.current = true;
      setAutoSheetSyncStatus('syncing');
      setAutoSheetSyncError(null);

      try {
        const updatedMeta = await pushLedgerToGoogleSheets(
          token,
          spreadsheetId,
          current
        );
        await updateSettings({
          linkedSpreadsheetId: updatedMeta.spreadsheetId,
          linkedSpreadsheetTitle: updatedMeta.title,
          lastGoogleSyncAt: new Date().toISOString(),
        });
        setAutoSheetSyncStatus('synced');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Google Sheets auto-backup failed.';
        const lower = msg.toLowerCase();
        if (
          msg.includes('401') ||
          lower.includes('invalid authentication credentials') ||
          lower.includes('unauthenticated')
        ) {
          clearAccessToken();
          setHasSheetsToken(false);
          setAutoSheetSyncStatus('needs-auth');
          setAutoSheetSyncError(
            'Google Sheets session expired. Reconnect in Personal Backup to resume automatic backups.'
          );
        } else {
          setAutoSheetSyncStatus('error');
          setAutoSheetSyncError(msg);
        }
      } finally {
        sheetSyncInFlightRef.current = false;
        if (sheetSyncQueuedRef.current) {
          sheetSyncQueuedRef.current = false;
          void runGoogleSheetsBackupNow();
        }
      }
    },
    [updateSettings]
  );

  const scheduleAutoSheetSync = useCallback(() => {
    const spreadsheetId = latestStateRef.current?.settings.linkedSpreadsheetId;
    if (!spreadsheetId) return;
    if (autoSyncTimerRef.current !== null) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(() => {
      autoSyncTimerRef.current = null;
      void runGoogleSheetsBackupNow();
    }, 850);
  }, [runGoogleSheetsBackupNow]);

  const handleUpsertInvoice = useCallback(
    async (invoice: InvoiceRecord) => {
      const res = await upsertInvoice(invoice);
      scheduleAutoSheetSync();
      return res;
    },
    [upsertInvoice, scheduleAutoSheetSync]
  );

  const handleDeleteInvoice = useCallback(
    async (id: string) => {
      await deleteInvoice(id);
      scheduleAutoSheetSync();
    },
    [deleteInvoice, scheduleAutoSheetSync]
  );

  const handleUpsertExpense = useCallback(
    async (expense: ExpenseRecord) => {
      const res = await upsertExpense(expense);
      scheduleAutoSheetSync();
      return res;
    },
    [upsertExpense, scheduleAutoSheetSync]
  );

  const handleDeleteExpense = useCallback(
    async (id: string) => {
      await deleteExpense(id);
      scheduleAutoSheetSync();
    },
    [deleteExpense, scheduleAutoSheetSync]
  );

  const handleUpsertInventory = useCallback(
    async (item: InventoryItem) => {
      const res = await upsertInventory(item);
      scheduleAutoSheetSync();
      return res;
    },
    [upsertInventory, scheduleAutoSheetSync]
  );

  const handleDeleteInventory = useCallback(
    async (id: string) => {
      await deleteInventory(id);
      scheduleAutoSheetSync();
    },
    [deleteInventory, scheduleAutoSheetSync]
  );

  const handleUpsertVendor = useCallback(
    async (vendor: VendorRecord) => {
      const res = await upsertVendor(vendor);
      scheduleAutoSheetSync();
      return res;
    },
    [upsertVendor, scheduleAutoSheetSync]
  );

  const handleDeleteVendor = useCallback(
    async (id: string) => {
      await deleteVendor(id);
      scheduleAutoSheetSync();
    },
    [deleteVendor, scheduleAutoSheetSync]
  );

  const handleUpsertCustomer = useCallback(
    async (customer: CustomerRecord) => {
      const res = await upsertCustomer(customer);
      scheduleAutoSheetSync();
      return res;
    },
    [upsertCustomer, scheduleAutoSheetSync]
  );

  const handleDeleteCustomer = useCallback(
    async (id: string) => {
      await deleteCustomer(id);
      scheduleAutoSheetSync();
    },
    [deleteCustomer, scheduleAutoSheetSync]
  );

  const handleImportLedgerData = useCallback(
    async (payload: Partial<LedgerState>) => {
      const res = await importLedgerData(payload);
      scheduleAutoSheetSync();
      return res;
    },
    [importLedgerData, scheduleAutoSheetSync]
  );

  const handleRestoreLedgerBackup = useCallback(
    async (payload: unknown) => {
      const res = await restoreLedgerBackup(payload);
      scheduleAutoSheetSync();
      return res;
    },
    [restoreLedgerBackup, scheduleAutoSheetSync]
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(false);
  const navMenuRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const [sheetsModalOpen, setSheetsModalOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [invoiceEditorOpen, setInvoiceEditorOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceRecord | null>(null);
  const [printInvoiceTarget, setPrintInvoiceTarget] = useState<InvoiceRecord | null>(null);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setDesktopSidebarOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (mobileMenuOpen) setMobileMenuOpen(false);
        if (desktopSidebarOpen) setDesktopSidebarOpen(false);
      }
    };
    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown);
  }, [mobileMenuOpen, desktopSidebarOpen]);

  useEffect(() => {
    if (!mobileMenuOpen && !desktopSidebarOpen) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (mobileMenuOpen && !navMenuRef.current?.contains(target)) {
        setMobileMenuOpen(false);
      }
      if (
        desktopSidebarOpen &&
        !sidebarRef.current?.contains(target) &&
        !navMenuRef.current?.contains(target)
      ) {
        setDesktopSidebarOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [mobileMenuOpen, desktopSidebarOpen]);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<
    | null
    | { kind: 'invoice'; item: InvoiceRecord }
    | { kind: 'expense'; item: ExpenseRecord }
    | { kind: 'inventory'; item: InventoryItem }
    | { kind: 'vendor'; item: VendorRecord }
    | { kind: 'customer'; item: CustomerRecord }
  >(null);

  const handleGoogleLogin = async (): Promise<string | null> => {
    setIsLoggingIn(true);
    setAuthError(null);
    try {
      const result = await googleSignIn();
      setHasSheetsToken(Boolean(result.accessToken));
      await verifyOwnerSession(result.user);
      return result.accessToken;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host =
          typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setAuthError(
          `Domain "${host}" is not allowlisted yet in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains, then sign in again.`
        );
      } else {
        setAuthError(msg);
      }
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    clearCachedLedger();
    clearCachedVerifiedSession();
    await logout();
    setUser(null);
    setIsPrimaryOwner(false);
    setPrimaryOwnerEmail(DEFAULT_PRIMARY_OWNER_EMAIL);
    setHasSheetsToken(false);
    setAuthError(null);
    setAuthPhase('unauthenticated');
    setSheetsModalOpen(false);
    setSyncModalOpen(false);
  };

  const handleSwitchAccount = async () => {
    await handleLogout();
    await handleGoogleLogin();
  };

  const handleReconnectAndSyncSheets = async () => {
    const token = (await getAccessToken()) || (await handleGoogleLogin());
    if (token) {
      await runGoogleSheetsBackupNow(token);
    }
  };

  const lowStockCount = useMemo(() => {
    if (!state) return 0;
    return state.inventory.filter((i) => getStockStatus(i) !== 'In Stock').length;
  }, [state]);

  const handleMarkInvoicePaid = async (inv: InvoiceRecord) => {
    const todayStr = new Date().toISOString().slice(0, 10);
    await handleUpsertInvoice({
      ...inv,
      status: 'Paid',
      paidAmount: inv.total,
      paidDate: todayStr,
    });
  };

  const handleQuickRestock = async (item: InventoryItem, delta: number) => {
    await handleUpsertInventory({
      ...item,
      stockQty: item.stockQty + delta,
    });
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteTarget.kind === 'invoice') {
      await handleDeleteInvoice(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'expense') {
      await handleDeleteExpense(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'inventory') {
      await handleDeleteInventory(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'vendor') {
      await handleDeleteVendor(deleteTarget.item.id);
    } else if (deleteTarget.kind === 'customer') {
      await handleDeleteCustomer(deleteTarget.item.id);
    }
    setDeleteTarget(null);
  };

  if (desktopAuthNonce) {
    return <DesktopBrowserAuthHandoff nonce={desktopAuthNonce} />;
  }

  if (authPhase !== 'authorized') {
    return (
      <>
        <AuthGate
          phase={authPhase}
          attemptedEmail={user?.email ?? null}
          errorMessage={authError}
          isSigningIn={isLoggingIn}
          onSignIn={() => {
            void handleGoogleLogin();
          }}
          onCancelSignIn={() => {
            cancelDesktopGoogleSignIn();
            setIsLoggingIn(false);
          }}
          onSwitchAccount={() => {
            void handleSwitchAccount();
          }}
          onRetryVerification={() => {
            void verifyOwnerSession(user);
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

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

  const activeNavItem = navItems.find((item) => item.id === activeTab) || navItems[0];
  const ActiveNavIcon = activeNavItem.icon;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col pb-16 md:pb-0">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3 sm:px-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* Top-Left Corner Navigation Trigger (Dropdown on Mobile, VS Code Sidebar Toggle on Tablet & PC) */}
            <div ref={navMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  if (typeof window !== 'undefined' && window.innerWidth >= 768) {
                    setDesktopSidebarOpen((prev) => !prev);
                  } else {
                    setMobileMenuOpen((prev) => !prev);
                  }
                }}
                aria-expanded={mobileMenuOpen || desktopSidebarOpen}
                aria-haspopup="menu"
                aria-label="Toggle navigation sidebar"
                title="Toggle Side Bar (Ctrl+B)"
                className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 sm:px-3 sm:py-2 text-sm font-medium text-slate-800 shadow-xs hover:bg-slate-50 focus:border-teal-700 focus:outline-none whitespace-nowrap shrink-0"
              >
                <Menu className="h-4 w-4 text-teal-700 shrink-0 md:hidden" />
                <PanelLeft className="hidden h-4 w-4 text-teal-700 shrink-0 md:inline-block" />
                <span className="font-display font-bold tracking-tight text-slate-900">
                  LedgerSheet
                </span>
                <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                  |
                </span>
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <ActiveNavIcon className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                  <span>{activeNavItem.label}</span>
                </span>
                <ChevronDown
                  className={`h-4 w-4 text-slate-400 transition-transform duration-150 md:hidden ${
                    mobileMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {/* Mobile-Only Dropdown Menu (<768px) */}
              {mobileMenuOpen && (
                <div
                  role="menu"
                  aria-label="Workspace Sections"
                  className="md:hidden absolute left-0 top-full mt-1.5 max-h-[calc(100vh-5rem)] w-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-2 shadow-xl z-50"
                >
                  <div className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                    {state.settings.businessName}
                  </div>

                  <div className="space-y-0.5 px-1.5">
                    {navItems.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setActiveTab(item.id);
                            setMobileMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${
                            active
                              ? 'bg-teal-50 text-teal-800'
                              : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                active ? 'text-teal-700' : 'text-slate-500'
                              }`}
                            />
                            <span>{item.label}</span>
                          </span>
                          <span className="flex items-center gap-2">
                            {item.suffix && (
                              <span className="font-mono text-xs font-semibold text-amber-700 tabular-nums">
                                {item.suffix}
                              </span>
                            )}
                            {active && <Check className="h-3.5 w-3.5 text-teal-700" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="my-2 border-t border-slate-100" />

                  <div className="space-y-2 px-3 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setSyncModalOpen(true);
                      }}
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

                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        setSheetsModalOpen(true);
                      }}
                      className="flex w-full items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                        <span className="truncate">
                          {state.settings.linkedSpreadsheetTitle || 'Google Sheets'}
                        </span>
                      </span>
                    </button>

                    <PWAInstallButton variant="sidebar" />

                    <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-2">
                      <span className="truncate font-mono text-[11px] text-slate-600">
                        {user?.email}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMobileMenuOpen(false);
                          void handleLogout();
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <LogOut className="h-3 w-3" />
                        Sign out
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <span className="hidden text-sm text-slate-500 md:inline-flex md:items-center md:gap-2 truncate">
              <span className="font-medium text-slate-900 truncate">
                {state.settings.businessName}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{TAB_LABELS[activeTab]}</span>
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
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

        {/* Workspace Shell: Morphing VS Code Icon Rail -> Drawer (>=768px) + Main Content */}
        <div className="relative flex min-h-0 flex-1 md:pl-12">
          {/* Unified VS Code Sidebar: Slim Icon Rail when collapsed, full Drawer when expanded */}
          <aside
            ref={sidebarRef}
            aria-label="Workspace Side Bar"
            className={`hidden md:flex fixed top-14 bottom-0 left-0 z-30 flex-col border-r border-slate-200 transition-[width,background-color,box-shadow] duration-200 ease-out overflow-hidden select-none ${
              desktopSidebarOpen
                ? 'w-60 bg-white shadow-xl'
                : 'w-12 bg-slate-100/95 shadow-none'
            }`}
          >
            {/* Sidebar Header / Toggle Row */}
            <div className="flex h-9 shrink-0 items-center border-b border-slate-200/80">
              <button
                type="button"
                onClick={() => setDesktopSidebarOpen((prev) => !prev)}
                title={desktopSidebarOpen ? 'Collapse to Icons (Ctrl+B)' : 'Expand Side Bar (Ctrl+B)'}
                aria-label={desktopSidebarOpen ? 'Collapse Side Bar' : 'Expand Side Bar'}
                className="flex h-9 w-12 shrink-0 items-center justify-center text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              >
                {desktopSidebarOpen ? (
                  <PanelLeftClose className="h-4 w-4" />
                ) : (
                  <PanelLeft className="h-4 w-4" />
                )}
              </button>
              <div
                className={`flex min-w-0 flex-1 items-center justify-between pr-3 transition-opacity duration-150 ${
                  desktopSidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
              >
                <span className="truncate text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  {state.settings.businessName}
                </span>
              </div>
            </div>

            {/* All Navigation Icons (Morph cleanly into labeled Drawer rows) */}
            <nav className="flex-1 overflow-y-auto py-1" aria-label="Sidebar Navigation">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={desktopSidebarOpen ? undefined : item.label}
                    aria-label={item.label}
                    onClick={() => {
                      setActiveTab(item.id);
                      if (!desktopSidebarOpen) {
                        setDesktopSidebarOpen(true);
                      }
                    }}
                    className={`relative flex h-9 w-full items-center transition-colors ${
                      active
                        ? desktopSidebarOpen
                          ? 'bg-teal-50/90 text-teal-800'
                          : 'bg-white/80 text-teal-700'
                        : 'text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-1.5 left-0 w-0.5 rounded-r bg-teal-700"
                      />
                    )}
                    <span className="relative flex h-10 w-12 shrink-0 items-center justify-center">
                      <Icon
                        className={`h-[18px] w-[18px] shrink-0 ${
                          active ? 'text-teal-700' : 'text-slate-500'
                        }`}
                      />
                      {!desktopSidebarOpen && item.suffix && (
                        <span className="absolute right-1.5 top-1.5 flex h-4 min-w-[15px] items-center justify-center rounded-full bg-amber-500 px-1 font-mono text-[9px] font-bold leading-none text-white tabular-nums">
                          {item.suffix}
                        </span>
                      )}
                    </span>
                    <span
                      className={`flex min-w-0 flex-1 items-center justify-between pr-3 whitespace-nowrap transition-opacity duration-150 ${
                        desktopSidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                      }`}
                    >
                      <span className="truncate text-[13px] font-medium">
                        {item.label}
                      </span>
                      {item.suffix && (
                        <span className="ml-2 rounded-full bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800 tabular-nums">
                          {item.suffix}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Bottom Utility Controls in Expanded Drawer */}
            {desktopSidebarOpen && (
              <div className="shrink-0 border-t border-slate-200 bg-slate-50/70 py-1.5">
                <div className="space-y-2 px-2.5 pt-1 pb-1">
                  <PWAInstallButton variant="sidebar" />
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span
                      className="min-w-0 truncate font-mono text-[11px] text-slate-500"
                      title={user?.email || undefined}
                    >
                      {user?.email}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDesktopSidebarOpen(false);
                        void handleLogout();
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <LogOut className="h-3 w-3" />
                      Sign out
                    </button>
                  </div>
                </div>
              </div>
            )}
          </aside>

          {/* Main Viewport (Tablet-proportioned centered canvas) */}
          <main className="mx-auto w-full max-w-[960px] min-w-0 flex-1 p-4 sm:p-6">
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
              onUpsertInvoice={handleUpsertInvoice}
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
              onUpsertExpense={handleUpsertExpense}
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
              onUpsertInventory={handleUpsertInventory}
              onRequestDeleteInventory={(item) =>
                setDeleteTarget({ kind: 'inventory', item })
              }
              onCreateRestockExpense={handleUpsertExpense}
            />
          )}

          {activeTab === 'customers' && (
            <CustomersView
              customers={state.customers || []}
              invoices={state.invoices}
              onUpsertCustomer={handleUpsertCustomer}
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
              onUpsertVendor={handleUpsertVendor}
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
              currentUserEmail={user?.email ?? null}
              isPrimaryOwner={isPrimaryOwner}
              primaryOwnerEmail={primaryOwnerEmail}
              hasSheetsToken={hasSheetsToken}
              autoSheetSyncStatus={autoSheetSyncStatus}
              autoSheetSyncError={autoSheetSyncError}
              liveSyncStatus={connectionStatus}
              onlineDeviceCount={devices.length}
              onUpdateSettings={updateSettings}
              onAddAuthorizedEmail={addAuthorizedEmail}
              onRemoveAuthorizedEmail={removeAuthorizedEmail}
              onExportBackup={exportLedgerBackup}
              onRestoreBackup={handleRestoreLedgerBackup}
              onFetchNetworkInfo={fetchNetworkInfo}
              onOpenGoogleSheets={() => setSheetsModalOpen(true)}
              onReconnectSheets={handleReconnectAndSyncSheets}
              onOpenSyncModal={() => setSyncModalOpen(true)}
            />
          )}
          </main>
        </div>
      </div>

      {/* Mobile Bottom Thumb Navigation (<768px) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 flex h-14 items-center justify-around border-t border-slate-200 bg-white md:hidden"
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
        onSave={handleUpsertInvoice}
        onPrintInvoice={(inv) => setPrintInvoiceTarget(inv)}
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
        needsAuth={!hasSheetsToken}
        isLoggingIn={isLoggingIn}
        onGoogleLogin={handleGoogleLogin}
        onLogout={handleLogout}
        getToken={getAccessToken}
        state={state}
        onUpdateSettings={updateSettings}
        onImportLedger={handleImportLedgerData}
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
