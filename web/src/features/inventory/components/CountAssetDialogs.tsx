'use client';

/**
 * Count-station asset dialogs.
 *
 * - NewCountAssetModal: creates a real asset (full master record) and links it
 *   to the current cycle as an added-during-cycle record (expected quantity 0).
 * - AttachExistingAssetModal: finds an active asset outside the cycle snapshot
 *   and links it with the same semantics.
 *
 * Both flows keep the asset master as the single source of truth and never
 * rewrite snapshot expectations.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Link2, Loader2, PackagePlus, Search } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/form';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { humanError } from '@/lib/api/errors';
import { useI18n } from '@/lib/i18n';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { getStatuses, getEmployees, ReferenceEmployee, ReferenceStatus } from '@/features/reference/api';
import { getCategories, getLocationsTree } from '@/features/assets/components/reference-selects';
import { AssetDetail, AssetSummary, createAsset, searchAssets } from '@/features/assets/api';
import type { NameLookup } from '@/features/assets/mappers';
import { attachInventoryAsset, InventoryRecordRow } from '../api';

interface NewAssetDialogProps {
  open: boolean;
  cycleId: string;
  defaultLocationId: string | null;
  onClose: () => void;
  onCreated: (record: InventoryRecordRow, asset: AssetDetail) => void;
}

interface NewAssetForm {
  name: string;
  categoryId: string | null;
  locationId: string | null;
  statusId: string | null;
  employeeId: string | null;
  quantity: string;
  serialNumber: string;
  barcode: string;
  notes: string;
}

const EMPTY_FORM: NewAssetForm = {
  name: '',
  categoryId: null,
  locationId: null,
  statusId: null,
  employeeId: null,
  quantity: '1',
  serialNumber: '',
  barcode: '',
  notes: '',
};

interface CreatedState {
  asset: AssetDetail;
  record?: InventoryRecordRow;
  attachError?: string;
}

export function NewCountAssetModal({ open, cycleId, defaultLocationId, onClose, onCreated }: NewAssetDialogProps) {
  const { t, locale } = useI18n();
  const [form, setForm] = useState<NewAssetForm>(EMPTY_FORM);
  const [categories, setCategories] = useState<{ value: string; label: string }[]>([]);
  const [locations, setLocations] = useState<{ value: string; label: string }[]>([]);
  const [statuses, setStatuses] = useState<ReferenceStatus[]>([]);
  const [employees, setEmployees] = useState<ReferenceEmployee[]>([]);
  const [refError, setRefError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<CreatedState | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({ ...EMPTY_FORM, locationId: defaultLocationId });
    setCreated(null);
    setError(null);
    setRefError(null);
    let active = true;
    Promise.all([
      getCategories(),
      getLocationsTree(),
      getStatuses(),
      getEmployees(),
    ])
      .then(([categoryRows, locationRows, statusRows, employeeRows]) => {
        if (!active) return;
        setCategories(categoryRows);
        setLocations(locationRows);
        setStatuses(statusRows);
        setEmployees(employeeRows);
        // Speed: a newly found asset is usually in a serviceable state. The
        // collector can still change it before saving.
        setForm((current) => ({
          ...current,
          statusId: current.statusId ?? statusRows[0]?.id ?? null,
        }));
      })
      .catch((err) => {
        if (active) setRefError(humanError(err, t('assetForm.formLoadFailed'), locale));
      });
    return () => { active = false; };
  }, [open, defaultLocationId, t, locale]);

  const set = <K extends keyof NewAssetForm>(key: K, value: NewAssetForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const attach = async (asset: AssetDetail): Promise<void> => {
    const { record } = await attachInventoryAsset(cycleId, asset.id, {
      actual_quantity: Number(form.quantity),
      actual_location_id: form.locationId,
      actual_status_id: form.statusId,
      actual_employee_id: form.employeeId,
      notes: form.notes.trim() || null,
    });
    setCreated({ asset, record });
    onCreated(record, asset);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (form.name.trim().length < 2) { setError(t('assetForm.nameTooShort')); return; }
    if (!form.categoryId) { setError(t('assetForm.chooseAssetType')); return; }
    if (!form.locationId) { setError(t('assetForm.chooseAssetLocation')); return; }
    if (!form.statusId) { setError(t('assetForm.chooseAssetStatus')); return; }
    const quantity = Number(form.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) { setError(t('assetForm.quantityInvalid')); return; }

    setSaving(true);
    let asset: AssetDetail;
    try {
      asset = await createAsset({
        name: form.name.trim(),
        category_id: form.categoryId,
        location_id: form.locationId,
        status_id: form.statusId,
        employee_id: form.employeeId || undefined,
        quantity,
        serial_number: form.serialNumber.trim() || undefined,
        barcode: form.barcode.trim() || undefined,
        notes: form.notes.trim() || undefined,
      });
      setCreated({ asset });
    } catch (err) {
      setError(humanError(err, t('common.genericError'), locale));
      setSaving(false);
      return;
    }

    try {
      await attach(asset);
    } catch (err) {
      // The asset exists now; keep it visible with an explicit retry instead of
      // letting the user submit the form again and create a duplicate.
      setCreated({ asset, attachError: humanError(err, t('inventory.attachFailed'), locale) });
    } finally {
      setSaving(false);
    }
  };

  const retryAttach = async () => {
    if (!created) return;
    setSaving(true);
    setError(null);
    try {
      await attach(created.asset);
    } catch (err) {
      setCreated({ ...created, attachError: humanError(err, t('inventory.attachFailed'), locale) });
    } finally {
      setSaving(false);
    }
  };

  const statusOptions = useMemo(
    () => statuses.map((status) => ({ value: status.id, label: status.name })),
    [statuses],
  );
  const employeeOptions = useMemo(
    () => employees.map((employee) => ({
      value: employee.id,
      label: employee.department ? `${employee.name} · ${employee.department}` : employee.name,
    })),
    [employees],
  );

  return (
    <Modal open={open} onClose={onClose} title={t('inventory.newAssetDialogTitle')} size="lg">
      {created ? (
        <div className="space-y-4">
          <Alert tone={created.attachError ? 'danger' : 'success'}>
            {created.attachError
              ? `${t('inventory.assetLinkFailed')}: ${created.attachError}`
              : t('inventory.assetLinkedToCycle')}
          </Alert>
          <div className="rounded-xl border border-line bg-surface-subtle p-4">
            <p className="text-base font-semibold text-ink"><bdi dir="auto">{created.asset.name}</bdi></p>
            <p className="mt-1 font-mono text-sm text-ink-muted" dir="ltr">{created.asset.base_asset_code}</p>
            {!created.attachError && (
              <p className="mt-2 text-sm text-ink-muted">{t('inventory.expectedZeroHint')}</p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            {created.attachError && (
              <Button type="button" variant="secondary" size="sm" onClick={() => void retryAttach()} loading={saving}>
                <Link2 className="h-4 w-4" /> {t('inventory.retryLink')}
              </Button>
            )}
            <Link
              href={`/assets/${created.asset.id}`}
              onClick={onClose}
              className="inline-flex items-center justify-center rounded-lg border border-line px-3 py-2 text-sm text-ink-muted hover:bg-surface-muted"
            >
              {t('inventory.openAssetRecord')}
            </Link>
            <Button type="button" variant="primary" size="sm" onClick={onClose}>
              {t('inventory.continueCounting')}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="rounded-lg bg-brand-soft px-3 py-2 text-xs text-ink-muted">
            {t('inventory.newAssetDialogHint')}
          </p>
          {refError && <Alert tone="danger">{refError}</Alert>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={t('assetForm.assetName')} className="sm:col-span-2">
              <Input
                value={form.name}
                onChange={(event) => set('name', event.target.value)}
                autoFocus
                minLength={2}
                required
                placeholder={t('assetForm.exampleName')}
              />
            </Field>
            <Field label={t('assetForm.assetType')}>
              <SearchableSelect
                options={categories}
                value={form.categoryId}
                onChange={(value) => set('categoryId', value)}
                placeholder={t('assetForm.chooseType')}
              />
            </Field>
            <Field label={t('assetForm.location')}>
              <SearchableSelect
                options={locations}
                value={form.locationId}
                onChange={(value) => set('locationId', value)}
                placeholder={t('assetForm.chooseLocation')}
              />
            </Field>
            <Field label={t('assetForm.status')}>
              <SearchableSelect
                options={statusOptions}
                value={form.statusId}
                onChange={(value) => set('statusId', value)}
                placeholder={t('assetForm.chooseStatus')}
                clearable={false}
              />
            </Field>
            <Field label={t('assetForm.custodian')}>
              <SearchableSelect
                options={employeeOptions}
                value={form.employeeId}
                onChange={(value) => set('employeeId', value)}
                placeholder={t('assetForm.optional')}
              />
            </Field>
            <Field label={t('assetForm.quantity')}>
              <Input
                type="number"
                min={1}
                step={1}
                value={form.quantity}
                onChange={(event) => set('quantity', event.target.value)}
                required
              />
            </Field>
            <Field label={t('assetForm.serialNumber')}>
              <Input value={form.serialNumber} onChange={(event) => set('serialNumber', event.target.value)} placeholder={t('assetForm.optional')} />
            </Field>
            <Field label={t('assetForm.barcode')}>
              <Input value={form.barcode} onChange={(event) => set('barcode', event.target.value)} placeholder={t('assetForm.optional')} />
            </Field>
            <Field label={t('assetForm.notes')} className="sm:col-span-2">
              <Textarea value={form.notes} onChange={(event) => set('notes', event.target.value)} placeholder={t('assetForm.internalNotes')} />
            </Field>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" size="sm" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" size="sm" loading={saving}>
              <PackagePlus className="h-4 w-4" /> {t('inventory.createAndLink')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

interface AttachExistingDialogProps {
  open: boolean;
  cycleId: string;
  initialQuery?: string;
  existingAssetIds: Set<string>;
  names: NameLookup;
  onClose: () => void;
  onAttached: (record: InventoryRecordRow, asset: AssetSummary) => void;
}

export function AttachExistingAssetModal({
  open,
  cycleId,
  initialQuery = '',
  existingAssetIds,
  names,
  onClose,
  onAttached,
}: AttachExistingDialogProps) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<AssetSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const debouncedQuery = useDebouncedValue(query.trim(), 300);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setResults([]);
    setError(null);
    setAttachingId(null);
  }, [open, initialQuery]);

  useEffect(() => {
    if (!open) return;
    if (debouncedQuery.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let active = true;
    setSearching(true);
    searchAssets({ q: debouncedQuery, limit: 12 }, undefined, names)
      .then((page) => { if (active) setResults(page.items); })
      .catch((err) => { if (active) setError(humanError(err, t('common.genericError'), locale)); })
      .finally(() => { if (active) setSearching(false); });
    return () => { active = false; };
  }, [open, debouncedQuery, names, t, locale]);

  const attach = async (asset: AssetSummary) => {
    setAttachingId(asset.id);
    setError(null);
    try {
      const { record } = await attachInventoryAsset(cycleId, asset.id, {});
      onAttached(record, asset);
      onClose();
    } catch (err) {
      setError(humanError(err, t('inventory.attachFailed'), locale));
    } finally {
      setAttachingId(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t('inventory.attachExistingTitle')} size="md">
      <div className="space-y-4">
        <p className="rounded-lg bg-brand-soft px-3 py-2 text-xs text-ink-muted">
          {t('inventory.attachExistingHint')}
        </p>
        <div className="relative">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('inventory.attachSearchPlaceholder')}
            className="ps-9"
            autoFocus
          />
        </div>
        {error && <Alert tone="danger">{error}</Alert>}
        {searching ? (
          <div className="flex items-center justify-center gap-2 py-6 text-sm text-ink-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> {t('common.loading')}
          </div>
        ) : debouncedQuery.length < 2 ? (
          <p className="py-4 text-center text-sm text-ink-muted">{t('inventory.attachSearchEmpty')}</p>
        ) : results.length === 0 ? (
          <p className="py-4 text-center text-sm text-ink-muted">{t('inventory.attachSearchNoResults')}</p>
        ) : (
          <ul className="max-h-80 divide-y divide-line overflow-auto rounded-lg border border-line">
            {results.map((asset) => {
              const linked = existingAssetIds.has(asset.id);
              return (
                <li key={asset.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink"><bdi dir="auto">{asset.name}</bdi></p>
                    <p className="truncate text-xs text-ink-muted">
                      <span className="font-mono" dir="ltr">{asset.base_asset_code}</span>
                      {asset._locationName ? ` · ${asset._locationName}` : ''}
                      {asset._statusName ? ` · ${asset._statusName}` : ''}
                    </p>
                  </div>
                  <Button
                    variant={linked ? 'ghost' : 'secondary'}
                    size="sm"
                    disabled={linked || attachingId !== null}
                    loading={attachingId === asset.id}
                    onClick={() => void attach(asset)}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {linked ? t('inventory.alreadyInCycle') : t('inventory.attachAction')}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
