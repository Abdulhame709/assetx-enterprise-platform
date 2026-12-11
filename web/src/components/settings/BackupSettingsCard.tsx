'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  DatabaseBackup,
  FolderOpen,
  HardDrive,
  Play,
  RefreshCw,
} from 'lucide-react';
import { Card, CardBody, CardHeader } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { Checkbox } from '@/components/ui/Checkbox';
import { useToast } from '@/components/ui/Toast';
import { AsyncBoundary } from '@/components/ui/AsyncBoundary';
import { useI18n } from '@/lib/i18n';
import { useCan } from '@/lib/auth/session-context';
import { PERMISSIONS } from '@/lib/auth/permissions';
import { humanError } from '@/lib/api/errors';
import { useAsync } from '@/lib/use-async';
import {
  BackupFileInfo,
  BackupSettings,
  BackupTarget,
  getBackupSettings,
  runBackup,
  updateBackupSettings,
} from '@/features/settings/api';

/** Full path accepted by the backup scripts: drive, UNC share, or POSIX mount. */
function isFolder(value: string): boolean {
  const folder = value.trim();
  if (!folder || folder.length > 260) return false;
  if (/[\u0000-\u001f\u007f<>"|?*]/.test(folder)) return false;
  if (/(^|[\\/])\.\.([\\/]|$)/.test(folder)) return false;
  return /^[A-Za-z]:[\\/]/.test(folder) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(folder) || folder.startsWith('/');
}

function isKeep(value: string): boolean {
  const number = Number(value);
  return /^\d+$/.test(value.trim()) && Number.isInteger(number) && number >= 1 && number <= 365;
}

function isSchedule(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Backup settings — local folder/retention/schedule, a manual run, and the cloud database status. */
export function BackupSettingsCard() {
  const { t } = useI18n();
  const state = useAsync<BackupSettings>(() => getBackupSettings(), []);
  return (
    <Card>
      <CardHeader title={t('backup.title')} subtitle={t('backup.desc')} />
      <CardBody>
        <AsyncBoundary state={state}>
          {(data) => <BackupForm initial={data} onRefresh={state.reload} />}
        </AsyncBoundary>
      </CardBody>
    </Card>
  );
}

function DatabaseLine({ data }: { data: BackupSettings }) {
  const { t } = useI18n();
  const mode = data.database.mode === 'cloud' ? t('backup.modeCloud') : t('backup.modeLocal');
  const provider = data.database.provider ? data.database.provider.toUpperCase() : null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-muted/40 px-3 py-2 text-sm">
      <span className="inline-flex items-center gap-1.5 text-ink">
        <DatabaseBackup className="h-4 w-4 text-ink-muted" />
        <span className="font-medium">{t('backup.mode')}:</span> {mode}
        {provider && <span className="text-ink-muted">({provider})</span>}
      </span>
      <span className="inline-flex items-center gap-1.5 text-ink-muted">
        {data.database.reachable ? (
          <CheckCircle2 className="h-4 w-4 text-success" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-danger" />
        )}
        {data.database.reachable ? t('backup.cloud.reachable') : t('backup.cloud.unreachable')}
      </span>
      {data.database.server && <span className="font-mono text-xs text-ink-faint" dir="ltr">{data.database.server}</span>}
    </div>
  );
}

function LastBackup({ info }: { info: BackupFileInfo | null }) {
  const { t, locale } = useI18n();
  if (!info) return <p className="text-sm text-ink-faint">{t('backup.none')}</p>;
  const date = info.modified_at ? new Date(info.modified_at).toLocaleString(locale === 'ar' ? 'ar' : 'en-GB') : '';
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="font-medium text-ink">{t('backup.last')}:</span>
      <bdi dir="ltr" className="font-mono text-xs text-ink-muted">{info.name}</bdi>
      <span className="text-ink-faint">{formatBytes(info.bytes)}</span>
      {date && <span className="text-ink-faint">{date}</span>}
    </div>
  );
}

function LogTail({ lines }: { lines: string[] }) {
  const { t } = useI18n();
  if (lines.length === 0) return <p className="text-xs text-ink-faint">{t('backup.noLog')}</p>;
  return (
    <details className="rounded-lg border border-line bg-surface-muted/40 px-3 py-2">
      <summary className="cursor-pointer text-xs font-medium text-ink-muted">{t('backup.log')}</summary>
      <pre dir="ltr" className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap break-all text-[11px] leading-5 text-ink-muted">
        {lines.join('\n')}
      </pre>
    </details>
  );
}

function BackupForm({ initial, onRefresh }: { initial: BackupSettings; onRefresh: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const canEdit = useCan()(PERMISSIONS.SETTINGS_UPDATE);
  const editable = canEdit && initial.capabilities.config_writable;

  const [saved, setSaved] = useState<BackupSettings>(initial);
  const [localEnabled, setLocalEnabled] = useState(initial.local.enabled);
  const [localFolder, setLocalFolder] = useState(initial.local.folder);
  const [localKeep, setLocalKeep] = useState(String(initial.local.keep));
  const [localSchedule, setLocalSchedule] = useState(initial.local.schedule);
  const [cloudEnabled, setCloudEnabled] = useState(initial.cloud.enabled);
  const [cloudFolder, setCloudFolder] = useState(initial.cloud.folder);
  const [cloudKeep, setCloudKeep] = useState(String(initial.cloud.keep));
  const [busy, setBusy] = useState<'save' | BackupTarget | null>(null);
  const [run, setRun] = useState<{ target: BackupTarget; ok: boolean; output: string } | null>(null);

  const localFolderOk = isFolder(localFolder);
  const localKeepOk = isKeep(localKeep);
  const scheduleOk = isSchedule(localSchedule);
  const cloudFolderOk = isFolder(cloudFolder);
  const cloudKeepOk = isKeep(cloudKeep);

  const dirty = (
    localEnabled !== saved.local.enabled
    || localFolder.trim() !== saved.local.folder
    || Number(localKeep) !== saved.local.keep
    || localSchedule !== saved.local.schedule
    || cloudEnabled !== saved.cloud.enabled
    || cloudFolder.trim() !== saved.cloud.folder
    || Number(cloudKeep) !== saved.cloud.keep
  );
  const valid = localFolderOk && localKeepOk && scheduleOk && cloudFolderOk && cloudKeepOk;

  function apply(next: BackupSettings) {
    setSaved(next);
    setLocalEnabled(next.local.enabled);
    setLocalFolder(next.local.folder);
    setLocalKeep(String(next.local.keep));
    setLocalSchedule(next.local.schedule);
    setCloudEnabled(next.cloud.enabled);
    setCloudFolder(next.cloud.folder);
    setCloudKeep(String(next.cloud.keep));
  }

  async function save() {
    setBusy('save');
    try {
      const next = await updateBackupSettings({
        local_enabled: localEnabled,
        local_folder: localFolder.trim(),
        local_keep: Number(localKeep),
        local_schedule: localSchedule,
        cloud_enabled: cloudEnabled,
        cloud_folder: cloudFolder.trim(),
        cloud_keep: Number(cloudKeep),
      });
      apply(next);
      toast.success(t('backup.saved'), t('backup.savedDesc'));
      onRefresh();
    } catch (err) {
      toast.error(t('common.error'), humanError(err, undefined, locale));
    } finally {
      setBusy(null);
    }
  }

  async function start(target: BackupTarget) {
    if (!window.confirm(t('backup.confirmRun'))) return;
    setBusy(target);
    setRun(null);
    try {
      const result = await runBackup(target);
      setRun({ target, ok: result.ok, output: result.output });
      if (result.ok) toast.success(t('backup.runDone'), t('backup.runDoneDesc'));
      else toast.error(t('backup.runFailed'), t('backup.runFailedDesc'));
      onRefresh();
    } catch (err) {
      toast.error(t('backup.runFailed'), humanError(err, undefined, locale));
    } finally {
      setBusy(null);
    }
  }

  const canRun = initial.capabilities.can_run;
  const localScript = initial.capabilities.scripts.local;
  const cloudScript = initial.capabilities.scripts.cloud;
  const cloudReady = initial.cloud.connection_configured;

  return (
    <div className="space-y-6">
      <DatabaseLine data={saved} />

      {!initial.capabilities.config_writable && (
        <p className="flex items-start gap-2 rounded-lg border border-line bg-surface-muted/40 px-3 py-2 text-sm text-ink-muted">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint" />
          {t('backup.hostOnly')}
        </p>
      )}
      {!canEdit && <p className="text-sm text-ink-muted">{t('backup.readOnly')}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-ink-muted" />
            <h3 className="text-sm font-semibold text-ink">{t('backup.local.title')}</h3>
          </div>
          <p className="text-xs text-ink-faint">{t('backup.local.desc')}</p>

          {canRun && !initial.capabilities.task_registered && (
            <p className="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-ink-muted">
              {t('backup.taskMissing')}
            </p>
          )}
          {canRun && initial.capabilities.task_registered && !initial.capabilities.task_daily && (
            <p className="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-ink-muted">
              {t('backup.taskLegacy')}
            </p>
          )}

          <Checkbox
            checked={localEnabled}
            disabled={!editable || busy !== null}
            onChange={(e) => setLocalEnabled(e.target.checked)}
            label={t('backup.enabled')}
          />

          <Field
            label={t('backup.folder')}
            hint={t('backup.folderHint')}
            error={localFolderOk ? undefined : t('backup.folderInvalid')}
          >
            <Input
              dir="ltr"
              className="font-mono text-xs"
              value={localFolder}
              maxLength={260}
              disabled={!editable || busy !== null}
              onChange={(e) => setLocalFolder(e.target.value)}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label={t('backup.keep')} hint={t('backup.keepHint')} error={localKeepOk ? undefined : t('backup.keepInvalid')}>
              <Input
                type="number"
                min={1}
                max={365}
                dir="ltr"
                value={localKeep}
                disabled={!editable || busy !== null}
                onChange={(e) => setLocalKeep(e.target.value)}
              />
            </Field>
            <Field label={t('backup.schedule')} hint={t('backup.scheduleHint')} error={scheduleOk ? undefined : t('backup.scheduleInvalid')}>
              <Input
                type="time"
                dir="ltr"
                value={localSchedule}
                disabled={!editable || busy !== null}
                onChange={(e) => setLocalSchedule(e.target.value)}
              />
            </Field>
          </div>

          <div className="rounded-lg border border-line bg-surface-muted/30 p-3">
            <div className="flex items-center gap-2 text-xs font-medium text-ink-muted">
              <FolderOpen className="h-3.5 w-3.5" />
              {saved.capabilities.config_path}
            </div>
            <div className="mt-2 space-y-2">
              <LastBackup info={saved.local.last_backup} />
              <LogTail lines={saved.local.log_tail} />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              loading={busy === 'local'}
              disabled={!canRun || !localScript || busy !== null}
              onClick={() => void start('local')}
            >
              <Play className="h-4 w-4" /> {t('backup.runLocal')}
            </Button>
            {!localScript && <span className="text-xs text-ink-faint">{t('backup.scriptMissing')}</span>}
            {busy === 'local' && <span className="text-xs text-ink-muted">{t('backup.running')}</span>}
          </div>
          {run?.target === 'local' && (
            <pre
              dir="ltr"
              className={`max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border px-3 py-2 text-[11px] leading-5 ${
                run.ok ? 'border-success/30 bg-success/5 text-ink-muted' : 'border-danger/30 bg-danger/5 text-danger'
              }`}
            >
              {run.output || (run.ok ? t('backup.runDone') : t('backup.runFailed'))}
            </pre>
          )}
        </section>

        <section className="space-y-4 border-t border-line pt-6 lg:border-s lg:border-t-0 lg:ps-6 lg:pt-0">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-ink-muted" />
            <h3 className="text-sm font-semibold text-ink">{t('backup.cloud.title')}</h3>
          </div>
          <p className="text-xs text-ink-faint">{t('backup.cloud.desc')}</p>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-ink-muted">{t('backup.cloud.connection')}:</span>
            {cloudReady ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 font-medium text-success">
                <CheckCircle2 className="h-3.5 w-3.5" /> {t('backup.cloud.ready')}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 font-medium text-ink-muted">
                <AlertTriangle className="h-3.5 w-3.5" /> {t('backup.cloud.missing')}
              </span>
            )}
            {saved.database.version && (
              <span className="font-mono text-[11px] text-ink-faint" dir="ltr">{saved.database.version}</span>
            )}
          </div>

          <Checkbox
            checked={cloudEnabled}
            disabled={!editable || busy !== null}
            onChange={(e) => setCloudEnabled(e.target.checked)}
            label={t('backup.enabled')}
          />

          <Field
            label={t('backup.cloud.folder')}
            hint={t('backup.folderHint')}
            error={cloudFolderOk ? undefined : t('backup.folderInvalid')}
          >
            <Input
              dir="ltr"
              className="font-mono text-xs"
              value={cloudFolder}
              maxLength={260}
              disabled={!editable || busy !== null}
              onChange={(e) => setCloudFolder(e.target.value)}
            />
          </Field>

          <Field label={t('backup.cloud.keep')} hint={t('backup.keepHint')} error={cloudKeepOk ? undefined : t('backup.keepInvalid')}>
            <Input
              type="number"
              min={1}
              max={365}
              dir="ltr"
              value={cloudKeep}
              disabled={!editable || busy !== null}
              onChange={(e) => setCloudKeep(e.target.value)}
            />
          </Field>

          <div className="rounded-lg border border-line bg-surface-muted/30 p-3">
            <div className="space-y-2">
              <LastBackup info={saved.cloud.last_backup} />
              <LogTail lines={saved.cloud.log_tail} />
            </div>
          </div>

          <p className="text-xs text-ink-faint">{t('backup.cloud.dumpNote')}</p>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              loading={busy === 'cloud'}
              disabled={!canRun || !cloudScript || !cloudReady || busy !== null}
              onClick={() => void start('cloud')}
            >
              <RefreshCw className="h-4 w-4" /> {t('backup.runCloud')}
            </Button>
            {busy === 'cloud' && <span className="text-xs text-ink-muted">{t('backup.running')}</span>}
          </div>
          {(!canRun || !cloudScript || !cloudReady) && (
            <p className="text-xs text-ink-muted">{t('backup.cloud.instructions')}</p>
          )}
          {run?.target === 'cloud' && (
            <pre
              dir="ltr"
              className={`max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border px-3 py-2 text-[11px] leading-5 ${
                run.ok ? 'border-success/30 bg-success/5 text-ink-muted' : 'border-danger/30 bg-danger/5 text-danger'
              }`}
            >
              {run.output || (run.ok ? t('backup.runDone') : t('backup.runFailed'))}
            </pre>
          )}
        </section>
      </div>

      {editable && (
        <div className="flex justify-end">
          <Button loading={busy === 'save'} disabled={!dirty || !valid || busy !== null} onClick={() => void save()}>
            {t('backup.save')}
          </Button>
        </div>
      )}
    </div>
  );
}
