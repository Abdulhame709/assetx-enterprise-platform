'use client';

/**
 * Broken-assets report.
 *
 * One honest, read-only view over two real problems in the register:
 *   1. Deactivated rows (is_active = false) with the reason taken from the
 *      audit trail — an explicit delete, or no event at all (legacy rows).
 *   2. Active rows missing any of the four essentials: purchase price,
 *      purchase date, serial number, barcode.
 *
 * Rows link straight back to the asset so the data can be corrected; inactive
 * rows open a details panel because soft-deleted assets are not editable.
 */
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, ClipboardList, FileWarning, Pencil, RefreshCw } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Pagination } from '@/components/ui/Pagination';
import { Modal } from '@/components/ui/Modal';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { formatDate, formatDateTimeStamp, formatNumber } from '@/lib/format';
import { useAsync } from '@/lib/use-async';
import { useI18n } from '@/lib/i18n';
import {
  getAssetIntegrityReport,
  IntegrityItem,
  IntegrityMissingField,
} from '@/features/assets/api';

const th = 'px-3 py-2 text-start text-[11px] font-semibold uppercase tracking-wide text-ink-faint';
const td = 'px-3 py-2 text-sm text-ink align-top';

export default function BrokenAssetsPage() {
  const { t, locale } = useI18n();
  const [inactivePage, setInactivePage] = useState(1);
  const [missingPage, setMissingPage] = useState(1);
  const [field, setField] = useState<IntegrityMissingField | null>(null);
  const [selected, setSelected] = useState<IntegrityItem | null>(null);

  const state = useAsync(
    () => getAssetIntegrityReport({ inactivePage, missingPage, field }),
    [inactivePage, missingPage, field],
    { isEmpty: () => false },
  );

  const fieldLabel = useMemo<Record<IntegrityMissingField, string>>(() => ({
    purchase_price: t('module.integrityFieldPrice'),
    purchase_date: t('module.integrityFieldDate'),
    serial_number: t('module.integrityFieldSerial'),
    barcode: t('module.integrityFieldBarcode'),
  }), [t]);

  const shown = (page: number, limit: number, total: number) => {
    if (total === 0) return '';
    const from = (page - 1) * limit + 1;
    const to = Math.min(page * limit, total);
    return t('module.integrityShowing')
      .replace('{from}', formatNumber(from, locale))
      .replace('{to}', formatNumber(to, locale))
      .replace('{total}', formatNumber(total, locale));
  };

  return (
    <div>
      <Link href="/reports" className="mb-3 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t('module.integrityBack')}
      </Link>

      <PageHeader
        title={t('module.integrityTitle')}
        subtitle={t('module.integritySubtitle')}
        actions={<Button variant="secondary" size="sm" onClick={state.reload}><RefreshCw className="h-4 w-4" />{t('module.integrityRefresh')}</Button>}
      />

      <AsyncBoundary state={state}>
        {(data) => {
          const inactivePages = Math.max(1, Math.ceil(data.inactive.total / data.inactive.limit));
          const missingPages = Math.max(1, Math.ceil(data.missing.total / data.missing.limit));
          return (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
                <Kpi label={t('module.integrityKpiInactive')} value={data.counts.inactive_total} tone="danger" icon={<AlertTriangle className="h-4 w-4" />} />
                <Kpi label={t('module.integrityKpiDeleted')} value={data.counts.deleted_total} tone="warning" icon={<FileWarning className="h-4 w-4" />} />
                <Kpi label={t('module.integrityKpiNoAudit')} value={data.counts.disabled_without_audit} tone="warning" icon={<FileWarning className="h-4 w-4" />} />
                <Kpi label={t('module.integrityKpiMissing')} value={data.counts.missing_any} tone="brand" icon={<ClipboardList className="h-4 w-4" />} />
              </div>

              {/* Deactivated assets */}
              <Card>
                <CardHeader title={t('module.integrityInactiveTitle')} subtitle={t('module.integrityInactiveDesc')} />
                <CardBody className="p-0">
                  {data.inactive.items.length === 0 ? (
                    <p className="px-4 pb-4 text-sm text-ink-muted">{t('module.integrityEmptyInactive')}</p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[56rem] border-collapse">
                          <thead className="border-y border-line bg-surface-muted/40">
                            <tr>
                              <th className={th}>{t('module.integrityColCode')}</th>
                              <th className={th}>{t('module.integrityColName')}</th>
                              <th className={th}>{t('module.integrityColType')}</th>
                              <th className={th}>{t('module.integrityColLocation')}</th>
                              <th className={th}>{t('module.integrityColStatus')}</th>
                              <th className={th}>{t('module.integrityColReason')}</th>
                              <th className={th}>{t('module.integrityColMissing')}</th>
                              <th className={th}>{t('module.integrityColUpdated')}</th>
                              <th className={th} />
                            </tr>
                          </thead>
                          <tbody>
                            {data.inactive.items.map((item) => (
                              <tr key={item.id} className="border-b border-line/60 last:border-0">
                                <td className={`${td} whitespace-nowrap font-mono text-xs`} dir="ltr">{item.base_asset_code ?? '—'}</td>
                                <td className={`${td} font-medium`}><bdi dir="auto">{item.name}</bdi></td>
                                <td className={td}><bdi dir="auto">{item.category_name ?? '—'}</bdi></td>
                                <td className={`${td} text-ink-muted`}><bdi dir="auto">{item.location_name ?? '—'}</bdi></td>
                                <td className={td}><bdi dir="auto">{item.status_name ?? '—'}</bdi></td>
                                <td className={td}>
                                  <Badge tone={item.reason === 'deleted' ? 'danger' : 'warning'}>
                                    {item.reason === 'deleted' ? t('module.integrityReasonDeleted') : t('module.integrityReasonNoAudit')}
                                  </Badge>
                                </td>
                                <td className={td}>
                                  <div className="flex flex-wrap gap-1">
                                    {item.missing_fields.map((f) => <Badge key={f} tone="neutral">{fieldLabel[f]}</Badge>)}
                                    {item.missing_fields.length === 0 && <span className="text-ink-faint">—</span>}
                                  </div>
                                </td>
                                <td className={`${td} whitespace-nowrap text-xs text-ink-muted`}>{formatDate(item.updated_at, locale)}</td>
                                <td className={`${td} whitespace-nowrap`}>
                                  <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={() => setSelected(item)}>
                                    {t('module.integrityView')}
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="text-xs text-ink-muted">{shown(data.inactive.page, data.inactive.limit, data.inactive.total)}</span>
                        <Pagination page={data.inactive.page} totalPages={inactivePages} onChange={setInactivePage} />
                      </div>
                    </>
                  )}
                </CardBody>
              </Card>

              {/* Missing essential data */}
              <Card>
                <CardHeader
                  title={t('module.integrityMissingTitle')}
                  subtitle={t('module.integrityMissingDesc')}
                  actions={(
                    <div className="flex flex-wrap gap-1">
                      <FilterChip active={field === null} onClick={() => { setField(null); setMissingPage(1); }} label={t('module.integrityFilterAll')} count={data.counts.missing_any} locale={locale} />
                      <FilterChip active={field === 'purchase_price'} onClick={() => { setField('purchase_price'); setMissingPage(1); }} label={t('module.integrityFieldPrice')} count={data.counts.missing_price} locale={locale} />
                      <FilterChip active={field === 'purchase_date'} onClick={() => { setField('purchase_date'); setMissingPage(1); }} label={t('module.integrityFieldDate')} count={data.counts.missing_date} locale={locale} />
                      <FilterChip active={field === 'serial_number'} onClick={() => { setField('serial_number'); setMissingPage(1); }} label={t('module.integrityFieldSerial')} count={data.counts.missing_serial} locale={locale} />
                      <FilterChip active={field === 'barcode'} onClick={() => { setField('barcode'); setMissingPage(1); }} label={t('module.integrityFieldBarcode')} count={data.counts.missing_barcode} locale={locale} />
                    </div>
                  )}
                />
                <CardBody className="p-0">
                  {data.missing.items.length === 0 ? (
                    <p className="px-4 pb-4 text-sm text-ink-muted">{t('module.integrityEmptyMissing')}</p>
                  ) : (
                    <>
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[56rem] border-collapse">
                          <thead className="border-y border-line bg-surface-muted/40">
                            <tr>
                              <th className={th}>{t('module.integrityColCode')}</th>
                              <th className={th}>{t('module.integrityColName')}</th>
                              <th className={th}>{t('module.integrityColType')}</th>
                              <th className={th}>{t('module.integrityColLocation')}</th>
                              <th className={th}>{t('module.integrityColMissing')}</th>
                              <th className={th}>{t('module.integrityColUpdated')}</th>
                              <th className={th} />
                            </tr>
                          </thead>
                          <tbody>
                            {data.missing.items.map((item) => (
                              <tr key={item.id} className="border-b border-line/60 last:border-0">
                                <td className={`${td} whitespace-nowrap font-mono text-xs`} dir="ltr">{item.base_asset_code ?? '—'}</td>
                                <td className={`${td} font-medium`}><bdi dir="auto">{item.name}</bdi></td>
                                <td className={td}><bdi dir="auto">{item.category_name ?? '—'}</bdi></td>
                                <td className={`${td} text-ink-muted`}><bdi dir="auto">{item.location_name ?? '—'}</bdi></td>
                                <td className={td}>
                                  <div className="flex flex-wrap gap-1">
                                    {item.missing_fields.map((f) => <Badge key={f} tone="warning">{fieldLabel[f]}</Badge>)}
                                  </div>
                                </td>
                                <td className={`${td} whitespace-nowrap text-xs text-ink-muted`}>{formatDate(item.updated_at, locale)}</td>
                                <td className={`${td} whitespace-nowrap`}>
                                  <Link href={`/assets/${item.id}?edit=1`} className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                                    <Pencil className="h-3 w-3" /> {t('module.integrityFix')}
                                  </Link>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="text-xs text-ink-muted">{shown(data.missing.page, data.missing.limit, data.missing.total)}</span>
                        <Pagination page={data.missing.page} totalPages={missingPages} onChange={setMissingPage} />
                      </div>
                    </>
                  )}
                </CardBody>
              </Card>
            </div>
          );
        }}
      </AsyncBoundary>

      <Modal open={selected !== null} onClose={() => setSelected(null)} title={t('module.integrityDetailsTitle')} size="md">
        {selected && (
          <div className="space-y-3">
            <div className="rounded-lg border border-line bg-surface-subtle p-3">
              <p className="text-xs text-ink-faint">{t('module.integrityColCode')}</p>
              <p className="font-mono text-sm text-ink" dir="ltr">{selected.base_asset_code ?? '—'}</p>
              <p className="mt-2 text-base font-semibold text-ink"><bdi dir="auto">{selected.name}</bdi></p>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <Row label={t('module.integrityColType')} value={selected.category_name} />
              <Row label={t('module.integrityColLocation')} value={selected.location_name} />
              <Row label={t('module.integrityColStatus')} value={selected.status_name} />
              <Row label={t('module.integrityQuantity')} value={selected.quantity == null ? null : String(selected.quantity)} />
              <Row label={t('module.integrityPrice')} value={selected.purchase_price} mono />
              <Row label={t('module.integrityDate')} value={selected.purchase_date ? formatDate(selected.purchase_date, locale) : null} />
              <Row label={t('module.integritySerial')} value={selected.serial_number} mono />
              <Row label={t('module.integrityBarcode')} value={selected.barcode} mono />
              <Row label={t('module.integrityUpdated')} value={selected.updated_at ? formatDateTimeStamp(selected.updated_at, locale) : null} />
              <Row label={t('module.integrityLastAction')} value={selected.last_action ? `${selected.last_action}${selected.last_action_at ? ` · ${formatDateTimeStamp(selected.last_action_at, locale)}` : ''}` : null} />
            </dl>
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs font-semibold text-ink-muted">{t('module.integrityColMissing')}:</span>
              {selected.missing_fields.length === 0
                ? <span className="text-xs text-ink-faint">—</span>
                : selected.missing_fields.map((f) => <Badge key={f} tone="warning">{fieldLabel[f]}</Badge>)}
            </div>
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={() => setSelected(null)}>{t('module.integrityClose')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function Kpi({ label, value, tone, icon }: { label: string; value: number; tone: 'danger' | 'warning' | 'brand'; icon: React.ReactNode }) {
  const { locale } = useI18n();
  const tones: Record<string, string> = {
    danger: 'border-danger/25 bg-danger/5 text-danger',
    warning: 'border-warning/25 bg-warning/5 text-warning',
    brand: 'border-brand/20 bg-brand-soft/40 text-brand',
  };
  return (
    <div className={`rounded-xl border p-3 ${tones[tone]}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-muted">{label}</span>
        {icon}
      </div>
      <p className="mt-1 text-2xl font-bold tabular-nums text-ink">{formatNumber(value, locale)}</p>
    </div>
  );
}

function FilterChip({ active, onClick, label, count, locale }: { active: boolean; onClick: () => void; label: string; count: number; locale: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${active ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-ink-muted hover:bg-surface-muted'}`}
    >
      {label}
      <span className="tabular-nums opacity-70">{formatNumber(count, locale)}</span>
    </button>
  );
}

function Row({ label, value, mono }: { label: string; value: string | null; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-line/70 bg-surface p-2">
      <dt className="text-[11px] text-ink-faint">{label}</dt>
      <dd className={`mt-0.5 break-all text-xs text-ink ${mono ? 'font-mono' : ''}`} dir={mono ? 'ltr' : 'auto'}>
        {value ?? '—'}
      </dd>
    </div>
  );
}
