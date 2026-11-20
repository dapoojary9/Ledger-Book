import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BusinessSettings,
  ConnectedDevice,
  CustomerRecord,
  ExpenseRecord,
  InventoryItem,
  InvoiceRecord,
  LedgerState,
  VendorRecord,
  WsServerMessage,
} from '../types/accounting';

function detectDeviceType(): 'desktop' | 'mobile' {
  if (typeof window === 'undefined') return 'desktop';
  const isTouchNarrow = window.innerWidth < 768;
  const uaMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
  return isTouchNarrow || uaMobile ? 'mobile' : 'desktop';
}

const OFFLINE_CACHE_KEY = 'ledgersheet_offline_ledger_v1';

function readCachedLedger(): LedgerState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LedgerState;
  } catch {
    return null;
  }
}

export function useRealtimeLedger() {
  const [state, setState] = useState<LedgerState | null>(() => readCachedLedger());
  const [devices, setDevices] = useState<ConnectedDevice[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'reconnecting'>(
    'connecting'
  );
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `client-${Math.random().toString(36).slice(2, 10)}`
  );
  const reconnectTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const fetchInitialRest = useCallback(async () => {
    try {
      const res = await fetch('/api/ledger');
      if (!res.ok) throw new Error('Failed to load ledger state');
      const data = (await res.json()) as { state: LedgerState; devices: ConnectedDevice[] };
      if (!mountedRef.current) return;
      setState(data.state);
      setDevices(data.devices || []);
      setLastSyncTime(new Date().toISOString());
      setError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to reach accounting server');
    }
  }, []);

  const connectWs = useCallback(() => {
    if (!mountedRef.current) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const device = detectDeviceType();
    const wsUrl = `${protocol}//${window.location.host}/ws?device=${device}&clientId=${encodeURIComponent(
      clientIdRef.current
    )}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!mountedRef.current) return;
      setConnectionStatus('connected');
      setError(null);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as WsServerMessage;
        setLastSyncTime(new Date().toISOString());

        if (msg.type === 'sync:state') {
          setState(msg.state);
          setDevices(msg.devices);
        } else if (msg.type === 'presence:update') {
          setDevices(msg.devices);
        } else if (msg.type === 'invoice:upsert') {
          setState((prev) => {
            if (!prev) return prev;
            const exists = prev.invoices.some((i) => i.id === msg.invoice.id);
            const invoices = exists
              ? prev.invoices.map((i) => (i.id === msg.invoice.id ? msg.invoice : i))
              : [msg.invoice, ...prev.invoices];
            return { ...prev, invoices, revision: msg.revision };
          });
        } else if (msg.type === 'invoice:delete') {
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              invoices: prev.invoices.filter((i) => i.id !== msg.id),
              revision: msg.revision,
            };
          });
        } else if (msg.type === 'expense:upsert') {
          setState((prev) => {
            if (!prev) return prev;
            const exists = prev.expenses.some((e) => e.id === msg.expense.id);
            const expenses = exists
              ? prev.expenses.map((e) => (e.id === msg.expense.id ? msg.expense : e))
              : [msg.expense, ...prev.expenses];
            return { ...prev, expenses, revision: msg.revision };
          });
        } else if (msg.type === 'expense:delete') {
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              expenses: prev.expenses.filter((e) => e.id !== msg.id),
              revision: msg.revision,
            };
          });
        } else if (msg.type === 'inventory:upsert') {
          setState((prev) => {
            if (!prev) return prev;
            const exists = prev.inventory.some((item) => item.id === msg.item.id);
            const inventory = exists
              ? prev.inventory.map((item) => (item.id === msg.item.id ? msg.item : item))
              : [msg.item, ...prev.inventory];
            return { ...prev, inventory, revision: msg.revision };
          });
        } else if (msg.type === 'inventory:delete') {
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              inventory: prev.inventory.filter((item) => item.id !== msg.id),
              revision: msg.revision,
            };
          });
        } else if (msg.type === 'vendor:upsert') {
          setState((prev) => {
            if (!prev) return prev;
            const exists = prev.vendors.some((v) => v.id === msg.vendor.id);
            const vendors = exists
              ? prev.vendors.map((v) => (v.id === msg.vendor.id ? msg.vendor : v))
              : [msg.vendor, ...prev.vendors];
            return { ...prev, vendors, revision: msg.revision };
          });
        } else if (msg.type === 'vendor:delete') {
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              vendors: prev.vendors.filter((v) => v.id !== msg.id),
              revision: msg.revision,
            };
          });
        } else if (msg.type === 'customer:upsert') {
          setState((prev) => {
            if (!prev) return prev;
            const exists = prev.customers.some((c) => c.id === msg.customer.id);
            const customers = exists
              ? prev.customers.map((c) => (c.id === msg.customer.id ? msg.customer : c))
              : [msg.customer, ...prev.customers];
            return { ...prev, customers, revision: msg.revision };
          });
        } else if (msg.type === 'customer:delete') {
          setState((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              customers: prev.customers.filter((c) => c.id !== msg.id),
              revision: msg.revision,
            };
          });
        } else if (msg.type === 'settings:update') {
          setState((prev) => {
            if (!prev) return prev;
            return { ...prev, settings: msg.settings, revision: msg.revision };
          });
        }
      } catch {
        // Ignore non-JSON frames like pong
      }
    };

    ws.onclose = () => {
      if (!mountedRef.current) return;
      setConnectionStatus('reconnecting');
      reconnectTimerRef.current = window.setTimeout(() => {
        connectWs();
      }, 2000);
    };
  }, []);

  useEffect(() => {
    if (!state || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [state]);

  useEffect(() => {
    mountedRef.current = true;
    fetchInitialRest();
    connectWs();

    const handleOnline = () => {
      fetchInitialRest();
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        connectWs();
      }
    };

    const handleResize = () => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({ type: 'presence:device', device: detectDeviceType() })
        );
      }
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('online', handleOnline);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('online', handleOnline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [connectWs, fetchInitialRest]);

  // Optimistic + Server-authoritative mutation helpers
  const upsertInvoice = useCallback(async (invoice: InvoiceRecord) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.invoices.some((i) => i.id === invoice.id);
      const invoices = exists
        ? prev.invoices.map((i) => (i.id === invoice.id ? invoice : i))
        : [invoice, ...prev.invoices];
      return { ...prev, invoices };
    });
    const res = await fetch('/api/invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(invoice),
    });
    if (!res.ok) throw new Error('Failed to save invoice');
    return (await res.json()) as { invoice: InvoiceRecord; revision: number };
  }, []);

  const deleteInvoice = useCallback(async (id: string) => {
    setState((prev) =>
      prev ? { ...prev, invoices: prev.invoices.filter((i) => i.id !== id) } : prev
    );
    await fetch(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }, []);

  const upsertExpense = useCallback(async (expense: ExpenseRecord) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.expenses.some((e) => e.id === expense.id);
      const expenses = exists
        ? prev.expenses.map((e) => (e.id === expense.id ? expense : e))
        : [expense, ...prev.expenses];
      return { ...prev, expenses };
    });
    const res = await fetch('/api/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(expense),
    });
    if (!res.ok) throw new Error('Failed to save expense');
    return (await res.json()) as { expense: ExpenseRecord; revision: number };
  }, []);

  const deleteExpense = useCallback(async (id: string) => {
    setState((prev) =>
      prev ? { ...prev, expenses: prev.expenses.filter((e) => e.id !== id) } : prev
    );
    await fetch(`/api/expenses/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }, []);

  const upsertInventory = useCallback(async (item: InventoryItem) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.inventory.some((it) => it.id === item.id);
      const inventory = exists
        ? prev.inventory.map((it) => (it.id === item.id ? item : it))
        : [item, ...prev.inventory];
      return { ...prev, inventory };
    });
    const res = await fetch('/api/inventory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    if (!res.ok) throw new Error('Failed to save inventory item');
    return (await res.json()) as { item: InventoryItem; revision: number };
  }, []);

  const deleteInventory = useCallback(async (id: string) => {
    setState((prev) =>
      prev ? { ...prev, inventory: prev.inventory.filter((it) => it.id !== id) } : prev
    );
    await fetch(`/api/inventory/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }, []);

  const upsertVendor = useCallback(async (vendor: VendorRecord) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.vendors.some((v) => v.id === vendor.id);
      const vendors = exists
        ? prev.vendors.map((v) => (v.id === vendor.id ? vendor : v))
        : [vendor, ...prev.vendors];
      return { ...prev, vendors };
    });
    const res = await fetch('/api/vendors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(vendor),
    });
    if (!res.ok) throw new Error('Failed to save vendor');
    return (await res.json()) as { vendor: VendorRecord; revision: number };
  }, []);

  const deleteVendor = useCallback(async (id: string) => {
    setState((prev) =>
      prev ? { ...prev, vendors: prev.vendors.filter((v) => v.id !== id) } : prev
    );
    await fetch(`/api/vendors/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }, []);

  const upsertCustomer = useCallback(async (customer: CustomerRecord) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.customers.some((c) => c.id === customer.id);
      const customers = exists
        ? prev.customers.map((c) => (c.id === customer.id ? customer : c))
        : [customer, ...prev.customers];
      return { ...prev, customers };
    });
    const res = await fetch('/api/customers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(customer),
    });
    if (!res.ok) throw new Error('Failed to save customer');
    return (await res.json()) as { customer: CustomerRecord; revision: number };
  }, []);

  const deleteCustomer = useCallback(async (id: string) => {
    setState((prev) =>
      prev ? { ...prev, customers: prev.customers.filter((c) => c.id !== id) } : prev
    );
    await fetch(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }, []);

  const updateSettings = useCallback(async (patch: Partial<BusinessSettings>) => {
    setState((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev
    );
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) throw new Error('Failed to update settings');
    return (await res.json()) as { settings: BusinessSettings; revision: number };
  }, []);

  const importLedgerData = useCallback(async (payload: Partial<LedgerState>) => {
    const res = await fetch('/api/ledger/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error('Failed to import ledger data');
    const data = (await res.json()) as { state: LedgerState; revision: number };
    setState(data.state);
    return data.state;
  }, []);

  return {
    state,
    devices,
    connectionStatus,
    lastSyncTime,
    error,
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
  };
}
