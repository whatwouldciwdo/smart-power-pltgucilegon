import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../api';
import { useLanguage } from '../i18n';
import type { User } from '../types';

interface ManagedUser {
  id: number;
  nama: string;
  username: string;
  level: number;
  level_label: string;
  jabatan: string;
  is_active: boolean;
}

const LEVELS = [
  { value: 2, label: 'Admin' },
  { value: 3, label: 'DH Produksi' },
  { value: 4, label: 'DH Engineering' },
  { value: 5, label: 'DH Packaging' },
  { value: 6, label: 'DH Utility' },
  { value: 7, label: 'User' },
];

export function UsersPage({ currentUser }: { currentUser: User }) {
  const { tx } = useLanguage();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [nama, setNama] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [level, setLevel] = useState(7);
  const [jabatan, setJabatan] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ users: ManagedUser[] }>('/api/users');
      setUsers(res.users);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat daftar user'));
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ nama, username, password, level, jabatan }),
      });
      setNotice(`User "${username}" berhasil ditambahkan.`);
      setNama('');
      setUsername('');
      setPassword('');
      setJabatan('');
      setLevel(7);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah user');
    }
  };

  const handleDelete = async (id: number, uname: string) => {
    setError('');
    setNotice('');
    try {
      await apiFetch(`/api/users/${id}`, { method: 'DELETE' });
      setConfirmDeleteId(null);
      setNotice(`User "${uname}" telah dihapus.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus user');
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1.5">
        <div className="inline-flex items-center rounded-full bg-[var(--sp-core-soft)] px-3 py-1 text-[11px] font-semibold text-[var(--sp-core-soft-text)]">
          {tx('Administrasi Akses', 'Access Administration')}
        </div>
        <h1 className="text-[28px] sm:text-[36px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
          {tx('Manajemen Pengguna', 'User Management')}
        </h1>
        <p className="text-xs sm:text-sm text-[var(--sp-text-muted)]">
          {tx(
            'Tambah dan kelola akun pengguna SmartPower (password disimpan dengan hash bcrypt).',
            'Add and manage SmartPower user accounts (passwords stored with bcrypt hashes).'
          )}
        </p>
      </div>

      {notice && (
        <div role="status" className="rounded-lg border border-[var(--sp-ok-text)] bg-[var(--sp-ok-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-ok-text)]">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-lg border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-err-text)]">
          {error}
        </div>
      )}

      <form
        onSubmit={handleAdd}
        className="sp-liquid-glass rounded-[24px] p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
      >
        <div>
          <label htmlFor="usr-nama" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
            Nama
          </label>
          <input
            id="usr-nama"
            type="text"
            required
            value={nama}
            onChange={(e) => setNama(e.target.value)}
            placeholder="Nama lengkap"
            className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          />
        </div>
        <div>
          <label htmlFor="usr-username" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
            Username
          </label>
          <input
            id="usr-username"
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Username login"
            className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          />
        </div>
        <div>
          <label htmlFor="usr-pass" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
            Password
          </label>
          <input
            id="usr-pass"
            type="password"
            required
            minLength={4}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Min. 4 karakter"
            className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          />
        </div>
        <div>
          <label htmlFor="usr-level" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
            Level Akses
          </label>
          <select
            id="usr-level"
            value={level}
            onChange={(e) => setLevel(Number(e.target.value))}
            className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          >
            {LEVELS.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="usr-jabatan" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
            Jabatan
          </label>
          <input
            id="usr-jabatan"
            type="text"
            value={jabatan}
            onChange={(e) => setJabatan(e.target.value)}
            placeholder="Opsional"
            className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          />
        </div>
        <button
          type="submit"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[var(--sp-core)] px-4 text-xs font-semibold text-[var(--sp-core-text)] hover:opacity-90"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Tambah User
        </button>
      </form>

      <div className="rounded-xl border border-[var(--sp-border)] bg-[var(--sp-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-4 py-3 font-semibold">Nama</th>
                <th className="px-4 py-3 font-semibold">Username</th>
                <th className="px-4 py-3 font-semibold">Level</th>
                <th className="px-4 py-3 font-semibold">Jabatan</th>
                <th className="px-4 py-3 text-right font-semibold">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[var(--sp-text-muted)]">
                    Memuat data user...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[var(--sp-text-muted)]">
                    Belum ada user terdaftar.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-[var(--sp-surface-2)]">
                    <td className="px-4 py-2.5 font-semibold text-[var(--sp-text)]">{u.nama}</td>
                    <td className="px-4 py-2.5 tabular-num text-[var(--sp-text)]">{u.username}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded bg-[var(--sp-core-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--sp-core-soft-text)]">
                        {u.level_label}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-[var(--sp-text-muted)]">{u.jabatan || '--'}</td>
                    <td className="px-4 py-2.5 text-right">
                      {u.id !== currentUser.id && (
                        confirmDeleteId === u.id ? (
                          <span className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleDelete(u.id, u.username)}
                              className="min-h-[36px] rounded border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-2.5 text-xs font-semibold text-[var(--sp-err-text)]"
                            >
                              Konfirmasi Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[36px] rounded border border-[var(--sp-border)] px-2.5 text-xs text-[var(--sp-text)]"
                            >
                              Batal
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(u.id)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-2.5 text-xs font-semibold text-[var(--sp-err-text)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Hapus
                          </button>
                        )
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
