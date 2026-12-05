'use client';

/**
 * Inline desktop count editor.
 *
 * Mirrors the count modal's payload and validation, but stays docked beside the
 * worklist so a collector can save-and-next without opening/closing a dialog.
 * The result itself is always computed by the backend; the preview here only
 * mirrors the same rules.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, Check, PackageX, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Field, Input, Textarea } from '@/components/ui/form';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { Alert } from '@/components/ui/Alert';
import { useI18n } from '@/lib/i18n';
import {
  InventoryLookups,
  InventoryRecordRow,
  InventoryResult,
  RecordCountInput,
} from '../api';
import {
  CONDITION_NAMES,
  ConditionCount,
  composeNotes,
  conditionLabelKey,
  dominantCondition,
  parseConditionNotes,
  totalCondition,
} from '../condition-breakdown';
import { RESULT_TONE } from './RecordFormModal';

export type CountSaveMode = 'save' | 'next';

interface Props {
  record: InventoryRecordRow;
  lookups: InventoryLookups;
  writable: boolean;
  canProposeTransfer: boolean;
  busy: boolean;
  onSave: (payload: RecordCountInput, mode: CountSaveMode, options: { proposeTransfer: boolean }) => Promise<void>;
  onQuickFound: () => Promise<void>;
  onQuickMissing: () => Promise<void>;
  onClose: () => void;
}

export function CountEditor({
  record, lookups, writable, canProposeTransfer, busy, onSave, onQuickFound, onQuickMissing, onClose,
}: Props) {
  const { label, t } = useI18n();
  const isRecount = record.result !== 'not_inventoried';
  const [qty, setQty] = useState('');
  const [locationId, setLocationId] = useState<string | null>(null);
  const [statusId, setStatusId] = useState<string | null>(null);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [condition, setCondition] = useState<Record<string, string>>({});
  const [extraCounts, setExtraCounts] = useState<ConditionCount[]>([]);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [proposeTransfer, setProposeTransfer] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setQty(record.actual_quantity != null ? String(record.actual_quantity) : '');
    setLocationId(record.actual_location_id ?? record.expected_location_id);
    setStatusId(record.actual_status_id ?? record.expected_status_id);
    setEmployeeId(record.actual_employee_id ?? record.expected_employee_id);
    const parsed = parseConditionNotes(record.notes);
    const known = new Set<string>(CONDITION_NAMES.map((name) => name.toLowerCase()));
    setNotes(parsed.restNotes);
    setCondition(Object.fromEntries(CONDITION_NAMES.map((name) => [
      name,
      String(parsed.counts.find((count) => count.name.toLowerCase() === name.toLowerCase())?.quantity ?? ''),
    ])));
    setExtraCounts(parsed.counts.filter((count) => !known.has(count.name.toLowerCase())));
    setShowBreakdown(parsed.counts.some((count) => count.quantity > 0));
    setProposeTransfer(false);
  }, [record.id, record.updated_at, record.actual_quantity, record.actual_location_id, record.actual_status_id, record.actual_employee_id, record.notes]);

  const conditionCounts: ConditionCount[] = useMemo(() => [
    ...CONDITION_NAMES.map((name) => ({ name: name as string, quantity: Number(condition[name] || 0) })).filter((count) => count.quantity > 0),
    ...extraCounts,
  ], [condition, extraCounts]);

  const locationMismatch = (locationId ?? null) !== (record.expected_location_id ?? null);
  const preview: InventoryResult | null = useMemo(() => {
    if (qty === '') return null;
    const quantity = Number(qty);
    if (Number.isNaN(quantity) || quantity < 0) return null;
    if (quantity === 0) return 'missing';
    const expected = record.expected_quantity ?? 0;
    if (quantity < expected) return 'deficit';
    if (quantity > expected) return 'surplus';
    if ((locationId ?? null) !== (record.expected_location_id ?? null)) return 'transferred';
    return 'matched';
  }, [qty, locationId, record.expected_quantity, record.expected_location_id]);

  const locationOptions = useMemo(
    () => [...lookups.locations.entries()].map(([value, lbl]) => ({ value, label: lbl })),
    [lookups.locations],
  );
  const statusOptions = useMemo(
    () => [...lookups.statuses.values()].map((status) => ({ value: status.id, label: label(status.name) })),
    [lookups.statuses, label],
  );
  const employeeOptions = useMemo(
    () => [...lookups.employees.values()].map((employee) => ({
      value: employee.id,
      label: employee.department ? `${employee.name} · ${employee.department}` : employee.name,
    })),
    [lookups.employees],
  );

  const submit = async (event: FormEvent | null, mode: CountSaveMode) => {
    event?.preventDefault();
    setError(null);
    const quantity = Number(qty);
    if (qty === '' || Number.isNaN(quantity) || quantity < 0 || !Number.isInteger(quantity)) {
      setError(t('inventoryRecord.quantityInvalid'));
      return;
    }
    const invalidPart = CONDITION_NAMES.some((name) => {
      const value = Number(condition[name] || 0);
      return !Number.isInteger(value) || value < 0;
    });
    if (invalidPart) { setError(t('inventoryRecord.quantityInvalid')); return; }
    const breakdownTotal = totalCondition(conditionCounts);
    if (breakdownTotal > 0 && breakdownTotal !== quantity) {
      setError(t('inventoryRecord.breakdownMismatch').replace('{sum}', String(breakdownTotal)).replace('{qty}', String(quantity)));
      return;
    }
    const dominant = breakdownTotal > 0 ? dominantCondition(conditionCounts) : null;
    const dominantStatus = dominant
      ? [...lookups.statuses.values()].find((status) => status.name.trim().toLowerCase() === dominant.toLowerCase())
      : undefined;
    const payload: RecordCountInput = {
      actual_quantity: quantity,
      actual_location_id: locationId,
      actual_status_id: dominantStatus?.id ?? statusId,
      actual_employee_id: employeeId,
      notes: composeNotes(notes, breakdownTotal > 0 ? conditionCounts : []) ?? '',
    };
    await onSave(payload, mode, { proposeTransfer: proposeTransfer && locationMismatch });
  };

  return (
    <form onSubmit={(event) => void submit(event, 'save')} className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold text-ink" title={record._assetName}>{record._assetName}</h2>
          <p className="mt-0.5 font-mono text-xs text-ink-faint" dir="ltr">{record._assetCode}</p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-ink-muted">
        <span className="font-medium text-ink">{t('inventory.expected')}</span>{' '}
        {t('common.quantity')} {record.expected_quantity ?? '—'} · {record._expectedLocation ?? '—'}
        {record._expectedStatus ? ` · ${label(record._expectedStatus)}` : ''}
        {record._expectedEmployee ? ` · ${record._expectedEmployee}` : ''}
      </div>

      {!writable && (
        <Alert tone="warning">{t('inventory.stationReadOnly')}</Alert>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('inventoryRecord.countedQuantity')} className="col-span-2 sm:col-span-1">
          <Input
            id="count-qty"
            type="number"
            min={0}
            step={1}
            value={qty}
            onChange={(event) => setQty(event.target.value)}
            autoFocus
            disabled={!writable}
            required
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void submit(null, 'next');
              }
            }}
          />
        </Field>
        <Field label={t('inventoryRecord.actualLocation')} className="col-span-2 sm:col-span-1">
          <SearchableSelect
            options={locationOptions}
            value={locationId}
            onChange={(value) => { setLocationId(value); setProposeTransfer(false); }}
            placeholder={t('inventoryRecord.foundAt')}
            clearable={false}
            disabled={!writable}
          />
        </Field>
        <Field label={t('inventoryRecord.actualStatus')}>
          <SearchableSelect options={statusOptions} value={statusId} onChange={setStatusId} placeholder={t('inventoryRecord.condition')} disabled={!writable} />
        </Field>
        <Field label={t('inventoryRecord.actualCustodian')}>
          <SearchableSelect options={employeeOptions} value={employeeId} onChange={setEmployeeId} placeholder={t('inventoryRecord.holder')} disabled={!writable} />
        </Field>
      </div>

      {locationMismatch && (
        <div className="rounded-lg border border-info/30 bg-info/5 px-3 py-2 text-xs text-ink-muted">
          <p>{t('inventory.locationMismatchHint')}</p>
          {canProposeTransfer && (
            <label className="mt-2 flex items-center gap-2 text-ink">
              <input
                type="checkbox"
                className="h-4 w-4"
                checked={proposeTransfer}
                onChange={(event) => setProposeTransfer(event.target.checked)}
                disabled={!writable}
              />
              {t('inventory.proposeTransferNow')}
            </label>
          )}
        </div>
      )}

      <div>
        <button
          type="button"
          className="text-xs font-medium text-brand hover:underline"
          onClick={() => setShowBreakdown((value) => !value)}
        >
          {showBreakdown ? t('inventory.hideBreakdown') : t('inventory.showBreakdown')}
        </button>
        {showBreakdown && (
          <div className="mt-2 grid grid-cols-3 gap-2">
            {CONDITION_NAMES.map((name) => (
              <label key={name} className="space-y-1 text-xs text-ink-muted">
                <span>{t(conditionLabelKey(name) ?? name, name)}</span>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={condition[name] ?? ''}
                  onChange={(event) => setCondition((current) => ({ ...current, [name]: event.target.value }))}
                  disabled={!writable}
                />
              </label>
            ))}
          </div>
        )}
      </div>

      <Field label={t('inventoryRecord.notes')}>
        <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={t('inventoryRecord.notesPlaceholder')} disabled={!writable} />
      </Field>

      {preview && (
        <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
          <span className="text-ink-muted">{t('inventoryRecord.resultPreview')}</span>
          <Badge tone={RESULT_TONE[preview]}>{label(preview)}</Badge>
          {isRecount && <span className="text-xs text-ink-faint">{t('inventoryRecord.recountNotice')}</span>}
        </div>
      )}

      {error && <Alert tone="danger">{error}</Alert>}

      <p className="text-xs text-ink-faint">{t('inventory.statusReviewHint')}</p>

      <div className="grid grid-cols-2 gap-2">
        <Button type="button" variant="primary" size="sm" onClick={() => void submit(null, 'next')} loading={busy} disabled={!writable}>
          <Save className="h-4 w-4" /> {t('inventory.saveAndNext')}
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => void submit(null, 'save')} loading={busy} disabled={!writable}>
          {t('inventory.saveOnly')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => void onQuickFound()} loading={busy} disabled={!writable}>
          <Check className="h-4 w-4 text-success" /> {t('inventory.foundHere')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => void onQuickMissing()} loading={busy} disabled={!writable}>
          <PackageX className="h-4 w-4 text-danger" /> {t('inventory.markMissing')}
        </Button>
      </div>

      {locationMismatch && canProposeTransfer && !proposeTransfer && (
        <p className="flex items-center gap-1 text-xs text-ink-faint">
          <ArrowLeftRight className="h-3.5 w-3.5" /> {t('inventory.transferHint')}
        </p>
      )}
    </form>
  );
}
