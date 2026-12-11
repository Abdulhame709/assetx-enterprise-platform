'use client';

/**
 * Inventory Cycle detail — the operational counting workspace.
 * Reads: cycle + summary (computed) + records (snapshot rows).
 * Writes: start / close / count / recount / verify — all real endpoints.
 * Backend guards are mirrored as UX gates only (it remains the security boundary).
 */
import { intlLocale } from '@/lib/format';
import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, ArrowRight, Play, Lock, Trash2, Check, CheckCheck, Undo2, ClipboardCheck,
  Boxes, ScanSearch, TrendingUp, ArrowLeftRight, PackageX, Printer, RefreshCw, Download, CloudUpload, FileWarning,
  Sparkles,
} from 'lucide-react';
import { CommandToolbar } from '@/components/ui/CommandToolbar';
import { Card, CardBody } from '@/components/ui/Card';
import { Badge, BadgeTone } from '@/components/ui/Badge';
import { KpiCard } from '@/components/ui/KpiCard';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { usePublishCrumbTitle } from '@/lib/crumb-title';
import { EmptyState } from '@/components/ui/states';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { EnterpriseTable, EColumn } from '@/components/ui/EnterpriseTable';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useCan } from '@/lib/auth/session-context';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { humanError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { useCycleDetail, CycleDetailData, mergeStoredRecords } from '@/features/inventory/use-inventory';
import { createMovement } from '@/features/movements/api';
import {
  enrichRecords, startCycle, closeCycle, deleteCycle, verifyRecord, getMobileSnapshot,
  createTransferProposal, getCycleInsights, matchInventoryRecord, updateRecord,
  InventoryRecordRow, InventoryInsight, CycleStatus, RecordCountInput,
} from '@/features/inventory/api';
import {
  createPendingMutationFromRecord,
  getStoredSnapshot,
  saveStoredSnapshot,
  listPendingInventoryMutations,
} from '@/features/inventory/offline-store';
import { syncPendingInventoryMutations } from '@/features/inventory/sync-inventory';
import { CountRecordModal, RESULT_TONE } from '@/features/inventory/components/RecordFormModal';
import { conditionLabelKey, parseConditionNotes } from '@/features/inventory/condition-breakdown';
import { listFieldInventoryPlansByCycle, FieldInventoryPlan } from '@/features/field-inventory/api';

const CYCLE_TONE: Record<CycleStatus, BadgeTone> = {
  new: 'neutral',
  in_progress: 'warning',
  closed: 'success',
};

export default function InventoryCyclePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const state = useCycleDetail(id);
  usePublishCrumbTitle(state.data ? `Cycle ${state.data.cycle.year}` : null);
  const { label, t, locale } = useI18n();
  const toast = useToast();
  const { confirm } = useConfirm();
  const can = useCan();

  const [countRecord, setCountRecord] = useState<InventoryRecordRow | null>(null);
  const [resultFilter, setResultFilter] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [movementRequestingId, setMovementRequestingId] = useState<string | null>(null);
  const [movementRequestedIds, setMovementRequestedIds] = useState<Set<string>>(() => new Set());
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [includeChildren, setIncludeChildren] = useState(true);
  const [uncountedOnly, setUncountedOnly] = useState(false);
  const [insight, setInsight] = useState<InventoryInsight | null>(null);
  const [insightLoading, setInsightLoading] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [scanMatches, setScanMatches] = useState<string[] | null>(null);
  const [quickMatchId, setQuickMatchId] = useState<string | null>(null);
  const [offlineRevision, setOfflineRevision] = useState(0);
  const pendingMutations = useMemo(() => listPendingInventoryMutations(id), [id, offlineRevision]);
  /** Field plans approved into this cycle (read-only trace of the merge). */
  const [mergedPlans, setMergedPlans] = useState<FieldInventoryPlan[]>([]);

  useEffect(() => {
    let alive = true;
    listFieldInventoryPlansByCycle(id)
      .then((plans) => { if (alive) setMergedPlans(plans); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [id]);

  const writable = (data: CycleDetailData) =>
    data.cycle.status === 'in_progress' && can(PERMISSIONS.INVENTORY_EXECUTE);
  const canVerify = () => can(PERMISSIONS.INVENTORY_VERIFY);

  const onStart = async () => {
    const ok = await confirm({
      title: t('inventory.startConfirm'),
      message: t('inventory.startMessage'),
      confirmLabel: t('inventory.startAction'),
    });
    if (!ok) return;
    setTransitioning(true);
    try {
      await startCycle(id);
      toast.success(t('inventory.startedToast'), t('inventory.startedToastMessage'));
      state.reload();
    } catch (err) {
      toast.error(t('inventory.verificationFailed', 'Could not start'), humanError(err));
    } finally {
      setTransitioning(false);
    }
  };

  const onClose = async (summary: CycleDetailData['summary']) => {
    const pendingText = summary && summary.not_inventoried > 0
      ? ` ${summary.not_inventoried} ${t('inventory.recordsUncounted')}`
      : '';
    const ok = await confirm({
      title: t('inventory.closeConfirm'),
      message: `${t('inventory.closeMessage')}${pendingText}`,
      tone: 'warning',
      confirmLabel: t('inventory.closeAction'),
    });
    if (!ok) return;
    setTransitioning(true);
    try {
      await closeCycle(id);
      toast.success(t('inventory.closedToast'), t('inventory.closedToastMessage'));
      state.reload();
    } catch (err) {
      toast.error(t('inventory.verificationFailed', 'Could not close'), humanError(err));
    } finally {
      setTransitioning(false);
    }
  };

  const onDelete = async (cycle: CycleDetailData['cycle']) => {
    const ok = await confirm({
      title: t('inventory.deleteConfirm'),
      message: `${t('inventory.deleteMessage')}${cycle.status === 'in_progress' ? ` ${t('inventory.deleteRunningWarning')}` : ''}`,
      tone: 'danger',
      confirmLabel: t('inventory.deleteAction'),
    });
    if (!ok) return;
    setTransitioning(true);
    try {
      await deleteCycle(id);
      toast.success(t('inventory.deletedToast'), `${t('inventory.cycle')} ${cycle.year}`);
      router.push('/inventory');
    } catch (err) {
      toast.error(t('inventory.deleteFailed'), humanError(err));
      setTransitioning(false);
    }
  };

  const onDownloadSnapshot = async () => {
    try {
      const snapshot = await getMobileSnapshot(id);
      const stored = saveStoredSnapshot(snapshot);
      toast.success(t('inventory.snapshotDownloaded'), `${stored.records.length} ${t('inventory.asset')}`);
    } catch (err) {
      toast.error(t('inventory.verificationFailed'), humanError(err));
    }
  };

  const onOfflineSaved = (record: InventoryRecordRow, payload: RecordCountInput) => {
    const snapshot = getStoredSnapshot(id);
    const cached = snapshot?.records.find((item) => item.record_id === record.id);
    if (!cached) {
      throw new Error(t('inventory.downloadSnapshot'));
    }
    createPendingMutationFromRecord(id, cached, payload);
    setOfflineRevision((revision) => revision + 1);
  };

  const onSyncPending = async () => {
    if (pendingMutations.length === 0) return;
    setSyncing(true);
    try {
      const summary = await syncPendingInventoryMutations(id);
      const description = t('inventory.syncSummary')
        .replace('{synced}', String(summary.synced))
        .replace('{conflicts}', String(summary.conflicts))
        .replace('{failed}', String(summary.failed));
      if (summary.conflicts > 0) {
        toast.warning(t('inventory.syncConflicts'), description);
      } else if (summary.failed > 0) {
        toast.warning(t('inventory.syncPending'), description);
      } else {
        toast.success(t('inventory.syncComplete'), description);
      }
      setOfflineRevision((revision) => revision + 1);
      if (summary.synced > 0 || summary.conflicts > 0) state.reload();
    } catch (err) {
      toast.error(t('inventory.verificationFailed'), humanError(err));
    } finally {
      setSyncing(false);
    }
  };

  const onCreateMovementRequest = async (record: InventoryRecordRow) => {
    if (record.result !== 'transferred' && record.result !== 'missing') return;
    if (record.result === 'transferred' && !record.actual_location_id) return;
    const movementType = record.result === 'transferred' ? 'transfer' : 'missing' as const;
    const ok = await confirm({
      title: t('inventory.createMovementRequest'),
      message: t('inventory.createMovementRequestMessage').replace('{type}', label(movementType)),
      tone: 'warning',
      confirmLabel: t('inventory.createMovementRequest'),
    });
    if (!ok) return;
    setMovementRequestingId(record.id);
    try {
      if (movementType === 'transfer') {
        // Linked proposal: the pending movement points back to this cycle/record
        // so reviewers can trace exactly which count produced it.
        const proposal = await createTransferProposal(record.id, t('inventory.movementReasonTransferred'));
        if (proposal.status !== 'pending') throw new Error('MOVEMENT_NOT_PENDING');
      } else {
        const movement = await createMovement(record.asset_id, {
          movement_type: 'missing',
          reason: t('inventory.movementReasonMissing'),
          reference_number: `INV-${id.slice(0, 8)}`,
          quantity: record.actual_quantity ?? undefined,
          notes: record.notes ?? undefined,
        });
        if (movement.status !== 'pending') throw new Error('MOVEMENT_NOT_PENDING');
      }
      setMovementRequestedIds((previous) => new Set(previous).add(record.id));
      toast.success(t('inventory.movementRequestCreated'), t('inventory.movementRequestCreatedMessage'));
    } catch (err) {
      toast.error(t('inventory.movementRequestFailed'), humanError(err));
    } finally {
      setMovementRequestingId(null);
    }
  };

  const onGenerateInsight = async () => {
    setInsightLoading(true);
    try {
      const result = await getCycleInsights(id);
      setInsight(result);
    } catch (err) {
      toast.error(t('inventory.insightFailed'), humanError(err));
    } finally {
      setInsightLoading(false);
    }
  };

  const onVerify = async (record: InventoryRecordRow, verified: boolean) => {
    setVerifyingId(record.id);
    try {
      await verifyRecord(record.id, verified);
      toast.success(verified ? t('inventory.recordVerified') : t('inventory.verificationRemoved'), record._assetName);
      state.reload();
    } catch (err) {
      toast.error(t('inventory.verificationFailed'), humanError(err));
    } finally {
      setVerifyingId(null);
    }
  };

  const onQuickMatch = async (record: InventoryRecordRow) => {
    if (!record.expected_location_id) {
      toast.error(t('inventory.quickMatchFailed'), t('inventory.quickMatchNoLocation'));
      return;
    }
    setQuickMatchId(record.id);
    try {
      await updateRecord(record.id, {
        actual_quantity: record.expected_quantity ?? 1,
        actual_location_id: record.expected_location_id,
      });
      toast.success(t('inventory.quickMatchSaved'), record._assetName ?? '');
      state.reload();
    } catch (err) {
      toast.error(t('inventory.quickMatchFailed'), humanError(err));
    } finally {
      setQuickMatchId(null);
    }
  };

  const onScan = async (event: FormEvent) => {
    event.preventDefault();
    const code = scanCode.trim();
    if (!code) return;
    setScanLoading(true);
    try {
      const result = await matchInventoryRecord(id, code, { locationId: locationFilter, includeChildren });
      if (result.total === 0) {
        setScanMatches([]);
        toast.error(t('inventory.matchNotFound'), code);
        return;
      }
      setScanMatches(result.records.map((record) => record.id));
      const first = result.records[0];
      toast.success(t('inventory.matchFound'), `${first._assetName ?? first.asset_id} · ${result.total}`);
    } catch (err) {
      toast.error(t('inventory.matchFailed'), humanError(err));
    } finally {
      setScanLoading(false);
    }
  };

  const clearScan = () => {
    setScanCode('');
    setScanMatches(null);
  };

  return (
    <div>
      <AsyncBoundary state={state}>
        {(data: CycleDetailData) => {
          const { cycle, summary, records, locationSuggestions } = data;
          const writableNow = writable(data);
          const displayRecords = enrichRecords(mergeStoredRecords(id, records), data.lookups);
          const selectedLocation = locationFilter
            ? data.locations.find((location) => location.id === locationFilter) ?? null
            : null;
          // A work location includes its subtree unless the user opts out; the
          // prefix comparison mirrors the backend materialized-path rule.
          const locationIds = selectedLocation
            ? new Set(
                data.locations
                  .filter((location) => (includeChildren
                    ? location.path === selectedLocation.path || location.path.startsWith(`${selectedLocation.path}.`)
                    : location.id === selectedLocation.id))
                  .map((location) => location.id),
              )
            : null;
          const filtered = displayRecords.filter((r) =>
            (!resultFilter || r.result === resultFilter)
            && (!uncountedOnly || r.result === 'not_inventoried')
            && (!scanMatches || scanMatches.includes(r.id))
            && (!locationIds || (r.expected_location_id != null && locationIds.has(r.expected_location_id))));

          return (
            <>
              <CommandToolbar
                label={t('inventory.commandToolbar')}
                actions={[
                  { id: 'back', label: t('inventory.backToCycles'), icon: locale === 'ar' ? ArrowRight : ArrowLeft, href: '/inventory', separated: true },
                  { id: 'refresh', label: t('common.refresh'), icon: RefreshCw, onClick: state.reload, loading: state.status === 'loading' },
                  { id: 'count-station', label: t('inventory.openCountStation'), icon: ScanSearch, href: `/inventory/${id}/count`, permission: PERMISSIONS.INVENTORY_VIEW, variant: 'primary' },
                  { id: 'print', label: t('common.print'), icon: Printer, onClick: () => window.print() },
                  { id: 'snapshot', label: t('inventory.downloadSnapshot'), icon: Download, onClick: () => void onDownloadSnapshot(), separated: true },
                  ...(pendingMutations.length > 0 ? [{ id: 'sync', label: t('inventory.syncPending'), icon: CloudUpload, onClick: () => void onSyncPending(), loading: syncing, disabled: syncing, permission: PERMISSIONS.INVENTORY_EXECUTE }] : []),
                  { id: 'start', label: t('inventory.start'), icon: Play, onClick: () => void onStart(), permission: PERMISSIONS.INVENTORY_EXECUTE, disabled: cycle.status !== 'new', loading: transitioning, variant: 'primary' },
                  { id: 'close', label: t('inventory.close'), icon: Lock, onClick: () => void onClose(summary), permission: PERMISSIONS.INVENTORY_CLOSE, disabled: cycle.status !== 'in_progress', loading: transitioning },
                  { id: 'delete', label: t('inventory.deleteAction'), icon: Trash2, onClick: () => void onDelete(cycle), permission: PERMISSIONS.INVENTORY_CREATE, disabled: cycle.status === 'closed' || transitioning, variant: 'danger', separated: true },
                  { id: 'reset', label: t('inventory.resetFilter'), icon: Undo2, onClick: () => setResultFilter(null), disabled: !resultFilter },
                ]}
              />

              {/* Header */}
              <Card className="mb-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl font-semibold text-ink">{t('inventory.cycle')} {cycle.year}</h1>
                      <Badge tone={CYCLE_TONE[cycle.status]}>{label(cycle.status)}</Badge>
                    </div>
                    <p className="mt-1 text-sm text-ink-muted">
                      {cycle.start_date ? `${t('inventory.started')} ${new Date(cycle.start_date).toLocaleDateString(intlLocale(locale))}` : t('inventory.notStarted')}
                      {cycle.end_date ? ` · ${t('inventory.closed')} ${new Date(cycle.end_date).toLocaleDateString(intlLocale(locale))}` : ''}
                      {summary ? ` · ${t('inventory.netVariance')} ${summary.variance}` : ''}
                    </p>
                  </div>
                </div>
              </Card>

              {/* Field plans approved into this annual cycle */}
              <Card className="mb-4">
                <CardBody>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-ink">{t('inventory.mergedPlans')}</h2>
                    <span className="text-xs text-ink-muted">
                      {t('inventory.mergedPlansHint').replace('{count}', String(mergedPlans.length))}
                    </span>
                  </div>
                  {mergedPlans.length === 0 ? (
                    <p className="mt-2 text-sm text-ink-muted">{t('inventory.noMergedPlans')}</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-line overflow-hidden rounded-lg border border-line">
                      {mergedPlans.map((plan) => (
                        <li key={plan.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">{plan.title}</p>
                            <p className="text-xs text-ink-muted">
                              {plan.planned_date} · {t('fieldInventory.locationCount').replace('{count}', String(plan.locations?.length ?? 0))}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge tone="success">
                              {t('inventory.planAssetsAdded').replace('{count}', String(plan.approved_assets ?? 0))}
                            </Badge>
                            <Link href="/field-inventory" className="text-xs text-brand hover:underline">
                              {t('fieldInventory.editPlan')}
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>

              {/* Summary (all values from the computed summary endpoint) */}
              {summary && (
                <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
                  <KpiCard label={t('inventory.expected')} value={summary.expected_assets.toLocaleString(intlLocale(locale))} icon={Boxes} tone="brand" />
                  <KpiCard label={t('inventory.counted')} value={`${summary.inventoried} (${summary.completion}%)`} icon={ScanSearch} tone="info" />
                  <KpiCard label={t('inventory.matched')} value={summary.found.toLocaleString(intlLocale(locale))} icon={CheckCheck} tone="success" />
                  <KpiCard label={t('inventory.deficitExtra')} value={`${summary.deficit} / ${summary.extra}`} icon={TrendingUp} tone="warning" />
                  <KpiCard label={t('inventory.missing')} value={summary.missing.toLocaleString(intlLocale(locale))} icon={PackageX} tone="danger" />
                  <KpiCard label={t('inventory.transferredUncounted')} value={`${summary.transferred} / ${summary.not_inventoried}`} icon={ArrowLeftRight} tone="neutral" />
                </div>
              )}

              {locationSuggestions.length > 0 && (
                <Card className="mb-4">
                  <CardBody>
                    <h2 className="text-base font-semibold text-ink">{t('inventory.aiLocationTitle')}</h2>
                    <p className="mt-1 text-sm text-ink-muted">{t('inventory.aiLocationSubtitle')}</p>
                    <div className="mt-3 space-y-2">
                      {locationSuggestions.map((suggestion) => {
                        const record = records.find((item) => item.id === suggestion.record_id);
                        const reasons = suggestion.reasonCodes.map((code) => {
                          if (code === 'LOCATION_MISMATCH') return t('inventory.aiLocationMismatch');
                          if (code === 'QUANTITY_VARIANCE') return t('inventory.aiQuantityVariance');
                          return t('inventory.aiLocationUnresolved');
                        });
                        return (
                          <div key={suggestion.record_id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2">
                            <div className="min-w-0">
                              <p className="font-medium text-ink"><bdi dir="auto">{suggestion.asset_name}</bdi> <bdi dir="auto" className="font-mono text-xs text-ink-faint">{suggestion.asset_code}</bdi></p>
                              <p className="text-xs text-ink-muted">{suggestion.expected_location ?? '—'} ← {suggestion.actual_location ?? '—'} · {reasons.join(' ')}</p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge tone={suggestion.riskLevel === 'high' ? 'danger' : 'warning'}>{suggestion.riskLevel === 'high' ? t('inventory.aiRiskHigh') : t('inventory.aiRiskMedium')} {suggestion.riskScore}%</Badge>
                              {record && writableNow && <Button variant="secondary" size="sm" aria-label={t('inventory.aiReview')} title={t('inventory.aiReview')} onClick={() => setCountRecord(record)}><ScanSearch className="h-4 w-4" /></Button>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </CardBody>
                </Card>
              )}

              {/* Location-centric worklist: pick the site being counted. */}
              <Card className="mb-4">
                <CardBody>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="flex flex-wrap items-end gap-3">
                      <div className="w-64">
                        <label className="mb-1 block text-xs font-medium text-ink-muted">{t('inventory.workLocation')}</label>
                        <SearchableSelect
                          options={data.locations.map((location) => ({
                            value: location.id,
                            label: `${location.full_path || location.name} (${location.counted}/${location.expected})`,
                          }))}
                          value={locationFilter}
                          onChange={(value) => setLocationFilter(value)}
                          placeholder={t('inventory.allLocations')}
                        />
                      </div>
                      <label className="flex items-center gap-2 pb-2 text-sm text-ink-muted">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={includeChildren}
                          onChange={(event) => setIncludeChildren(event.target.checked)}
                          disabled={!locationFilter}
                        />
                        {t('inventory.includeChildren')}
                      </label>
                      <label className="flex items-center gap-2 pb-2 text-sm text-ink-muted">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={uncountedOnly}
                          onChange={(event) => setUncountedOnly(event.target.checked)}
                        />
                        {t('inventory.uncountedOnly')}
                      </label>
                      {(locationFilter || resultFilter || uncountedOnly || scanMatches) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setLocationFilter(null);
                            setResultFilter(null);
                            setUncountedOnly(false);
                            setScanCode('');
                            setScanMatches(null);
                          }}
                        >
                          <Undo2 className="h-4 w-4" /> {t('inventory.resetFilter')}
                        </Button>
                      )}
                    </div>
                    {can(PERMISSIONS.AI_USE) && (
                      <Button variant="secondary" onClick={() => void onGenerateInsight()} loading={insightLoading}>
                        <Sparkles className="h-4 w-4" /> {t('inventory.generateInsight')}
                      </Button>
                    )}
                  </div>
                  <form onSubmit={onScan} className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
                    <div className="w-64">
                      <label className="mb-1 block text-xs font-medium text-ink-muted">{t('inventory.scanCode')}</label>
                      <Input
                        value={scanCode}
                        onChange={(event) => setScanCode(event.target.value)}
                        placeholder={t('inventory.scanCodePlaceholder')}
                        dir="ltr"
                      />
                    </div>
                    <Button type="submit" variant="secondary" loading={scanLoading}>
                      <ScanSearch className="h-4 w-4" /> {t('inventory.matchAction')}
                    </Button>
                    {scanMatches && (
                      <Button type="button" variant="ghost" size="sm" onClick={clearScan}>
                        <Undo2 className="h-4 w-4" /> {t('inventory.clearMatch')}
                      </Button>
                    )}
                    <p className="pb-2 text-xs text-ink-faint">{t('inventory.scanHint')}</p>
                  </form>
                  <p className="mt-2 text-xs text-ink-muted">
                    {t('inventory.filteredCount')
                      .replace('{shown}', String(filtered.length))
                      .replace('{total}', String(displayRecords.length))}
                    {selectedLocation ? ` · ${selectedLocation.counted}/${selectedLocation.expected} ${t('inventory.counted')}` : ''}
                  </p>
                  {insight && (
                    <div className="mt-3 rounded-lg border border-info/30 bg-info/5 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-sm font-semibold text-ink">{t('inventory.insightTitle')}</h2>
                        <Badge tone={insight.source === 'llm' ? 'info' : 'neutral'}>
                          {insight.source === 'llm'
                            ? `${insight.provider}${insight.model ? ` · ${insight.model}` : ''}`
                            : t('inventory.insightDeterministic')}
                        </Badge>
                      </div>
                      <p className="mt-2 text-sm text-ink">{insight.summary}</p>
                      {insight.key_findings.length > 0 && (
                        <ul className="mt-2 list-disc space-y-1 ps-5 text-xs text-ink-muted">
                          {insight.key_findings.map((finding) => <li key={finding}>{finding}</li>)}
                        </ul>
                      )}
                      {insight.warnings.length > 0 && (
                        <ul className="mt-2 space-y-1 text-xs text-warning">
                          {insight.warnings.map((warning) => <li key={warning}>{warning}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                </CardBody>
              </Card>

              {/* Records */}
              <Card className="p-0">
                <CardBody className="p-0">
                  <RecordsTable
                    records={filtered}
                    resultFilter={resultFilter}
                    onResultFilter={setResultFilter}
                    writable={writableNow}
                    verifyingId={verifyingId}
                    canVerifyNow={canVerify()}
                    canCreateMovement={can(PERMISSIONS.MOVEMENT_CREATE)}
                    movementRequestingId={movementRequestingId}
                    movementRequestedIds={movementRequestedIds}
                    quickMatchId={quickMatchId}
                    closed={cycle.status === 'closed'}
                    onCount={(r) => setCountRecord(r)}
                    onVerify={(r, v) => void onVerify(r, v)}
                    onQuickMatch={(r) => void onQuickMatch(r)}
                    onCreateMovement={(r) => void onCreateMovementRequest(r)}
                    label={label}
                    t={t}
                    locale={locale}
                  />
                </CardBody>
              </Card>

              {countRecord && (
                <CountRecordModal
                  open
                  cycleId={cycle.id}
                  record={countRecord}
                  lookups={data.lookups}
                  onClose={() => setCountRecord(null)}
                  onSaved={(mode) => {
                    if (mode === 'offline') {
                      toast.success(t('inventory.offlineCountSaved'), t('inventory.offlineCountSavedMessage'));
                    } else {
                      toast.success(t('inventory.countSaved'), t('inventory.countSavedMessage'));
                      state.reload();
                    }
                    setCountRecord(null);
                  }}
                  onOfflineSaved={(payload) => {
                    if (countRecord) onOfflineSaved(countRecord, payload);
                  }}
                />
              )}
            </>
          );
        }}
      </AsyncBoundary>
    </div>
  );
}

function RecordsTable({
  records, resultFilter, onResultFilter, writable, verifyingId, canVerifyNow, canCreateMovement, movementRequestingId, movementRequestedIds, closed,
  quickMatchId, onCount, onVerify, onQuickMatch, onCreateMovement, label, t, locale,
}: {
  records: InventoryRecordRow[];
  resultFilter: string | null;
  onResultFilter: (v: string | null) => void;
  writable: boolean;
  verifyingId: string | null;
  canVerifyNow: boolean;
  canCreateMovement: boolean;
  movementRequestingId: string | null;
  movementRequestedIds: Set<string>;
  quickMatchId: string | null;
  closed: boolean;
  onCount: (r: InventoryRecordRow) => void;
  onVerify: (r: InventoryRecordRow, v: boolean) => void;
  onQuickMatch: (r: InventoryRecordRow) => void;
  onCreateMovement: (r: InventoryRecordRow) => void;
  label: (code?: string | null) => string;
  t: (key: string, fallback?: string) => string;
  locale: string;
}) {
  const resultOptions = useMemo(
    () => [
      { value: 'not_inventoried', label: label('not_inventoried') },
      { value: 'matched', label: label('matched') },
      { value: 'deficit', label: label('deficit') },
      { value: 'surplus', label: label('surplus') },
      { value: 'transferred', label: label('transferred') },
      { value: 'missing', label: label('missing') },
    ],
    [label],
  );

  const columns: EColumn<InventoryRecordRow>[] = [
    {
      key: 'asset', header: t('inventory.asset'),
      render: (r) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-ink">{r._assetName ?? '—'}</div>
          <div className="text-xs text-ink-faint">{r._assetCode ?? ''}</div>
        </div>
      ),
    },
    { key: 'expected', header: t('inventory.expected'), render: (r) => <span className="text-ink-muted">{`${t('common.quantity')} ${r.expected_quantity ?? '—'} · ${r._expectedLocation ?? '—'}`}</span> },
    {
      key: 'actual', header: t('inventory.counted'),
      render: (r) => {
        if (r.actual_quantity == null) return <span className="text-ink-faint">—</span>;
        // The condition breakdown (good / needs maintenance / damaged) travels inside the notes text.
        const breakdown = parseConditionNotes(r.notes).counts;
        return (
          <div className="space-y-1">
            <span className="text-ink">{`${t('common.quantity')} ${r.actual_quantity} · ${r._actualLocation ?? '—'}`}</span>
            {breakdown.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {breakdown.map((c) => {
                  const key = conditionLabelKey(c.name);
                  return <Badge key={c.name} tone={c.name.toLowerCase() === 'damaged' ? 'danger' : c.name.toLowerCase() === 'new' ? 'success' : 'warning'}>{`${key ? t(key, c.name) : c.name}: ${c.quantity}`}</Badge>;
                })}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: 'recipient', header: t('inventory.recipient'),
      render: (r) => r._actualEmployee
        ? <span className="text-ink">{r._actualEmployee}</span>
        : <span className="text-ink-faint">—</span>,
    },
    {
      key: 'result', header: t('inventory.result'), accessor: (r) => r.result,
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1">
          <Badge tone={RESULT_TONE[r.result]}>{label(r.result)}</Badge>
          {r.sync_state === 'conflict' && <Badge tone="warning">{t('inventory.syncConflicts')}</Badge>}
        </div>
      ),
    },
    { key: 'date', header: t('inventory.countedOn'), render: (r) => <span className="text-xs text-ink-faint">{r.inventory_date ? new Date(r.inventory_date).toLocaleDateString(intlLocale(locale)) : '—'}</span> },
    {
      key: 'verified', header: t('inventory.verified'),
      render: (r) => r.is_verified ? <Badge tone="success">{t('inventory.verified')}</Badge> : <span className="text-xs text-ink-faint">—</span>,
    },
    {
      key: 'actions', header: '', width: '210px', align: 'right',
      render: (r) => (
            <div className="flex justify-end gap-1">
          {writable && (
            <Button variant="secondary" size="sm" aria-label={r.result === 'not_inventoried' ? t('inventory.count') : t('inventory.recount')} title={r.result === 'not_inventoried' ? t('inventory.count') : t('inventory.recount')} onClick={() => onCount(r)}>
              <ClipboardCheck className="h-3.5 w-3.5" />
            </Button>
          )}
          {writable && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('inventory.quickMatch')}
              title={t('inventory.quickMatch')}
              loading={quickMatchId === r.id}
              onClick={() => onQuickMatch(r)}
            >
              <Check className="h-3.5 w-3.5 text-success" />
            </Button>
          )}
          {canVerifyNow && !closed && r.result !== 'not_inventoried' && !r.is_verified && (
            <Button variant="ghost" size="sm" aria-label={t('inventory.verify')} title={t('inventory.verify')} loading={verifyingId === r.id} onClick={() => onVerify(r, true)}>
              <CheckCheck className="h-3.5 w-3.5 text-success" />
            </Button>
          )}
          {canVerifyNow && !closed && r.is_verified && (
            <Button variant="ghost" size="sm" aria-label={t('inventory.unverify')} title={t('inventory.unverify')} loading={verifyingId === r.id} onClick={() => onVerify(r, false)}>
              <Undo2 className="h-3.5 w-3.5 text-ink-faint" />
            </Button>
          )}
          {canCreateMovement && !movementRequestedIds.has(r.id)
            && (r.result === 'missing' || (r.result === 'transferred' && Boolean(r.actual_location_id))) && (
            <Button
              variant="ghost"
              size="sm"
              aria-label={t('inventory.createMovementRequest')}
              title={t('inventory.createMovementRequest')}
              loading={movementRequestingId === r.id}
              onClick={() => onCreateMovement(r)}
            >
              {r.result === 'transferred'
                ? <ArrowLeftRight className="h-3.5 w-3.5 text-info" />
                : <FileWarning className="h-3.5 w-3.5 text-danger" />}
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <EnterpriseTable
      columns={columns}
      rows={records}
      rowKey={(r) => r.id}
      pageSize={records.length || 1}
      total={records.length}
      searchable={false}
      empty={
        <EmptyState
          title={resultFilter ? t('inventory.noFilterRecords') : t('inventory.noSnapshotRecords')}
          description={resultFilter ? t('inventory.tryDifferentFilter') : t('inventory.snapshotNoAssets')}
        />
      }
      toolbarActions={
        <div className="w-52">
          <SearchableSelect options={resultOptions} value={resultFilter} onChange={onResultFilter} placeholder={t('inventory.filterByResult')} />
        </div>
      }
    />
  );
}
