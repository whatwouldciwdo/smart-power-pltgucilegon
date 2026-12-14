import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type * as echarts from 'echarts';
import { AnalyticsChart } from '../components/AnalyticsChart';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { PixelArrowUpRightIcon, PixelBuildingIcon } from '../components/PixelIcons';
import { SolentraRadialGauge } from '../components/SolentraRadialGauge';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { DashboardPayload, MeterCode, MeterSnapshot, MeterWithLive } from '../types';

interface BuildingsIndexPageProps {
  dashboard: DashboardPayload;
  liveMeters: Partial<Record<MeterCode, MeterSnapshot>>;
}

type FilterMode = 'all' | 'plts' | 'grid';
type ChartMode = 'power' | 'effectiveness' | 'energy';

export function BuildingsIndexPage({ dashboard, liveMeters }: BuildingsIndexPageProps) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const navigate = useNavigate();

  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');
  const [chartMode, setChartMode] = useState<ChartMode>('power');

  const mergedMeters: MeterWithLive[] = useMemo(
    () =>
      dashboard.meters.map((m) => {
        const snap = liveMeters[m.code] ?? m.live;
        const rawPwr = snap?.pwr ?? 0;
        const powerKw = m.code === 'ADMIN' ? (rawPwr > 50 ? rawPwr / 1000 : rawPwr) : rawPwr;
        const energyKwh = snap?.kwh ?? snap?.e_del ?? 0;
        const cap = m.installedCapacityKwp ?? 0;
        const effectivenessPct = m.meterType === 'plts' && cap > 0 ? (powerKw / cap) * 100 : null;
        return {
          ...m,
          live: snap,
          powerKw,
          energyKwh,
          effectivenessPct,
        };
      }),
    [dashboard.meters, liveMeters]
  );

  const buildingCards = useMemo(() => {
    return dashboard.buildings.map((b) => {
      const meters = mergedMeters.filter((m) => m.buildingId === b.id);
      const pltsMeter = meters.find((m) => m.meterType === 'plts') ?? null;
      const gridMeter = meters.find((m) => m.meterType === 'existing') ?? null;
      const primaryMeter = pltsMeter ?? gridMeter ?? meters[0] ?? null;

      const hasPlts = Boolean(pltsMeter);
      const hasGrid = Boolean(gridMeter);
      const totalPowerKw = meters.reduce((sum, m) => sum + m.powerKw, 0);
      const pltsPowerKw = pltsMeter?.powerKw ?? 0;
      const gridPowerKw = gridMeter?.powerKw ?? 0;
      const primarySnap = primaryMeter?.live;
      const isOnline = meters.some((m) => Boolean(m.live?.last_payload_at));

      return {
        building: b,
        meters,
        pltsMeter,
        gridMeter,
        primaryMeter,
        hasPlts,
        hasGrid,
        totalPowerKw,
        pltsPowerKw,
        gridPowerKw,
        primarySnap,
        isOnline,
      };
    });
  }, [dashboard.buildings, mergedMeters]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return buildingCards.filter((c) => {
      if (filter === 'plts' && !c.hasPlts) return false;
      if (filter === 'grid' && !c.hasGrid) return false;
      if (!q) return true;
      const matchName = c.building.name.toLowerCase().includes(q);
      const matchCode = c.meters.some((m) => m.code.toLowerCase().includes(q));
      return matchName || matchCode;
    });
  }, [buildingCards, filter, search]);

  const totalPltsPower = mergedMeters
    .filter((m) => m.meterType === 'plts')
    .reduce((sum, m) => sum + m.powerKw, 0);
  const totalPltsCapacity = mergedMeters
    .filter((m) => m.meterType === 'plts')
    .reduce((sum, m) => sum + (m.installedCapacityKwp ?? 0), 0);
  const totalGridPower = mergedMeters
    .filter((m) => m.meterType === 'existing')
    .reduce((sum, m) => sum + m.powerKw, 0);
  const sysFreq =
    liveMeters.U2?.frq ??
    liveMeters.U1?.frq ??
    dashboard.summary.systemFrequencyHz ??
    null;

  // Cross-building interactive comparison chart
  const comparisonOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const labels = filteredCards.map((c) =>
      c.building.name
        .replace(/^Gedung\s+/i, '')
        .replace(/^Rumah\s+/i, '')
        .replace(/Fire Truck Station/i, 'Damkar')
    );

    if (chartMode === 'power') {
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: textPrimary, fontSize: 12 },
        },
        legend: {
          top: 0,
          left: 0,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 6,
          textStyle: { color: textMuted, fontSize: 11 },
        },
        grid: { left: 48, right: 16, top: 34, bottom: 26 },
        xAxis: {
          type: 'category',
          data: labels,
          axisLine: { lineStyle: { color: splitColor } },
          axisLabel: { color: textPrimary, fontSize: 11, fontWeight: 500 },
        },
        yAxis: {
          type: 'value',
          name: 'kW',
          nameTextStyle: { color: textMuted, fontSize: 10 },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        series: [
          {
            name: tx('PLTS Gedung (kW)', 'Building Solar (kW)'),
            type: 'bar',
            barWidth: 20,
            itemStyle: { color: '#3B38F2', borderRadius: [6, 6, 0, 0] },
            data: filteredCards.map((c) => Number(c.pltsPowerKw.toFixed(2))),
          },
          {
            name: tx('Beban Grid U1/U2 (kW)', 'Grid Load U1/U2 (kW)'),
            type: 'bar',
            barWidth: 20,
            itemStyle: { color: '#0EA5E9', borderRadius: [6, 6, 0, 0] },
            data: filteredCards.map((c) => Number(c.gridPowerKw.toFixed(2))),
          },
        ],
      };
    }

    const isEff = chartMode === 'effectiveness';
    const unit = isEff ? '%' : 'kWh';
    const data = filteredCards.map((c) => {
      if (isEff) {
        return Number((c.pltsMeter?.effectivenessPct ?? c.gridMeter?.live?.i_cap ?? 0).toFixed(1));
      }
      const totalE = c.meters.reduce((sum, m) => sum + m.energyKwh, 0);
      return Number(totalE.toFixed(1));
    });

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
      },
      grid: { left: 56, right: 16, top: 24, bottom: 26 },
      xAxis: {
        type: 'category',
        data: labels,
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
          name: isEff ? tx('Efektifitas / Beban (%)', 'Effectiveness / Load (%)') : tx('Total Energi (kWh)', 'Total Energy (kWh)'),
          type: 'bar',
          barWidth: 28,
          itemStyle: {
            color: isEff ? '#10B981' : '#3B38F2',
            borderRadius: [8, 8, 0, 0],
          },
          label: {
            show: true,
            position: 'top',
            color: textMuted,
            fontSize: 10,
            formatter: `{c} ${unit}`,
          },
          data,
        },
      ],
    };
  }, [filteredCards, chartMode, isDark, tx]);

  return (
    <div className="space-y-6">
      {/* Clean Editorial Header + 7-Meter Hardware Status Bar */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
                <PixelBuildingIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                {tx('Pemantauan Langsung · 6 Gedung & 7 Meter', 'Live Monitoring · 6 Buildings & 7 Meters')}
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <div className="inline-flex items-center gap-2">
                <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
                  {mergedMeters.map((m) => (
                    <span
                      key={m.code}
                      title={m.code}
                      className={`h-3 w-[5px] rounded-[1px] ${
                        m.live?.last_payload_at
                          ? 'bg-[#3B38F2]'
                          : 'border border-[var(--sp-border-strong)] bg-transparent'
                      }`}
                    />
                  ))}
                </span>
                <span className="tabular-num text-[11px] font-medium text-[var(--sp-text-muted)]">
                  {mergedMeters.length} {tx('meter terhubung', 'meters linked')}
                </span>
              </div>
            </div>
            <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
              {tx('Pilih Gedung & Panel Listrik', 'Select Building & Power Panel')}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--sp-text-muted)]">
              {tx(
                'Bandingkan produksi PLTS dan beban grid antar gedung, lalu klik kartu untuk membuka diagnostik 3-fasa dan kurva historis.',
                'Compare solar generation and grid loads across buildings, then select a card to open 3-phase diagnostics and historical curves.'
              )}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-4 sm:gap-6 shrink-0">
            <div>
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('PLTS Lokal', 'Local Solar')}</div>
              <div className="tabular-num text-lg sm:text-xl font-medium text-[var(--sp-core)]">
                <AnimatedNumber value={totalPltsPower} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
              <div className="text-[10px] text-[var(--sp-text-muted)] tabular-num">
                / {totalPltsCapacity.toFixed(1)} kWp
              </div>
            </div>
            <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Grid U1 & U2', 'Grid U1 & U2')}</div>
              <div className="tabular-num text-lg sm:text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={totalGridPower} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
              <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Suplai Utama', 'Main Supply')}</div>
            </div>
            <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Frekuensi', 'Frequency')}</div>
              <div className="tabular-num text-lg sm:text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={sysFreq} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">Hz</span>
              </div>
              <div className="text-[10px] text-[var(--sp-text-muted)]">50.00 Hz nom</div>
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--sp-border)] pt-4">
          <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
            {(
              [
                { id: 'all', label: `${tx('Semua', 'All')} (${buildingCards.length})` },
                { id: 'plts', label: `${tx('Unit PLTS', 'Solar Units')} (${buildingCards.filter((c) => c.hasPlts).length})` },
                { id: 'grid', label: `${tx('Grid Utama', 'Main Grid')} (${buildingCards.filter((c) => c.hasGrid).length})` },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`min-h-[34px] rounded-full px-4 text-xs font-semibold transition-all ${
                  filter === f.id
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                    : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx('Cari gedung atau kode meter (U1, ADMIN, WS)...', 'Search building or meter code...')}
            className="min-h-[40px] w-full sm:w-72 rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3.5 text-xs text-[var(--sp-text)]"
          />
        </div>
      </div>

      {/* Interactive Cross-Building Comparison Chart */}
      {filteredCards.length > 0 && (
        <section className="sp-liquid-glass rounded-[24px] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx('Perbandingan Beban & Produksi Antar Gedung', 'Cross-Building Load & Generation Comparison')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx('Klik batang gedung mana saja untuk langsung masuk ke halaman detail.', 'Click any building bar to jump directly to its detail page.')}
              </p>
            </div>
            <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
              {(
                [
                  { id: 'power', label: tx('Daya (kW)', 'Power (kW)') },
                  { id: 'effectiveness', label: tx('Efektif / Beban (%)', 'Eff / Load (%)') },
                  { id: 'energy', label: tx('Energi (kWh)', 'Energy (kWh)') },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setChartMode(m.id)}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold transition-all ${
                    chartMode === m.id
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <AnalyticsChart
            option={comparisonOption}
            resetKey={`${chartMode}-${filter}`}
            height={220}
            onPointClick={({ dataIndex }) => {
              if (dataIndex !== undefined && filteredCards[dataIndex]) {
                navigate(`/buildings/${filteredCards[dataIndex].building.slug}`);
              }
            }}
          />
        </section>
      )}

      {/* 6 Interactive Building Cards */}
      {filteredCards.length === 0 ? (
        <div className="sp-liquid-glass rounded-[24px] p-10 text-center text-xs text-[var(--sp-text-muted)]">
          {tx('Tidak ada gedung yang cocok dengan pencarian Anda.', 'No buildings match your search.')}
        </div>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredCards.map((card) => {
            const { building: b, meters, pltsMeter, gridMeter, primaryMeter, isOnline } = card;
            const showGridCapacity = !pltsMeter && Boolean(gridMeter);
            const gaugeVal = showGridCapacity
              ? gridMeter?.live?.i_cap ?? 0
              : pltsMeter?.powerKw ?? gridMeter?.powerKw ?? 0;
            const gaugeMax = showGridCapacity
              ? 100
              : Math.max(pltsMeter?.installedCapacityKwp ?? 25, 10);
            const gaugeUnit = showGridCapacity ? '%' : 'kW';
            const totalEnergyKwh = meters.reduce((sum, m) => sum + m.energyKwh, 0);
            const voltageVal =
              primaryMeter?.code === 'ADMIN'
                ? primaryMeter?.live?.v_rn
                : primaryMeter?.live?.v_lavg;
            const freqVal = primaryMeter?.live?.frq;

            return (
              <Link
                key={b.slug}
                to={`/buildings/${b.slug}`}
                className="group sp-liquid-glass sp-card-hover rounded-[24px] p-4 flex flex-col justify-between gap-4 focus-visible:ring-2 focus-visible:ring-[var(--sp-focus)]"
              >
                {/* Photo Header */}
                <div className="space-y-3">
                  <div className="relative h-36 w-full overflow-hidden rounded-2xl border border-[var(--sp-border)]">
                    {b.imagePath ? (
                      <img
                        src={`/${b.imagePath}`}
                        alt={b.name}
                        width={460}
                        height={144}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                      />
                    ) : (
                      <div className="h-full w-full bg-[var(--sp-surface-2)]" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                    <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-[11px] text-white/85">
                          <span
                            className={`h-[6px] w-[6px] rounded-[1px] ${
                              isOnline ? 'bg-emerald-400' : 'border border-white/60 bg-transparent'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate font-mono">
                            {meters.map((m) => m.code).join(' · ')}
                          </span>
                          {b.pltsCapacityKwp ? <span>· {b.pltsCapacityKwp} kWp</span> : null}
                        </div>
                        <h2 className="text-base font-semibold text-white truncate mt-0.5">
                          {b.name}
                        </h2>
                      </div>
                      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-[#111827] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 shrink-0">
                        <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>

                  {/* Solentra Radial Gauge */}
                  <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
                    <SolentraRadialGauge
                      value={gaugeVal}
                      max={gaugeMax}
                      unit={gaugeUnit}
                      decimals={showGridCapacity ? 1 : 2}
                      sublabel={
                        showGridCapacity
                          ? `${(gridMeter?.powerKw ?? 0).toFixed(2)} kW ${tx('beban grid', 'grid load')}`
                          : `${Math.min(100, (gaugeVal / Math.max(gaugeMax, 1)) * 100).toFixed(1)}% · / ${gaugeMax} kWp`
                      }
                      caption={
                        showGridCapacity
                          ? tx('Kapasitas Grid Terpakai', 'Grid Capacity Used')
                          : tx('Daya Aktif PLTS', 'Solar Active Power')
                      }
                    />
                  </div>

                  {/* Dual Meter Breakdown if building has both Grid + PLTS (e.g. Gedung Engineering) */}
                  {meters.length > 1 && (
                    <div className="grid grid-cols-2 gap-2">
                      {meters.map((m) => (
                        <div
                          key={m.code}
                          className="sp-liquid-glass-subtle rounded-xl px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--sp-text-muted)]">
                              {m.code}
                            </div>
                            <div className="text-[11px] text-[var(--sp-text-muted)] truncate">
                              {m.meterType === 'existing' ? 'Grid' : 'PLTS'}
                            </div>
                          </div>
                          <div className="tabular-num text-xs font-semibold text-[var(--sp-text)] shrink-0">
                            <AnimatedNumber value={m.powerKw} decimals={2} /> kW
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Bottom Micro Telemetry + CTA */}
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                      <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Energi', 'Energy')}</div>
                      <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)] truncate">
                        <AnimatedNumber value={totalEnergyKwh} decimals={0} />
                        <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> kWh</span>
                      </div>
                    </div>
                    <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                      <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Tegangan', 'Volt')}</div>
                      <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={voltageVal} decimals={1} />
                        <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> V</span>
                      </div>
                    </div>
                    <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                      <div className="text-[10px] text-[var(--sp-text-muted)]">Freq</div>
                      <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={freqVal} decimals={2} />
                        <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> Hz</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-[var(--sp-border)] pt-2.5 text-[11px]">
                    <span className="text-[var(--sp-text-muted)]">
                      {meters.length} {tx('panel meter', 'meter panels')}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--sp-core)] group-hover:underline">
                      <span>{tx('Buka Detail & Grafik', 'Open Details & Charts')}</span>
                      <PixelArrowUpRightIcon className="h-3 w-3" />
                    </span>
                  </div>
                </div>
              </Link>
            );
          })}
        </section>
      )}
    </div>
  );
}
