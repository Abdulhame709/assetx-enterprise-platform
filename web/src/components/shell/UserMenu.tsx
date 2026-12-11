'use client';

import { KeyRound, LogOut, User as UserIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useSession } from '@/lib/auth/session-context';
import { Avatar, initialsOf } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input } from '@/components/ui/form';
import { useToast } from '@/components/ui/Toast';
import { useMenu } from '@/components/ui/useMenu';
import { humanError } from '@/lib/api/errors';
import { changeOwnPassword } from '@/features/admin/api';
import { useI18n } from '@/lib/i18n';

/** UserMenu — profile menu (password change, roles + logout). */
export function UserMenu() {
  const { session, logout } = useSession();
  const router = useRouter();
  const { t, label, locale } = useI18n();
  const toast = useToast();
  const { open, setOpen, close, rootRef, triggerRef, menuRef, onTriggerKeyDown, onMenuKeyDown } = useMenu();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  const openPassword = () => {
    close();
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordError(null);
    setPasswordOpen(true);
  };

  const submitPassword = async () => {
    if (newPassword.length < 10 || !/\p{L}/u.test(newPassword) || !/\d/.test(newPassword)) {
      setPasswordError(t('module.accountPasswordHint'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('module.accountPasswordMismatch'));
      return;
    }
    setPasswordSaving(true);
    setPasswordError(null);
    try {
      await changeOwnPassword(currentPassword, newPassword);
      setPasswordOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success(t('module.accountPasswordChanged'));
    } catch (error) {
      setPasswordError(humanError(error, t('module.accountPasswordChangeFailed'), locale));
    } finally {
      setPasswordSaving(false);
    }
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="flex items-center gap-2 rounded-lg p-1 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
        title={session?.user.displayName}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={session?.user.displayName ? `${initialsOf(session.user.displayName)} — ${session.user.displayName}` : t('common.profile')}
      >
        <Avatar name={session?.user.displayName} size="md" />
      </button>
      {open && (
        <div ref={menuRef} role="menu" onKeyDown={onMenuKeyDown} className="animate-modal-in absolute end-0 z-30 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-surface-overlay shadow-pop">
          <div className="flex items-start gap-3 border-b border-line px-4 py-3">
            <Avatar name={session?.user.displayName} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-ink">{session?.user.displayName}</p>
              <p className="truncate text-xs text-ink-muted" dir="ltr"><bdi>@{session?.user.username}</bdi></p>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {session?.user.roles.map((r) => (
                  <span key={r} className="rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-ink-muted">{label(r)}</span>
                ))}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-4 py-2 text-sm text-ink transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"
            onClick={() => close()}
          >
            <UserIcon className="h-4 w-4" /> {t('common.profile')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-4 py-2 text-sm text-ink transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"
            onClick={openPassword}
          >
            <KeyRound className="h-4 w-4" /> {t('module.accountChangePassword')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 px-4 py-2 text-sm text-danger transition-colors hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none"
            onClick={handleLogout}
          >
            <LogOut className="h-4 w-4" /> {t('common.signOut')}
          </button>
        </div>
      )}
      <Modal
        open={passwordOpen}
        onClose={() => { if (!passwordSaving) setPasswordOpen(false); }}
        title={t('module.accountChangePasswordTitle')}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPasswordOpen(false)} disabled={passwordSaving}>{t('common.cancel')}</Button>
            <Button variant="primary" size="sm" loading={passwordSaving} onClick={() => void submitPassword()}>{t('common.save')}</Button>
          </>
        }
      >
        <form className="space-y-3" autoComplete="off" onSubmit={(event) => { event.preventDefault(); void submitPassword(); }}>
          <p className="text-sm text-ink-muted">{t('module.accountChangePasswordDesc')}</p>
          <Field label={t('module.accountCurrentPassword')}>
            <Input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} aria-label={t('module.accountCurrentPassword')} dir="ltr" autoComplete="current-password" maxLength={128} />
          </Field>
          <Field label={t('module.accountNewPassword')} hint={t('module.accountPasswordHint')}>
            <Input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} aria-label={t('module.accountNewPassword')} dir="ltr" autoComplete="new-password" maxLength={128} />
          </Field>
          <Field label={t('module.accountConfirmPassword')}>
            <Input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} aria-label={t('module.accountConfirmPassword')} dir="ltr" autoComplete="new-password" maxLength={128} />
          </Field>
          {passwordError && <p role="alert" className="text-sm text-danger">{passwordError}</p>}
          <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
        </form>
      </Modal>
    </div>
  );
}
