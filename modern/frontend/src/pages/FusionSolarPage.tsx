import { useEffect, useMemo, useRef, useState } from 'react';
import type * as echarts from 'echarts';
import {
  CloudSun,
  Download,
  History,
  KeyRound,
  Leaf,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { apiFetch, fmtNum } from '../api';
import { AnalyticsChart } from '../components/AnalyticsChart';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { PixelCloudSunIcon } from '../components/PixelIcons';
import { SolentraRadialGauge } from '../components/SolentraRadialGauge';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { User } from '../types';

interface FusionStatus {
  config: {
    appName: string;
    baseUrl: string;
    username: string;
    hasSystemCode: boolean;
    pollIntervalSec: number;
    isEnabled: boolean;
  };
  session: {
    hasToken: boolean;
    resolvedBaseUrl: string;
    expiresAt: string | null;
    lastLoginAt: string | null;
    lastError: string | null;
  };
  counts: { stations: number; devices: number };
  runtime: {
    isSyncing: boolean;
    lastSyncAt: string | null;
    lastSyncError: string | null;
  };
}

interface FusionStation {
  stationCode: string;
  stationName: string;
  stationAddr: string | null;
  capacityKwp: number | null;
  contactPerson: string | null;
  gridConnectionDate: string | null;
  recordedAt: string | null;
  activePowerKw: number | null;
  dayPowerKwh: number | null;
  monthPowerKwh: number | null;
  totalPowerKwh: number | null;
  realHealthState: number | null;
  reductionTotalCo2: number | null;
  reductionTotalCoal: number | null;
  reductionTotalTree: number | null;
}

interface FusionDevice {
  devId: string;
  stationCode: string;
  devName: string;
  devTypeId: number;
  esnCode: string;
  invType: string | null;
  softwareVersion: string | null;
  recordedAt: string | null;
  inverterState: number | null;
  activePowerKw: number | null;
  mpptPowerKw: number | null;
  powerFactor: number | null;
  efficiencyPct: number | null;
  dayCapKwh: number | null;
  totalCapKwh: number | null;
  vA: number | null;
  vB: number | null;
  vC: number | null;
  vAb: number | null;
  vBc: number | null;
  vCa: number | null;
  iA: number | null;
  iB: number | null;
  iC: number | null;
  freqHz: number | null;
  temperatureC: number | null;
  pvStrings?: Record<string, number | null>;
}

interface FusionHistoryRow {
  recordedAt: string;
  source: string;
  activePowerKw?: number | null;
  mpptPowerKw?: number | null;
  dayPowerKwh?: number | null;
  dayCapKwh?: number | null;
  freqHz?: number | null;
}

type TabKey = 'overview' | 'history' | 'settings';
type StringMode = 'power' | 'current' | 'voltage';
type GridMode = 'vln' | 'vll' | 'current';

const REGION_PRESETS = [
  { label: 'International (intl.fusionsolar.huawei.com)', value: 'https://intl.fusionsolar.huawei.com' },
  { label: 'Asia-Pacific / SG5 (sg5.fusionsolar.huawei.com)', value: 'https://sg5.fusionsolar.huawei.com' },
  { label: 'Europe / EU5 (eu5.fusionsolar.huawei.com)', value: 'https://eu5.fusionsolar.huawei.com' },
  { label: 'Latin America / LA5 (la5.fusionsolar.huawei.com)', value: 'https://la5.fusionsolar.huawei.com' },
  { label: 'Australia / AU7 (au7.fusionsolar.huawei.com)', value: 'https://au7.fusionsolar.huawei.com' },
];

function devTypeLabel(id: number): string {
  switch (id) {
    case 1:
      return 'String Inverter';
    case 38:
      return 'Residential Inverter';
    case 17:
      return 'Grid Meter';
    case 47:
      return 'Power Sensor';
    case 39:
      return 'Battery';
    case 10:
      return 'EMI Sensor';
    case 62:
      return 'Smart Dongle';
    default:
      return `Device Type ${id}`;
  }
}

export function FusionSolarPage({
  user,
  lastFusionUpdate,
}: {
  user: User;
  lastFusionUpdate: string | null;
}) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [tab, setTab] = useState<TabKey>('overview');
  const [status, setStatus] = useState<FusionStatus | null>(null);
  const [stations, setStations] = useState<FusionStation[]>([]);
  const [devices, setDevices] = useState<FusionDevice[]>([]);
  const [loadingPage, setLoadingPage] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Interactive chart modes
  const [stringMode, setStringMode] = useState<StringMode>('power');
  const [gridMode, setGridMode] = useState<GridMode>('vln');

  // Settings form
  const [appName, setAppName] = useState('pltgucilegon (Huawei FusionSolar)');
  const [baseUrl, setBaseUrl] = useState('https://intl.fusionsolar.huawei.com');
  const [username, setUsername] = useState('smartpower_pltgucilegon');
  const [systemCode, setSystemCode] = useState('');
  const [pollIntervalSec, setPollIntervalSec] = useState(300);
  const [isEnabled, setIsEnabled] = useState(true);
  const [busy, setBusy] = useState(false);

  // History state
  const today = new Date().toISOString().slice(0, 10);
  const [histKind, setHistKind] = useState<'station' | 'device'>('station');
  const [histTarget, setHistTarget] = useState('');
  const [histStart, setHistStart] = useState(today);
  const [histEnd, setHistEnd] = useState(today);
  const [histRows, setHistRows] = useState<FusionHistoryRow[]>([]);
  const [histLoading, setHistLoading] = useState(false);
  const [bfDate, setBfDate] = useState(today);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const availableTabs: Array<{ id: TabKey; label: string; Icon: typeof Sun }> = [
    { id: 'overview', label: tx('Ringkasan & Diagnostik PV', 'Overview & PV Diagnostics'), Icon: Sun },
    { id: 'history', label: tx('Histori & Ekspor', 'History & Export'), Icon: History },
    ...(user.level <= 2
      ? [
          {
            id: 'settings' as const,
            label: tx('Konfigurasi Northbound', 'Northbound Configuration'),
            Icon: Settings,
          },
        ]
      : []),
  ];

  const loadAll = async () => {
    const [st, ov] = await Promise.all([
      apiFetch<FusionStatus>('/api/fusionsolar/status'),
      apiFetch<{ stations: FusionStation[]; devices: FusionDevice[] }>('/api/fusionsolar/overview'),
    ]);
    setStatus(st);
    setStations(ov.stations);
    setDevices(ov.devices);

    setAppName(st.config.appName);
    setBaseUrl(st.config.baseUrl);
    setUsername(st.config.username);
    setPollIntervalSec(st.config.pollIntervalSec);
    setIsEnabled(st.config.isEnabled);

    if (!histTarget) {
      if (ov.stations[0]) {
        setHistKind('station');
        setHistTarget(ov.stations[0].stationCode);
      } else if (ov.devices[0]) {
        setHistKind('device');
        setHistTarget(ov.devices[0].devId);
      }
    }
  };

  useEffect(() => {
    loadAll()
      .catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat status FusionSolar'))
      .finally(() => setLoadingPage(false));
  }, []);

  useEffect(() => {
    if (lastFusionUpdate) {
      loadAll().catch(() => {});
    }
  }, [lastFusionUpdate]);

  const loadHistory = async () => {
    if (!histTarget) return;
    setHistLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ rows: FusionHistoryRow[] }>(
        `/api/fusionsolar/history?kind=${histKind}&target=${encodeURIComponent(histTarget)}&start=${histStart}&end=${histEnd}`
      );
      setHistRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat histori FusionSolar');
    } finally {
      setHistLoading(false);
    }
  };

  useEffect(() => {
    if (tab === 'history' && histTarget) {
      loadHistory();
    }
  }, [tab, histKind, histTarget]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/fusionsolar/config', {
        method: 'PUT',
        body: JSON.stringify({
          appName,
          baseUrl,
          username,
          systemCode: systemCode || undefined,
          pollIntervalSec,
          isEnabled,
        }),
      });
      setSystemCode('');
      setNotice(tx('Konfigurasi Huawei FusionSolar tersimpan.', 'Huawei FusionSolar configuration saved.'));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi');
    } finally {
      setBusy(false);
    }
  };

  const handleTestLogin = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ resolvedBaseUrl: string }>('/api/fusionsolar/test-login', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(
        tx(
          `Login Northbound berhasil! Server aktif: ${res.resolvedBaseUrl}`,
          `Northbound login succeeded! Active host: ${res.resolvedBaseUrl}`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login Northbound gagal');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ stations: number; devices: number }>('/api/fusionsolar/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(
        tx(
          `Sinkronisasi selesai: ${res.stations} plant, ${res.devices} perangkat.`,
          `Sync completed: ${res.stations} stations, ${res.devices} devices.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sinkronisasi gagal');
    } finally {
      setBusy(false);
    }
  };

  const handleBackfill = async (dateOverride?: string) => {
    const targetDate = dateOverride ?? bfDate;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ rows: number }>('/api/fusionsolar/backfill', {
        method: 'POST',
        body: JSON.stringify({ date: targetDate }),
      });
      setNotice(
        tx(
          `Backfill per-jam selesai untuk ${targetDate}: ${res.rows} baris tersimpan.`,
          `Hourly backfill completed for ${targetDate}: ${res.rows} rows saved.`
        )
      );
      if (tab === 'history') {
        await loadHistory();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backfill gagal');
    } finally {
      setBusy(false);
    }
  };

  const onTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight'
        ? (idx + 1) % availableTabs.length
        : (idx - 1 + availableTabs.length) % availableTabs.length;
    setTab(availableTabs[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const station0 = stations[0];
  const mainInverter = useMemo(
    () => devices.find((d) => d.devTypeId === 1 || d.devTypeId === 38) ?? null,
    [devices]
  );

  // Extract active PV strings (non-zero V or I) from Huawei inverter
  const activeStrings = useMemo(() => {
    const map = mainInverter?.pvStrings ?? {};
    const list: Array<{ label: string; u: number; i: number; kw: number }> = [];
    for (let idx = 1; idx <= 24; idx++) {
      const u = Number(map[`pv${idx}_u`] ?? 0);
      const i = Number(map[`pv${idx}_i`] ?? 0);
      if (u > 1 || i > 0.05) {
        list.push({
          label: `PV${idx}`,
          u: Number(u.toFixed(1)),
          i: Number(i.toFixed(2)),
          kw: Number(((u * i) / 1000).toFixed(2)),
        });
      }
    }
    return list;
  }, [mainInverter]);

  const medianStringCurrent = useMemo(() => {
    if (activeStrings.length === 0) return 0;
    const sorted = [...activeStrings.map((s) => s.i)].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] ?? 0;
  }, [activeStrings]);

  const weakStrings = useMemo(() => {
    if (medianStringCurrent <= 1) return [];
    return activeStrings.filter((s) => s.i < medianStringCurrent * 0.45);
  }, [activeStrings, medianStringCurrent]);

  // Chart 1: PV String Diagnostics (PV1..PV6)
  const stringChartOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const unit = stringMode === 'power' ? 'kW' : stringMode === 'current' ? 'A' : 'V';
    const values = activeStrings.map((s) =>
      stringMode === 'power' ? s.kw : stringMode === 'current' ? s.i : s.u
    );

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const first = arr[0] as { dataIndex?: number } | undefined;
          const s = first?.dataIndex !== undefined ? activeStrings[first.dataIndex] : null;
          if (!s) return '';
          return `
            <div style="font-weight:600;margin-bottom:4px">${s.label}</div>
            <div>Daya: <b>${s.kw.toFixed(2)} kW</b></div>
            <div>Tegangan: <b>${s.u.toFixed(1)} V</b></div>
            <div>Arus: <b>${s.i.toFixed(2)} A</b></div>
          `;
        },
      },
      grid: { left: 46, right: 16, top: 24, bottom: 26 },
      xAxis: {
        type: 'category',
        data: activeStrings.map((s) => s.label),
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: { color: textPrimary, fontSize: 11, fontWeight: 500 },
      },
      yAxis: {
        type: 'value',
        name: unit,
        nameTextStyle: { color: textMuted, fontSize: 10 },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 30,
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: (params) => {
              const s = activeStrings[params.dataIndex];
              if (s && medianStringCurrent > 1 && s.i < medianStringCurrent * 0.45 && stringMode !== 'voltage') {
                return '#F59E0B';
              }
              return stringMode === 'voltage' ? '#0EA5E9' : '#3B38F2';
            },
          },
          label: {
            show: true,
            position: 'top',
            color: textPrimary,
            fontSize: 11,
            formatter: `{c} ${unit}`,
          },
          data: values,
        },
      ],
    };
  }, [activeStrings, stringMode, medianStringCurrent, isDark]);

  // Chart 2: 3-Phase AC Quality (L-N / L-L / Current)
  const gridChartOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const inv = mainInverter;
    const isVln = gridMode === 'vln';
    const isVll = gridMode === 'vll';
    const labels = isVln ? ['V_A', 'V_B', 'V_C'] : isVll ? ['V_AB', 'V_BC', 'V_CA'] : ['I_A', 'I_B', 'I_C'];
    const unit = isVln || isVll ? 'V' : 'A';
    const refLine = isVln ? 230 : isVll ? 400 : null;
    const rawVals = isVln
      ? [inv?.vA ?? 0, inv?.vB ?? 0, inv?.vC ?? 0]
      : isVll
        ? [inv?.vAb ?? 0, inv?.vBc ?? 0, inv?.vCa ?? 0]
        : [inv?.iA ?? 0, inv?.iB ?? 0, inv?.iC ?? 0];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
      },
      grid: { left: 46, right: 16, top: 24, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: { color: textPrimary, fontSize: 11, fontWeight: 500 },
      },
      yAxis: {
        type: 'value',
        name: unit,
        min: refLine ? (val) => Math.max(0, Math.floor((val.min - 20) / 10) * 10) : 0,
        nameTextStyle: { color: textMuted, fontSize: 10 },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 32,
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: (p) => ['#3B38F2', '#0EA5E9', '#10B981'][p.dataIndex] ?? '#3B38F2',
          },
          label: {
            show: true,
            position: 'top',
            color: textPrimary,
            fontSize: 11,
            formatter: (p) => `${Number(p.value ?? 0).toFixed(unit === 'V' ? 1 : 2)} ${unit}`,
          },
          markLine: refLine
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { type: 'dashed', color: '#F59E0B', width: 1.5 },
                label: { formatter: `${refLine} V`, color: '#F59E0B', fontSize: 10 },
                data: [{ yAxis: refLine }],
              }
            : undefined,
          data: rawVals.map((v) => Number(v.toFixed(2))),
        },
      ],
    };
  }, [mainInverter, gridMode, isDark]);

  const capacityKwp = station0?.capacityKwp ?? 36.3;
  const liveKw = station0?.activePowerKw ?? 0;
  const mpptKw = mainInverter?.mpptPowerKw ?? 0;
  const effPct = mainInverter?.efficiencyPct ?? 0;
  const lossKw = mpptKw > liveKw ? mpptKw - liveKw : 0;

  return (
    <div className="space-y-6">
      {/* Clean Editorial Header */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
                <PixelCloudSunIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                Huawei FusionSolar · Northbound API
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="tabular-num text-[11px] font-medium text-[var(--sp-text-muted)]">
                {capacityKwp.toFixed(1)} kWp
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--sp-text-muted)]">
                <span
                  className={`h-[6px] w-[6px] rounded-[1px] ${
                    station0?.realHealthState === 3
                      ? 'bg-emerald-500'
                      : station0?.realHealthState === 2
                        ? 'bg-red-500'
                        : 'border border-[var(--sp-border-strong)] bg-transparent'
                  }`}
                  aria-hidden="true"
                />
                {station0?.realHealthState === 3
                  ? tx('Aktif', 'Online')
                  : station0?.realHealthState === 2
                    ? tx('Gangguan', 'Fault')
                    : tx('Siaga', 'Standby')}
              </span>
            </div>
            <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
              {station0?.stationName ?? 'pltgucilegon'}
              {mainInverter && (
                <span className="ml-2 text-sm font-normal text-[var(--sp-text-muted)]">
                  · {mainInverter.devName}
                </span>
              )}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--sp-text-muted)]">
              {station0?.stationAddr ? `${station0.stationAddr} · ` : ''}
              {tx(
                'Diagnostik string PV, kualitas listrik 3-fasa, efisiensi konversi DC-AC, dan ekspor Excel.',
                'PV string diagnostics, 3-phase AC quality, DC-AC conversion efficiency, and Excel export.'
              )}
            </p>
          </div>

          {user.level <= 2 && status?.config.hasSystemCode && (
            <button
              type="button"
              onClick={handleSyncNow}
              disabled={busy}
              className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
              {busy ? tx('Menyinkronkan...', 'Syncing...') : tx('Sinkronkan Sekarang', 'Sync Now')}
            </button>
          )}
        </div>

        {/* KPI Strip + Segmented Tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-t border-[var(--sp-border)] pt-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6">
            <div>
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Daya PV Live', 'Live PV Power')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-core)]">
                <AnimatedNumber value={station0?.activePowerKw} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Hari Ini', 'Today')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={station0?.dayPowerKwh} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kWh</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Bulan Ini', 'This Month')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={station0?.monthPowerKwh != null ? station0.monthPowerKwh / 1000 : null} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Total Kumulatif', 'Total Yield')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={station0?.totalPowerKwh != null ? station0.totalPowerKwh / 1000 : null} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Navigasi modul Huawei FusionSolar"
            className="inline-flex flex-wrap gap-1 rounded-full bg-[var(--sp-surface-2)] p-1 self-start"
          >
            {availableTabs.map((t, idx) => {
              const selected = tab === t.id;
              const Icon = t.Icon;
              return (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`fusion-tab-${t.id}`}
                  aria-selected={selected}
                  aria-controls={`fusion-panel-${t.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={(e) => onTabKeyDown(e, idx)}
                  className={`inline-flex min-h-[38px] items-center gap-2 rounded-full px-4 text-xs font-semibold transition-all ${
                    selected
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {notice && (
        <div role="status" className="rounded-xl border border-[var(--sp-ok-text)]/40 bg-[var(--sp-ok-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-ok-text)]">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-[var(--sp-err-text)]/40 bg-[var(--sp-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-err-text)]">
          {error}
        </div>
      )}

      {/* TAB 1: OVERVIEW & PV DIAGNOSTICS */}
      {tab === 'overview' && (
        <div role="tabpanel" id="fusion-panel-overview" aria-labelledby="fusion-tab-overview" className="space-y-6">
          {loadingPage ? (
            <div className="sp-liquid-glass rounded-[24px] p-8 text-center text-xs text-[var(--sp-text-muted)]">
              {tx('Memuat data plant dan inverter FusionSolar...', 'Loading FusionSolar stations and inverters...')}
            </div>
          ) : stations.length === 0 ? (
            <div className="sp-liquid-glass rounded-[24px] border border-dashed border-[var(--sp-border-strong)] p-10 text-center space-y-3">
              <CloudSun className="h-10 w-10 text-[var(--sp-core)] mx-auto" aria-hidden="true" />
              <div className="text-sm font-bold text-[var(--sp-text)]">
                {tx('Belum Ada Data Plant Huawei FusionSolar', 'No Huawei FusionSolar Station Data Yet')}
              </div>
              <p className="text-xs text-[var(--sp-text-muted)] max-w-md mx-auto">
                {tx(
                  'Buka tab Konfigurasi Northbound untuk memasukkan Password (SystemCode) akun smartpower_pltgucilegon, lalu klik Test Login & Sync.',
                  'Open Northbound Configuration to enter the SystemCode password for smartpower_pltgucilegon, then run Test Login & Sync.'
                )}
              </p>
              {user.level <= 2 && (
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-semibold"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  {tx('Buka Konfigurasi Northbound', 'Open Northbound Configuration')}
                </button>
              )}
            </div>
          ) : (
            <>
              {/* INTERACTIVE DIAGNOSTIC CHARTS ROW */}
              <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Chart 1: PV String Diagnostics (PV1..PV6) */}
                <article className="lg:col-span-7 sp-liquid-glass rounded-[24px] p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                        {tx(
                          `Diagnostik ${activeStrings.length} String PV Aktif (${mainInverter?.devName ?? 'Inverter'})`,
                          `${activeStrings.length} Active PV String Diagnostics (${mainInverter?.devName ?? 'Inverter'})`
                        )}
                      </h2>
                      <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
                        {weakStrings.length > 0
                          ? tx(
                              `Deteksi otomatis: ${weakStrings.map((w) => w.label).join(', ')} berarus jauh di bawah median (indikasi bayangan/shading atau kotoran).`,
                              `Auto-detect: ${weakStrings.map((w) => w.label).join(', ')} significantly below median current (possible shading or soiling).`
                            )
                          : tx(
                              'Perbandingan daya, arus, dan tegangan antar string panel surya atap.',
                              'Per-string comparison of rooftop PV power, current, and voltage.'
                            )}
                      </p>
                    </div>

                    <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                      {(
                        [
                          { id: 'power', label: tx('Daya (kW)', 'Power (kW)') },
                          { id: 'current', label: tx('Arus (A)', 'Current (A)') },
                          { id: 'voltage', label: tx('Tegangan (V)', 'Voltage (V)') },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setStringMode(m.id)}
                          className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold transition-all ${
                            stringMode === m.id
                              ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                              : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeStrings.length > 0 ? (
                    <AnalyticsChart option={stringChartOption} resetKey={stringMode} height={248} />
                  ) : (
                    <div className="py-16 text-center text-xs text-[var(--sp-text-muted)]">
                      {tx('Belum ada data string PV aktif (malam hari atau menunggu sync).', 'No active PV string readings yet.')}
                    </div>
                  )}
                </article>

                {/* Chart 2: 3-Phase AC Electrical Quality */}
                <article className="lg:col-span-5 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                        {tx('Kualitas Grid 3-Fasa', '3-Phase Grid Quality')}
                      </h2>
                      <p className="text-xs text-[var(--sp-text-muted)] mt-0.5 tabular-num">
                        PF {fmtNum(mainInverter?.powerFactor, 2)} · {fmtNum(mainInverter?.freqHz, 2)} Hz · {fmtNum(mainInverter?.temperatureC, 1)} °C
                      </p>
                    </div>

                    <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                      {(
                        [
                          { id: 'vln', label: 'V L-N' },
                          { id: 'vll', label: 'V L-L' },
                          { id: 'current', label: tx('Arus', 'Curr') },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setGridMode(m.id)}
                          className={`min-h-[28px] rounded-full px-2.5 text-[11px] font-semibold ${
                            gridMode === m.id
                              ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                              : 'text-[var(--sp-text-muted)]'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <AnalyticsChart option={gridChartOption} resetKey={gridMode} height={248} />
                </article>
              </section>

              {/* SOLENTRA GAUGES + ENVIRONMENTAL SAVINGS ROW */}
              <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4">
                <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                      {tx('Utilitas Kapasitas PV', 'PV Capacity Utilization')}
                    </h3>
                    <p className="text-xs text-[var(--sp-text-muted)]">
                      {tx('Keluaran live dibanding kapasitas terpasang', 'Live output vs installed string capacity')}
                    </p>
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
                    <SolentraRadialGauge
                      value={liveKw}
                      max={Math.max(40, Math.ceil(capacityKwp / 5) * 5)}
                      unit="kW"
                      decimals={2}
                      sublabel={`${Math.min(100, (liveKw / Math.max(capacityKwp, 1)) * 100).toFixed(1)}% · / ${capacityKwp.toFixed(1)} kWp`}
                      caption={tx('Daya Aktif AC', 'AC Active Power')}
                    />
                  </div>
                </article>

                <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                      {tx('Efisiensi Konversi DC ke AC', 'DC-to-AC Conversion Efficiency')}
                    </h3>
                    <p className="text-xs text-[var(--sp-text-muted)] tabular-num">
                      MPPT {fmtNum(mpptKw, 2)} kW -&gt; AC {fmtNum(liveKw, 2)} kW (Loss {fmtNum(lossKw, 2)} kW)
                    </p>
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
                    <SolentraRadialGauge
                      value={effPct}
                      max={100}
                      unit="%"
                      decimals={1}
                      tone="emerald"
                      sublabel={effPct >= 95 ? tx('Konversi Optimal', 'Optimal Conversion') : tx('Operasi Normal', 'Normal Operation')}
                      caption={tx('Efisiensi Inverter', 'Inverter Efficiency')}
                    />
                  </div>
                </article>

                <article className="md:col-span-2 lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
                  <div className="flex items-center gap-2">
                    <Leaf className="h-4 w-4 text-emerald-500 shrink-0" aria-hidden="true" />
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                        {tx('Kontribusi Energi Bersih', 'Clean Energy Impact')}
                      </h3>
                      <p className="text-xs text-[var(--sp-text-muted)]">
                        {tx('Akumulasi sejak COD', 'Accumulated since COD')} {station0?.gridConnectionDate ?? '2023-05-14'}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-3 flex items-center justify-between">
                      <span className="text-xs text-[var(--sp-text-muted)]">{tx('Emisi CO2 Dihindari', 'CO2 Avoided')}</span>
                      <strong className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={station0?.reductionTotalCo2} decimals={2} />{' '}
                        <span className="text-xs font-normal text-[var(--sp-text-muted)]">tons</span>
                      </strong>
                    </div>
                    <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-3 flex items-center justify-between">
                      <span className="text-xs text-[var(--sp-text-muted)]">{tx('Batu Bara Dihemat', 'Standard Coal Saved')}</span>
                      <strong className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={station0?.reductionTotalCoal} decimals={2} />{' '}
                        <span className="text-xs font-normal text-[var(--sp-text-muted)]">tons</span>
                      </strong>
                    </div>
                    <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-3 flex items-center justify-between">
                      <span className="text-xs text-[var(--sp-text-muted)]">{tx('Setara Penanaman Pohon', 'Equivalent Trees Planted')}</span>
                      <strong className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={station0?.reductionTotalTree} decimals={0} />{' '}
                        <span className="text-xs font-normal text-[var(--sp-text-muted)]">{tx('pohon', 'trees')}</span>
                      </strong>
                    </div>
                  </div>
                </article>
              </section>

              {/* Device Table */}
              <section className="sp-liquid-glass rounded-[24px] overflow-hidden">
                <div className="border-b border-[var(--sp-border)] px-5 py-3.5 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                    {tx('Perangkat & Inverter Huawei', 'Huawei Devices & Inverters')} ({devices.length})
                  </h2>
                  <span className="text-xs text-[var(--sp-text-muted)] tabular-num">
                    {status?.runtime.lastSyncAt
                      ? `Sync: ${new Date(status.runtime.lastSyncAt).toLocaleTimeString('id-ID')}`
                      : ''}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">{tx('Nama / Tipe', 'Name / Type')}</th>
                        <th className="px-4 py-2.5 font-semibold">ESN / ID</th>
                        <th className="px-4 py-2.5 text-right font-semibold">AC (kW)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">MPPT DC (kW)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">{tx('Hari Ini (kWh)', 'Today (kWh)')}</th>
                        <th className="px-4 py-2.5 text-right font-semibold">{tx('Efisiensi', 'Efficiency')}</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Freq (Hz)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">{tx('Suhu (°C)', 'Temp (°C)')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sp-border)] tabular-num">
                      {devices.map((d) => (
                        <tr key={d.devId} className="hover:bg-[var(--sp-surface-2)]">
                          <td className="px-4 py-2.5">
                            <div className="font-semibold text-[var(--sp-text)]">{d.devName}</div>
                            <div className="text-[11px] text-[var(--sp-text-muted)]">
                              {devTypeLabel(d.devTypeId)}
                              {d.invType ? ` · ${d.invType}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-[var(--sp-text-muted)]">
                            <div>{d.esnCode || '--'}</div>
                            <div className="text-[11px]">{d.devId}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[var(--sp-core)]">
                            {fmtNum(d.activePowerKw, 3)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[var(--sp-text)]">
                            {fmtNum(d.mpptPowerKw, 3)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-semibold text-[var(--sp-text)]">
                            {fmtNum(d.dayCapKwh, 2)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[var(--sp-text)]">
                            {d.efficiencyPct != null ? `${fmtNum(d.efficiencyPct, 1)}%` : '--'}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[var(--sp-text-muted)]">
                            {fmtNum(d.freqHz, 2)}
                          </td>
                          <td className="px-4 py-2.5 text-right text-[var(--sp-text-muted)]">
                            {fmtNum(d.temperatureC, 1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* TAB 2: HISTORY & EXPORT */}
      {tab === 'history' && (
        <div role="tabpanel" id="fusion-panel-history" aria-labelledby="fusion-tab-history" className="space-y-4">
          <div className="sp-liquid-glass rounded-[22px] p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="fusion-hist-kind" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Tipe', 'Type')}
                </label>
                <select
                  id="fusion-hist-kind"
                  value={histKind}
                  onChange={(e) => {
                    const k = e.target.value as 'station' | 'device';
                    setHistKind(k);
                    setHistTarget(k === 'station' ? stations[0]?.stationCode ?? '' : devices[0]?.devId ?? '');
                  }}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  <option value="station">Plant / Station</option>
                  <option value="device">Inverter / Device</option>
                </select>
              </div>
              <div>
                <label htmlFor="fusion-hist-target" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Target
                </label>
                <select
                  id="fusion-hist-target"
                  value={histTarget}
                  onChange={(e) => setHistTarget(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  {histKind === 'station'
                    ? stations.map((s) => (
                        <option key={s.stationCode} value={s.stationCode}>
                          {s.stationName}
                        </option>
                      ))
                    : devices.map((d) => (
                        <option key={d.devId} value={d.devId}>
                          {d.devName} ({d.esnCode || d.devId})
                        </option>
                      ))}
                </select>
              </div>
              <div>
                <label htmlFor="fusion-hist-start" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Dari', 'From')}
                </label>
                <input
                  id="fusion-hist-start"
                  type="date"
                  value={histStart}
                  onChange={(e) => setHistStart(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="fusion-hist-end" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Sampai', 'To')}
                </label>
                <input
                  id="fusion-hist-end"
                  type="date"
                  value={histEnd}
                  onChange={(e) => setHistEnd(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <button
                type="button"
                onClick={loadHistory}
                disabled={histLoading || !histTarget}
                className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                {histLoading ? tx('Memuat...', 'Loading...') : tx('Tampilkan', 'Show')}
              </button>
              {user.level <= 2 && histKind === 'station' && (
                <button
                  type="button"
                  onClick={() => handleBackfill(histStart)}
                  disabled={busy}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {tx('Tarik Kurva Per-Jam', 'Pull Hourly Curve')}
                </button>
              )}
            </div>

            {histTarget && (
              <a
                href={`/api/fusionsolar/export.xlsx?kind=${histKind}&target=${encodeURIComponent(histTarget)}&start=${histStart}&end=${histEnd}`}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Excel (.xlsx)
              </a>
            )}
          </div>

          <div className="sp-liquid-glass rounded-[24px] p-5">
            {histLoading ? (
              <div className="py-12 text-center text-xs text-[var(--sp-text-muted)]">
                {tx('Memuat data histori FusionSolar...', 'Loading FusionSolar history...')}
              </div>
            ) : histRows.length > 0 ? (
              <TimeSeriesChart
                title={`Huawei FusionSolar (${histStart} - ${histEnd})`}
                series={
                  histKind === 'station'
                    ? [
                        {
                          name: tx('Daya / Produksi Per-Jam (kW/kWh)', 'Power / Hourly Yield (kW/kWh)'),
                          color: '#3B38F2',
                          area: true,
                          data: histRows.map((r) => [r.recordedAt, r.activePowerKw ?? null]),
                        },
                        {
                          name: tx('Akumulasi Harian (kWh)', 'Daily Cumulative (kWh)'),
                          color: '#10B981',
                          data: histRows.map((r) => [r.recordedAt, r.dayPowerKwh ?? null]),
                        },
                      ]
                    : [
                        {
                          name: 'AC Active Power (kW)',
                          color: '#3B38F2',
                          area: true,
                          data: histRows.map((r) => [r.recordedAt, r.activePowerKw ?? null]),
                        },
                        {
                          name: 'MPPT DC Power (kW)',
                          color: '#0EA5E9',
                          data: histRows.map((r) => [r.recordedAt, r.mpptPowerKw ?? null]),
                        },
                      ]
                }
              />
            ) : (
              <div className="py-12 text-center text-xs text-[var(--sp-text-muted)]">
                {tx(
                  'Belum ada titik data pada rentang tanggal ini. Klik "Tarik Kurva Per-Jam" di atas untuk mengambil kurva produksi dari Huawei.',
                  'No data points in this date range yet. Click "Pull Hourly Curve" above to fetch hourly generation from Huawei.'
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: NORTHBOUND SETTINGS (ADMIN ONLY) */}
      {tab === 'settings' && user.level <= 2 && (
        <div role="tabpanel" id="fusion-panel-settings" aria-labelledby="fusion-tab-settings" className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <form onSubmit={handleSaveConfig} className="sp-liquid-glass rounded-[24px] p-6 space-y-4">
            <h2 className="text-sm font-bold text-[var(--sp-text)]">
              {tx('1. Kredensial Akun Northbound Huawei', '1. Huawei Northbound Account Credentials')}
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="fs-appname" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Nama Label Plant', 'Plant Label')}
                </label>
                <input
                  id="fs-appname"
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>

              <div>
                <label htmlFor="fs-region-preset" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Preset Domain Server', 'Server Domain Preset')}
                </label>
                <select
                  id="fs-region-preset"
                  value={REGION_PRESETS.some((p) => p.value === baseUrl) ? baseUrl : 'custom'}
                  onChange={(e) => {
                    if (e.target.value !== 'custom') setBaseUrl(e.target.value);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  {REGION_PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                  <option value="custom">Custom Domain...</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="fs-baseurl" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                {tx('Base URL Portal (sesuaikan dengan address bar browser setelah login)', 'Portal Base URL (match browser address bar after login)')}
              </label>
              <input
                id="fs-baseurl"
                type="text"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://sg5.fusionsolar.huawei.com"
                className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="fs-username" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Northbound Username (`userName`)
                </label>
                <input
                  id="fs-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="smartpower_pltgucilegon"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>

              <div>
                <label htmlFor="fs-systemcode" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Northbound Password (`systemCode`)
                </label>
                <input
                  id="fs-systemcode"
                  type="password"
                  value={systemCode}
                  onChange={(e) => setSystemCode(e.target.value)}
                  placeholder={
                    status?.config.hasSystemCode
                      ? tx('Tersimpan (kosongkan jika tetap)', 'Saved (leave blank to keep)')
                      : tx('Masukkan password akun Northbound', 'Enter Northbound password')
                  }
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label htmlFor="fs-interval" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Interval Poller (detik, min 120s)', 'Poll Interval (seconds, min 120s)')}
                </label>
                <input
                  id="fs-interval"
                  type="number"
                  min={120}
                  value={pollIntervalSec}
                  onChange={(e) => setPollIntervalSec(Math.max(120, Number(e.target.value)))}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>

              <label className="inline-flex min-h-[44px] items-center gap-2 pt-4 text-xs text-[var(--sp-text)]">
                <input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
                <span>{tx('Aktifkan Poller Otomatis', 'Enable Automatic Poller')}</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="sp-cobalt-btn min-h-[44px] rounded-full px-6 text-xs font-semibold disabled:opacity-50"
            >
              {tx('Simpan Konfigurasi', 'Save Configuration')}
            </button>
          </form>

          <div className="space-y-5">
            <div className="sp-liquid-glass rounded-[24px] p-6 space-y-3">
              <h2 className="text-sm font-bold text-[var(--sp-text)] flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                {tx('2. Uji Koneksi & Tarik Data Sekarang', '2. Test Connection & Pull Data Now')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx(
                  'Setelah menyimpan Username dan Password Northbound, klik Test Login untuk memverifikasi xsrf-token, lalu klik Sync Plant & Inverter.',
                  'After saving your Northbound Username and Password, click Test Login to verify the xsrf-token, then click Sync Plant & Inverter.'
                )}
              </p>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleTestLogin}
                  disabled={busy || !status?.config.hasSystemCode}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)] disabled:opacity-50"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  {tx('Test Login Northbound', 'Test Northbound Login')}
                </button>
                <button
                  type="button"
                  onClick={handleSyncNow}
                  disabled={busy || !status?.config.hasSystemCode}
                  className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
                  {tx('Sync Plant & Inverter Sekarang', 'Sync Plant & Inverters Now')}
                </button>
              </div>
            </div>

            <div className="sp-liquid-glass rounded-[24px] p-6 space-y-3">
              <h2 className="text-sm font-bold text-[var(--sp-text)]">
                {tx('3. Backfill Data Per-Jam (KPI Harian)', '3. Hourly KPI Backfill')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx(
                  'Tarik ringkasan produksi per-jam dari Huawei (/thirdData/getKpiStationHour) untuk tanggal tertentu ke database lokal.',
                  'Pull hourly generation history from Huawei (/thirdData/getKpiStationHour) for a given date into the local database.'
                )}
              </p>
              <div className="flex flex-wrap items-end gap-2.5">
                <div>
                  <label htmlFor="fs-bf-date" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                    {tx('Tanggal', 'Date')}
                  </label>
                  <input
                    id="fs-bf-date"
                    type="date"
                    value={bfDate}
                    onChange={(e) => setBfDate(e.target.value)}
                    className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleBackfill()}
                  disabled={busy || !status?.config.hasSystemCode}
                  className="min-h-[42px] rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)] disabled:opacity-50"
                >
                  {tx('Jalankan Backfill', 'Run Backfill')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
