'use client';

import { intlLocale } from '@/lib/format';
import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, Download, FileSpreadsheet, RefreshCw, Upload } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/states';
import { useToast } from '@/components/ui/Toast';
import { humanError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { DATA_IMPORT_RESOURCES, DataImportPreview, DataImportResource, ImportMode, downloadDataImportTemplate, executeDataImport, importErrorsCsv, isDataImportResource, previewDataImport } from '@/features/imports/asset-import-api';
import { IMPORT_FIELD_LABELS, IMPORT_RESOURCE_COLUMNS, IMPORT_RESOURCE_LABELS } from '@/features/imports/import-resource';

const MAX_VISIBLE_ERRORS = 100;

export default function ImportDataPage() {
  const { t, locale } = useI18n();
  const searchParams = useSearchParams();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [resource, setResource] = useState<DataImportResource>(() => isDataImportResource(searchParams.get('resource')) ? searchParams.get('resource') as DataImportResource : 'assets');
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<ImportMode>('create');
  const [preview, setPreview] = useState<DataImportPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const fromQuery = searchParams.get('resource');
    if (isDataImportResource(fromQuery)) { setResource(fromQuery); setFile(null); setPreview(null); if (inputRef.current) inputRef.current.value = ''; }
  }, [searchParams]);

  const selectFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    setFile(selected); setPreview(null);
    if (!selected) return;
    if (!/\.xlsx$/i.test(selected.name) || selected.size > 2 * 1024 * 1024) { toast.error(t('importData.fileInvalidTitle'), t('importData.fileInvalid')); return; }
    setLoadingPreview(true);
    try { setPreview(await previewDataImport(resource, selected, mode)); }
    catch (error) { toast.error(t('importData.previewFailed'), humanError(error, t('common.genericError'), locale)); }
    finally { setLoadingPreview(false); }
  };

  const downloadTemplate = async () => {
    setDownloading(true);
    try { await downloadDataImportTemplate(resource); toast.success(t('module.importDownloaded'), t(IMPORT_RESOURCE_LABELS[resource])); }
    catch (error) { toast.error(t('common.exportFailed'), humanError(error, t('common.genericError'), locale)); }
    finally { setDownloading(false); }
  };

  const execute = async () => {
    if (!file || !preview || preview.invalid_rows > 0 || preview.valid_rows === 0) return;
    setExecuting(true);
    try {
      const result = await executeDataImport(resource, file, mode);
      setPreview(result);
      const imported = `${(result.imported ?? 0).toLocaleString(intlLocale(locale))} ${t('importData.recordsImported')}`;
      const updated = `${(result.updated ?? 0).toLocaleString(intlLocale(locale))} ${t('importData.updatedCount')}`;
      toast.success(t('importData.completeTitle'), mode === 'update' ? updated : imported);
    } catch (error) { toast.error(t('importData.executeFailed'), humanError(error, t('common.genericError'), locale)); }
    finally { setExecuting(false); }
  };

  const downloadErrors = () => {
    if (!preview?.errors.length) return;
    const csv = importErrorsCsv(preview.errors, [t('importData.row'), t('importData.field'), t('importData.errorCode'), t('importData.errorMessage')]);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = `assetx-${resource}-import-errors.csv`; anchor.click(); URL.revokeObjectURL(url);
  };

  const reset = () => { setFile(null); setPreview(null); if (inputRef.current) inputRef.current.value = ''; };
  const changeResource = (next: DataImportResource) => { setResource(next); reset(); };
  const changeMode = (next: ImportMode) => { setMode(next); reset(); };
  const fieldLabel = (field?: string) => field ? t(IMPORT_FIELD_LABELS[field] ?? field) : '';
  const columns = IMPORT_RESOURCE_COLUMNS[resource];
  const visibleErrors = preview ? preview.errors.slice(0, MAX_VISIBLE_ERRORS) : [];

  return <div className="space-y-4">
    <PageHeader title={t('nav.importData')} subtitle={t('importData.pageSubtitle')} actions={<Button variant="secondary" size="sm" loading={downloading} onClick={() => void downloadTemplate()}><Download className="h-4 w-4" /> {t('importData.downloadTemplate')}</Button>} />
    <section className="rounded-xl border border-line bg-surface-raised p-3 shadow-card" aria-label={t('importData.resource')}><p className="mb-2 text-xs font-semibold text-ink-muted">{t('importData.resource')}</p><div className="flex flex-wrap gap-2">{DATA_IMPORT_RESOURCES.map((item) => <Button key={item} variant={resource === item ? 'primary' : 'secondary'} size="sm" onClick={() => changeResource(item)}>{t(IMPORT_RESOURCE_LABELS[item])}</Button>)}</div><p className="mt-2 text-xs text-ink-muted">{resource === 'assets' ? t('importData.assetsHint') : t('importData.masterDataHint')}</p></section>
    <section className="grid gap-4 xl:grid-cols-[1.05fr_1.95fr]">
      <Card className="h-fit shadow-card"><CardHeader title={t('importData.uploadTitle')} subtitle={t('importData.uploadSubtitle')} /><CardBody className="space-y-4">
        <div aria-label={t('importData.modeLabel')} role="group">
          <p className="mb-2 text-xs font-semibold text-ink-muted">{t('importData.modeLabel')}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant={mode === 'create' ? 'primary' : 'secondary'} size="sm" onClick={() => changeMode('create')}>{t('importData.modeCreate')}</Button>
            <Button variant={mode === 'update' ? 'primary' : 'secondary'} size="sm" onClick={() => changeMode('update')}>{t('importData.modeUpdate')}</Button>
          </div>
          <p className="mt-2 text-xs leading-5 text-ink-muted">{t(mode === 'update' ? 'importData.modeUpdateHint' : 'importData.modeCreateHint')}</p>
        </div>
        <input ref={inputRef} className="sr-only" tabIndex={-1} aria-label={t('importData.chooseFile')} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(event) => void selectFile(event)} />
        <button type="button" onClick={() => inputRef.current?.click()} className="flex w-full flex-col items-center rounded-xl border border-dashed border-brand/35 bg-brand-soft/40 px-5 py-8 text-center transition-colors hover:bg-brand-soft focus:outline-none focus:ring-2 focus:ring-brand">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-surface-raised text-brand shadow-card"><FileSpreadsheet className="h-5 w-5" /></span><span className="mt-3 text-sm font-semibold text-ink">{file ? file.name : t('importData.chooseFile')}</span><span className="mt-1 text-xs text-ink-muted">{t('importData.fileHint')}</span>
        </button>
        <div className="rounded-lg border border-line bg-surface-muted/60 p-3 text-xs leading-6 text-ink-muted"><p className="font-semibold text-ink">{t(mode === 'update' ? 'importData.modeUpdate' : 'importData.safeModeTitle')}</p><p>{t(mode === 'update' ? 'importData.modeUpdateHint' : 'importData.safeModeDescription')}</p></div>
        {file && <Button variant="ghost" size="sm" className="w-full" onClick={reset}><RefreshCw className="h-3.5 w-3.5" /> {t('importData.changeFile')}</Button>}
      </CardBody></Card>

      <Card className="overflow-hidden shadow-card"><CardHeader title={t('importData.previewTitle')} subtitle={t('importData.previewSubtitle')} /><CardBody>
        {loadingPreview && <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-ink-muted"><RefreshCw className="h-4 w-4 animate-spin" /> {t('importData.reading')}</div>}
        {!loadingPreview && !preview && <EmptyState title={t('importData.noPreviewTitle')} description={t('importData.noPreviewDescription')} />}
        {!loadingPreview && preview && <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3"><ImportMetric label={t('importData.totalRows')} value={preview.total_rows} tone="brand" /><ImportMetric label={t('importData.validRows')} value={preview.valid_rows} tone="success" /><ImportMetric label={t('importData.invalidRows')} value={preview.invalid_rows} tone={preview.invalid_rows ? 'danger' : 'neutral'} /></div>
          {preview.errors.length > 0 && <div className="rounded-xl border border-danger/25 bg-danger-soft/45 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-danger"><AlertTriangle className="h-4 w-4" /> {t('importData.errorsTitle')}</div>
              <Button variant="secondary" size="sm" onClick={downloadErrors}><Download className="h-3.5 w-3.5" /> {t('importData.exportErrors')}</Button>
            </div>
            <p className="mt-1 text-xs text-danger/90">{t('importData.errorsHelp')}</p>
            <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto pe-1 text-xs text-danger">
              {visibleErrors.map((issue, index) => <li key={`${issue.row}-${issue.code}-${index}`}>
                <span className="font-semibold">{t('importData.row')} {issue.row}</span>
                {issue.field && <span className="mx-1 rounded bg-danger/10 px-1.5 py-0.5 font-medium">{fieldLabel(issue.field)}</span>}
                <span>{issue.message}</span>
              </li>)}
            </ul>
            {preview.errors.length > visibleErrors.length && <p className="mt-2 text-xs font-medium text-danger">+{(preview.errors.length - visibleErrors.length).toLocaleString(intlLocale(locale))}</p>}
          </div>}
          {preview.rows.length > 0 && <div className="overflow-x-auto rounded-xl border border-line"><table className="min-w-full text-sm"><caption className="sr-only">{t('importData.previewTitle')}</caption><thead className="bg-surface-muted text-xs text-ink-muted"><tr><th scope="col" className="px-3 py-2 text-start">#</th>{columns.map((column) => <th key={column.key} scope="col" className="px-3 py-2 text-start">{t(column.labelKey)}</th>)}</tr></thead><tbody className="divide-y divide-line">{preview.rows.map((row) => <tr key={row.row}><td className="px-3 py-2 font-mono text-xs text-ink-faint">{row.row}</td>{columns.map((column) => <td key={column.key} className="px-3 py-2 text-ink-muted">{row.values[column.key] ?? '—'}</td>)}</tr>)}</tbody></table></div>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4"><Button variant="secondary" size="sm" onClick={reset}>{t('common.cancel')}</Button><Button variant="primary" size="sm" disabled={preview.invalid_rows > 0 || preview.valid_rows === 0} loading={executing} onClick={() => void execute()}><Upload className="h-4 w-4" /> {t('importData.importSelected')}</Button></div>
        </div>}
      </CardBody></Card>
    </section>
  </div>;
}

function ImportMetric({ label, value, tone }: { label: string; value: number; tone: 'brand' | 'success' | 'danger' | 'neutral' }) { const color = { brand: 'text-brand', success: 'text-success', danger: 'text-danger', neutral: 'text-ink' }[tone]; return <div className="rounded-lg border border-line bg-surface p-3"><p className="text-xs text-ink-muted">{label}</p><p className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{value}</p></div>; }
