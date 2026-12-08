'use client';

/**
 * Field Inventory Plan — choose one visit day and several locations, then print
 * the existing inventory form grouped by location with no page break between
 * locations. This page only selects/saves the plan; it never changes assets and
 * is deliberately separate from inventory cycles (no snapshot, no counts).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  ArrowDown, ArrowUp, CalendarDays, Check, ClipboardCheck, Download, Eye, FileText, GripVertical, MapPin, Pencil,
  Plus, Printer, RefreshCw, Trash2, TriangleAlert, X,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useCan } from '@/lib/auth/session-context';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { useI18n } from '@/lib/i18n';
import { humanError } from '@/lib/api/errors';
import { intlLocale } from '@/lib/format';
import { cn } from '@/lib/cn';
import { isBandRow, ReportOrientation } from '@/features/reports/api';
import {
  approveFieldInventoryPlan, createFieldInventoryPlan, deleteFieldInventoryPlan, downloadFieldInventoryPlan,
  fetchFieldInventoryPlanPdf, findFieldInventoryLocationConflicts, FieldInventoryPlan, getFieldInventoryCounts,
  getFieldInventoryPlanPreview, getFieldInventoryPlanSummary, listFieldInventoryLocations, listFieldInventoryPlans,
  PLAN_MAX_BLANK_ROWS, PLAN_MAX_COLUMN_WIDTH, PLAN_MAX_FONT_SIZE, PLAN_MAX_ROW_HEIGHT, PLAN_MIN_COLUMN_WIDTH,
  PLAN_MIN_FONT_SIZE, PLAN_MIN_ROW_HEIGHT, PlanApproval, PlanCounts, PlanLocationConflict, PlanLocationOption,
  PlanPresentation, PlanPreview, PlanRowHeight, PlanSummary, PlanWarningCode, printFieldInventoryPlan,
  updateFieldInventoryPlan,
} from '@/features/field-inventory/api';
import {
  INVENTORY_FORM_COLUMNS, INVENTORY_FORM_DEFAULT_HIDDEN,
} from '@/features/field-inventory/columns';

interface FormState {
  title: string;
  plannedDate: string;
  includeSub: boolean;
  notes: string;
  locationIds: string[];
  hiddenColumns: string[];
  presentation: PlanPresentation;
}

/** Printed points for a legacy row-height preset (saved before the numeric field existed). */
function planRowHeightPoints(value: PlanRowHeight | undefined): number {
  return value === 'compact' ? 22 : value === 'tall' ? 34 : 26;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** The default layout is exactly the inventory form printed today. */
function defaultPresentation(): PlanPresentation {
  const hidden = new Set(INVENTORY_FORM_DEFAULT_HIDDEN);
  return {
    version: 1,
    columns: INVENTORY_FORM_COLUMNS.map((column) => ({ key: column.key, visible: !hidden.has(column.key) })),
    row_height: 'normal',
    orientation: 'auto',
    rows_per_page: 0,
    show_totals: false,
    font_size: 9,
    row_height_points: 26,
    column_widths: {},
    blank_rows: {},
  };
}

/** Legacy plans have no saved columns; derive them from hidden_columns. */
function planPresentation(plan: FieldInventoryPlan): PlanPresentation {
  const saved = plan.presentation;
  const base = defaultPresentation();
  const hidden = new Set(plan.hidden_columns.length > 0 ? plan.hidden_columns : INVENTORY_FORM_DEFAULT_HIDDEN);
  return {
    ...base,
    ...(saved ?? {}),
    columns: saved?.columns?.length
      ? saved.columns.map((column) => ({ ...column }))
      : INVENTORY_FORM_COLUMNS.map((column) => ({ key: column.key, visible: !hidden.has(column.key) })),
    // Older plans stored only the preset; keep its height until the user saves a numeric one.
    font_size: saved?.font_size && saved.font_size > 0 ? saved.font_size : base.font_size,
    row_height_points: saved?.row_height_points && saved.row_height_points > 0
      ? saved.row_height_points
      : planRowHeightPoints(saved?.row_height),
    column_widths: { ...(saved?.column_widths ?? {}) },
    blank_rows: { ...(saved?.blank_rows ?? {}) },
  };
}

function emptyForm(): FormState {
  return {
    title: '',
    plannedDate: today(),
    includeSub: false,
    notes: '',
    locationIds: [],
    hiddenColumns: [...INVENTORY_FORM_DEFAULT_HIDDEN],
    presentation: defaultPresentation(),
  };
}

/** Flatten the location tree in full-path order (parents before children). */
function orderedLocations(locations: PlanLocationOption[]): PlanLocationOption[] {
  return [...locations].sort((a, b) =>
    a.full_path.localeCompare(b.full_path, undefined, { numeric: true, sensitivity: 'base' }));
}

export default function FieldInventoryPlanPage() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { confirm } = useConfirm();
  const can = useCan();
  const canCreate = can(PERMISSIONS.INVENTORY_CREATE);
  const canExport = can(PERMISSIONS.EXPORT_INVENTORY);

  const [plans, setPlans] = useState<FieldInventoryPlan[]>([]);
  const [locations, setLocations] = useState<PlanLocationOption[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [summary, setSummary] = useState<PlanSummary | null>(null);
  const [counts, setCounts] = useState<PlanCounts | null>(null);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  /** Other saved plans that already use one of the selected locations. */
  const [conflicts, setConflicts] = useState<PlanLocationConflict[]>([]);
  const [blankAllCount, setBlankAllCount] = useState('2');
  /** Page orientation for preview/print; the tenant setting applies when "auto". */
  const [orientation, setOrientation] = useState<ReportOrientation>('auto');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'save' | 'delete' | 'print' | 'preview' | 'download' | 'pdf' | 'approve' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locationSearch, setLocationSearch] = useState('');
  /** Column key being dragged in the print-layout editor. */
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  /** Location id being dragged in the walking-route order editor. */
  const [draggedLocation, setDraggedLocation] = useState<string | null>(null);
  /** Blob URL of the real, generated PDF shown in the full-page preview. */
  const [pdfPreview, setPdfPreview] = useState<{ url: string; title: string } | null>(null);
  const pdfFrameRef = useRef<HTMLIFrameElement>(null);
  const pdfDialogRef = useRef<HTMLDivElement>(null);

  const savedPlan = plans.find((plan) => plan.id === selectedId) ?? null;
  /** An approved plan is the evidence of a cycle snapshot; its scope is frozen. */
  const approved = savedPlan?.status === 'approved';
  const tree = useMemo(() => orderedLocations(locations), [locations]);
  const filteredTree = useMemo(() => {
    const term = locationSearch.trim().toLowerCase();
    if (!term) return tree;
    return tree.filter((location) => location.full_path.toLowerCase().includes(term));
  }, [tree, locationSearch]);
  const selected = useMemo(() => new Set(form.locationIds), [form.locationIds]);
  const locationById = useMemo(() => new Map(locations.map((location) => [location.id, location])), [locations]);
  const locationKey = useMemo(() => [...form.locationIds].sort().join(','), [form.locationIds]);
  const countFor = (id: string) => counts?.locations.find((row) => row.location_id === id);
  /** One line per (plan, location); the API can return the same pair more than once. */
  const uniqueConflicts = useMemo(() => {
    const seen = new Set<string>();
    return conflicts.filter((row) => {
      const key = `${row.plan_id}:${row.location_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [conflicts]);

  const loadPlans = useCallback(async () => {
    const list = await listFieldInventoryPlans();
    setPlans(list);
    return list;
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [list, nodes] = await Promise.all([listFieldInventoryPlans(), listFieldInventoryLocations()]);
        if (!alive) return;
        setPlans(list);
        setLocations(nodes);
        if (list.length > 0) setSelectedId(list[0].id);
      } catch (err) {
        if (alive) setError(humanError(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  // Load the selected plan into the editor and fetch its saved counters/warnings.
  useEffect(() => {
    if (!selectedId) return;
    const plan = plans.find((item) => item.id === selectedId);
    if (!plan) return;
    const presentation = planPresentation(plan);
    setForm({
      title: plan.title,
      plannedDate: plan.planned_date,
      includeSub: plan.include_sub_locations,
      notes: plan.notes ?? '',
      locationIds: (plan.locations ?? []).map((location) => location.location_id),
      // An empty set means "the form defaults", which is the same eleven columns.
      hiddenColumns: plan.hidden_columns.length > 0
        ? [...plan.hidden_columns]
        : [...INVENTORY_FORM_DEFAULT_HIDDEN],
      presentation,
    });
    setOrientation(presentation.orientation);
    setPreview(null);
    setPdfPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
    let alive = true;
    getFieldInventoryPlanSummary(plan.id)
      .then((data) => {
        if (!alive) return;
        setSummary(data);
        setCounts(data.counts);
      })
      .catch((err) => { if (alive) setError(humanError(err)); });
    return () => { alive = false; };
  }, [selectedId, plans]);

  // Live counters while the selection changes (before saving).
  useEffect(() => {
    if (form.locationIds.length === 0) {
      setCounts(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      getFieldInventoryCounts(form.locationIds, form.includeSub)
        .then((data) => { if (alive) setCounts(data); })
        .catch(() => undefined);
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [locationKey, form.includeSub, form.locationIds]);

  // Warn as soon as a location is already part of another saved plan. The
  // comparison is by the exact location id; the plan being edited is excluded.
  useEffect(() => {
    if (form.locationIds.length === 0) {
      setConflicts([]);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      findFieldInventoryLocationConflicts(form.locationIds, selectedId)
        .then((data) => { if (alive) setConflicts(data); })
        .catch(() => { if (alive) setConflicts([]); });
    }, 350);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [locationKey, form.locationIds, selectedId]);

  const closePdfPreview = useCallback(() => {
    setPdfPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }, []);

  // PDF preview is a modal dialog: trap Tab, close on Escape, restore focus.
  useEffect(() => {
    if (!pdfPreview) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => pdfDialogRef.current?.focus());
    const focusables = () =>
      Array.from(
        pdfDialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePdfPreview();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusables();
      if (items.length === 0) {
        event.preventDefault();
        pdfDialogRef.current?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, [pdfPreview, closePdfPreview]);

  // Release the last blob URL if the page unmounts while the preview is open.
  useEffect(() => () => {
    setPdfPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }, []);

  const startNew = () => {
    setSelectedId(null);
    setForm(emptyForm());
    setOrientation('auto');
    setSummary(null);
    setCounts(null);
    setPreview(null);
    closePdfPreview();
    setError(null);
  };

  const toggleLocation = (id: string) => {
    if (approved) return;
    setForm((current) => ({
      ...current,
      locationIds: current.locationIds.includes(id)
        ? current.locationIds.filter((locationId) => locationId !== id)
        : [...current.locationIds, id],
    }));
  };

  /** Remove one location from the selection without touching the tree checkbox. */
  const removeLocation = (id: string) => {
    if (approved) return;
    setForm((current) => ({
      ...current,
      locationIds: current.locationIds.filter((locationId) => locationId !== id),
    }));
  };

  const clearLocations = () => {
    if (approved) return;
    setForm((current) => ({ ...current, locationIds: [] }));
  };

  const setLocationBlankRows = (id: string, value: number) => {
    const count = Math.max(0, Math.min(PLAN_MAX_BLANK_ROWS, Number.isFinite(value) ? Math.round(value) : 0));
    setForm((current) => ({
      ...current,
      presentation: {
        ...current.presentation,
        blank_rows: { ...current.presentation.blank_rows, [id]: count },
      },
    }));
  };

  /** One value for every selected location (the per-row input still wins afterwards). */
  const applyBlankRowsToAll = () => {
    const parsed = Number.parseInt(blankAllCount, 10);
    const count = Number.isFinite(parsed) ? Math.max(0, Math.min(PLAN_MAX_BLANK_ROWS, parsed)) : 0;
    setForm((current) => ({
      ...current,
      presentation: {
        ...current.presentation,
        blank_rows: Object.fromEntries(current.locationIds.map((id) => [id, count])),
      },
    }));
  };

  /** Move a selected location in the walking route (the saved pick order). */
  const moveLocation = (id: string, direction: -1 | 1) => {
    if (approved) return;
    setForm((current) => {
      const next = [...current.locationIds];
      const index = next.indexOf(id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...current, locationIds: next };
    });
  };

  /** Drag-and-drop: drop the dragged location at the target's position. */
  const dropLocation = (targetId: string) => {
    const sourceId = draggedLocation;
    setDraggedLocation(null);
    if (approved || !sourceId || sourceId === targetId) return;
    setForm((current) => {
      const next = [...current.locationIds];
      const from = next.indexOf(sourceId);
      const to = next.indexOf(targetId);
      if (from < 0 || to < 0) return current;
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...current, locationIds: next };
    });
  };

  /** Never hide every column: an empty form would print a blank page. */
  const toggleColumn = (key: string) => {
    setForm((current) => {
      const columns = current.presentation.columns.map((column) =>
        column.key === key ? { ...column, visible: !column.visible } : column);
      if (!columns.some((column) => column.visible)) return current;
      return withColumns(current, columns);
    });
  };

  /** Keep hidden_columns in sync so older readers print the same form. */
  const withColumns = (current: FormState, columns: PlanPresentation['columns']): FormState => ({
    ...current,
    hiddenColumns: columns.filter((column) => !column.visible).map((column) => column.key),
    presentation: { ...current.presentation, columns },
  });

  const moveColumn = (key: string, direction: -1 | 1) => {
    setForm((current) => {
      const columns = [...current.presentation.columns];
      const index = columns.findIndex((column) => column.key === key);
      const next = index + direction;
      if (index < 0 || next < 0 || next >= columns.length) return current;
      [columns[index], columns[next]] = [columns[next], columns[index]];
      return withColumns(current, columns);
    });
  };

  /** Drag-and-drop: drop the dragged column at the target column's position. */
  const dropColumn = (targetKey: string) => {
    const sourceKey = draggedKey;
    setDraggedKey(null);
    if (!sourceKey || sourceKey === targetKey) return;
    setForm((current) => {
      const columns = [...current.presentation.columns];
      const from = columns.findIndex((column) => column.key === sourceKey);
      const to = columns.findIndex((column) => column.key === targetKey);
      if (from < 0 || to < 0) return current;
      const [moved] = columns.splice(from, 1);
      columns.splice(to, 0, moved);
      return withColumns(current, columns);
    });
  };

  const updatePresentation = (patch: Partial<PlanPresentation>) => {
    setForm((current) => ({
      ...current,
      presentation: { ...current.presentation, ...patch },
    }));
  };

  const save = async () => {
    if (!canCreate) return;
    if (form.title.trim().length < 2) { toast.error(t('fieldInventory.saveFailed'), t('fieldInventory.titleRequired')); return; }
    if (form.locationIds.length === 0) { toast.error(t('fieldInventory.saveFailed'), t('fieldInventory.locationsRequired')); return; }
    const overlaps = await findFieldInventoryLocationConflicts(form.locationIds, selectedId).catch(() => []);
    if (overlaps.length > 0) {
      const lines = [...new Map(overlaps.map((row) => [`${row.plan_id}:${row.location_id}`, row])).values()]
        .map((row) => t('fieldInventory.duplicateLine')
          .replace('{location}', row.full_path)
          .replace('{title}', row.plan_title)
          .replace('{date}', row.planned_date)
          .replace('{status}', t(`fieldInventory.status.${row.status}`)));
      const ok = await confirm({
        title: t('fieldInventory.duplicateTitle'),
        message: t('fieldInventory.duplicateMessage').replace('{plans}', lines.join(' · ')),
        confirmLabel: t('fieldInventory.duplicateContinue'),
      });
      if (!ok) return;
    }
    setBusy('save');
    setError(null);
    try {
      const base = {
        title: form.title.trim(),
        notes: form.notes.trim() || null,
        hidden_columns: form.hiddenColumns,
        presentation: { ...form.presentation, orientation },
      };
      const saved = selectedId
        ? await updateFieldInventoryPlan(selectedId, approved ? base : {
          ...base,
          planned_date: form.plannedDate,
          include_sub_locations: form.includeSub,
          location_ids: form.locationIds,
        })
        : await createFieldInventoryPlan({
          ...base,
          planned_date: form.plannedDate,
          include_sub_locations: form.includeSub,
          location_ids: form.locationIds,
        });
      await loadPlans();
      setSelectedId(saved.id);
      toast.success(t('fieldInventory.saved'), t('fieldInventory.savedMessage'));
    } catch (err) {
      const message = humanError(err);
      setError(message);
      toast.error(t('fieldInventory.saveFailed'), message);
    } finally {
      setBusy(null);
    }
  };

  /** Approve the saved plan into the annual cycle and snapshot its assets. */
  const approvePlan = async () => {
    if (!savedPlan || !canCreate || approved) return;
    const ok = await confirm({
      title: t('fieldInventory.approveTitle'),
      message: t('fieldInventory.approveMessage')
        .replace('{date}', savedPlan.planned_date)
        .replace('{count}', String(savedPlan.locations?.length ?? 0)),
      confirmLabel: t('fieldInventory.approveAction'),
    });
    if (!ok) return;
    setBusy('approve');
    try {
      const result: PlanApproval = await approveFieldInventoryPlan(savedPlan.id);
      await loadPlans();
      setSelectedId(result.plan.id);
      toast.success(
        t('fieldInventory.approved'),
        t('fieldInventory.approvedMessage')
          .replace('{cycle}', String(result.cycle.year))
          .replace('{count}', String(result.added_assets)),
      );
    } catch (err) {
      toast.error(t('fieldInventory.approveFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!savedPlan || !canCreate) return;
    const ok = await confirm({
      title: t('fieldInventory.deleteTitle'),
      message: t('fieldInventory.deleteMessage').replace('{title}', savedPlan.title),
      tone: 'danger',
      confirmLabel: t('fieldInventory.delete'),
    });
    if (!ok) return;
    setBusy('delete');
    try {
      await deleteFieldInventoryPlan(savedPlan.id);
      setSelectedId(null);
      setSummary(null);
      setPreview(null);
      closePdfPreview();
      setOrientation('auto');
      setForm(emptyForm());
      const list = await loadPlans();
      if (list.length > 0) setSelectedId(list[0].id);
      toast.success(t('fieldInventory.deleted'), t('fieldInventory.deletedMessage'));
    } catch (err) {
      toast.error(t('fieldInventory.deleteFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const showPreview = async () => {
    if (!savedPlan) { toast.error(t('fieldInventory.previewFailed'), t('fieldInventory.saveFirst')); return; }
    setBusy('preview');
    setError(null);
    try {
      const data = await getFieldInventoryPlanPreview(savedPlan.id, orientation);
      setPreview(data);
    } catch (err) {
      toast.error(t('fieldInventory.previewFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  /** Full-page preview of the real generated PDF (exact printed result). */
  const showPdfPreview = async () => {
    if (!savedPlan) { toast.error(t('fieldInventory.pdfPreviewFailed'), t('fieldInventory.saveFirst')); return; }
    setBusy('pdf');
    try {
      const blob = await fetchFieldInventoryPlanPdf(savedPlan.id, orientation);
      closePdfPreview();
      setPdfPreview({ url: URL.createObjectURL(new Blob([blob], { type: 'application/pdf' })), title: savedPlan.title });
    } catch (err) {
      toast.error(t('fieldInventory.pdfPreviewFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const printPlan = async () => {
    if (!savedPlan) { toast.error(t('fieldInventory.printFailed'), t('fieldInventory.saveFirst')); return; }
    setBusy('print');
    try {
      await printFieldInventoryPlan(savedPlan.id, orientation);
    } catch (err) {
      toast.error(t('fieldInventory.printFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const exportFile = async (format: 'xlsx' | 'csv') => {
    if (!savedPlan) { toast.error(t('fieldInventory.exportFailed'), t('fieldInventory.saveFirst')); return; }
    setBusy('download');
    try {
      await downloadFieldInventoryPlan(savedPlan.id, format, orientation);
    } catch (err) {
      toast.error(t('fieldInventory.exportFailed'), humanError(err));
    } finally {
      setBusy(null);
    }
  };

  const warningLabel = (code: PlanWarningCode): string => t(`fieldInventory.warning.${code}`);
  const totalAssets = counts?.total_assets ?? 0;

  return (
    <div>
      <PageHeader
        title={t('fieldInventory.title')}
        subtitle={t('fieldInventory.subtitle')}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={startNew} disabled={!canCreate}>
              <Plus className="h-4 w-4" /> {t('fieldInventory.newPlan')}
            </Button>
            <Button variant="secondary" onClick={() => void loadPlans()} loading={loading}>
              <RefreshCw className="h-4 w-4" /> {t('common.refresh')}
            </Button>
          </div>
        )}
      />

      <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Saved plans */}
        <Card className="p-0">
          <div className="border-b border-line p-3">
            <CardHeader title={t('fieldInventory.savedPlans')} subtitle={t('fieldInventory.savedPlansHint').replace('{count}', String(plans.length))} />
          </div>
          <div className="max-h-[70vh] divide-y divide-line overflow-auto">
            {plans.length === 0 && !loading && (
              <div className="p-4 text-sm text-ink-muted">
                <p className="font-medium text-ink">{t('fieldInventory.empty')}</p>
                <p className="mt-1 text-xs">{t('fieldInventory.emptyHint')}</p>
              </div>
            )}
            {plans.map((plan) => (
              <button
                key={plan.id}
                type="button"
                onClick={() => setSelectedId(plan.id)}
                className={`w-full p-3 text-start transition-colors hover:bg-surface-muted ${selectedId === plan.id ? 'bg-brand/10' : ''}`}
                aria-current={selectedId === plan.id ? 'true' : undefined}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-semibold text-ink">{plan.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    plan.status === 'approved'
                      ? 'bg-success-soft text-success'
                      : plan.status === 'ready'
                        ? 'bg-brand/15 text-brand'
                        : 'bg-surface-muted text-ink-muted'
                  }`}>
                    {t(`fieldInventory.status.${plan.status}`)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" />{plan.planned_date}</span>
                  <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{t('fieldInventory.locationCount').replace('{count}', String(plan.locations?.length ?? 0))}</span>
                </div>
              </button>
            ))}
          </div>
        </Card>

        <div className="space-y-4">
          {/* Plan details */}
          <Card>
            <CardHeader
              title={selectedId ? t('fieldInventory.editPlan') : t('fieldInventory.newPlan')}
              subtitle={t('fieldInventory.notCycle')}
              actions={selectedId ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={remove} loading={busy === 'delete'} disabled={!canCreate}>
                    <Trash2 className="h-4 w-4" /> {t('common.delete')}
                  </Button>
                </div>
              ) : undefined}
            />
            <CardBody>
              {error && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>
              )}
              {approved && (
                <p className="flex flex-wrap items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
                  <ClipboardCheck className="h-4 w-4" />
                  {t('fieldInventory.approvedInto')
                    .replace('{year}', savedPlan?.planned_date.slice(0, 4) ?? '')
                    .replace('{count}', String(savedPlan?.approved_assets ?? 0))}
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('fieldInventory.planTitle')} hint={t('fieldInventory.planTitleHint')}>
                  <Input
                    value={form.title}
                    onChange={(event) => setForm({ ...form, title: event.target.value })}
                    placeholder={t('fieldInventory.planTitlePlaceholder')}
                    maxLength={120}
                  />
                </Field>
                <Field label={t('fieldInventory.visitDate')}>
                  <Input
                    type="date"
                    value={form.plannedDate}
                    onChange={(event) => setForm({ ...form, plannedDate: event.target.value })}
                    disabled={approved}
                  />
                </Field>
              </div>
              <Field label={t('fieldInventory.notes')} hint={t('fieldInventory.optional')}>
                <Textarea
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  maxLength={500}
                  rows={2}
                />
              </Field>
              <Switch
                checked={form.includeSub}
                onChange={(next) => setForm({ ...form, includeSub: next })}
                label={t('fieldInventory.includeSub')}
                description={t('fieldInventory.includeSubHint')}
                disabled={approved}
              />
              <details className="rounded-lg border border-line" open>
                <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium text-ink">
                  {t('fieldInventory.columns')}
                  <span className="ms-2 text-xs font-normal text-ink-muted">
                    {t('fieldInventory.columnsCount')
                      .replace('{count}', String(form.presentation.columns.filter((column) => column.visible).length))}
                  </span>
                </summary>
                <div className="space-y-3 border-t border-line p-3">
                  <p className="text-xs text-ink-muted">{t('fieldInventory.columnsHint')}</p>
                  <p className="text-xs text-ink-faint">{t('fieldInventory.columnOrderHint')}</p>
                  <ul className="space-y-1">
                    {form.presentation.columns.map((column, index) => {
                      const meta = INVENTORY_FORM_COLUMNS.find((item) => item.key === column.key);
                      return (
                        <li
                          key={column.key}
                          draggable={canCreate}
                          onDragStart={() => setDraggedKey(column.key)}
                          onDragOver={(event) => { event.preventDefault(); }}
                          onDrop={() => dropColumn(column.key)}
                          onDragEnd={() => setDraggedKey(null)}
                          className={`flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm transition-colors ${
                            draggedKey === column.key ? 'border-brand bg-brand/10' : 'border-line bg-surface'
                          }`}
                        >
                          <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-ink-faint" aria-hidden="true" />
                          <input
                            type="checkbox"
                            className="ax-checkbox"
                            checked={column.visible}
                            disabled={!canCreate}
                            onChange={() => toggleColumn(column.key)}
                            aria-label={meta ? t(meta.labelKey) : column.key}
                          />
                          <span className={`min-w-0 flex-1 truncate ${column.visible ? '' : 'text-ink-faint line-through'}`}>
                            {meta ? t(meta.labelKey) : column.key}
                          </span>
                          <button
                            type="button"
                            onClick={() => moveColumn(column.key, -1)}
                            disabled={!canCreate || index === 0}
                            className="rounded p-1 text-ink-muted hover:bg-surface-muted disabled:opacity-30"
                            aria-label={t('fieldInventory.moveUp')}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveColumn(column.key, 1)}
                            disabled={!canCreate || index === form.presentation.columns.length - 1}
                            className="rounded p-1 text-ink-muted hover:bg-surface-muted disabled:opacity-30"
                            aria-label={t('fieldInventory.moveDown')}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <Field label={t('fieldInventory.fontSize')} hint={t('fieldInventory.fontSizeHint')}>
                      <Input
                        type="number"
                        min={PLAN_MIN_FONT_SIZE}
                        max={PLAN_MAX_FONT_SIZE}
                        value={form.presentation.font_size}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          updatePresentation({
                            font_size: Number.isFinite(parsed)
                              ? Math.max(PLAN_MIN_FONT_SIZE, Math.min(PLAN_MAX_FONT_SIZE, parsed))
                              : PLAN_MIN_FONT_SIZE,
                          });
                        }}
                        disabled={!canCreate}
                      />
                    </Field>
                    <Field label={t('fieldInventory.rowHeightPoints')} hint={t('fieldInventory.rowHeightPointsHint')}>
                      <Input
                        type="number"
                        min={PLAN_MIN_ROW_HEIGHT}
                        max={PLAN_MAX_ROW_HEIGHT}
                        value={form.presentation.row_height_points}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          updatePresentation({
                            row_height_points: Number.isFinite(parsed)
                              ? Math.max(PLAN_MIN_ROW_HEIGHT, Math.min(PLAN_MAX_ROW_HEIGHT, parsed))
                              : PLAN_MIN_ROW_HEIGHT,
                          });
                        }}
                        disabled={!canCreate}
                      />
                    </Field>
                    <Field label={t('fieldInventory.rowsPerPage')} hint={t('fieldInventory.rowsPerPageHint')}>
                      <Input
                        type="number"
                        min={0}
                        max={50}
                        value={form.presentation.rows_per_page}
                        onChange={(event) => {
                          const parsed = Number.parseInt(event.target.value, 10);
                          updatePresentation({ rows_per_page: Number.isFinite(parsed) ? Math.max(0, Math.min(50, parsed)) : 0 });
                        }}
                        disabled={!canCreate}
                      />
                    </Field>
                    <label className="flex items-start gap-2 self-end pb-2 text-sm">
                      <input
                        type="checkbox"
                        className="ax-checkbox mt-0.5"
                        checked={form.presentation.show_totals}
                        disabled={!canCreate}
                        onChange={(event) => updatePresentation({ show_totals: event.target.checked })}
                      />
                      <span>
                        <span className="block font-medium text-ink">{t('fieldInventory.showTotals')}</span>
                        <span className="block text-xs text-ink-muted">{t('fieldInventory.showTotalsHint')}</span>
                      </span>
                    </label>
                  </div>
                  <p className="rounded-lg border border-dashed border-line bg-surface-muted/30 px-3 py-2 text-xs text-ink-muted">{t('fieldInventory.formatHint')}</p>
                </div>
              </details>
            </CardBody>
          </Card>

          {/* Location selection + counters */}
          <Card>
            <CardHeader
              title={t('fieldInventory.selectLocations')}
              subtitle={t('fieldInventory.selectedCount').replace('{count}', String(form.locationIds.length))}
              actions={form.locationIds.length > 0 ? (
                <Button variant="ghost" size="sm" onClick={clearLocations} disabled={!canCreate || approved}>
                  <X className="h-4 w-4" /> {t('fieldInventory.clearLocations')}
                </Button>
              ) : undefined}
            />
            <CardBody className="space-y-3">
              {form.locationIds.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-line">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-muted/60 px-3 py-2">
                    <p className="text-xs font-semibold text-ink">{t('fieldInventory.pickOrder')}</p>
                    <p className="text-[11px] text-ink-muted">{t('fieldInventory.pickOrderHint')}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
                    <span className="text-[11px] font-medium text-ink-muted">{t('fieldInventory.blankRowsApplyAll')}</span>
                    <input
                      type="number"
                      min={0}
                      max={PLAN_MAX_BLANK_ROWS}
                      value={blankAllCount}
                      onChange={(event) => setBlankAllCount(event.target.value)}
                      disabled={!canCreate || approved}
                      aria-label={t('fieldInventory.blankRowsApplyAll')}
                      className="h-7 w-16 rounded border border-line bg-surface px-1.5 text-center text-xs tabular-nums text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                    />
                    <Button variant="ghost" size="sm" onClick={applyBlankRowsToAll} disabled={!canCreate || approved}>
                      {t('fieldInventory.blankRowsApply')}
                    </Button>
                  </div>
                  <ol className="divide-y divide-line">
                    {form.locationIds.map((id, index) => {
                      const location = locationById.get(id);
                      const count = countFor(id);
                      return (
                        <li
                          key={id}
                          draggable={canCreate && !approved}
                          onDragStart={() => setDraggedLocation(id)}
                          onDragOver={(event) => { event.preventDefault(); }}
                          onDrop={() => dropLocation(id)}
                          onDragEnd={() => setDraggedLocation(null)}
                          className={`flex items-center gap-2 px-3 py-1.5 text-sm transition-colors ${
                            draggedLocation === id ? 'bg-brand/10' : 'bg-surface'
                          }`}
                        >
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[11px] font-semibold text-brand">
                            {index + 1}
                          </span>
                          <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-ink-faint" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate" title={location?.full_path}>
                            {location?.full_path ?? id}
                          </span>
                          {count && (
                            <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-ink-muted">
                              {count.total_count}
                            </span>
                          )}
                          <label className="flex shrink-0 items-center gap-1" title={t('fieldInventory.blankRowsPerLocation')}>
                            <span className="text-[11px] text-ink-muted">+</span>
                            <input
                              type="number"
                              min={0}
                              max={PLAN_MAX_BLANK_ROWS}
                              value={form.presentation.blank_rows[id] ?? 0}
                              onChange={(event) => setLocationBlankRows(id, Number.parseInt(event.target.value, 10))}
                              disabled={!canCreate || approved}
                              aria-label={`${t('fieldInventory.blankRowsPerLocation')} — ${location?.full_path ?? id}`}
                              className="h-7 w-14 rounded border border-line bg-surface px-1 text-center text-xs tabular-nums text-ink focus:border-brand focus:outline-none disabled:opacity-60"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => moveLocation(id, -1)}
                            disabled={!canCreate || approved || index === 0}
                            className="rounded p-1 text-ink-muted hover:bg-surface-muted disabled:opacity-30"
                            aria-label={t('fieldInventory.moveUp')}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveLocation(id, 1)}
                            disabled={!canCreate || approved || index === form.locationIds.length - 1}
                            className="rounded p-1 text-ink-muted hover:bg-surface-muted disabled:opacity-30"
                            aria-label={t('fieldInventory.moveDown')}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeLocation(id)}
                            disabled={!canCreate || approved}
                            className="rounded p-1 text-danger hover:bg-danger/10 disabled:opacity-30"
                            aria-label={t('fieldInventory.removeLocation')}
                            title={t('fieldInventory.removeLocation')}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              )}
              {uniqueConflicts.length > 0 && (
                <div role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                  <p className="flex items-center gap-2 font-medium text-ink">
                    <TriangleAlert className="h-4 w-4 shrink-0 text-warning" />
                    {t('fieldInventory.duplicateWarning').replace('{count}', String(uniqueConflicts.length))}
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs text-ink-muted">
                    {uniqueConflicts.map((row) => (
                      <li key={`${row.plan_id}:${row.location_id}`}>
                        {t('fieldInventory.duplicateLine')
                          .replace('{location}', row.full_path)
                          .replace('{title}', row.plan_title)
                          .replace('{date}', row.planned_date)
                          .replace('{status}', t(`fieldInventory.status.${row.status}`))}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="relative">
                <MapPin className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
                <input
                  value={locationSearch}
                  onChange={(event) => setLocationSearch(event.target.value)}
                  placeholder={t('fieldInventory.searchLocations')}
                  className="ax-input ps-9"
                />
              </div>
              <div className="max-h-72 overflow-auto rounded-lg border border-line">
                {filteredTree.length === 0 && (
                  <p className="px-3 py-4 text-sm text-ink-muted">{t('fieldInventory.noLocations')}</p>
                )}
                {filteredTree.map((location) => {
                  const checked = selected.has(location.id);
                  const locationCount = countFor(location.id);
                  return (
                    <label
                      key={location.id}
                      className={`flex cursor-pointer items-center gap-2 border-b border-line/60 px-3 py-2 text-sm last:border-b-0 hover:bg-surface-muted ${location.is_active ? '' : 'opacity-60'}`}
                      style={{ paddingInlineStart: `${0.75 + Math.max(0, location.level_number) * 1.1}rem` }}
                    >
                      <input
                        type="checkbox"
                        className="ax-checkbox"
                        checked={checked}
                        disabled={!canCreate || approved || !location.is_active}
                        onChange={() => toggleLocation(location.id)}
                      />
                      <span className="min-w-0 flex-1 truncate">{location.full_path}</span>
                      {!location.is_active && <span className="text-[11px] text-ink-faint">{t('common.inactive')}</span>}
                      {locationCount && (
                        <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-ink-muted">
                          {form.includeSub
                            ? `${locationCount.direct_count} / ${locationCount.total_count}`
                            : locationCount.total_count}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-muted/60 px-3 py-2 text-sm">
                <span className="text-ink-muted">{t('fieldInventory.totalAssets')}</span>
                <span className="font-semibold text-ink">{totalAssets.toLocaleString(intlLocale(locale))}</span>
              </div>
              {summary && totalAssets > summary.max_assets && (
                <p role="alert" className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">
                  {t('fieldInventory.exceedsLimit').replace('{max}', String(summary.max_assets))}
                </p>
              )}
              {summary && summary.warnings.length > 0 && (
                <ul className="space-y-1 rounded-lg bg-warning/10 px-3 py-2 text-sm text-ink">
                  {summary.warnings.map((warning, index) => {
                    const location = savedPlan?.locations?.find((row) => row.location_id === warning.location_id);
                    return (
                      <li key={`${warning.code}-${warning.location_id ?? index}`} className="flex items-start gap-2">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                        <span>
                          {warningLabel(warning.code)}
                          {location ? ` — ${location.full_path}` : ''}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-ink-muted">
                  <span>{t('module.reportsOrientation')}</span>
                  <Select
                    className="h-9 w-auto min-w-[8.5rem] py-1 text-xs"
                    value={orientation}
                    onChange={(event) => {
                      const next = event.target.value as ReportOrientation;
                      setOrientation(next);
                      updatePresentation({ orientation: next });
                    }}
                    aria-label={t('module.reportsOrientation')}
                    disabled={!savedPlan}
                  >
                    {(['auto', 'portrait', 'landscape'] as const).map((item) => (
                      <option key={item} value={item}>{t(`module.reportsOrientation.${item}`)}</option>
                    ))}
                  </Select>
                </label>
                <Button onClick={save} loading={busy === 'save'} disabled={!canCreate}>
                  <Check className="h-4 w-4" /> {t('fieldInventory.savePlan')}
                </Button>
                {selectedId && !approved && (
                  <Button
                    onClick={() => void approvePlan()}
                    loading={busy === 'approve'}
                    disabled={!canCreate || form.locationIds.length === 0}
                  >
                    <ClipboardCheck className="h-4 w-4" /> {t('fieldInventory.approve')}
                  </Button>
                )}
                <Button variant="secondary" onClick={showPreview} loading={busy === 'preview'} disabled={!savedPlan}>
                  <FileText className="h-4 w-4" /> {t('fieldInventory.preview')}
                </Button>
                <Button variant="secondary" onClick={showPdfPreview} loading={busy === 'pdf'} disabled={!savedPlan || !canExport}>
                  <Eye className="h-4 w-4" /> {t('fieldInventory.pdfPreview')}
                </Button>
                <Button variant="secondary" onClick={printPlan} loading={busy === 'print'} disabled={!savedPlan || !canExport}>
                  <Printer className="h-4 w-4" /> {t('common.print')}
                </Button>
                <Button variant="ghost" onClick={() => void exportFile('xlsx')} loading={busy === 'download'} disabled={!savedPlan || !canExport}>
                  <Download className="h-4 w-4" /> {t('module.reportsFormat.xlsx')}
                </Button>
                <Button variant="ghost" onClick={() => void exportFile('csv')} loading={busy === 'download'} disabled={!savedPlan || !canExport}>
                  <Download className="h-4 w-4" /> {t('module.reportsFormat.csv')}
                </Button>
              </div>
            </CardBody>
          </Card>

          {/* Preview — the same table the PDF/Excel file prints, with live layout handles. */}
          {preview && (
            <PlanPreviewTable
              preview={preview}
              layout={form.presentation}
              editable={canCreate && !approved}
              onChange={updatePresentation}
              onClose={() => setPreview(null)}
            />
          )}

          {!selectedId && (
            <p className="flex items-center gap-2 text-xs text-ink-faint">
              <Pencil className="h-3.5 w-3.5" /> {t('fieldInventory.newPlanHint')}
            </p>
          )}
        </div>
      </div>

      {/* Real generated PDF: what you see is exactly what prints. */}
      {pdfPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3"
          role="dialog"
          aria-modal="true"
          aria-label={t('fieldInventory.pdfPreview')}
        >
          <div
            ref={pdfDialogRef}
            tabIndex={-1}
            className="flex h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-surface shadow-2xl outline-none"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-ink">{pdfPreview.title}</h2>
                <p className="text-xs text-ink-muted">{t('fieldInventory.pdfPreviewNote')}</p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => pdfFrameRef.current?.contentWindow?.print()}
                >
                  <Printer className="h-4 w-4" /> {t('common.print')}
                </Button>
                <Button variant="ghost" size="sm" onClick={closePdfPreview} aria-label={t('common.close')}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <iframe
              ref={pdfFrameRef}
              src={pdfPreview.url}
              title={pdfPreview.title}
              className="min-h-0 w-full flex-1 bg-white"
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** Each column's share of the table as a percentage, filling automatic columns with the remainder. */
function planColumnPercents(keys: string[], widths: Record<string, number>): number[] {
  if (keys.length === 0) return [];
  const explicitSum = keys.reduce((sum, key) => sum + (widths[key] ?? 0), 0);
  const autoCount = keys.filter((key) => widths[key] === undefined).length;
  const auto = autoCount > 0 ? Math.max((100 - explicitSum) / autoCount, PLAN_MIN_COLUMN_WIDTH) : 0;
  const weights = keys.map((key) => widths[key] ?? auto);
  const total = weights.reduce((sum, weight) => sum + weight, 0) || 1;
  return weights.map((weight) => (weight / total) * 100);
}

/**
 * Field-inventory plan preview. It mirrors the printed inventory form and lets the
 * user drag column borders and row edges. Those edits write straight into the
 * plan's presentation, so the next "Save plan" persists them for print/PDF/Excel.
 */
function PlanPreviewTable({
  preview,
  layout,
  editable,
  onChange,
  onClose,
}: {
  preview: PlanPreview;
  layout: PlanPresentation;
  editable: boolean;
  onChange: (patch: Partial<PlanPresentation>) => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const tableRef = useRef<HTMLTableElement>(null);
  const colDragRef = useRef<{ index: number; startX: number; left: number; right: number; width: number } | null>(null);
  const rowDragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const [draggingColumn, setDraggingColumn] = useState<number | null>(null);
  const [draggingRow, setDraggingRow] = useState(false);

  /** Keep the saved print order; a column the plan just hid disappears from the preview too. */
  const columns = useMemo(() => {
    const byKey = new Map(preview.columns.map((column) => [column.key, column]));
    const planned = layout.columns
      .filter((column) => column.visible && byKey.has(column.key))
      .map((column) => byKey.get(column.key)!);
    return planned.length > 0 ? planned : preview.columns;
  }, [layout.columns, preview.columns]);
  const percents = useMemo(
    () => planColumnPercents(columns.map((column) => column.key), layout.column_widths),
    [columns, layout.column_widths],
  );
  const rowHeightPx = Math.max(16, Math.round(layout.row_height_points * 4 / 3));
  const fontSize = Math.min(PLAN_MAX_FONT_SIZE, Math.max(PLAN_MIN_FONT_SIZE, layout.font_size));
  const shownRows = preview.rows.filter((row) => !isBandRow(row) && row.__blank !== true).length;
  const canResize = editable && columns.length > 0;

  const startColumnDrag = (index: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canResize || index < 0 || index >= columns.length - 1) return;
    const width = tableRef.current?.getBoundingClientRect().width ?? 0;
    if (width <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    colDragRef.current = {
      index,
      startX: event.clientX,
      left: percents[index] ?? 0,
      right: percents[index + 1] ?? 0,
      width,
    };
    setDraggingColumn(index);
  };

  const moveColumnDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = colDragRef.current;
    if (!drag) return;
    const direction = locale === 'ar' ? -1 : 1;
    const delta = ((event.clientX - drag.startX) / drag.width) * 100 * direction;
    const total = drag.left + drag.right;
    const leftKey = columns[drag.index]?.key;
    const rightKey = columns[drag.index + 1]?.key;
    if (!leftKey || !rightKey) return;
    let left = Math.min(Math.max(drag.left + delta, PLAN_MIN_COLUMN_WIDTH), total - PLAN_MIN_COLUMN_WIDTH);
    if (left > PLAN_MAX_COLUMN_WIDTH) left = PLAN_MAX_COLUMN_WIDTH;
    if (total - left > PLAN_MAX_COLUMN_WIDTH) left = total - PLAN_MAX_COLUMN_WIDTH;
    const widthLeft = Math.round(left * 10) / 10;
    const widthRight = Math.round((total - widthLeft) * 10) / 10;
    onChange({ column_widths: { ...layout.column_widths, [leftKey]: widthLeft, [rightKey]: widthRight } });
  };

  const endColumnDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    colDragRef.current = null;
    setDraggingColumn(null);
  };

  const startRowDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!canResize) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    rowDragRef.current = { startY: event.clientY, startHeight: layout.row_height_points };
    setDraggingRow(true);
  };

  const moveRowDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = rowDragRef.current;
    if (!drag) return;
    const deltaPoints = (event.clientY - drag.startY) * 3 / 4;
    const next = Math.min(PLAN_MAX_ROW_HEIGHT, Math.max(PLAN_MIN_ROW_HEIGHT, Math.round(drag.startHeight + deltaPoints)));
    onChange({ row_height_points: next });
  };

  const endRowDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    rowDragRef.current = null;
    setDraggingRow(false);
  };

  const rowHandle = canResize ? (
    <button
      type="button"
      tabIndex={-1}
      aria-label={t('module.reportsLiveRowDrag')}
      title={t('module.reportsLiveRowDrag')}
      className={cn(
        'absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize touch-none transition-colors',
        draggingRow ? 'bg-brand/35' : 'hover:bg-brand/25',
      )}
      onPointerDown={startRowDrag}
      onPointerMove={moveRowDrag}
      onPointerUp={endRowDrag}
      onPointerCancel={endRowDrag}
    />
  ) : null;

  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{preview.title}</h2>
          <p className="text-xs text-ink-muted">{preview.filtersText}</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-ink-muted">
            <span>{t('fieldInventory.fontSize')}</span>
            <input
              type="number"
              min={PLAN_MIN_FONT_SIZE}
              max={PLAN_MAX_FONT_SIZE}
              value={layout.font_size}
              disabled={!editable}
              onChange={(event) => {
                const parsed = Number.parseInt(event.target.value, 10);
                onChange({
                  font_size: Number.isFinite(parsed)
                    ? Math.max(PLAN_MIN_FONT_SIZE, Math.min(PLAN_MAX_FONT_SIZE, parsed))
                    : PLAN_MIN_FONT_SIZE,
                });
              }}
              className="h-8 w-14 rounded border border-line bg-surface px-1.5 text-center text-xs tabular-nums text-ink focus:border-brand focus:outline-none disabled:opacity-60"
            />
          </label>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label={t('common.close')}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="overflow-auto p-3">
        {preview.rows.length === 0 ? (
          <p className="py-4 text-sm text-ink-muted">{t('common.noData')}</p>
        ) : (
          <table
            ref={tableRef}
            className="w-full table-fixed border-collapse [&_td]:border [&_td]:border-line [&_th]:border [&_th]:border-line"
            style={{ fontSize: `${fontSize}pt`, minWidth: 720 }}
          >
            <caption className="sr-only">{preview.title}</caption>
            <colgroup>
              {columns.map((column, index) => (
                <col key={column.key} style={{ width: `${percents[index] ?? 0}%` }} />
              ))}
            </colgroup>
            <thead className="bg-surface-muted text-ink-muted">
              <tr style={{ height: rowHeightPx }}>
                {columns.map((column, index) => (
                  <th key={column.key} scope="col" className="relative whitespace-nowrap px-2 py-1.5 font-semibold" title={column.label}>
                    {column.label}
                    {index === 0 && rowHandle}
                    {canResize && index < columns.length - 1 && (
                      <button
                        type="button"
                        role="separator"
                        aria-orientation="vertical"
                        tabIndex={-1}
                        aria-label={`${column.label} — ${t('module.reportsLiveColumnDrag')}`}
                        className={cn(
                          'absolute inset-y-0 z-10 w-2 cursor-col-resize touch-none transition-colors',
                          draggingColumn === index ? 'bg-brand/45' : 'hover:bg-brand/25',
                        )}
                        style={{ insetInlineEnd: -5 }}
                        onPointerDown={(event) => startColumnDrag(index, event)}
                        onPointerMove={moveColumnDrag}
                        onPointerUp={endColumnDrag}
                        onPointerCancel={endColumnDrag}
                      />
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((row, index) => isBandRow(row) ? (
                <tr key={`band-${index}`} className={row.__level === 0 ? 'bg-brand/10' : 'bg-surface-muted/60'}>
                  <td colSpan={Math.max(columns.length, 1)} className="py-1 pe-2 font-semibold" style={{ paddingInlineStart: `${0.5 + row.__level * 1.25}rem` }}>
                    {row.__group === '' ? '-' : row.__group} <span className="font-normal text-ink-muted">({row.__count})</span>
                  </td>
                </tr>
              ) : (
                <tr key={`row-${index}`} className={row.__blank === true ? 'text-ink-faint' : ''}>
                  {columns.map((column) => (
                    <td key={column.key} className="px-2 py-1 align-top" style={{ height: rowHeightPx }}>
                      {row.__blank === true ? '' : String(row[column.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-ink-muted">
        <span>{t('fieldInventory.previewNote').replace('{shown}', String(shownRows)).replace('{total}', String(preview.total))}</span>
        <span className="text-ink-faint">{t('fieldInventory.previewResizeHint')}</span>
        {preview.truncated && <span className="text-warning">{t('fieldInventory.previewTruncated')}</span>}
      </div>
    </Card>
  );
}
