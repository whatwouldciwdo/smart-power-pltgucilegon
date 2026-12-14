import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type * as echarts from 'echarts';
import { ArrowLeft, Download, Search } from 'lucide-react';
import { apiFetch, fmtNum } from '../api';
import { AnalyticsChart } from '../components/AnalyticsChart';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { SolentraRadialGauge } from '../components/SolentraRadialGauge';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type {
  Building,
  HistoryResponse,
  MeterCode,
  MeterSnapshot,
  MeterWithLive,
} from '../types';

interface BuildingDetailPageProps {
  liveMeters: Partial<Record<MeterCode, MeterSnapshot>>;
}

interface BuildingDetailResponse {
  building: Building;
  meters: MeterWithLive[];
}

interface ParamRow {
  tag: string;
  label: string;
  value: number | null | undefined;
  unit: string;
}

type DiagTab = 'primary' | 'secondary' | 'tertiary';
type HistMetric = 'power' | 'current' | 'voltage' | 'freq';

function getMeterParams(code: MeterCode, s: MeterSnapshot | undefined): ParamRow[] {
  if (!s) return [];
  if (code === 'ADMIN') {
    return [
      { tag: 'ADMIN:V_RN', label: 'Tegangan Fasa R-N', value: s.v_rn, unit: 'V' },
      { tag: 'ADMIN:I_R', label: 'Arus Fasa R', value: s.i_r, unit: 'A' },
      { tag: 'ADMIN:PWR', label: 'Daya Aktif', value: s.pwr, unit: 'W' },
      { tag: 'ADMIN:VAR', label: 'Daya Reaktif', value: s.reactive_var, unit: 'VAr' },
      { tag: 'ADMIN:PF', label: 'Power Factor', value: s.pf, unit: '' },
      { tag: 'ADMIN:FRQ', label: 'Frekuensi', value: s.frq, unit: 'Hz' },
      { tag: 'ADMIN:IMKWH', label: 'kWh Import', value: s.imkwh, unit: 'kWh' },
      { tag: 'ADMIN:EXKWH', label: 'kWh Export', value: s.exkwh, unit: 'kWh' },
      { tag: 'ADMIN:TOT_PWR_DMD', label: 'Total Power Demand', value: s.tot_pwr_dmd, unit: 'W' },
      { tag: 'ADMIN:KWH', label: 'Energi Total', value: s.kwh, unit: 'kWh' },
      { tag: 'ADMIN:KVAR', label: 'kVAR Total', value: s.kvar, unit: 'kVAR' },
      { tag: 'ADMIN:IMKVAR', label: 'kVAR Import', value: s.imkvar, unit: 'kVAR' },
      { tag: 'ADMIN:EXKVAR', label: 'kVAR Export', value: s.exkvar, unit: 'kVAR' },
      { tag: 'ADMIN:IPV1', label: 'Arus PV String 1', value: s.ipv1, unit: 'A' },
      { tag: 'ADMIN:IPV2', label: 'Arus PV String 2', value: s.ipv2, unit: 'A' },
    ];
  }

  const rows: ParamRow[] = [
    {
      tag: `${code}:${code === 'U1' || code === 'U2' ? 'E_DEL' : 'KWH'}`,
      label: 'Total Pemakaian atau Produksi Energi',
      value: s.kwh ?? s.e_del,
      unit: 'kWh',
    },
    { tag: `${code}:PWR`, label: 'Total Daya Aktif', value: s.pwr, unit: 'kW' },
    { tag: `${code}:V_RS`, label: 'Tegangan Fasa R-S', value: s.v_rs, unit: 'V' },
    { tag: `${code}:V_ST`, label: 'Tegangan Fasa S-T', value: s.v_st, unit: 'V' },
    { tag: `${code}:V_TR`, label: 'Tegangan Fasa T-R', value: s.v_tr, unit: 'V' },
    { tag: `${code}:V_RN`, label: 'Tegangan Fasa R-N', value: s.v_rn, unit: 'V' },
    { tag: `${code}:V_SN`, label: 'Tegangan Fasa S-N', value: s.v_sn, unit: 'V' },
    { tag: `${code}:V_TN`, label: 'Tegangan Fasa T-N', value: s.v_tn, unit: 'V' },
    { tag: `${code}:V_LAVG`, label: 'Tegangan Rata-rata', value: s.v_lavg, unit: 'V' },
    { tag: `${code}:I_R`, label: 'Arus Fasa R', value: s.i_r, unit: 'A' },
    { tag: `${code}:I_S`, label: 'Arus Fasa S', value: s.i_s, unit: 'A' },
    { tag: `${code}:I_T`, label: 'Arus Fasa T', value: s.i_t, unit: 'A' },
    { tag: `${code}:I_UB`, label: 'Unbalance Arus', value: s.i_ub, unit: '%' },
    { tag: `${code}:V_UBLL`, label: 'Unbalance Tegangan L-L', value: s.v_ubll, unit: '%' },
    { tag: `${code}:V_UBLN`, label: 'Unbalance Tegangan L-N', value: s.v_ubln, unit: '%' },
    { tag: `${code}:FRQ`, label: 'Frekuensi', value: s.frq, unit: 'Hz' },
  ];

  if (code === 'U1' || code === 'U2') {
    rows.push(
      { tag: `${code}:Tamb1`, label: 'Suhu Panel', value: s.tamb1, unit: '°C' },
      { tag: `${code}:I_AVG`, label: 'Arus Rata-rata', value: s.i_avg, unit: 'A' },
      { tag: `${code}:I_CAP`, label: 'Kapasitas Terpakai', value: s.i_cap, unit: '%' }
    );
  }
  if (s.ipv1 !== null) rows.push({ tag: `${code}:IPV1`, label: 'Arus PV String 1', value: s.ipv1, unit: 'A' });
  if (s.ipv2 !== null) rows.push({ tag: `${code}:IPV2`, label: 'Arus PV String 2', value: s.ipv2, unit: 'A' });
  if (s.ipv3 !== null) rows.push({ tag: `${code}:IPV3`, label: 'Arus PV String 3', value: s.ipv3, unit: 'A' });
  return rows;
}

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

export function BuildingDetailPage({ liveMeters }: BuildingDetailPageProps) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const { slug } = useParams<{ slug: string }>();

  const [detail, setDetail] = useState<BuildingDetailResponse | null>(null);
  const [detailError, setDetailError] = useState('');
  const [selectedMeter, setSelectedMeter] = useState<MeterCode | ''>('');
  const [diagTab, setDiagTab] = useState<DiagTab>('primary');
  const [histMetric, setHistMetric] = useState<HistMetric>('power');
  const [paramSearch, setParamSearch] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [loadingHist, setLoadingHist] = useState(false);
  const [histError, setHistError] = useState('');

  useEffect(() => {
    if (!slug) return;
    setDetail(null);
    setDetailError('');
    setDiagTab('primary');
    setParamSearch('');
    apiFetch<BuildingDetailResponse>(`/api/buildings/${slug}`)
      .then((res) => {
        setDetail(res);
        const first = res.meters[0];
        if (first) {
          setSelectedMeter(first.code);
        }
      })
      .catch((err) => {
        setDetailError(err instanceof Error ? err.message : 'Gagal memuat detail gedung');
      });
  }, [slug]);

  const activeMeter = useMemo(
    () => detail?.meters.find((m) => m.code === selectedMeter) ?? detail?.meters[0] ?? null,
    [detail, selectedMeter]
  );

  const activeSnap: MeterSnapshot | undefined = activeMeter
    ? liveMeters[activeMeter.code] ?? activeMeter.live
    : undefined;

  const latestDataDate = useMemo(() => {
    const d = toJakartaDate(activeSnap?.last_payload_at);
    if (d) return d;
    if (activeMeter?.meterType === 'plts') return '2024-06-18';
    return today;
  }, [activeSnap?.last_payload_at, activeMeter?.meterType, today]);

  const loadHistory = async (meterCode: MeterCode, sDate = startDate, eDate = endDate) => {
    setLoadingHist(true);
    setHistError('');
    try {
      const h = await apiFetch<HistoryResponse>(
        `/api/history?meter=${meterCode}&start=${sDate}&end=${eDate}&limit=2000`
      );
      setHistory(h);
      return h.rows.length;
    } catch (err) {
      setHistError(err instanceof Error ? err.message : 'Gagal memuat data histori');
      return 0;
    } finally {
      setLoadingHist(false);
    }
  };

  // Auto-load smart date on meter change so chart is never blank on first open
  useEffect(() => {
    if (!selectedMeter) return;
    let active = true;
    const run = async () => {
      const countToday = await loadHistory(selectedMeter, today, today);
      if (!active) return;
      if (countToday === 0 && latestDataDate !== today) {
        setStartDate(latestDataDate);
        setEndDate(latestDataDate);
        await loadHistory(selectedMeter, latestDataDate, latestDataDate);
      } else {
        setStartDate(today);
        setEndDate(today);
      }
    };
    run();
    return () => {
      active = false;
    };
  }, [selectedMeter]);

  // Normalized active power in kW
  const powerKw = useMemo(() => {
    if (!activeMeter || !activeSnap) return 0;
    const raw = activeSnap.pwr ?? 0;
    if (activeMeter.code === 'ADMIN') return raw > 50 ? raw / 1000 : raw;
    return raw;
  }, [activeMeter, activeSnap]);

  const isAdmin = activeMeter?.code === 'ADMIN';
  const isExisting = activeMeter?.meterType === 'existing';
  const hasPvStrings = Boolean(
    activeSnap && (activeSnap.ipv1 !== null || activeSnap.ipv2 !== null || activeSnap.ipv3 !== null)
  );

  // Interactive Electrical Diagnostics Chart Option
  const diagChartOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const s = activeSnap;
    const baseAxis = {
      axisLine: { lineStyle: { color: splitColor } },
      axisLabel: { color: textPrimary, fontSize: 11, fontWeight: 500 },
    };

    if (isAdmin) {
      if (diagTab === 'primary') {
        // Import vs Export kWh & kVAR
        const imKwh = Number((s?.imkwh ?? 0).toFixed(2));
        const exKwh = Number((s?.exkwh ?? 0).toFixed(2));
        const totKwh = Number((s?.kwh ?? 0).toFixed(2));
        return {
          backgroundColor: 'transparent',
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            textStyle: { color: textPrimary, fontSize: 12 },
          },
          grid: { left: 56, right: 20, top: 24, bottom: 28 },
          xAxis: {
            type: 'category',
            data: [tx('kWh Import', 'Import kWh'), tx('kWh Export', 'Export kWh'), tx('Energi Total', 'Total Energy')],
            ...baseAxis,
          },
          yAxis: {
            type: 'value',
            name: 'kWh',
            nameTextStyle: { color: textMuted, fontSize: 10 },
            axisLabel: { color: textMuted, fontSize: 11 },
            splitLine: { lineStyle: { color: splitColor } },
          },
          series: [
            {
              type: 'bar',
              barWidth: 38,
              itemStyle: {
                borderRadius: [8, 8, 0, 0],
                color: (p) => ['#0EA5E9', '#10B981', '#3B38F2'][p.dataIndex] ?? '#3B38F2',
              },
              label: {
                show: true,
                position: 'top',
                color: textPrimary,
                fontSize: 11,
                formatter: '{c} kWh',
              },
              data: [imKwh, exKwh, totKwh],
            },
          ],
        };
      }

      if (diagTab === 'secondary') {
        // PV String 1 vs String 2 Current Balance
        const i1 = Number((s?.ipv1 ?? 0).toFixed(2));
        const i2 = Number((s?.ipv2 ?? 0).toFixed(2));
        const iAc = Number((s?.i_r ?? 0).toFixed(2));
        return {
          backgroundColor: 'transparent',
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            textStyle: { color: textPrimary, fontSize: 12 },
          },
          grid: { left: 48, right: 20, top: 24, bottom: 28 },
          xAxis: {
            type: 'category',
            data: ['PV String 1 (IPV1)', 'PV String 2 (IPV2)', tx('Arus AC Fasa R (I_R)', 'AC Phase R (I_R)')],
            ...baseAxis,
          },
          yAxis: {
            type: 'value',
            name: 'A',
            nameTextStyle: { color: textMuted, fontSize: 10 },
            axisLabel: { color: textMuted, fontSize: 11 },
            splitLine: { lineStyle: { color: splitColor } },
          },
          series: [
            {
              type: 'bar',
              barWidth: 38,
              itemStyle: {
                borderRadius: [8, 8, 0, 0],
                color: (p) => ['#3B38F2', '#6366F1', '#0EA5E9'][p.dataIndex] ?? '#3B38F2',
              },
              label: {
                show: true,
                position: 'top',
                color: textPrimary,
                fontSize: 11,
                formatter: '{c} A',
              },
              data: [i1, i2, iAc],
            },
          ],
        };
      }

      // Tertiary: Power Quality (Active vs Reactive vs Demand)
      const pW = Number((s?.pwr ?? 0).toFixed(1));
      const dmdW = Number((s?.tot_pwr_dmd ?? 0).toFixed(1));
      const varVal = Number((s?.reactive_var ?? 0).toFixed(1));
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: textPrimary, fontSize: 12 },
        },
        grid: { left: 56, right: 20, top: 24, bottom: 28 },
        xAxis: {
          type: 'category',
          data: [tx('Daya Aktif (W)', 'Active Power (W)'), tx('Power Demand (W)', 'Power Demand (W)'), tx('Daya Reaktif (VAr)', 'Reactive (VAr)')],
          ...baseAxis,
        },
        yAxis: {
          type: 'value',
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        series: [
          {
            type: 'bar',
            barWidth: 38,
            itemStyle: {
              borderRadius: [8, 8, 0, 0],
              color: (p) => ['#3B38F2', '#0EA5E9', '#F59E0B'][p.dataIndex] ?? '#3B38F2',
            },
            label: {
              show: true,
              position: 'top',
              color: textPrimary,
              fontSize: 11,
            },
            data: [pW, dmdW, varVal],
          },
        ],
      };
    }

    // 3-PHASE METERS (U1, U2, DAMKAR, ENGINEERING, KOMPOS, WORKSHOP)
    if (diagTab === 'primary') {
      // 3-Phase Current Balance R/S/T
      const iR = Number((s?.i_r ?? 0).toFixed(2));
      const iS = Number((s?.i_s ?? 0).toFixed(2));
      const iT = Number((s?.i_t ?? 0).toFixed(2));
      const avgI = Number(((iR + iS + iT) / 3).toFixed(2));
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: textPrimary, fontSize: 12 },
        },
        grid: { left: 48, right: 20, top: 24, bottom: 28 },
        xAxis: {
          type: 'category',
          data: ['Arus Fasa R', 'Arus Fasa S', 'Arus Fasa T'],
          ...baseAxis,
        },
        yAxis: {
          type: 'value',
          name: 'A',
          nameTextStyle: { color: textMuted, fontSize: 10 },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        series: [
          {
            type: 'bar',
            barWidth: 38,
            itemStyle: {
              borderRadius: [8, 8, 0, 0],
              color: (p) => ['#3B38F2', '#0EA5E9', '#10B981'][p.dataIndex] ?? '#3B38F2',
            },
            label: {
              show: true,
              position: 'top',
              color: textPrimary,
              fontSize: 11,
              formatter: '{c} A',
            },
            markLine:
              avgI > 0
                ? {
                    silent: true,
                    symbol: 'none',
                    lineStyle: { type: 'dashed', color: '#F59E0B', width: 1.5 },
                    label: { formatter: `Avg ${avgI} A`, color: '#F59E0B', fontSize: 10 },
                    data: [{ yAxis: avgI }],
                  }
                : undefined,
            data: [iR, iS, iT],
          },
        ],
      };
    }

    if (diagTab === 'secondary') {
      // 3-Phase Voltage Profile (L-L & L-N)
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: textPrimary, fontSize: 12 },
        },
        grid: { left: 48, right: 20, top: 24, bottom: 28 },
        xAxis: {
          type: 'category',
          data: ['V_RS', 'V_ST', 'V_TR', 'V_RN', 'V_SN', 'V_TN'],
          ...baseAxis,
        },
        yAxis: {
          type: 'value',
          name: 'V',
          nameTextStyle: { color: textMuted, fontSize: 10 },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        series: [
          {
            type: 'bar',
            barWidth: 26,
            itemStyle: {
              borderRadius: [6, 6, 0, 0],
              color: (p) => (p.dataIndex < 3 ? '#3B38F2' : '#0EA5E9'),
            },
            label: {
              show: true,
              position: 'top',
              color: textPrimary,
              fontSize: 10,
              formatter: '{c}V',
            },
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: { type: 'dashed', color: '#F59E0B', width: 1.2 },
              label: { formatter: '{c} V', color: '#F59E0B', fontSize: 10 },
              data: [{ yAxis: 380 }, { yAxis: 220 }],
            },
            data: [
              Number((s?.v_rs ?? 0).toFixed(1)),
              Number((s?.v_st ?? 0).toFixed(1)),
              Number((s?.v_tr ?? 0).toFixed(1)),
              Number((s?.v_rn ?? 0).toFixed(1)),
              Number((s?.v_sn ?? 0).toFixed(1)),
              Number((s?.v_tn ?? 0).toFixed(1)),
            ],
          },
        ],
      };
    }

    // Tertiary: PV Strings or Unbalance Quality
    if (hasPvStrings) {
      const labels: string[] = [];
      const data: number[] = [];
      if (s?.ipv1 !== null && s?.ipv1 !== undefined) {
        labels.push('PV String 1');
        data.push(Number(s.ipv1.toFixed(2)));
      }
      if (s?.ipv2 !== null && s?.ipv2 !== undefined) {
        labels.push('PV String 2');
        data.push(Number(s.ipv2.toFixed(2)));
      }
      if (s?.ipv3 !== null && s?.ipv3 !== undefined) {
        labels.push('PV String 3');
        data.push(Number(s.ipv3.toFixed(2)));
      }
      return {
        backgroundColor: 'transparent',
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: 'shadow' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: textPrimary, fontSize: 12 },
        },
        grid: { left: 48, right: 20, top: 24, bottom: 28 },
        xAxis: { type: 'category', data: labels, ...baseAxis },
        yAxis: {
          type: 'value',
          name: 'A',
          nameTextStyle: { color: textMuted, fontSize: 10 },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        series: [
          {
            type: 'bar',
            barWidth: 38,
            itemStyle: { borderRadius: [8, 8, 0, 0], color: '#3B38F2' },
            label: { show: true, position: 'top', color: textPrimary, fontSize: 11, formatter: '{c} A' },
            data,
          },
        ],
      };
    }

    // Unbalance % chart for grid meters (U1/U2)
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
      },
      grid: { left: 48, right: 20, top: 24, bottom: 28 },
      xAxis: {
        type: 'category',
        data: ['Unbalance Arus', 'Unbalance V L-L', 'Unbalance V L-N'],
        ...baseAxis,
      },
      yAxis: {
        type: 'value',
        name: '%',
        nameTextStyle: { color: textMuted, fontSize: 10 },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 38,
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: (p) => ['#3B38F2', '#0EA5E9', '#10B981'][p.dataIndex] ?? '#3B38F2',
          },
          label: { show: true, position: 'top', color: textPrimary, fontSize: 11, formatter: '{c}%' },
          data: [
            Number((s?.i_ub ?? 0).toFixed(2)),
            Number((s?.v_ubll ?? 0).toFixed(2)),
            Number((s?.v_ubln ?? 0).toFixed(2)),
          ],
        },
      ],
    };
  }, [activeSnap, isAdmin, diagTab, hasPvStrings, isDark, tx]);

  // Historical chart series by chosen metric + summary stats
  const { chartSeries, histStats } = useMemo(() => {
    const rows = history?.rows ?? [];
    if (rows.length === 0) {
      return { chartSeries: [], histStats: null };
    }

    const pwrScale = isAdmin ? 1 / 1000 : 1;
    const pwrVals = rows
      .map((r) => (r.pwr !== null ? (isAdmin && r.pwr > 50 ? r.pwr * pwrScale : r.pwr) : null))
      .filter((v): v is number => v !== null && Number.isFinite(v));

    const stats =
      pwrVals.length > 0
        ? {
            peak: Math.max(...pwrVals),
            avg: pwrVals.reduce((a, b) => a + b, 0) / pwrVals.length,
            min: Math.min(...pwrVals),
            count: rows.length,
          }
        : null;

    if (histMetric === 'power') {
      return {
        histStats: stats,
        chartSeries: [
          {
            name: tx('Daya Aktif (kW)', 'Active Power (kW)'),
            color: '#3B38F2',
            area: true,
            data: rows.map((r) => [
              r.recordedAt,
              r.pwr !== null ? Number((isAdmin && r.pwr > 50 ? r.pwr / 1000 : r.pwr).toFixed(3)) : null,
            ]) as Array<[string, number | null]>,
          },
        ],
      };
    }

    if (histMetric === 'current') {
      return {
        histStats: stats,
        chartSeries: [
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
        ],
      };
    }

    if (histMetric === 'voltage') {
      return {
        histStats: stats,
        chartSeries: [
          {
            name: isAdmin ? 'Tegangan R-N (V)' : 'Tegangan Rata-rata (V)',
            color: '#0EA5E9',
            area: true,
            data: rows.map((r) => [r.recordedAt, isAdmin ? r.vRn : r.vLavg] as [string, number | null]),
          },
        ],
      };
    }

    return {
      histStats: stats,
      chartSeries: [
        {
          name: 'Frekuensi (Hz)',
          color: '#10B981',
          area: true,
          data: rows.map((r) => [r.recordedAt, r.frq] as [string, number | null]),
        },
      ],
    };
  }, [history, histMetric, isAdmin, tx]);

  if (detailError) {
    return (
      <div className="rounded-xl border border-[var(--sp-err-text)] bg-[var(--sp-err-bg)] p-4 text-sm text-[var(--sp-err-text)]">
        {detailError}.{' '}
        <Link to="/" className="underline font-semibold">
          {tx('Kembali ke Dashboard', 'Back to Dashboard')}
        </Link>
      </div>
    );
  }

  if (!detail || !activeMeter) {
    return (
      <div className="sp-liquid-glass rounded-[24px] p-8 text-center text-sm text-[var(--sp-text-muted)]">
        {tx('Memuat detail power meter gedung...', 'Loading building power meter details...')}
      </div>
    );
  }

  const allParams = getMeterParams(activeMeter.code, activeSnap);
  const filteredParams = paramSearch.trim()
    ? allParams.filter(
        (p) =>
          p.label.toLowerCase().includes(paramSearch.toLowerCase()) ||
          p.tag.toLowerCase().includes(paramSearch.toLowerCase())
      )
    : allParams;

  const gaugeValue = isExisting ? activeSnap?.i_cap ?? 0 : powerKw;
  const gaugeMax = isExisting ? 100 : Math.max(activeMeter.installedCapacityKwp ?? 25, 10);
  const gaugeUnit = isExisting ? '%' : 'kW';
  const energyTotal = activeSnap?.kwh ?? activeSnap?.e_del ?? null;

  const diagTabs: Array<{ id: DiagTab; label: string }> = isAdmin
    ? [
        { id: 'primary', label: tx('Import vs Export', 'Import vs Export') },
        { id: 'secondary', label: tx('PV Strings (IPV)', 'PV Strings (IPV)') },
        { id: 'tertiary', label: tx('Kualitas Daya', 'Power Quality') },
      ]
    : [
        { id: 'primary', label: tx('Arus 3-Fasa', '3-Phase Current') },
        { id: 'secondary', label: tx('Tegangan L-L / L-N', 'Voltage L-L / L-N') },
        {
          id: 'tertiary',
          label: hasPvStrings ? tx('PV Strings', 'PV Strings') : tx('Unbalance (%)', 'Unbalance (%)'),
        },
      ];

  return (
    <div className="space-y-6">
      {/* Clean Editorial Building Header + Meter Switcher */}
      <div className="sp-liquid-glass rounded-[24px] p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <Link
            to="/buildings"
            aria-label={tx('Kembali ke Daftar Gedung', 'Back to Buildings List')}
            className="inline-flex min-h-[42px] min-w-[42px] shrink-0 items-center justify-center rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
          {detail.building.imagePath && (
            <img
              src={`/${detail.building.imagePath}`}
              alt={`Lokasi PLTS ${detail.building.name}`}
              width={96}
              height={64}
              className="h-16 w-24 rounded-2xl object-cover border border-[var(--sp-border)] shrink-0 hidden sm:block"
            />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
              <span>{tx('Panel Telemetri Gedung', 'Building Telemetry Panel')}</span>
              {detail.building.pltsCapacityKwp ? (
                <>
                  <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
                  <span className="tabular-num">{detail.building.pltsCapacityKwp} kWp</span>
                </>
              ) : null}
              <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
              <span className="inline-flex items-center gap-1.5 normal-case tracking-normal font-medium">
                <span
                  className={`h-[6px] w-[6px] rounded-[1px] ${
                    activeSnap?.last_payload_at ? 'bg-emerald-500' : 'border border-[var(--sp-border-strong)]'
                  }`}
                  aria-hidden="true"
                />
                {activeSnap?.last_payload_at
                  ? new Date(activeSnap.last_payload_at).toLocaleString('id-ID')
                  : tx('Menunggu data', 'Awaiting data')}
              </span>
            </div>
            <h1 className="text-[24px] sm:text-[30px] font-normal tracking-tight text-[var(--sp-text)] leading-tight truncate mt-0.5">
              {detail.building.name}
            </h1>
          </div>
        </div>

        {/* Interactive Meter Switcher (for buildings with 2 meters like Engineering/Gasena) */}
        {detail.meters.length > 1 && (
          <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1 self-start lg:self-center">
            {detail.meters.map((m) => {
              const active = m.code === activeMeter.code;
              return (
                <button
                  key={m.code}
                  type="button"
                  onClick={() => {
                    setSelectedMeter(m.code);
                    setDiagTab('primary');
                  }}
                  className={`min-h-[36px] rounded-full px-4 text-xs font-semibold transition-all ${
                    active
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {m.code} · {m.meterType === 'existing' ? 'Grid' : 'PLTS'}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* TOP DIAGNOSTICS BENTO: RADIAL GAUGE + INTERACTIVE ELECTRICAL CHART */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Solentra Radial Gauge + Core Metrics */}
        <article className="lg:col-span-4 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">{activeMeter.name}</h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                {activeMeter.code} · {isExisting ? tx('Panel Grid Utama', 'Main Grid Panel') : tx('Unit PLTS Gedung', 'Building Solar Unit')}
              </p>
            </div>
          </div>

          <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
            <SolentraRadialGauge
              value={gaugeValue}
              max={gaugeMax}
              unit={gaugeUnit}
              decimals={isExisting ? 1 : 2}
              sublabel={
                isExisting
                  ? `${fmtNum(powerKw, 2)} kW ${tx('beban aktif', 'active load')}`
                  : `${Math.min(100, (powerKw / Math.max(gaugeMax, 1)) * 100).toFixed(1)}% · / ${gaugeMax} kWp`
              }
              caption={isExisting ? tx('Kapasitas Terpakai', 'Used Capacity') : tx('Daya Aktif', 'Active Power')}
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="sp-liquid-glass-subtle rounded-xl px-2.5 py-2 text-center">
              <div className="text-[10px] text-[var(--sp-text-muted)]">{tx('Energi', 'Energy')}</div>
              <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                <AnimatedNumber value={energyTotal} decimals={1} />
                <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> kWh</span>
              </div>
            </div>
            <div className="sp-liquid-glass-subtle rounded-xl px-2.5 py-2 text-center">
              <div className="text-[10px] text-[var(--sp-text-muted)]">Freq</div>
              <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                <AnimatedNumber value={activeSnap?.frq} decimals={2} />
                <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> Hz</span>
              </div>
            </div>
            <div className="sp-liquid-glass-subtle rounded-xl px-2.5 py-2 text-center">
              <div className="text-[10px] text-[var(--sp-text-muted)]">
                {isAdmin ? 'PF' : tx('Tegangan', 'Voltage')}
              </div>
              <div className="mt-0.5 tabular-num text-xs font-semibold text-[var(--sp-text)]">
                {isAdmin ? (
                  <AnimatedNumber value={activeSnap?.pf} decimals={2} />
                ) : (
                  <>
                    <AnimatedNumber value={activeSnap?.v_lavg} decimals={1} />
                    <span className="text-[10px] font-normal text-[var(--sp-text-muted)]"> V</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </article>

        {/* Right: Interactive Electrical Diagnostics Chart */}
        <article className="lg:col-span-8 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                {tx('Diagnostik Kelistrikan Real-Time', 'Real-Time Electrical Diagnostics')}
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
                {isAdmin
                  ? tx(
                      'Analisis neraca kWh Import/Export, keseimbangan arus PV String 1 & 2, serta beban daya.',
                      'Analyze Import/Export kWh balance, PV String 1 & 2 currents, and power demand.'
                    )
                  : tx(
                      'Deteksi ketimpangan arus fasa R/S/T, kestabilan tegangan 3-fasa, dan performa string.',
                      'Inspect R/S/T phase balance, 3-phase voltage stability, and string performance.'
                    )}
              </p>
            </div>

            <div className="inline-flex flex-wrap rounded-full bg-[var(--sp-surface-2)] p-1">
              {diagTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDiagTab(t.id)}
                  className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold transition-all ${
                    diagTab === t.id
                      ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <AnalyticsChart
            option={diagChartOption}
            resetKey={`${activeMeter.code}-${diagTab}`}
            height={252}
          />
        </article>
      </section>

      {/* INTERACTIVE HISTORICAL TREND & ANALYTICS */}
      <section className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-medium text-[var(--sp-text)]">
              {tx(`Kurva Historis ${activeMeter.name}`, `${activeMeter.name} Historical Curve`)}
            </h2>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(
                [
                  { id: 'power', label: tx('Daya (kW)', 'Power (kW)') },
                  { id: 'current', label: tx('Arus (A)', 'Current (A)') },
                  { id: 'voltage', label: tx('Tegangan (V)', 'Voltage (V)') },
                  { id: 'freq', label: tx('Frekuensi (Hz)', 'Freq (Hz)') },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setHistMetric(m.id)}
                  className={`min-h-[30px] rounded-lg px-3 text-[11px] font-semibold border transition-colors ${
                    histMetric === m.id
                      ? 'border-[var(--sp-core)] bg-[var(--sp-core-soft)] text-[var(--sp-core-soft-text)]'
                      : 'border-[var(--sp-border)] bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2.5">
            {/* Quick Date Presets */}
            <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
              <button
                type="button"
                onClick={() => {
                  setStartDate(today);
                  setEndDate(today);
                  loadHistory(activeMeter.code, today, today);
                }}
                className="min-h-[32px] rounded-full px-3 text-[11px] font-semibold text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
              >
                {tx('Hari Ini', 'Today')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStartDate(latestDataDate);
                  setEndDate(latestDataDate);
                  loadHistory(activeMeter.code, latestDataDate, latestDataDate);
                }}
                className="min-h-[32px] rounded-full bg-[var(--sp-surface)] px-3 text-[11px] font-semibold text-[var(--sp-text)] shadow-xs"
              >
                {tx('Data Terakhir', 'Latest Data')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = shiftDays(latestDataDate, -6);
                  setStartDate(s);
                  setEndDate(latestDataDate);
                  loadHistory(activeMeter.code, s, latestDataDate);
                }}
                className="min-h-[32px] rounded-full px-3 text-[11px] font-semibold text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
              >
                {tx('7 Hari', '7 Days')}
              </button>
            </div>

            <input
              aria-label={tx('Tanggal Awal', 'Start Date')}
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
            />
            <input
              aria-label={tx('Tanggal Akhir', 'End Date')}
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-2.5 text-xs text-[var(--sp-text)]"
            />
            <button
              type="button"
              onClick={() => loadHistory(activeMeter.code, startDate, endDate)}
              disabled={loadingHist}
              className="sp-cobalt-btn inline-flex min-h-[40px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              {loadingHist ? tx('Memuat...', 'Loading...') : tx('Tampilkan', 'Show')}
            </button>
            <a
              href={`/api/history/export.xlsx?meter=${activeMeter.code}&start=${startDate}&end=${endDate}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              .xlsx
            </a>
          </div>
        </div>

        {/* Computed Historical KPI Bar */}
        {histStats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-2.5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Daya Puncak', 'Peak Power')}</div>
              <div className="tabular-num text-base font-semibold text-[var(--sp-core)]">
                {fmtNum(histStats.peak, 2)} <span className="text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
            </div>
            <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-2.5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Rata-rata Daya', 'Avg Power')}</div>
              <div className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                {fmtNum(histStats.avg, 2)} <span className="text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
            </div>
            <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-2.5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Daya Minimum', 'Min Power')}</div>
              <div className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                {fmtNum(histStats.min, 2)} <span className="text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
            </div>
            <div className="sp-liquid-glass-subtle rounded-2xl px-4 py-2.5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Titik Data', 'Data Points')}</div>
              <div className="tabular-num text-base font-semibold text-[var(--sp-text)]">
                {histStats.count.toLocaleString('en-US')}
              </div>
            </div>
          </div>
        )}

        {histError && (
          <div role="alert" className="rounded-xl border border-[var(--sp-err-text)]/40 bg-[var(--sp-err-bg)] px-3 py-2 text-xs text-[var(--sp-err-text)]">
            {histError}
          </div>
        )}

        {loadingHist ? (
          <div className="rounded-2xl border border-[var(--sp-border)] py-14 text-center text-xs text-[var(--sp-text-muted)]">
            {tx(`Mengambil data histori ${activeMeter.code}...`, `Fetching ${activeMeter.code} history...`)}
          </div>
        ) : history && history.rows.length > 0 ? (
          <TimeSeriesChart
            title={`${activeMeter.name} (${startDate} - ${endDate})`}
            series={chartSeries}
          />
        ) : (
          <div className="rounded-2xl border border-dashed border-[var(--sp-border-strong)] py-10 px-4 text-center text-xs text-[var(--sp-text-muted)]">
            {tx(
              `Tidak ada rekaman data pada ${startDate} s.d. ${endDate}. Klik tombol "Data Terakhir" (${latestDataDate}) di atas.`,
              `No recorded data from ${startDate} to ${endDate}. Click "Latest Data" (${latestDataDate}) above.`
            )}
          </div>
        )}
      </section>

      {/* SEARCHABLE SCADA PARAMETER TABLE */}
      <section className="sp-liquid-glass rounded-[24px] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--sp-border)] px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--sp-text)]">
              {tx('Tabel Lengkap Tag SCADA', 'Complete SCADA Tag Table')} ({filteredParams.length})
            </h2>
            <p className="text-[11px] text-[var(--sp-text-muted)]">
              {activeMeter.name} ({activeMeter.code})
            </p>
          </div>
          <input
            type="search"
            value={paramSearch}
            onChange={(e) => setParamSearch(e.target.value)}
            placeholder={tx('Filter tag atau nama parameter...', 'Filter tag or parameter...')}
            className="min-h-[38px] w-full sm:w-64 rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Tag</th>
                <th className="px-4 py-2.5 font-semibold">Parameter</th>
                <th className="px-4 py-2.5 text-right font-semibold">{tx('Nilai', 'Value')}</th>
                <th className="px-5 py-2.5 font-semibold">{tx('Satuan', 'Unit')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {filteredParams.map((p) => (
                <tr key={p.tag} className="hover:bg-[var(--sp-surface-2)]">
                  <td className="px-5 py-2.5 tabular-num font-mono text-[11px] text-[var(--sp-text-muted)]">
                    {p.tag}
                  </td>
                  <td className="px-4 py-2.5 text-[var(--sp-text)]">{p.label}</td>
                  <td className="px-4 py-2.5 text-right tabular-num font-semibold text-[var(--sp-core)]">
                    <AnimatedNumber value={p.value} decimals={2} />
                  </td>
                  <td className="px-5 py-2.5 text-[var(--sp-text-muted)]">{p.unit}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
