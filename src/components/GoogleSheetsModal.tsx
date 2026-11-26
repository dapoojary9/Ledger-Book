import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  LogOut,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import {
  createAccountingWorkbook,
  extractSpreadsheetId,
  getSpreadsheetMetadata,
  pullLedgerFromGoogleSheet,
  pushLedgerToGoogleSheets,
  type SpreadsheetMetadata,
} from '../services/googleSheets';
import type { BusinessSettings, LedgerState } from '../types/accounting';
import { ConfirmModal } from './ConfirmModal';
import { GoogleSignInButton } from './GoogleSignInButton';

interface GoogleSheetsModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  onGoogleLogin: () => Promise<string | null>;
  onLogout: () => Promise<void>;
  getToken: () => Promise<string | null>;
  state: LedgerState;
  onUpdateSettings: (patch: Partial<BusinessSettings>) => Promise<unknown>;
  onImportLedger: (payload: Partial<LedgerState>) => Promise<unknown>;
}

export function GoogleSheetsModal({
  open,
  onClose,
  user,
  needsAuth,
  isLoggingIn,
  onGoogleLogin,
  onLogout,
  getToken,
  state,
  onUpdateSettings,
  onImportLedger,
}: GoogleSheetsModalProps) {
  const [sheetUrlInput, setSheetUrlInput] = useState(
    state.settings.linkedSpreadsheetId || ''
  );
  const [newSheetTitle, setNewSheetTitle] = useState(
    `${state.settings.businessName} — Accounting Workbook`
  );
  const [meta, setMeta] = useState<SpreadsheetMetadata | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<
    null | { type: 'push'; spreadsheetId: string; title: string } | { type: 'pull'; spreadsheetId: string; title: string }
  >(null);

  if (!open) return null;

  const ensureToken = async (): Promise<string | null> => {
    const existing = await getToken();
    if (existing) return existing;
    return await onGoogleLogin();
  };

  const handleConnectExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMessage(null);
    const id = extractSpreadsheetId(sheetUrlInput);
    if (!id) {
      setErrorMsg('Please enter a valid Google Sheets URL or Spreadsheet ID.');
      return;
    }
    setBusy(true);
    try {
      const token = await ensureToken();
      if (!token) return;
      const loaded = await getSpreadsheetMetadata(token, id);
      setMeta(loaded);
      await onUpdateSettings({
        linkedSpreadsheetId: loaded.spreadsheetId,
        linkedSpreadsheetTitle: loaded.title,
      });
      setStatusMessage(
        `Connected to "${loaded.title}" (${loaded.sheetTitles.length} tabs detected).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorkbook = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setBusy(true);
    try {
      const token = await ensureToken();
      if (!token) return;
      const created = await createAccountingWorkbook(
        token,
        newSheetTitle.trim() || 'Small Business Accounting Workbook'
      );
      setMeta(created);
      setSheetUrlInput(created.spreadsheetId);
      await onUpdateSettings({
        linkedSpreadsheetId: created.spreadsheetId,
        linkedSpreadsheetTitle: created.title,
      });
      setStatusMessage(
        `Created "${created.title}" with 6 accounting tabs. Ready to sync.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const executeConfirmedAction = async () => {
    if (!pendingAction) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMessage(null);

    try {
      const token = await ensureToken();
      if (!token) return;

      if (pendingAction.type === 'push') {
        const updatedMeta = await pushLedgerToGoogleSheets(
          token,
          pendingAction.spreadsheetId,
          state
        );
        setMeta(updatedMeta);
        await onUpdateSettings({
          linkedSpreadsheetId: updatedMeta.spreadsheetId,
          linkedSpreadsheetTitle: updatedMeta.title,
          lastGoogleSyncAt: new Date().toISOString(),
        });
        setStatusMessage(
          `Synced ${state.invoices.length} invoices, ${state.expenses.length} expenses, ${state.inventory.length} SKUs, ${state.vendors.length} vendors, and automated P&L/Tax reports to "${updatedMeta.title}".`
        );
      } else {
        const pulled = await pullLedgerFromGoogleSheet(
          token,
          pendingAction.spreadsheetId
        );
        await onImportLedger(pulled);
        await onUpdateSettings({
          lastGoogleSyncAt: new Date().toISOString(),
        });
        setStatusMessage(
          `Imported records from "${pendingAction.title}" into the live synced ledger.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google Sheets sync failed.');
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  };

  const activeSpreadsheetId = state.settings.linkedSpreadsheetId;
  const activeSpreadsheetTitle =
    meta?.title || state.settings.linkedSpreadsheetTitle || activeSpreadsheetId || '';

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 px-4"
        role="dialog"
        aria-modal="true"
        aria-label="Google Sheets Sync"
      >
        <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="h-5 w-5 text-teal-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Google Sheets Sync
                </h2>
                <p className="text-xs text-slate-500">
                  Sync invoices, expenses, stock, vendors, P&L & tax reports to Google Sheets
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close Google Sheets panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-5 px-6 py-5 text-sm">
            {/* Step 1: Google Account Auth */}
            <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
              {needsAuth ? (
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="font-medium text-slate-900">
                      {user?.email
                        ? `Authorize Google Sheets for ${user.email}`
                        : 'Connect your Google Account'}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Grant spreadsheet permission for this browser session to create or sync Google Sheets.
                    </p>
                  </div>
                  <GoogleSignInButton
                    onClick={() => {
                      onGoogleLogin().catch((err) =>
                        setErrorMsg(err instanceof Error ? err.message : 'Sign-in cancelled')
                      );
                    }}
                    disabled={isLoggingIn}
                    label={user ? 'Authorize Sheets' : 'Sign in with Google'}
                  />
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        Signed in as {user?.email || user?.displayName || 'Google User'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Google Sheets permission active for this session
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onLogout}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>

            {/* Step 2: Create or Link Spreadsheet */}
            {!needsAuth && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Option A — Create a New 6-Tab Accounting Workbook
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={newSheetTitle}
                      onChange={(e) => setNewSheetTitle(e.target.value)}
                      className="h-9 flex-1 min-w-[220px] rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCreateWorkbook}
                      disabled={busy}
                      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-4 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Create Workbook
                    </button>
                  </div>
                </div>

                <form onSubmit={handleConnectExisting} className="space-y-2 border-t border-slate-200 pt-4">
                  <label className="block text-xs font-semibold text-slate-700">
                    Option B — Connect an Existing Google Sheet (URL or ID)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={sheetUrlInput}
                      onChange={(e) => setSheetUrlInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      className="h-9 flex-1 min-w-[220px] rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Connect Sheet
                    </button>
                  </div>
                </form>

                {/* Active Workbook Actions */}
                {activeSpreadsheetId && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Linked Workbook: {activeSpreadsheetTitle}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                          ID: {activeSpreadsheetId}
                          {state.settings.lastGoogleSyncAt &&
                            ` · Last synced ${new Date(
                              state.settings.lastGoogleSyncAt
                            ).toLocaleTimeString()}`}
                        </div>
                      </div>
                      <a
                        href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
                      >
                        Open in Sheets
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>

                    {meta?.sheetTitles && meta.sheetTitles.length > 0 && (
                      <div className="text-[11px] text-slate-600">
                        Detected tabs: {meta.sheetTitles.join(' · ')}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPendingAction({
                            type: 'push',
                            spreadsheetId: activeSpreadsheetId,
                            title: activeSpreadsheetTitle,
                          })
                        }
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Push All Ledger & Reports to Sheet
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPendingAction({
                            type: 'pull',
                            spreadsheetId: activeSpreadsheetId,
                            title: activeSpreadsheetTitle,
                          })
                        }
                        className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Import from Sheet
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {statusMessage && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                {statusMessage}
              </div>
            )}

            {errorMsg && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                {errorMsg}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mandatory Confirmation Dialog before writing or overwriting user data */}
      <ConfirmModal
        open={Boolean(pendingAction)}
        title={
          pendingAction?.type === 'push'
            ? `Overwrite "${pendingAction.title}" with current ledger?`
            : `Import rows from "${pendingAction?.title}"?`
        }
        description={
          pendingAction?.type === 'push'
            ? 'This will clear and update the accounting tabs in your Google Sheet with the latest figures from LedgerSheet.'
            : 'This will replace matching local ledger tables (Invoices, Expenses, Inventory, Vendors) with rows read from your Google Sheet and sync to all connected devices.'
        }
        details={
          pendingAction?.type === 'push'
            ? [
                `Invoices tab: ${state.invoices.length} customer invoice rows`,
                `Expenses tab: ${state.expenses.length} expense rows`,
                `Inventory tab: ${state.inventory.length} stock SKUs`,
                `Vendors tab: ${state.vendors.length} supplier records`,
                'Monthly_Profit & Tax_Summary tabs: Automated monthly P&L and quarterly tax schedules',
              ]
            : [
                `Source spreadsheet ID: ${pendingAction?.spreadsheetId}`,
                'All connected desktop and mobile clients will receive the imported state immediately.',
              ]
        }
        confirmLabel={
          pendingAction?.type === 'push' ? 'Confirm & Write to Sheet' : 'Confirm Import'
        }
        loading={busy}
        onConfirm={executeConfirmedAction}
        onCancel={() => setPendingAction(null)}
      />
    </>
  );
}
