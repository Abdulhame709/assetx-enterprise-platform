'use client';

/**
 * Asset Types — hierarchical classification management (backend: /categories).
 * Create root/child + rename/reparent — the backend exposes soft deactivation
 * rather than hard delete, so no hard-delete action is offered (contract parity).
 */
import { intlLocale } from '@/lib/format';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, FileSpreadsheet, Pencil, Plus, Power, Printer, RefreshCw, Search, Tag, Undo2 } from 'lucide-react';
import { PageHeader } from '@/components/ui/PageHeader';
import { CommandToolbar } from '@/components/ui/CommandToolbar';
import { Card, CardBody } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select } from '@/components/ui/form';
import { LoadingState, ErrorState, EmptyState } from '@/components/ui/states';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { humanError } from '@/lib/api/errors';
import { cn } from '@/lib/cn';
import { useAssetTypes, createAssetType, updateAssetType, deactivateAssetType, AssetTypeNode } from '@/features/asset-types/use-asset-types';
import { useI18n } from '@/lib/i18n';

type ModalState =
  | { mode: 'closed' }
  | { mode: 'create'; parent: AssetTypeNode | null }
  | { mode: 'edit'; node: AssetTypeNode };

export default function AssetTypesPage() {
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<ModalState>({ mode: 'closed' });
  const searchInputRef = useRef<HTMLInputElement>(null);
  const state = useAssetTypes();
  const toast = useToast();
  const { confirm } = useConfirm();
  const { t, locale } = useI18n();
  const [deactivatingId, setDeactivatingId] = useState<string | null>(null);

  const childrenOf = useMemo(() => {
    const map = new Map<string | null, AssetTypeNode[]>();
    for (const t of state.data ?? []) {
      const key = t.parent_id ?? null;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(t);
    }
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return map;
  }, [state.data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out: { node: AssetTypeNode; depth: number }[] = [];
    const all = state.data ?? [];
    if (q) {
      const byId = new Map(all.map((t) => [t.id, t]));
      const keep = new Set<string>();
      for (const t of all) {
        if (t.name.toLowerCase().includes(q) || t.full_path.toLowerCase().includes(q)) {
          let cur: AssetTypeNode | undefined = t;
          while (cur) { if (keep.has(cur.id)) break; keep.add(cur.id); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined; }
        }
      }
      const walk = (parent: string | null, depth: number) => {
        for (const child of childrenOf.get(parent) ?? []) {
          if (!keep.has(child.id)) continue;
          out.push({ node: child, depth });
          walk(child.id, depth + 1);
        }
      };
      walk(null, 0);
      return out;
    }
    const walk = (parent: string | null, depth: number) => {
      for (const child of childrenOf.get(parent) ?? []) {
        out.push({ node: child, depth });
        walk(child.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  }, [state.data, childrenOf, search]);

  const roots = state.data?.filter((t) => !t.parent_id).length ?? 0;

  const parentOptions = useMemo(() => {
    if (modal.mode !== 'edit') return [];
    const all = state.data ?? [];
    const children = new Map<string, string[]>();
    for (const item of all) {
      if (!item.parent_id) continue;
      const siblings = children.get(item.parent_id) ?? [];
      siblings.push(item.id);
      children.set(item.parent_id, siblings);
    }
    const descendants = new Set<string>();
    const visit = (id: string) => {
      for (const childId of children.get(id) ?? []) {
        if (descendants.has(childId)) continue;
        descendants.add(childId);
        visit(childId);
      }
    };
    visit(modal.node.id);
    return all
      .filter((item) => item.id !== modal.node.id && !descendants.has(item.id))
      .sort((a, b) => a.full_path.localeCompare(b.full_path));
  }, [state.data, modal]);

  const deactivate = async (node: AssetTypeNode) => {
    const accepted = await confirm({
      title: t('assetTypes.deactivateTitle').replace('{name}', node.name),
      message: t('assetTypes.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('assetTypes.deactivate'),
    });
    if (!accepted) return;
    setDeactivatingId(node.id);
    try {
      await deactivateAssetType(node.id);
      toast.success(t('assetTypes.deactivated'), t('assetTypes.saved'));
      state.reload();
    } catch (err) {
      toast.error(t('common.error'), humanError(err));
    } finally {
      setDeactivatingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        title={t('assetTypes.title')}
        subtitle={t('assetTypes.summary').replace('{count}', (state.data?.length ?? 0).toLocaleString(intlLocale(locale))).replace('{roots}', roots.toLocaleString(intlLocale(locale)))}
      />

      <CommandToolbar
        label={t('assetTypes.commandToolbar')}
        actions={[
          { id: 'search', label: t('assetTypes.searchCommand'), icon: Search, onClick: () => searchInputRef.current?.focus(), variant: 'primary' },
          { id: 'refresh', label: t('common.refresh'), icon: RefreshCw, onClick: state.reload, loading: state.status === 'loading' },
          { id: 'print', label: t('common.print'), icon: Printer, onClick: () => window.print(), separated: true },
          { id: 'import', label: t('assets.importExcel'), icon: FileSpreadsheet, href: '/import-data?resource=categories', permission: PERMISSIONS.CATEGORY_CREATE, separated: true },
          { id: 'add', label: t('assetTypes.new'), icon: Plus, onClick: () => setModal({ mode: 'create', parent: null }), permission: PERMISSIONS.CATEGORY_CREATE, variant: 'primary' },
          { id: 'reset', label: t('assetTypes.resetSearch'), icon: Undo2, onClick: () => setSearch(''), disabled: !search },
        ]}
      />

      <Card className="p-0">
        <div className="border-b border-line p-3">
          <div className="relative max-w-sm">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <input
              ref={searchInputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('assetTypes.search')}
              className="ax-input ps-9"
            />
          </div>
        </div>
        <CardBody className="p-0">
          {state.status === 'loading' && <LoadingState rows={5} />}
          {state.status === 'error' && <ErrorState message={humanError(state.error)} onRetry={state.reload} />}
          {state.status === 'success' && rows.length === 0 && (
            <EmptyState
              title={search ? t('assetTypes.noMatch') : t('assetTypes.none')}
              description={
                search
                  ? t('assetTypes.noMatchDesc')
                  : t('assetTypes.noneDesc')
              }
              actionLabel={!search ? t('assetTypes.create') : undefined}
              onAction={!search ? () => setModal({ mode: 'create', parent: null }) : undefined}
            />
          )}
          {state.status === 'success' && rows.length > 0 && (
            <div className="divide-y divide-line">
              {rows.map(({ node, depth }) => (
                <div
                  key={node.id}
                  className={cn('group flex items-center gap-2 py-2 pe-2 hover:bg-surface-muted/60')}
                  style={{ paddingInlineStart: `${depth * 22 + 8}px` }}
                >
                  <ChevronRight className={cn('h-4 w-4 rotate-90 text-ink-faint', !(childrenOf.get(node.id)?.length) && 'opacity-0')} />
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-ink-muted">
                    <Tag className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span className="truncate text-sm font-medium text-ink">{node.name}</span>
                    {node.code && <span className="font-mono text-xs text-ink-faint" dir="ltr">{node.code}</span>}
                    {depth > 0 && <p className="truncate text-xs text-ink-faint">{node.full_path}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
                    <PermissionGate permission={PERMISSIONS.CATEGORY_CREATE}>
                      <button
                        type="button"
                        title={t('assetTypes.addChild')}
                        aria-label={t('assetTypes.addChild')}
                        className="rounded-md p-1.5 text-ink-faint hover:bg-brand/10 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                        onClick={() => setModal({ mode: 'create', parent: node })}
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </PermissionGate>
                    <PermissionGate permission={PERMISSIONS.CATEGORY_UPDATE}>
                      <button
                        type="button"
                        title={t('assetTypes.rename')}
                        aria-label={t('assetTypes.rename')}
                        className="rounded-md p-1.5 text-ink-faint hover:bg-brand/10 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                        onClick={() => setModal({ mode: 'edit', node })}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </PermissionGate>
                    <PermissionGate permission={PERMISSIONS.CATEGORY_DELETE}>
                      <button
                        type="button"
                        title={t('assetTypes.deactivate')}
                        aria-label={t('assetTypes.deactivate')}
                        disabled={deactivatingId === node.id}
                        className="rounded-md p-1.5 text-ink-faint hover:bg-danger/10 hover:text-danger disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/40"
                        onClick={() => deactivate(node)}
                      >
                        <Power className="h-4 w-4" />
                      </button>
                    </PermissionGate>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      {modal.mode !== 'closed' && (
        <AssetTypeModal
          mode={modal.mode}
          parent={modal.mode === 'create' ? modal.parent : null}
          node={modal.mode === 'edit' ? modal.node : null}
          parentOptions={parentOptions}
          onClose={() => setModal({ mode: 'closed' })}
          onSaved={(verb) => {
            toast.success(verb === 'edit' ? t('assetTypes.updated') : t('assetTypes.created'), t('assetTypes.saved'));
            state.reload();
            setModal({ mode: 'closed' });
          }}
        />
      )}
    </div>
  );
}

function AssetTypeModal({
  mode, parent, node, parentOptions, onClose, onSaved,
}: {
  mode: 'create' | 'edit';
  parent: AssetTypeNode | null;
  node: AssetTypeNode | null;
  parentOptions: AssetTypeNode[];
  onClose: () => void;
  onSaved: (verb: 'create' | 'edit') => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState(mode === 'edit' ? node?.name ?? '' : '');
  const [parentId, setParentId] = useState(mode === 'edit' ? node?.parent_id ?? '' : '');
  const [code, setCode] = useState(mode === 'edit' ? node?.code ?? '' : '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setName(mode === 'edit' ? node?.name ?? '' : '');
    setParentId(mode === 'edit' ? node?.parent_id ?? '' : '');
    setCode(mode === 'edit' ? node?.code ?? '' : '');
    setError(null);
  }, [mode, node]);

  const title = mode === 'edit'
    ? t('assetTypes.renameTitle').replace('{name}', node?.name ?? t('assetTypes.title'))
    : parent ? t('assetTypes.addUnder').replace('{name}', parent.name) : t('assetTypes.createTitle');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < 2) { setError(t('assetTypes.nameTooShort')); return; }
    setSaving(true);
    try {
      const payload = { name: name.trim(), ...(code.trim() ? { code: code.trim() } : {}) };
      if (mode === 'edit' && node) await updateAssetType(node.id, { ...payload, parent_id: parentId || null });
      else await createAssetType({ ...payload, parent_id: parent?.id ?? null });
      onSaved(mode);
    } catch (err) {
      setError(humanError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={title} size="sm">
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('assetTypes.name')} hint={t('assetTypes.nameHint')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus required minLength={2} />
        </Field>
        <Field label={t('assetTypes.code')} hint={t('assetTypes.codeHint')}>
          <Input value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" maxLength={60} />
        </Field>
        {mode === 'edit' && (
          <Field label={t('assetTypes.parent')} hint={t('assetTypes.parentHint')}>
            <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">{t('assetTypes.rootParent')}</option>
              {parentOptions.map((option) => (
                <option key={option.id} value={option.id}>{option.full_path}</option>
              ))}
            </Select>
          </Field>
        )}
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>{t('assetTypes.cancel')}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>
            {mode === 'edit' ? t('assetTypes.save') : t('assetTypes.create')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
