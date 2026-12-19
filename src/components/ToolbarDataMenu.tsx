import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import { useTranslation } from '../context/LocaleContext.tsx';
import {
  downloadSafeCsv,
  downloadTablePdf,
  getDocumentExportBranding,
  parseCsvText,
} from '../lib/exports.ts';
import { FormModal } from './FormModal.tsx';

export interface ExportDatasetConfig {
  fileNameBase: string;
  pdfTitle: string;
  pdfSubtitle?: string;
  companyName?: string;
  headers: string[];
  rows: Array<Array<unknown>>;
  orientation?: 'portrait' | 'landscape';
  onCustomPdf?: () => void;
  onAfterExport?: (format: 'pdf' | 'csv') => void;
  disabled?: boolean;
}

export interface BulkImportConfig {
  entityLabel: string;
  templateFileName: string;
  templateHeaders: string[];
  templateSampleRows: Array<Array<unknown>>;
  instructions?: string;
  onImportRows: (
    records: Array<Record<string, string>>
  ) => Promise<{ imported: number; skipped?: number; message?: string }>;
  disabled?: boolean;
}

interface ToolbarDataMenuProps {
  exportConfig?: ExportDatasetConfig;
  importConfig?: BulkImportConfig;
  variant?: 'banner-glass' | 'light-glass';
}

export const ToolbarDataMenu: React.FC<ToolbarDataMenuProps> = ({
  exportConfig,
  importConfig,
  variant = 'banner-glass',
}) => {
  const { tr } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [parsedHeaders, setParsedHeaders] = useState<string[]>([]);
  const [parsedRecords, setParsedRecords] = useState<Array<Record<string, string>>>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const dropdownRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  if (!exportConfig && !importConfig) return null;

  const btnClass =
    variant === 'banner-glass'
      ? 'h-8 inline-flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/12 hover:bg-white/22 hover:border-white/50 px-2.5 text-[11px] font-semibold text-white/95 shadow-2xs backdrop-blur-md transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed'
      : 'h-8 inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white/85 dark:bg-slate-900/85 hover:bg-slate-50 dark:hover:bg-slate-800 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shadow-2xs transition-all cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed';

  const handleDownloadCsv = () => {
    if (!exportConfig) return;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadSafeCsv(
      `${exportConfig.fileNameBase}-${stamp}.csv`,
      exportConfig.headers,
      exportConfig.rows
    );
    setMenuOpen(false);
    exportConfig.onAfterExport?.('csv');
  };

  const handleDownloadPdf = () => {
    if (!exportConfig) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (exportConfig.onCustomPdf) {
      exportConfig.onCustomPdf();
    } else {
      downloadTablePdf({
        fileName: `${exportConfig.fileNameBase}-${stamp}.pdf`,
        title: exportConfig.pdfTitle,
        subtitle: exportConfig.pdfSubtitle,
        companyName: exportConfig.companyName,
        headers: exportConfig.headers,
        rows: exportConfig.rows,
        orientation: exportConfig.orientation,
      });
    }
    setMenuOpen(false);
    exportConfig.onAfterExport?.('pdf');
  };

  const resetImportState = () => {
    setSelectedFileName(null);
    setParsedHeaders([]);
    setParsedRecords([]);
    setParseError(null);
    setImportResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleOpenImportModal = () => {
    resetImportState();
    setImportModalOpen(true);
  };

  const handleDownloadTemplate = () => {
    if (!importConfig) return;
    downloadSafeCsv(
      importConfig.templateFileName,
      importConfig.templateHeaders,
      importConfig.templateSampleRows
    );
  };

  const handleFileChange = async (file: File | undefined) => {
    setImportResult(null);
    setParseError(null);
    if (!file) return;
    try {
      const text = await file.text();
      const { headers, records } = parseCsvText(text);
      if (headers.length === 0 || records.length === 0) {
        setSelectedFileName(file.name);
        setParsedHeaders(headers);
        setParsedRecords([]);
        setParseError(tr('The selected CSV file has no data rows. Download the template and add at least one row.'));
        return;
      }
      if (records.length > 500) {
        setSelectedFileName(file.name);
        setParsedHeaders(headers);
        setParsedRecords(records.slice(0, 500));
        setParseError(tr('Maximum 500 rows per batch; only the first 500 rows are queued.'));
        return;
      }
      setSelectedFileName(file.name);
      setParsedHeaders(headers);
      setParsedRecords(records);
    } catch {
      setParseError(tr('Unable to read the uploaded CSV file.'));
    }
  };

  const handleSubmitImport = async () => {
    if (!importConfig || parsedRecords.length === 0) return;
    setImporting(true);
    setImportResult(null);
    try {
      const res = await importConfig.onImportRows(parsedRecords);
      setImportResult({
        tone: 'success',
        text:
          res.message ||
          tr('Imported {0} record(s) into {1}.', res.imported, importConfig.entityLabel) +
            (res.skipped && res.skipped > 0 ? ` (${tr('{0} skipped', res.skipped)})` : ''),
      });
      setParsedRecords([]);
      setParsedHeaders([]);
      setSelectedFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      setImportResult({
        tone: 'error',
        text: err instanceof Error ? err.message : tr('Bulk import failed.'),
      });
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      {exportConfig && (
        <div className="relative" ref={dropdownRef}>
          <button
            type="button"
            disabled={exportConfig.disabled}
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className={btnClass}
          >
            <Download className="h-3.5 w-3.5" />
            <span>{tr('Export')}</span>
            <ChevronDown className={`h-3 w-3 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute end-0 mt-1.5 w-56 rounded-xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-[#0D1526] shadow-xl p-1.5 z-50 text-xs"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  setPreviewOpen(true);
                }}
                className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-start font-medium text-slate-700 dark:text-slate-200 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/30 hover:text-[#0F4C81] dark:hover:text-sky-300 transition-colors cursor-pointer"
              >
                <Eye className="h-4 w-4 text-[#0F4C81] dark:text-sky-400 shrink-0" />
                <div>
                  <p className="font-semibold">{tr('Preview Template')}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {tr('Header, table & footer layout')}
                  </p>
                </div>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={handleDownloadPdf}
                className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-start font-medium text-slate-700 dark:text-slate-200 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/30 hover:text-[#0F4C81] dark:hover:text-sky-300 transition-colors cursor-pointer"
              >
                <FileText className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <div>
                  <p className="font-semibold">{tr('Download PDF')}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {tr('Official A4 report (.pdf)')}
                  </p>
                </div>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={handleDownloadCsv}
                className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-start font-medium text-slate-700 dark:text-slate-200 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/30 hover:text-[#0F4C81] dark:hover:text-sky-300 transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <div>
                  <p className="font-semibold">{tr('Download CSV')}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {tr('Spreadsheet export (.csv)')}
                  </p>
                </div>
              </button>
            </div>
          )}
        </div>
      )}

      {importConfig && (
        <button
          type="button"
          disabled={importConfig.disabled}
          onClick={handleOpenImportModal}
          className={btnClass}
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{tr('Bulk Import')}</span>
        </button>
      )}

      {importConfig && (
        <FormModal
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          title={tr('Bulk Import — {0}', importConfig.entityLabel)}
          subtitle={tr('Download the CSV template, fill in your rows, and upload to batch import.')}
          icon={<Upload className="h-4 w-4" />}
          size="lg"
        >
          <div className="space-y-4 text-xs">
            {/* Step 1: CSV Template */}
            <div className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {tr('1. Download CSV Template')}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {importConfig.instructions ||
                      tr('Keep the header column names unchanged when adding records in Excel or Google Sheets.')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="h-9 inline-flex items-center gap-1.5 rounded-lg border border-[#0F4C81]/30 dark:border-sky-500/40 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-[#0F4C81] dark:text-sky-400 hover:bg-[#EFF6FC] dark:hover:bg-[#0F4C81]/20 transition-colors cursor-pointer shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{tr('Download Template (.csv)')}</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {importConfig.templateHeaders.map((hdr) => (
                  <span
                    key={hdr}
                    dir="ltr"
                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-300"
                  >
                    {hdr}
                  </span>
                ))}
              </div>
            </div>

            {/* Step 2: Upload Filled CSV */}
            <div className="space-y-2.5">
              <p className="font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                {tr('2. Upload Filled CSV File')}
              </p>
              <label className="flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-950/30 hover:border-[#0F4C81]/60 dark:hover:border-sky-500/60 px-4 py-6 text-center cursor-pointer transition-colors">
                <Upload className="h-6 w-6 text-[#0F4C81] dark:text-sky-400" />
                <div>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    {selectedFileName ? selectedFileName : tr('Click to select a .csv file')}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {parsedRecords.length > 0
                      ? tr('{0} valid data row(s) ready to import.', parsedRecords.length)
                      : tr('UTF-8 CSV files up to 500 records per batch')}
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => void handleFileChange(e.target.files?.[0])}
                />
              </label>

              {selectedFileName && (
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span dir="ltr" className="font-mono">{selectedFileName}</span>
                  <button
                    type="button"
                    onClick={resetImportState}
                    className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                    <span>{tr('Clear file')}</span>
                  </button>
                </div>
              )}
            </div>

            {parseError && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 text-amber-900 dark:text-amber-200">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {importResult && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 ${
                  importResult.tone === 'success'
                    ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
                    : 'border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
                }`}
              >
                {importResult.tone === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <span>{importResult.text}</span>
              </div>
            )}

            {/* Preview first 5 rows */}
            {parsedRecords.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  {tr('Preview ({0} total row(s))', parsedRecords.length)}
                </p>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto max-h-48">
                  <table className="w-full text-start text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        {parsedHeaders.slice(0, 6).map((h) => (
                          <th key={h} className="px-3 py-2 font-semibold whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                      {parsedRecords.slice(0, 5).map((rec, idx) => (
                        <tr key={idx}>
                          {parsedHeaders.slice(0, 6).map((h) => (
                            <td key={h} className="px-3 py-1.5 text-slate-700 dark:text-slate-300 whitespace-nowrap max-w-[160px] truncate">
                              {rec[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {tr('Close')}
              </button>
              <button
                type="button"
                disabled={importing || parsedRecords.length === 0}
                onClick={() => void handleSubmitImport()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0C3D68] disabled:opacity-50 cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>
                  {importing
                    ? tr('Importing...')
                    : tr('Import {0} Record(s)', parsedRecords.length)}
                </span>
              </button>
            </div>
          </div>
        </FormModal>
      )}

      {exportConfig && previewOpen && (() => {
        const branding = getDocumentExportBranding();
        const orgName = exportConfig.companyName || branding.companyName || 'Sahan Xamuul Logistics';
        const previewRows = exportConfig.rows.slice(0, 50);

        return (
          <FormModal
            open={previewOpen}
            onClose={() => setPreviewOpen(false)}
            title={tr('Document Export Preview')}
            subtitle={tr('{0} · {1} record(s)', exportConfig.pdfTitle, exportConfig.rows.length)}
            icon={<FileText className="h-4 w-4" />}
            size="2xl"
          >
            <div className="space-y-4">
              {/* Responsive Institutional Document Sheet */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white text-slate-900 shadow-sm overflow-hidden">
                {/* Document Header: Uploaded Letterhead OR Corporate Fallback */}
                {branding.exportHeaderImage ? (
                  <div className="p-4 sm:p-5 border-b border-slate-200 bg-white space-y-3">
                    <div className="flex justify-center">
                      <img
                        src={branding.exportHeaderImage}
                        alt={tr('Institution Document Header')}
                        className="w-full max-h-36 object-contain"
                      />
                    </div>
                    <div className="rounded-lg border border-slate-200 border-s-4 border-s-[#0F4C81] bg-slate-50/90 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-display text-sm sm:text-base font-bold text-slate-900 truncate">
                          {exportConfig.pdfTitle}
                        </h4>
                        <p className="text-[11px] text-slate-600 truncate">
                          {[exportConfig.pdfSubtitle, branding.headquartersCity]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-start sm:text-end font-mono text-[11px] text-slate-600 shrink-0">
                        <p className="font-semibold text-slate-800">
                          {tr('Records: {0}', exportConfig.rows.length)}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {new Date().toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="border-b border-slate-200">
                    <div className="h-1.5 bg-[#0B2239]" />
                    <div className="bg-[#0F4C81] text-white px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-display text-base font-bold tracking-tight truncate">
                          {orgName}
                        </p>
                        <p className="text-[11px] text-sky-100/90 truncate">
                          {[
                            branding.headquartersCity || tr('Somalia Freight Network'),
                            branding.hotlinePhone,
                            branding.supportEmail,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="text-start sm:text-end text-[11px] font-mono shrink-0">
                        <p className="font-semibold text-white">
                          {tr('Total Records: {0}', exportConfig.rows.length)}
                        </p>
                        <p className="text-sky-100/80 text-[10px]">
                          {new Date().toLocaleString()}
                        </p>
                      </div>
                    </div>
                    <div className="bg-slate-50 px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                      <h4 className="font-display text-xs sm:text-sm font-bold text-slate-900">
                        {exportConfig.pdfTitle}
                      </h4>
                      {exportConfig.pdfSubtitle && (
                        <span className="text-[11px] text-slate-500">
                          {exportConfig.pdfSubtitle}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Responsive Document Body Table */}
                <div className="p-4 sm:p-5">
                  <div className="rounded-lg border border-slate-200 overflow-x-auto max-h-[340px]">
                    <table className="w-full text-start text-[11px] border-collapse">
                      <thead className="sticky top-0 bg-[#0F4C81] text-white">
                        <tr>
                          {exportConfig.headers.map((h) => (
                            <th
                              key={h}
                              className="px-3 py-2 font-semibold whitespace-nowrap text-start"
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {previewRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={exportConfig.headers.length}
                              className="px-4 py-8 text-center text-slate-500 italic"
                            >
                              {tr('No records available for export.')}
                            </td>
                          </tr>
                        ) : (
                          previewRows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={rIdx % 2 === 1 ? 'bg-slate-50/80' : 'bg-white'}
                            >
                              {exportConfig.headers.map((_, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-3 py-2 text-slate-800 align-top max-w-[220px] break-words"
                                >
                                  {row[cIdx] === null || row[cIdx] === undefined || row[cIdx] === ''
                                    ? '—'
                                    : String(row[cIdx])}
                                </td>
                              ))}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                  {exportConfig.rows.length > previewRows.length && (
                    <p className="mt-2 text-[11px] text-slate-500">
                      {tr(
                        'Showing first {0} of {1} rows in preview; downloaded PDF/CSV includes all rows.',
                        previewRows.length,
                        exportConfig.rows.length
                      )}
                    </p>
                  )}
                </div>

                {/* Document Footer: Uploaded Institution Footer OR Corporate Metadata */}
                <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-slate-200 bg-slate-50/50 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span>
                      {[orgName, branding.hotlinePhone, branding.supportEmail]
                        .filter(Boolean)
                        .join(' | ')}
                    </span>
                    <span className="font-mono font-semibold text-slate-700">
                      {tr('Page 1 of 1')}
                    </span>
                  </div>
                  {branding.exportFooterImage && (
                    <div className="flex justify-center pt-1">
                      <img
                        src={branding.exportFooterImage}
                        alt={tr('Institution Document Footer')}
                        className="w-full max-h-36 object-contain"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Preview Modal Actions */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {branding.exportHeaderImage || branding.exportFooterImage
                    ? tr('Using uploaded institution header/footer from Settings.')
                    : tr('Upload a custom institution header or footer in Settings > Company & Workflow.')}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPreviewOpen(false)}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {tr('Close')}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>{tr('Download CSV')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleDownloadPdf();
                      setPreviewOpen(false);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F4C81] hover:bg-[#0C3D68] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>{tr('Download PDF')}</span>
                  </button>
                </div>
              </div>
            </div>
          </FormModal>
        );
      })()}
    </div>
  );
};
