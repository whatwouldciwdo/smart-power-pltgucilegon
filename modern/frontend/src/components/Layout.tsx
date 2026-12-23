import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Globe,
  KeyRound,
  LogOut,
  Menu,
  Moon,
  Play,
  Sun,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiFetch } from '../api';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import { AnimatedNumber } from './AnimatedNumber';
import {
  PixelBuildingIcon,
  PixelCloudSunIcon,
  PixelGearIcon,
  PixelSearchIcon,
  PixelSunBrandIcon,
} from './PixelIcons';
import type { Building, MeterCode, MeterSnapshot, User } from '../types';

interface LayoutProps {
  user: User;
  buildings: Building[];
  liveMeters: Partial<Record<MeterCode, MeterSnapshot>>;
  wsConnected: boolean;
  onLogout: () => void;
  onSimulated?: () => void;
}

export function Layout({
  user,
  buildings,
  liveMeters,
  wsConnected,
  onLogout,
  onSimulated,
}: LayoutProps) {
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'settings' | 'search' | 'profile' | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [simulating, setSimulating] = useState(false);
  const [simFeedback, setSimFeedback] = useState('');
  const mobileTriggerRef = useRef<HTMLButtonElement | null>(null);
  const closeDrawerRef = useRef<HTMLButtonElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const { theme, toggleTheme } = useTheme();
  const { lang, toggleLang, tx } = useLanguage();

  const u1 = liveMeters.U1;
  const u2 = liveMeters.U2;
  const systemFreq = u2?.frq ?? u1?.frq ?? null;

  useEffect(() => {
    const onDocPointerDown = (e: MouseEvent) => {
      if (openMenu && headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openMenu) setOpenMenu(null);
        if (mobileOpen) {
          setMobileOpen(false);
          mobileTriggerRef.current?.focus();
        }
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    window.addEventListener('keydown', onDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      window.removeEventListener('keydown', onDocKeyDown);
    };
  }, [openMenu, mobileOpen]);

  useEffect(() => {
    if (mobileOpen) {
      closeDrawerRef.current?.focus();
    }
  }, [mobileOpen]);

  useEffect(() => {
    if (openMenu === 'search') {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [openMenu]);

  const handleCloseMobile = () => {
    setMobileOpen(false);
    window.requestAnimationFrame(() => mobileTriggerRef.current?.focus());
  };

  const handleSimulate = async () => {
    setSimulating(true);
    setSimFeedback('');
    try {
      await apiFetch('/api/dev/simulate?persist=true', { method: 'POST' });
      setSimFeedback(tx('Simulasi 7 meter terkirim', '7-meter simulation sent'));
      onSimulated?.();
    } catch (e) {
      setSimFeedback(
        e instanceof Error ? e.message : tx('Simulasi gagal', 'Simulation failed')
      );
    } finally {
      setSimulating(false);
    }
  };

  const searchItems = useMemo(() => {
    const base = [
      {
        label: tx('Dashboard Utama', 'Main Dashboard'),
        subtitle: tx('Ringkasan Grid & PLTS', 'Grid & Solar Overview'),
        to: '/',
      },
      {
        label: tx('Semua Gedung & Meter', 'All Buildings & Meters'),
        subtitle: tx('Pilih 6 gedung & 7 panel listrik', 'Choose from 6 buildings & 7 power panels'),
        to: '/buildings',
      },
      {
        label: tx('Analitik & Riwayat Data', 'Analytics & Historical Data'),
        subtitle: tx('Grafik Historis & Export Excel', 'Historical Charts & Excel Export'),
        to: '/history',
      },
      {
        label: tx('iSolarCloud PLTS', 'iSolarCloud Solar'),
        subtitle: tx('Sungrow OpenAPI & Inverter', 'Sungrow OpenAPI & Inverters'),
        to: '/isolarcloud',
      },
      {
        label: tx('FusionSolar PLTS', 'FusionSolar Solar'),
        subtitle: tx('Huawei Northbound API & Inverter', 'Huawei Northbound API & Inverters'),
        to: '/fusionsolar',
      },
      ...buildings.map((b) => ({
        label: b.name,
        subtitle: b.pltsCapacityKwp
          ? `PLTS ${b.pltsCapacityKwp} kWp`
          : tx('Gedung & Panel Grid', 'Building & Grid Panel'),
        to: `/buildings/${b.slug}`,
      })),
      { label: tx('Profil Saya', 'My Profile'), subtitle: user.nama, to: '/profile' },
      ...(user.level <= 2
        ? [
            {
              label: tx('API Data Center', 'Data Center API'),
              subtitle: tx('Kelola API Key & endpoint JSON', 'Manage API Keys & JSON endpoint'),
              to: '/api-datacenter',
            },
            {
              label: tx('Manajemen Pengguna', 'User Management'),
              subtitle: tx('Kelola akun operator', 'Manage operator accounts'),
              to: '/users',
            },
          ]
        : []),
    ];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.subtitle.toLowerCase().includes(q)
    );
  }, [buildings, searchQuery, user.level, user.nama, lang]);

  const topNavClass = ({ isActive }: { isActive: boolean }) =>
    [
      'relative inline-flex min-h-[44px] items-center px-3 text-sm transition-colors whitespace-nowrap',
      isActive
        ? 'text-[var(--sp-core)] font-semibold after:absolute after:bottom-1.5 after:left-3 after:right-3 after:h-[2px] after:rounded-full after:bg-[var(--sp-core)]'
        : 'text-[var(--sp-text-muted)] font-normal hover:text-[var(--sp-text)]',
    ].join(' ');

  const initials =
    user.nama
      .split(/\s+/)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || 'SP';

  return (
    <div className="min-h-screen flex flex-col sp-ambient-canvas text-[var(--sp-text)]">
      <a href="#main-content" className="skip-link">
        {tx('Lewati ke konten utama', 'Skip to main content')}
      </a>

      {/* Solentra Top Navigation Shell */}
      <header
        ref={headerRef}
        className="sticky top-0 z-40 w-full border-b border-[var(--sp-border)] bg-[var(--sp-surface)]/95 transform-gpu"
      >
        <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Brand */}
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center gap-2.5 pr-2"
            aria-label={tx('Beranda SmartPower', 'SmartPower Home')}
          >
            <PixelSunBrandIcon className="h-7 w-7 shrink-0" />
            <span className="text-[19px] font-medium tracking-tight text-[var(--sp-text)]">
              SmartPower
            </span>
          </Link>

          {/* Center: Live Monitoring | iSolarCloud | Dashboard (default) | Analytics + Grid Frequency */}
          <nav
            aria-label={tx('Navigasi utama', 'Main navigation')}
            className="hidden lg:flex items-center gap-2"
          >
            <NavLink to="/buildings" className={topNavClass}>
              {tx('Pemantauan Langsung', 'Live Monitoring')}
            </NavLink>
            <NavLink to="/isolarcloud" className={topNavClass}>
              iSolarCloud
            </NavLink>
            <NavLink to="/fusionsolar" className={topNavClass}>
              FusionSolar
            </NavLink>
            <NavLink to="/" end className={topNavClass}>
              {tx('Dashboard', 'Dashboard')}
            </NavLink>
            <NavLink to="/history" className={topNavClass}>
              {tx('Analitik', 'Analytics')}
            </NavLink>
            <div
              className="ml-2 inline-flex h-9 items-center gap-1.5 rounded-full border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 text-xs text-[var(--sp-text-muted)]"
              title={tx('Frekuensi jaringan listrik real-time', 'Real-time grid frequency')}
            >
              <Activity className="h-3.5 w-3.5 text-[var(--sp-core)] shrink-0" aria-hidden="true" />
              <span className="hidden xl:inline">{tx('Frekuensi Grid:', 'Grid Frequency:')}</span>
              <strong className="tabular-num font-semibold text-[var(--sp-text)]">
                <AnimatedNumber value={systemFreq} decimals={2} /> Hz
              </strong>
            </div>
          </nav>

          {/* Right: Language Switcher (left of Theme Switcher) + Theme + Settings + Search + Avatar */}
          <div className="relative flex items-center gap-1.5 sm:gap-2">
            {/* Language Switcher directly to the LEFT of Light/Dark toggle */}
            <button
              type="button"
              onClick={toggleLang}
              aria-label={
                lang === 'id'
                  ? 'Ganti bahasa ke English'
                  : 'Switch language to Bahasa Indonesia'
              }
              title={lang === 'id' ? 'Switch to English' : 'Ganti ke Bahasa Indonesia'}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--sp-border)] bg-[var(--sp-surface-2)] px-3 text-xs font-semibold text-[var(--sp-text)] hover:border-[var(--sp-core)] transition-colors"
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
              title={
                theme === 'light'
                  ? tx('Mode Gelap', 'Dark Mode')
                  : tx('Mode Terang', 'Light Mode')
              }
              className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--sp-text-muted)] hover:bg-[var(--sp-surface-2)] hover:text-[var(--sp-text)]"
            >
              {theme === 'light' ? (
                <Moon className="h-4.5 w-4.5" aria-hidden="true" />
              ) : (
                <Sun className="h-4.5 w-4.5 text-[var(--sp-sun)]" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'settings' ? null : 'settings'))}
              aria-expanded={openMenu === 'settings'}
              aria-label={tx('Pengaturan & daftar gedung', 'Settings & buildings list')}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--sp-text-muted)] hover:bg-[var(--sp-surface-2)] hover:text-[var(--sp-text)]"
            >
              <PixelGearIcon className="h-4.5 w-4.5" />
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'search' ? null : 'search'))}
              aria-expanded={openMenu === 'search'}
              aria-label={tx('Cari gedung dan halaman', 'Search buildings and pages')}
              className="flex h-10 w-10 items-center justify-center rounded-full text-[var(--sp-text-muted)] hover:bg-[var(--sp-surface-2)] hover:text-[var(--sp-text)]"
            >
              <PixelSearchIcon className="h-4.5 w-4.5" />
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'profile' ? null : 'profile'))}
              aria-expanded={openMenu === 'profile'}
              aria-label={tx(`Akun ${user.nama}`, `Account ${user.nama}`)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full pl-1 pr-2 py-1 hover:bg-[var(--sp-surface-2)]"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--sp-core-soft)] text-[11px] font-bold text-[var(--sp-core-soft-text)] overflow-hidden border border-[var(--sp-border)]">
                {user.foto ? (
                  <img
                    src={`/uploads/${user.foto}`}
                    alt={user.nama}
                    width={32}
                    height={32}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span>{initials}</span>
                )}
              </span>
              <ChevronDown
                className="h-3.5 w-3.5 text-[var(--sp-text-muted)] hidden sm:block"
                aria-hidden="true"
              />
            </button>

            <button
              ref={mobileTriggerRef}
              type="button"
              onClick={() => {
                setOpenMenu(null);
                setMobileOpen(true);
              }}
              aria-expanded={mobileOpen}
              aria-label={tx('Buka menu navigasi', 'Open navigation menu')}
              className="flex lg:hidden h-10 w-10 items-center justify-center rounded-full border border-[var(--sp-border)] text-[var(--sp-text)]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            {/* Settings & Buildings Popover */}
            {openMenu === 'settings' && (
              <div
                role="region"
                aria-label={tx('Menu pengaturan dan gedung', 'Settings and buildings menu')}
                className="sp-popover-surface absolute right-0 top-full mt-2.5 w-80 max-w-[92vw] rounded-[22px] p-4 space-y-4 z-50"
              >
                <div className="flex items-center justify-between border-b border-[var(--sp-border)] pb-3">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--sp-text-muted)]">
                    <Activity className="h-3.5 w-3.5 text-[var(--sp-core)]" aria-hidden="true" />
                    <span>
                      {tx('Frekuensi:', 'Frequency:')}{' '}
                      <strong className="tabular-num text-[var(--sp-text)]">
                        <AnimatedNumber value={systemFreq} decimals={2} /> Hz
                      </strong>
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      wsConnected
                        ? 'bg-[var(--sp-ok-bg)] text-[var(--sp-ok-text)]'
                        : 'bg-[var(--sp-err-bg)] text-[var(--sp-err-text)]'
                    }`}
                  >
                    {wsConnected ? (
                      <Wifi className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <WifiOff className="h-3 w-3" aria-hidden="true" />
                    )}
                    {wsConnected ? tx('Aktif', 'Live') : tx('Terputus', 'Offline')}
                  </span>
                </div>

                <div>
                  <div className="px-1 mb-1.5 text-xs font-semibold text-[var(--sp-text-muted)]">
                    {tx('Gedung & Unit PLTS (6)', 'Buildings & Solar Units (6)')}
                  </div>
                  <div className="grid grid-cols-1 gap-1 max-h-52 overflow-y-auto">
                    {buildings.map((b) => (
                      <Link
                        key={b.slug}
                        to={`/buildings/${b.slug}`}
                        onClick={() => setOpenMenu(null)}
                        className="flex items-center justify-between min-h-[40px] rounded-xl px-3 py-1.5 text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <PixelBuildingIcon className="h-4 w-4 text-[var(--sp-core)] shrink-0" />
                          <span className="truncate">{b.name}</span>
                        </span>
                        <ChevronRight
                          className="h-3.5 w-3.5 text-[var(--sp-text-muted)] shrink-0"
                          aria-hidden="true"
                        />
                      </Link>
                    ))}
                  </div>
                </div>

                {user.level <= 2 && (
                  <div className="border-t border-[var(--sp-border)] pt-3">
                    <button
                      type="button"
                      onClick={handleSimulate}
                      disabled={simulating}
                      className="sp-cobalt-btn flex w-full min-h-[42px] items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      {simulating
                        ? tx('Mengirim data...', 'Sending data...')
                        : tx('Simulasi Data IoT', 'Simulate IoT Data')}
                    </button>
                    {simFeedback && (
                      <p className="mt-1.5 text-center text-xs text-[var(--sp-text-muted)]" role="status">
                        {simFeedback}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Quick Search Popover */}
            {openMenu === 'search' && (
              <div
                role="region"
                aria-label={tx('Pencarian cepat gedung dan menu', 'Quick search buildings and menu')}
                className="sp-popover-surface absolute right-0 top-full mt-2.5 w-80 max-w-[92vw] rounded-[22px] p-4 space-y-3 z-50"
              >
                <div>
                  <label htmlFor="sp-quick-search" className="sr-only">
                    {tx('Cari gedung atau halaman', 'Search building or page')}
                  </label>
                  <input
                    ref={searchInputRef}
                    id="sp-quick-search"
                    type="search"
                    placeholder={tx(
                      'Cari gedung, meter, atau fitur...',
                      'Search buildings, meters, or features...'
                    )}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface-2)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
                <div className="max-h-64 overflow-y-auto space-y-1">
                  {searchItems.length === 0 ? (
                    <p className="px-2 py-3 text-center text-xs text-[var(--sp-text-muted)]">
                      {tx('Tidak ada hasil cocok.', 'No matching results.')}
                    </p>
                  ) : (
                    searchItems.map((item) => (
                      <button
                        key={item.to}
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          setSearchQuery('');
                          navigate(item.to);
                        }}
                        className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left hover:bg-[var(--sp-surface-2)]"
                      >
                        <div>
                          <div className="text-xs font-semibold text-[var(--sp-text)]">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-[var(--sp-text-muted)]">
                            {item.subtitle}
                          </div>
                        </div>
                        <ChevronRight
                          className="h-3.5 w-3.5 text-[var(--sp-text-muted)]"
                          aria-hidden="true"
                        />
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* User Profile Popover */}
            {openMenu === 'profile' && (
              <div
                role="region"
                aria-label={tx('Menu akun pengguna', 'User account menu')}
                className="sp-popover-surface absolute right-0 top-full mt-2.5 w-64 rounded-[22px] p-3 space-y-1.5 z-50"
              >
                <div className="px-3 py-2 border-b border-[var(--sp-border)]">
                  <div className="text-sm font-semibold text-[var(--sp-text)] truncate">
                    {user.nama}
                  </div>
                  <div className="text-xs text-[var(--sp-text-muted)] truncate">
                    {user.jabatan || user.levelLabel}
                  </div>
                </div>
                <Link
                  to="/profile"
                  onClick={() => setOpenMenu(null)}
                  className="flex min-h-[42px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  <UserIcon className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                  {tx('Profil Saya', 'My Profile')}
                </Link>
                {user.level <= 2 && (
                  <>
                    <Link
                      to="/api-datacenter"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[42px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                    >
                      <KeyRound className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                      {tx('API Data Center', 'Data Center API')}
                    </Link>
                    <Link
                      to="/users"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[42px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                    >
                      <Users className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                      {tx('Manajemen Pengguna', 'User Management')}
                    </Link>
                  </>
                )}
                <button
                  type="button"
                  onClick={onLogout}
                  className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-err-text)] hover:bg-[var(--sp-err-bg)]/50"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  {tx(`Keluar (${user.username})`, `Sign Out (${user.username})`)}
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label={tx('Menu navigasi SmartPower', 'SmartPower navigation menu')}
        >
          <div className="w-72 max-w-[85vw] bg-[var(--sp-surface)] border-r border-[var(--sp-border)] h-full overflow-y-auto p-4 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PixelSunBrandIcon className="h-7 w-7 shrink-0" />
                  <span className="text-base font-medium text-[var(--sp-text)]">SmartPower</span>
                </div>
                <button
                  ref={closeDrawerRef}
                  type="button"
                  onClick={handleCloseMobile}
                  aria-label={tx('Tutup menu navigasi', 'Close navigation menu')}
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--sp-border)] text-[var(--sp-text)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <nav aria-label={tx('Navigasi mobile', 'Mobile navigation')} className="space-y-1">
                <NavLink
                  to="/buildings"
                  onClick={handleCloseMobile}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  {tx('Pemantauan Langsung', 'Live Monitoring')}
                </NavLink>
                <NavLink
                  to="/isolarcloud"
                  onClick={handleCloseMobile}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  <PixelCloudSunIcon className="h-4 w-4 shrink-0" />
                  iSolarCloud
                </NavLink>
                <NavLink
                  to="/fusionsolar"
                  onClick={handleCloseMobile}
                  className="flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  <PixelCloudSunIcon className="h-4 w-4 shrink-0" />
                  FusionSolar
                </NavLink>
                <NavLink
                  to="/"
                  end
                  onClick={handleCloseMobile}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  Dashboard
                </NavLink>
                <NavLink
                  to="/history"
                  onClick={handleCloseMobile}
                  className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                >
                  {tx('Analitik', 'Analytics')}
                </NavLink>
                {user.level <= 2 && (
                  <>
                    <NavLink
                      to="/api-datacenter"
                      onClick={handleCloseMobile}
                      className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                    >
                      {tx('API Data Center', 'Data Center API')}
                    </NavLink>
                    <NavLink
                      to="/users"
                      onClick={handleCloseMobile}
                      className="flex min-h-[44px] items-center rounded-xl px-3 text-sm font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                    >
                      {tx('Pengguna', 'User')}
                    </NavLink>
                  </>
                )}
              </nav>

              <div className="border-t border-[var(--sp-border)] pt-3 space-y-1">
                <div className="px-3 text-xs font-semibold text-[var(--sp-text-muted)]">
                  {tx('Gedung & Unit', 'Buildings & Units')}
                </div>
                {buildings.map((b) => (
                  <NavLink
                    key={b.slug}
                    to={`/buildings/${b.slug}`}
                    onClick={handleCloseMobile}
                    className="flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-xs font-medium text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                  >
                    <PixelBuildingIcon className="h-4 w-4 text-[var(--sp-core)] shrink-0" />
                    <span className="truncate">{b.name}</span>
                  </NavLink>
                ))}
              </div>
            </div>

            <div className="border-t border-[var(--sp-border)] pt-3 space-y-2">
              <button
                type="button"
                onClick={toggleLang}
                className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
              >
                <Globe className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                {lang === 'id' ? 'Bahasa: Indonesia (ID)' : 'Language: English (EN)'}
              </button>
              <Link
                to="/profile"
                onClick={handleCloseMobile}
                className="flex min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
              >
                <UserIcon className="h-4 w-4" aria-hidden="true" />
                {tx('Profil Saya', 'My Profile')}
              </Link>
              <button
                type="button"
                onClick={onLogout}
                className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 text-xs font-semibold text-[var(--sp-err-text)] hover:bg-[var(--sp-err-bg)]/40"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                {tx('Keluar', 'Sign Out')}
              </button>
            </div>
          </div>
          <div className="flex-1 bg-black/50" onClick={handleCloseMobile} />
        </div>
      )}

      {/* Main Content */}
      <main id="main-content" className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5">
        <Outlet />
      </main>

      <footer className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 text-xs text-[var(--sp-text-muted)] flex flex-wrap items-center justify-between gap-2">
        <span>
          {tx(
            'SmartPower v2 - Pemantauan PLTGU Cilegon Hidrogen & PLTS',
            'SmartPower v2 - PLTGU Cilegon Hydrogen & Solar Monitoring'
          )}
        </span>
      </footer>
    </div>
  );
}
