import { useMemo } from 'react';
import { createPortal } from 'react-dom';
import { jsPDF } from 'jspdf';
import { Download, Leaf, Printer, X } from 'lucide-react';
import type {
  BusinessSettings,
  CustomerRecord,
  InvoiceRecord,
  InvoiceTextFormatting,
} from '../types/accounting';
import {
  amountToIndianWords,
  formatDateDDMMYYYY,
  getInvoiceItems,
  roundMoney,
} from '../utils/accounting';

interface InvoicePrintModalProps {
  invoice: InvoiceRecord | null;
  invoices?: InvoiceRecord[];
  customers?: CustomerRecord[];
  settings: BusinessSettings;
  onClose: () => void;
}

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

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0, 0, 0];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [0, 0, 0];
  return [r, g, b];
}

function formatNum(val: number): string {
  const safe = Number.isFinite(val) ? val : 0;
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(safe);
}

export function InvoicePrintModal({
  invoice,
  invoices = [],
  customers = [],
  settings,
  onClose,
}: InvoicePrintModalProps) {
  const businessName = settings.businessName || 'ECO PACKAGING';
  const businessAddress =
    settings.businessAddress ||
    'Near Vijaya Bank, Badanidiyoor, Kemmannu, Udupi - 576115';
  const businessContact = `${settings.businessPhone || '+91-7892028710'}  Email : ${
    settings.businessEmail || 'ecopackaging3@gmail.com'
  }`;
  const gstNo = settings.gstin || '29BURPP9071Q1Z7';

  const lineItems = useMemo(
    () => (invoice ? getInvoiceItems(invoice) : []),
    [invoice]
  );

  // Group HSN tax summary using per-item HSN + GST rate (fallback to invoice.taxRate)
  const hsnGroups = useMemo(() => {
    if (!invoice) return [];
    const map = new Map<
      string,
      {
        hsn: string;
        halfRate: number;
        taxable: number;
        cgst: number;
        sgst: number;
        total: number;
      }
    >();
    for (const it of lineItems) {
      const hsn = it.hsnCode || '4819';
      const itemRate = it.gstRate ?? invoice.taxRate;
      const halfRate = roundMoney(itemRate / 2);
      const key = `${hsn}__${halfRate}`;
      const existing = map.get(key) || {
        hsn,
        halfRate,
        taxable: 0,
        cgst: 0,
        sgst: 0,
        total: 0,
      };
      const cgst = roundMoney((it.lineTotal * halfRate) / 100);
      const sgst = roundMoney((it.lineTotal * halfRate) / 100);
      existing.taxable = roundMoney(existing.taxable + it.lineTotal);
      existing.cgst = roundMoney(existing.cgst + cgst);
      existing.sgst = roundMoney(existing.sgst + sgst);
      existing.total = roundMoney(existing.cgst + existing.sgst);
      map.set(key, existing);
    }
    return Array.from(map.values());
  }, [invoice, lineItems]);

  if (!invoice) return null;

  const itemsSubTotal = roundMoney(
    lineItems.reduce((acc, it) => acc + it.lineTotal, 0)
  );
  const totalQty = lineItems.reduce((acc, it) => acc + it.quantity, 0);
  const uniqueHalfRates = new Set(hsnGroups.map((g) => g.halfRate));
  const uniformHalfRate =
    uniqueHalfRates.size === 1 ? Array.from(uniqueHalfRates)[0] : null;
  const cgstHeaderLabel =
    uniformHalfRate !== null ? `CGST ${uniformHalfRate}%` : 'CGST';
  const sgstHeaderLabel =
    uniformHalfRate !== null ? `SGST ${uniformHalfRate}%` : 'SGST';
  const cgstAmt = roundMoney(hsnGroups.reduce((acc, g) => acc + g.cgst, 0));
  const sgstAmt = roundMoney(hsnGroups.reduce((acc, g) => acc + g.sgst, 0));
  const totalTaxAmt = roundMoney(cgstAmt + sgstAmt);
  const netValue = roundMoney(itemsSubTotal + totalTaxAmt);
  const balanceDue = roundMoney(Math.max(0, netValue - invoice.paidAmount));
  const getItemTotalWithTax = (item: (typeof lineItems)[number]) => {
    const itemRate = item.gstRate ?? invoice.taxRate;
    const halfRate = roundMoney(itemRate / 2);
    const itemCgst = roundMoney((item.lineTotal * halfRate) / 100);
    const itemSgst = roundMoney((item.lineTotal * halfRate) / 100);
    return roundMoney(item.lineTotal + itemCgst + itemSgst);
  };
  const itemsTotalWithTax = roundMoney(
    lineItems.reduce((acc, it) => acc + getItemTotalWithTax(it), 0)
  );

  // Sum all Pending & Overdue balances for this customer across the ledger
  const normalizedCustomerName = invoice.customerName.trim().toLowerCase();
  const ledgerWithCurrent = invoices.some((inv) => inv.id === invoice.id)
    ? invoices.map((inv) => (inv.id === invoice.id ? invoice : inv))
    : [...invoices, invoice];
  let pendingTotal = 0;
  let overdueTotal = 0;
  for (const inv of ledgerWithCurrent) {
    const isSameCustomer =
      (Boolean(invoice.customerId && inv.customerId) &&
        inv.customerId === invoice.customerId) ||
      inv.customerName.trim().toLowerCase() === normalizedCustomerName;
    if (!isSameCustomer) continue;
    const invNet = inv.id === invoice.id ? netValue : inv.total;
    const invUnpaid = roundMoney(Math.max(0, invNet - (inv.paidAmount || 0)));
    if (invUnpaid <= 0) continue;
    if (inv.status === 'Pending') {
      pendingTotal = roundMoney(pendingTotal + invUnpaid);
    } else if (inv.status === 'Overdue') {
      overdueTotal = roundMoney(overdueTotal + invUnpaid);
    }
  }
  const totalPendingOverdue = roundMoney(pendingTotal + overdueTotal);
  const hasPendingOrOverdue = totalPendingOverdue > 0;
  const pendingOverdueLeftLabel =
    pendingTotal > 0 && overdueTotal > 0
      ? `Pending: Rs. ${formatNum(pendingTotal)} + Overdue: Rs. ${formatNum(overdueTotal)}`
      : overdueTotal > 0
        ? 'Overdue Invoices Total'
        : 'Pending Invoices Total';
  const pendingOverdueRightLabel = `Total Due: Rs. ${formatNum(totalPendingOverdue)}`;

  const fmt: InvoiceTextFormatting = {
    ...DEFAULT_FORMATTING,
    ...(settings.invoiceFormatting || {}),
  };
  const pdfFont = fmt.fontFamily || 'helvetica';
  const fontDelta = fmt.fontSize === 'compact' ? -0.45 : fmt.fontSize === 'large' ? 0.45 : 0;

  const stateName = settings.stateName || 'Karnataka';
  const stateCode = settings.stateCode || '29';
  const rawBankName = (settings.bankName || 'VIJAYA BANK, BADANIDIYOOR').trim();
  const rawBankBranch = (settings.bankBranch || '').trim();
  let bankNameLine = rawBankName;
  let bankBranchLine = rawBankBranch;
  if (!bankBranchLine && rawBankName.includes(',')) {
    const commaIdx = rawBankName.indexOf(',');
    bankNameLine = `${rawBankName.slice(0, commaIdx).trim()},`;
    bankBranchLine = rawBankName.slice(commaIdx + 1).trim();
  } else if (bankBranchLine && !bankNameLine.endsWith(',')) {
    bankNameLine = `${bankNameLine},`;
  }
  const bankAc = settings.bankAccountNo || '101601013000003';
  const bankIfsc = settings.bankIfsc || 'VIJB0001016';
  const invoiceTitle = settings.invoiceTitle || 'Tax Invoice';
  const signatoryLabel = settings.signatoryLabel || 'Authorised signatory';
  const customerSealLabel = settings.customerSealLabel || "Customer's Seal & Signature";
  const certText =
    settings.declarationText ||
    'I/We certify that our registration certificate under the GST Act, 2017 is in force on the date on which the supply of goods specified in this Tax Invoice is made by me/us & the transaction of supply covered by this Tax Invoice has been effected by me/us & it shall be accounted for in the turnover of supplies while filing of the return & the due tax if any payable on supplies has been paid or shall be paid.';
  const companyLogoDataUrl = settings.companyLogoDataUrl || null;

  const matchedCustomer = customers.find(
    (c) =>
      (invoice.customerId && c.id === invoice.customerId) ||
      c.name.trim().toLowerCase() === invoice.customerName.trim().toLowerCase()
  );

  const buyerAddress = invoice.buyerAddress || matchedCustomer?.address || '';
  const buyerGstin = invoice.buyerGstin || matchedCustomer?.gstin || '';
  const buyerState = invoice.buyerState || matchedCustomer?.state || 'Karnataka';
  const buyerCode = invoice.buyerStateCode || matchedCustomer?.stateCode || '29';

  const minItemRows = 7;

  const handlePrint = () => {
    document.body.classList.add('printing-invoice');
    const cleanup = () => {
      document.body.classList.remove('printing-invoice');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.setTimeout(() => {
      window.print();
      window.setTimeout(cleanup, 300);
    }, 60);
  };

  const handleDownloadPdf = () => {
    const rawDoc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4', // 297mm x 210mm (2 x A5 copies side by side)
    });

    const A5_BOTTOM = 203;
    const PDF_SCALE = 0.96; // Uniform scale: fills A4 landscape cleanly with ~9.7mm side margins, ~19.4mm center cut gap, and balanced physical top/bottom margins
    let maxPage = 1;

    const renderCopy = (xOffset: number) => {
      const scaledW = 134.5 * PDF_SCALE;
      const marginX = (148.5 - scaledW) / 2; // ~9.69mm left/right/half-center margin (~19.38mm center cut gap)
      const marginY = 5.6; // Balances top/bottom physical margins (~10-11mm) across printers without excess top whitespace
      const sx = (x: number) => xOffset + marginX + (x - (xOffset + 7)) * PDF_SCALE;
      const sy = (yCoord: number) => marginY + (yCoord - 3.5) * PDF_SCALE;

      const doc = {
        setPage: (p: number) => rawDoc.setPage(p),
        addPage: () => rawDoc.addPage(),
        setDrawColor: (r: number, g: number, b: number) => rawDoc.setDrawColor(r, g, b),
        setFillColor: (r: number, g: number, b: number) => rawDoc.setFillColor(r, g, b),
        setTextColor: (r: number, g: number, b: number) => rawDoc.setTextColor(r, g, b),
        setFont: (fontName: string, fontStyle?: string) =>
          rawDoc.setFont(fontName, fontStyle),
        setFontSize: (pt: number) => rawDoc.setFontSize(pt * PDF_SCALE),
        setLineWidth: (w: number) => rawDoc.setLineWidth(w * PDF_SCALE),
        getTextWidth: (t: string) => rawDoc.getTextWidth(t) / PDF_SCALE,
        splitTextToSize: (t: string, maxW: number) =>
          rawDoc.splitTextToSize(t, maxW * PDF_SCALE) as string[],
        getImageProperties: (imgData: string) => rawDoc.getImageProperties(imgData),
        line: (x1: number, y1: number, x2: number, y2: number) =>
          rawDoc.line(sx(x1), sy(y1), sx(x2), sy(y2)),
        circle: (x: number, yCoord: number, r: number, style?: string) =>
          rawDoc.circle(sx(x), sy(yCoord), r * PDF_SCALE, style),
        addImage: (
          imgData: string,
          format: string,
          x: number,
          yCoord: number,
          w: number,
          h: number
        ) =>
          rawDoc.addImage(
            imgData,
            format,
            sx(x),
            sy(yCoord),
            w * PDF_SCALE,
            h * PDF_SCALE
          ),
        text: (
          text: string | string[],
          x: number,
          yCoord: number,
          options?: Parameters<jsPDF['text']>[3]
        ) => rawDoc.text(text, sx(x), sy(yCoord), options),
      };

      let currentPage = 1;
      doc.setPage(1);

      const advancePage = () => {
        currentPage += 1;
        if (currentPage > maxPage) {
          doc.addPage();
          maxPage = currentPage;
        } else {
          doc.setPage(currentPage);
        }
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.22);
      };

      const L = xOffset + 7;
      const R = xOffset + 141.5; // W = 134.5mm (7mm outer margin + 7mm to 148.5mm center cut)
      const W = R - L; // 134.5mm
      const split7of12 = L + W * (7 / 12); // Matches HTML col-span-7 | col-span-5 (78.46mm | 56.04mm)
      const midX = split7of12;
      const gstBoxX = L + W * (8 / 12); // Matches HTML col-span-8 | col-span-4 (89.67mm | 44.83mm)
      const copyCenterX = (L + R) / 2;

      // Uniform black line thickness everywhere (no double-drawn seams)
      doc.setDrawColor(0, 0, 0);
      doc.setLineWidth(0.22);

      // Top centered title
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(10.2 + fontDelta);
      doc.setTextColor(0, 0, 0);
      doc.text(
        fmt.headingUppercase ? invoiceTitle.toUpperCase() : invoiceTitle,
        copyCenterX,
        6,
        { align: 'center' }
      );

      // 1. Header Box (y: 8 to 27, height 19mm)
      const hTop = 8;
      const hBot = 27;
      doc.line(L, hTop, R, hTop);
      doc.line(L, hTop, L, hBot);
      doc.line(R, hTop, R, hBot);
      doc.line(gstBoxX, hTop, gstBoxX, hBot);
      doc.line(L, hBot, R, hBot);

      // Left: Combined Company Logo & Brand Name Image (or green leaf icon + text fallback)
      const maxHeaderW = gstBoxX - L - 3.5;
      let renderedBrandImage = false;
      let brandImgBottomY = hTop + 9.2;
      if (companyLogoDataUrl) {
        try {
          const props = doc.getImageProperties(companyLogoDataUrl);
          const ratio = props.width / Math.max(1, props.height);
          let imgH = 7.8;
          let imgW = imgH * ratio;
          if (imgW > maxHeaderW) {
            imgW = maxHeaderW;
            imgH = imgW / ratio;
          }
          doc.addImage(companyLogoDataUrl, 'PNG', L + 1.8, hTop + 1.4, imgW, imgH);
          brandImgBottomY = hTop + 1.4 + imgH;
          renderedBrandImage = true;
        } catch {
          renderedBrandImage = false;
        }
      }

      if (renderedBrandImage) {
        doc.setTextColor(0, 0, 0);
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(7.6 + fontDelta);
        const addrLines = (
          doc.splitTextToSize(businessAddress, maxHeaderW) as string[]
        ).slice(0, 2);
        const addrStartY = brandImgBottomY + 2.5;
        const addrLineStep = 3.0;
        addrLines.forEach((line, idx) => {
          doc.text(line, L + 1.8, addrStartY + idx * addrLineStep);
        });
        const contactY = addrStartY + addrLines.length * addrLineStep + 0.4;
        const contactLines = doc.splitTextToSize(businessContact, maxHeaderW);
        doc.text(contactLines.slice(0, 1), L + 1.8, contactY);
      } else {
        const cx = L + 4.8;
        const cy = hTop + 5.0;
        doc.setFillColor(22, 163, 74);
        doc.circle(cx, cy, 2.3, 'F');
        // White leaf emblem inside green circle to match HTML preview
        doc.setDrawColor(255, 255, 255);
        doc.setLineWidth(0.28);
        doc.line(cx - 0.9, cy + 0.9, cx + 0.9, cy - 0.9);
        doc.line(cx - 0.7, cy + 0.2, cx + 0.1, cy - 0.8);
        doc.line(cx + 0.1, cy - 0.8, cx + 0.9, cy - 0.9);
        doc.line(cx + 0.9, cy - 0.9, cx + 0.8, cy + 0.1);
        doc.line(cx + 0.8, cy + 0.1, cx - 0.2, cy + 0.7);
        doc.setDrawColor(0, 0, 0);
        doc.setLineWidth(0.22);

        const nameOffsetX = L + 9.0;
        const companyStyle =
          fmt.companyNameBold && fmt.companyNameItalic
            ? 'bolditalic'
            : fmt.companyNameBold
              ? 'bold'
              : fmt.companyNameItalic
                ? 'italic'
                : 'normal';
        doc.setFont(pdfFont, companyStyle);
        doc.setFontSize(12.5 + fontDelta);
        const [cr, cg, cb] = hexToRgb(fmt.companyNameColor);
        doc.setTextColor(cr, cg, cb);
        const displayCompanyName = fmt.companyNameUppercase
          ? businessName.toUpperCase()
          : businessName;
        doc.text(displayCompanyName, nameOffsetX, hTop + 6.0);

        doc.setTextColor(0, 0, 0);
        doc.setFont(pdfFont, 'normal');
        doc.setFontSize(7.5 + fontDelta);
        const addrLines = (
          doc.splitTextToSize(businessAddress, gstBoxX - nameOffsetX - 2) as string[]
        ).slice(0, 2);
        const addrStartY = hTop + 10.4;
        const addrLineStep = 3.0;
        addrLines.forEach((line, idx) => {
          doc.text(line, nameOffsetX, addrStartY + idx * addrLineStep);
        });
        const contactY = addrStartY + addrLines.length * addrLineStep + 0.4;
        const contactLines = doc.splitTextToSize(
          businessContact,
          gstBoxX - nameOffsetX - 2
        );
        doc.text(contactLines.slice(0, 1), nameOffsetX, contactY);
      }

      // Right: Centered GST No & State/Code (auto-fitted so it never touches borders)
      const gstCenterX = (gstBoxX + R) / 2;
      const gstBoxMaxW = R - gstBoxX - 2.6;
      doc.setTextColor(0, 0, 0);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(6.9 + fontDelta);
      doc.text('GSTIN / TAX REGISTRATION', gstCenterX, hTop + 5.2, { align: 'center' });

      const gstText = `GST No:- ${gstNo}`;
      let gstFontSize = 8.1 + fontDelta;
      doc.setFontSize(gstFontSize);
      while (doc.getTextWidth(gstText) > gstBoxMaxW && gstFontSize > 6.2) {
        gstFontSize -= 0.2;
        doc.setFontSize(gstFontSize);
      }
      doc.text(gstText, gstCenterX, hTop + 10.7, { align: 'center' });

      doc.setFont(pdfFont, 'normal');
      let stateFontSize = 7.2 + fontDelta;
      const sellerStateLine = `State: ${stateName} (Code: ${stateCode})`;
      doc.setFontSize(stateFontSize);
      while (doc.getTextWidth(sellerStateLine) > gstBoxMaxW && stateFontSize > 5.8) {
        stateFontSize -= 0.2;
        doc.setFontSize(stateFontSize);
      }
      doc.text(sellerStateLine, gstCenterX, hTop + 15.8, {
        align: 'center',
      });

      // 2. Buyer Details (Left) & Invoice Metadata (Right) (y: 27 to 51.5)
      let y = hBot;
      const headerRowH = 4.8;
      doc.line(L, y, L, y + headerRowH);
      doc.line(midX, y, midX, y + headerRowH);
      doc.line(R, y, R, y + headerRowH);
      doc.line(L, y + headerRowH, R, y + headerRowH);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.9 + fontDelta);
      doc.text('Name and Address of the Buyer', L + 1.6, y + 3.4);
      doc.text('Invoice Details', midX + 1.6, y + 3.4);
      y += headerRowH;

      // Total height of body = 19.6mm (4 rows of 4.9mm on right)
      const metaStartY = y;
      const rightMetaH = 4.9;
      const metaBotY = metaStartY + rightMetaH * 4;
      const rightMetaRows: Array<[string, string, boolean?]> = [
        ['Invoice No', invoice.invoiceNumber, true],
        ['Invoice Date', formatDateDDMMYYYY(invoice.date)],
        ['Due Date', formatDateDDMMYYYY(invoice.dueDate), true],
        ['Date of Supply', formatDateDDMMYYYY(invoice.dateOfSupply || invoice.date)],
      ];

      const labelSplitX = midX + (R - midX) * (5 / 12);
      doc.line(L, metaStartY, L, metaBotY);
      doc.line(midX, metaStartY, midX, metaBotY);
      doc.line(labelSplitX, metaStartY, labelSplitX, metaBotY);
      doc.line(R, metaStartY, R, metaBotY);
      doc.line(L, metaBotY, R, metaBotY);

      rightMetaRows.forEach(([label, val, bold], idx) => {
        const ry = metaStartY + idx * rightMetaH;
        if (idx > 0) {
          doc.line(midX, ry, R, ry);
        }
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(7.4 + fontDelta);
        doc.text(label, midX + 1.5, ry + 3.4);
        doc.setFont(pdfFont, bold ? 'bold' : 'normal');
        doc.text(val, labelSplitX + 1.5, ry + 3.4);
      });

      // Left: Buyer Name/Address (11.2mm) + Buyer GST (4.2mm) + Merged Buyer State / Code (4.2mm) = 19.6mm
      const bAddrH = 11.2;
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(8.3 + fontDelta);
      doc.text(invoice.customerName, L + 1.6, metaStartY + 3.5);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.4 + fontDelta);
      if (buyerAddress) {
        const bAddr = doc.splitTextToSize(buyerAddress, midX - L - 3.2);
        doc.text(bAddr.slice(0, 2), L + 1.6, metaStartY + 7.0);
      }

      const bGstY = metaStartY + bAddrH;
      doc.line(L, bGstY, midX, bGstY);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.6 + fontDelta);
      doc.text(`GST No :- ${buyerGstin || 'N/A'}`, L + 1.6, bGstY + 3.0);

      const bStateY = bGstY + 4.2;
      const buyerCodeSplitX = L + (midX - L) * (7 / 12);
      doc.line(L, bStateY, midX, bStateY);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.4 + fontDelta);
      doc.text(`State : ${buyerState}`, L + 1.6, bStateY + 3.0);
      doc.line(buyerCodeSplitX, bStateY, buyerCodeSplitX, metaBotY);
      doc.text(`Code: ${buyerCode}`, (buyerCodeSplitX + midX) / 2, bStateY + 3.0, {
        align: 'center',
      });

      y = metaBotY;

      // 3. Items Table Header (exact 7% | 40% | 12% | 9% | 12% | 8% | 12% matching HTML preview)
      const colSl = L;
      const colDesc = colSl + W * 0.07;
      const colHsn = colDesc + W * 0.40;
      const colGst = colHsn + W * 0.12;
      const colRate = colGst + W * 0.09;
      const colQty = colRate + W * 0.12;
      const colTot = colQty + W * 0.08;
      const itemHeaderH = 5.4;

      doc.line(L, y, L, y + itemHeaderH);
      [colDesc, colHsn, colGst, colRate, colQty, colTot, R].forEach((cx) =>
        doc.line(cx, y, cx, y + itemHeaderH)
      );
      doc.line(L, y + itemHeaderH, R, y + itemHeaderH);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.4 + fontDelta);
      doc.text('Sl No', (colSl + colDesc) / 2, y + 3.7, { align: 'center' });
      doc.text('Product Description', (colDesc + colHsn) / 2, y + 3.7, {
        align: 'center',
      });
      doc.text('HSN Code', (colHsn + colGst) / 2, y + 3.7, { align: 'center' });
      doc.text('GST %', (colGst + colRate) / 2, y + 3.7, { align: 'center' });
      doc.text('Unit Rate', (colRate + colQty) / 2, y + 3.7, { align: 'center' });
      doc.text('Qty', (colQty + colTot) / 2, y + 3.7, { align: 'center' });
      doc.text('Total', (colTot + R) / 2, y + 3.7, { align: 'center' });
      y += itemHeaderH;

      // Pre-measure lower blocks so everything aligns cleanly to A5_BOTTOM
      const splitX = split7of12;
      const termsBankSplitX = L + W * (8 / 12); // Matches HTML Band 1 col-span-8 | col-span-4
      const termsText =
        settings.termsConditions ||
        '1. Payment terms 100% at the time of dispatch.\n2. Subject to Udupi Jurisdiction only.\n3. Interest @18% p.a. will be charged if the bill is not paid within due date.\n4. No claims will be entertained unless notified within 15 days from the receipt of material.';
      const rawTermLines = termsText.split('\n').filter((l) => l.trim().length > 0);
      const termsStyle =
        fmt.termsBold && fmt.termsItalic
          ? 'bolditalic'
          : fmt.termsBold
            ? 'bold'
            : fmt.termsItalic
              ? 'italic'
              : 'normal';
      const termsMaxW = termsBankSplitX - L - 3.0;
      let termsFontSize = 6.3 + fontDelta;
      doc.setFont(pdfFont, termsStyle);
      doc.setFontSize(termsFontSize);
      while (
        rawTermLines.some((line) => doc.getTextWidth(line) > termsMaxW) &&
        termsFontSize > 4.9
      ) {
        termsFontSize -= 0.15;
        doc.setFontSize(termsFontSize);
      }
      const visibleTermLines = rawTermLines.slice(0, 6);
      const bankDetailLineCount = bankBranchLine ? 4 : 3;
      const termsBankH = Math.max(
        18.2,
        5.8 + Math.max(visibleTermLines.length, bankDetailLineCount) * 2.9 + 1.0
      );

      const hsnHeaderH = 8.0; // 2-row HSN header (4.0mm + 4.0mm)
      const hsnRowStep = 4.2;
      const hsnBodyH = Math.max(5.4, hsnGroups.length * hsnRowStep + 1.2);

      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(6.7 + fontDelta);
      const taxWordText = `Total Tax Amount (in Rupees): ${amountToIndianWords(totalTaxAmt)}`;
      const invWordText = `Invoice Amount (in Rupees): ${amountToIndianWords(netValue)}`;
      const taxWordLines = doc.splitTextToSize(taxWordText, R - L - 3);
      const invWordLines = doc.splitTextToSize(invWordText, R - L - 3);
      const wordsLineStep = 3.4;
      const wordsH = Math.max(
        9.2,
        2.4 + (taxWordLines.length + invWordLines.length) * wordsLineStep
      );

      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(5.7);
      const certLines = doc.splitTextToSize(certText, splitX - L - 3) as string[];
      const statusH = hasPendingOrOverdue ? 8.0 : 5.0;
      const declH = Math.max(12.2, certLines.length * 2.3 + 2.2);
      const custSigH = 23.5 - (statusH - 5.0); // Preserves identical lowerBlockH and overall invoice format
      const bottomSplitH = wordsH + statusH + declH + custSigH;
      const lowerBlockH = termsBankH + hsnHeaderH + hsnBodyH + bottomSplitH;

      // Pre-measure wrapped product description lines so items NEVER truncate
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.7 + fontDelta);
      const descMaxW = colHsn - colDesc - 3.0;
      const baseRowH = 5.0;
      const lineStep = 3.5;
      const itemLayouts = lineItems.map((item) => {
        const lines = doc.splitTextToSize(item.name || '', descMaxW) as string[];
        const height = Math.max(baseRowH, lines.length * lineStep + 1.8);
        return { item, lines, height };
      });
      const usedItemsHeight = itemLayouts.reduce((sum, l) => sum + l.height, 0);

      const totalRowH = 5.2;
      const availableItemsHeight = A5_BOTTOM - y - totalRowH - lowerBlockH;
      const extraBlankHeight = Math.max(0, availableItemsHeight - usedItemsHeight);
      const blankCount = Math.max(
        Math.max(0, minItemRows - itemLayouts.length),
        Math.floor(extraBlankHeight / baseRowH)
      );
      const blankRowH = blankCount > 0 ? extraBlankHeight / blankCount : 0;

      // Draw items body WITHOUT horizontal lines between rows (continuous vertical column lines only)
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.7 + fontDelta);
      let segStartY = y;
      for (let i = 0; i < itemLayouts.length; i += 1) {
        const { item, lines, height } = itemLayouts[i];
        if (y + height > 200) {
          [L, colDesc, colHsn, colGst, colRate, colQty, colTot, R].forEach((cx) =>
            doc.line(cx, segStartY, cx, y)
          );
          doc.line(L, y, R, y);
          advancePage();
          y = 10;
          doc.line(L, y, R, y);
          segStartY = y;
        }

        const firstLineY = y + 3.4;
        const itemGst = item.gstRate ?? invoice.taxRate;
        doc.text(String(i + 1), (colSl + colDesc) / 2, firstLineY, { align: 'center' });
        lines.forEach((lineText, lIdx) => {
          const ly = firstLineY + lIdx * lineStep;
          if (fmt.textAlign === 'center') {
            doc.text(lineText, (colDesc + colHsn) / 2, ly, { align: 'center' });
          } else {
            doc.text(lineText, colDesc + 1.5, ly);
          }
        });
        doc.text(item.hsnCode || '4819', (colHsn + colGst) / 2, firstLineY, {
          align: 'center',
        });
        doc.text(`${itemGst}%`, (colGst + colRate) / 2, firstLineY, {
          align: 'center',
        });
        doc.text(formatNum(item.unitPrice), (colRate + colQty) / 2, firstLineY, {
          align: 'center',
        });
        doc.text(String(item.quantity), (colQty + colTot) / 2, firstLineY, {
          align: 'center',
        });
        doc.text(
          formatNum(getItemTotalWithTax(item)),
          (colTot + R) / 2,
          firstLineY,
          {
            align: 'center',
          }
        );
        y += height;
      }

      if (blankCount > 0 && blankRowH > 0) {
        const fillEnd = y + blankCount * blankRowH;
        if (fillEnd <= 201) {
          y = fillEnd;
        }
      }

      // Close continuous vertical column lines and top border of Total row
      [L, colDesc, colHsn, colGst, colRate, colQty, colTot, R].forEach((cx) =>
        doc.line(cx, segStartY, cx, y)
      );
      doc.line(L, y, R, y);

      // Total Row
      if (y + totalRowH > 201) {
        advancePage();
        y = 10;
        doc.line(L, y, R, y);
      }
      doc.line(L, y, L, y + totalRowH);
      doc.line(colQty, y, colQty, y + totalRowH);
      doc.line(colTot, y, colTot, y + totalRowH);
      doc.line(R, y, R, y + totalRowH);
      doc.line(L, y + totalRowH, R, y + totalRowH);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.9 + fontDelta);
      doc.text('Total', (L + colQty) / 2, y + 3.6, { align: 'center' });
      doc.text(String(totalQty), (colQty + colTot) / 2, y + 3.6, {
        align: 'center',
      });
      doc.text(formatNum(itemsTotalWithTax), (colTot + R) / 2, y + 3.6, {
        align: 'center',
      });
      y += totalRowH;

      // Check if lower block needs a new page
      if (y + lowerBlockH > 205) {
        advancePage();
        y = 10;
        doc.line(L, y, R, y);
      }

      // 4. Lower Section: single-pass borders so every line thickness is 100% uniform
      const lowerTop = y;
      const hsnY = lowerTop + termsBankH;
      const hsnMidY = hsnY + 4.0;
      const hsnRowY = hsnY + hsnHeaderH;
      const bottomTop = hsnRowY + hsnBodyH;
      const footerBottom = lowerTop + lowerBlockH;

      // Outer left, right, and bottom borders for the entire lower block
      doc.line(L, lowerTop, L, footerBottom);
      doc.line(R, lowerTop, R, footerBottom);
      doc.line(L, footerBottom, R, footerBottom);

      // Band 1: Terms & Conditions (Left 8/12 — 1 line per item) | Bank Details (Right 4/12)
      doc.line(termsBankSplitX, lowerTop, termsBankSplitX, hsnY);
      doc.line(L, hsnY, R, hsnY);

      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.2 + fontDelta);
      doc.text(
        fmt.headingUppercase ? 'TERMS & CONDITIONS:' : 'Terms & conditions:',
        L + 1.5,
        lowerTop + 3.2
      );
      doc.setFont(pdfFont, termsStyle);
      doc.setFontSize(termsFontSize);
      visibleTermLines.forEach((lineText: string, idx: number) => {
        doc.text(lineText, L + 1.5, lowerTop + 6.2 + idx * 2.9);
      });

      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.1 + fontDelta);
      doc.text(
        fmt.headingUppercase ? 'BANK DETAILS:-' : 'Bank Details:-',
        termsBankSplitX + 1.5,
        lowerTop + 3.2
      );
      doc.setFontSize(6.5 + fontDelta);
      let bankCursorY = lowerTop + 6.3;
      const bankMaxW = R - termsBankSplitX - 3.0;
      const bankNameLines = doc.splitTextToSize(`Bank: ${bankNameLine}`, bankMaxW);
      doc.text(bankNameLines.slice(0, 1), termsBankSplitX + 1.5, bankCursorY);
      bankCursorY += 2.9;
      if (bankBranchLine) {
        const branchLines = doc.splitTextToSize(`Branch: ${bankBranchLine}`, bankMaxW);
        doc.text(branchLines.slice(0, 1), termsBankSplitX + 1.5, bankCursorY);
        bankCursorY += 2.9;
      }
      doc.text(`A/C NO. ${bankAc}`, termsBankSplitX + 1.5, bankCursorY);
      bankCursorY += 2.9;
      doc.text(`IFSC: ${bankIfsc}`, termsBankSplitX + 1.5, bankCursorY);

      // Band 2: Full-width HSN Summary Table (matching 12 | 18 | 11 | 15 | 11 | 15 | 18%)
      const hsnCols = [
        L,
        L + W * 0.12,
        L + W * 0.30,
        L + W * 0.41,
        L + W * 0.56,
        L + W * 0.67,
        L + W * 0.82,
        R,
      ];
      doc.line(hsnCols[2], hsnMidY, hsnCols[6], hsnMidY);
      doc.line(L, hsnRowY, R, hsnRowY);
      doc.line(L, bottomTop, R, bottomTop);

      // Full-height column dividers (HSN | Taxable Value | CGST | SGST | Total)
      [1, 2, 4, 6].forEach((cIdx) => {
        doc.line(hsnCols[cIdx], hsnY, hsnCols[cIdx], bottomTop);
      });
      // Sub-column dividers starting at row 2 of header (Rate | Amount under CGST and SGST)
      [3, 5].forEach((cIdx) => {
        doc.line(hsnCols[cIdx], hsnMidY, hsnCols[cIdx], bottomTop);
      });

      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.2);
      doc.text('HSN', (hsnCols[0] + hsnCols[1]) / 2, hsnY + 4.9, { align: 'center' });
      doc.text('Taxable', (hsnCols[1] + hsnCols[2]) / 2, hsnY + 3.2, { align: 'center' });
      doc.text('Value', (hsnCols[1] + hsnCols[2]) / 2, hsnY + 6.4, { align: 'center' });
      doc.text(cgstHeaderLabel, (hsnCols[2] + hsnCols[4]) / 2, hsnY + 2.8, {
        align: 'center',
      });
      doc.text(sgstHeaderLabel, (hsnCols[4] + hsnCols[6]) / 2, hsnY + 2.8, {
        align: 'center',
      });
      doc.text('Total', (hsnCols[6] + hsnCols[7]) / 2, hsnY + 4.9, { align: 'center' });

      doc.setFontSize(6.8);
      doc.text('Rate', (hsnCols[2] + hsnCols[3]) / 2, hsnMidY + 2.8, { align: 'center' });
      doc.text('Amount', (hsnCols[3] + hsnCols[4]) / 2, hsnMidY + 2.8, { align: 'center' });
      doc.text('Rate', (hsnCols[4] + hsnCols[5]) / 2, hsnMidY + 2.8, { align: 'center' });
      doc.text('Amount', (hsnCols[5] + hsnCols[6]) / 2, hsnMidY + 2.8, { align: 'center' });

      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(7.2);
      hsnGroups.forEach((g, idx) => {
        if (idx > 0) {
          doc.line(L, hsnRowY + idx * hsnRowStep, R, hsnRowY + idx * hsnRowStep);
        }
        const gy = hsnRowY + 3.2 + idx * hsnRowStep;
        doc.text(g.hsn, (hsnCols[0] + hsnCols[1]) / 2, gy, { align: 'center' });
        doc.text(formatNum(g.taxable), (hsnCols[1] + hsnCols[2]) / 2, gy, {
          align: 'center',
        });
        doc.text(`${g.halfRate.toFixed(2)}%`, (hsnCols[2] + hsnCols[3]) / 2, gy, {
          align: 'center',
        });
        doc.text(formatNum(g.cgst), (hsnCols[3] + hsnCols[4]) / 2, gy, {
          align: 'center',
        });
        doc.text(`${g.halfRate.toFixed(2)}%`, (hsnCols[4] + hsnCols[5]) / 2, gy, {
          align: 'center',
        });
        doc.text(formatNum(g.sgst), (hsnCols[5] + hsnCols[6]) / 2, gy, {
          align: 'center',
        });
        doc.text(formatNum(g.total), (hsnCols[6] + hsnCols[7]) / 2, gy, {
          align: 'center',
        });
      });

      // Band 3: Full-width Amount in Words Box (extends across L to R)
      const statusY = bottomTop + wordsH;
      doc.line(L, statusY, R, statusY);

      doc.setTextColor(0, 0, 0);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(6.7 + fontDelta);
      let wordsCursorY = bottomTop + 3.4;
      taxWordLines.forEach((lineText: string) => {
        doc.text(lineText, L + 1.5, wordsCursorY);
        wordsCursorY += wordsLineStep;
      });
      invWordLines.forEach((lineText: string) => {
        doc.text(lineText, L + 1.5, wordsCursorY);
        wordsCursorY += wordsLineStep;
      });

      // Band 4: Bottom Split Grid (Left 7/12: Status + Declaration + Customer Seal; Right 5/12: E. & O.E. + Authorised Signatory)
      doc.line(splitX, statusY, splitX, footerBottom);

      // Payment Status Row (strictly black; includes customer's added-up Pending & Overdue due if any)
      doc.setTextColor(0, 0, 0);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.1);
      doc.text(`Payment Status: ${invoice.status.toUpperCase()}`, L + 1.5, statusY + 3.4);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(6.5);
      const statusMeta = invoice.paidDate
        ? `Paid: Rs. ${formatNum(invoice.paidAmount)} (${formatDateDDMMYYYY(invoice.paidDate)})`
        : `Paid: Rs. ${formatNum(invoice.paidAmount)} | Bal: Rs. ${formatNum(balanceDue)}`;
      doc.text(statusMeta, splitX - 1.5, statusY + 3.4, { align: 'right' });

      if (hasPendingOrOverdue) {
        let poFontSize = 6.0;
        const poMaxW = splitX - L - 3.0;
        doc.setFont(pdfFont, 'bold');
        doc.setFontSize(poFontSize);
        while (
          doc.getTextWidth(`${pendingOverdueLeftLabel}  ${pendingOverdueRightLabel}`) >
            poMaxW &&
          poFontSize > 4.6
        ) {
          poFontSize -= 0.2;
          doc.setFontSize(poFontSize);
        }
        doc.setFont(pdfFont, 'normal');
        doc.text(pendingOverdueLeftLabel, L + 1.5, statusY + 6.7);
        doc.setFont(pdfFont, 'bold');
        doc.text(pendingOverdueRightLabel, splitX - 1.5, statusY + 6.7, {
          align: 'right',
        });
      }

      // Declaration Block strictly inside Left Column (tight fit so freed space goes to signature)
      const declY = statusY + statusH;
      doc.line(L, declY, splitX, declY);
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(5.7);
      doc.text(certLines, L + 1.5, declY + 2.6);

      // Customer's Seal & Signature box
      const custSigY = declY + declH;
      doc.line(L, custSigY, splitX, custSigY);
      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.2);
      doc.text(customerSealLabel, L + 1.8, footerBottom - 2.2);

      // Unified - E. & O.E. + Authorised Signatory Box (starts below full-width Words box)
      doc.setFont(pdfFont, 'normal');
      doc.setFontSize(6.8);
      doc.text('- E. & O.E.', R - 1.5, statusY + 3.5, { align: 'right' });

      doc.setFont(pdfFont, 'bold');
      doc.setFontSize(7.6);
      doc.text(`For ${businessName}`, (splitX + R) / 2, statusY + 8.0, {
        align: 'center',
      });
      doc.text(signatoryLabel, (splitX + R) / 2, footerBottom - 2.2, {
        align: 'center',
      });
    }; // end renderCopy

    // Render 2 identical A5 copies side-by-side on A4 landscape (no center parting line)
    renderCopy(0);
    renderCopy(148.5);

    const safeFileName = invoice.invoiceNumber.replace(/\s+/g, '_');
    rawDoc.save(`${safeFileName}.pdf`);
  };

  const renderInvoiceCopy = (copyIndex: number) => (
    <div
      key={copyIndex}
      className={`invoice-sheet-copy flex min-w-0 flex-1 flex-col leading-snug text-black ${
        fmt.fontFamily === 'times'
          ? 'font-serif'
          : fmt.fontFamily === 'courier'
            ? 'font-mono'
            : 'font-sans'
      } ${
        fmt.fontSize === 'compact'
          ? 'text-[10.5px]'
          : fmt.fontSize === 'large'
            ? 'text-[12.5px]'
            : 'text-[11.5px]'
      }`}
    >
      <div
        className={`mb-0.5 text-center text-[14px] font-bold ${
          fmt.headingUppercase ? 'uppercase' : ''
        }`}
      >
        {invoiceTitle}
      </div>

      <div className="invoice-outer-frame flex flex-1 flex-col border border-black">
        {/* Top Company Header */}
        <div className="grid grid-cols-12 border-b border-black">
          <div className="col-span-8 border-r border-black p-1.5">
            {companyLogoDataUrl ? (
              <div>
                <img
                  src={companyLogoDataUrl}
                  alt={businessName}
                  className="h-[30px] w-auto max-w-full object-contain object-left"
                />
                <div className="mt-1 text-[10px] leading-tight">
                  {businessAddress}
                </div>
                <div className="mt-0.5 text-[10px] leading-tight">
                  {businessContact}
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2">
                <div className="mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                  <Leaf className="h-3 w-3" />
                </div>
                <div>
                  <div
                    className={`text-[16.5px] tracking-wide leading-tight ${
                      fmt.companyNameBold ? 'font-extrabold' : 'font-normal'
                    } ${fmt.companyNameItalic ? 'italic' : ''} ${
                      fmt.companyNameUppercase ? 'uppercase' : ''
                    }`}
                    style={{ color: fmt.companyNameColor }}
                  >
                    {businessName}
                  </div>
                  <div className="mt-0.5 text-[10px] leading-tight">
                    {businessAddress}
                  </div>
                  <div className="mt-0.5 text-[10px] leading-tight">
                    {businessContact}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="col-span-4 flex flex-col items-center justify-center px-1 py-1 text-center text-black">
            <div className="text-[8.2px] font-bold tracking-normal whitespace-nowrap text-black uppercase">
              GSTIN / Tax Registration
            </div>
            <div className="mt-0.5 text-[9.8px] font-bold whitespace-nowrap text-black">
              GST No:- {gstNo}
            </div>
            <div className="mt-0.5 text-[9.2px] leading-tight whitespace-nowrap text-black">
              State: {stateName} (Code: {stateCode})
            </div>
          </div>
        </div>

        {/* Buyer & Invoice Details Grid */}
        <div className="grid grid-cols-12 border-b border-black text-[9.8px]">
          {/* Left: Buyer Details */}
          <div className="col-span-7 border-r border-black flex flex-col">
            <div className="border-b border-black px-1.5 py-0.5 text-[10.4px] font-bold">
              Name and Address of the Buyer
            </div>
            <div className="flex-1 min-h-[38px] border-b border-black px-1.5 py-1">
              <div className="text-[10.8px] font-bold">{invoice.customerName}</div>
              {buyerAddress && (
                <div className="mt-0.5 whitespace-pre-line text-[9.6px] leading-tight">
                  {buyerAddress}
                </div>
              )}
            </div>
            <div className="border-b border-black px-1.5 py-0.5 text-[10px] font-bold">
              GST No :- {buyerGstin || 'N/A'}
            </div>
            <div className="grid grid-cols-12">
              <div className="col-span-7 border-r border-black px-1.5 py-0.5">
                State : {buyerState}
              </div>
              <div className="col-span-5 px-1.5 py-0.5 text-center tabular-nums">
                Code: {buyerCode}
              </div>
            </div>
          </div>

          {/* Right: Invoice Details (Origin State removed) */}
          <div className="col-span-5 flex flex-col">
            <div className="border-b border-black px-1.5 py-0.5 text-[10.4px] font-bold">
              Invoice Details
            </div>
            <div className="flex-1 grid grid-rows-4 divide-y divide-black">
              <div className="grid grid-cols-12 items-center">
                <div className="col-span-5 flex h-full items-center border-r border-black px-1.5 py-0.5 font-bold">
                  Invoice No
                </div>
                <div className="col-span-7 px-1.5 py-0.5 font-bold tabular-nums">
                  {invoice.invoiceNumber}
                </div>
              </div>
              <div className="grid grid-cols-12 items-center">
                <div className="col-span-5 flex h-full items-center border-r border-black px-1.5 py-0.5 font-bold">
                  Invoice Date
                </div>
                <div className="col-span-7 px-1.5 py-0.5 tabular-nums">
                  {formatDateDDMMYYYY(invoice.date)}
                </div>
              </div>
              <div className="grid grid-cols-12 items-center">
                <div className="col-span-5 flex h-full items-center border-r border-black px-1.5 py-0.5 font-bold">
                  Due Date
                </div>
                <div className="col-span-7 px-1.5 py-0.5 font-bold tabular-nums">
                  {formatDateDDMMYYYY(invoice.dueDate)}
                </div>
              </div>
              <div className="grid grid-cols-12 items-center">
                <div className="col-span-5 flex h-full items-center border-r border-black px-1.5 py-0.5 font-bold">
                  Date of Supply
                </div>
                <div className="col-span-7 px-1.5 py-0.5 tabular-nums">
                  {formatDateDDMMYYYY(invoice.dateOfSupply || invoice.date)}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Line Items Table (matching PDF column widths, continuous vertical borders, & compact Total footer) */}
        <div className="invoice-items-wrap flex flex-1 flex-col border-b border-black">
          <table className="w-full h-full flex-1 table-fixed border-collapse text-[10px]">
            <thead>
              <tr className="h-[20px] border-b border-black font-bold text-[9.8px]">
                <th className="w-[7%] border-r border-black px-0.5 py-0.5 text-center">
                  Sl No
                </th>
                <th className="w-[40%] border-r border-black px-1.5 py-0.5 text-center">
                  Product Description
                </th>
                <th className="w-[12%] border-r border-black px-1 py-0.5 text-center">
                  HSN Code
                </th>
                <th className="w-[9%] border-r border-black px-0.5 py-0.5 text-center">
                  GST %
                </th>
                <th className="w-[12%] border-r border-black px-1 py-0.5 text-center">
                  Unit Rate
                </th>
                <th className="w-[8%] border-r border-black px-0.5 py-0.5 text-center">
                  Qty
                </th>
                <th className="w-[12%] px-1 py-0.5 text-center">Total</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map((item, idx) => (
                <tr key={item.id || idx} className="h-[19px] align-top">
                  <td className="border-r border-black px-0.5 py-[2px] text-center tabular-nums">
                    {idx + 1}
                  </td>
                  <td
                    className={`border-r border-black px-1.5 py-[2px] break-words ${
                      fmt.textAlign === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    {item.name}
                  </td>
                  <td className="border-r border-black px-1 py-[2px] text-center tabular-nums">
                    {item.hsnCode || '4819'}
                  </td>
                  <td className="border-r border-black px-0.5 py-[2px] text-center tabular-nums">
                    {item.gstRate ?? invoice.taxRate}%
                  </td>
                  <td className="border-r border-black px-1 py-[2px] text-center tabular-nums">
                    {formatNum(item.unitPrice)}
                  </td>
                  <td className="border-r border-black px-0.5 py-[2px] text-center tabular-nums">
                    {item.quantity}
                  </td>
                  <td className="px-1 py-[2px] text-center tabular-nums">
                    {formatNum(getItemTotalWithTax(item))}
                  </td>
                </tr>
              ))}
              <tr className="h-full">
                <td className="border-r border-black px-0.5" />
                <td className="border-r border-black px-1.5" />
                <td className="border-r border-black px-1" />
                <td className="border-r border-black px-0.5" />
                <td className="border-r border-black px-1" />
                <td className="border-r border-black px-0.5" />
                <td className="px-1" />
              </tr>
            </tbody>
            <tfoot>
              <tr className="h-[20px] border-t border-black font-bold text-[10.4px]">
                <td
                  colSpan={5}
                  className="border-r border-black px-1.5 py-0.5 text-center"
                >
                  Total
                </td>
                <td className="border-r border-black px-0.5 py-0.5 text-center tabular-nums">
                  {totalQty}
                </td>
                <td className="px-1 py-0.5 text-center tabular-nums">
                  {formatNum(itemsTotalWithTax)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Lower Section: Band 1 (Terms | Bank), Band 2 (Full-width HSN), Band 3 (Full-width Words), Band 4 (Status/Decl/CustSeal | E. & O.E. + Authorised Signatory) */}
        {/* Band 1: Terms & Conditions (Left 8/12 — single line per term) | Bank Details (Right 4/12) */}
        <div className="grid grid-cols-12 border-b border-black">
          <div className="col-span-8 border-r border-black px-1.5 py-1 text-[7.2px] leading-[1.35]">
            <div
              className={`text-[9.5px] font-bold leading-tight ${
                fmt.headingUppercase ? 'uppercase' : ''
              }`}
            >
              Terms &amp; conditions:
            </div>
            <div
              className={`mt-0.5 ${
                fmt.termsBold ? 'font-bold' : ''
              } ${fmt.termsItalic ? 'italic' : ''}`}
            >
              {(
                settings.termsConditions ||
                '1. Payment terms 100% at the time of dispatch.\n2. Subject to Udupi Jurisdiction only.\n3. Interest @18% p.a. will be charged if the bill is not paid within due date.\n4. No claims will be entertained unless notified within 15 days from the receipt of material.'
              )
                .split('\n')
                .filter((line) => line.trim().length > 0)
                .slice(0, 6)
                .map((line, idx) => (
                  <div key={idx}>{line}</div>
                ))}
            </div>
          </div>

          <div className="col-span-4 px-1.5 py-1 text-[8.6px] font-bold leading-[1.32]">
            <div
              className={`text-[9.4px] ${fmt.headingUppercase ? 'uppercase' : ''}`}
            >
              Bank Details:-
            </div>
            <div className="mt-0.5">Bank: {bankNameLine}</div>
            {bankBranchLine && <div>Branch: {bankBranchLine}</div>}
            <div>A/C NO. {bankAc}</div>
            <div>IFSC: {bankIfsc}</div>
          </div>
        </div>

        {/* Band 2: Full-width HSN Summary Table (matching PDF column widths) */}
        <div className="border-b border-black">
          <table className="w-full table-fixed border-collapse text-center text-[10px]">
            <thead>
              <tr className="border-b border-black font-bold">
                <th
                  rowSpan={2}
                  className="w-[12%] border-r border-black px-1 py-0.5 align-middle"
                >
                  HSN
                </th>
                <th
                  rowSpan={2}
                  className="w-[18%] border-r border-black px-1 py-0.5 align-middle leading-tight"
                >
                  Taxable
                  <br />
                  Value
                </th>
                <th
                  colSpan={2}
                  className="w-[26%] border-r border-black px-1 py-0.5"
                >
                  {cgstHeaderLabel}
                </th>
                <th
                  colSpan={2}
                  className="w-[26%] border-r border-black px-1 py-0.5"
                >
                  {sgstHeaderLabel}
                </th>
                <th
                  rowSpan={2}
                  className="w-[18%] px-1 py-0.5 align-middle"
                >
                  Total
                </th>
              </tr>
              <tr className="border-b border-black font-semibold text-[9.5px]">
                <th className="w-[11%] border-r border-black px-1 py-0.5">Rate</th>
                <th className="w-[15%] border-r border-black px-1 py-0.5">Amount</th>
                <th className="w-[11%] border-r border-black px-1 py-0.5">Rate</th>
                <th className="w-[15%] border-r border-black px-1 py-0.5">Amount</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {hsnGroups.map((g, gIdx) => (
                <tr
                  key={`${g.hsn}-${g.halfRate}`}
                  className={
                    gIdx < hsnGroups.length - 1 ? 'border-b border-black' : ''
                  }
                >
                  <td className="border-r border-black px-1 py-0.5">
                    {g.hsn}
                  </td>
                  <td className="border-r border-black px-1 py-0.5">
                    {formatNum(g.taxable)}
                  </td>
                  <td className="border-r border-black px-1 py-0.5">
                    {g.halfRate.toFixed(2)}%
                  </td>
                  <td className="border-r border-black px-1 py-0.5">
                    {formatNum(g.cgst)}
                  </td>
                  <td className="border-r border-black px-1 py-0.5">
                    {g.halfRate.toFixed(2)}%
                  </td>
                  <td className="border-r border-black px-1 py-0.5">
                    {formatNum(g.sgst)}
                  </td>
                  <td className="px-1 py-0.5">{formatNum(g.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Band 3: Full-width Amount in Words Box */}
        <div className="border-b border-black px-1.5 py-0.5 text-[9px] leading-[1.32]">
          <div>
            Total Tax Amount (in Rupees):{' '}
            <span className="font-normal">
              {amountToIndianWords(totalTaxAmt)}
            </span>
          </div>
          <div className="mt-0.5">
            Invoice Amount (in Rupees):{' '}
            <span className="font-normal">
              {amountToIndianWords(netValue)}
            </span>
          </div>
        </div>

        {/* Band 4: Status + Declaration + Customer Seal (Left 7/12) | E. & O.E. + Authorised Signatory (Right 5/12) */}
        <div className="grid grid-cols-12">
          {/* Left Column */}
          <div className="col-span-7 border-r border-black flex flex-col divide-y divide-black">
            <div className="px-1.5 py-0.5 text-black">
              <div className="flex flex-wrap items-center justify-between gap-1 text-[9.3px]">
                <div>
                  <span className="font-bold">Payment Status: </span>
                  <strong className="text-black">
                    {invoice.status.toUpperCase()}
                  </strong>
                </div>
                <div className="text-[8.6px] tabular-nums text-black">
                  {invoice.paidDate
                    ? `Paid: Rs. ${formatNum(invoice.paidAmount)} (${formatDateDDMMYYYY(invoice.paidDate)})`
                    : `Paid: Rs. ${formatNum(invoice.paidAmount)} | Bal: Rs. ${formatNum(balanceDue)}`}
                </div>
              </div>
              {hasPendingOrOverdue && (
                <div className="mt-0.5 flex items-center justify-between gap-1 text-[7.8px] leading-tight tabular-nums text-black">
                  <span>{pendingOverdueLeftLabel}</span>
                  <span className="font-bold">{pendingOverdueRightLabel}</span>
                </div>
              )}
            </div>

            {/* Declaration strictly inside Left Column (compact fit) */}
            <div className="px-1.5 py-1 text-[7.6px] leading-[1.28]">
              {certText}
            </div>

            {/* Customer's Seal & Signature box (expanded bottom signature space) */}
            <div
              className={`flex flex-col justify-end p-1.5 ${
                hasPendingOrOverdue ? 'min-h-[74px]' : 'min-h-[86px]'
              }`}
            >
              <div className="text-[9.6px] font-bold">
                {customerSealLabel}
              </div>
            </div>
          </div>

          {/* Right Column: Unified E. & O.E. + Authorised Signatory Box */}
          <div className="col-span-5 flex flex-col justify-between p-1.5">
            <div className="text-right text-[9px]">- E. &amp; O.E.</div>
            <div className="mt-1.5 text-center text-[10px] font-bold">
              For {businessName}
            </div>
            <div className="mt-auto pt-3 text-center text-[10px] font-bold">
              {signatoryLabel}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(
    <div
      className="invoice-print-backdrop fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Print or Download ${invoice.invoiceNumber}`}
    >
      <div className="invoice-print-dialog my-auto w-full max-w-[96vw] xl:max-w-[1220px] rounded-lg border border-slate-200 bg-slate-100 shadow-2xl overflow-hidden">
        {/* Toolbar */}
        <div className="invoice-print-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Tax Invoice Preview — {invoice.invoiceNumber}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Invoice
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-teal-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-teal-800"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Close invoice print preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable Tax Invoice Sheet (A4 Landscape: 2 x A5 copies with ~9.7mm equal outer & ~19.4mm center gap, no parting line) */}
        <div className="invoice-print-scroll max-h-[78vh] overflow-auto p-4 sm:p-6">
          <div
            id="printable-invoice-sheet"
            className="relative mx-auto grid w-[1122px] min-h-[794px] grid-cols-2 gap-[72px] bg-white px-[36px] py-[34px] text-black shadow-xs"
          >
            {renderInvoiceCopy(0)}
            {renderInvoiceCopy(1)}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
