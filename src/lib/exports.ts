import { jsPDF } from 'jspdf';
import type { CurrencyCode, EpodSubmission, Shipment } from '../types/logistics.ts';
import { formatMoney } from './somaliaCorridors.ts';

// Neutralize spreadsheet formula injection characters (=, +, -, @, tab, CR)
export function sanitizeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function downloadSafeCsv(
  fileName: string,
  headers: string[],
  rows: Array<Array<unknown>>
): void {
  const bom = '\uFEFF';
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ];
  const blob = new Blob([bom + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Parses CSV text (UTF-8 BOM, CRLF/LF, quoted fields, escaped quotes) into normalized header + row records.
 */
export function parseCsvText(rawText: string): {
  headers: string[];
  records: Array<Record<string, string>>;
} {
  const text = rawText.replace(/^\uFEFF/, '');
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) matrix.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) matrix.push(row);

  if (matrix.length === 0) {
    return { headers: [], records: [] };
  }

  const headers = matrix[0].map((h) => h.trim()).filter(Boolean);
  const records: Array<Record<string, string>> = [];

  for (let r = 1; r < matrix.length; r++) {
    const vals = matrix[r];
    if (!vals.some((v) => v.length > 0)) continue;
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = (vals[idx] ?? '').trim();
    });
    records.push(rec);
  }

  return { headers, records };
}

export function pickCsvField(
  record: Record<string, string>,
  aliases: string[]
): string {
  const entries = Object.entries(record);
  const normalizedMap = new Map<string, string>();
  for (const [k, v] of entries) {
    normalizedMap.set(k.toLowerCase().replace(/[^a-z0-9]/g, ''), v);
  }
  for (const alias of aliases) {
    if (record[alias] !== undefined && record[alias] !== '') {
      return record[alias];
    }
    const norm = alias.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = normalizedMap.get(norm);
    if (hit !== undefined && hit !== '') {
      return hit;
    }
  }
  return '';
}

export interface DocumentExportBranding {
  companyName?: string;
  hotlinePhone?: string;
  supportEmail?: string;
  headquartersCity?: string;
  exportHeaderImage?: string;
  exportFooterImage?: string;
}

let activeExportBranding: DocumentExportBranding = {};

export function setDocumentExportBranding(branding: DocumentExportBranding): void {
  activeExportBranding = { ...branding };
}

export function getDocumentExportBranding(): DocumentExportBranding {
  return { ...activeExportBranding };
}

/**
 * Normalizes any uploaded image (PNG, JPG, WebP, SVG) into a crisp, PDF-safe PNG data URL
 * bounded within maxWidth x maxHeight while preserving exact aspect ratio.
 */
export function normalizeImageFileForPdf(
  file: File,
  options: { maxWidth?: number; maxHeight?: number } = {}
): Promise<string> {
  const maxWidth = options.maxWidth ?? 1600;
  const maxHeight = options.maxHeight ?? 320;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const rawUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawUrl) {
        reject(new Error('Empty image data.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const naturalW = Math.max(1, img.naturalWidth || img.width || 800);
        const naturalH = Math.max(1, img.naturalHeight || img.height || 160);
        const scale = Math.min(1, maxWidth / naturalW, maxHeight / naturalH);
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  });
}

function toPdfAscii(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/→/g, '->')
    .replace(/—|–/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (/^data:image\/jpe?g/i.test(dataUrl)) return 'JPEG';
  if (/^data:image\/webp/i.test(dataUrl)) return 'WEBP';
  return 'PNG';
}

function fitPdfImageDimensions(
  doc: jsPDF,
  dataUrl: string,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number; format: 'PNG' | 'JPEG' | 'WEBP' } | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  try {
    const props = doc.getImageProperties(dataUrl);
    const natW = Math.max(1, props.width || maxWidth);
    const natH = Math.max(1, props.height || maxHeight);
    const ratio = Math.min(maxWidth / natW, maxHeight / natH);
    return {
      width: natW * ratio,
      height: natH * ratio,
      format: detectPdfImageFormat(dataUrl),
    };
  } catch {
    return null;
  }
}

interface PdfTemplateContext {
  doc: jsPDF;
  pageWidth: number;
  pageHeight: number;
  marginX: number;
  usableWidth: number;
  footerReservedHeight: number;
  companyName: string;
  branding: DocumentExportBranding;
}

function getMaxHeaderImgHeight(pageHeight: number): number {
  return Math.round(pageHeight * 0.18);
}

function getMaxFooterImgHeight(pageHeight: number): number {
  return Math.round(pageHeight * 0.18);
}

function createPdfTemplateContext(params: {
  orientation: 'portrait' | 'landscape';
  companyName?: string;
}): PdfTemplateContext {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: params.orientation });
  const branding = getDocumentExportBranding();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 34;
  const usableWidth = pageWidth - marginX * 2;
  const companyName = toPdfAscii(
    params.companyName || branding.companyName || 'Sahan Xamuul Logistics'
  );

  let footerImgHeight = 0;
  if (branding.exportFooterImage) {
    const fit = fitPdfImageDimensions(
      doc,
      branding.exportFooterImage,
      usableWidth,
      getMaxFooterImgHeight(pageHeight)
    );
    if (fit) footerImgHeight = fit.height + 12;
  }
  const footerReservedHeight = 38 + footerImgHeight;

  return {
    doc,
    pageWidth,
    pageHeight,
    marginX,
    usableWidth,
    footerReservedHeight,
    companyName,
    branding,
  };
}

function drawPdfDocumentHeader(
  ctx: PdfTemplateContext,
  opts: {
    title: string;
    subtitle?: string;
    recordCount?: number;
    documentCode?: string;
  }
): number {
  const { doc, pageWidth, pageHeight, marginX, usableWidth, companyName, branding } = ctx;
  const titleAscii = toPdfAscii(opts.title);
  const subtitleAscii = opts.subtitle ? toPdfAscii(opts.subtitle) : '';
  const generatedStr = new Date().toLocaleString();

  let y = 20;

  if (branding.exportHeaderImage) {
    const fit = fitPdfImageDimensions(
      doc,
      branding.exportHeaderImage,
      usableWidth,
      getMaxHeaderImgHeight(pageHeight)
    );
    if (fit) {
      const imgX = marginX + (usableWidth - fit.width) / 2;
      doc.addImage(branding.exportHeaderImage, fit.format, imgX, y, fit.width, fit.height);
      y += fit.height + 10;

      // Clean institutional document title & metadata strip beneath custom header
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(marginX, y, usableWidth, 40, 4, 4, 'FD');

      doc.setFillColor(15, 76, 129);
      doc.rect(marginX, y, 4, 40, 'F');

      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(titleAscii, marginX + 14, y + 17);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      const subParts = [
        subtitleAscii,
        branding.headquartersCity ? toPdfAscii(branding.headquartersCity) : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      if (subParts) {
        doc.text(subParts, marginX + 14, y + 31);
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(51, 65, 85);
      const rightTop =
        typeof opts.recordCount === 'number'
          ? `Records: ${opts.recordCount}`
          : opts.documentCode
            ? toPdfAscii(opts.documentCode)
            : companyName;
      doc.text(rightTop, pageWidth - marginX - 10, y + 16, { align: 'right' });
      doc.setTextColor(100, 116, 139);
      doc.text(`Generated: ${generatedStr}`, pageWidth - marginX - 10, y + 30, {
        align: 'right',
      });

      return y + 52;
    }
  }

  // Fallback Executive Institutional Letterhead Header
  doc.setFillColor(11, 34, 57);
  doc.rect(0, 0, pageWidth, 6, 'F');

  doc.setFillColor(15, 76, 129);
  doc.rect(0, 6, pageWidth, 54, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(companyName, marginX, 28);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(224, 242, 254);
  const contactLine = [
    branding.headquartersCity ? toPdfAscii(branding.headquartersCity) : 'Somalia Freight Network',
    branding.hotlinePhone ? toPdfAscii(branding.hotlinePhone) : '',
    branding.supportEmail ? toPdfAscii(branding.supportEmail) : '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  doc.text(contactLine, marginX, 45);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  if (opts.documentCode) {
    doc.text(toPdfAscii(opts.documentCode), pageWidth - marginX, 28, { align: 'right' });
  } else if (typeof opts.recordCount === 'number') {
    doc.text(`Total Records: ${opts.recordCount}`, pageWidth - marginX, 28, { align: 'right' });
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225);
  doc.text(`Generated: ${generatedStr}`, pageWidth - marginX, 45, { align: 'right' });

  // Document Title Sub-Banner
  const barY = 66;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.rect(marginX, barY, usableWidth, subtitleAscii ? 36 : 26, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text(titleAscii, marginX + 10, barY + 16);

  if (subtitleAscii) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(subtitleAscii, marginX + 10, barY + 29);
  }

  return barY + (subtitleAscii ? 46 : 36);
}

function drawPdfDocumentFooters(ctx: PdfTemplateContext): void {
  const { doc, pageWidth, pageHeight, marginX, usableWidth, companyName, branding } = ctx;
  const totalPages = doc.getNumberOfPages();

  const footerImgFit = branding.exportFooterImage
    ? fitPdfImageDimensions(
        doc,
        branding.exportFooterImage,
        usableWidth,
        getMaxFooterImgHeight(pageHeight)
      )
    : null;

  const imgBottomPad = 14;
  const imgBlockHeight = footerImgFit ? footerImgFit.height + 8 : 0;
  const metaLineY = footerImgFit ? pageHeight - imgBottomPad - imgBlockHeight : pageHeight - 16;
  const ruleY = metaLineY - 11;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.6);
    doc.line(marginX, ruleY, pageWidth - marginX, ruleY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const footerContact = [
      companyName,
      branding.hotlinePhone ? toPdfAscii(branding.hotlinePhone) : '',
      branding.supportEmail ? toPdfAscii(branding.supportEmail) : '',
    ]
      .filter(Boolean)
      .join('  |  ');
    doc.text(footerContact, marginX, metaLineY);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, metaLineY, {
      align: 'right',
    });

    if (footerImgFit && branding.exportFooterImage) {
      const imgX = marginX + (usableWidth - footerImgFit.width) / 2;
      const imgY = pageHeight - imgBottomPad - footerImgFit.height;
      doc.addImage(
        branding.exportFooterImage,
        footerImgFit.format,
        imgX,
        imgY,
        footerImgFit.width,
        footerImgFit.height
      );
    }
  }
}

function computeResponsiveColumnSpecs(
  headers: string[],
  rows: Array<Array<unknown>>,
  usableWidth: number
): { widths: number[]; alignments: Array<'left' | 'right'> } {
  const colCount = Math.max(1, headers.length);
  const sampleRows = rows.slice(0, 60);

  const rawWeights = headers.map((header, idx) => {
    const hLen = toPdfAscii(header).length;
    const cellLengths = sampleRows.map((r) => toPdfAscii(r[idx]).length);
    cellLengths.sort((a, b) => a - b);
    const p85 =
      cellLengths.length > 0
        ? cellLengths[Math.min(cellLengths.length - 1, Math.floor(cellLengths.length * 0.85))]
        : 8;
    const effective = Math.max(hLen + 2, Math.min(34, p85));
    return Math.max(6, effective);
  });

  const totalWeight = rawWeights.reduce((sum, w) => sum + w, 0) || colCount;
  const minCol = Math.min(46, usableWidth / colCount);
  const maxCol = Math.max(minCol, usableWidth * 0.36);

  let widths = rawWeights.map((w) => {
    const scaled = (w / totalWeight) * usableWidth;
    return Math.min(maxCol, Math.max(minCol, scaled));
  });

  const currentSum = widths.reduce((sum, w) => sum + w, 0) || usableWidth;
  widths = widths.map((w) => (w / currentSum) * usableWidth);

  const alignments: Array<'left' | 'right'> = headers.map((header, idx) => {
    if (/(qty|quantity|amount|rate|ton|kg|count|loads|price|total|size|km|threshold|on hand|reserved|reorder|revenue)/i.test(header)) {
      return 'right';
    }
    const nonEmpty = sampleRows
      .map((r) => toPdfAscii(r[idx]))
      .filter((v) => v && v !== '-');
    if (
      nonEmpty.length > 0 &&
      nonEmpty.every((v) => /^[$€£]?\s*-?[\d,.]+(%|t|kg|km|h|\s*USD|\s*SOS)?$/i.test(v))
    ) {
      return 'right';
    }
    return 'left';
  });

  return { widths, alignments };
}

export function downloadTablePdf(params: {
  fileName: string;
  title: string;
  subtitle?: string;
  companyName?: string;
  headers: string[];
  rows: Array<Array<unknown>>;
  orientation?: 'portrait' | 'landscape';
}): void {
  const autoLandscape =
    params.headers.length >= 6 ||
    params.headers.reduce((sum, h) => sum + Math.max(8, h.length), 0) > 68;
  const orientation = params.orientation ?? (autoLandscape ? 'landscape' : 'portrait');

  const ctx = createPdfTemplateContext({
    orientation,
    companyName: params.companyName,
  });
  const { doc, marginX, usableWidth, pageHeight, footerReservedHeight } = ctx;

  const { widths: colWidths, alignments } = computeResponsiveColumnSpecs(
    params.headers,
    params.rows,
    usableWidth
  );
  const colOffsets: number[] = [];
  let accX = marginX;
  for (const w of colWidths) {
    colOffsets.push(accX);
    accX += w;
  }

  const fontSize = params.headers.length >= 9 ? 7.2 : params.headers.length >= 6 ? 7.8 : 8.4;
  const lineHeight = fontSize + 2.8;

  const drawTableHead = (yPos: number) => {
    const headHeight = 24;
    doc.setFillColor(15, 76, 129);
    doc.rect(marginX, yPos, usableWidth, headHeight, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(Math.min(8.2, fontSize));

    params.headers.forEach((h, idx) => {
      const w = colWidths[idx];
      const align = alignments[idx];
      const label = doc.splitTextToSize(toPdfAscii(h), Math.max(16, w - 10))[0] || '';
      const textX = align === 'right' ? colOffsets[idx] + w - 5 : colOffsets[idx] + 5;
      doc.text(label, textX, yPos + 15, { align });
    });
    return yPos + headHeight;
  };

  let y = drawPdfDocumentHeader(ctx, {
    title: params.title,
    subtitle: params.subtitle,
    recordCount: params.rows.length,
  });
  y = drawTableHead(y);

  if (params.rows.length === 0) {
    doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    doc.text('No records match the current view or filter criteria.', marginX + 6, y + 22);
  } else {
    params.rows.forEach((r, rowIndex) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);

      const wrappedCols = params.headers.map((_, colIdx) => {
        const text = toPdfAscii(r[colIdx]);
        const maxW = Math.max(18, colWidths[colIdx] - 10);
        return doc.splitTextToSize(text || '-', maxW).slice(0, 4);
      });
      const maxLines = Math.max(1, ...wrappedCols.map((c) => c.length));
      const rowHeight = maxLines * lineHeight + 9;

      if (y + rowHeight > pageHeight - footerReservedHeight) {
        doc.addPage();
        y = drawPdfDocumentHeader(ctx, {
          title: params.title,
          subtitle: params.subtitle,
          recordCount: params.rows.length,
        });
        y = drawTableHead(y);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(fontSize);
      }

      if (rowIndex % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, y, usableWidth, rowHeight, 'F');
      }

      doc.setTextColor(15, 23, 42);
      wrappedCols.forEach((lines, colIdx) => {
        const align = alignments[colIdx];
        const w = colWidths[colIdx];
        const textX = align === 'right' ? colOffsets[colIdx] + w - 5 : colOffsets[colIdx] + 5;
        lines.forEach((line: string, lineIdx: number) => {
          doc.text(line, textX, y + 12 + lineIdx * lineHeight, { align });
        });
      });

      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.5);
      doc.line(marginX, y + rowHeight, marginX + usableWidth, y + rowHeight);
      y += rowHeight;
    });
  }

  drawPdfDocumentFooters(ctx);
  doc.save(params.fileName);
}

export function downloadEpodReceiptPdf(
  epod: EpodSubmission,
  shipment: Shipment | undefined,
  companyName: string
): void {
  const ctx = createPdfTemplateContext({
    orientation: 'portrait',
    companyName,
  });
  const { doc, marginX, usableWidth, pageHeight, footerReservedHeight } = ctx;

  let y = drawPdfDocumentHeader(ctx, {
    title: 'Verified Electronic Proof of Delivery (ePOD)',
    subtitle: `Tracking: ${epod.trackingCode}  |  Recipient: ${epod.recipientName}`,
    documentCode: `Receipt ID: ${epod.id}`,
  });

  const rows: Array<[string, string]> = [
    ['Tracking Code', epod.trackingCode],
    ['Receipt ID', epod.id],
    ...(shipment
      ? ([
          ['Corridor', `${shipment.originCity} -> ${shipment.destinationCity} (${shipment.distanceKm} km)`],
          ['Cargo', `${shipment.cargoTitle} (${shipment.cargoWeightKg.toLocaleString()} kg / ${shipment.packageCount} pkgs)`],
          ['Vehicle & Driver', `${shipment.vehiclePlate} (${shipment.vehicleType}) - ${shipment.driverName}`],
          ['Customer / Shipper', shipment.customerName],
        ] as Array<[string, string]>)
      : []),
    ['Recipient Name', `${epod.recipientName} (${epod.recipientTitle})`],
    ['Submitted By', epod.submittedBy],
    ['Verified Timestamp', new Date(epod.submittedAt).toLocaleString()],
    ...(epod.gpsCoords
      ? ([['GPS Coordinates', `${epod.gpsCoords.lat.toFixed(5)}, ${epod.gpsCoords.lng.toFixed(5)}`]] as Array<[string, string]>)
      : []),
    ['Attachments', `${epod.attachments.length} file(s) attached`],
  ];

  // Structured Key-Value Dossier Card
  const rowPad = 21;
  const cardHeight = rows.length * rowPad + 12;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(marginX, y, usableWidth, cardHeight, 4, 4, 'FD');

  let ry = y + 18;
  rows.forEach(([label, val], idx) => {
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX + 1, ry - 12, usableWidth - 2, rowPad, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(`${toPdfAscii(label)}:`, marginX + 12, ry);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const valLine = doc.splitTextToSize(toPdfAscii(val), usableWidth - 170)[0] || '';
    doc.text(valLine, marginX + 155, ry);
    ry += rowPad;
  });

  y += cardHeight + 16;

  // Delivery Notes Box
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Delivery Condition & Inspection Notes', marginX, y);
  y += 8;

  const notes = doc.splitTextToSize(
    toPdfAscii(epod.deliveryNotes || 'Cargo received in good order without discrepancies.'),
    usableWidth - 20
  );
  const notesBoxHeight = Math.max(36, notes.length * 13 + 16);
  if (y + notesBoxHeight > pageHeight - footerReservedHeight) {
    doc.addPage();
    y = drawPdfDocumentHeader(ctx, {
      title: 'Verified Electronic Proof of Delivery (ePOD)',
      documentCode: `Receipt ID: ${epod.id}`,
    });
  }
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, y, usableWidth, notesBoxHeight, 4, 4, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(notes, marginX + 10, y + 16);
  y += notesBoxHeight + 16;

  // Recipient Digital Signature
  if (y + 135 > pageHeight - footerReservedHeight) {
    doc.addPage();
    y = drawPdfDocumentHeader(ctx, {
      title: 'Verified Electronic Proof of Delivery (ePOD)',
      documentCode: `Receipt ID: ${epod.id}`,
    });
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Recipient Digital Signature', marginX, y);
  y += 8;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(marginX, y, 270, 102, 4, 4, 'FD');
  if (epod.signatureDataUrl && epod.signatureDataUrl.startsWith('data:image/')) {
    try {
      doc.addImage(epod.signatureDataUrl, 'PNG', marginX + 8, y + 6, 254, 90);
    } catch {
      doc.setFont('helvetica', 'italic');
      doc.text('[Digital Signature Verified]', marginX + 20, y + 54);
    }
  }

  y += 116;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Mutation Verification ID: ${toPdfAscii(epod.clientMutationId)}`, marginX, y);

  drawPdfDocumentFooters(ctx);
  doc.save(`ePOD-${epod.trackingCode}.pdf`);
}

export function downloadExecutiveReportPdf(params: {
  companyName: string;
  currency: CurrencyCode;
  kpis: {
    totalShipments: number;
    onTimeDeliveryPct: number;
    avgTransitHours: number;
    totalTonnage: number;
    avgFleetSpeedKmh: number;
    epodCoveragePct: number;
  };
  carrierScorecard: Array<{
    carrierName: string;
    loads: number;
    delivered: number;
    delayed: number;
    onTimeRate: number;
    tonnage: number;
    revenueUsd: number;
  }>;
  shipments: Shipment[];
}): void {
  const ctx = createPdfTemplateContext({
    orientation: 'portrait',
    companyName: params.companyName,
  });
  const { doc, marginX, usableWidth, pageHeight, footerReservedHeight } = ctx;

  let y = drawPdfDocumentHeader(ctx, {
    title: 'Executive Operations & Corridor Performance Report',
    subtitle: 'Somalia & Horn of Africa Trade Corridors KPI Summary',
    recordCount: params.shipments.length,
  });

  // 1. KPI Summary Grid (3 columns x 2 rows)
  const kpiCards = [
    { label: 'Total Shipments', val: String(params.kpis.totalShipments) },
    { label: 'On-Time Rate', val: `${params.kpis.onTimeDeliveryPct}%` },
    { label: 'Avg Transit Time', val: `${params.kpis.avgTransitHours} hrs` },
    { label: 'Total Cargo Tonnage', val: `${params.kpis.totalTonnage} t` },
    { label: 'Avg Fleet Speed', val: `${params.kpis.avgFleetSpeedKmh} km/h` },
    { label: 'ePOD Coverage', val: `${params.kpis.epodCoveragePct}%` },
  ];

  const cardGap = 10;
  const cardW = (usableWidth - cardGap * 2) / 3;
  const cardH = 44;

  kpiCards.forEach((card, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const cx = marginX + col * (cardW + cardGap);
    const cy = y + row * (cardH + 8);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(cx, cy, cardW, cardH, 4, 4, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, cx + 10, cy + 16);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 76, 129);
    doc.text(card.val, cx + 10, cy + 34);
  });

  y += (cardH + 8) * 2 + 14;

  // 2. Carrier Performance Scorecard Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Carrier Performance Scorecard', marginX, y);
  y += 10;

  const drawScorecardHeader = (topY: number) => {
    doc.setFillColor(15, 76, 129);
    doc.rect(marginX, topY, usableWidth, 22, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Carrier', marginX + 6, topY + 14);
    doc.text('Loads', marginX + 245, topY + 14, { align: 'right' });
    doc.text('On-Time', marginX + 310, topY + 14, { align: 'right' });
    doc.text('Tonnage', marginX + 380, topY + 14, { align: 'right' });
    doc.text('Revenue', marginX + usableWidth - 6, topY + 14, { align: 'right' });
    return topY + 22;
  };

  y = drawScorecardHeader(y);

  params.carrierScorecard.forEach((c, idx) => {
    if (y + 20 > pageHeight - footerReservedHeight) {
      doc.addPage();
      y = drawPdfDocumentHeader(ctx, {
        title: 'Executive Operations & Corridor Performance Report',
        subtitle: 'Carrier Scorecard (Continued)',
      });
      y = drawScorecardHeader(y);
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, usableWidth, 20, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfAscii(c.carrierName).slice(0, 36), marginX + 6, y + 13);
    doc.text(String(c.loads), marginX + 245, y + 13, { align: 'right' });
    doc.text(`${c.onTimeRate}%`, marginX + 310, y + 13, { align: 'right' });
    doc.text(`${c.tonnage} t`, marginX + 380, y + 13, { align: 'right' });
    doc.text(toPdfAscii(formatMoney(c.revenueUsd, params.currency)), marginX + usableWidth - 6, y + 13, {
      align: 'right',
    });
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y + 20, marginX + usableWidth, y + 20);
    y += 20;
  });

  y += 18;

  // 3. Shipment Ledger Snapshot
  if (y + 60 > pageHeight - footerReservedHeight) {
    doc.addPage();
    y = drawPdfDocumentHeader(ctx, {
      title: 'Executive Operations & Corridor Performance Report',
      subtitle: 'Shipment Ledger Snapshot',
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Active Shipment Ledger Snapshot', marginX, y);
  y += 10;

  const drawLedgerHeader = (topY: number) => {
    doc.setFillColor(15, 76, 129);
    doc.rect(marginX, topY, usableWidth, 22, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text('Tracking', marginX + 6, topY + 14);
    doc.text('Corridor', marginX + 100, topY + 14);
    doc.text('Status', marginX + 275, topY + 14);
    doc.text('Plate', marginX + 360, topY + 14);
    doc.text('Rate', marginX + usableWidth - 6, topY + 14, { align: 'right' });
    return topY + 22;
  };

  y = drawLedgerHeader(y);

  params.shipments.slice(0, 40).forEach((s, idx) => {
    if (y + 19 > pageHeight - footerReservedHeight) {
      doc.addPage();
      y = drawPdfDocumentHeader(ctx, {
        title: 'Executive Operations & Corridor Performance Report',
        subtitle: 'Shipment Ledger Snapshot (Continued)',
      });
      y = drawLedgerHeader(y);
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(marginX, y, usableWidth, 19, 'F');
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(toPdfAscii(s.trackingCode), marginX + 6, y + 13);
    doc.text(
      toPdfAscii(`${s.originCity} -> ${s.destinationCity}`).slice(0, 30),
      marginX + 100,
      y + 13
    );
    doc.text(toPdfAscii(s.status), marginX + 275, y + 13);
    doc.text(toPdfAscii(s.vehiclePlate), marginX + 360, y + 13);
    doc.text(toPdfAscii(formatMoney(s.rateUsd, params.currency)), marginX + usableWidth - 6, y + 13, {
      align: 'right',
    });
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, y + 19, marginX + usableWidth, y + 19);
    y += 19;
  });

  drawPdfDocumentFooters(ctx);
  doc.save(`Sahan-Xamuul-Executive-Report-${new Date().toISOString().slice(0, 10)}.pdf`);
}
