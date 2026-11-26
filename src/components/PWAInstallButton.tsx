import { useEffect, useState } from 'react';
import { Check, Copy, Download, MonitorDown, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getIdToken } from '../services/firebaseAuth';

interface DesktopBuild {
  filename: string;
  label: string;
  sizeBytes: number;
  downloadUrl: string;
}

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar' | 'card';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);
  const [desktopBuilds, setDesktopBuilds] = useState<DesktopBuild[]>([]);

  useEffect(() => {
    if (!showGuide) return;
    let active = true;
    void (async () => {
      try {
        const token = await getIdToken(false);
        if (!token || !active) return;
        const res = await fetch('/api/desktop/builds', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as { builds?: DesktopBuild[] };
        if (active && Array.isArray(data.builds)) {
          setDesktopBuilds(data.builds);
        }
      } catch {
        // Ignore build lookup failures
      }
    })();
    return () => {
      active = false;
    };
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const buttonClasses =
    variant === 'sidebar'
      ? 'flex w-full items-center justify-center gap-2 rounded-md bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors'
      : variant === 'card'
        ? 'inline-flex w-full items-center justify-center gap-2 rounded-md bg-teal-700 px-4 py-2.5 text-xs font-medium text-white hover:bg-teal-800 transition-colors'
        : 'inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-teal-700/30 bg-teal-50 px-3 py-2 text-xs font-medium text-teal-800 hover:bg-teal-100 transition-colors';

  const label = isInstallable
    ? 'Install App'
    : isIOS
      ? 'Add to iPhone'
      : 'Android App';

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={buttonClasses}
        title="Install LedgerSheet as an Android / Mobile App"
      >
        {isInstallable ? (
          <Download className="h-3.5 w-3.5 shrink-0" />
        ) : (
          <Smartphone className="h-3.5 w-3.5 shrink-0" />
        )}
        <span className={variant === 'header' ? 'hidden sm:inline' : ''}>
          {label}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Android Mobile App"
        >
          <div className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-lg border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-700 text-white">
                  <Smartphone className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isIOS
                      ? 'Install on iPhone / iPad'
                      : 'Install LedgerSheet Android App'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Runs standalone with live Google Sheets sync
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Close install instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2 text-xs text-slate-700 leading-relaxed list-decimal pl-4">
                <li>
                  Open this link in <strong>Safari</strong> on your iPhone or iPad.
                </li>
                <li>
                  Tap the <strong>Share</strong> icon in the Safari toolbar.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2 text-xs text-slate-700 leading-relaxed list-decimal pl-4">
                <li>
                  Open the app URL in <strong>Chrome</strong> on your Android phone
                  {isAndroid ? ' (you are on Android)' : ''}.
                </li>
                <li>
                  Tap the <strong>⋮ Menu</strong> in the top-right corner of Chrome.
                </li>
                <li>
                  Tap <strong>Install app</strong> or{' '}
                  <strong>Add to Home screen</strong> to launch LedgerSheet as a
                  full-screen Android app synced with Google Sheets.
                </li>
              </ol>
            )}

            <div className="mt-4 space-y-2 border-t border-slate-200 pt-3">
              <div className="text-[11px] font-medium text-slate-500">
                App Link for Your Phone
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  className="h-8 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 font-mono text-[11px] text-slate-700"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex h-8 items-center gap-1 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3 text-xs font-medium text-white hover:bg-teal-800"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {desktopBuilds.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-slate-200 pt-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <MonitorDown className="h-3.5 w-3.5 text-teal-700" />
                  <span>Windows Desktop (.exe)</span>
                </div>
                <div className="space-y-1.5">
                  {desktopBuilds.map((build) => {
                    const sizeMb = (build.sizeBytes / (1024 * 1024)).toFixed(1);
                    return (
                      <a
                        key={build.filename}
                        href={build.downloadUrl}
                        download={build.filename}
                        className="flex items-center justify-between rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <Download className="h-3.5 w-3.5 text-teal-700 shrink-0" />
                          <span className="truncate">{build.label}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 shrink-0 ml-2">
                          {sizeMb} MB
                        </span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
