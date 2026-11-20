import { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  Bold,
  Check,
  ImagePlus,
  Italic,
  Leaf,
  ListOrdered,
  RotateCcw,
  Save,
  Trash2,
  Type,
} from 'lucide-react';
import type {
  BusinessSettings,
  InvoiceTextFormatting,
} from '../types/accounting';

interface SettingsViewProps {
  settings: BusinessSettings;
  onUpdateSettings: (patch: Partial<BusinessSettings>) => Promise<unknown>;
}

const DEFAULT_TERMS =
  '1. Payment terms 100% at the time of dispatch.\n2. Subject to Udupi Jurisdiction only.\n3. Interest @18% p.a. will be charged if the bill is not paid within due date.\n4. No claims will be entertained unless notified within 15 days from the receipt of material.';

const DEFAULT_DECLARATION =
  'I/We certify that our registration certificate under the GST Act, 2017 is in force on the date on which the supply of goods specified in this Tax Invoice is made by me/us & the transaction of supply covered by this Tax Invoice has been effected by me/us & it shall be accounted for in the turnover of supplies while filing of the return & the due tax if any payable on supplies has been paid or shall be paid.';

const DEFAULT_FORMATTING: InvoiceTextFormatting = {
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
};

const COLOR_SWATCHES = ['#000000', '#0f766e', '#15803d', '#1e3a8a', '#7c2d12'];

function convertImageFileToPngDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const maxDim = 800;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function transformTextCase(
  text: string,
  mode: 'upper' | 'lower' | 'title' | 'numbered' | 'clean'
): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  if (mode === 'title') {
    return text.replace(/\b\w+/g, (w) => w[0].toUpperCase() + w.slice(1).toLowerCase());
  }
  if (mode === 'numbered') {
    return lines
      .map((line, i) => `${i + 1}. ${line.replace(/^\d+[.)]\s*/, '')}`)
      .join('\n');
  }
  return lines.join('\n');
}

export function SettingsView({ settings, onUpdateSettings }: SettingsViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [businessName, setBusinessName] = useState(settings.businessName || 'ECO PACKAGING');
  const [businessAddress, setBusinessAddress] = useState(
    settings.businessAddress || 'Near Vijaya Bank, Badanidiyoor, Kemmannu, Udupi - 576115'
  );
  const [businessPhone, setBusinessPhone] = useState(settings.businessPhone || '+91-7892028710');
  const [businessEmail, setBusinessEmail] = useState(
    settings.businessEmail || 'ecopackaging3@gmail.com'
  );
  const [companyLogoDataUrl, setCompanyLogoDataUrl] = useState<string | null>(
    settings.companyLogoDataUrl || null
  );
  const [gstin, setGstin] = useState(settings.gstin || '29BURPP9071Q1Z7');
  const [stateName, setStateName] = useState(settings.stateName || 'Karnataka');
  const [stateCode, setStateCode] = useState(settings.stateCode || '29');
  const [uan, setUan] = useState(settings.uan || 'KR26A0005487');
  const [defaultTaxRate, setDefaultTaxRate] = useState(String(settings.defaultTaxRate ?? 12));

  const initialBankRaw = settings.bankName || 'VIJAYA BANK, BADANIDIYOOR';
  const initialCommaIdx = initialBankRaw.indexOf(',');
  const [bankName, setBankName] = useState(
    settings.bankBranch
      ? initialBankRaw
      : initialCommaIdx !== -1
        ? initialBankRaw.slice(0, initialCommaIdx).trim()
        : initialBankRaw
  );
  const [bankBranch, setBankBranch] = useState(
    settings.bankBranch ??
      (initialCommaIdx !== -1 ? initialBankRaw.slice(initialCommaIdx + 1).trim() : '')
  );
  const [bankAccountNo, setBankAccountNo] = useState(
    settings.bankAccountNo || '101601013000003'
  );
  const [bankIfsc, setBankIfsc] = useState(settings.bankIfsc || 'VIJB0001016');

  const [invoiceTitle, setInvoiceTitle] = useState(settings.invoiceTitle || 'Tax Invoice');
  const [termsConditions, setTermsConditions] = useState(
    settings.termsConditions || DEFAULT_TERMS
  );
  const [declarationText, setDeclarationText] = useState(
    settings.declarationText || DEFAULT_DECLARATION
  );
  const [signatoryLabel, setSignatoryLabel] = useState(
    settings.signatoryLabel || 'Authorised signatory'
  );
  const [customerSealLabel, setCustomerSealLabel] = useState(
    settings.customerSealLabel || "Customer's Seal & Signature"
  );

  const [fmt, setFmt] = useState<InvoiceTextFormatting>({
    ...DEFAULT_FORMATTING,
    ...(settings.invoiceFormatting || {}),
  });

  const [logoError, setLogoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setBusinessName(settings.businessName || 'ECO PACKAGING');
    setBusinessAddress(
      settings.businessAddress || 'Near Vijaya Bank, Badanidiyoor, Kemmannu, Udupi - 576115'
    );
    setBusinessPhone(settings.businessPhone || '+91-7892028710');
    setBusinessEmail(settings.businessEmail || 'ecopackaging3@gmail.com');
    setCompanyLogoDataUrl(settings.companyLogoDataUrl || null);
    setGstin(settings.gstin || '29BURPP9071Q1Z7');
    setStateName(settings.stateName || 'Karnataka');
    setStateCode(settings.stateCode || '29');
    setUan(settings.uan || 'KR26A0005487');
    setDefaultTaxRate(String(settings.defaultTaxRate ?? 12));
    const syncBankRaw = settings.bankName || 'VIJAYA BANK, BADANIDIYOOR';
    const syncCommaIdx = syncBankRaw.indexOf(',');
    setBankName(
      settings.bankBranch
        ? syncBankRaw
        : syncCommaIdx !== -1
          ? syncBankRaw.slice(0, syncCommaIdx).trim()
          : syncBankRaw
    );
    setBankBranch(
      settings.bankBranch ??
        (syncCommaIdx !== -1 ? syncBankRaw.slice(syncCommaIdx + 1).trim() : '')
    );
    setBankAccountNo(settings.bankAccountNo || '101601013000003');
    setBankIfsc(settings.bankIfsc || 'VIJB0001016');
    setInvoiceTitle(settings.invoiceTitle || 'Tax Invoice');
    setTermsConditions(settings.termsConditions || DEFAULT_TERMS);
    setDeclarationText(settings.declarationText || DEFAULT_DECLARATION);
    setSignatoryLabel(settings.signatoryLabel || 'Authorised signatory');
    setCustomerSealLabel(settings.customerSealLabel || "Customer's Seal & Signature");
    setFmt({
      ...DEFAULT_FORMATTING,
      ...(settings.invoiceFormatting || {}),
    });
  }, [settings]);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoError(null);
    try {
      const pngDataUrl = await convertImageFileToPngDataUrl(file);
      setCompanyLogoDataUrl(pngDataUrl);
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Unable to process image');
    } finally {
      e.target.value = '';
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedNotice(false);
    try {
      const parsedRate = Number(defaultTaxRate);
      await onUpdateSettings({
        businessName: businessName.trim() || 'ECO PACKAGING',
        businessAddress: businessAddress.trim(),
        businessPhone: businessPhone.trim(),
        businessEmail: businessEmail.trim(),
        companyLogoDataUrl,
        gstin: gstin.trim().toUpperCase(),
        stateName: stateName.trim() || 'Karnataka',
        stateCode: stateCode.trim() || '29',
        uan: uan.trim(),
        defaultTaxRate:
          Number.isFinite(parsedRate) && parsedRate >= 0 ? parsedRate : 12,
        bankName: bankName.trim(),
        bankBranch: bankBranch.trim(),
        bankAccountNo: bankAccountNo.trim(),
        bankIfsc: bankIfsc.trim().toUpperCase(),
        invoiceTitle: invoiceTitle.trim() || 'Tax Invoice',
        termsConditions,
        declarationText,
        signatoryLabel: signatoryLabel.trim() || 'Authorised signatory',
        customerSealLabel: customerSealLabel.trim() || "Customer's Seal & Signature",
        invoiceFormatting: fmt,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  const previewFontClass =
    fmt.fontFamily === 'times'
      ? 'font-serif'
      : fmt.fontFamily === 'courier'
        ? 'font-mono'
        : 'font-sans';

  return (
    <form onSubmit={handleSave} className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Invoice &amp; Company Settings
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Customize invoice details, upload your company logo, and format text typography across printable and PDF invoices
          </p>
        </div>

        <div className="flex items-center gap-3">
          {savedNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <Check className="h-3.5 w-3.5" />
              Settings saved &amp; synced
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Logo, Business, Bank, Terms & Labels */}
        <div className="space-y-6 lg:col-span-7">
          {/* Company Logo & Brand Banner Upload */}
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              Company Logo &amp; Brand Name Image
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Upload a single combined image containing your logo and company name (displayed in the invoice header above your address)
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              <div className="flex h-16 min-w-[140px] max-w-[300px] shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 px-2">
                {companyLogoDataUrl ? (
                  <img
                    src={companyLogoDataUrl}
                    alt="Company logo and brand banner preview"
                    className="h-full w-auto max-w-full object-contain py-1"
                  />
                ) : (
                  <div className="flex items-center gap-2 text-slate-600">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white">
                      <Leaf className="h-5 w-5" />
                    </div>
                    <span className="text-xs font-bold uppercase tracking-wide">
                      {businessName}
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleLogoFileChange}
                  className="hidden"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-teal-700" />
                    {companyLogoDataUrl ? 'Change Brand Image' : 'Upload Brand Image'}
                  </button>
                  {companyLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setCompanyLogoDataUrl(null)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove Image
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-400">
                  PNG, JPG, WEBP, or SVG — horizontal combined logo + brand name supported
                </p>
                {logoError && (
                  <p className="text-xs text-red-600">{logoError}</p>
                )}
              </div>
            </div>
          </section>

          {/* Business & Tax Details */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Business &amp; Tax Registration Details
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Company / Business Name
                </label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-3 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Seller GSTIN / GST No
                </label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block font-medium text-slate-700">
                  Business Address
                </label>
                <input
                  type="text"
                  value={businessAddress}
                  onChange={(e) => setBusinessAddress(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Phone Number
                </label>
                <input
                  type="text"
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Email Address
                </label>
                <input
                  type="email"
                  value={businessEmail}
                  onChange={(e) => setBusinessEmail(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-3 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  State Name &amp; Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                    placeholder="Karnataka"
                    className="h-9 w-2/3 rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={stateCode}
                    onChange={(e) => setStateCode(e.target.value)}
                    placeholder="29"
                    className="h-9 w-1/3 rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="mb-1 block font-medium text-slate-700">
                    UAN
                  </label>
                  <input
                    type="text"
                    value={uan}
                    onChange={(e) => setUan(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                  />
                </div>
                <div className="w-28">
                  <label className="mb-1 block font-medium text-slate-700">
                    GST %
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="40"
                    step="0.1"
                    value={defaultTaxRate}
                    onChange={(e) => setDefaultTaxRate(e.target.value)}
                    className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 tabular-nums focus:border-teal-700 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Bank Details */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Bank Details (Printed on Invoice)
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Branch
                </label>
                <input
                  type="text"
                  value={bankBranch}
                  onChange={(e) => setBankBranch(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Account Number
                </label>
                <input
                  type="text"
                  value={bankAccountNo}
                  onChange={(e) => setBankAccountNo(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  IFSC Code
                </label>
                <input
                  type="text"
                  value={bankIfsc}
                  onChange={(e) => setBankIfsc(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 font-mono text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Invoice Text & Labels with Quick Format Toolbar */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Invoice Text, Terms &amp; Signature Labels
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Invoice Heading
                </label>
                <input
                  type="text"
                  value={invoiceTitle}
                  onChange={(e) => setInvoiceTitle(e.target.value)}
                  placeholder="Tax Invoice"
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Customer Seal Label
                </label>
                <input
                  type="text"
                  value={customerSealLabel}
                  onChange={(e) => setCustomerSealLabel(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Authorised Signatory Label
                </label>
                <input
                  type="text"
                  value={signatoryLabel}
                  onChange={(e) => setSignatoryLabel(e.target.value)}
                  className="h-9 w-full rounded-md border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
                />
              </div>
            </div>

            {/* Terms & Conditions with Format Text Bar */}
            <div className="text-xs">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="font-medium text-slate-700">
                  Terms &amp; Conditions
                </label>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setTermsConditions((v) => transformTextCase(v, 'numbered'))
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    title="Auto-number lines"
                  >
                    <ListOrdered className="h-3 w-3" />
                    1.2.3
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTermsConditions((v) => transformTextCase(v, 'upper'))
                    }
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    UPPER
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTermsConditions((v) => transformTextCase(v, 'title'))
                    }
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Title Case
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setTermsConditions((v) => transformTextCase(v, 'lower'))
                    }
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    lower
                  </button>
                </div>
              </div>
              <textarea
                rows={4}
                value={termsConditions}
                onChange={(e) => setTermsConditions(e.target.value)}
                className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>

            {/* GST Certification Declaration */}
            <div className="text-xs">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="font-medium text-slate-700">
                  GST Declaration Text
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setDeclarationText((v) => transformTextCase(v, 'upper'))
                    }
                    className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    UPPER
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeclarationText(DEFAULT_DECLARATION)}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </button>
                </div>
              </div>
              <textarea
                rows={3}
                value={declarationText}
                onChange={(e) => setDeclarationText(e.target.value)}
                className="w-full rounded-md border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-teal-700 focus:outline-none"
              />
            </div>
          </section>
        </div>

        {/* Right Column: Format Text Controls & Live Invoice Preview */}
        <div className="space-y-6 lg:col-span-5">
          {/* Typography & Format Text Panel */}
          <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Type className="h-4 w-4 text-teal-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Format Invoice Text
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFmt(DEFAULT_FORMATTING)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Defaults
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Font Family
                </label>
                <select
                  value={fmt.fontFamily}
                  onChange={(e) =>
                    setFmt({
                      ...fmt,
                      fontFamily: e.target.value as InvoiceTextFormatting['fontFamily'],
                    })
                  }
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="helvetica">Sans-Serif (Clean)</option>
                  <option value="times">Serif (Classic)</option>
                  <option value="courier">Monospace (Ledger)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Text Size
                </label>
                <select
                  value={fmt.fontSize}
                  onChange={(e) =>
                    setFmt({
                      ...fmt,
                      fontSize: e.target.value as InvoiceTextFormatting['fontSize'],
                    })
                  }
                  className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                >
                  <option value="compact">Compact</option>
                  <option value="standard">Standard</option>
                  <option value="large">Large</option>
                </select>
              </div>
            </div>

            {/* Company Name Format Toggles */}
            <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="font-medium text-slate-700">Company Name Style</div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setFmt({ ...fmt, companyNameBold: !fmt.companyNameBold })
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 text-xs font-semibold ${
                    fmt.companyNameBold
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Bold className="h-3.5 w-3.5" />
                  Bold
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFmt({ ...fmt, companyNameItalic: !fmt.companyNameItalic })
                  }
                  className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 text-xs italic ${
                    fmt.companyNameItalic
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Italic className="h-3.5 w-3.5" />
                  Italic
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFmt({
                      ...fmt,
                      companyNameUppercase: !fmt.companyNameUppercase,
                    })
                  }
                  className={`inline-flex h-8 items-center rounded border px-2.5 text-xs font-medium ${
                    fmt.companyNameUppercase
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  AA Uppercase
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <span className="text-slate-600">Title Color:</span>
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setFmt({ ...fmt, companyNameColor: hex })}
                    className={`h-6 w-6 rounded border ${
                      fmt.companyNameColor.toLowerCase() === hex
                        ? 'ring-2 ring-teal-700 ring-offset-1 border-white'
                        : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Set company color ${hex}`}
                  />
                ))}
                <input
                  type="color"
                  value={fmt.companyNameColor}
                  onChange={(e) =>
                    setFmt({ ...fmt, companyNameColor: e.target.value })
                  }
                  className="h-6 w-8 cursor-pointer rounded border border-slate-300 bg-white p-0"
                  aria-label="Custom company title color"
                />
              </div>
            </div>

            {/* Section Headings & Terms Text Style */}
            <div className="space-y-2 border-t border-slate-100 pt-3 text-xs">
              <div className="font-medium text-slate-700">
                Section Headings &amp; Terms Text Format
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setFmt({ ...fmt, headingUppercase: !fmt.headingUppercase })
                  }
                  className={`inline-flex h-8 items-center rounded border px-2.5 text-xs font-medium ${
                    fmt.headingUppercase
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  Headings UPPERCASE
                </button>
                <button
                  type="button"
                  onClick={() => setFmt({ ...fmt, termsBold: !fmt.termsBold })}
                  className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 text-xs ${
                    fmt.termsBold
                      ? 'border-teal-700 bg-teal-50 text-teal-800 font-semibold'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Bold className="h-3.5 w-3.5" />
                  Terms Bold
                </button>
                <button
                  type="button"
                  onClick={() => setFmt({ ...fmt, termsItalic: !fmt.termsItalic })}
                  className={`inline-flex h-8 items-center gap-1 rounded border px-2.5 text-xs ${
                    fmt.termsItalic
                      ? 'border-teal-700 bg-teal-50 text-teal-800 italic'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <Italic className="h-3.5 w-3.5" />
                  Terms Italic
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <span className="text-slate-600">Description Alignment:</span>
                <button
                  type="button"
                  onClick={() => setFmt({ ...fmt, textAlign: 'left' })}
                  className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs ${
                    fmt.textAlign === 'left'
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <AlignLeft className="h-3 w-3" />
                  Left
                </button>
                <button
                  type="button"
                  onClick={() => setFmt({ ...fmt, textAlign: 'center' })}
                  className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs ${
                    fmt.textAlign === 'center'
                      ? 'border-teal-700 bg-teal-50 text-teal-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  <AlignCenter className="h-3 w-3" />
                  Center
                </button>
              </div>
            </div>
          </section>

          {/* Live Mini Invoice Preview */}
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="mb-3 text-xs font-semibold text-slate-700">
              Live Invoice Header &amp; Formatting Preview
            </div>
            <div
              className={`border border-black bg-white p-3 text-black ${previewFontClass} ${
                fmt.fontSize === 'compact'
                  ? 'text-[9.5px]'
                  : fmt.fontSize === 'large'
                    ? 'text-[11.5px]'
                    : 'text-[10.5px]'
              }`}
            >
              <div
                className={`mb-1 text-center font-bold ${
                  fmt.headingUppercase ? 'uppercase' : ''
                }`}
              >
                {invoiceTitle}
              </div>
              <div className="grid grid-cols-12 border border-black">
                <div className="col-span-8 border-r border-black p-2">
                  {companyLogoDataUrl ? (
                    <div>
                      <img
                        src={companyLogoDataUrl}
                        alt={businessName}
                        className="h-9 w-auto max-w-full object-contain object-left"
                      />
                      <div className="mt-1 text-[9.5px] leading-tight">
                        {businessAddress}
                      </div>
                      <div className="text-[9.5px] leading-tight">
                        {businessPhone} &nbsp; Email: {businessEmail}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                        <Leaf className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div
                          className={`text-sm tracking-wide ${
                            fmt.companyNameBold ? 'font-extrabold' : 'font-normal'
                          } ${fmt.companyNameItalic ? 'italic' : ''} ${
                            fmt.companyNameUppercase ? 'uppercase' : ''
                          }`}
                          style={{ color: fmt.companyNameColor }}
                        >
                          {businessName}
                        </div>
                        <div className="mt-0.5 text-[9.5px] leading-tight">
                          {businessAddress}
                        </div>
                        <div className="text-[9.5px] leading-tight">
                          {businessPhone} &nbsp; Email: {businessEmail}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <div className="col-span-4 flex flex-col items-center justify-center p-2 text-center">
                  <div className="text-[9px] font-bold">GST No:- {gstin}</div>
                  <div className="mt-0.5 text-[8.5px]">
                    {stateName} ({stateCode})
                  </div>
                </div>
              </div>
              <div className="mt-2 border border-black p-2">
                <div
                  className={`font-bold text-[9.5px] ${
                    fmt.headingUppercase ? 'uppercase' : ''
                  }`}
                >
                  Terms &amp; conditions:
                </div>
                <div
                  className={`mt-0.5 whitespace-pre-line text-[9px] ${
                    fmt.termsBold ? 'font-bold' : ''
                  } ${fmt.termsItalic ? 'italic' : ''}`}
                >
                  {termsConditions}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </form>
  );
}
