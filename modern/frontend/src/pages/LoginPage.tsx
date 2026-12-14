import { useEffect, useState } from 'react';
import { Eye, EyeOff, Globe, Moon, ShieldCheck, Sun } from 'lucide-react';
import { apiFetch } from '../api';
import { PixelBoltIcon, PixelSunBrandIcon } from '../components/PixelIcons';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { User } from '../types';

interface LoginPageProps {
  onLogin: (user: User) => void;
}

export function LoginPage({ onLogin }: LoginPageProps) {
  const [needsBootstrap, setNeedsBootstrap] = useState<boolean | null>(null);
  const [nama, setNama] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { lang, toggleLang, tx } = useLanguage();

  useEffect(() => {
    apiFetch<{ needsBootstrap: boolean }>('/api/auth/status')
      .then((res) => setNeedsBootstrap(res.needsBootstrap))
      .catch(() => setNeedsBootstrap(false));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login';
      const body = needsBootstrap ? { nama, username, password } : { username, password };
      const res = await apiFetch<{ user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onLogin(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col sp-ambient-canvas text-[var(--sp-text)] p-4 sm:p-6">
      <header className="w-full max-w-5xl mx-auto flex items-center justify-between py-2">
        <div className="flex items-center gap-2.5">
          <PixelSunBrandIcon className="h-8 w-8 shrink-0" />
          <span className="text-base font-semibold tracking-tight">SmartPower PLTGU Cilegon</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLang}
            aria-label={lang === 'id' ? 'Switch language to English' : 'Ganti bahasa ke Indonesia'}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface-glass)] backdrop-blur-md px-3.5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface)]"
          >
            <Globe className="h-3.5 w-3.5 text-[var(--sp-core)]" aria-hidden="true" />
            <span>{lang === 'id' ? 'ID' : 'EN'}</span>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={
              theme === 'light'
                ? tx('Aktifkan mode gelap', 'Enable dark mode')
                : tx('Aktifkan mode terang', 'Enable light mode')
            }
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface-glass)] backdrop-blur-md px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface)]"
          >
            {theme === 'light' ? (
              <>
                <Moon className="h-4 w-4" aria-hidden="true" />
                <span>{tx('Mode Gelap', 'Dark Mode')}</span>
              </>
            ) : (
              <>
                <Sun className="h-4 w-4 text-[var(--sp-accent)]" aria-hidden="true" />
                <span>{tx('Mode Terang', 'Light Mode')}</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center py-6">
        <div className="sp-liquid-glass w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 rounded-[28px] overflow-hidden">
          {/* Context Panel */}
          <div className="md:col-span-5 border-b md:border-b-0 md:border-r border-[var(--sp-border)] bg-[var(--sp-surface-2)]/70 p-6 flex flex-col justify-between gap-6">
            <div className="space-y-3">
              <div className="sp-liquid-glass-subtle inline-flex h-12 w-12 items-center justify-center rounded-2xl">
                <PixelBoltIcon className="h-6 w-6" />
              </div>
              <h1 className="text-3xl font-normal tracking-tight text-[var(--sp-text)] leading-tight">
                Grid Performance
              </h1>
              <p className="text-xs sm:text-sm text-[var(--sp-text-muted)] leading-relaxed">
                Sistem pemantauan daya pembangkit PLTGU Cilegon, panel surya atap (PLTS), dan integrasi Sungrow iSolarCloud secara real-time.
              </p>
            </div>
          </div>

          {/* Form Panel */}
          <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center">
            <h2 className="text-lg font-bold text-[var(--sp-text)] mb-1">
              {needsBootstrap ? 'Setup Akun Admin Pertama' : 'Masuk ke Panel Monitoring'}
            </h2>
            <p className="text-xs text-[var(--sp-text-muted)] mb-5">
              {needsBootstrap
                ? 'Database user masih kosong. Buat akun administrator pertama untuk memulai.'
                : 'Gunakan username dan password akun SmartPower Anda.'}
            </p>

            {needsBootstrap && (
              <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-[var(--sp-core)] bg-[var(--sp-core-soft)] p-3 text-xs text-[var(--sp-core-soft-text)]">
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Akun pertama otomatis memperoleh hak akses Admin penuh.
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] px-3 py-2.5 text-xs font-medium text-[var(--sp-err-text)]"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {needsBootstrap && (
                <div>
                  <label htmlFor="login-nama" className="mb-1.5 block text-xs font-semibold text-[var(--sp-text)]">
                    Nama Lengkap
                  </label>
                  <input
                    id="login-nama"
                    type="text"
                    required
                    value={nama}
                    onChange={(e) => setNama(e.target.value)}
                    placeholder="Nama Lengkap"
                    className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-sm text-[var(--sp-text)]"
                  />
                </div>
              )}

              <div>
                <label htmlFor="login-username" className="mb-1.5 block text-xs font-semibold text-[var(--sp-text)]">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Masukkan username"
                  className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-sm text-[var(--sp-text)]"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold text-[var(--sp-text)]">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPass ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Masukkan password"
                    className="w-full min-h-[44px] rounded-lg border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 pr-12 text-sm text-[var(--sp-text)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Sembunyikan password' : 'Tampilkan password'}
                    className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
                  >
                    {showPass ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading || needsBootstrap === null}
                className="w-full min-h-[44px] rounded-full bg-[var(--sp-core)] px-5 py-2.5 text-sm font-semibold text-[var(--sp-core-text)] hover:opacity-90 disabled:opacity-50"
              >
                {loading
                  ? 'Memverifikasi akun...'
                  : needsBootstrap
                    ? 'Buat Admin dan Masuk'
                    : 'Masuk'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
