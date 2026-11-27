import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type FieldValue,
} from 'firebase/firestore';
import type {
  BusinessSettings,
  ConnectedDevice,
  CustomerRecord,
  ExpenseRecord,
  InventoryItem,
  InvoiceRecord,
  LedgerState,
  VendorRecord,
} from '../types/accounting';
import {
  db,
  handleFirestoreError,
  isElectronDesktop,
  OperationType,
  PRIMARY_OWNER_EMAIL,
} from './firebaseAuth';
import { createInitialSeedState } from './initialLedgerSeed';

function detectDeviceType(): 'desktop' | 'mobile' {
  if (typeof window === 'undefined') return 'desktop';
  const isTouchNarrow = window.innerWidth < 768;
  const uaMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent
  );
  return isTouchNarrow || uaMobile ? 'mobile' : 'desktop';
}

export const OFFLINE_CACHE_KEY = 'ledgersheet_offline_ledger_v1';

export function clearCachedLedger() {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OFFLINE_CACHE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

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

export interface NetworkInfo {
  port: number;
  dataDir: string;
  lanUrls: string[];
  isDesktopEmbedded: boolean;
}

const ACCESS_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeDocId(rawId: unknown, fallbackPrefix = 'doc'): string {
  const cleaned =
    typeof rawId === 'string'
      ? rawId
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '-')
          .replace(/-+/g, '-')
          .slice(0, 120)
      : '';
  if (cleaned.length > 0 && /^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${fallbackPrefix}-${Date.now()}-${random}`;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const result: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        result[k] = stripUndefined(v);
      }
    }
    return result as T;
  }
  return value;
}

function sanitizeAuthorizedEmails(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  for (const item of list) {
    const email = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (email && ACCESS_EMAIL_REGEX.test(email) && email !== PRIMARY_OWNER_EMAIL) {
      seen.add(email);
    }
  }
  return Array.from(seen).sort();
}

function buildMemberEmails(authorizedEmails: readonly string[]): string[] {
  const sanitized = sanitizeAuthorizedEmails(authorizedEmails);
  return [PRIMARY_OWNER_EMAIL, ...sanitized.slice(0, 24)];
}

function stripFirestoreMeta<T extends Record<string, unknown>>(raw: DocumentData): T {
  const {
    ownerEmail: _ownerEmail,
    memberEmails: _memberEmails,
    serverCreatedAt: _serverCreatedAt,
    serverUpdatedAt: _serverUpdatedAt,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    seeded: _seeded,
    ...rest
  } = raw;
  return rest as T;
}

function extractEntityRecord<T extends { updatedAt?: string }>(raw: DocumentData): T {
  const {
    ownerEmail: _ownerEmail,
    memberEmails: _memberEmails,
    serverCreatedAt: _serverCreatedAt,
    serverUpdatedAt: _serverUpdatedAt,
    ...rest
  } = raw;
  return rest as T;
}

function extractSettingsFromDoc(
  raw: DocumentData,
  authorizedOverride?: string[]
): { settings: BusinessSettings; revision: number; memberEmails: string[] } {
  const baseDefaults = createInitialSeedState().settings;
  const cleaned = stripFirestoreMeta<Partial<BusinessSettings> & { revision?: number }>(raw);
  const memberEmails = Array.isArray(raw.memberEmails)
    ? buildMemberEmails(
        (raw.memberEmails as unknown[]).filter(
          (e): e is string => typeof e === 'string'
        )
      )
    : [PRIMARY_OWNER_EMAIL];
  const derivedAuthorized =
    authorizedOverride ??
    memberEmails.filter((email) => email !== PRIMARY_OWNER_EMAIL);
  const revision =
    typeof raw.revision === 'number' && Number.isFinite(raw.revision)
      ? raw.revision
      : 1;

  return {
    settings: {
      ...baseDefaults,
      ...cleaned,
      authorizedEmails: derivedAuthorized,
    },
    revision,
    memberEmails,
  };
}

interface BatchWriteItem {
  type: 'set' | 'update' | 'delete';
  ref: DocumentReference<DocumentData>;
  data?: Record<string, unknown>;
}

async function commitBatchedWrites(items: BatchWriteItem[], operationLabel: string) {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const item of chunk) {
      if (item.type === 'set' && item.data) {
        batch.set(item.ref, stripUndefined(item.data));
      } else if (item.type === 'update' && item.data) {
        batch.update(item.ref, stripUndefined(item.data));
      } else if (item.type === 'delete') {
        batch.delete(item.ref);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, operationLabel);
    }
  }
}

interface UseRealtimeLedgerOptions {
  enabled: boolean;
  userEmail: string | null;
  isPrimaryOwner: boolean;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  onAuthRejected?: (status: number) => void;
}

export function useRealtimeLedger({
  enabled,
  userEmail,
  isPrimaryOwner,
  getIdToken,
  onAuthRejected,
}: UseRealtimeLedgerOptions) {
  const [state, setState] = useState<LedgerState | null>(null);
  const [devices, setDevices] = useState<ConnectedDevice[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<
    'connecting' | 'connected' | 'reconnecting'
  >('connecting');
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clientIdRef = useRef<string>(
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `client-${Math.random().toString(36).slice(2, 10)}`
  );
  const mountedRef = useRef(true);
  const seedingRef = useRef(false);
  const isPrimaryOwnerRef = useRef(isPrimaryOwner);
  isPrimaryOwnerRef.current = isPrimaryOwner;
  const userEmailRef = useRef(userEmail?.trim().toLowerCase() || null);
  userEmailRef.current = userEmail?.trim().toLowerCase() || null;
  const getIdTokenRef = useRef(getIdToken);
  getIdTokenRef.current = getIdToken;
  const onAuthRejectedRef = useRef(onAuthRejected);
  onAuthRejectedRef.current = onAuthRejected;

  const memberEmailsRef = useRef<string[]>([PRIMARY_OWNER_EMAIL]);
  const authorizedEmailsRef = useRef<string[]>([]);
  const accessLoadedRef = useRef<boolean>(false);

  // Hold live collection slices so every snapshot cleanly combines into LedgerState
  const slicesRef = useRef<{
    settingsReady: boolean;
    settings: BusinessSettings | null;
    revision: number;
    invoices: InvoiceRecord[];
    expenses: ExpenseRecord[];
    inventory: InventoryItem[];
    vendors: VendorRecord[];
    customers: CustomerRecord[];
  }>({
    settingsReady: false,
    settings: null,
    revision: 1,
    invoices: [],
    expenses: [],
    inventory: [],
    vendors: [],
    customers: [],
  });

  const emitCombinedState = useCallback(() => {
    const s = slicesRef.current;
    if (!s.settingsReady || !s.settings) return;
    setState({
      invoices: s.invoices,
      expenses: s.expenses,
      inventory: s.inventory,
      vendors: s.vendors,
      customers: s.customers,
      settings: {
        ...s.settings,
        authorizedEmails: isPrimaryOwnerRef.current
          ? authorizedEmailsRef.current
          : s.settings.authorizedEmails || [],
      },
      revision: s.revision,
    });
    setLastSyncTime(new Date().toISOString());
    setConnectionStatus(
      typeof navigator !== 'undefined' && !navigator.onLine ? 'reconnecting' : 'connected'
    );
    setError(null);
  }, []);

  const seedInitialWorkbookIfEmpty = useCallback(async () => {
    if (seedingRef.current || !isPrimaryOwnerRef.current) return;
    seedingRef.current = true;
    try {
      const seed = createInitialSeedState();
      const memberEmails = [PRIMARY_OWNER_EMAIL];
      const nowServer = serverTimestamp();

      const writes: BatchWriteItem[] = [];
      const { authorizedEmails: _authEmails, ...settingsFields } = seed.settings;
      writes.push({
        type: 'set',
        ref: doc(db, 'settings', 'main'),
        data: {
          ...settingsFields,
          ownerEmail: PRIMARY_OWNER_EMAIL,
          memberEmails,
          revision: 1,
          seeded: true,
          createdAt: nowServer,
          updatedAt: nowServer,
        },
      });

      for (const customer of seed.customers) {
        const id = sanitizeDocId(customer.id, 'cust');
        writes.push({
          type: 'set',
          ref: doc(db, 'customers', id),
          data: {
            ...customer,
            id,
            ownerEmail: PRIMARY_OWNER_EMAIL,
            memberEmails,
            serverCreatedAt: nowServer,
            serverUpdatedAt: nowServer,
          },
        });
      }

      for (const vendor of seed.vendors) {
        const id = sanitizeDocId(vendor.id, 'vnd');
        writes.push({
          type: 'set',
          ref: doc(db, 'vendors', id),
          data: {
            ...vendor,
            id,
            ownerEmail: PRIMARY_OWNER_EMAIL,
            memberEmails,
            serverCreatedAt: nowServer,
            serverUpdatedAt: nowServer,
          },
        });
      }

      for (const item of seed.inventory) {
        const id = sanitizeDocId(item.id, 'inv');
        writes.push({
          type: 'set',
          ref: doc(db, 'inventory', id),
          data: {
            ...item,
            id,
            ownerEmail: PRIMARY_OWNER_EMAIL,
            memberEmails,
            serverCreatedAt: nowServer,
            serverUpdatedAt: nowServer,
          },
        });
      }

      for (const invoice of seed.invoices) {
        const id = sanitizeDocId(invoice.id, 'bill');
        writes.push({
          type: 'set',
          ref: doc(db, 'invoices', id),
          data: {
            ...invoice,
            id,
            ownerEmail: PRIMARY_OWNER_EMAIL,
            memberEmails,
            serverCreatedAt: nowServer,
            serverUpdatedAt: nowServer,
          },
        });
      }

      for (const expense of seed.expenses) {
        const id = sanitizeDocId(expense.id, 'exp');
        writes.push({
          type: 'set',
          ref: doc(db, 'expenses', id),
          data: {
            ...expense,
            id,
            ownerEmail: PRIMARY_OWNER_EMAIL,
            memberEmails,
            serverCreatedAt: nowServer,
            serverUpdatedAt: nowServer,
          },
        });
      }

      await commitBatchedWrites(writes, 'settings/main');
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Unable to initialize cloud workbook.'
        );
      }
    } finally {
      seedingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !state || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [enabled, state]);

  useEffect(() => {
    mountedRef.current = true;
    const normalizedEmail = userEmail?.trim().toLowerCase() || '';

    if (!enabled || !normalizedEmail) {
      slicesRef.current = {
        settingsReady: false,
        settings: null,
        revision: 1,
        invoices: [],
        expenses: [],
        inventory: [],
        vendors: [],
        customers: [],
      };
      setState(null);
      setDevices([]);
      setError(null);
      return;
    }

    setConnectionStatus(
      typeof navigator !== 'undefined' && !navigator.onLine ? 'reconnecting' : 'connecting'
    );
    setDevices([
      {
        clientId: clientIdRef.current,
        deviceType: detectDeviceType(),
        connectedAt: new Date().toISOString(),
      },
    ]);

    const cached = readCachedLedger();
    if (cached) {
      setState((prev) => prev ?? cached);
    }

    const handleSnapshotError = (err: unknown, path: string) => {
      const code = (err as { code?: string } | null)?.code || '';
      const msg = err instanceof Error ? err.message : String(err);
      if (
        (code === 'permission-denied' ||
          msg.toLowerCase().includes('insufficient permissions')) &&
        !isPrimaryOwnerRef.current
      ) {
        onAuthRejectedRef.current?.(403);
        return;
      }
      if (!mountedRef.current) return;
      setConnectionStatus('reconnecting');
      setError(msg || `Unable to sync ${path}`);
      try {
        handleFirestoreError(err, OperationType.GET, path);
      } catch {
        // Error already logged cleanly by handleFirestoreError
      }
    };

    const unsubscribers: Array<() => void> = [];

    // 1. Live access verification listener
    if (isPrimaryOwner) {
      const unsubAccess = onSnapshot(
        collection(db, 'access'),
        (snap) => {
          const emails = snap.docs
            .filter((d) => d.data()?.enabled === true)
            .map((d) => d.id.trim().toLowerCase())
            .filter((e) => e && e !== PRIMARY_OWNER_EMAIL)
            .sort();
          accessLoadedRef.current = true;
          authorizedEmailsRef.current = emails;
          memberEmailsRef.current = buildMemberEmails(emails);
          emitCombinedState();
        },
        (err) => handleSnapshotError(err, 'access')
      );
      unsubscribers.push(unsubAccess);
    } else {
      const accessDocPath = `access/${normalizedEmail}`;
      const unsubSelfAccess = onSnapshot(
        doc(db, 'access', normalizedEmail),
        (snap) => {
          if (!snap.exists() || snap.data()?.enabled !== true) {
            onAuthRejectedRef.current?.(403);
          }
        },
        (err) => handleSnapshotError(err, accessDocPath)
      );
      unsubscribers.push(unsubSelfAccess);
    }

    // 2. Settings document listener
    const unsubSettings = onSnapshot(
      doc(db, 'settings', 'main'),
      (snap) => {
        if (!snap.exists()) {
          if (isPrimaryOwnerRef.current) {
            void seedInitialWorkbookIfEmpty();
          } else {
            setError(
              `Shared workbook is not initialized yet. Please ask ${PRIMARY_OWNER_EMAIL} to sign in once first.`
            );
          }
          return;
        }
        const extracted = extractSettingsFromDoc(
          snap.data(),
          isPrimaryOwnerRef.current ? authorizedEmailsRef.current : undefined
        );
        if (!isPrimaryOwnerRef.current) {
          memberEmailsRef.current = extracted.memberEmails;
        } else if (!accessLoadedRef.current) {
          authorizedEmailsRef.current = extracted.memberEmails.filter(
            (e) => e !== PRIMARY_OWNER_EMAIL
          );
          memberEmailsRef.current = extracted.memberEmails;
        }
        slicesRef.current.settingsReady = true;
        slicesRef.current.settings = extracted.settings;
        slicesRef.current.revision = extracted.revision;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'settings/main')
    );
    unsubscribers.push(unsubSettings);

    // 3. Shared collections (all strictly query-enforced via memberEmails)
    const unsubInvoices = onSnapshot(
      query(
        collection(db, 'invoices'),
        where('memberEmails', 'array-contains', normalizedEmail)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => extractEntityRecord<InvoiceRecord>(d.data()))
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        slicesRef.current.invoices = list;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'invoices')
    );
    unsubscribers.push(unsubInvoices);

    const unsubExpenses = onSnapshot(
      query(
        collection(db, 'expenses'),
        where('memberEmails', 'array-contains', normalizedEmail)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => extractEntityRecord<ExpenseRecord>(d.data()))
          .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        slicesRef.current.expenses = list;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'expenses')
    );
    unsubscribers.push(unsubExpenses);

    const unsubInventory = onSnapshot(
      query(
        collection(db, 'inventory'),
        where('memberEmails', 'array-contains', normalizedEmail)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => extractEntityRecord<InventoryItem>(d.data()))
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        slicesRef.current.inventory = list;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'inventory')
    );
    unsubscribers.push(unsubInventory);

    const unsubVendors = onSnapshot(
      query(
        collection(db, 'vendors'),
        where('memberEmails', 'array-contains', normalizedEmail)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => extractEntityRecord<VendorRecord>(d.data()))
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        slicesRef.current.vendors = list;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'vendors')
    );
    unsubscribers.push(unsubVendors);

    const unsubCustomers = onSnapshot(
      query(
        collection(db, 'customers'),
        where('memberEmails', 'array-contains', normalizedEmail)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => extractEntityRecord<CustomerRecord>(d.data()))
          .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
        slicesRef.current.customers = list;
        emitCombinedState();
      },
      (err) => handleSnapshotError(err, 'customers')
    );
    unsubscribers.push(unsubCustomers);

    const handleOnlineStatus = () => {
      if (!mountedRef.current) return;
      setConnectionStatus(navigator.onLine ? 'connected' : 'reconnecting');
    };
    const handleResize = () => {
      if (!mountedRef.current) return;
      setDevices((prev) =>
        prev.map((d) =>
          d.clientId === clientIdRef.current ? { ...d, deviceType: detectDeviceType() } : d
        )
      );
    };
    window.addEventListener('online', handleOnlineStatus);
    window.addEventListener('offline', handleOnlineStatus);
    window.addEventListener('resize', handleResize);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('online', handleOnlineStatus);
      window.removeEventListener('offline', handleOnlineStatus);
      window.removeEventListener('resize', handleResize);
      for (const unsub of unsubscribers) {
        unsub();
      }
    };
  }, [enabled, userEmail, isPrimaryOwner, emitCombinedState, seedInitialWorkbookIfEmpty]);

  const bumpSettingsRevision = useCallback(async () => {
    const nextRev = (slicesRef.current.revision || 1) + 1;
    try {
      await setDoc(
        doc(db, 'settings', 'main'),
        {
          revision: nextRev,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch {
      // Non-fatal if revision bump fails while entity write succeeded
    }
    return nextRev;
  }, []);

  const upsertEntity = useCallback(
    async <T extends { id: string }>(
      colName: string,
      record: T,
      fallbackPrefix: string
    ): Promise<T> => {
      const safeId = sanitizeDocId(record.id, fallbackPrefix);
      const docPath = `${colName}/${safeId}`;
      const docRef = doc(db, colName, safeId);
      const normalizedRecord = { ...record, id: safeId };

      let existingData: DocumentData | null = null;
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          existingData = snap.data();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, docPath);
      }

      const activeMembers = isPrimaryOwnerRef.current
        ? buildMemberEmails(authorizedEmailsRef.current)
        : Array.isArray(existingData?.memberEmails)
          ? (existingData.memberEmails as string[])
          : memberEmailsRef.current;

      const rawDesc = (normalizedRecord as { description?: unknown }).description;
      const boundedRecord =
        typeof rawDesc === 'string' && rawDesc.length > 1000
          ? { ...normalizedRecord, description: rawDesc.slice(0, 997) + '...' }
          : normalizedRecord;
      const rawUpdatedAt = (normalizedRecord as { updatedAt?: unknown }).updatedAt;

      const payload: Record<string, unknown> = stripUndefined({
        ...boundedRecord,
        updatedAt:
          typeof rawUpdatedAt === 'string' && rawUpdatedAt
            ? rawUpdatedAt
            : new Date().toISOString(),
        ownerEmail: PRIMARY_OWNER_EMAIL,
        memberEmails: activeMembers,
        serverCreatedAt: existingData?.serverCreatedAt || serverTimestamp(),
        serverUpdatedAt: serverTimestamp(),
      });

      try {
        await setDoc(docRef, payload);
      } catch (err) {
        handleFirestoreError(
          err,
          existingData ? OperationType.UPDATE : OperationType.CREATE,
          docPath
        );
      }

      return normalizedRecord;
    },
    []
  );

  const deleteEntity = useCallback(async (colName: string, id: string) => {
    const safeId = sanitizeDocId(id);
    const docPath = `${colName}/${safeId}`;
    try {
      await deleteDoc(doc(db, colName, safeId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }, []);

  const upsertInvoice = useCallback(
    async (invoice: InvoiceRecord) => {
      const saved = await upsertEntity('invoices', invoice, 'bill');
      const revision = await bumpSettingsRevision();
      return { invoice: saved, revision };
    },
    [upsertEntity, bumpSettingsRevision]
  );

  const deleteInvoice = useCallback(
    async (id: string) => {
      await deleteEntity('invoices', id);
      await bumpSettingsRevision();
    },
    [deleteEntity, bumpSettingsRevision]
  );

  const upsertExpense = useCallback(
    async (expense: ExpenseRecord) => {
      const saved = await upsertEntity('expenses', expense, 'exp');
      const revision = await bumpSettingsRevision();
      return { expense: saved, revision };
    },
    [upsertEntity, bumpSettingsRevision]
  );

  const deleteExpense = useCallback(
    async (id: string) => {
      await deleteEntity('expenses', id);
      await bumpSettingsRevision();
    },
    [deleteEntity, bumpSettingsRevision]
  );

  const upsertInventory = useCallback(
    async (item: InventoryItem) => {
      const saved = await upsertEntity('inventory', item, 'inv');
      const revision = await bumpSettingsRevision();
      return { item: saved, revision };
    },
    [upsertEntity, bumpSettingsRevision]
  );

  const deleteInventory = useCallback(
    async (id: string) => {
      await deleteEntity('inventory', id);
      await bumpSettingsRevision();
    },
    [deleteEntity, bumpSettingsRevision]
  );

  const upsertVendor = useCallback(
    async (vendor: VendorRecord) => {
      const saved = await upsertEntity('vendors', vendor, 'vnd');
      const revision = await bumpSettingsRevision();
      return { vendor: saved, revision };
    },
    [upsertEntity, bumpSettingsRevision]
  );

  const deleteVendor = useCallback(
    async (id: string) => {
      await deleteEntity('vendors', id);
      await bumpSettingsRevision();
    },
    [deleteEntity, bumpSettingsRevision]
  );

  const upsertCustomer = useCallback(
    async (customer: CustomerRecord) => {
      const saved = await upsertEntity('customers', customer, 'cust');
      const revision = await bumpSettingsRevision();
      return { customer: saved, revision };
    },
    [upsertEntity, bumpSettingsRevision]
  );

  const deleteCustomer = useCallback(
    async (id: string) => {
      await deleteEntity('customers', id);
      await bumpSettingsRevision();
    },
    [deleteEntity, bumpSettingsRevision]
  );

  const updateSettings = useCallback(async (patch: Partial<BusinessSettings>) => {
    const { authorizedEmails: _ignored, ...safePatch } = patch;
    const settingsRef = doc(db, 'settings', 'main');
    const nextRev = (slicesRef.current.revision || 1) + 1;

    try {
      const snap = await getDoc(settingsRef);
      const existingData = snap.exists() ? snap.data() : {};
      const nextPayload = stripUndefined({
        ...existingData,
        ...safePatch,
        ownerEmail: PRIMARY_OWNER_EMAIL,
        memberEmails: Array.isArray(existingData?.memberEmails)
          ? existingData.memberEmails
          : memberEmailsRef.current,
        revision: nextRev,
        createdAt: existingData?.createdAt || serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(settingsRef, nextPayload);
      const nextSettings: BusinessSettings = {
        ...(slicesRef.current.settings || createInitialSeedState().settings),
        ...safePatch,
        authorizedEmails: isPrimaryOwnerRef.current
          ? authorizedEmailsRef.current
          : slicesRef.current.settings?.authorizedEmails || [],
      };
      return { settings: nextSettings, revision: nextRev };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'settings/main');
    }
  }, []);

  const syncMemberEmailsAcrossLedger = useCallback(
    async (nextAuthorized: string[], emailAction?: { type: 'add' | 'remove'; email: string }) => {
      const nextMemberEmails = buildMemberEmails(nextAuthorized);
      const writes: BatchWriteItem[] = [];

      if (emailAction?.type === 'add') {
        writes.push({
          type: 'set',
          ref: doc(db, 'access', emailAction.email),
          data: {
            email: emailAction.email,
            role: 'editor',
            enabled: true,
            addedBy: PRIMARY_OWNER_EMAIL,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      } else if (emailAction?.type === 'remove') {
        writes.push({
          type: 'delete',
          ref: doc(db, 'access', emailAction.email),
        });
      }

      const nextRev = (slicesRef.current.revision || 1) + 1;
      writes.push({
        type: 'update',
        ref: doc(db, 'settings', 'main'),
        data: {
          memberEmails: nextMemberEmails,
          revision: nextRev,
          updatedAt: serverTimestamp(),
        },
      });

      const collectionsToUpdate = [
        'invoices',
        'expenses',
        'inventory',
        'vendors',
        'customers',
      ] as const;

      for (const colName of collectionsToUpdate) {
        try {
          const snap = await getDocs(
            query(
              collection(db, colName),
              where('memberEmails', 'array-contains', PRIMARY_OWNER_EMAIL)
            )
          );
          for (const d of snap.docs) {
            writes.push({
              type: 'update',
              ref: d.ref,
              data: {
                memberEmails: nextMemberEmails,
                serverUpdatedAt: serverTimestamp(),
              },
            });
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, colName);
        }
      }

      await commitBatchedWrites(writes, 'access');
      authorizedEmailsRef.current = nextAuthorized;
      memberEmailsRef.current = nextMemberEmails;
      emitCombinedState();
      return nextAuthorized;
    },
    [emitCombinedState]
  );

  const addAuthorizedEmail = useCallback(
    async (rawEmail: string): Promise<string[]> => {
      if (!isPrimaryOwnerRef.current) {
        throw new Error('Only the primary owner can grant access.');
      }
      const email = rawEmail.trim().toLowerCase();
      if (!email || !ACCESS_EMAIL_REGEX.test(email)) {
        throw new Error('Please enter a valid Google email address.');
      }
      if (email === PRIMARY_OWNER_EMAIL) {
        throw new Error('Primary owner already has permanent access.');
      }
      const current = sanitizeAuthorizedEmails(authorizedEmailsRef.current);
      if (current.includes(email)) {
        throw new Error('This email address already has access.');
      }
      const nextAuthorized = sanitizeAuthorizedEmails([...current, email]);
      return syncMemberEmailsAcrossLedger(nextAuthorized, { type: 'add', email });
    },
    [syncMemberEmailsAcrossLedger]
  );

  const removeAuthorizedEmail = useCallback(
    async (rawEmail: string): Promise<string[]> => {
      if (!isPrimaryOwnerRef.current) {
        throw new Error('Only the primary owner can revoke access.');
      }
      const email = rawEmail.trim().toLowerCase();
      if (!email || email === PRIMARY_OWNER_EMAIL) {
        throw new Error('Primary owner access cannot be removed.');
      }
      const current = sanitizeAuthorizedEmails(authorizedEmailsRef.current);
      const nextAuthorized = current.filter((item) => item !== email);
      return syncMemberEmailsAcrossLedger(nextAuthorized, { type: 'remove', email });
    },
    [syncMemberEmailsAcrossLedger]
  );

  const applySnapshotToFirestore = useCallback(
    async (rawPayload: unknown, requireStrictBackupShape: boolean): Promise<LedgerState> => {
      const currentEmail = userEmailRef.current || PRIMARY_OWNER_EMAIL;
      const obj =
        rawPayload && typeof rawPayload === 'object'
          ? (rawPayload as Record<string, unknown>)
          : null;
      const candidate =
        obj && obj.state && typeof obj.state === 'object'
          ? (obj.state as Record<string, unknown>)
          : obj;

      if (!candidate) {
        throw new Error('Invalid ledger backup payload.');
      }

      if (requireStrictBackupShape) {
        const requiredArrays = ['invoices', 'expenses', 'inventory', 'vendors'] as const;
        for (const key of requiredArrays) {
          if (!Array.isArray(candidate[key])) {
            throw new Error(`Invalid backup format: missing "${key}" list.`);
          }
        }
        if (candidate.customers !== undefined && !Array.isArray(candidate.customers)) {
          throw new Error('Invalid backup format: "customers" must be a list.');
        }
      }

      const incomingSettings =
        candidate.settings && typeof candidate.settings === 'object'
          ? (candidate.settings as Partial<BusinessSettings>)
          : null;

      let targetAuthorized = sanitizeAuthorizedEmails(authorizedEmailsRef.current);
      const writes: BatchWriteItem[] = [];

      if (
        requireStrictBackupShape &&
        isPrimaryOwnerRef.current &&
        incomingSettings &&
        Array.isArray(incomingSettings.authorizedEmails)
      ) {
        targetAuthorized = sanitizeAuthorizedEmails(incomingSettings.authorizedEmails);
        const currentAccessSnap = await getDocs(collection(db, 'access'));
        const existingSet = new Set(currentAccessSnap.docs.map((d) => d.id.toLowerCase()));
        const targetSet = new Set(targetAuthorized);
        for (const existingEmail of existingSet) {
          if (!targetSet.has(existingEmail)) {
            writes.push({ type: 'delete', ref: doc(db, 'access', existingEmail) });
          }
        }
        for (const allowedEmail of targetAuthorized) {
          writes.push({
            type: 'set',
            ref: doc(db, 'access', allowedEmail),
            data: {
              email: allowedEmail,
              role: 'editor',
              enabled: true,
              addedBy: PRIMARY_OWNER_EMAIL,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
        }
      }

      const memberEmails = buildMemberEmails(targetAuthorized);
      const nowServer = serverTimestamp();
      const nextRev = (slicesRef.current.revision || 1) + 1;

      const collectionsConfig: Array<{
        key: 'invoices' | 'expenses' | 'inventory' | 'vendors' | 'customers';
        prefix: string;
      }> = [
        { key: 'invoices', prefix: 'bill' },
        { key: 'expenses', prefix: 'exp' },
        { key: 'inventory', prefix: 'inv' },
        { key: 'vendors', prefix: 'vnd' },
        { key: 'customers', prefix: 'cust' },
      ];

      const nextStateSlices: Partial<LedgerState> = {};

      for (const { key, prefix } of collectionsConfig) {
        const incomingList = Array.isArray(candidate[key])
          ? (candidate[key] as Array<Record<string, unknown>>)
          : null;
        if (!incomingList) continue;

        const existingSnap = await getDocs(
          query(
            collection(db, key),
            where('memberEmails', 'array-contains', currentEmail)
          )
        );
        const existingMap = new Map<string, DocumentData>();
        for (const d of existingSnap.docs) {
          existingMap.set(d.id, d.data());
        }

        const keptIds = new Set<string>();
        const sanitizedRecords: Array<Record<string, unknown>> = [];
        for (const row of incomingList) {
          if (!row || typeof row !== 'object') continue;
          const safeId = sanitizeDocId(row.id, prefix);
          keptIds.add(safeId);
          const prevDoc = existingMap.get(safeId);
          const cleanRow = stripUndefined({
            ...row,
            id: safeId,
            updatedAt:
              typeof row.updatedAt === 'string' && row.updatedAt
                ? row.updatedAt
                : new Date().toISOString(),
          });
          sanitizedRecords.push(cleanRow);
          writes.push({
            type: 'set',
            ref: doc(db, key, safeId),
            data: {
              ...cleanRow,
              ownerEmail: PRIMARY_OWNER_EMAIL,
              memberEmails,
              serverCreatedAt: prevDoc?.serverCreatedAt || nowServer,
              serverUpdatedAt: nowServer,
            },
          });
        }

        for (const existingId of existingMap.keys()) {
          if (!keptIds.has(existingId)) {
            writes.push({ type: 'delete', ref: doc(db, key, existingId) });
          }
        }

        (nextStateSlices as Record<string, unknown>)[key] = sanitizedRecords;
      }

      const settingsRef = doc(db, 'settings', 'main');
      const existingSettingsSnap = await getDoc(settingsRef);
      const existingSettingsData = existingSettingsSnap.exists()
        ? existingSettingsSnap.data()
        : {};
      const { authorizedEmails: _dropEmails, ...safeIncomingSettings } =
        incomingSettings || {};
      const mergedSettings: BusinessSettings = {
        ...(slicesRef.current.settings || createInitialSeedState().settings),
        ...safeIncomingSettings,
        authorizedEmails: isPrimaryOwnerRef.current
          ? targetAuthorized
          : slicesRef.current.settings?.authorizedEmails || [],
      };
      const { authorizedEmails: _dropMergedEmails, ...settingsFieldsToStore } =
        mergedSettings;

      writes.push({
        type: 'set',
        ref: settingsRef,
        data: {
          ...settingsFieldsToStore,
          ownerEmail: PRIMARY_OWNER_EMAIL,
          memberEmails,
          revision: nextRev,
          seeded: true,
          createdAt: existingSettingsData?.createdAt || (nowServer as FieldValue),
          updatedAt: nowServer,
        },
      });

      await commitBatchedWrites(writes, 'settings/main');

      const resultingState: LedgerState = {
        invoices: (nextStateSlices.invoices as InvoiceRecord[]) ?? slicesRef.current.invoices,
        expenses: (nextStateSlices.expenses as ExpenseRecord[]) ?? slicesRef.current.expenses,
        inventory: (nextStateSlices.inventory as InventoryItem[]) ?? slicesRef.current.inventory,
        vendors: (nextStateSlices.vendors as VendorRecord[]) ?? slicesRef.current.vendors,
        customers: (nextStateSlices.customers as CustomerRecord[]) ?? slicesRef.current.customers,
        settings: mergedSettings,
        revision: nextRev,
      };
      return resultingState;
    },
    []
  );

  const importLedgerData = useCallback(
    async (payload: Partial<LedgerState>) => {
      return applySnapshotToFirestore(payload, false);
    },
    [applySnapshotToFirestore]
  );

  const exportLedgerBackup = useCallback(async () => {
    const snapshotState: LedgerState = state || {
      invoices: slicesRef.current.invoices,
      expenses: slicesRef.current.expenses,
      inventory: slicesRef.current.inventory,
      vendors: slicesRef.current.vendors,
      customers: slicesRef.current.customers,
      settings: slicesRef.current.settings || createInitialSeedState().settings,
      revision: slicesRef.current.revision || 1,
    };
    return {
      exportedAt: new Date().toISOString(),
      app: 'LedgerSheet',
      version: 1,
      state: snapshotState,
    };
  }, [state]);

  const restoreLedgerBackup = useCallback(
    async (payload: unknown) => {
      return applySnapshotToFirestore(payload, true);
    },
    [applySnapshotToFirestore]
  );

  const fetchNetworkInfo = useCallback(async (): Promise<NetworkInfo | null> => {
    if (typeof window === 'undefined') return null;
    const isLocalHost =
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      isElectronDesktop();
    if (!isLocalHost) {
      return null;
    }
    try {
      const token = await getIdTokenRef.current(false);
      if (!token) return null;
      const res = await fetch('/api/network-info', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      return (await res.json()) as NetworkInfo;
    } catch {
      return null;
    }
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
    exportLedgerBackup,
    restoreLedgerBackup,
    fetchNetworkInfo,
    addAuthorizedEmail,
    removeAuthorizedEmail,
  };
}
