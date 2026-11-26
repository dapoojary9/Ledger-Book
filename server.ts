import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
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
} from './src/types/accounting.ts';
import firebaseConfig from './firebase-applet-config.json';

const DEFAULT_PORT = Number(process.env.PORT || 3000);
const DEFAULT_DATA_DIR = process.env.LEDGER_DATA_DIR
  ? path.resolve(process.env.LEDGER_DATA_DIR)
  : path.resolve(process.cwd(), '.data');
const FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
const ALLOWED_OWNER_EMAIL = (
  process.env.ALLOWED_OWNER_EMAIL || 'dapoojary9@gmail.com'
)
  .trim()
  .toLowerCase();

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;
let certsFetchPromise: Promise<Record<string, string>> | null = null;

async function getFirebasePublicCerts(
  forceRefresh = false
): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && now < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  if (!forceRefresh && certsFetchPromise) {
    return certsFetchPromise;
  }

  certsFetchPromise = (async () => {
    const res = await fetch(FIREBASE_CERTS_URL);
    if (!res.ok) {
      throw new Error(`Failed to fetch Firebase signing certificates (${res.status})`);
    }
    const cacheControl = res.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
    const certs = (await res.json()) as Record<string, string>;
    cachedCerts = certs;
    cachedCertsExpiresAt = Date.now() + Math.max(60, maxAgeSec) * 1000;
    return certs;
  })();

  try {
    return await certsFetchPromise;
  } finally {
    certsFetchPromise = null;
  }
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(input: unknown): string {
  return typeof input === 'string' ? input.trim().toLowerCase() : '';
}

function sanitizeAuthorizedEmails(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  for (const item of list) {
    const email = normalizeEmail(item);
    if (email && EMAIL_REGEX.test(email) && email !== ALLOWED_OWNER_EMAIL) {
      seen.add(email);
    }
  }
  return Array.from(seen).sort();
}

interface VerifiedOwnerResult {
  ok: true;
  email: string;
  uid: string;
  isPrimaryOwner: boolean;
}

interface RejectedAuthResult {
  ok: false;
  status: 401 | 403;
  error: string;
}

async function verifyOwnerFirebaseToken(
  token: string | null | undefined,
  authorizedEmails: readonly string[] = [],
  skipAllowlistCheck = false
): Promise<VerifiedOwnerResult | RejectedAuthResult> {
  if (!token || typeof token !== 'string') {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Invalid authentication token format.' };
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, status: 401, error: 'Malformed authentication token.' };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return { ok: false, status: 401, error: 'Unsupported token signature algorithm.' };
  }

  let certs: Record<string, string>;
  try {
    certs = await getFirebasePublicCerts(false);
    if (!certs[header.kid]) {
      certs = await getFirebasePublicCerts(true);
    }
  } catch (err) {
    console.error('Auth certificate fetch error:', err);
    return { ok: false, status: 401, error: 'Unable to verify authentication token right now.' };
  }

  const pem = certs[header.kid];
  if (!pem) {
    return { ok: false, status: 401, error: 'Unknown token signing key.' };
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  let signatureValid = false;
  try {
    signatureValid = verifier.verify(pem, Buffer.from(signatureB64, 'base64url'));
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) {
    return { ok: false, status: 401, error: 'Invalid token signature.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
    typeof payload.sub !== 'string' ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300
  ) {
    return { ok: false, status: 401, error: 'Session expired or invalid for this application.' };
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const isPrimaryOwner = email === ALLOWED_OWNER_EMAIL;
  const isAuthorizedSecondary = authorizedEmails.some(
    (allowed) => allowed.trim().toLowerCase() === email
  );
  if (
    !email ||
    payload.email_verified !== true ||
    (!skipAllowlistCheck && !isPrimaryOwner && !isAuthorizedSecondary)
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Access restricted to authorized accounts.',
    };
  }

  return { ok: true, email, uid: payload.sub, isPrimaryOwner };
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function createInitialCustomers(now: string): CustomerRecord[] {
  return [
    {
      id: 'cust-1',
      name: 'Raj Packing',
      contactName: 'Kalpesh Bhansali',
      email: 'orders@rajpacking.example.com',
      phone: '+91-9845012345',
      address: 'Flat No. 53A, Behind Sonia clinic, Ananth nagar, Manipal, Dist Udupi - 576101',
      gstin: '29AHPPL1723K1ZY',
      state: 'Karnataka',
      stateCode: '29',
      paymentTerms: 'Due on Receipt',
      notes: 'Regular gusset paper bag buyer',
      updatedAt: now,
    },
    {
      id: 'cust-2',
      name: 'Alder & Stone Architecture',
      contactName: 'Rohan Shenoy',
      email: 'accounts@alderstone.example.com',
      phone: '+91-9880144210',
      address: '14 MG Road, Ballalbagh, Mangaluru - 575003',
      gstin: '29AABCA4821M1Z2',
      state: 'Karnataka',
      stateCode: '29',
      paymentTerms: 'Net 15',
      notes: 'Custom packaging & display client',
      updatedAt: now,
    },
    {
      id: 'cust-3',
      name: 'Bramble Cafe & Roastery',
      contactName: 'Meera Kamath',
      email: 'hello@bramblecafe.example.com',
      phone: '+91-9741288901',
      address: '2nd Cross, Vidyaratna Nagar, Manipal - 576104',
      gstin: '29BBKPC7741E1Z5',
      state: 'Karnataka',
      stateCode: '29',
      paymentTerms: 'Net 15',
      notes: 'Takeaway kraft pouches & trays',
      updatedAt: now,
    },
    {
      id: 'cust-4',
      name: 'Solstice Boutique Hotel',
      contactName: 'Vikram Pai',
      email: 'procurement@solsticehotel.example.com',
      phone: '+91-9900233118',
      address: 'NH-66 Coastal Highway, Malpe Beach Rd, Udupi - 576108',
      gstin: '29AAHCS9102R1Z8',
      state: 'Karnataka',
      stateCode: '29',
      paymentTerms: 'Net 15',
      notes: 'Bulk hospitality packaging supplies',
      updatedAt: now,
    },
    {
      id: 'cust-5',
      name: 'Loom & Clay Collective',
      contactName: 'Ananya Rao',
      email: 'studio@loomandclay.example.com',
      phone: '+91-9611577230',
      address: '88 Car Street, Near Krishna Matha, Udupi - 576101',
      gstin: '29ADLPL3390K1Z4',
      state: 'Karnataka',
      stateCode: '29',
      paymentTerms: 'Net 30',
      notes: 'Retail gift boxes and craft bags',
      updatedAt: now,
    },
  ];
}

function createInitialSeedState(): LedgerState {
  const now = '2026-11-19T08:00:00.000Z';
  const customers = createInitialCustomers(now);

  const vendors: VendorRecord[] = [
    {
      id: 'vnd-1',
      name: 'Pacific Mill & Timber Supply',
      contactName: 'Hannah Brooks',
      email: 'orders@pacificmill.example.com',
      phone: '(503) 555-0148',
      category: 'Inventory & COGS',
      paymentTerms: 'Net 30',
      notes: 'Primary supplier for oak shelving, brackets, and crate lumber.',
      updatedAt: now,
    },
    {
      id: 'vnd-2',
      name: 'Apex Brass & Hardware Foundry',
      contactName: 'Marcus Vance',
      email: 'billing@apexbrass.example.com',
      phone: '(206) 555-0192',
      category: 'Inventory & COGS',
      paymentTerms: 'Net 15',
      notes: 'Custom fasteners, cabinet pulls, and anodized hinges.',
      updatedAt: now,
    },
    {
      id: 'vnd-3',
      name: 'Cascade Freight & Parcel',
      contactName: 'Elena Rostova',
      email: 'accounts@cascadefreight.example.com',
      phone: '(415) 555-0175',
      category: 'Shipping & Logistics',
      paymentTerms: 'Due on Receipt',
      notes: 'Regional LTL pallet shipping and local courier pickups.',
      updatedAt: now,
    },
    {
      id: 'vnd-4',
      name: 'Harborview Commercial Properties',
      contactName: 'David Chen',
      email: 'leases@harborviewprop.example.com',
      phone: '(206) 555-0114',
      category: 'Rent & Utilities',
      paymentTerms: 'Net 15',
      notes: 'Showroom & warehouse Unit 4B monthly lease.',
      updatedAt: now,
    },
    {
      id: 'vnd-5',
      name: 'CloudStack Business Systems',
      contactName: 'Support Desk',
      email: 'billing@cloudstack.example.com',
      phone: '(800) 555-0133',
      category: 'Software & Tools',
      paymentTerms: 'Due on Receipt',
      notes: 'POS, barcode scanner subscription, and payroll software.',
      updatedAt: now,
    },
  ];

  const inventory: InventoryItem[] = [
    {
      id: 'inv-1',
      sku: 'OAK-SHF-36',
      name: '36" White Oak Floating Shelf',
      category: 'Shelving',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      unitCost: 42.0,
      sellingPrice: 118.0,
      stockQty: 28,
      reorderPoint: 12,
      unit: 'pcs',
      updatedAt: now,
    },
    {
      id: 'inv-2',
      sku: 'BRS-PUL-06',
      name: '6" Brushed Brass Cabinet Pull',
      category: 'Hardware',
      vendorId: 'vnd-2',
      vendorName: 'Apex Brass & Hardware Foundry',
      unitCost: 6.5,
      sellingPrice: 22.0,
      stockQty: 9,
      reorderPoint: 25,
      unit: 'pcs',
      updatedAt: now,
    },
    {
      id: 'inv-3',
      sku: 'HNG-ANO-02',
      name: 'Soft-Close Anodized Hinge Pair',
      category: 'Hardware',
      vendorId: 'vnd-2',
      vendorName: 'Apex Brass & Hardware Foundry',
      unitCost: 11.0,
      sellingPrice: 34.0,
      stockQty: 0,
      reorderPoint: 15,
      unit: 'pairs',
      updatedAt: now,
    },
    {
      id: 'inv-4',
      sku: 'WAL-TRY-18',
      name: 'Walnut Countertop Display Tray',
      category: 'Displays',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      unitCost: 24.0,
      sellingPrice: 68.0,
      stockQty: 19,
      reorderPoint: 10,
      unit: 'pcs',
      updatedAt: now,
    },
    {
      id: 'inv-5',
      sku: 'STL-BRK-10',
      name: 'Matte Steel L-Bracket Heavy Duty',
      category: 'Hardware',
      vendorId: 'vnd-2',
      vendorName: 'Apex Brass & Hardware Foundry',
      unitCost: 8.75,
      sellingPrice: 26.0,
      stockQty: 7,
      reorderPoint: 20,
      unit: 'pcs',
      updatedAt: now,
    },
    {
      id: 'inv-6',
      sku: 'CRT-BOX-24',
      name: 'Modular Birch Storage Crate',
      category: 'Storage',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      unitCost: 19.5,
      sellingPrice: 54.0,
      stockQty: 34,
      reorderPoint: 12,
      unit: 'pcs',
      updatedAt: now,
    },
    {
      id: 'inv-7',
      sku: 'FIN-OIL-01',
      name: 'Hardwax Matte Timber Finish (1L)',
      category: 'Finishing',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      unitCost: 16.0,
      sellingPrice: 44.0,
      stockQty: 5,
      reorderPoint: 8,
      unit: 'tins',
      updatedAt: now,
    },
  ];

  const invoices: InvoiceRecord[] = [
    {
      id: 'bill-1001',
      invoiceNumber: 'EP 051',
      date: '2026-07-08',
      dueDate: '2026-07-23',
      customerName: 'Alder & Stone Architecture',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Custom oak shelving package (18 units)',
      amount: 3420.0,
      taxRate: 12,
      taxAmount: 410.4,
      total: 3830.4,
      status: 'Paid',
      paidAmount: 3830.4,
      paidDate: '2026-07-20',
      updatedAt: now,
    },
    {
      id: 'bill-1002',
      invoiceNumber: 'EP 052',
      date: '2026-07-19',
      dueDate: '2026-08-03',
      customerName: 'Bramble Cafe & Roastery',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Countertop walnut displays & brass pulls',
      amount: 2180.0,
      taxRate: 12,
      taxAmount: 261.6,
      total: 2441.6,
      status: 'Paid',
      paidAmount: 2441.6,
      paidDate: '2026-08-01',
      updatedAt: now,
    },
    {
      id: 'bill-1003',
      invoiceNumber: 'EP 053',
      date: '2026-08-05',
      dueDate: '2026-08-20',
      customerName: 'Solstice Boutique Hotel',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Suite hardware fit-out & brackets',
      amount: 4850.0,
      taxRate: 12,
      taxAmount: 582.0,
      total: 5432.0,
      status: 'Paid',
      paidAmount: 5432.0,
      paidDate: '2026-08-18',
      updatedAt: now,
    },
    {
      id: 'bill-1004',
      invoiceNumber: 'EP 054',
      date: '2026-08-22',
      dueDate: '2026-09-06',
      customerName: 'Juniper Home Interiors',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Modular storage crates & timber finish',
      amount: 2640.0,
      taxRate: 12,
      taxAmount: 316.8,
      total: 2956.8,
      status: 'Paid',
      paidAmount: 2956.8,
      paidDate: '2026-09-04',
      updatedAt: now,
    },
    {
      id: 'bill-1005',
      invoiceNumber: 'EP 055',
      date: '2026-09-09',
      dueDate: '2026-09-24',
      customerName: 'Kestrel Design Studio',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Showroom wall shelving & brass hardware',
      amount: 5120.0,
      taxRate: 12,
      taxAmount: 614.4,
      total: 5734.4,
      status: 'Paid',
      paidAmount: 5734.4,
      paidDate: '2026-09-22',
      updatedAt: now,
    },
    {
      id: 'bill-1006',
      invoiceNumber: 'EP 056',
      date: '2026-09-25',
      dueDate: '2026-10-10',
      customerName: 'Vespera Wine Bar',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Custom back-bar oak racks & installation kit',
      amount: 3190.0,
      taxRate: 12,
      taxAmount: 382.8,
      total: 3572.8,
      status: 'Overdue',
      paidAmount: 0,
      paidDate: null,
      updatedAt: now,
    },
    {
      id: 'bill-1007',
      invoiceNumber: 'EP 057',
      date: '2026-10-06',
      dueDate: '2026-10-21',
      customerName: 'Northwood General Store',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Retail display crates & brass pull restock',
      amount: 4250.0,
      taxRate: 12,
      taxAmount: 510.0,
      total: 4760.0,
      status: 'Paid',
      paidAmount: 4760.0,
      paidDate: '2026-10-19',
      updatedAt: now,
    },
    {
      id: 'bill-1008',
      invoiceNumber: 'EP 058',
      date: '2026-10-18',
      dueDate: '2026-11-02',
      customerName: 'Mercer Street Bakery',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Walnut pastry trays & floating shelves',
      amount: 2890.0,
      taxRate: 12,
      taxAmount: 346.8,
      total: 3236.8,
      status: 'Overdue',
      paidAmount: 0,
      paidDate: null,
      updatedAt: now,
    },
    {
      id: 'bill-1009',
      invoiceNumber: 'EP 059',
      date: '2026-11-03',
      dueDate: '2026-11-18',
      customerName: 'Alder & Stone Architecture',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Phase 2 office millwork hardware order',
      amount: 4680.0,
      taxRate: 12,
      taxAmount: 561.6,
      total: 5241.6,
      status: 'Paid',
      paidAmount: 5241.6,
      paidDate: '2026-11-15',
      updatedAt: now,
    },
    {
      id: 'bill-1010',
      invoiceNumber: 'EP 060',
      date: '2026-11-11',
      dueDate: '2026-11-26',
      customerName: 'Loom & Clay Collective',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      description: 'Gallery shelving brackets & birch crates',
      amount: 3150.0,
      taxRate: 12,
      taxAmount: 378.0,
      total: 3528.0,
      status: 'Partial',
      paidAmount: 1764.0,
      paidDate: '2026-11-14',
      updatedAt: now,
    },
    {
      id: 'bill-1011',
      invoiceNumber: 'EP 061',
      date: '2026-11-16',
      dueDate: '2026-12-01',
      customerName: 'Raj Packing',
      buyerAddress: 'Kalpesh Bhansali, Flat No. 53A, Behind Sonia Clinic, Ananth Nagar, Manipal, Dist Udupi - 576101',
      buyerGstin: '29AHPPL1723K1ZY',
      buyerState: 'Karnataka',
      buyerStateCode: '29',
      reverseCharge: 'No',
      placeOfSupply: 'Manipal, Udupi',
      forwardingCharges: 0,
      description: '4kg size Gusset paper bag (x5), 5kg size Gusset paper bag (x5)',
      items: [
        {
          id: 'item-61-1',
          name: '4kg size Gusset paper bag',
          hsnCode: '4819',
          unitPrice: 38.5,
          quantity: 5,
          lineTotal: 192.5,
        },
        {
          id: 'item-61-2',
          name: '5kg size Gusset paper bag',
          hsnCode: '4819',
          unitPrice: 38.5,
          quantity: 5,
          lineTotal: 192.5,
        },
      ],
      amount: 385.0,
      taxRate: 12,
      taxAmount: 46.2,
      total: 431.2,
      status: 'Pending',
      paidAmount: 0,
      paidDate: null,
      updatedAt: now,
    },
  ];

  const expenses: ExpenseRecord[] = [
    {
      id: 'exp-2001',
      expenseNumber: 'EXP-2026-201',
      date: '2026-07-02',
      vendorId: 'vnd-4',
      vendorName: 'Harborview Commercial Properties',
      category: 'Rent & Utilities',
      description: 'July warehouse & showroom lease',
      netAmount: 1850.0,
      taxAmount: 0,
      totalAmount: 1850.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2002',
      expenseNumber: 'EXP-2026-202',
      date: '2026-07-10',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      category: 'Inventory & COGS',
      description: 'White oak & walnut stock replenishment',
      netAmount: 1640.0,
      taxAmount: 139.4,
      totalAmount: 1779.4,
      paymentMethod: 'Bank Transfer',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2003',
      expenseNumber: 'EXP-2026-203',
      date: '2026-08-01',
      vendorId: 'vnd-4',
      vendorName: 'Harborview Commercial Properties',
      category: 'Rent & Utilities',
      description: 'August warehouse & showroom lease',
      netAmount: 1850.0,
      taxAmount: 0,
      totalAmount: 1850.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2004',
      expenseNumber: 'EXP-2026-204',
      date: '2026-08-12',
      vendorId: 'vnd-2',
      vendorName: 'Apex Brass & Hardware Foundry',
      category: 'Inventory & COGS',
      description: 'Brass pulls & steel bracket batch',
      netAmount: 2150.0,
      taxAmount: 182.75,
      totalAmount: 2332.75,
      paymentMethod: 'Bank Transfer',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2005',
      expenseNumber: 'EXP-2026-205',
      date: '2026-08-24',
      vendorId: 'vnd-3',
      vendorName: 'Cascade Freight & Parcel',
      category: 'Shipping & Logistics',
      description: 'August regional client deliveries',
      netAmount: 420.0,
      taxAmount: 35.7,
      totalAmount: 455.7,
      paymentMethod: 'Corporate Card',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2006',
      expenseNumber: 'EXP-2026-206',
      date: '2026-09-01',
      vendorId: 'vnd-4',
      vendorName: 'Harborview Commercial Properties',
      category: 'Rent & Utilities',
      description: 'September warehouse & showroom lease',
      netAmount: 1850.0,
      taxAmount: 0,
      totalAmount: 1850.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2007',
      expenseNumber: 'EXP-2026-207',
      date: '2026-09-14',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      category: 'Inventory & COGS',
      description: 'Birch crate lumber & hardwax oil',
      netAmount: 2290.0,
      taxAmount: 194.65,
      totalAmount: 2484.65,
      paymentMethod: 'Bank Transfer',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2008',
      expenseNumber: 'EXP-2026-208',
      date: '2026-09-20',
      vendorId: 'vnd-5',
      vendorName: 'CloudStack Business Systems',
      category: 'Software & Tools',
      description: 'Q3 POS, barcode & payroll suite',
      netAmount: 295.0,
      taxAmount: 25.08,
      totalAmount: 320.08,
      paymentMethod: 'Corporate Card',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2009',
      expenseNumber: 'EXP-2026-209',
      date: '2026-10-01',
      vendorId: 'vnd-4',
      vendorName: 'Harborview Commercial Properties',
      category: 'Rent & Utilities',
      description: 'October warehouse & showroom lease',
      netAmount: 1850.0,
      taxAmount: 0,
      totalAmount: 1850.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2010',
      expenseNumber: 'EXP-2026-210',
      date: '2026-10-11',
      vendorId: 'vnd-2',
      vendorName: 'Apex Brass & Hardware Foundry',
      category: 'Inventory & COGS',
      description: 'Cabinet hardware & hinge restock',
      netAmount: 1940.0,
      taxAmount: 164.9,
      totalAmount: 2104.9,
      paymentMethod: 'Bank Transfer',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2011',
      expenseNumber: 'EXP-2026-211',
      date: '2026-10-22',
      vendorId: 'vnd-3',
      vendorName: 'Cascade Freight & Parcel',
      category: 'Shipping & Logistics',
      description: 'October pallet shipping & packaging',
      netAmount: 510.0,
      taxAmount: 43.35,
      totalAmount: 553.35,
      paymentMethod: 'Corporate Card',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2012',
      expenseNumber: 'EXP-2026-212',
      date: '2026-11-01',
      vendorId: 'vnd-4',
      vendorName: 'Harborview Commercial Properties',
      category: 'Rent & Utilities',
      description: 'November warehouse & showroom lease',
      netAmount: 1850.0,
      taxAmount: 0,
      totalAmount: 1850.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2013',
      expenseNumber: 'EXP-2026-213',
      date: '2026-11-06',
      vendorId: 'vnd-1',
      vendorName: 'Pacific Mill & Timber Supply',
      category: 'Inventory & COGS',
      description: 'November white oak shelf blanks',
      netAmount: 2480.0,
      taxAmount: 210.8,
      totalAmount: 2690.8,
      paymentMethod: 'Bank Transfer',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2014',
      expenseNumber: 'EXP-2026-214',
      date: '2026-11-12',
      vendorId: 'vnd-5',
      vendorName: 'CloudStack Business Systems',
      category: 'Marketing',
      description: 'Holiday trade catalog print & digital ads',
      netAmount: 640.0,
      taxAmount: 54.4,
      totalAmount: 694.4,
      paymentMethod: 'Corporate Card',
      taxDeductible: true,
      updatedAt: now,
    },
    {
      id: 'exp-2015',
      expenseNumber: 'EXP-2026-215',
      date: '2026-11-15',
      vendorId: 'vnd-3',
      vendorName: 'Cascade Freight & Parcel',
      category: 'Payroll & Contractors',
      description: 'Part-time warehouse assembly contractor',
      netAmount: 1450.0,
      taxAmount: 0,
      totalAmount: 1450.0,
      paymentMethod: 'ACH',
      taxDeductible: true,
      updatedAt: now,
    },
  ];

  const settings: BusinessSettings = {
    businessName: 'ECO PACKAGING',
    businessAddress: 'Near Vijaya Bank, Badanidiyoor, Kemmannu, Udupi - 576115',
    businessPhone: '+91-7892028710',
    businessEmail: 'ecopackaging3@gmail.com',
    companyLogoDataUrl: null,
    gstin: '29BURPP9071Q1Z7',
    stateName: 'Karnataka',
    stateCode: '29',
    uan: 'KR26A0005487',
    bankName: 'VIJAYA BANK, BADANIDIYOOR',
    bankAccountNo: '101601013000003',
    bankIfsc: 'VIJB0001016',
    invoiceTitle: 'Tax Invoice',
    termsConditions:
      '1. Payment terms 100% at the time of dispatch.\n2. Subject to Udupi Jurisdiction only.\n3. Interest @18% p.a. will be charged if the bill is not paid within due date.\n4. No claims will be entertained unless notified within 15 days from the receipt of material.',
    declarationText:
      'I/We certify that our registration certificate under the GST Act, 2017 is in force on the date on which the supply of goods specified in this Tax Invoice is made by me/us & the transaction of supply covered by this Tax Invoice has been effected by me/us & it shall be accounted for in the turnover of supplies while filing of the return & the due tax if any payable on supplies has been paid or shall be paid.',
    signatoryLabel: 'Authorised signatory',
    customerSealLabel: "Customer's Seal & Signature",
    invoiceFormatting: {
      fontFamily: 'helvetica',
      fontSize: 'standard',
      companyNameBold: true,
      companyNameItalic: true,
      companyNameUppercase: true,
      companyNameColor: '#000000',
      headingUppercase: false,
      termsBold: false,
      termsItalic: false,
      textAlign: 'left',
    },
    defaultTaxRate: 12,
    currency: 'INR',
    linkedSpreadsheetId: null,
    linkedSpreadsheetTitle: null,
    lastGoogleSyncAt: null,
  };

  return {
    invoices,
    expenses,
    inventory,
    vendors,
    customers,
    settings,
    revision: 1,
  };
}

function loadState(dataDir = DEFAULT_DATA_DIR): LedgerState {
  const dataFile = path.join(dataDir, 'accounting-ledger.json');
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (fs.existsSync(dataFile)) {
      const raw = fs.readFileSync(dataFile, 'utf-8');
      const parsed = JSON.parse(raw) as LedgerState;
      if (parsed && Array.isArray(parsed.invoices) && Array.isArray(parsed.expenses)) {
        let dirty = false;
        if (parsed.settings) {
          if (parsed.settings.currency !== 'INR') {
            parsed.settings.currency = 'INR';
            dirty = true;
          }
          if (!parsed.settings.gstin) {
            parsed.settings.businessName = 'ECO PACKAGING';
            parsed.settings.businessAddress =
              'Near Vijaya Bank, Badanidiyoor, Kemmannu, Udupi - 576115';
            parsed.settings.businessPhone = '+91-7892028710';
            parsed.settings.businessEmail = 'ecopackaging3@gmail.com';
            parsed.settings.gstin = '29BURPP9071Q1Z7';
            parsed.settings.stateName = 'Karnataka';
            parsed.settings.stateCode = '29';
            parsed.settings.uan = 'KR26A0005487';
            parsed.settings.bankName = 'VIJAYA BANK, BADANIDIYOOR';
            parsed.settings.bankAccountNo = '101601013000003';
            parsed.settings.bankIfsc = 'VIJB0001016';
            parsed.settings.defaultTaxRate = 12;
            dirty = true;
          }
        }
        // Migrate legacy INV-2026-101..111 numbers to EP 051..061 format
        for (const inv of parsed.invoices) {
          const legacy = inv.invoiceNumber.match(/^INV-2026-(\d+)$/);
          if (legacy && legacy[1]) {
            const seq = Math.max(1, Number(legacy[1]) - 50);
            inv.invoiceNumber = `EP ${String(seq).padStart(3, '0')}`;
            dirty = true;
          }
        }
        // Seed customers directory if missing on existing persisted state
        if (!Array.isArray(parsed.customers)) {
          const nowIso = new Date().toISOString();
          const seeded = createInitialCustomers(nowIso);
          const knownNames = new Set(seeded.map((c) => c.name.toLowerCase()));
          for (const inv of parsed.invoices) {
            const cname = inv.customerName?.trim();
            if (cname && !knownNames.has(cname.toLowerCase())) {
              knownNames.add(cname.toLowerCase());
              seeded.push({
                id: `cust-${crypto.randomUUID().slice(0, 6)}`,
                name: cname,
                contactName: '',
                email: '',
                phone: '',
                address: inv.buyerAddress || '',
                gstin: inv.buyerGstin || '',
                state: inv.buyerState || 'Karnataka',
                stateCode: inv.buyerStateCode || '29',
                paymentTerms: 'Net 15',
                notes: '',
                updatedAt: nowIso,
              });
            }
          }
          parsed.customers = seeded;
          dirty = true;
        }
        if (parsed.settings) {
          const cleanEmails = sanitizeAuthorizedEmails(parsed.settings.authorizedEmails);
          const prevEmails = Array.isArray(parsed.settings.authorizedEmails)
            ? parsed.settings.authorizedEmails
            : [];
          if (
            cleanEmails.length !== prevEmails.length ||
            cleanEmails.some((e, i) => e !== prevEmails[i])
          ) {
            parsed.settings.authorizedEmails = cleanEmails;
            dirty = true;
          }
        }
        if (dirty) {
          saveState(parsed, dataDir);
        }
        return parsed;
      }
    }
  } catch (err) {
    console.error('Failed to read persisted ledger state, falling back to seed:', err);
  }
  const seed = createInitialSeedState();
  saveState(seed, dataDir);
  return seed;
}

function saveState(state: LedgerState, dataDir = DEFAULT_DATA_DIR): void {
  const dataFile = path.join(dataDir, 'accounting-ledger.json');
  try {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    fs.writeFileSync(dataFile, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save ledger state:', err);
  }
}

export interface ServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  distDir?: string;
  isProduction?: boolean;
  allowPortFallback?: boolean;
}

export async function startServer(options: ServerOptions = {}) {
  const port = options.port ?? DEFAULT_PORT;
  let boundPort = port;
  const host = options.host ?? '0.0.0.0';
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : DEFAULT_DATA_DIR;
  const distDir = options.distDir
    ? path.resolve(options.distDir)
    : process.env.LEDGER_DIST_DIR
      ? path.resolve(process.env.LEDGER_DIST_DIR)
      : path.resolve(process.cwd(), 'dist');
  const releaseDir = path.resolve(process.cwd(), 'release');
  const isProduction = options.isProduction ?? process.env.NODE_ENV === 'production';

  const app = express();
  app.use(express.json({ limit: '10mb' }));

  const state = loadState(dataDir);
  const persistState = (nextState: LedgerState) => saveState(nextState, dataDir);
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  const clients = new Map<WebSocket, ConnectedDevice>();
  const clientEmails = new Map<WebSocket, string>();

  server.on('upgrade', (req, socket, head) => {
    void (async () => {
      try {
        const parsedUrl = new URL(
          req.url || '/',
          `http://${req.headers.host || 'localhost'}`
        );
        if (parsedUrl.pathname !== '/ws') {
          return;
        }
        const token =
          parsedUrl.searchParams.get('token') ||
          extractBearerToken(req.headers.authorization);
        const authResult = await verifyOwnerFirebaseToken(
          token,
          state.settings.authorizedEmails || []
        );
        if (!authResult.ok) {
          socket.write(
            `HTTP/1.1 ${authResult.status} ${
              authResult.status === 403 ? 'Forbidden' : 'Unauthorized'
            }\r\nConnection: close\r\n\r\n`
          );
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          clientEmails.set(ws, authResult.email);
          wss.emit('connection', ws, req);
        });
      } catch {
        socket.destroy();
      }
    })();
  });

  function getDevicesList(): ConnectedDevice[] {
    return Array.from(clients.values());
  }

  function broadcast(message: WsServerMessage) {
    const payload = JSON.stringify(message);
    for (const ws of clients.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const deviceParam = url.searchParams.get('device');
    const deviceType: 'desktop' | 'mobile' = deviceParam === 'mobile' ? 'mobile' : 'desktop';
    const clientId = url.searchParams.get('clientId') || crypto.randomUUID();

    clients.set(ws, {
      clientId,
      deviceType,
      connectedAt: new Date().toISOString(),
    });

    const initialMsg: WsServerMessage = {
      type: 'sync:state',
      state,
      devices: getDevicesList(),
    };
    ws.send(JSON.stringify(initialMsg));
    broadcast({ type: 'presence:update', devices: getDevicesList() });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string; device?: 'desktop' | 'mobile' };
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        } else if (msg.type === 'presence:device' && (msg.device === 'desktop' || msg.device === 'mobile')) {
          const existing = clients.get(ws);
          if (existing) {
            existing.deviceType = msg.device;
            broadcast({ type: 'presence:update', devices: getDevicesList() });
          }
        }
      } catch {
        // Ignore malformed ws messages
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      clientEmails.delete(ws);
      broadcast({ type: 'presence:update', devices: getDevicesList() });
    });
  });

  // REST API endpoints (server-authoritative source of truth)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Loopback-only, embedded-desktop-only system-browser OAuth handoff
  const desktopAuthSessions = new Map<
    string,
    {
      status: 'pending' | 'ready';
      expiresAt: number;
      googleIdToken?: string;
      accessToken?: string;
    }
  >();

  const pruneDesktopAuthSessions = () => {
    const now = Date.now();
    for (const [key, value] of desktopAuthSessions.entries()) {
      if (now > value.expiresAt) {
        desktopAuthSessions.delete(key);
      }
    }
  };

  const isLoopbackClient = (req: express.Request): boolean => {
    const remote = req.socket.remoteAddress || '';
    return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  };

  app.post('/desktop-auth/start', (req, res) => {
    if (process.env.LEDGER_EMBEDDED !== 'true' || !isLoopbackClient(req)) {
      res.status(403).json({ error: 'Desktop auth handoff is only available locally in the desktop app.' });
      return;
    }
    pruneDesktopAuthSessions();
    const nonce = crypto.randomBytes(24).toString('hex');
    desktopAuthSessions.set(nonce, {
      status: 'pending',
      expiresAt: Date.now() + 3 * 60 * 1000,
    });
    res.json({
      nonce,
      authUrl: `http://localhost:${boundPort}/?desktopAuthNonce=${nonce}`,
    });
  });

  app.get('/desktop-auth/status', (req, res) => {
    if (process.env.LEDGER_EMBEDDED !== 'true' || !isLoopbackClient(req)) {
      res.status(403).json({ error: 'Desktop auth handoff is only available locally in the desktop app.' });
      return;
    }
    pruneDesktopAuthSessions();
    const nonce = typeof req.query.nonce === 'string' ? req.query.nonce : '';
    const session = desktopAuthSessions.get(nonce);
    if (!session) {
      res.json({ status: 'expired' });
      return;
    }
    if (session.status !== 'ready') {
      res.json({ status: 'pending' });
      return;
    }
    desktopAuthSessions.delete(nonce);
    res.json({
      status: 'ready',
      googleIdToken: session.googleIdToken || null,
      accessToken: session.accessToken || null,
    });
  });

  app.post('/desktop-auth/complete', async (req, res) => {
    if (process.env.LEDGER_EMBEDDED !== 'true' || !isLoopbackClient(req)) {
      res.status(403).json({ error: 'Desktop auth handoff is only available locally in the desktop app.' });
      return;
    }
    pruneDesktopAuthSessions();
    const bearer = extractBearerToken(req.headers.authorization);
    const authResult = await verifyOwnerFirebaseToken(
      bearer,
      state.settings.authorizedEmails || [],
      true
    );
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }

    const body = req.body as {
      nonce?: unknown;
      googleIdToken?: unknown;
      accessToken?: unknown;
    };
    const nonce = typeof body.nonce === 'string' ? body.nonce : '';
    const googleIdToken =
      typeof body.googleIdToken === 'string' && body.googleIdToken.length > 0
        ? body.googleIdToken
        : undefined;
    const accessToken =
      typeof body.accessToken === 'string' && body.accessToken.length > 0
        ? body.accessToken
        : undefined;

    const session = desktopAuthSessions.get(nonce);
    if (!session || session.status !== 'pending') {
      res.status(400).json({ error: 'Desktop sign-in session expired or already used.' });
      return;
    }
    if (!googleIdToken && !accessToken) {
      res.status(400).json({ error: 'Missing Google sign-in credentials.' });
      return;
    }

    desktopAuthSessions.set(nonce, {
      status: 'ready',
      expiresAt: session.expiresAt,
      googleIdToken,
      accessToken,
    });
    res.json({ ok: true });
  });

  app.use('/api', async (req, res, next) => {
    const token = extractBearerToken(req.headers.authorization);
    const authResult = await verifyOwnerFirebaseToken(
      token,
      state.settings.authorizedEmails || []
    );
    if (!authResult.ok) {
      res.status(authResult.status).json({ error: authResult.error });
      return;
    }
    res.locals.ownerEmail = authResult.email;
    res.locals.ownerUid = authResult.uid;
    res.locals.isPrimaryOwner = authResult.isPrimaryOwner;
    next();
  });

  app.get('/api/auth/session', (_req, res) => {
    res.json({
      authorized: true,
      email: res.locals.ownerEmail as string,
      isPrimaryOwner: Boolean(res.locals.isPrimaryOwner),
      primaryOwnerEmail: ALLOWED_OWNER_EMAIL,
    });
  });

  // Authorized email access management (Primary Owner only for mutations)
  app.get('/api/access/emails', (_req, res) => {
    res.json({
      primaryOwnerEmail: ALLOWED_OWNER_EMAIL,
      authorizedEmails: sanitizeAuthorizedEmails(state.settings.authorizedEmails),
      isPrimaryOwner: Boolean(res.locals.isPrimaryOwner),
    });
  });

  app.post('/api/access/emails', (req, res) => {
    if (!res.locals.isPrimaryOwner) {
      res.status(403).json({ error: 'Only the primary owner can grant access.' });
      return;
    }
    const rawEmail = (req.body as { email?: unknown } | null)?.email;
    const email = normalizeEmail(rawEmail);
    if (!email || !EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Please enter a valid Google email address.' });
      return;
    }
    if (email === ALLOWED_OWNER_EMAIL) {
      res.status(400).json({ error: 'Primary owner already has permanent access.' });
      return;
    }

    const current = sanitizeAuthorizedEmails(state.settings.authorizedEmails);
    if (current.includes(email)) {
      res.status(400).json({ error: 'This email address already has access.' });
      return;
    }

    const nextEmails = sanitizeAuthorizedEmails([...current, email]);
    state.settings = { ...state.settings, authorizedEmails: nextEmails };
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'settings:update', settings: state.settings, revision: state.revision });
    res.json({
      primaryOwnerEmail: ALLOWED_OWNER_EMAIL,
      authorizedEmails: nextEmails,
      revision: state.revision,
    });
  });

  app.delete('/api/access/emails/:email', (req, res) => {
    if (!res.locals.isPrimaryOwner) {
      res.status(403).json({ error: 'Only the primary owner can revoke access.' });
      return;
    }
    let decoded = '';
    try {
      decoded = decodeURIComponent(req.params.email || '');
    } catch {
      decoded = req.params.email || '';
    }
    const targetEmail = normalizeEmail(decoded);
    if (!targetEmail || targetEmail === ALLOWED_OWNER_EMAIL) {
      res.status(400).json({ error: 'Primary owner access cannot be removed.' });
      return;
    }

    const current = sanitizeAuthorizedEmails(state.settings.authorizedEmails);
    const nextEmails = current.filter((item) => item !== targetEmail);
    if (nextEmails.length !== current.length) {
      state.settings = { ...state.settings, authorizedEmails: nextEmails };
      state.revision += 1;
      persistState(state);

      // Immediately close any active WebSocket connections belonging to the revoked email
      for (const [ws, socketEmail] of clientEmails.entries()) {
        if (socketEmail === targetEmail) {
          try {
            ws.close(4003, 'Access revoked by primary owner');
          } catch {
            // Ignore close errors
          }
        }
      }

      broadcast({ type: 'settings:update', settings: state.settings, revision: state.revision });
    }

    res.json({
      primaryOwnerEmail: ALLOWED_OWNER_EMAIL,
      authorizedEmails: nextEmails,
      revision: state.revision,
    });
  });

  app.get('/api/ledger', (_req, res) => {
    res.json({ state, devices: getDevicesList() });
  });

  // Invoices
  app.post('/api/invoices', (req, res) => {
    const body = req.body as InvoiceRecord;
    const id = body.id || `bill-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const record: InvoiceRecord = { ...body, id, updatedAt: nowIso };
    const idx = state.invoices.findIndex((i) => i.id === id);
    if (idx >= 0) {
      state.invoices[idx] = record;
    } else {
      state.invoices.unshift(record);
    }
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'invoice:upsert', invoice: record, revision: state.revision });
    res.json({ invoice: record, revision: state.revision });
  });

  app.delete('/api/invoices/:id', (req, res) => {
    const { id } = req.params;
    const before = state.invoices.length;
    state.invoices = state.invoices.filter((i) => i.id !== id);
    if (state.invoices.length !== before) {
      state.revision += 1;
      persistState(state);
      broadcast({ type: 'invoice:delete', id, revision: state.revision });
    }
    res.json({ ok: true, revision: state.revision });
  });

  // Expenses
  app.post('/api/expenses', (req, res) => {
    const body = req.body as ExpenseRecord;
    const id = body.id || `exp-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const record: ExpenseRecord = { ...body, id, updatedAt: nowIso };
    const idx = state.expenses.findIndex((e) => e.id === id);
    if (idx >= 0) {
      state.expenses[idx] = record;
    } else {
      state.expenses.unshift(record);
    }
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'expense:upsert', expense: record, revision: state.revision });
    res.json({ expense: record, revision: state.revision });
  });

  app.delete('/api/expenses/:id', (req, res) => {
    const { id } = req.params;
    const before = state.expenses.length;
    state.expenses = state.expenses.filter((e) => e.id !== id);
    if (state.expenses.length !== before) {
      state.revision += 1;
      persistState(state);
      broadcast({ type: 'expense:delete', id, revision: state.revision });
    }
    res.json({ ok: true, revision: state.revision });
  });

  // Inventory
  app.post('/api/inventory', (req, res) => {
    const body = req.body as InventoryItem;
    const id = body.id || `inv-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const record: InventoryItem = { ...body, id, updatedAt: nowIso };
    const idx = state.inventory.findIndex((i) => i.id === id);
    if (idx >= 0) {
      state.inventory[idx] = record;
    } else {
      state.inventory.unshift(record);
    }
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'inventory:upsert', item: record, revision: state.revision });
    res.json({ item: record, revision: state.revision });
  });

  app.delete('/api/inventory/:id', (req, res) => {
    const { id } = req.params;
    const before = state.inventory.length;
    state.inventory = state.inventory.filter((i) => i.id !== id);
    if (state.inventory.length !== before) {
      state.revision += 1;
      persistState(state);
      broadcast({ type: 'inventory:delete', id, revision: state.revision });
    }
    res.json({ ok: true, revision: state.revision });
  });

  // Vendors
  app.post('/api/vendors', (req, res) => {
    const body = req.body as VendorRecord;
    const id = body.id || `vnd-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const record: VendorRecord = { ...body, id, updatedAt: nowIso };
    const idx = state.vendors.findIndex((v) => v.id === id);
    if (idx >= 0) {
      state.vendors[idx] = record;
    } else {
      state.vendors.unshift(record);
    }
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'vendor:upsert', vendor: record, revision: state.revision });
    res.json({ vendor: record, revision: state.revision });
  });

  app.delete('/api/vendors/:id', (req, res) => {
    const { id } = req.params;
    const before = state.vendors.length;
    state.vendors = state.vendors.filter((v) => v.id !== id);
    if (state.vendors.length !== before) {
      state.revision += 1;
      persistState(state);
      broadcast({ type: 'vendor:delete', id, revision: state.revision });
    }
    res.json({ ok: true, revision: state.revision });
  });

  // Customers
  app.post('/api/customers', (req, res) => {
    const body = req.body as CustomerRecord;
    const id = body.id || `cust-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const record: CustomerRecord = { ...body, id, updatedAt: nowIso };
    const idx = state.customers.findIndex((c) => c.id === id);
    if (idx >= 0) {
      state.customers[idx] = record;
    } else {
      state.customers.unshift(record);
    }
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'customer:upsert', customer: record, revision: state.revision });
    res.json({ customer: record, revision: state.revision });
  });

  app.delete('/api/customers/:id', (req, res) => {
    const { id } = req.params;
    const before = state.customers.length;
    state.customers = state.customers.filter((c) => c.id !== id);
    if (state.customers.length !== before) {
      state.revision += 1;
      persistState(state);
      broadcast({ type: 'customer:delete', id, revision: state.revision });
    }
    res.json({ ok: true, revision: state.revision });
  });

  // Settings (preserve access allowlist — managed strictly via /api/access/emails)
  app.put('/api/settings', (req, res) => {
    const { authorizedEmails: _ignored, ...safeBody } = (req.body || {}) as Partial<BusinessSettings>;
    state.settings = {
      ...state.settings,
      ...safeBody,
      authorizedEmails: sanitizeAuthorizedEmails(state.settings.authorizedEmails),
    };
    state.revision += 1;
    persistState(state);
    broadcast({ type: 'settings:update', settings: state.settings, revision: state.revision });
    res.json({ settings: state.settings, revision: state.revision });
  });

  const isPlainRecord = (val: unknown): val is Record<string, unknown> =>
    Boolean(val && typeof val === 'object' && !Array.isArray(val));

  const isRecordArray = (val: unknown): val is Record<string, unknown>[] =>
    Array.isArray(val) && val.every((item) => isPlainRecord(item));

  const applyLedgerSnapshot = (
    rawBody: unknown,
    requireCoreCollections: boolean,
    allowAccessListRestore = false
  ): { ok: true } | { ok: false; error: string } => {
    if (!isPlainRecord(rawBody)) {
      return { ok: false, error: 'Backup payload must be a JSON object.' };
    }

    const candidate = isPlainRecord(rawBody.state) ? rawBody.state : rawBody;
    const hasAnyKey =
      'invoices' in candidate ||
      'expenses' in candidate ||
      'inventory' in candidate ||
      'vendors' in candidate ||
      'customers' in candidate ||
      'settings' in candidate;

    if (!hasAnyKey) {
      return { ok: false, error: 'Backup payload does not contain ledger data.' };
    }

    if (requireCoreCollections) {
      if (!isRecordArray(candidate.invoices) || !isRecordArray(candidate.expenses)) {
        return {
          ok: false,
          error: 'Backup file must include valid invoices and expenses arrays.',
        };
      }
    }

    if ('invoices' in candidate && candidate.invoices !== undefined && !isRecordArray(candidate.invoices)) {
      return { ok: false, error: 'Invalid invoices collection in payload.' };
    }
    if ('expenses' in candidate && candidate.expenses !== undefined && !isRecordArray(candidate.expenses)) {
      return { ok: false, error: 'Invalid expenses collection in payload.' };
    }
    if ('inventory' in candidate && candidate.inventory !== undefined && !isRecordArray(candidate.inventory)) {
      return { ok: false, error: 'Invalid inventory collection in payload.' };
    }
    if ('vendors' in candidate && candidate.vendors !== undefined && !isRecordArray(candidate.vendors)) {
      return { ok: false, error: 'Invalid vendors collection in payload.' };
    }
    if ('customers' in candidate && candidate.customers !== undefined && !isRecordArray(candidate.customers)) {
      return { ok: false, error: 'Invalid customers collection in payload.' };
    }
    if ('settings' in candidate && candidate.settings !== undefined && !isPlainRecord(candidate.settings)) {
      return { ok: false, error: 'Invalid settings object in payload.' };
    }

    if (Array.isArray(candidate.invoices)) {
      state.invoices = candidate.invoices as unknown as InvoiceRecord[];
    }
    if (Array.isArray(candidate.expenses)) {
      state.expenses = candidate.expenses as unknown as ExpenseRecord[];
    }
    if (Array.isArray(candidate.inventory)) {
      state.inventory = candidate.inventory as unknown as InventoryItem[];
    }
    if (Array.isArray(candidate.vendors)) {
      state.vendors = candidate.vendors as unknown as VendorRecord[];
    }
    if (Array.isArray(candidate.customers)) {
      state.customers = candidate.customers as unknown as CustomerRecord[];
    }
    if (isPlainRecord(candidate.settings)) {
      const existingEmails = sanitizeAuthorizedEmails(state.settings.authorizedEmails);
      const { authorizedEmails: incomingEmails, ...safeSettings } =
        candidate.settings as Partial<BusinessSettings>;
      state.settings = {
        ...state.settings,
        ...safeSettings,
        authorizedEmails: allowAccessListRestore
          ? sanitizeAuthorizedEmails(incomingEmails ?? existingEmails)
          : existingEmails,
      };
    }

    state.revision += 1;
    persistState(state);
    broadcast({ type: 'sync:state', state, devices: getDevicesList() });
    return { ok: true };
  };

  // Bulk import / sync replace (e.g. pulling from Google Sheets)
  app.post('/api/ledger/import', (req, res) => {
    const result = applyLedgerSnapshot(req.body, false, false);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ state, revision: state.revision });
  });

  // Portable full JSON backup export (no OAuth secrets)
  app.get('/api/ledger/backup', (_req, res) => {
    res.json({
      exportedAt: new Date().toISOString(),
      app: 'LedgerSheet',
      version: 1,
      state,
    });
  });

  // Validated full JSON backup restore (only primary owner may overwrite access allowlist)
  app.post('/api/ledger/restore', (req, res) => {
    const result = applyLedgerSnapshot(
      req.body,
      true,
      Boolean(res.locals.isPrimaryOwner)
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ state, revision: state.revision });
  });

  // LAN discovery & embedded desktop host details (authenticated)
  app.get('/api/network-info', (_req, res) => {
    const interfaces = os.networkInterfaces();
    const lanIps = new Set<string>();
    for (const entries of Object.values(interfaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.family === 'IPv4' && !entry.internal && entry.address) {
          lanIps.add(entry.address);
        }
      }
    }
    const lanUrls = Array.from(lanIps).map((ip) => `http://${ip}:${boundPort}`);
    res.json({
      port: boundPort,
      dataDir,
      lanUrls,
      isDesktopEmbedded: process.env.LEDGER_EMBEDDED === 'true',
    });
  });

  // Windows desktop installer artifacts listing (authenticated)
  app.get('/api/desktop/builds', (_req, res) => {
    try {
      if (!fs.existsSync(releaseDir)) {
        res.json({ builds: [] });
        return;
      }
      const entries = fs.readdirSync(releaseDir, { withFileTypes: true });
      const builds = entries
        .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
        .map((entry) => {
          const fullPath = path.join(releaseDir, entry.name);
          const stats = fs.statSync(fullPath);
          const isPortable = /portable/i.test(entry.name);
          return {
            filename: entry.name,
            label: isPortable
              ? 'LedgerSheet Portable (.exe)'
              : 'LedgerSheet Windows Installer (.exe)',
            sizeBytes: stats.size,
            downloadUrl: `/downloads/${encodeURIComponent(entry.name)}`,
          };
        });
      res.json({ builds });
    } catch {
      res.json({ builds: [] });
    }
  });

  // Confined static download route for Windows desktop installers
  app.get('/downloads/:filename', (req, res) => {
    const requested = req.params.filename || '';
    if (
      !requested ||
      requested !== path.basename(requested) ||
      !requested.toLowerCase().endsWith('.exe')
    ) {
      res.status(400).json({ error: 'Invalid build filename.' });
      return;
    }
    const resolvedPath = path.resolve(releaseDir, requested);
    if (!resolvedPath.startsWith(releaseDir + path.sep) || !fs.existsSync(resolvedPath)) {
      res.status(404).json({ error: 'Build artifact not found.' });
      return;
    }
    res.download(resolvedPath, requested);
  });

  // Vite middleware in development, static dist in production
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: !disableHmr,
        ws: { server, path: '/vite-hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const actualPort = await new Promise<number>((resolve, reject) => {
    const tryListen = (targetPort: number, canRetry: boolean) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.removeListener('listening', onListening);
        if (err.code === 'EADDRINUSE' && canRetry) {
          tryListen(0, false);
        } else {
          reject(err);
        }
      };
      const onListening = () => {
        server.removeListener('error', onError);
        const addr = server.address();
        const resolvedPort = typeof addr === 'object' && addr ? addr.port : targetPort;
        boundPort = resolvedPort;
        console.log(`LedgerSheet server running on http://${host}:${resolvedPort}`);
        resolve(resolvedPort);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(targetPort, host);
    };
    tryListen(port, Boolean(options.allowPortFallback));
  });

  return { app, server, wss, port: actualPort };
}

if (process.env.LEDGER_EMBEDDED !== 'true') {
  startServer().catch((err) => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
