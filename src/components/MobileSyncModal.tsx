import { useEffect, useState } from 'react';
import { Check, Copy, Download, Laptop, MonitorDown, Smartphone, Wifi, X } from 'lucide-react';
import type { ConnectedDevice } from '../types/accounting';
import { PWAInstallButton } from './PWAInstallButton';

interface DesktopBuild {
  filename: string;
  label: string;
  sizeBytes: number;
  downloadUrl: string;
}

interface MobileSyncModalProps {
  open: boolean;
  onClose: () => void;
  devices: ConnectedDevice[];
  connectionStatus: 'connecting' | 'connected' | 'reconnecting';
  lastSyncTime: string | null;
  revision: number;
}

export function MobileSyncModal({
  open,
  onClose,
  devices,
  connectionStatus,
  lastSyncTime,
  revision,
}: MobileSyncModalProps) {
  const [copied, setCopied] = useState(false);
  const [desktopBuilds, setDesktopBuilds] = useState<DesktopBuild[]>([]);

  useEffect(() => {
    if (!open) return;
    const isElectron = Boolean(
      (window as unknown as { desktopApp?: { isElectron?: boolean } }).desktopApp
        ?.isElectron
    );
    if (isElectron) return;
    let active = true;
    fetch('/api/desktop/builds')
      .then((res) => (res.ok ? res.json() : { builds: [] }))
      .then((data: { builds?: DesktopBuild[] }) => {
        if (active && Array.isArray(data.builds)) {
          setDesktopBuilds(data.builds);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const shareUrl = typeof window !== 'undefined' ? window.location.href : '';
  const desktopCount = devices.filter((d) => d.deviceType === 'desktop').length;
  const mobileCount = devices.filter((d) => d.deviceType === 'mobile').length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Mobile & Desktop Real-Time Sync"
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Wifi className="h-5 w-5 text-teal-700" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Real-Time Device Sync
              </h2>
              <p className="text-xs text-slate-500">
                WebSocket live ledger sync across desktop & mobile browsers
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close sync modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-sm">
          {/* Connection Telemetry */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Laptop className="h-3.5 w-3.5 text-slate-600" />
                <span>Desktop Clients</span>
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {desktopCount}
              </div>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Smartphone className="h-3.5 w-3.5 text-slate-600" />
                <span>Mobile Clients</span>
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                {mobileCount}
              </div>
            </div>
          </div>

          <div className="rounded-md border border-slate-200 p-3 text-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Sync Channel</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                <span
                  className={`h-2 w-2 rounded-full ${
                    connectionStatus === 'connected'
                      ? 'bg-emerald-500'
                      : 'bg-amber-500'
                  }`}
                />
                {connectionStatus === 'connected' ? 'WebSocket Connected' : 'Reconnecting...'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Server Revision</span>
              <span className="font-mono text-slate-800 tabular-nums">#{revision}</span>
            </div>
            {lastSyncTime && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Last Update</span>
                <span className="font-mono text-slate-800 tabular-nums">
                  {new Date(lastSyncTime).toLocaleTimeString()}
                </span>
              </div>
            )}
          </div>

          {/* Open on Mobile Instructions */}
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <div className="text-xs font-semibold text-slate-800">
              Open Companion App on Your Phone
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Open this exact URL on your mobile device (or in a narrow window) to add invoices, mark payments, and adjust stock counts with instant two-way sync.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="h-9 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2.5 font-mono text-xs text-slate-700"
              />
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3 text-xs font-medium text-white hover:bg-teal-800"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Link'}
              </button>
            </div>
            <div className="pt-1">
              <PWAInstallButton variant="card" />
            </div>
          </div>

          {desktopBuilds.length > 0 && (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <MonitorDown className="h-3.5 w-3.5 text-teal-700" />
                <span>Windows Desktop App (.exe)</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Download the standalone Windows desktop executable with built-in local storage and Google Sheets sync.
              </p>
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
    </div>
  );
}
