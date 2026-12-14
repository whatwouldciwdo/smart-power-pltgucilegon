import { useState } from 'react';
import { Upload, User as UserIcon } from 'lucide-react';
import { apiFetch } from '../api';
import { useLanguage } from '../i18n';
import type { User } from '../types';

interface ProfilePageProps {
  user: User;
  onUserUpdated: (user: User) => void;
}

export function ProfilePage({ user, onUserUpdated }: ProfilePageProps) {
  const { tx } = useLanguage();
  const [nama, setNama] = useState(user.nama);
  const [jabatan, setJabatan] = useState(user.jabatan);
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus('');
    setError('');
    try {
      const res = await apiFetch<{ user: User }>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify({ nama, jabatan, password }),
      });
      onUserUpdated(res.user);
      setPassword('');
      setStatus('Profil berhasil diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui profil');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus('');
    setError('');
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await apiFetch<{ foto: string }>('/api/profile/avatar', {
        method: 'POST',
        body: form,
      });
      setAvatarFailed(false);
      onUserUpdated({ ...user, foto: res.foto });
      setStatus('Foto profil diperbarui.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengunggah foto');
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1.5">
        <div className="inline-flex items-center rounded-full bg-[var(--sp-core-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--sp-core-soft-text)]">
          {tx('Pengaturan Akun', 'Account Settings')}
        </div>
        <h1 className="text-[28px] sm:text-[36px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
          {tx('Profil Saya', 'My Profile')}
        </h1>
        <p className="text-xs sm:text-sm text-[var(--sp-text-muted)]">
          {tx(
            'Kelola nama tampilan, jabatan, foto profil, dan password akun Anda.',
            'Manage your display name, role, profile photo, and account password.'
          )}
        </p>
      </div>

      <div className="sp-liquid-glass rounded-[24px] p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="flex flex-col items-center gap-3">
          <div className="h-32 w-32 rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface-2)] overflow-hidden flex items-center justify-center">
            {user.foto && !avatarFailed ? (
              <img
                src={`/uploads/${user.foto}`}
                alt={`Foto profil ${user.nama}`}
                width={128}
                height={128}
                onError={() => setAvatarFailed(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <UserIcon className="h-12 w-12 text-[var(--sp-text-muted)]" aria-hidden="true" />
            )}
          </div>

          <label
            htmlFor="prof-avatar-input"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ganti Foto</span>
            <input
              id="prof-avatar-input"
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handleAvatarUpload}
            />
          </label>
        </div>

        <form onSubmit={handleSave} className="md:col-span-2 space-y-4">
          {status && (
            <div
              role="status"
              className="rounded-lg border border-[var(--sp-ok-text)] bg-[var(--sp-ok-bg)] px-3 py-2 text-xs font-medium text-[var(--sp-ok-text)]"
            >
              {status}
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-3 py-2 text-xs font-medium text-[var(--sp-err-text)]"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="prof-username" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              Username
            </label>
            <input
              id="prof-username"
              type="text"
              value={user.username}
              disabled
              className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 text-sm text-[var(--sp-text-muted)]"
            />
          </div>

          <div>
            <label htmlFor="prof-nama" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              Nama Lengkap
            </label>
            <input
              id="prof-nama"
              type="text"
              required
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-sm text-[var(--sp-text)]"
            />
          </div>

          <div>
            <label htmlFor="prof-jabatan" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              Jabatan
            </label>
            <input
              id="prof-jabatan"
              type="text"
              value={jabatan}
              onChange={(e) => setJabatan(e.target.value)}
              placeholder="Contoh: Operator PLTS"
              className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-sm text-[var(--sp-text)]"
            />
          </div>

          <div>
            <label htmlFor="prof-pass" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
              Password Baru (kosongkan jika tidak diubah)
            </label>
            <input
              id="prof-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 4 karakter"
              className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-sm text-[var(--sp-text)]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] rounded-full bg-[var(--sp-core)] px-6 text-xs font-semibold text-[var(--sp-core-text)] hover:opacity-90 disabled:opacity-50"
          >
            {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
          </button>
        </form>
      </div>
    </div>
  );
}
