import { useState } from 'react';
import { CheckCircle2, ExternalLink, LogOut, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  browserPopupGoogleSignIn,
  checkFirestoreAuthorizedUser,
  isElectronDesktop,
  logout,
} from '../services/firebaseAuth';
import { GoogleSignInButton } from './GoogleSignInButton';

export type AuthPhase = 'checking' | 'unauthenticated' | 'unauthorized' | 'authorized';

interface AuthGateProps {
  phase: Exclude<AuthPhase, 'authorized'>;
  attemptedEmail: string | null;
  errorMessage: string | null;
  isSigningIn: boolean;
  onSignIn: () => void;
  onCancelSignIn?: () => void;
  onSwitchAccount: () => void;
  onRetryVerification: () => void;
}

export function AuthGate({
  phase,
  attemptedEmail,
  errorMessage,
  isSigningIn,
  onSignIn,
  onCancelSignIn,
  onSwitchAccount,
  onRetryVerification,
}: AuthGateProps) {
  const isElectron = isElectronDesktop();

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8 text-slate-900">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
        <div className="border-b border-slate-200 pb-5">
          <div className="flex items-center gap-2.5 text-teal-700">
            <ShieldCheck className="h-5 w-5 shrink-0" />
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              LedgerSheet
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-600">
            Private accounting workbook, GST invoicing, and Google Sheets sync.
          </p>
        </div>

        {phase === 'checking' && (
          <div className="py-8 text-center">
            <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-200 border-t-teal-700" />
            <p className="mt-3 text-sm font-medium text-slate-700">
              Verifying owner session...
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Confirming authorized Google account access
            </p>
          </div>
        )}

        {phase === 'unauthenticated' && (
          <div className="pt-6 space-y-5">
            <div>
              <h1 className="font-display text-base font-semibold text-slate-900">
                Sign in to unlock your ledger
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Access is restricted to the authorized business owner account. Signing in
                also connects Google Sheets sync for this session.
              </p>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                {errorMessage}
              </div>
            )}

            {isElectron && isSigningIn && (
              <div className="rounded-md border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900 space-y-2">
                <div className="flex items-center gap-2 font-medium">
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-teal-700" />
                  <span>Waiting for Google Sign-In in your browser...</span>
                </div>
                <p className="text-[11px] leading-relaxed text-teal-800">
                  Complete sign-in in the browser tab that opened. LedgerSheet Desktop will unlock automatically as soon as it finishes.
                </p>
              </div>
            )}

            <div className="flex flex-col items-stretch gap-3">
              <div className="flex justify-center">
                <GoogleSignInButton
                  onClick={onSignIn}
                  disabled={isSigningIn}
                  label={
                    isSigningIn
                      ? isElectron
                        ? 'Waiting for browser...'
                        : 'Signing in...'
                      : 'Continue with Google'
                  }
                />
              </div>

              {isElectron && isSigningIn && onCancelSignIn && (
                <button
                  type="button"
                  onClick={onCancelSignIn}
                  className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}

              {errorMessage && attemptedEmail && (
                <button
                  type="button"
                  onClick={onRetryVerification}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry Verification
                </button>
              )}
            </div>
          </div>
        )}

        {phase === 'unauthorized' && (
          <div className="pt-6 space-y-5">
            <div className="flex items-start gap-3 rounded-md border border-red-200 bg-red-50 p-3.5">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-red-900">
                  Access Restricted
                </div>
                <p className="mt-1 text-xs leading-relaxed text-red-800">
                  Signed-in account{' '}
                  <span className="font-mono font-semibold break-all">
                    {attemptedEmail || 'unknown account'}
                  </span>{' '}
                  is not authorized to view or modify this accounting ledger.
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={onSwitchAccount}
                disabled={isSigningIn}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                Sign out &amp; Switch Google Account
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface DesktopBrowserAuthHandoffProps {
  nonce: string;
}

export function DesktopBrowserAuthHandoff({ nonce }: DesktopBrowserAuthHandoffProps) {
  const [busy, setBusy] = useState(false);
  const [doneEmail, setDoneEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleBrowserSignIn = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await browserPopupGoogleSignIn();
      const sessionInfo = await checkFirestoreAuthorizedUser(result.user);
      if (!sessionInfo.authorized) {
        await logout();
        throw new Error('Access restricted to authorized accounts.');
      }

      const res = await fetch('/desktop-auth/complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${result.idToken}`,
        },
        body: JSON.stringify({
          nonce,
          googleIdToken: result.googleIdToken,
          accessToken: result.accessToken,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        if (res.status === 403) {
          await logout();
        }
        throw new Error(
          body?.error || 'Could not authorize LedgerSheet Desktop with this Google account.'
        );
      }

      setDoneEmail(result.user.email || 'Authorized account');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
        setError(
          `Domain "${host}" is not allowlisted yet in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains, then click Continue with Google again.`
        );
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-8 text-slate-900">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
        <div className="border-b border-slate-200 pb-5">
          <div className="flex items-center gap-2.5 text-teal-700">
            <ShieldCheck className="h-5 w-5 shrink-0" />
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              LedgerSheet Desktop
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-600">
            Browser sign-in verification for your Windows desktop app.
          </p>
        </div>

        {doneEmail ? (
          <div className="pt-6 space-y-4">
            <div className="flex items-start gap-3 rounded-md border border-emerald-200 bg-emerald-50 p-4">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-emerald-900">
                  Signed in successfully
                </div>
                <p className="mt-1 text-xs leading-relaxed text-emerald-800">
                  Authorized as{' '}
                  <span className="font-mono font-semibold break-all">{doneEmail}</span>. You
                  can close this browser tab and return to LedgerSheet Desktop.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="pt-6 space-y-5">
            <div>
              <h1 className="font-display text-base font-semibold text-slate-900">
                Continue in Google
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Sign in with your authorized owner Google account below to unlock LedgerSheet Desktop and enable Google Sheets sync.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                {error}
              </div>
            )}

            <div className="flex justify-center">
              <GoogleSignInButton
                onClick={() => void handleBrowserSignIn()}
                disabled={busy}
                label={busy ? 'Signing in...' : 'Continue with Google'}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
