'use client';

/**
 * ReportSignaturesCard — the organization's signature strip labels, per report.
 * A report without saved labels prints the generator's default strip; clearing
 * the boxes and saving resets that report to the default.
 */
import { useMemo, useState } from 'react';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/form';
import { useToast } from '@/components/ui/Toast';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { useI18n } from '@/lib/i18n';
import { useCan } from '@/lib/auth/session-context';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { humanError } from '@/lib/api/errors';
import { useAsync } from '@/lib/use-async';
import {
  ReportDesigner, ReportSignatureLabels, getReportDesigner, getReportSignatures, updateReportSignatures,
} from '@/features/settings/api';

const MAX_SLOTS = 5;
const MAX_LABEL_LENGTH = 40;

interface SignatureData {
  designer: ReportDesigner;
  labels: ReportSignatureLabels;
}

export function ReportSignaturesCard() {
  const { t } = useI18n();
  const state = useAsync<SignatureData>(async () => {
    const [designer, labels] = await Promise.all([getReportDesigner(), getReportSignatures()]);
    return { designer, labels };
  }, []);
  return (
    <Card>
      <CardHeader title={t('settings.signaturesTitle')} subtitle={t('settings.signaturesDesc')} />
      <CardBody>
        <AsyncBoundary state={state}>{(data) => <SignatureForm initial={data} />}</AsyncBoundary>
      </CardBody>
    </Card>
  );
}

function SignatureForm({ initial }: { initial: SignatureData }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const canEdit = useCan()(PERMISSIONS.SETTINGS_UPDATE);
  const resources = useMemo(() => Object.keys(initial.designer.catalog), [initial.designer.catalog]);
  const [resource, setResource] = useState(resources[0] ?? 'assets');
  const [labels, setLabels] = useState<ReportSignatureLabels>(initial.labels);
  const [busy, setBusy] = useState(false);

  const title = (key: string) => initial.designer.titles[key]?.[locale === 'ar' ? 'ar' : 'en'] ?? key;
  const defaults = useMemo(() => defaultLabels(resource, t), [resource, t]);
  const slots = Array.from({ length: MAX_SLOTS }, (_, index) => labels[resource]?.[index] ?? '');

  const setSlot = (index: number, value: string) => {
    setLabels((current) => {
      const next = [...(current[resource] ?? [])];
      while (next.length < MAX_SLOTS) next.push('');
      next[index] = value.slice(0, MAX_LABEL_LENGTH);
      const clean = next.map((label) => label.trim());
      // Keep empty gaps only up to the last named slot.
      const last = clean.reduce((end, label, i) => (label ? i + 1 : end), 0);
      const saved = clean.slice(0, last);
      const out = { ...current };
      if (saved.length === 0) delete out[resource];
      else out[resource] = saved;
      return out;
    });
  };

  const save = async () => {
    setBusy(true);
    try {
      // Send every report: an empty list is how a cleared report returns to its default strip.
      const payload: Record<string, string[]> = {};
      for (const key of resources) payload[key] = labels[key] ?? [];
      const saved = await updateReportSignatures(payload);
      setLabels(saved);
      toast.success(t('settings.signaturesSaved'));
    } catch (error) {
      toast.error(t('settings.signaturesFailed'), humanError(error, undefined, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('settings.signaturesReport')}>
          <Select value={resource} onChange={(event) => setResource(event.target.value)}>
            {resources.map((key) => <option key={key} value={key}>{title(key)}</option>)}
          </Select>
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {slots.map((value, index) => (
          <Field key={index} label={`${t('settings.signaturesSlot')} ${index + 1}`}>
            <Input
              value={value}
              maxLength={MAX_LABEL_LENGTH}
              placeholder={defaults[index] ?? ''}
              disabled={!canEdit}
              onChange={(event) => setSlot(index, event.target.value)}
            />
          </Field>
        ))}
      </div>
      <p className="text-xs text-ink-muted">{t('settings.signaturesHint')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button loading={busy} disabled={!canEdit} onClick={() => void save()}>{t('common.save')}</Button>
        <Button variant="ghost" disabled={!canEdit || busy} onClick={() => {
          setLabels((current) => {
            const out = { ...current };
            delete out[resource];
            return out;
          });
        }}>{t('settings.signaturesReset')}</Button>
      </div>
    </div>
  );
}

/** The strip the generator prints when a report has no saved labels. */
function defaultLabels(resource: string, t: (key: string) => string): string[] {
  if (resource === 'employee-custody') {
    return [t('module.reportsSignatureEmployee'), t('module.reportsSignatureStorekeeper'), t('module.reportsSignatureManager')];
  }
  return [1, 2, 3, 4].map((n) => `${t('module.reportsSignatureMember')} ${n}`).concat(t('module.reportsSignatureChair'));
}
