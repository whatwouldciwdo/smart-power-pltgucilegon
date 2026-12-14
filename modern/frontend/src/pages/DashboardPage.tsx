import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MoreHorizontal } from 'lucide-react';
import { apiFetch } from '../api';
import {
  AnimatedNumber,
  useMountProgress,
} from '../components/AnimatedNumber';
import { GaugeChart } from '../components/GaugeChart';
import {
  PixelArrowUpRightIcon,
  PixelCloudSunIcon,
} from '../components/PixelIcons';
import { SolarPlant3DHero } from '../components/SolarPlant3DHero';
import { SolentraRadialGauge } from '../components/SolentraRadialGauge';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { DashboardPayload, MeterCode, MeterSnapshot, MeterWithLive } from '../types';

interface DashboardPageProps {
  dashboard: DashboardPayload;
  liveMeters: Partial<Record<MeterCode, MeterSnapshot>>;
  lastISolarUpdate?: string | null;
  lastFusionUpdate?: string | null;
}

interface ISolarOverviewLite {
  plants: Array<{
    psId: number;
    psName: string;
    onlineStatus?: number | null;
    prRatio?: number | null;
    powerW: number | null;
    yieldTodayWh: number | null;
    yieldTotalWh: number | null;
    ambientTempC: number | null;
    moduleTempC: number | null;
    irradianceWm2: number | null;
  }>;
  devices: Array<{
    psKey: string;
    deviceSn: string;
    deviceName: string;
    deviceModelCode?: string | null;
    deviceType: number;
    devStatus: string | null;
    devFaultStatus: number | null;
    activePowerW: number | null;
    dcPowerW?: number | null;
    yieldTodayWh?: number | null;
    yieldTotalWh?: number | null;
    freqHz?: number | null;
    internalTempC?: number | null;
  }>;
}

interface FusionOverviewLite {
  stations: Array<{
    stationCode: string;
    stationName: string;
    capacityKwp: number | null;
    activePowerKw: number | null;
    dayPowerKwh: number | null;
    monthPowerKwh: number | null;
    totalPowerKwh: number | null;
    realHealthState: number | null;
    reductionTotalCo2: number | null;
  }>;
  devices: Array<{
    devId: string;
    devName: string;
    devTypeId: number;
    activePowerKw: number | null;
    mpptPowerKw: number | null;
    efficiencyPct: number | null;
    freqHz: number | null;
    temperatureC: number | null;
  }>;
}

function MetricCell({
  label,
  value,
  decimals = 1,
  unit,
}: {
  label: string;
  value: number | null | undefined;
  decimals?: number;
  unit?: string;
}) {
  return (
    <div className="sp-liquid-glass-subtle rounded-2xl px-3.5 py-2.5">
      <div className="text-[11px] font-medium text-[var(--sp-text-muted)] truncate">{label}</div>
      <div className="mt-0.5 tabular-num text-sm font-semibold text-[var(--sp-text)]">
        <AnimatedNumber value={value} decimals={decimals} />
        {unit && (
          <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">{unit}</span>
        )}
      </div>
    </div>
  );
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function annularArcPath(
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  startDeg: number,
  endDeg: number
) {
  const sweep = endDeg - startDeg;
  if (sweep <= 0.5) return '';
  const largeArc = sweep > 180 ? 1 : 0;
  const p1 = polarToCartesian(cx, cy, rOut, startDeg);
  const p2 = polarToCartesian(cx, cy, rOut, endDeg);
  const p3 = polarToCartesian(cx, cy, rIn, endDeg);
  const p4 = polarToCartesian(cx, cy, rIn, startDeg);
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOut} ${rOut} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rIn} ${rIn} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function EnergyDonutRing({
  solarRatio,
  ariaLabel,
  isDark,
}: {
  solarRatio: number;
  ariaLabel: string;
  isDark: boolean;
}) {
  const reveal = useMountProgress(1000, 350);
  const usageRatio = Math.min(Math.max(1 - solarRatio, 0.42), 0.68);
  const targetUsageDeg = usageRatio * 360;
  const usageEndDeg = Math.max(2, targetUsageDeg * reveal);
  const solarStartDeg = targetUsageDeg - 2;
  const solarSpan = (360 - solarStartDeg) * reveal;
  const solarEndDeg = solarStartDeg + solarSpan;

  const cx = 100;
  const cy = 100;

  const solarPath = annularArcPath(cx, cy, 56, 74, solarStartDeg, Math.min(359.9, solarEndDeg));
  const usagePath = annularArcPath(cx, cy, 52, 86, 0, Math.min(359.5, usageEndDeg));

  return (
    <svg
      viewBox="0 0 200 200"
      className="w-44 h-44 sm:w-48 sm:h-48 mx-auto overflow-visible"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <linearGradient id="solUsageArcGrad" x1="0.5" y1="0" x2="0.25" y2="1">
          <stop offset="0%" stopColor={isDark ? '#1B1B1F' : '#E4E6FC'} />
          <stop offset="45%" stopColor={isDark ? '#252459' : '#9FA5F2'} />
          <stop offset="82%" stopColor={isDark ? '#3A38C7' : '#4A49D8'} />
          <stop offset="100%" stopColor={isDark ? '#4340F6' : '#2624BA'} />
        </linearGradient>
      </defs>

      {solarPath && <path d={solarPath} fill={isDark ? '#4340F6' : '#0A08A3'} />}

      {usagePath && (
        <path
          d={usagePath}
          fill="url(#solUsageArcGrad)"
          stroke="url(#solUsageArcGrad)"
          strokeWidth="6"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function SolarSplineChart({
  points,
  ariaLabel,
}: {
  points: Array<{ label: string; value: number }>;
  ariaLabel: string;
}) {
  const reveal = useMountProgress(1000, 600);
  const w = 320;
  const h = 112;
  const padX = 12;
  const padY = 18;
  const maxVal = Math.max(...points.map((p) => p.value), 1);

  const coords = points.map((p, idx) => {
    const x = padX + (idx / Math.max(points.length - 1, 1)) * (w - padX * 2);
    const scaledVal = p.value * reveal;
    const y = h - padY - (scaledVal / maxVal) * (h - padY * 2);
    return { ...p, x, y };
  });

  const linePath = coords.reduce((acc, pt, i, arr) => {
    if (i === 0) return `M ${pt.x} ${pt.y}`;
    const prev = arr[i - 1];
    const cx = (prev.x + pt.x) / 2;
    return `${acc} C ${cx} ${prev.y}, ${cx} ${pt.y}, ${pt.x} ${pt.y}`;
  }, '');

  const peak = coords.reduce((best, cur) => (cur.value > best.value ? cur : best), coords[0]);
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h} L ${coords[0].x} ${h} Z`;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[126px] overflow-visible" role="img" aria-label={ariaLabel}>
        <defs>
          <linearGradient id="solSplineFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3B38F2" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#3B38F2" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill="url(#solSplineFill)" />
        <path d={linePath} fill="none" stroke="#3B38F2" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx={peak.x} cy={peak.y} r="4.5" fill="#3B38F2" stroke="#FFFFFF" strokeWidth="2" />
      </svg>

      {/* Peak Callout Pill */}
      <div className="pointer-events-none absolute top-1 right-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] px-2.5 py-1 text-[11px] font-semibold tabular-num text-[var(--sp-text)] shadow-xs">
        <AnimatedNumber value={peak.value} decimals={1} /> kW
      </div>

      {/* X-Axis Labels */}
      <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--sp-text-muted)]">
        {points.map((p) => (
          <span key={p.label} className="truncate">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function DashboardPage({
  dashboard,
  liveMeters,
  lastISolarUpdate,
  lastFusionUpdate,
}: DashboardPageProps) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setMounted(true), 120);
    return () => window.clearTimeout(id);
  }, []);
  const [isolar, setISolar] = useState<ISolarOverviewLite | null>(null);
  const [fusion, setFusion] = useState<FusionOverviewLite | null>(null);
  const [flowRange, setFlowRange] = useState<'Weekly' | 'Monthly' | 'Yearly'>('Weekly');
  const [activeOverviewTile, setActiveOverviewTile] = useState<
    'solar' | 'grid' | 'output' | 'isolar'
  >('solar');

  useEffect(() => {
    let active = true;
    apiFetch<ISolarOverviewLite>('/api/isolar/overview')
      .then((res) => {
        if (active) setISolar(res);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [lastISolarUpdate]);

  useEffect(() => {
    let active = true;
    apiFetch<FusionOverviewLite>('/api/fusionsolar/overview')
      .then((res) => {
        if (active) setFusion(res);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [lastFusionUpdate]);

  const mergedMeters: MeterWithLive[] = dashboard.meters.map((m) => {
    const wsSnap = liveMeters[m.code];
    const snap = wsSnap ?? m.live;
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
  });

  const pltsMeters = mergedMeters.filter((m) => m.meterType === 'plts');
  const existingMeters = mergedMeters.filter((m) => m.meterType === 'existing');

  const totalPltsCapacity = pltsMeters.reduce(
    (sum, m) => sum + (m.installedCapacityKwp ?? 0),
    0
  );
  const totalPltsPower = pltsMeters.reduce((sum, m) => sum + m.powerKw, 0);
  const totalPltsEnergy = pltsMeters.reduce((sum, m) => sum + m.energyKwh, 0);
  const totalGridPower = existingMeters.reduce((sum, m) => sum + m.powerKw, 0);
  const totalGridEnergyKwh = existingMeters.reduce((sum, m) => sum + m.energyKwh, 0);
  const overallEffectiveness =
    totalPltsCapacity > 0 ? (totalPltsPower / totalPltsCapacity) * 100 : 0;

  const plant0 = isolar?.plants?.[0];
  const isolarPlantPowerKw = (plant0?.powerW ?? 0) / 1000;
  const isolarYieldKwh = (plant0?.yieldTodayWh ?? 0) / 1000;
  const isolarYieldTotalMwh = (plant0?.yieldTotalWh ?? 0) / 1000000;

  const fusionStation0 = fusion?.stations?.[0];
  const fusionPowerKw = fusionStation0?.activePowerKw ?? 0;
  const fusionCapacityKwp = fusionStation0?.capacityKwp ?? 36.3;
  const fusionYieldKwh = fusionStation0?.dayPowerKwh ?? 0;
  const fusionYieldMonthMwh = (fusionStation0?.monthPowerKwh ?? 0) / 1000;
  const fusionYieldTotalMwh = (fusionStation0?.totalPowerKwh ?? 0) / 1000;
  const fusionCo2Tons = fusionStation0?.reductionTotalCo2 ?? null;
  const fusionInverters = (fusion?.devices ?? []).filter(
    (d) => d.devTypeId === 1 || d.devTypeId === 38
  );
  const fusionMainInverter = fusionInverters[0] ?? null;
  const fusionMpptPowerKw = fusionInverters.reduce((sum, d) => sum + (d.mpptPowerKw ?? 0), 0);
  const fusionEfficiencySamples = fusionInverters
    .map((d) => d.efficiencyPct)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const fusionAvgEffPct =
    fusionEfficiencySamples.length > 0
      ? fusionEfficiencySamples.reduce((a, b) => a + b, 0) / fusionEfficiencySamples.length
      : fusionStation0?.realHealthState === 3
        ? 98
        : 0;
  const fusionFreqSamples = fusionInverters
    .map((d) => d.freqHz)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const fusionAvgFreqHz =
    fusionFreqSamples.length > 0
      ? fusionFreqSamples.reduce((a, b) => a + b, 0) / fusionFreqSamples.length
      : null;
  const fusionTempSamples = fusionInverters
    .map((d) => d.temperatureC)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const fusionAvgTempC =
    fusionTempSamples.length > 0
      ? fusionTempSamples.reduce((a, b) => a + b, 0) / fusionTempSamples.length
      : null;

  const cloudSolarPowerKw = isolarPlantPowerKw + fusionPowerKw;
  const combinedSolarPowerKw = totalPltsPower + cloudSolarPowerKw;

  const isolarInverters = (isolar?.devices ?? []).filter((d) => d.deviceType === 1);
  const isolarPreferredOrder = [
    'SG20RT|Bdg.AdminNew',
    'SG20RT|WKSP',
    'SG50CX|H2',
    'SG25RT|Outfall',
  ];
  const sortedISolarInverters = [...isolarInverters].sort((a, b) => {
    const ia = isolarPreferredOrder.findIndex((n) =>
      a.deviceName.toLowerCase().includes(n.toLowerCase())
    );
    const ib = isolarPreferredOrder.findIndex((n) =>
      b.deviceName.toLowerCase().includes(n.toLowerCase())
    );
    const ra = ia === -1 ? 99 : ia;
    const rb = ib === -1 ? 99 : ib;
    return ra - rb || a.deviceName.localeCompare(b.deviceName);
  });

  const getInverterMeta = (name: string, model?: string | null) => {
    const upper = `${name} ${model ?? ''}`.toUpperCase();
    if (upper.includes('ADMIN')) {
      return { ratedKw: 20, image: '/img/ADMIN.jpg', location: tx('Gedung Admin Baru', 'New Admin Building') };
    }
    if (upper.includes('WKSP') || upper.includes('WORKSHOP')) {
      return { ratedKw: 20, image: '/img/WS.jpg', location: tx('Gedung Workshop', 'Workshop Building') };
    }
    if (upper.includes('H2') || upper.includes('50CX')) {
      return { ratedKw: 50, image: '/img/pltgu.jpg', location: tx('Gedung H2 Plant', 'H2 Plant Building') };
    }
    if (upper.includes('OUTFALL') || upper.includes('25RT') || upper.includes('25CX')) {
      return { ratedKw: 25, image: '/img/gedung1.jpg', location: tx('Area Outfall', 'Outfall Area') };
    }
    const matchKw = upper.match(/SG(\d+)/);
    return {
      ratedKw: matchKw ? Number(matchKw[1]) : 25,
      image: '/img/pltgu.jpg',
      location: 'PLTGU Cilegon',
    };
  };

  const getInverterStatusMeta = (devStatus: string | null, faultStatus: number | null) => {
    if (String(devStatus ?? '') === '0') {
      return {
        label: tx('Offline', 'Offline'),
        textCls: 'text-[var(--sp-text-muted)]',
        squareCls: 'border border-[var(--sp-border-strong)] bg-transparent',
        barCls: 'bg-transparent border border-[var(--sp-border-strong)]/70',
        isOffline: true,
        isFault: false,
      };
    }
    if (faultStatus === 1) {
      return {
        label: tx('Gangguan', 'Fault'),
        textCls: 'text-[var(--sp-err-text)] font-semibold',
        squareCls: 'bg-red-500',
        barCls: 'bg-red-500',
        isOffline: false,
        isFault: true,
      };
    }
    if (faultStatus === 2) {
      return {
        label: tx('Alarm', 'Alarm'),
        textCls: 'text-amber-600 dark:text-amber-400 font-semibold',
        squareCls: 'bg-amber-500',
        barCls: 'bg-amber-500',
        isOffline: false,
        isFault: false,
      };
    }
    return {
      label: tx('Aktif', 'Online'),
      textCls: 'text-[var(--sp-text-muted)]',
      squareCls: 'bg-emerald-500',
      barCls: 'bg-[#3B38F2]',
      isOffline: false,
      isFault: false,
    };
  };

  const isolarOnlineCount = sortedISolarInverters.filter(
    (inv) => String(inv.devStatus ?? '') !== '0'
  ).length;

  const u1 = existingMeters.find((m) => m.code === 'U1');
  const u2 = existingMeters.find((m) => m.code === 'U2');
  const adminPf = mergedMeters.find((m) => m.code === 'ADMIN')?.live?.pf;
  const sysFreq = dashboard.summary.systemFrequencyHz;

  const gridEfficiencyPct =
    adminPf && adminPf > 0.5 && adminPf <= 1
      ? adminPf * 100
      : sysFreq
        ? Math.max(90, Math.min(99.9, 100 - Math.abs(50 - sysFreq) * 4))
        : 92.4;

  const ambientTempC =
    plant0?.ambientTempC ?? plant0?.moduleTempC ?? u1?.live?.tamb1 ?? u2?.live?.tamb1 ?? 28;

  const capSamples = existingMeters
    .map((m) => m.live?.i_cap)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const usedCapAvg =
    capSamples.length > 0 ? capSamples.reduce((a, b) => a + b, 0) / capSamples.length : 12;
  const availableCapPct = Math.max(5, Math.min(100, 100 - usedCapAvg));

  const rangeFactor = flowRange === 'Weekly' ? 7 : flowRange === 'Monthly' ? 30 : 365;
  const flowSolarKwh = Math.max(isolarYieldKwh || totalPltsPower * 4, 0.1) * rangeFactor;
  const flowGridKwh = Math.max(totalGridPower * 4, 0.1) * rangeFactor;
  const solarShare = flowSolarKwh / (flowSolarKwh + flowGridKwh);

  const carbonTons = Math.max(
    isolarYieldTotalMwh * 0.7,
    ((totalPltsEnergy + isolarYieldKwh) * 0.7) / 1000
  );

  const splinePoints = [
    ...pltsMeters.map((m) => ({
      label: m.code.slice(0, 4),
      value: Number(m.powerKw.toFixed(2)),
    })),
    { label: 'ISOL', value: Number(isolarPlantPowerKw.toFixed(2)) },
    { label: 'FUSN', value: Number(fusionPowerKw.toFixed(2)) },
  ];

  const maxOverviewKw = Math.max(combinedSolarPowerKw, totalGridPower, 1);
  const facilityBarPct = Math.min(100, Math.round((combinedSolarPowerKw / maxOverviewKw) * 100));
  const solarBarPct = Math.min(100, Math.round((totalPltsPower / maxOverviewKw) * 100));
  const gridBarPct = Math.min(100, Math.round((totalGridPower / maxOverviewKw) * 100));

  const buildingById = new Map(dashboard.buildings.map((b) => [b.id, b]));

  const overviewTiles = [
    {
      id: 'solar' as const,
      value: totalPltsPower,
      label: tx('Solar Lokal', 'Local Solar'),
    },
    {
      id: 'grid' as const,
      value: totalGridPower,
      label: tx('Jaringan Grid', 'Grid'),
    },
    {
      id: 'output' as const,
      value: combinedSolarPowerKw,
      label: tx('Total Keluaran', 'Total Output'),
    },
    {
      id: 'isolar' as const,
      value: cloudSolarPowerKw,
      label: tx('Cloud PLTS', 'Cloud Solar'),
    },
  ];

  const prodBarPct = mounted ? Math.min(Math.max(overallEffectiveness, 18), 96) : 0;
  const consBarPct = mounted ? Math.min(Math.max(usedCapAvg, 22), 96) : 0;
  const semiArcDash = mounted ? (availableCapPct / 100) * 82 : 0;

  return (
    <div className="space-y-8">
      {/* SOLENTRA 3-COLUMN BENTO DASHBOARD */}
      <section
        aria-label={tx('Ringkasan energi dan pembangkit SmartPower', 'SmartPower energy and plant summary')}
        className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch"
      >
        {/* LEFT COLUMN (5 cols): Dark Blue 3D Hero + Energy Flow Summary */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <SolarPlant3DHero
            meters={mergedMeters}
            buildings={dashboard.buildings}
            isolarPowerKw={isolarPlantPowerKw}
            combinedSolarPowerKw={combinedSolarPowerKw}
            totalGridPowerKw={totalGridPower}
            systemFreqHz={sysFreq}
            efficiencyPct={gridEfficiencyPct}
          />

          <article className="sp-liquid-glass rounded-[24px] p-5 flex-1 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium text-[var(--sp-text)]">
                {tx('Ringkasan Aliran Energi', 'Energy Flow Summary')}
              </h2>
              <Link
                to="/history"
                aria-label={tx('Lihat laporan aliran energi lengkap', 'View full energy flow report')}
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--sp-text-muted)] hover:bg-[var(--sp-surface-2)] hover:text-[var(--sp-text)]"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>

            {/* Range Pill Selector: Weekly | Monthly | Yearly */}
            <div className="inline-flex self-start rounded-full bg-[var(--sp-surface-2)] p-1.5">
              {(
                [
                  { id: 'Weekly', label: tx('Mingguan', 'Weekly') },
                  { id: 'Monthly', label: tx('Bulanan', 'Monthly') },
                  { id: 'Yearly', label: tx('Tahunan', 'Yearly') },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setFlowRange(r.id)}
                  className={`min-h-[32px] rounded-full px-4 text-xs transition-all ${flowRange === r.id
                    ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] font-medium shadow-xs'
                    : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                    }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {/* Stepped Two-Arc Donut flanked by bottom-left & bottom-right readouts */}
            <div className="relative pt-2 pb-1">
              <EnergyDonutRing
                solarRatio={solarShare}
                isDark={theme === 'dark'}
                ariaLabel={tx('Rasio aliran energi Surya terhadap Grid', 'Solar vs Grid energy flow ratio')}
              />

              <div className="grid grid-cols-2 gap-4 items-end -mt-6 sm:-mt-8 relative z-10">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[var(--sp-text-muted)]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#0A08A3] dark:bg-[#3B38F2]"
                      aria-hidden="true"
                    />
                    <span>{tx('Produksi Surya', 'Solar Generated')}</span>
                  </div>
                  <div className="mt-1 tabular-num text-[28px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-none">
                    <AnimatedNumber
                      value={flowSolarKwh >= 1000 ? flowSolarKwh / 1000 : flowSolarKwh}
                      decimals={1}
                    />
                    <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">
                      {flowSolarKwh >= 1000 ? 'MWh' : 'kWh'}
                    </span>
                  </div>
                </div>

                <div className="text-right">
                  <div className="flex items-center justify-end gap-2 text-xs text-[var(--sp-text-muted)]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[linear-gradient(180deg,#2624BA_0%,#D9DCFA_100%)]"
                      aria-hidden="true"
                    />
                    <span>{tx('Pemakaian Energi', 'Energy Usage')}</span>
                  </div>
                  <div className="mt-1 tabular-num text-[28px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-none">
                    <AnimatedNumber
                      value={flowGridKwh >= 1000 ? flowGridKwh / 1000 : flowGridKwh}
                      decimals={1}
                    />
                    <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">
                      {flowGridKwh >= 1000 ? 'MWh' : 'kWh'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>

        {/* MIDDLE COLUMN (3 cols): Weather + Site Energy Overview + Production + Consumption */}
        <div className="lg:col-span-3 flex flex-col gap-4">
          {/* Weather / Plant Condition */}
          <article className="sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-3">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Cuaca Hari Ini', 'Weather Today')}
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="tabular-num text-[38px] font-normal tracking-tight text-[var(--sp-text)] leading-none">
                <AnimatedNumber value={ambientTempC} decimals={0} />°C
              </div>
              <div className="sp-liquid-glass-subtle flex h-12 w-12 items-center justify-center rounded-2xl">
                <PixelCloudSunIcon className="h-7 w-7" />
              </div>
            </div>
            <div className="text-[11px] text-[var(--sp-text-muted)] tabular-num">
              {tx('Frekuensi', 'Freq')} <AnimatedNumber value={sysFreq} decimals={2} /> Hz ·{' '}
              {tx('Operasi Normal', 'Normal Operation')}
            </div>
          </article>

          {/* Site Energy Overview */}
          <article className="sp-liquid-glass rounded-[24px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium text-[var(--sp-text-muted)]">
                {tx('Ringkasan Energi Situs', 'Site Energy Overview')}
              </h2>
              <Link
                to="/isolarcloud"
                aria-label={tx('Buka iSolarCloud', 'Open iSolarCloud')}
                className="text-[var(--sp-text-muted)] hover:text-[var(--sp-core)]"
              >
                <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline gap-2">
                <span className="tabular-num text-[28px] font-normal text-[var(--sp-text)] leading-none">
                  <AnimatedNumber value={combinedSolarPowerKw} decimals={2} />
                </span>
                <span className="text-xs text-[var(--sp-text-muted)]">
                  {tx('Produksi (kW)', 'Production (kW)')}
                </span>
              </div>
              <div className="flex items-baseline gap-2">
                <span className="tabular-num text-[28px] font-normal text-[var(--sp-text)] leading-none">
                  <AnimatedNumber value={totalGridPower} decimals={2} />
                </span>
                <span className="text-xs text-[var(--sp-text-muted)]">
                  {tx('Konsumsi (kW)', 'Consumption (kW)')}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 pt-1 text-xs">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[var(--sp-text-muted)]">
                    {tx('ke Fasilitas', 'to Facility')}
                  </span>
                  <span className="tabular-num font-medium text-[var(--sp-text)]">
                    <AnimatedNumber value={combinedSolarPowerKw} decimals={2} /> kW
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-[var(--sp-border)] overflow-hidden">
                  <div
                    className="h-full bg-[#3B38F2] rounded-full"
                    style={{
                      width: `${mounted ? Math.max(facilityBarPct, 12) : 0}%`,
                      transition: 'width 900ms cubic-bezier(0.22,1,0.36,1) 400ms',
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[var(--sp-text-muted)]">
                    {tx('Solar Lokal', 'Local Solar')}
                  </span>
                  <span className="tabular-num font-medium text-[var(--sp-text)]">
                    <AnimatedNumber value={totalPltsPower} decimals={2} /> kW
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-[var(--sp-border)] overflow-hidden">
                  <div
                    className="h-full bg-[#6366F1] rounded-full"
                    style={{
                      width: `${mounted ? Math.max(solarBarPct, 10) : 0}%`,
                      transition: 'width 900ms cubic-bezier(0.22,1,0.36,1) 500ms',
                    }}
                  />
                </div>
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-[var(--sp-text-muted)]">
                    {tx('Jaringan (U1+U2)', 'Grid (U1+U2)')}
                  </span>
                  <span className="tabular-num font-medium text-[var(--sp-text)]">
                    <AnimatedNumber value={totalGridPower} decimals={2} /> kW
                  </span>
                </div>
                <div className="h-1 w-full rounded-full bg-[var(--sp-border)] overflow-hidden">
                  <div
                    className="h-full bg-[#818CF8] rounded-full"
                    style={{
                      width: `${mounted ? Math.max(gridBarPct, 10) : 0}%`,
                      transition: 'width 900ms cubic-bezier(0.22,1,0.36,1) 600ms',
                    }}
                  />
                </div>
              </div>
            </div>
          </article>

          {/* Production Slider Card */}
          <article className="sp-liquid-glass rounded-[24px] p-5 space-y-3">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Produksi', 'Production')}
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="tabular-num text-[26px] font-normal text-[var(--sp-text)] leading-none">
                <AnimatedNumber
                  value={isolarYieldKwh > 0 ? isolarYieldKwh : totalPltsEnergy}
                  decimals={1}
                />
                <span className="ml-1 text-xs text-[var(--sp-text-muted)]">kWh</span>
              </div>
              <span className="text-[11px] tabular-num text-[var(--sp-text-muted)]">
                {tx('Surya:', 'Solar:')} <AnimatedNumber value={totalPltsPower} decimals={1} /> kW
              </span>
            </div>
            <div className="relative h-1.5 w-full rounded-full bg-[var(--sp-border)]">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,#2624BA_0%,#6366F1_100%)]"
                style={{
                  width: `${prodBarPct}%`,
                  transition: 'width 1000ms cubic-bezier(0.22,1,0.36,1) 700ms',
                }}
              />
              <span
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex h-4 w-4 items-center justify-center rounded-full bg-[linear-gradient(180deg,#2624BA_0%,#7C80F2_58%,#D9DCFA_100%)] shadow-[0_2px_6px_rgba(38,36,186,0.35)]"
                style={{
                  left: `${prodBarPct}%`,
                  transition: 'left 1000ms cubic-bezier(0.22,1,0.36,1) 700ms',
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
              </span>
            </div>
            <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Normal', 'Normal')}</div>
          </article>

          {/* Consumption Slider Card */}
          <article className="sp-liquid-glass rounded-[24px] p-5 flex-1 flex flex-col justify-between gap-3">
            <div className="text-xs font-medium text-[var(--sp-text-muted)]">
              {tx('Konsumsi', 'Consumption')}
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div className="tabular-num text-[26px] font-normal text-[var(--sp-text)] leading-none">
                <AnimatedNumber
                  value={totalGridEnergyKwh >= 1000 ? totalGridEnergyKwh / 1000 : totalGridEnergyKwh}
                  decimals={1}
                />
                <span className="ml-1 text-xs text-[var(--sp-text-muted)]">
                  {totalGridEnergyKwh >= 1000 ? 'MWh' : 'kWh'}
                </span>
              </div>
              <div className="text-right text-[11px] tabular-num text-[var(--sp-text-muted)] leading-tight">
                <div>
                  U1: <AnimatedNumber value={u1?.powerKw} decimals={1} /> kW
                </div>
                <div>
                  U2: <AnimatedNumber value={u2?.powerKw} decimals={1} /> kW
                </div>
              </div>
            </div>
            <div className="relative h-1.5 w-full rounded-full bg-[var(--sp-border)]">
              <div
                className="h-full rounded-full bg-[linear-gradient(90deg,#2624BA_0%,#6366F1_100%)]"
                style={{
                  width: `${consBarPct}%`,
                  transition: 'width 1000ms cubic-bezier(0.22,1,0.36,1) 850ms',
                }}
              />
              <span
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 flex h-4 w-4 items-center justify-center rounded-full bg-[linear-gradient(180deg,#2624BA_0%,#7C80F2_58%,#D9DCFA_100%)] shadow-[0_2px_6px_rgba(38,36,186,0.35)]"
                style={{
                  left: `${consBarPct}%`,
                  transition: 'left 1000ms cubic-bezier(0.22,1,0.36,1) 850ms',
                }}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-white" />
              </span>
            </div>
          </article>
        </div>

        {/* RIGHT COLUMN (4 cols): Solar Insights Area Chart + Energy Overview 2x2 */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          {/* Solar Insights Card */}
          <article className="sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-medium text-[var(--sp-text)]">
                {tx('Wawasan Surya', 'Solar Insights')}
              </h2>
              <Link
                to="/history"
                aria-label={tx('Lihat analitik surya', 'View solar analytics')}
                className="text-[var(--sp-text-muted)] hover:text-[var(--sp-core)]"
              >
                <PixelArrowUpRightIcon className="h-4 w-4" />
              </Link>
            </div>

            <SolarSplineChart
              points={splinePoints}
              ariaLabel={tx('Kurva produksi unit PLTS', 'Solar unit production curve')}
            />

            <div className="grid grid-cols-3 gap-2 border-t border-[var(--sp-border)] pt-3">
              <div>
                <div className="tabular-num text-lg font-normal text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={totalPltsCapacity} decimals={1} />
                  <span className="ml-0.5 text-[11px] text-[var(--sp-text-muted)]">kWp</span>
                </div>
                <div className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
                  {tx('Kapasitas Puncak', 'Peak Capacity')}
                </div>
              </div>
              <div>
                <div className="tabular-num text-lg font-normal text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={carbonTons} decimals={1} />
                  <span className="ml-0.5 text-[11px] text-[var(--sp-text-muted)]">
                    {tx('Ton', 'Tons')}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
                  {tx('Reduksi Karbon', 'Carbon Offset')}
                </div>
              </div>
              <div className="text-right">
                <div className="tabular-num text-lg font-normal text-[var(--sp-core)] leading-tight">
                  +<AnimatedNumber value={overallEffectiveness} decimals={1} />%
                </div>
                <div className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
                  {tx('Efisiensi', 'Efficiency')}
                </div>
              </div>
            </div>
          </article>

          {/* Energy Overview 2x2 Card with Interactive Cobalt Gradient Hover */}
          <article className="sp-liquid-glass rounded-[24px] p-5 flex-1 flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--sp-text)]">
                  {tx('Ringkasan Energi', 'Energy Overview')}
                </h2>
                <p className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
                  {tx('Sinkronisasi langsung WebSocket & iSolarCloud', 'Live WebSocket & iSolarCloud sync')}
                </p>
              </div>
              {/* Mini Semi-Arc Gauge */}
              <div className="relative w-16 h-9 flex items-end justify-center">
                <svg viewBox="0 0 64 36" className="w-16 h-9 absolute inset-0" aria-hidden="true">
                  <path
                    d="M 6 32 A 26 26 0 0 1 58 32"
                    fill="none"
                    stroke="currentColor"
                    className="text-[var(--sp-border)]"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M 6 32 A 26 26 0 0 1 58 32"
                    fill="none"
                    stroke="#3B38F2"
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeDasharray={`${semiArcDash} 82`}
                    style={{
                      transition: 'stroke-dasharray 1000ms cubic-bezier(0.22,1,0.36,1) 900ms',
                    }}
                  />
                </svg>
                <span className="tabular-num text-xs font-semibold text-[var(--sp-text)] leading-none">
                  <AnimatedNumber value={availableCapPct} decimals={0} />%
                </span>
              </div>
            </div>

            {/* 2x2 Interactive Gradient Hover Tiles */}
            <div
              className="grid grid-cols-2 gap-3"
              onMouseLeave={() => setActiveOverviewTile('solar')}
            >
              {overviewTiles.map((tile) => {
                const isActive = activeOverviewTile === tile.id;
                return (
                  <div
                    key={tile.id}
                    tabIndex={0}
                    onMouseEnter={() => setActiveOverviewTile(tile.id)}
                    onFocus={() => setActiveOverviewTile(tile.id)}
                    className={`rounded-2xl p-4 flex flex-col justify-between min-h-[104px] cursor-pointer ${isActive
                      ? 'sp-cobalt-tile text-white'
                      : 'sp-liquid-glass-subtle text-[var(--sp-text)]'
                      }`}
                  >
                    <div className="tabular-num text-[26px] font-normal tracking-tight leading-none">
                      <AnimatedNumber value={tile.value} decimals={2} />
                      <span
                        className={`ml-1 text-xs ${isActive ? 'text-white/85' : 'text-[var(--sp-text-muted)]'
                          }`}
                      >
                        kW
                      </span>
                    </div>
                    <div
                      className={`text-xs font-medium ${isActive ? 'text-white/95' : 'text-[var(--sp-text-muted)]'
                        }`}
                    >
                      {tile.label}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="space-y-3">
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx('Keluaran saat ini terukur sebesar ', 'Current output measured at ')}
                <strong className="tabular-num text-[var(--sp-text)]">
                  <AnimatedNumber value={combinedSolarPowerKw} decimals={2} /> kW
                </strong>
                {tx(', pembangkitan stabil.', ', stable generation.')}
              </p>
              <a
                href="#telemetry-detail"
                className="sp-cobalt-btn flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold"
              >
                <span>{tx('Lihat Detail 7 Meter & Gauge', 'View 7 Meters & Gauges')}</span>
                <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
              </a>
            </div>
          </article>
        </div>
      </section>

      {/* BELOW THE FOLD: REAL TELEMETRY DETAIL TABLES & GAUGES */}
      <section id="telemetry-detail" aria-labelledby="heading-plts-units" className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 sp-liquid-glass sp-card-hover rounded-[24px] overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--sp-border)] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="heading-plts-units" className="text-base font-medium text-[var(--sp-text)]">
                {tx('Kontribusi 5 Unit PLTS Gedung', '5 Building Solar Unit Contributions')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {tx('Total terpasang', 'Total installed')}{' '}
                <AnimatedNumber value={totalPltsCapacity} decimals={1} /> kWp,{' '}
                {tx('klik lokasi untuk rincian panel.', 'click a location for panel details.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/isolarcloud"
                className="sp-liquid-glass-subtle inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-[var(--sp-text)] hover:opacity-90"
              >
                <PixelCloudSunIcon className="h-4 w-4" />
                iSolarCloud (<AnimatedNumber value={isolarPlantPowerKw} decimals={2} /> kW)
              </Link>
              <Link
                to="/fusionsolar"
                className="sp-liquid-glass-subtle inline-flex min-h-[38px] items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-[var(--sp-text)] hover:opacity-90"
              >
                <PixelCloudSunIcon className="h-4 w-4" />
                FusionSolar (<AnimatedNumber value={fusionPowerKw} decimals={2} /> kW)
              </Link>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
                <tr>
                  <th className="px-6 py-3 font-semibold">{tx('Lokasi Gedung', 'Building Location')}</th>
                  <th className="px-4 py-3 text-right font-semibold">{tx('Kapasitas', 'Capacity')}</th>
                  <th className="px-4 py-3 text-right font-semibold">{tx('Daya Aktif', 'Active Power')}</th>
                  <th className="px-6 py-3 text-right font-semibold">{tx('Efektif', 'Effective')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sp-border)]">
                {pltsMeters.map((m) => {
                  const b = buildingById.get(m.buildingId);
                  return (
                    <tr key={m.code} className="hover:bg-[var(--sp-surface-2)]">
                      <td className="px-6 py-3 font-medium text-[var(--sp-text)]">
                        {b ? (
                          <Link to={`/buildings/${b.slug}`} className="inline-flex items-center gap-3 hover:underline">
                            {b.imagePath && (
                              <img
                                src={`/${b.imagePath}`}
                                alt={`Lokasi PLTS ${b.name}`}
                                width={44}
                                height={30}
                                loading="lazy"
                                className="h-[30px] w-[44px] rounded-lg object-cover border border-[var(--sp-border)] shrink-0"
                              />
                            )}
                            <span>{b.name}</span>
                          </Link>
                        ) : (
                          m.code
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-num text-[var(--sp-text-muted)]">
                        <AnimatedNumber value={m.installedCapacityKwp} decimals={1} /> kWp
                      </td>
                      <td className="px-4 py-3 text-right tabular-num font-semibold text-[var(--sp-text)]">
                        <AnimatedNumber value={m.powerKw} decimals={2} /> kW
                      </td>
                      <td className="px-6 py-3 text-right tabular-num font-semibold text-[var(--sp-core)]">
                        <AnimatedNumber value={m.effectivenessPct} decimals={1} />%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* 2 Grid Meters Summary Card */}
        <div className="lg:col-span-4 sp-liquid-glass sp-card-hover rounded-[24px] p-6 flex flex-col justify-between gap-4">
          <div>
            <h2 className="text-base font-medium text-[var(--sp-text)]">
              {tx('Ringkasan Beban Grid (U1 & U2)', 'Grid Load Summary (U1 & U2)')}
            </h2>
            <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
              {tx(
                'Panel suplai utama Gedung Engineering dan Gedung Gasena.',
                'Main supply panels for Engineering and Gasena buildings.'
              )}
            </p>
          </div>
          <div className="space-y-3">
            {existingMeters.map((m) => {
              const b = buildingById.get(m.buildingId);
              return (
                <Link
                  key={m.code}
                  to={b ? `/buildings/${b.slug}` : '#'}
                  className="sp-liquid-glass-subtle flex items-center gap-3.5 rounded-2xl p-3.5 hover:border-[var(--sp-core)] transition-colors"
                >
                  {b?.imagePath && (
                    <img
                      src={`/${b.imagePath}`}
                      alt={`Foto ${b.name}`}
                      width={64}
                      height={48}
                      loading="lazy"
                      className="h-12 w-16 rounded-xl object-cover border border-[var(--sp-border)] shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--sp-text)] truncate">
                        {b?.name ?? m.name}
                      </span>
                      <span className="rounded-full bg-[var(--sp-core-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--sp-core-soft-text)] shrink-0">
                        {m.code}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between">
                      <span className="tabular-num text-xl font-normal text-[var(--sp-text)]">
                        <AnimatedNumber value={m.powerKw} decimals={2} />{' '}
                        <span className="text-xs text-[var(--sp-text-muted)]">kW</span>
                      </span>
                      <span className="tabular-num text-xs font-medium text-[var(--sp-text-muted)]">
                        {tx('Beban', 'Load')} <AnimatedNumber value={m.live?.i_cap} decimals={1} />%
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* SOLENTRA REDESIGNED: 4 SUNGROW ISOLARCLOUD INVERTERS (1 ROW x 4 COL) */}
      <section aria-labelledby="heading-isolar-gauge" className="space-y-4">
        {/* Unified Plant Header Strip — Clean Editorial Overline + 4-Segment Hardware Status Bar */}
        <div className="sp-liquid-glass rounded-[24px] px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
                <PixelCloudSunIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                Sungrow iSolarCloud
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <div
                className="inline-flex items-center gap-2"
                title={tx('Status 4 unit inverter Sungrow', 'Status of 4 Sungrow inverter units')}
              >
                <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
                  {sortedISolarInverters.map((inv) => {
                    const st = getInverterStatusMeta(inv.devStatus, inv.devFaultStatus);
                    return (
                      <span
                        key={inv.psKey}
                        className={`h-3 w-[5px] rounded-[1px] ${st.barCls}`}
                      />
                    );
                  })}
                </span>
                <span className="tabular-num text-[11px] font-medium text-[var(--sp-text-muted)]">
                  <strong className="font-semibold text-[var(--sp-text)]">{isolarOnlineCount}</strong>
                  /{sortedISolarInverters.length || 4} {tx('unit aktif', 'units live')}
                </span>
              </div>
            </div>
            <h2 id="heading-isolar-gauge" className="text-base sm:text-lg font-medium tracking-tight text-[var(--sp-text)] truncate">
              {plant0?.psName ?? 'PLTGU CILEGON HYDROGEN PLANT'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <div className="grid grid-cols-3 gap-4 sm:gap-6">
              <div>
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Total Plant', 'Plant Total')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-core)] leading-tight">
                  <AnimatedNumber value={isolarPlantPowerKw} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
                </div>
              </div>
              <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-6">
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Hari Ini', 'Today')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={isolarYieldKwh} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kWh</span>
                </div>
              </div>
              <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-6">
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Kumulatif', 'Total')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={isolarYieldTotalMwh} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
                </div>
              </div>
            </div>

            <Link
              to="/isolarcloud"
              className="sp-cobalt-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold shrink-0"
            >
              <span>{tx('Buka Modul', 'Open Module')}</span>
              <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* 4 Compact Solentra Inverter Cards in 1 Clean Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {sortedISolarInverters.map((inv) => {
            const meta = getInverterMeta(inv.deviceName, inv.deviceModelCode);
            const st = getInverterStatusMeta(inv.devStatus, inv.devFaultStatus);
            const isOffline = st.isOffline;
            const isFault = st.isFault;
            const acKw = !isOffline && inv.activePowerW != null ? inv.activePowerW / 1000 : 0;
            const dcKw = !isOffline && inv.dcPowerW != null ? inv.dcPowerW / 1000 : null;
            const todayKwh = !isOffline && inv.yieldTodayWh != null ? inv.yieldTodayWh / 1000 : 0;
            const totalMwh = inv.yieldTotalWh != null ? inv.yieldTotalWh / 1000000 : null;
            const loadPct = meta.ratedKw > 0 ? Math.min(100, (acKw / meta.ratedKw) * 100) : 0;
            const todayMax = Math.max(meta.ratedKw * 4, Math.ceil((todayKwh + 10) / 20) * 20);
            const todayBarPct = mounted && !isOffline ? Math.min(100, Math.max(todayKwh > 0 ? 6 : 0, (todayKwh / todayMax) * 100)) : 0;

            return (
              <article
                key={inv.psKey}
                className={`group sp-liquid-glass rounded-[24px] p-4 flex flex-col justify-between gap-3.5 ${
                  isOffline ? 'opacity-80' : ''
                } ${isFault ? 'ring-1 ring-red-500/40' : ''}`}
              >
                {/* Compact Identity Header with Pixel-Square Status Readout (No Pill Badge) */}
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={meta.image}
                      alt={`${inv.deviceName} ${meta.location}`}
                      width={40}
                      height={40}
                      loading="lazy"
                      className={`h-10 w-10 rounded-xl object-cover border border-[var(--sp-border)] shrink-0 ${
                        isOffline ? 'grayscale opacity-70' : ''
                      }`}
                    />
                    <div className="min-w-0">
                      <h3 className="text-[13px] font-semibold text-[var(--sp-text)] truncate leading-snug" title={inv.deviceName}>
                        {inv.deviceName}
                      </h3>
                      <p className="text-[11px] text-[var(--sp-text-muted)] truncate">
                        {inv.deviceModelCode ?? 'Sungrow'} · {meta.location}
                      </p>
                    </div>
                  </div>
                  <div className={`inline-flex items-center gap-1.5 pt-0.5 text-[11px] font-medium shrink-0 ${st.textCls}`}>
                    <span className={`h-[6px] w-[6px] rounded-[1px] ${st.squareCls}`} aria-hidden="true" />
                    <span>{st.label}</span>
                  </div>
                </div>

                {/* Solentra Semi-Arc Power Gauge */}
                <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
                  <SolentraRadialGauge
                    value={isOffline ? null : acKw}
                    max={meta.ratedKw}
                    unit="kW"
                    decimals={2}
                    muted={isOffline}
                    tone={isFault ? 'rose' : 'cobalt'}
                    sublabel={
                      isOffline
                        ? tx('Inverter Offline', 'Inverter Offline')
                        : `${loadPct.toFixed(1)}% · / ${meta.ratedKw} kW`
                    }
                    caption={tx('Daya Aktif AC', 'AC Active Power')}
                  />
                </div>

                {/* Today Yield Progress Bar */}
                <div className="space-y-1.5 px-0.5">
                  <div className="flex items-baseline justify-between text-[11px]">
                    <span className="text-[var(--sp-text-muted)]">{tx('Hasil Hari Ini', 'Today Yield')}</span>
                    <span className="tabular-num font-semibold text-[var(--sp-text)]">
                      {isOffline ? '--' : <AnimatedNumber value={todayKwh} decimals={2} />}{' '}
                      <span className="font-normal text-[var(--sp-text-muted)]">kWh</span>
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--sp-border)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#2D2AE6] via-[#4C49F5] to-[#818CF8]"
                      style={{
                        width: `${todayBarPct}%`,
                        transition: 'width 900ms cubic-bezier(0.22,1,0.36,1) 250ms',
                      }}
                    />
                  </div>
                </div>

                {/* Micro 3-Col Electrical Telemetry */}
                <div className="grid grid-cols-3 gap-1.5">
                  <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                    <div className="text-[10px] text-[var(--sp-text-muted)]">DC</div>
                    <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                      <AnimatedNumber value={dcKw} decimals={1} />
                      <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> kW</span>
                    </div>
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                    <div className="text-[10px] text-[var(--sp-text-muted)]">Freq</div>
                    <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                      <AnimatedNumber value={isOffline ? null : inv.freqHz} decimals={2} />
                      <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> Hz</span>
                    </div>
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-xl px-2 py-2 text-center">
                    <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Suhu', 'Temp')}</div>
                    <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                      <AnimatedNumber value={isOffline ? null : inv.internalTempC} decimals={1} />
                      <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> °C</span>
                    </div>
                  </div>
                </div>

                {/* Card Footer: Cumulative Yield & Detail Link */}
                <div className="flex items-center justify-between border-t border-[var(--sp-border)] pt-2.5 text-[11px]">
                  <span className="tabular-num text-[var(--sp-text-muted)] truncate">
                    {tx('Total:', 'Total:')}{' '}
                    <strong className="font-semibold text-[var(--sp-text)]">
                      <AnimatedNumber value={totalMwh} decimals={2} /> MWh
                    </strong>
                  </span>
                  <Link
                    to={`/isolarcloud?device=${encodeURIComponent(inv.psKey)}`}
                    className="inline-flex items-center gap-1 font-semibold text-[var(--sp-core)] hover:underline shrink-0"
                  >
                    <span>{tx('Rincian', 'Details')}</span>
                    <PixelArrowUpRightIcon className="h-3 w-3" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* SOLENTRA REDESIGNED: HUAWEI FUSIONSOLAR SECTION (UNIFIED STYLE) */}
      <section aria-labelledby="heading-fusionsolar-gauge" className="space-y-4">
        {/* Unified Huawei Header Strip — Editorial Overline + Pixel-Square Status */}
        <div className="sp-liquid-glass rounded-[24px] px-5 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
                <PixelCloudSunIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                Huawei FusionSolar
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="tabular-num text-[11px] font-medium text-[var(--sp-text-muted)]">
                {fusionCapacityKwp.toFixed(1)} kWp
              </span>
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
                  fusionStation0?.realHealthState === 2
                    ? 'text-[var(--sp-err-text)] font-semibold'
                    : 'text-[var(--sp-text-muted)]'
                }`}
              >
                <span
                  className={`h-[6px] w-[6px] rounded-[1px] ${
                    fusionStation0?.realHealthState === 3
                      ? 'bg-emerald-500'
                      : fusionStation0?.realHealthState === 2
                        ? 'bg-red-500'
                        : 'border border-[var(--sp-border-strong)] bg-transparent'
                  }`}
                  aria-hidden="true"
                />
                {fusionStation0?.realHealthState === 3
                  ? tx('Aktif', 'Online')
                  : fusionStation0?.realHealthState === 2
                    ? tx('Gangguan', 'Fault')
                    : fusionStation0
                      ? tx('Terpantau', 'Monitored')
                      : tx('Menunggu Sync', 'Awaiting Sync')}
              </span>
            </div>
            <h2 id="heading-fusionsolar-gauge" className="text-base sm:text-lg font-medium tracking-tight text-[var(--sp-text)] truncate">
              {fusionStation0?.stationName ?? 'pltgucilegon'}
              {fusionMainInverter ? (
                <span className="ml-2 text-xs font-normal text-[var(--sp-text-muted)]">
                  · {fusionMainInverter.devName}
                </span>
              ) : null}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-4 sm:gap-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-5">
              <div>
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Total Plant', 'Plant Total')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-core)] leading-tight">
                  <AnimatedNumber value={fusionPowerKw} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
                </div>
              </div>
              <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-5">
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Hari Ini', 'Today')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={fusionYieldKwh} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kWh</span>
                </div>
              </div>
              <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Bulan Ini', 'Month')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={fusionYieldMonthMwh} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
                </div>
              </div>
              <div className="border-l border-[var(--sp-border)] pl-4 sm:pl-5">
                <div className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Kumulatif', 'Total')}
                </div>
                <div className="tabular-num text-base sm:text-lg font-semibold text-[var(--sp-text)] leading-tight">
                  <AnimatedNumber value={fusionYieldTotalMwh} decimals={2} />
                  <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
                </div>
              </div>
            </div>

            <Link
              to="/fusionsolar"
              className="sp-cobalt-btn inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold shrink-0"
            >
              <span>{tx('Buka Modul', 'Open Module')}</span>
              <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* Matched 3-Card Solentra Row for Huawei FusionSolar */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4">
          {/* Card 1: PV Active Power Radial Gauge + Today Bar */}
          <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center gap-3">
              <img
                src="/img/pltgu.jpg"
                alt={fusionStation0?.stationName ?? 'pltgucilegon Huawei FusionSolar'}
                width={42}
                height={42}
                loading="lazy"
                className="h-10 w-10 rounded-xl object-cover border border-[var(--sp-border)] shrink-0"
              />
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-[var(--sp-text)] truncate">
                  {fusionMainInverter?.devName ?? 'INV-6T2259052277'}
                </h3>
                <p className="text-[11px] text-[var(--sp-text-muted)] truncate">
                  {tx('String Inverter Huawei', 'Huawei String Inverter')} · {fusionCapacityKwp.toFixed(1)} kWp
                </p>
              </div>
            </div>

            <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
              <SolentraRadialGauge
                value={fusionPowerKw}
                max={Math.max(40, Math.ceil(fusionCapacityKwp / 5) * 5)}
                unit="kW"
                decimals={2}
                sublabel={`${Math.min(100, (fusionPowerKw / Math.max(fusionCapacityKwp, 1)) * 100).toFixed(1)}% · / ${fusionCapacityKwp.toFixed(1)} kWp`}
                caption={tx('Daya Aktif PV', 'PV Active Power')}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[11px]">
                <span className="text-[var(--sp-text-muted)]">{tx('Hasil Hari Ini', 'Today Yield')}</span>
                <span className="tabular-num font-semibold text-[var(--sp-text)]">
                  <AnimatedNumber value={fusionYieldKwh} decimals={2} />{' '}
                  <span className="font-normal text-[var(--sp-text-muted)]">kWh</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--sp-border)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#2D2AE6] via-[#4C49F5] to-[#818CF8]"
                  style={{
                    width: `${mounted ? Math.min(100, Math.max(fusionYieldKwh > 0 ? 8 : 0, (fusionYieldKwh / Math.max(150, fusionYieldKwh + 20)) * 100)) : 0}%`,
                    transition: 'width 900ms cubic-bezier(0.22,1,0.36,1) 300ms',
                  }}
                />
              </div>
            </div>
          </article>

          {/* Card 2: Inverter Conversion Efficiency Gauge + DC/AC Comparison */}
          <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                  {tx('Efisiensi Konversi', 'Conversion Efficiency')}
                </h3>
                <p className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Rasio keluaran AC terhadap input MPPT DC', 'AC output ratio vs MPPT DC input')}
                </p>
              </div>
            </div>

            <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
              <SolentraRadialGauge
                value={fusionAvgEffPct}
                max={100}
                unit="%"
                decimals={1}
                tone="emerald"
                sublabel={
                  fusionAvgEffPct >= 95
                    ? tx('Performa Optimal', 'Optimal Performance')
                    : tx('Operasi Normal', 'Normal Operation')
                }
                caption={tx('Efisiensi Inverter', 'Inverter Efficiency')}
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="sp-liquid-glass-subtle rounded-2xl px-3 py-2">
                <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Input MPPT DC', 'MPPT DC Input')}</div>
                <div className="mt-0.5 tabular-num text-sm font-semibold text-[var(--sp-text)]">
                  <AnimatedNumber value={fusionMpptPowerKw} decimals={2} />{' '}
                  <span className="text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
                </div>
              </div>
              <div className="sp-liquid-glass-subtle rounded-2xl px-3 py-2">
                <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Output AC', 'AC Output')}</div>
                <div className="mt-0.5 tabular-num text-sm font-semibold text-[var(--sp-core)]">
                  <AnimatedNumber value={fusionPowerKw} decimals={2} />{' '}
                  <span className="text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
                </div>
              </div>
            </div>
          </article>

          {/* Card 3: Electrical & Environmental Telemetry Grid */}
          <article className="md:col-span-2 lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                  {tx('Parameter & Dampak Lingkungan', 'Parameters & Environmental Impact')}
                </h3>
                <p className="text-[11px] text-[var(--sp-text-muted)]">
                  {tx('Telemetri live inverter & kontribusi energi bersih', 'Live inverter telemetry & clean energy savings')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 flex-1">
              <MetricCell
                label={tx('Hasil Bulan Ini', 'Month Yield')}
                value={fusionYieldMonthMwh}
                decimals={2}
                unit="MWh"
              />
              <MetricCell
                label={tx('Total Hasil', 'Total Yield')}
                value={fusionYieldTotalMwh}
                decimals={2}
                unit="MWh"
              />
              <MetricCell
                label={tx('Frekuensi Grid', 'Grid Frequency')}
                value={fusionAvgFreqHz}
                decimals={2}
                unit="Hz"
              />
              <MetricCell
                label={tx('Suhu Inverter', 'Inverter Temp')}
                value={fusionAvgTempC}
                decimals={1}
                unit="°C"
              />
              <MetricCell
                label={tx('CO2 Dihindari', 'CO2 Avoided')}
                value={fusionCo2Tons}
                decimals={2}
                unit="t"
              />
              <MetricCell
                label={tx('Kapasitas String', 'String Capacity')}
                value={fusionCapacityKwp}
                decimals={1}
                unit="kWp"
              />
            </div>

            <Link
              to="/fusionsolar"
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
            >
              <span>{tx('Lihat Histori & Ekspor Excel', 'View History & Excel Export')}</span>
              <PixelArrowUpRightIcon className="h-3.5 w-3.5" />
            </Link>
          </article>
        </div>
      </section>

      {/* kWh Meter Eksisting (U1 & U2) Gauges */}
      <section aria-labelledby="heading-existing-meters" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="heading-existing-meters" className="text-base font-medium text-[var(--sp-text)]">
            {tx('Detail Parameter Meter Grid Eksisting (U1 & U2)', 'Existing Grid Meter Details (U1 & U2)')}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {existingMeters.map((m) => {
            const b = buildingById.get(m.buildingId);
            const s = m.live;
            return (
              <article key={m.code} className="group sp-liquid-glass rounded-[24px] p-5 space-y-4">
                {b?.imagePath && (
                  <div className="relative h-36 w-full overflow-hidden rounded-2xl border border-[var(--sp-border)]">
                    <img
                      src={`/${b.imagePath}`}
                      alt={`Lokasi panel ${b.name}`}
                      width={520}
                      height={144}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                    <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-white">
                          {b.name} ({m.code})
                        </h3>
                        <p className="text-[11px] text-white/80">
                          {tx('Sumber tabel: seri', 'Table source: series')} {m.legacySeries.toUpperCase()}
                        </p>
                      </div>
                      <Link
                        to={`/buildings/${b.slug}`}
                        className="inline-flex min-h-[34px] items-center rounded-full bg-white/90 px-3 text-xs font-semibold text-[#111827] hover:bg-white"
                      >
                        {tx('Lihat Rincian', 'View Details')}
                      </Link>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sp-liquid-glass-subtle rounded-2xl p-2">
                    <GaugeChart
                      title={tx('Kapasitas Terpakai', 'Used Capacity')}
                      value={s?.i_cap ?? 0}
                      max={100}
                      unit="%"
                      accentColor="#3B38F2"
                    />
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-2xl p-2">
                    <GaugeChart
                      title={tx('Tegangan Rata-rata', 'Average Voltage')}
                      value={s?.v_lavg ?? 0}
                      max={500}
                      yellowFrom={415}
                      redFrom={450}
                      unit="V"
                      accentColor="#6366F1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <MetricCell label={tx('Energi (e_del)', 'Energy (e_del)')} value={m.energyKwh} decimals={1} unit="kWh" />
                  <MetricCell label={tx('Daya Aktif', 'Active Power')} value={m.powerKw} decimals={2} unit="kW" />
                  <MetricCell label={tx('Arus Rata-rata', 'Avg Current')} value={s?.i_avg} decimals={1} unit="A" />
                  <MetricCell label={tx('Frekuensi', 'Frequency')} value={s?.frq} decimals={2} unit="Hz" />
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* 5 Unit PLTS Meters */}
      <section aria-labelledby="heading-plts-meters" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="heading-plts-meters" className="text-base font-medium text-[var(--sp-text)]">
            {tx('Detail 5 kWh Meter PLTS Gedung', '5 Building Solar Meter Details')}
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {pltsMeters.map((m) => {
            const b = buildingById.get(m.buildingId);
            const s = m.live;
            return (
              <article
                key={m.code}
                className="group sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4"
              >
                {b?.imagePath ? (
                  <div className="relative h-36 w-full overflow-hidden rounded-2xl border border-[var(--sp-border)]">
                    <img
                      src={`/${b.imagePath}`}
                      alt={`Lokasi PLTS ${b.name}`}
                      width={420}
                      height={144}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
                    <div className="absolute inset-x-3.5 bottom-3 flex items-end justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-white">{b.name}</h3>
                        <div className="text-[11px] text-white/85">
                          {m.code} · <AnimatedNumber value={m.installedCapacityKwp} decimals={1} /> kWp
                        </div>
                      </div>
                      <span className="rounded-full bg-[#3B38F2] px-2.5 py-0.5 text-xs font-semibold tabular-num text-white">
                        <AnimatedNumber value={m.effectivenessPct} decimals={1} />%
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start justify-between gap-2 border-b border-[var(--sp-border)] pb-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--sp-text)]">
                        {b?.name ?? m.name}
                      </h3>
                      <div className="text-xs text-[var(--sp-text-muted)]">
                        {m.code} · <AnimatedNumber value={m.installedCapacityKwp} decimals={1} /> kWp
                      </div>
                    </div>
                    <span className="rounded-full bg-[var(--sp-core-soft)] px-2.5 py-0.5 text-xs font-semibold tabular-num text-[var(--sp-core-soft-text)]">
                      <AnimatedNumber value={m.effectivenessPct} decimals={1} />%
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sp-liquid-glass-subtle rounded-2xl p-2">
                    <GaugeChart
                      title={tx('Daya Aktif', 'Active Power')}
                      value={Number(m.powerKw.toFixed(2))}
                      max={Math.max(m.installedCapacityKwp ?? 25, 10)}
                      yellowFrom={Math.round(Math.max(m.installedCapacityKwp ?? 25, 10) * 0.75)}
                      redFrom={Math.round(Math.max(m.installedCapacityKwp ?? 25, 10) * 0.92)}
                      unit="kW"
                      accentColor="#3B38F2"
                    />
                  </div>
                  <div className="sp-liquid-glass-subtle rounded-2xl p-2">
                    <GaugeChart
                      title={tx('Efektifitas', 'Effectiveness')}
                      value={Number((m.effectivenessPct ?? 0).toFixed(1))}
                      max={100}
                      unit="%"
                      accentColor="#6366F1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <MetricCell label={tx('Energi Total', 'Total Energy')} value={m.energyKwh} decimals={1} unit="kWh" />
                  <MetricCell label={tx('Frekuensi', 'Frequency')} value={s?.frq} decimals={2} unit="Hz" />
                  <MetricCell
                    label={
                      m.code === 'ADMIN'
                        ? tx('Tegangan R-N', 'Voltage R-N')
                        : tx('Tegangan Avg', 'Avg Voltage')
                    }
                    value={m.code === 'ADMIN' ? s?.v_rn : s?.v_lavg}
                    decimals={1}
                    unit="V"
                  />
                  <MetricCell
                    label={
                      m.code === 'ADMIN'
                        ? tx('Faktor Daya', 'Power Factor')
                        : tx('Arus PV 1', 'PV String 1')
                    }
                    value={m.code === 'ADMIN' ? s?.pf : s?.ipv1}
                    decimals={2}
                    unit={m.code === 'ADMIN' ? '' : 'A'}
                  />
                </div>

                {b && (
                  <Link
                    to={`/buildings/${b.slug}`}
                    className="inline-flex min-h-[42px] w-full items-center justify-center rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                  >
                    {tx(`Buka Rincian ${b.name}`, `Open ${b.name} Details`)}
                  </Link>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
