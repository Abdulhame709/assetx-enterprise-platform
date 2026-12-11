'use client';

/**
 * Desktop inventory count station.
 *
 * A single search-first workspace for the person counting: scan/type to filter,
 * pick a row, record the count in the docked editor, and move on. It covers the
 * five field situations explicitly:
 *   - found in place (quick action / editor)
 *   - missing (quick action / quantity 0)
 *   - moved, with an optional pending transfer proposal
 *   - status/custodian edits recorded on the count
 *   - new assets found on site (create + link) or active assets outside the
 *     snapshot (link as an added record).
 *
 * The asset master is never rewritten by counting; movements stay pending.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft, ArrowRight, ChevronDown, CloudUpload, Columns3, Download, Link2,
  PackagePlus, Search, Undo2,
} from 'lucide-react';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/form';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useToast } from '@/components/ui/Toast';
import { useCan } from '@/lib/auth/session-context';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { humanError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { usePublishCrumbTitle } from '@/lib/crumb-title';
import { AssetDetail, AssetSummary } from '@/features/assets/api';
import { EMPTY_NAMES } from '@/features/assets/mappers';
import {
  createPendingMutationFromRecord,
  getStoredSnapshot,
  listPendingInventoryMutations,
  saveStoredSnapshot,
} from '@/features/inventory/offline-store';
import {
  enrichRecords,
  getMobileSnapshot,
  InventoryRecordRow,
  RecordCountInput,
  updateRecord,
  createTransferProposal,
} from '@/features/inventory/api';
import { syncPendingInventoryMutations } from '@/features/inventory/sync-inventory';
import {
  CountFilterState,
  CountTab,
  countTabCounts,
  filterCountRecords,
  sortCountRecords,
} from '@/features/inventory/count-filters';
import { deriveLocalResult, useCycleDetail } from '@/features/inventory/use-inventory';
import { CountEditor, CountSaveMode } from '@/features/inventory/components/CountEditor';
import {
  AttachExistingAssetModal,
  NewCountAssetModal,
} from '@/features/inventory/components/CountAssetDialogs';
import { RESULT_TONE } from '@/features/inventory/components/RecordFormModal';

const COUNT_TABS: CountTab[] = ['all', 'uncounted', 'variances', 'added'];

const TAB_LABEL: Record<CountTab, string> = {
  all: 'inventory.tabAll',
  uncounted: 'inventory.tabUncounted',
  variances: 'inventory.tabVariances',
  added: 'inventory.tabAdded',
};

/** Columns the counter can show/hide in the asset list. */
type CountColumnKey = 'category' | 'location' | 'serial' | 'status' | 'custodian' | 'expected' | 'actual' | 'result';

const COUNT_COLUMNS: { key: CountColumnKey; labelKey: string; align?: 'end' }[] = [
  { key: 'category', labelKey: 'inventory.categoryColumn' },
  { key: 'location', labelKey: 'inventory.locationColumn' },
  { key: 'serial', labelKey: 'inventory.serialColumn' },
  { key: 'status', labelKey: 'inventory.statusColumn' },
  { key: 'custodian', labelKey: 'inventory.custodianColumn' },
  { key: 'expected', labelKey: 'inventory.expectedColumn', align: 'end' },
  { key: 'actual', labelKey: 'inventory.actualColumn', align: 'end' },
  { key: 'result', labelKey: 'inventory.resultColumn' },
];

const DEFAULT_COLUMNS: CountColumnKey[] = ['category', 'location', 'expected', 'result'];
const SPLIT_KEY = 'assetx.inventory.split';

export default function InventoryCountPage() {
  const { id } = useParams<{ id: string }>();
  const state = useCycleDetail(id);
  const data = state.data;
  const { t, label, locale } = useI18n();
  const toast = useToast();
  const can = useCan();
  usePublishCrumbTitle(data ? `${t('inventory.countStation')} · ${data.cycle.year}` : null);

  const [tab, setTab] = useState<CountTab>('uncounted');
  const [query, setQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [includeChildren, setIncludeChildren] = useState(true);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [statusId, setStatusId] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [offlineRevision, setOfflineRevision] = useState(0);
  const [newAssetOpen, setNewAssetOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [patched, setPatched] = useState<Record<string, InventoryRecordRow>>({});
  const [attached, setAttached] = useState<InventoryRecordRow[]>([]);
  const [online, setOnline] = useState(true);
  const [columns, setColumns] = useState<CountColumnKey[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_COLUMNS;
    try {
      const raw = JSON.parse(localStorage.getItem('assetx.inventory.columns') ?? 'null') as CountColumnKey[] | null;
      if (Array.isArray(raw) && raw.every((key) => COUNT_COLUMNS.some((column) => column.key === key))) return raw;
    } catch {
      // Ignore malformed preferences; fall back to the defaults.
    }
    return DEFAULT_COLUMNS;
  });
  const [split, setSplit] = useState<number>(() => {
    if (typeof window === 'undefined') return 66;
    const stored = Number(localStorage.getItem(SPLIT_KEY));
    return Number.isFinite(stored) && stored >= 35 && stored <= 85 ? stored : 66;
  });
  const splitRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startX: number; start: number } | null>(null);

  const toggleColumn = (key: CountColumnKey) => {
    setColumns((current) => {
      const next = current.includes(key) ? current.filter((item) => item !== key) : [...current, key];
      // Keep the chosen order stable and store it for the next session.
      const ordered = COUNT_COLUMNS.map((column) => column.key).filter((item) => next.includes(item));
      try { localStorage.setItem('assetx.inventory.columns', JSON.stringify(ordered)); } catch { /* private mode */ }
      return ordered;
    });
  };

  const startSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    dragRef.current = { startX: event.clientX, start: split };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveSplitDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const element = splitRef.current;
    if (!drag || !element) return;
    const width = element.getBoundingClientRect().width;
    if (width <= 0) return;
    const delta = ((event.clientX - drag.startX) / width) * 100;
    const next = Math.min(85, Math.max(35, drag.start + (locale === 'ar' ? -delta : delta)));
    setSplit(next);
  };

  const endSplitDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try { localStorage.setItem(SPLIT_KEY, String(Math.round(split))); } catch { /* private mode */ }
  };

  const pendingMutations = useMemo(
    () => listPendingInventoryMutations(id),
    [id, offlineRevision],
  );

  useEffect(() => {
    const update = () => setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const records = useMemo(() => {
    if (!data) return [];
    const base = data.records.map((record) => (
      patched[record.id] ? { ...record, ...patched[record.id] } : record
    ));
    const known = new Set(base.map((record) => record.id));
    const extras = attached
      .map((record) => (patched[record.id] ? { ...record, ...patched[record.id] } : record))
      .filter((record) => !known.has(record.id));
    return [...base, ...extras];
  }, [data, patched, attached]);

  const locationIds = useMemo(() => {
    if (!locationFilter || !data) return null;
    const selectedPath = data.lookups.locationPaths.get(locationFilter);
    if (!selectedPath) return new Set([locationFilter]);
    return new Set(
      [...data.lookups.locationPaths.entries()]
        .filter(([locationId, path]) => (includeChildren
          ? path === selectedPath || path.startsWith(`${selectedPath}.`)
          : locationId === locationFilter))
        .map(([locationId]) => locationId),
    );
  }, [locationFilter, includeChildren, data]);

  const filters: CountFilterState = useMemo(() => ({
    query,
    locationIds,
    categoryId,
    statusId,
    employeeId,
  }), [query, locationIds, categoryId, statusId, employeeId]);

  const tabCounts = useMemo(() => countTabCounts(records, filters), [records, filters]);
  const visible = useMemo(
    () => sortCountRecords(filterCountRecords(records, filters, tab)),
    [records, filters, tab],
  );
  const selectedRecord = useMemo(
    () => records.find((record) => record.id === selectedId) ?? null,
    [records, selectedId],
  );

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>(data?.lookups.categories ?? []);
    for (const record of records) {
      if (record._categoryId && !map.has(record._categoryId)) {
        map.set(record._categoryId, record._categoryName ?? record._categoryId);
      }
      if (record._subTypeId && !map.has(record._subTypeId)) {
        map.set(record._subTypeId, record._subTypeName ?? record._subTypeId);
      }
    }
    return [...map.entries()]
      .map(([value, text]) => ({ value, label: text }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [data?.lookups.categories, records]);

  const statusOptions = useMemo(
    () => [...(data?.lookups.statuses.values() ?? [])]
      .map((status) => ({ value: status.id, label: label(status.name) }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    [data?.lookups.statuses, label],
  );

  const employeeOptions = useMemo(
    () => [...(data?.lookups.employees.values() ?? [])]
      .map((employee) => ({
        value: employee.id,
        label: employee.department ? `${employee.name} · ${employee.department}` : employee.name,
      }))
      .sort((left, right) => left.label.localeCompare(right.label)),
    [data?.lookups.employees],
  );

  const locationOptions = useMemo(() => {
    const progress = new Map((data?.locations ?? []).map((location) => [location.id, location]));
    return [...(data?.lookups.locations.entries() ?? [])]
      .map(([value, text]) => {
        const item = progress.get(value);
        return {
          value,
          label: item ? `${text} (${item.counted}/${item.expected})` : text,
        };
      })
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [data?.locations, data?.lookups.locations]);

  const writable = data?.cycle.status === 'in_progress' && can(PERMISSIONS.INVENTORY_EXECUTE);
  const canCreateAsset = can(PERMISSIONS.ASSET_CREATE);
  const canPropose = can(PERMISSIONS.MOVEMENT_CREATE);
  const hasFilters = Boolean(locationFilter || categoryId || statusId || employeeId);
  const counted = records.filter((record) => record.actual_quantity != null).length;
  const total = records.length;
  const percent = total > 0 ? Math.round((counted / total) * 100) : 0;
  const allAssetIds = useMemo(() => new Set(records.map((record) => record.asset_id)), [records]);

  const nextVisibleId = (recordId: string): string | null => {
    if (visible.length === 0) return null;
    const index = visible.findIndex((record) => record.id === recordId);
    if (index < 0) return visible[0]?.id ?? null;
    return visible[index + 1]?.id ?? null;
  };

  const moveSelection = (step: 1 | -1) => {
    if (visible.length === 0) return;
    const index = visible.findIndex((record) => record.id === selectedId);
    const nextIndex = index < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, index + step));
    setSelectedId(visible[nextIndex]?.id ?? null);
  };

  const focusQuantity = () => {
    // The editor mounts after the selection state commits.
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('count-qty')?.focus()));
  };

  const patchRecord = (
    record: InventoryRecordRow,
    payload: RecordCountInput,
    syncState?: 'pending',
  ) => {
    const quantity = payload.actual_quantity ?? null;
    const locationId = payload.actual_location_id ?? null;
    setPatched((previous) => ({
      ...previous,
      [record.id]: {
        ...record,
        actual_quantity: quantity,
        actual_location_id: locationId,
        actual_status_id: payload.actual_status_id ?? null,
        actual_employee_id: payload.actual_employee_id ?? null,
        notes: payload.notes === undefined ? record.notes : payload.notes || null,
        inventory_date: new Date().toISOString().slice(0, 10),
        result: deriveLocalResult(record.expected_quantity, quantity, record.expected_location_id, locationId),
        sync_state: syncState ?? (record.sync_state === 'pending' ? 'pending' : 'synced'),
        updated_at: new Date().toISOString(),
      },
    }));
  };

  /** Persist in one place so online writes, offline queueing and proposals stay consistent. */
  const persistPayload = async (
    record: InventoryRecordRow,
    payload: RecordCountInput,
    proposeTransfer: boolean,
  ): Promise<'online' | 'offline'> => {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline) {
      const snapshot = getStoredSnapshot(id);
      const cached = snapshot?.records.find((item) => item.record_id === record.id);
      if (!cached) throw new Error(t('inventory.offlineSnapshotRequired'));
      createPendingMutationFromRecord(id, cached, payload);
      patchRecord(record, payload, 'pending');
      setOfflineRevision((revision) => revision + 1);
      toast.success(t('inventory.offlineCountSaved'), t('inventory.offlineCountSavedMessage'));
      return 'offline';
    }

    await updateRecord(record.id, payload);
    patchRecord(record, payload);

    if (
      proposeTransfer
      && canPropose
      && payload.actual_location_id
      && payload.actual_location_id !== record.expected_location_id
    ) {
      try {
        await createTransferProposal(record.id, t('inventory.movementReasonTransferred'));
        toast.success(
          t('inventory.transferProposalCreated'),
          t('inventory.transferProposalCreatedMessage'),
        );
      } catch (err) {
        // The count is already saved; the proposal can be retried from Movements.
        toast.error(t('inventory.transferProposalFailed'), humanError(err, undefined, locale));
      }
    }

    state.reload();
    return 'online';
  };

  const handleSave = async (
    record: InventoryRecordRow,
    payload: RecordCountInput,
    mode: CountSaveMode,
    options: { proposeTransfer: boolean },
  ) => {
    if (!writable) return;
    const next = mode === 'next' ? nextVisibleId(record.id) : null;
    setSaving(true);
    try {
      const result = await persistPayload(record, payload, options.proposeTransfer);
      if (result === 'online') {
        toast.success(t('inventory.countSaved'), t('inventory.countSavedMessage'));
      }
      if (mode === 'next') setSelectedId(next);
    } catch (err) {
      toast.error(t('inventory.saveFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setSaving(false);
    }
  };

  const quickCount = async (record: InventoryRecordRow, kind: 'found' | 'missing') => {
    if (!writable || saving) return;
    const expected = record.expected_quantity ?? 0;
    const payload: RecordCountInput = {
      // Assets added during the cycle expect 0, so "found" means one unit.
      actual_quantity: kind === 'found' ? (expected > 0 ? expected : 1) : 0,
      actual_location_id: record.expected_location_id,
      actual_status_id: record.actual_status_id ?? record.expected_status_id,
      actual_employee_id: record.actual_employee_id ?? record.expected_employee_id,
    };
    const next = nextVisibleId(record.id);
    setSaving(true);
    try {
      await persistPayload(record, payload, false);
      toast.success(
        kind === 'found' ? t('inventory.quickFoundToast') : t('inventory.quickMissingToast'),
        record._assetName,
      );
      setSelectedId(next);
    } catch (err) {
      toast.error(t('inventory.saveFailed'), humanError(err, t('common.genericError'), locale));
    } finally {
      setSaving(false);
    }
  };

  const handleAttached = (record: InventoryRecordRow, asset: AssetDetail | AssetSummary) => {
    if (!data) return;
    const enriched = enrichRecords([record], data.lookups)[0] ?? record;
    const row: InventoryRecordRow = {
      ...enriched,
      _assetName: asset.name,
      _assetCode: asset.base_asset_code,
      _categoryId: asset.category_id ?? null,
      _categoryName: asset.category_id
        ? data.lookups.categories.get(asset.category_id) ?? enriched._categoryName ?? null
        : enriched._categoryName ?? null,
    };
    setAttached((previous) => [row, ...previous.filter((item) => item.id !== row.id)]);
    setPatched((previous) => {
      const next = { ...previous };
      delete next[row.id];
      return next;
    });
    setSelectedId(row.id);
    setTab('added');
    state.reload();
  };

  const handleDownloadSnapshot = async () => {
    try {
      const snapshot = await getMobileSnapshot(id);
      const stored = saveStoredSnapshot(snapshot);
      toast.success(t('inventory.snapshotDownloaded'), `${stored.records.length} ${t('inventory.asset')}`);
    } catch (err) {
      toast.error(t('inventory.verificationFailed'), humanError(err, undefined, locale));
    }
  };

  const handleSync = async () => {
    if (pendingMutations.length === 0) return;
    setSyncing(true);
    try {
      const summary = await syncPendingInventoryMutations(id);
      const description = t('inventory.syncSummary')
        .replace('{synced}', String(summary.synced))
        .replace('{conflicts}', String(summary.conflicts))
        .replace('{failed}', String(summary.failed));
      if (summary.conflicts > 0) toast.warning(t('inventory.syncConflicts'), description);
      else if (summary.failed > 0) toast.warning(t('inventory.syncPending'), description);
      else toast.success(t('inventory.syncComplete'), description);
      setOfflineRevision((revision) => revision + 1);
      if (summary.synced > 0 || summary.conflicts > 0) state.reload();
    } catch (err) {
      toast.error(t('inventory.verificationFailed'), humanError(err, undefined, locale));
    } finally {
      setSyncing(false);
    }
  };

  // Keyboard-first counting: arrows move, F/M record the two common outcomes.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('textarea, select, [contenteditable="true"]')) return;
      // Only the quantity field participates; typing in search/filters stays untouched.
      const input = target?.closest('input');
      if (input && input.id !== 'count-qty') return;
      // Keep the number input's native ArrowUp/ArrowDown increment behaviour.
      if (input && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) return;
      if (newAssetOpen || attachOpen) return;

      if (event.key === '/') {
        event.preventDefault();
        document.getElementById('count-search')?.focus();
        return;
      }
      if (visible.length === 0) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        moveSelection(event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (!selectedRecord || !writable) return;
      if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        void quickCount(selectedRecord, 'found');
      } else if (event.key.toLowerCase() === 'm') {
        event.preventDefault();
        void quickCount(selectedRecord, 'missing');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!data) {
    return <AsyncBoundary state={state}>{() => null}</AsyncBoundary>;
  }

  const { cycle } = data;
  const BackIcon = locale === 'ar' ? ArrowRight : ArrowLeft;

  return (
    <div className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-surface text-ink">
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-line bg-surface-raised px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/inventory/${id}`}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-surface-muted focus:outline-none focus:ring-2 focus:ring-brand/40"
            aria-label={t('inventory.backToCycle')}
            title={t('inventory.backToCycle')}
          >
            <BackIcon className="h-4 w-4" />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-base font-semibold text-ink">
                {t('inventory.countStation')} · {cycle.year}
              </h1>
              <Badge tone={cycle.status === 'closed' ? 'success' : cycle.status === 'in_progress' ? 'warning' : 'neutral'}>
                {label(cycle.status)}
              </Badge>
              <Badge tone={online ? 'success' : 'warning'}>
                {online ? t('inventory.onlineMode') : t('inventory.offlineMode')}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              {t('inventory.stationProgress')
                .replace('{counted}', String(counted))
                .replace('{total}', String(total))}
              {pendingMutations.length > 0
                ? ` · ${t('inventory.pendingSyncCount').replace('{count}', String(pendingMutations.length))}`
                : ''}
            </p>
          </div>

          <div className="ms-auto flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleDownloadSnapshot()}
              disabled={!online}
            >
              <Download className="h-4 w-4" /> {t('inventory.downloadSnapshot')}
            </Button>
            {pendingMutations.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleSync()}
                loading={syncing}
                disabled={!online || syncing}
              >
                <CloudUpload className="h-4 w-4" /> {t('inventory.syncPending')} ({pendingMutations.length})
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAttachOpen(true)}
              disabled={!writable || !online}
              title={!online ? t('inventory.offlineAttachUnavailable') : undefined}
            >
              <Link2 className="h-4 w-4" /> {t('inventory.attachExistingAction')}
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setNewAssetOpen(true)}
              disabled={!writable || !online || !canCreateAsset}
              title={!online ? t('inventory.offlineAttachUnavailable') : !canCreateAsset ? t('inventory.assetCreateDenied') : undefined}
            >
              <PackagePlus className="h-4 w-4" /> {t('inventory.newAssetAction')}
            </Button>
          </div>
        </div>

        <div
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${percent}%` }} />
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface-muted/50 p-0.5">
            {COUNT_TABS.map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setTab(item)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition',
                  tab === item ? 'bg-surface-raised text-ink shadow-sm' : 'text-ink-muted hover:text-ink',
                )}
                aria-pressed={tab === item}
              >
                {t(TAB_LABEL[item])}
                <span className="ms-1.5 text-[11px] text-ink-faint">{tabCounts[item]}</span>
              </button>
            ))}
          </div>

          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input
              id="count-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('inventory.searchPlaceholder')}
              className="ps-9"
              autoFocus
              dir="auto"
              aria-label={t('inventory.searchPlaceholder')}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const first = visible[0];
                  if (first) {
                    setSelectedId(first.id);
                    focusQuantity();
                  }
                } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  moveSelection(event.key === 'ArrowDown' ? 1 : -1);
                } else if (event.key === 'Escape') {
                  setQuery('');
                }
              }}
            />
            <span className="pointer-events-none absolute end-3 top-1/2 hidden -translate-y-1/2 text-[10px] text-ink-faint lg:block">
              /
            </span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">
            {t('inventory.filtersLabel')}
          </span>
          <div className="w-48">
            <SearchableSelect
              options={locationOptions}
              value={locationFilter}
              onChange={setLocationFilter}
              placeholder={t('inventory.allLocations')}
            />
          </div>
          <label className="flex items-center gap-1.5 text-xs text-ink-muted">
            <input
              type="checkbox"
              className="h-3.5 w-3.5"
              checked={includeChildren}
              onChange={(event) => setIncludeChildren(event.target.checked)}
              disabled={!locationFilter}
            />
            {t('inventory.includeChildren')}
          </label>
          <div className="w-40">
            <SearchableSelect
              options={categoryOptions}
              value={categoryId}
              onChange={setCategoryId}
              placeholder={t('inventory.categoryFilter')}
            />
          </div>
          <div className="w-36">
            <SearchableSelect
              options={statusOptions}
              value={statusId}
              onChange={setStatusId}
              placeholder={t('inventory.statusFilter')}
            />
          </div>
          <div className="w-44">
            <SearchableSelect
              options={employeeOptions}
              value={employeeId}
              onChange={setEmployeeId}
              placeholder={t('inventory.employeeFilter')}
            />
          </div>
          <details className="relative">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs font-medium text-ink-muted hover:bg-surface-muted [&::-webkit-details-marker]:hidden">
              <Columns3 className="h-3.5 w-3.5" />
              {t('inventory.columnsTitle')}
              <ChevronDown className="h-3 w-3" />
            </summary>
            <div className="absolute end-0 z-40 mt-1 w-60 rounded-lg border border-line bg-surface-raised p-2 shadow-pop">
              <p className="px-1 pb-1 text-[10px] text-ink-faint">{t('inventory.columnsHint')}</p>
              {COUNT_COLUMNS.map((column) => (
                <label key={column.key} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs text-ink hover:bg-surface-muted">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5"
                    checked={columns.includes(column.key)}
                    onChange={() => toggleColumn(column.key)}
                  />
                  {t(column.labelKey)}
                </label>
              ))}
            </div>
          </details>
          {hasFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setLocationFilter(null);
                setCategoryId(null);
                setStatusId(null);
                setEmployeeId(null);
              }}
            >
              <Undo2 className="h-3.5 w-3.5" /> {t('inventory.clearFilters')}
            </Button>
          )}
          <span className="ms-auto text-[11px] text-ink-faint">
            {t('inventory.filteredCount')
              .replace('{shown}', String(visible.length))
              .replace('{total}', String(records.length))}
          </span>
        </div>
        </div>

        {!writable && (
          <div className="shrink-0 border-b border-warning/30 bg-warning/10 px-3 py-2 text-sm text-ink">
            {t('inventory.stationReadOnly')}
          </div>
        )}

        <div
          ref={splitRef}
          className="flex min-h-0 flex-1 flex-col overflow-hidden md:grid"
          style={{ gridTemplateColumns: `${split}% 10px minmax(0, 1fr)` }}
        >
          <section className="flex min-h-0 min-w-0 flex-col overflow-hidden border-line md:border-e">
            <div className="min-h-0 flex-1 overflow-auto">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">{t('nav.inventory')}</caption>
              <thead className="sticky top-0 z-10 bg-surface-muted text-[11px] uppercase tracking-wide text-ink-muted shadow-[0_1px_0_rgb(var(--ax-line))]">
                <tr>
                  <th className="w-8 px-2 py-2" aria-hidden="true" />
                  <th scope="col" className="px-3 py-2 text-start">{t('inventory.asset')}</th>
                  {COUNT_COLUMNS.filter((column) => columns.includes(column.key)).map((column) => (
                    <th key={column.key} scope="col" className={cn('whitespace-nowrap px-3 py-2', column.align === 'end' ? 'text-end' : 'text-start')}>
                      {t(column.labelKey)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={2 + columns.length} className="px-4 py-12 text-center text-sm text-ink-muted">
                      {records.length === 0 ? t('inventory.snapshotNoAssets') : t('inventory.noMatchingRecords')}
                    </td>
                  </tr>
                )}
                {visible.map((record) => {
                  const selected = record.id === selectedId;
                  const moved = record.actual_location_id != null
                    && record.actual_location_id !== record.expected_location_id;
                  return (
                    <tr
                      key={record.id}
                      tabIndex={0}
                      onClick={() => setSelectedId(record.id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          setSelectedId(record.id);
                        }
                      }}
                      className={cn(
                        'cursor-pointer align-middle transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40',
                        selected ? 'bg-brand-soft/70' : 'hover:bg-surface-muted/60',
                      )}
                      aria-current={selected ? 'true' : undefined}
                    >
                      <td className="px-2 py-1.5">
                        <span
                          className={cn(
                            'block h-2 w-2 rounded-full',
                            record.sync_state === 'pending'
                              ? 'bg-warning'
                              : record.result === 'not_inventoried'
                                ? 'bg-line'
                                : 'bg-success',
                          )}
                          aria-hidden="true"
                        />
                      </td>
                      <td className="max-w-56 px-3 py-1.5">
                        <p className="truncate text-[13px] font-medium text-ink">
                          <bdi dir="auto">{record._assetName}</bdi>
                        </p>
                        <p className="truncate font-mono text-[11px] text-ink-faint" dir="ltr">
                          {record._assetCode || '—'}
                          {record._serialNumber ? ` · ${record._serialNumber}` : ''}
                        </p>
                      </td>
                      {COUNT_COLUMNS.filter((column) => columns.includes(column.key)).map((column) => (
                        <td
                          key={column.key}
                          className={cn('px-3 py-1.5 text-xs', column.align === 'end' ? 'text-end tabular-nums text-ink-muted' : 'text-start text-ink-muted')}
                        >
                          {column.key === 'category' && (
                            <span className="block max-w-40 truncate"><bdi dir="auto">{record._subTypeName ?? record._categoryName ?? '—'}</bdi></span>
                          )}
                          {column.key === 'location' && (
                            <span className="block max-w-48">
                              <span className="block truncate"><bdi dir="auto">{record._expectedLocation ?? '—'}</bdi></span>
                              {moved && <span className="block truncate text-warning"><bdi dir="auto">→ {record._actualLocation ?? '—'}</bdi></span>}
                            </span>
                          )}
                          {column.key === 'serial' && <span className="font-mono" dir="ltr">{record._serialNumber || '—'}</span>}
                          {column.key === 'status' && <bdi dir="auto">{record._actualStatus ?? record._expectedStatus ?? '—'}</bdi>}
                          {column.key === 'custodian' && <span className="block max-w-40 truncate"><bdi dir="auto">{record._actualEmployee ?? record._expectedEmployee ?? '—'}</bdi></span>}
                          {column.key === 'expected' && (record.expected_quantity ?? '—')}
                          {column.key === 'actual' && (record.actual_quantity ?? '—')}
                          {column.key === 'result' && (
                            <span className="flex flex-wrap items-center gap-1">
                              <Badge tone={RESULT_TONE[record.result]}>{label(record.result)}</Badge>
                              {record.added_during_cycle && (
                                <Badge tone="info">{t('inventory.addedDuringCycle')}</Badge>
                              )}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-[11px] text-ink-faint">
            <span>{t('inventory.keyboardShortcuts')}</span>
            <span className="hidden sm:inline">{t('inventory.resizeHint')}</span>
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t('inventory.resizeHint')}
          className="hidden cursor-col-resize touch-none select-none items-center justify-center bg-line/40 transition-colors hover:bg-brand/30 md:flex"
          onPointerDown={startSplitDrag}
          onPointerMove={moveSplitDrag}
          onPointerUp={endSplitDrag}
          onPointerCancel={endSplitDrag}
        >
          <span className="h-10 w-1 rounded-full bg-ink-faint/50" />
        </div>

        <aside className="min-h-0 min-w-0 overflow-y-auto border-t border-line bg-surface-raised p-3 md:border-t-0">
          {selectedRecord ? (
            <CountEditor
              key={selectedRecord.id}
              record={selectedRecord}
              lookups={data.lookups}
              writable={writable}
              canProposeTransfer={canPropose}
              busy={saving}
              onSave={(payload, mode, options) => handleSave(selectedRecord, payload, mode, options)}
              onQuickFound={() => quickCount(selectedRecord, 'found')}
              onQuickMissing={() => quickCount(selectedRecord, 'missing')}
              onClose={() => setSelectedId(null)}
            />
          ) : (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-ink-faint">
                <Search className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-ink">{t('inventory.selectRecordToCount')}</p>
              <p className="text-xs text-ink-muted">{t('inventory.keyboardShortcuts')}</p>
            </div>
          )}
        </aside>
      </div>
      </div>

      <NewCountAssetModal
        open={newAssetOpen}
        cycleId={id}
        defaultLocationId={locationFilter ?? cycle.scope_location_id ?? null}
        onClose={() => setNewAssetOpen(false)}
        onCreated={(record, asset) => {
          handleAttached(record, asset);
          toast.success(t('inventory.assetLinkedToCycle'), asset.name);
        }}
      />
      <AttachExistingAssetModal
        open={attachOpen}
        cycleId={id}
        initialQuery={query}
        existingAssetIds={allAssetIds}
        names={EMPTY_NAMES}
        onClose={() => setAttachOpen(false)}
        onAttached={(record, asset) => {
          handleAttached(record, asset);
          toast.success(t('inventory.assetAttachedToCycle'), asset.name);
        }}
      />
    </div>
  );
}
