import { useEffect, useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import { apiFetch, fmtNum } from '../api';
import { AnalyticsChart } from '../components/AnalyticsChart';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { PixelBuildingIcon, PixelDownloadIcon, PixelSearchIcon } from '../components/PixelIcons';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { HistoryResponse, MeterCode, MeterWithLive } from '../types';

interface HistoryPageProps {
  meters: MeterWithLive[];
}

type MetricView = 'power' | 'current' | 'voltage' | 'freq' | 'energy';
type SortMode = 'latest' | 'peak';

function toJakartaDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const wib = new Date(d.getTime() + 7 * 3600 * 1000);
  return wib.toISOString().slice(0, 10);
}

function shiftDays(dateStr: string, deltaDays: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function normalizePowerKw(code: MeterCode, raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw)) return null;
  if (code === 'ADMIN' && raw > 50) return Number((raw / 1000).toFixed(3));
  return Number(raw.toFixed(3));
}

export function HistoryPage({ meters }: HistoryPageProps) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [meter, setMeter] = useState<MeterCode>(meters[0]?.code ?? 'U1');
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [metric, setMetric] = useState<MetricView>('power');
  const [sortMode, setSortMode] = useState<SortMode>('latest');
  const [rowLimit, setRowLimit] = useState<number>(100);

  const [data, setData] = useState<HistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const activeMeterObj = useMemo(
    () => meters.find((m) => m.code === meter) ?? meters[0],
    [meters, meter]
  );

  const latestDataDate = useMemo(() => {
    const d = toJakartaDate(activeMeterObj?.live?.last_payload_at);
    if (d) return d;
    if (activeMeterObj?.meterType === 'plts') return '2024-06-18';
    return today;
  }, [activeMeterObj, today]);

  const fetchHistory = async (targetMeter = meter, sDate = startDate, eDate = endDate) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<HistoryResponse>(
        `/api/history?meter=${targetMeter}&start=${sDate}&end=${eDate}&limit=3000`
      );
      setData(res);
      return res.rows.length;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data histori');
      return 0;
    } finally {
      setLoading(false);
    }
  };

  // Auto-load smart date on initial open or meter switch so charts are never blank
  const loadMeterSmart = async (targetCode: MeterCode) => {
    const mObj = meters.find((m) => m.code === targetCode);
    const fallbackDate =
      toJakartaDate(mObj?.live?.last_payload_at) ??
      (mObj?.meterType === 'plts' ? '2024-06-18' : today);

    const countToday = await fetchHistory(targetCode, today, today);
    if (countToday === 0 && fallbackDate !== today) {
      setStartDate(fallbackDate);
      setEndDate(fallbackDate);
      await fetchHistory(targetCode, fallbackDate, fallbackDate);
    } else {
      setStartDate(today);
      setEndDate(today);
    }
  };

  useEffect(() => {
    loadMeterSmart(meter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stats = data?.stats;
  const isAdmin = meter === 'ADMIN';

  const normalizedStats = useMemo(() => {
    if (!stats) return null;
    return {
      count: stats.count,
      avgPwr: normalizePowerKw(meter, stats.avgPwr),
      minPwr: normalizePowerKw(meter, stats.minPwr),
      maxPwr: normalizePowerKw(meter, stats.maxPwr),
      deltaEnergy:
        stats.maxEnergy != null && stats.minEnergy != null
          ? stats.maxEnergy - stats.minEnergy
          : null,
      avgFrq: stats.avgFrq,
      avgVLavg: stats.avgVLavg,
    };
  }, [stats, meter]);

  // Dedicated-scale Time-Series chart series (never squishes kW next to 380V!)
  const timeSeries = useMemo(() => {
    const rows = data?.rows ?? [];
    if (rows.length === 0) return [];

    if (metric === 'power') {
      return [
        {
          name: tx('Daya Aktif (kW)', 'Active Power (kW)'),
          color: '#3B38F2',
          area: true,
          data: rows.map((r) => [r.recordedAt, normalizePowerKw(meter, r.pwr)] as [string, number | null]),
        },
      ];
    }

    if (metric === 'current') {
      return [
        {
          name: 'Arus R (A)',
          color: '#3B38F2',
          area: true,
          data: rows.map((r) => [r.recordedAt, r.iR] as [string, number | null]),
        },
        ...(!isAdmin
          ? [
              {
                name: 'Arus S (A)',
                color: '#0EA5E9',
                data: rows.map((r) => [r.recordedAt, r.iS] as [string, number | null]),
              },
              {
                name: 'Arus T (A)',
                color: '#10B981',
                data: rows.map((r) => [r.recordedAt, r.iT] as [string, number | null]),
              },
            ]
          : []),
      ];
    }

    if (metric === 'voltage') {
      return [
        {
          name: isAdmin ? 'Tegangan R-N (V)' : 'Tegangan Rata-rata (V)',
          color: '#0EA5E9',
          area: true,
          data: rows.map((r) => [r.recordedAt, isAdmin ? r.vRn : r.vLavg ?? r.vRn] as [string, number | null]),
        },
      ];
    }

    if (metric === 'freq') {
      return [
        {
          name: 'Frekuensi (Hz)',
          color: '#10B981',
          area: true,
          data: rows.map((r) => [r.recordedAt, r.frq] as [string, number | null]),
        },
      ];
    }

    return [
      {
        name: tx('Akumulasi Energi (kWh)', 'Cumulative Energy (kWh)'),
        color: '#6366F1',
        area: true,
        data: rows.map((r) => [r.recordedAt, r.kwh ?? r.eDel] as [string, number | null]),
      },
    ];
  }, [data, metric, meter, isAdmin, tx]);

  // 24-Hour Load / Generation Profile (00:00 - 23:00 WIB) with Peak Hour Highlight
  const { hourlyOption, peakHourInfo } = useMemo(() => {
    const rows = data?.rows ?? [];
    const buckets = Array.from({ length: 24 }, () => ({ sum: 0, count: 0 }));
    for (const r of rows) {
      const p = normalizePowerKw(meter, r.pwr);
      if (p === null) continue;
      const d = new Date(r.recordedAt);
      if (Number.isNaN(d.getTime())) continue;
      const wibHour = (d.getUTCHours() + 7) % 24;
      buckets[wibHour].sum += p;
      buckets[wibHour].count += 1;
    }

    const hourlyAvgs = buckets.map((b) => (b.count > 0 ? Number((b.sum / b.count).toFixed(2)) : 0));
    let peakIdx = -1;
    let peakVal = -1;
    hourlyAvgs.forEach((v, idx) => {
      if (buckets[idx].count > 0 && v > peakVal) {
        peakVal = v;
        peakIdx = idx;
      }
    });

    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const opt: echarts.EChartsOption = {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = Array.isArray(params) ? params : [params];
          const first = arr[0] as { dataIndex?: number; value?: number } | undefined;
          const hr = first?.dataIndex ?? 0;
          const cnt = buckets[hr]?.count ?? 0;
          const hh = String(hr).padStart(2, '0');
          return `
            <div style="font-weight:600;margin-bottom:3px">${hh}:00 - ${hh}:59 WIB</div>
            <div>Rata-rata: <b>${Number(first?.value ?? 0).toFixed(2)} kW</b></div>
            <div style="opacity:0.75;font-size:11px">${cnt} sampel data</div>
          `;
        },
      },
      grid: { left: 42, right: 12, top: 22, bottom: 26 },
      xAxis: {
        type: 'category',
        data: Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')),
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: { color: textMuted, fontSize: 10, interval: 2 },
      },
      yAxis: {
        type: 'value',
        name: 'kW',
        nameTextStyle: { color: textMuted, fontSize: 10 },
        axisLabel: { color: textMuted, fontSize: 10 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: {
            borderRadius: [4, 4, 0, 0],
            color: (params) => {
              if (params.dataIndex === peakIdx) return '#3B38F2';
              return isDark ? 'rgba(99, 102, 241, 0.35)' : 'rgba(59, 56, 242, 0.28)';
            },
          },
          data: hourlyAvgs,
        },
      ],
    };

    return {
      hourlyOption: opt,
      peakHourInfo:
        peakIdx >= 0
          ? { hour: `${String(peakIdx).padStart(2, '0')}:00 WIB`, value: peakVal }
          : null,
    };
  }, [data, meter, isDark]);

  const displayedRows = useMemo(() => {
    const rows = data?.rows ?? [];
    if (rows.length === 0) return [];
    const copy = [...rows];
    if (sortMode === 'peak') {
      copy.sort((a, b) => (normalizePowerKw(meter, b.pwr) ?? -1) - (normalizePowerKw(meter, a.pwr) ?? -1));
    } else {
      copy.reverse();
    }
    return copy.slice(0, rowLimit);
  }, [data, sortMode, rowLimit, meter]);

  const gridMeters = meters.filter((m) => m.meterType === 'existing');
  const pltsMeters = meters.filter((m) => m.meterType === 'plts');

  return (
    <div className="space-y-6">
      {/* Clean Editorial Archive Header (Zero AI-Slop Pills) */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <PixelBuildingIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                {tx('Arsip Telemetri PostgreSQL', 'PostgreSQL Telemetry Archive')}
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="tabular-num">7 {tx('Meter Lokal Terindeks', 'Indexed Local Meters')}</span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 normal-case tracking-normal font-medium">
                <span className="h-[6px] w-[6px] rounded-[1px] bg-emerald-500" aria-hidden="true" />
                {meter} · {startDate === endDate ? startDate : `${startDate} - ${endDate}`}
              </span>
            </div>
            <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
              {tx('Analitik & Histori Data', 'Analytics & Historical Data')}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--sp-text-muted)] max-w-2xl">
              {tx(
                'Analisis tren daya, profil jam puncak per-jam, keseimbangan arus 3-fasa, serta ekspor laporan Raw & Resume Excel (.xlsx).',
                'Analyze power trends, 24-hour peak load profiles, 3-phase current balance, and export Raw & Resume Excel (.xlsx) reports.'
              )}
            </p>
          </div>

          <a
            href={`/api/history/export.xlsx?meter=${meter}&start=${startDate}&end=${endDate}`}
            className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-semibold shrink-0"
          >
            <PixelDownloadIcon className="h-3.5 w-3.5" />
            {tx('Unduh Excel (.xlsx)', 'Download Excel (.xlsx)')}
          </a>
        </div>

        {/* Grouped Meter Selector (Grid vs PLTS) */}
        <div className="space-y-3 border-t border-[var(--sp-border)] pt-4">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Pilih meter">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)] pr-1">
              Grid:
            </span>
            {gridMeters.map((m) => {
              const active = meter === m.code;
              return (
                <button
                  key={m.code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setMeter(m.code);
                    loadMeterSmart(m.code);
                  }}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold border transition-colors ${
                    active
                      ? 'border-[var(--sp-core)] bg-[var(--sp-core-soft)] text-[var(--sp-core-soft-text)]'
                      : 'border-[var(--sp-border)] bg-[var(--sp-surface-2)] text-[var(--sp-text)] hover:border-[var(--sp-border-strong)]'
                  }`}
                >
                  {m.code}
                </button>
              );
            })}

            <span className="h-4 w-px bg-[var(--sp-border)] mx-1 hidden sm:inline-block" aria-hidden="true" />
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)] pr-1">
              PLTS:
            </span>
            {pltsMeters.map((m) => {
              const active = meter === m.code;
              const shortName = m.name
                .replace('kWh Meter ', '')
                .replace('PLTS ', '');
              return (
                <button
                  key={m.code}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setMeter(m.code);
                    loadMeterSmart(m.code);
                  }}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold border transition-colors ${
                    active
                      ? 'border-[var(--sp-core)] bg-[var(--sp-core-soft)] text-[var(--sp-core-soft-text)]'
                      : 'border-[var(--sp-border)] bg-[var(--sp-surface-2)] text-[var(--sp-text)] hover:border-[var(--sp-border-strong)]'
                  }`}
                >
                  {shortName}
                </button>
              );
            })}
          </div>

          {/* Date Presets & Custom Range */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="inline-flex flex-wrap rounded-full bg-[var(--sp-surface-2)] p-1">
              <button
                type="button"
                onClick={() => {
                  setStartDate(today);
                  setEndDate(today);
                  fetchHistory(meter, today, today);
                }}
                className={`min-h-[32px] rounded-full px-3.5 text-[11px] font-semibold ${
                  startDate === today && endDate === today
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                    : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                }`}
              >
                {tx('Hari Ini', 'Today')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStartDate(latestDataDate);
                  setEndDate(latestDataDate);
                  fetchHistory(meter, latestDataDate, latestDataDate);
                }}
                className={`min-h-[32px] rounded-full px-3.5 text-[11px] font-semibold ${
                  startDate === latestDataDate && endDate === latestDataDate && latestDataDate !== today
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                    : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                }`}
              >
                {tx('Data Terakhir', 'Latest Data')} ({latestDataDate})
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = shiftDays(latestDataDate, -6);
                  setStartDate(s);
                  setEndDate(latestDataDate);
                  fetchHistory(meter, s, latestDataDate);
                }}
                className="min-h-[32px] rounded-full px-3.5 text-[11px] font-semibold text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
              >
                {tx('7 Hari', '7 Days')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = shiftDays(latestDataDate, -29);
                  setStartDate(s);
                  setEndDate(latestDataDate);
                  fetchHistory(meter, s, latestDataDate);
                }}
                className="min-h-[32px] rounded-full px-3.5 text-[11px] font-semibold text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
              >
                {tx('30 Hari', '30 Days')}
              </button>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div>
                <label htmlFor="hist-start" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  {tx('Dari', 'From')}
                </label>
                <input
                  id="hist-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="hist-end" className="mb-1 block text-[11px] font-semibold text-[var(--sp-text-muted)]">
                  {tx('Sampai', 'To')}
                </label>
                <input
                  id="hist-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <button
                type="button"
                onClick={() => fetchHistory(meter, startDate, endDate)}
                disabled={loading}
                className="sp-cobalt-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-5 text-xs font-semibold disabled:opacity-50"
              >
                <PixelSearchIcon className="h-3.5 w-3.5" />
                {loading ? tx('Mencari...', 'Searching...') : tx('Tampilkan', 'Apply')}
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[var(--sp-err-text)]/40 bg-[var(--sp-err-bg)] px-4 py-2.5 text-xs font-medium text-[var(--sp-err-text)]">
          {error}
        </div>
      )}

      {/* KPI Summary Strip */}
      {normalizedStats && (
        <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          <div className="sp-liquid-glass rounded-[22px] p-4">
            <div className="text-[11px] font-medium text-[var(--sp-text-muted)]">
              {tx('Jumlah Rekaman', 'Record Count')}
            </div>
            <div className="mt-1 tabular-num text-2xl font-medium text-[var(--sp-text)]">
              <AnimatedNumber value={normalizedStats.count} integerLocale />
            </div>
          </div>
          <div className="sp-liquid-glass rounded-[22px] p-4">
            <div className="text-[11px] font-medium text-[var(--sp-text-muted)]">
              {tx('Daya Rata-rata', 'Average Power')}
            </div>
            <div className="mt-1 tabular-num text-2xl font-medium text-[var(--sp-core)]">
              <AnimatedNumber value={normalizedStats.avgPwr} decimals={2} />
              <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
            </div>
          </div>
          <div className="sp-liquid-glass rounded-[22px] p-4">
            <div className="text-[11px] font-medium text-[var(--sp-text-muted)]">
              {tx('Min / Puncak Daya', 'Min / Peak Power')}
            </div>
            <div className="mt-1 tabular-num text-xl font-medium text-[var(--sp-text)]">
              <AnimatedNumber value={normalizedStats.minPwr} decimals={1} />
              <span className="mx-1 text-xs text-[var(--sp-text-muted)]">/</span>
              <AnimatedNumber value={normalizedStats.maxPwr} decimals={1} />
              <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
            </div>
          </div>
          <div className="sp-liquid-glass rounded-[22px] p-4">
            <div className="text-[11px] font-medium text-[var(--sp-text-muted)]">
              {tx('Delta Energi', 'Energy Delta')}
            </div>
            <div className="mt-1 tabular-num text-2xl font-medium text-[var(--sp-text)]">
              <AnimatedNumber value={normalizedStats.deltaEnergy} decimals={2} />
              <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kWh</span>
            </div>
          </div>
          <div className="sp-liquid-glass rounded-[22px] p-4">
            <div className="text-[11px] font-medium text-[var(--sp-text-muted)]">
              {tx('Frekuensi Rata-rata', 'Avg Frequency')}
            </div>
            <div className="mt-1 tabular-num text-2xl font-medium text-[var(--sp-text)]">
              <AnimatedNumber value={normalizedStats.avgFrq} decimals={2} />
              <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">Hz</span>
            </div>
          </div>
        </section>
      )}

      {/* 2 INTERACTIVE CHARTS: TIME-SERIES (DEDICATED SCALE) + 24-HOUR PEAK PROFILE */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <article className="lg:col-span-8 sp-liquid-glass rounded-[24px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx(`Tren Telemetri ${activeMeterObj?.name ?? meter}`, `${activeMeterObj?.name ?? meter} Telemetry Trend`)}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx('Skala sumbu Y otomatis terpisah per metrik untuk pembacaan presisi.', 'Dedicated Y-axis scaling per metric for accurate inspection.')}
              </p>
            </div>

            <div className="inline-flex flex-wrap rounded-full bg-[var(--sp-surface-2)] p-1">
              {(
                [
                  { id: 'power', label: tx('Daya (kW)', 'Power') },
                  { id: 'current', label: tx('Arus (A)', 'Current') },
                  { id: 'voltage', label: tx('Tegangan (V)', 'Voltage') },
                  { id: 'freq', label: 'Hz' },
                  { id: 'energy', label: 'kWh' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMetric(m.id)}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold transition-all ${
                    metric === m.id
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center text-xs text-[var(--sp-text-muted)]">
              {tx(`Mengambil data histori ${meter} dari PostgreSQL...`, `Querying ${meter} history from PostgreSQL...`)}
            </div>
          ) : data && data.rows.length > 0 ? (
            <TimeSeriesChart title="" series={timeSeries} height={330} />
          ) : (
            <div className="py-16 px-4 text-center text-xs text-[var(--sp-text-muted)]">
              {tx(
                `Tidak ada rekaman untuk ${meter} pada ${startDate} s.d. ${endDate}. Klik preset "Data Terakhir (${latestDataDate})" di atas.`,
                `No records for ${meter} from ${startDate} to ${endDate}. Click "Latest Data (${latestDataDate})" above.`
              )}
            </div>
          )}
        </article>

        {/* 24-Hour Peak Profile */}
        <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-[var(--sp-text)]">
              {tx('Profil Beban / Produksi Per-Jam', '24-Hour Load / Yield Profile')}
            </h2>
            <p className="text-xs text-[var(--sp-text-muted)]">
              {peakHourInfo ? (
                <>
                  {tx('Jam puncak:', 'Peak hour:')}{' '}
                  <strong className="font-semibold text-[var(--sp-core)] tabular-num">
                    {peakHourInfo.hour} ({peakHourInfo.value.toFixed(2)} kW)
                  </strong>
                </>
              ) : (
                tx('Rata-rata daya aktif 00:00 - 23:00 WIB', 'Average active power across 00:00 - 23:00 WIB')
              )}
            </p>
          </div>

          {data && data.rows.length > 0 ? (
            <AnalyticsChart
              option={hourlyOption}
              resetKey={`${meter}-${startDate}-${endDate}`}
              height={310}
            />
          ) : (
            <div className="py-16 text-center text-xs text-[var(--sp-text-muted)]">
              {tx('Belum ada data untuk agregasi per-jam.', 'No data for hourly aggregation.')}
            </div>
          )}
        </article>
      </section>

      {/* Interactive Archive Table with Peak-Sort & Row Limit */}
      {data && data.rows.length > 0 && (
        <section className="sp-liquid-glass rounded-[24px] overflow-hidden">
          <div className="border-b border-[var(--sp-border)] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx('Tabel Rekaman Arsip', 'Archived Telemetry Rows')} ({displayedRows.length}{' '}
                {tx('dari', 'of')} {data.rows.length.toLocaleString('en-US')})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                <button
                  type="button"
                  onClick={() => setSortMode('latest')}
                  className={`min-h-[28px] rounded-full px-3 text-[11px] font-semibold ${
                    sortMode === 'latest'
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)]'
                  }`}
                >
                  {tx('Terbaru', 'Latest')}
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('peak')}
                  className={`min-h-[28px] rounded-full px-3 text-[11px] font-semibold ${
                    sortMode === 'peak'
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)]'
                  }`}
                >
                  {tx('Daya Tertinggi', 'Highest Power')}
                </button>
              </div>

              <select
                aria-label={tx('Jumlah baris', 'Row count')}
                value={rowLimit}
                onChange={(e) => setRowLimit(Number(e.target.value))}
                className="min-h-[34px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
              >
                <option value={50}>50 {tx('baris', 'rows')}</option>
                <option value={100}>100 {tx('baris', 'rows')}</option>
                <option value={250}>250 {tx('baris', 'rows')}</option>
                <option value={500}>500 {tx('baris', 'rows')}</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
                <tr>
                  <th className="px-5 py-2.5 font-semibold">{tx('Waktu (WIB)', 'Timestamp (WIB)')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{tx('Daya (kW)', 'Power (kW)')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">{tx('Energi (kWh)', 'Energy (kWh)')}</th>
                  <th className="px-4 py-2.5 text-right font-semibold">V Avg / R-N</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I R (A)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I S (A)</th>
                  <th className="px-4 py-2.5 text-right font-semibold">I T (A)</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Freq (Hz)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sp-border)] tabular-num">
                {displayedRows.map((r) => (
                  <tr key={r.recordedAt} className="hover:bg-[var(--sp-surface-2)]">
                    <td className="px-5 py-2 text-[var(--sp-text)]">
                      {new Date(r.recordedAt).toLocaleString('id-ID')}
                    </td>
                    <td className="px-4 py-2 text-right font-semibold text-[var(--sp-core)]">
                      {fmtNum(normalizePowerKw(meter, r.pwr), 2)}
                    </td>
                    <td className="px-4 py-2 text-right font-semibold text-[var(--sp-text)]">
                      {fmtNum(r.kwh ?? r.eDel, 2)}
                    </td>
                    <td className="px-4 py-2 text-right text-[var(--sp-text-muted)]">
                      {fmtNum(r.vLavg ?? r.vRn, 1)}
                    </td>
                    <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iR, 2)}</td>
                    <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iS, 2)}</td>
                    <td className="px-4 py-2 text-right text-[var(--sp-text)]">{fmtNum(r.iT, 2)}</td>
                    <td className="px-5 py-2 text-right text-[var(--sp-text-muted)]">{fmtNum(r.frq, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
