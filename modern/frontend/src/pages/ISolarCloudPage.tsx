import { useEffect, useMemo, useRef, useState } from 'react';
import type * as echarts from 'echarts';
import {
  CloudSun,
  Download,
  ExternalLink,
  History,
  KeyRound,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { apiFetch, fmtNum } from '../api';
import { AnalyticsChart } from '../components/AnalyticsChart';
import { AnimatedNumber } from '../components/AnimatedNumber';
import { PixelArrowUpRightIcon, PixelCloudSunIcon } from '../components/PixelIcons';
import { SolentraRadialGauge } from '../components/SolentraRadialGauge';
import { TimeSeriesChart } from '../components/TimeSeriesChart';
import { useLanguage } from '../i18n';
import { useTheme } from '../theme';
import type { User } from '../types';

interface ISolarStatus {
  config: {
    appName: string;
    gatewayUrl: string;
    hasAppkey: boolean;
    appkeyMasked: string;
    hasAccessKey: boolean;
    cloudId: string;
    applicationId: string;
    redirectUri: string;
    pollIntervalSec: number;
    mqttEnabled: boolean;
    isEnabled: boolean;
    oauthAuthorizeUrl: string | null;
  };
  token: {
    hasToken: boolean;
    expiresAt: string | null;
    refreshExpiresAt: string | null;
    authPsList: string[];
    lastRefreshedAt: string | null;
    lastError: string | null;
  };
  counts: { plants: number; devices: number };
  runtime: {
    isSyncing: boolean;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    mqttConnected: boolean;
  };
}

interface ISolarPlant {
  psId: number;
  psName: string;
  onlineStatus: number | null;
  psFaultStatus: number | null;
  psLocation: string | null;
  installDate: string | null;
  recordedAt: string | null;
  powerW: number | null;
  pvActivePowerW: number | null;
  inverterAcPowerW: number | null;
  yieldTodayWh: number | null;
  yieldTotalWh: number | null;
  eqHours: number | null;
  prRatio: number | null;
  ambientTempC: number | null;
  moduleTempC: number | null;
  irradianceWm2: number | null;
}

interface ISolarDevice {
  psKey: string;
  psId: number;
  deviceSn: string;
  deviceName: string;
  deviceType: number;
  typeName: string | null;
  deviceModelCode: string | null;
  devStatus: string | null;
  devFaultStatus: number | null;
  recordedAt: string | null;
  activePowerW: number | null;
  dcPowerW: number | null;
  powerFactor: number | null;
  yieldTodayWh: number | null;
  yieldTotalWh: number | null;
  vA: number | null;
  vB: number | null;
  vC: number | null;
  iA: number | null;
  iB: number | null;
  iC: number | null;
  freqHz: number | null;
  internalTempC: number | null;
}

interface ISolarHistoryRow {
  recordedAt: string;
  source: string;
  powerW?: number | null;
  pvActivePowerW?: number | null;
  activePowerW?: number | null;
  dcPowerW?: number | null;
  yieldTodayWh?: number | null;
  vA?: number | null;
  iA?: number | null;
  freqHz?: number | null;
}

type TabKey = 'overview' | 'history' | 'settings';
type FleetChartMode = 'power' | 'today' | 'total';
type PhaseChartMode = 'voltage' | 'current';

const PREFERRED_ORDER = [
  'SG20RT|Bdg.AdminNew',
  'SG20RT|WKSP',
  'SG50CX|H2',
  'SG25RT|Outfall',
];

export function ISolarCloudPage({
  user,
  lastISolarUpdate,
}: {
  user: User;
  lastISolarUpdate: string | null;
}) {
  const { tx } = useLanguage();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const [tab, setTab] = useState<TabKey>('overview');
  const [status, setStatus] = useState<ISolarStatus | null>(null);
  const [plants, setPlants] = useState<ISolarPlant[]>([]);
  const [devices, setDevices] = useState<ISolarDevice[]>([]);
  const [loadingPage, setLoadingPage] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Interactive chart states
  const [fleetMode, setFleetMode] = useState<FleetChartMode>('power');
  const [phaseMode, setPhaseMode] = useState<PhaseChartMode>('voltage');
  const [selectedInvKey, setSelectedInvKey] = useState<string>('');

  // Settings form
  const [appName, setAppName] = useState('PLTS Cilegon gedung workshop');
  const [gatewayUrl, setGatewayUrl] = useState('https://gateway.isolarcloud.com.hk');
  const [appkey, setAppkey] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [cloudId, setCloudId] = useState('2');
  const [applicationId, setApplicationId] = useState('');
  const [redirectUri, setRedirectUri] = useState('http://localhost:3001/api/isolar/oauth/callback');
  const [pollIntervalSec, setPollIntervalSec] = useState(300);
  const [mqttEnabled, setMqttEnabled] = useState(false);
  const [isEnabled, setIsEnabled] = useState(false);
  const [authCode, setAuthCode] = useState('');
  const [busy, setBusy] = useState(false);

  // History state
  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString().slice(0, 10);
  const [histKind, setHistKind] = useState<'plant' | 'device'>('plant');
  const [histTarget, setHistTarget] = useState('');
  const [histStart, setHistStart] = useState(today);
  const [histEnd, setHistEnd] = useState(today);
  const [histRows, setHistRows] = useState<ISolarHistoryRow[]>([]);
  const [histLoading, setHistLoading] = useState(false);

  // Backfill state
  const [bfStart, setBfStart] = useState(yesterday);
  const [bfEnd, setBfEnd] = useState(yesterday);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const availableTabs: Array<{ id: TabKey; label: string; Icon: typeof Sun }> = [
    { id: 'overview', label: tx('Ringkasan & Analitik Fleet', 'Fleet Overview & Analytics'), Icon: Sun },
    { id: 'history', label: tx('Histori & Ekspor', 'History & Export'), Icon: History },
    ...(user.level <= 2
      ? [
          {
            id: 'settings' as const,
            label: tx('Konfigurasi & OAuth2.0', 'Configuration & OAuth2.0'),
            Icon: Settings,
          },
        ]
      : []),
  ];

  const getInverterMeta = (name: string, model?: string | null) => {
    const upper = `${name} ${model ?? ''}`.toUpperCase();
    if (upper.includes('ADMIN')) return { ratedKw: 20, short: 'AdminNew', image: '/img/ADMIN.jpg', location: tx('Gedung Admin Baru', 'New Admin Building') };
    if (upper.includes('WKSP') || upper.includes('WORKSHOP')) return { ratedKw: 20, short: 'WKSP', image: '/img/WS.jpg', location: tx('Gedung Workshop', 'Workshop Building') };
    if (upper.includes('H2') || upper.includes('50CX')) return { ratedKw: 50, short: 'H2 Plant', image: '/img/pltgu.jpg', location: tx('Gedung H2 Plant', 'H2 Plant Building') };
    if (upper.includes('OUTFALL') || upper.includes('25RT') || upper.includes('25CX')) return { ratedKw: 25, short: 'Outfall', image: '/img/gedung1.jpg', location: tx('Area Outfall', 'Outfall Area') };
    const m = upper.match(/SG(\d+)/);
    return { ratedKw: m ? Number(m[1]) : 25, short: name.slice(0, 10), image: '/img/pltgu.jpg', location: 'PLTGU Cilegon' };
  };

  const getStatusMeta = (devStatus: string | null, faultStatus: number | null) => {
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

  const inverterDevices = useMemo(() => {
    return [...devices.filter((d) => d.deviceType === 1)].sort((a, b) => {
      const ia = PREFERRED_ORDER.findIndex((n) => a.deviceName.toLowerCase().includes(n.toLowerCase()));
      const ib = PREFERRED_ORDER.findIndex((n) => b.deviceName.toLowerCase().includes(n.toLowerCase()));
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.deviceName.localeCompare(b.deviceName);
    });
  }, [devices]);

  const activeInverter = useMemo(() => {
    return (
      inverterDevices.find((d) => d.psKey === selectedInvKey) ??
      inverterDevices.find((d) => String(d.devStatus ?? '') !== '0') ??
      inverterDevices[0] ??
      null
    );
  }, [inverterDevices, selectedInvKey]);

  const loadAll = async () => {
    const [st, ov] = await Promise.all([
      apiFetch<ISolarStatus>('/api/isolar/status'),
      apiFetch<{ plants: ISolarPlant[]; devices: ISolarDevice[] }>('/api/isolar/overview'),
    ]);
    setStatus(st);
    setPlants(ov.plants);
    setDevices(ov.devices);

    setAppName(st.config.appName);
    setGatewayUrl(st.config.gatewayUrl);
    setCloudId(st.config.cloudId);
    setApplicationId(st.config.applicationId);
    setRedirectUri(st.config.redirectUri);
    setPollIntervalSec(st.config.pollIntervalSec);
    setMqttEnabled(st.config.mqttEnabled);
    setIsEnabled(st.config.isEnabled);

    const invs = ov.devices.filter((d) => d.deviceType === 1);
    const params = new URLSearchParams(window.location.search);
    const devParam = params.get('device');
    if (devParam && invs.some((d) => d.psKey === devParam)) {
      setSelectedInvKey(devParam);
    } else if (!selectedInvKey && invs.length > 0) {
      const firstOnline = invs.find((d) => String(d.devStatus ?? '') !== '0') ?? invs[0];
      setSelectedInvKey(firstOnline.psKey);
    }

    if (!histTarget) {
      if (devParam) {
        setHistKind('device');
        setHistTarget(devParam);
      } else if (ov.plants[0]) {
        setHistKind('plant');
        setHistTarget(String(ov.plants[0].psId));
      } else if (invs[0]) {
        setHistKind('device');
        setHistTarget(invs[0].psKey);
      }
    }

    // Default history dates to latest recorded timestamp if available
    const latestStamp = ov.plants[0]?.recordedAt ?? invs[0]?.recordedAt;
    if (latestStamp) {
      const latestDay = new Date(latestStamp).toISOString().slice(0, 10);
      setHistStart((prev) => (prev === today ? latestDay : prev));
      setHistEnd((prev) => (prev === today ? latestDay : prev));
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthRes = params.get('oauth');
    if (oauthRes === 'success') {
      setNotice('Otorisasi OAuth2.0 iSolarCloud berhasil dan sinkronisasi aktif.');
    } else if (oauthRes === 'error') {
      setError(`Otorisasi OAuth2.0 gagal: ${params.get('msg') ?? 'unknown'}`);
    }
    loadAll()
      .catch((e) => setError(e instanceof Error ? e.message : 'Gagal memuat status iSolarCloud'))
      .finally(() => setLoadingPage(false));
  }, []);

  useEffect(() => {
    if (lastISolarUpdate) {
      loadAll().catch(() => {});
    }
  }, [lastISolarUpdate]);

  const loadHistory = async (
    kindOverride?: 'plant' | 'device',
    targetOverride?: string,
    startOverride?: string,
    endOverride?: string
  ) => {
    const k = kindOverride ?? histKind;
    const t = targetOverride ?? histTarget;
    const s = startOverride ?? histStart;
    const e = endOverride ?? histEnd;
    if (!t) return;
    setHistLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ rows: ISolarHistoryRow[] }>(
        `/api/isolar/history?kind=${k}&target=${encodeURIComponent(t)}&start=${s}&end=${e}`
      );
      setHistRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat histori iSolarCloud');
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
      await apiFetch('/api/isolar/config', {
        method: 'PUT',
        body: JSON.stringify({
          appName,
          gatewayUrl,
          appkey: appkey || undefined,
          accessKey: accessKey || undefined,
          cloudId,
          applicationId,
          redirectUri,
          pollIntervalSec,
          mqttEnabled,
          isEnabled,
        }),
      });
      setAppkey('');
      setAccessKey('');
      setNotice('Konfigurasi iSolarCloud tersimpan.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan konfigurasi');
    } finally {
      setBusy(false);
    }
  };

  const handleExchangeCode = async () => {
    if (!authCode.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiFetch('/api/isolar/oauth/exchange', {
        method: 'POST',
        body: JSON.stringify({ code: authCode.trim() }),
      });
      setAuthCode('');
      setNotice('Access Token dan Refresh Token berhasil didapatkan.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menukar authorization code');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ plants: number; devices: number }>('/api/isolar/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setNotice(`Sinkronisasi selesai: ${res.plants} plant, ${res.devices} device.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sinkronisasi gagal');
    } finally {
      setBusy(false);
    }
  };

  const handleBackfill = async () => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await apiFetch<{ plantRows: number; deviceRows: number }>(
        '/api/isolar/backfill',
        {
          method: 'POST',
          body: JSON.stringify({ startDate: bfStart, endDate: bfEnd, minuteInterval: '5' }),
        }
      );
      setNotice(`Backfill selesai: ${res.plantRows} baris plant, ${res.deviceRows} baris device.`);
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

  // Fleet Comparison Chart Option
  const fleetChartOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const labels = inverterDevices.map((d) => getInverterMeta(d.deviceName, d.deviceModelCode).short);

    if (fleetMode === 'power') {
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
        grid: { left: 44, right: 16, top: 34, bottom: 26 },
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
            name: tx('Kapasitas (kW)', 'Rated (kW)'),
            type: 'bar',
            barGap: '-100%',
            barWidth: 26,
            z: 1,
            itemStyle: {
              color: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
              borderRadius: [6, 6, 0, 0],
            },
            data: inverterDevices.map((d) => getInverterMeta(d.deviceName, d.deviceModelCode).ratedKw),
          },
          {
            name: tx('Daya AC (kW)', 'AC Power (kW)'),
            type: 'bar',
            barWidth: 14,
            z: 3,
            itemStyle: {
              borderRadius: [5, 5, 0, 0],
              color: (params) => {
                const inv = inverterDevices[params.dataIndex];
                return inv?.psKey === activeInverter?.psKey ? '#3B38F2' : '#6366F1';
              },
            },
            data: inverterDevices.map((d) => {
              const offline = String(d.devStatus ?? '') === '0';
              return offline || d.activePowerW == null ? 0 : Number((d.activePowerW / 1000).toFixed(2));
            }),
          },
          {
            name: tx('Daya DC (kW)', 'DC Power (kW)'),
            type: 'bar',
            barWidth: 10,
            barGap: '15%',
            z: 2,
            itemStyle: { color: '#0EA5E9', borderRadius: [4, 4, 0, 0] },
            data: inverterDevices.map((d) => {
              const offline = String(d.devStatus ?? '') === '0';
              return offline || d.dcPowerW == null ? 0 : Number((d.dcPowerW / 1000).toFixed(2));
            }),
          },
        ],
      };
    }

    const isToday = fleetMode === 'today';
    const unit = isToday ? 'kWh' : 'MWh';
    const vals = inverterDevices.map((d) => {
      if (isToday) {
        const offline = String(d.devStatus ?? '') === '0';
        return offline || d.yieldTodayWh == null ? 0 : Number((d.yieldTodayWh / 1000).toFixed(2));
      }
      return d.yieldTotalWh == null ? 0 : Number((d.yieldTotalWh / 1000000).toFixed(2));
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
      grid: { left: 48, right: 16, top: 24, bottom: 26 },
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
          name: isToday ? tx('Hasil Hari Ini (kWh)', 'Today Yield (kWh)') : tx('Total Kumulatif (MWh)', 'Total Yield (MWh)'),
          type: 'bar',
          barWidth: 28,
          itemStyle: {
            borderRadius: [8, 8, 0, 0],
            color: (params) => {
              const inv = inverterDevices[params.dataIndex];
              return inv?.psKey === activeInverter?.psKey ? '#3B38F2' : '#7C79FF';
            },
          },
          label: {
            show: true,
            position: 'top',
            color: textMuted,
            fontSize: 11,
            formatter: `{c} ${unit}`,
          },
          data: vals,
        },
      ],
    };
  }, [inverterDevices, fleetMode, activeInverter?.psKey, isDark, tx]);

  // 3-Phase Electrical Balance Chart for Selected Inverter
  const phaseChartOption = useMemo<echarts.EChartsOption>(() => {
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    const inv = activeInverter;
    const isOffline = !inv || String(inv.devStatus ?? '') === '0';
    const isV = phaseMode === 'voltage';
    const values = isOffline
      ? [0, 0, 0]
      : isV
        ? [inv.vA ?? 0, inv.vB ?? 0, inv.vC ?? 0]
        : [inv.iA ?? 0, inv.iB ?? 0, inv.iC ?? 0];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        textStyle: { color: textPrimary, fontSize: 12 },
      },
      grid: { left: 46, right: 16, top: 26, bottom: 26 },
      xAxis: {
        type: 'category',
        data: isV ? ['Fasa A (V)', 'Fasa B (V)', 'Fasa C (V)'] : ['Arus A (A)', 'Arus B (A)', 'Arus C (A)'],
        axisLine: { lineStyle: { color: splitColor } },
        axisLabel: { color: textPrimary, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        name: isV ? 'V' : 'A',
        min: isV ? (val) => Math.max(0, Math.floor((val.min - 20) / 10) * 10) : 0,
        nameTextStyle: { color: textMuted, fontSize: 10 },
        axisLabel: { color: textMuted, fontSize: 11 },
        splitLine: { lineStyle: { color: splitColor } },
      },
      series: [
        {
          name: isV ? tx('Tegangan Fasa', 'Phase Voltage') : tx('Arus Fasa', 'Phase Current'),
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
            formatter: (p) => `${Number(p.value ?? 0).toFixed(isV ? 1 : 2)} ${isV ? 'V' : 'A'}`,
          },
          markLine: isV
            ? {
                silent: true,
                symbol: 'none',
                lineStyle: { type: 'dashed', color: '#F59E0B', width: 1.5 },
                label: { formatter: '230 V', color: '#F59E0B', fontSize: 10 },
                data: [{ yAxis: 230 }],
              }
            : undefined,
          data: values.map((v) => Number(v.toFixed(2))),
        },
      ],
    };
  }, [activeInverter, phaseMode, isDark, tx]);

  const plant0 = plants[0];
  const onlineCount = inverterDevices.filter((d) => String(d.devStatus ?? '') !== '0').length;
  const activeInvEff =
    activeInverter &&
    String(activeInverter.devStatus ?? '') !== '0' &&
    activeInverter.activePowerW &&
    activeInverter.dcPowerW &&
    activeInverter.dcPowerW > 0
      ? (activeInverter.activePowerW / activeInverter.dcPowerW) * 100
      : null;

  return (
    <div className="space-y-6">
      {/* Clean Editorial Header + Hardware LED Bar */}
      <div className="sp-liquid-glass rounded-[24px] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--sp-text-muted)]">
                <PixelCloudSunIcon className="h-3.5 w-3.5 text-[var(--sp-core)]" />
                Sungrow iSolarCloud · OpenAPI
              </span>
              {inverterDevices.length > 0 && (
                <>
                  <span className="h-3 w-px bg-[var(--sp-border)]" aria-hidden="true" />
                  <div className="inline-flex items-center gap-2">
                    <span className="inline-flex items-center gap-[3px]" aria-hidden="true">
                      {inverterDevices.map((inv) => {
                        const st = getStatusMeta(inv.devStatus, inv.devFaultStatus);
                        return <span key={inv.psKey} className={`h-3 w-[5px] rounded-[1px] ${st.barCls}`} />;
                      })}
                    </span>
                    <span className="tabular-num text-[11px] font-medium text-[var(--sp-text-muted)]">
                      <strong className="font-semibold text-[var(--sp-text)]">{onlineCount}</strong>/
                      {inverterDevices.length} {tx('inverter aktif', 'inverters live')}
                    </span>
                  </div>
                </>
              )}
            </div>
            <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[var(--sp-text)] leading-tight">
              {plant0?.psName ?? tx('Pemantauan PLTS iSolarCloud', 'iSolarCloud Solar Monitoring')}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--sp-text-muted)]">
              {tx(
                'Analitik 4 inverter Sungrow, keseimbangan 3-fasa, histori 5-menitan, dan sinkronisasi OAuth2.0.',
                '4-inverter Sungrow analytics, 3-phase balance, 5-minute history, and OAuth2.0 synchronization.'
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {user.level <= 2 && status?.token.hasToken && (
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
        </div>

        {/* Crisp KPI Strip + Segmented Tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-t border-[var(--sp-border)] pt-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6">
            <div>
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Daya Plant', 'Plant Power')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-core)]">
                <AnimatedNumber value={plant0?.powerW != null ? plant0.powerW / 1000 : null} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kW</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Hasil Hari Ini', 'Today Yield')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={plant0?.yieldTodayWh != null ? plant0.yieldTodayWh / 1000 : null} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">kWh</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Total Kumulatif', 'Total Yield')}</div>
              <div className="tabular-num text-xl font-medium text-[var(--sp-text)]">
                <AnimatedNumber value={plant0?.yieldTotalWh != null ? plant0.yieldTotalWh / 1000000 : null} decimals={2} />
                <span className="ml-1 text-xs font-normal text-[var(--sp-text-muted)]">MWh</span>
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--sp-border)] sm:pl-5">
              <div className="text-[11px] text-[var(--sp-text-muted)]">{tx('Status Token', 'OAuth Status')}</div>
              <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--sp-text)]">
                <span
                  className={`h-[6px] w-[6px] rounded-[1px] ${
                    status?.token.hasToken ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  aria-hidden="true"
                />
                <span>{status?.token.hasToken ? tx('Terhubung', 'Connected') : tx('Perlu OAuth', 'Needs OAuth')}</span>
              </div>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Navigasi modul iSolarCloud"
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
                  id={`isolar-tab-${t.id}`}
                  aria-selected={selected}
                  aria-controls={`isolar-panel-${t.id}`}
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

      {/* TAB 1: OVERVIEW & INTERACTIVE FLEET ANALYTICS */}
      {tab === 'overview' && (
        <div role="tabpanel" id="isolar-panel-overview" aria-labelledby="isolar-tab-overview" className="space-y-6">
          {loadingPage ? (
            <div className="sp-liquid-glass rounded-[24px] p-8 text-center text-xs text-[var(--sp-text-muted)]">
              {tx('Memuat data plant dan inverter iSolarCloud...', 'Loading iSolarCloud plant and inverter data...')}
            </div>
          ) : plants.length === 0 ? (
            <div className="sp-liquid-glass rounded-[24px] border border-dashed border-[var(--sp-border-strong)] p-10 text-center space-y-3">
              <CloudSun className="h-10 w-10 text-[var(--sp-core)] mx-auto" aria-hidden="true" />
              <div className="text-sm font-bold text-[var(--sp-text)]">
                {tx('Belum Ada Data Plant iSolarCloud', 'No iSolarCloud Plant Data Yet')}
              </div>
              <p className="text-xs text-[var(--sp-text-muted)] max-w-md mx-auto">
                {tx(
                  'Buka tab Konfigurasi & OAuth2.0 untuk mengisi AppKey dan Secret Key Sungrow, lalu selesaikan otorisasi.',
                  'Open Configuration & OAuth2.0 to enter your Sungrow AppKey and Secret Key and authorize access.'
                )}
              </p>
              {user.level <= 2 && (
                <button
                  type="button"
                  onClick={() => setTab('settings')}
                  className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 text-xs font-semibold"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  {tx('Buka Konfigurasi', 'Open Configuration')}
                </button>
              )}
            </div>
          ) : (
            <>
              {/* INTERACTIVE FLEET ANALYTICS CHARTS */}
              {inverterDevices.length > 0 && (
                <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Chart 1: Fleet Comparison & Capacity Utilization */}
                  <article className="lg:col-span-7 sp-liquid-glass rounded-[24px] p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                          {tx('Perbandingan Kinerja 4 Inverter', '4-Inverter Performance Comparison')}
                        </h2>
                        <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
                          {tx(
                            'Klik batang inverter untuk melihat diagnostik 3-fasa di sebelah kanan.',
                            'Click any inverter bar to inspect its 3-phase diagnostics on the right.'
                          )}
                        </p>
                      </div>

                      <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                        {(
                          [
                            { id: 'power', label: tx('AC vs DC', 'AC vs DC') },
                            { id: 'today', label: tx('Hari Ini', 'Today') },
                            { id: 'total', label: tx('Kumulatif', 'Total') },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setFleetMode(m.id)}
                            className={`min-h-[30px] rounded-full px-3 text-[11px] font-semibold transition-all ${
                              fleetMode === m.id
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
                      option={fleetChartOption}
                      resetKey={fleetMode}
                      height={250}
                      onPointClick={({ dataIndex }) => {
                        if (dataIndex !== undefined && inverterDevices[dataIndex]) {
                          setSelectedInvKey(inverterDevices[dataIndex].psKey);
                        }
                      }}
                    />
                  </article>

                  {/* Chart 2: 3-Phase Voltage / Current Balance for Selected Inverter */}
                  <article className="lg:col-span-5 sp-liquid-glass rounded-[24px] p-5 flex flex-col justify-between gap-4">
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                            {tx('Keseimbangan 3-Fasa', '3-Phase Balance')}
                          </h2>
                          <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
                            {activeInverter?.deviceName ?? '--'}
                            {activeInvEff ? ` · ${tx('Efisiensi', 'Eff')} ${activeInvEff.toFixed(1)}%` : ''}
                          </p>
                        </div>

                        <div className="inline-flex rounded-full bg-[var(--sp-surface-2)] p-1">
                          <button
                            type="button"
                            onClick={() => setPhaseMode('voltage')}
                            className={`min-h-[28px] rounded-full px-3 text-[11px] font-semibold ${
                              phaseMode === 'voltage'
                                ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                                : 'text-[var(--sp-text-muted)]'
                            }`}
                          >
                            {tx('Tegangan (V)', 'Voltage (V)')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setPhaseMode('current')}
                            className={`min-h-[28px] rounded-full px-3 text-[11px] font-semibold ${
                              phaseMode === 'current'
                                ? 'bg-[var(--sp-surface)] text-[var(--sp-text)] shadow-xs'
                                : 'text-[var(--sp-text-muted)]'
                            }`}
                          >
                            {tx('Arus (A)', 'Current (A)')}
                          </button>
                        </div>
                      </div>

                      {/* Inverter Selector Strip */}
                      <div className="flex flex-wrap gap-1.5">
                        {inverterDevices.map((inv) => {
                          const meta = getInverterMeta(inv.deviceName, inv.deviceModelCode);
                          const st = getStatusMeta(inv.devStatus, inv.devFaultStatus);
                          const active = inv.psKey === activeInverter?.psKey;
                          return (
                            <button
                              key={inv.psKey}
                              type="button"
                              onClick={() => setSelectedInvKey(inv.psKey)}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium border transition-colors ${
                                active
                                  ? 'border-[var(--sp-core)] bg-[var(--sp-core-soft)] text-[var(--sp-core-soft-text)] font-semibold'
                                  : 'border-[var(--sp-border)] bg-[var(--sp-surface-2)] text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                              }`}
                            >
                              <span className={`h-[5px] w-[5px] rounded-[1px] ${st.squareCls}`} aria-hidden="true" />
                              {meta.short}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <AnalyticsChart option={phaseChartOption} resetKey={`${phaseMode}-${activeInverter?.psKey ?? ''}`} height={205} />
                  </article>
                </section>
              )}

              {/* 4 INDIVIDUAL SOLENTRA INVERTER CARDS */}
              {inverterDevices.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-medium text-[var(--sp-text)]">
                      {tx('Detail 4 Unit Inverter Sungrow', '4 Sungrow Inverter Units')}
                    </h2>
                    <span className="text-xs text-[var(--sp-text-muted)]">
                      {tx('Klik kartu untuk menyinkronkan grafik 3-fasa di atas.', 'Click any card to inspect its 3-phase chart above.')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    {inverterDevices.map((inv) => {
                      const meta = getInverterMeta(inv.deviceName, inv.deviceModelCode);
                      const st = getStatusMeta(inv.devStatus, inv.devFaultStatus);
                      const isOffline = st.isOffline;
                      const isSelected = inv.psKey === activeInverter?.psKey;
                      const acKw = !isOffline && inv.activePowerW != null ? inv.activePowerW / 1000 : 0;
                      const dcKw = !isOffline && inv.dcPowerW != null ? inv.dcPowerW / 1000 : null;
                      const todayKwh = !isOffline && inv.yieldTodayWh != null ? inv.yieldTodayWh / 1000 : 0;
                      const totalMwh = inv.yieldTotalWh != null ? inv.yieldTotalWh / 1000000 : null;
                      const loadPct = meta.ratedKw > 0 ? Math.min(100, (acKw / meta.ratedKw) * 100) : 0;
                      const todayMax = Math.max(meta.ratedKw * 4, Math.ceil((todayKwh + 10) / 20) * 20);
                      const todayPct = !isOffline ? Math.min(100, Math.max(todayKwh > 0 ? 6 : 0, (todayKwh / todayMax) * 100)) : 0;

                      return (
                        <article
                          key={inv.psKey}
                          onClick={() => setSelectedInvKey(inv.psKey)}
                          className={`cursor-pointer sp-liquid-glass rounded-[24px] p-4 flex flex-col justify-between gap-3.5 ${
                            isOffline ? 'opacity-80' : ''
                          } ${isSelected ? 'ring-1 ring-[var(--sp-core)]' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={meta.image}
                                alt={inv.deviceName}
                                width={40}
                                height={40}
                                loading="lazy"
                                className={`h-10 w-10 rounded-xl object-cover border border-[var(--sp-border)] shrink-0 ${
                                  isOffline ? 'grayscale opacity-70' : ''
                                }`}
                              />
                              <div className="min-w-0">
                                <h3 className="text-[13px] font-semibold text-[var(--sp-text)] truncate" title={inv.deviceName}>
                                  {inv.deviceName}
                                </h3>
                                <p className="text-[11px] text-[var(--sp-text-muted)] truncate">
                                  {inv.deviceModelCode ?? 'Sungrow'} · {meta.location}
                                </p>
                              </div>
                            </div>
                            <span className={`inline-flex items-center gap-1.5 pt-0.5 text-[11px] font-medium shrink-0 ${st.textCls}`}>
                              <span className={`h-[6px] w-[6px] rounded-[1px] ${st.squareCls}`} aria-hidden="true" />
                              {st.label}
                            </span>
                          </div>

                          <div className="sp-liquid-glass-subtle rounded-2xl py-2 px-2">
                            <SolentraRadialGauge
                              value={isOffline ? null : acKw}
                              max={meta.ratedKw}
                              unit="kW"
                              decimals={2}
                              muted={isOffline}
                              tone={st.isFault ? 'rose' : 'cobalt'}
                              sublabel={
                                isOffline
                                  ? tx('Inverter Offline', 'Inverter Offline')
                                  : `${loadPct.toFixed(1)}% · / ${meta.ratedKw} kW`
                              }
                              caption={tx('Daya Aktif AC', 'AC Active Power')}
                            />
                          </div>

                          <div className="space-y-1.5">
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
                                style={{ width: `${todayPct}%`, transition: 'width 700ms ease' }}
                              />
                            </div>
                          </div>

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

                          <div className="flex items-center justify-between border-t border-[var(--sp-border)] pt-2.5 text-[11px]">
                            <span className="tabular-num text-[var(--sp-text-muted)]">
                              Total{' '}
                              <strong className="font-semibold text-[var(--sp-text)]">
                                <AnimatedNumber value={totalMwh} decimals={2} /> MWh
                              </strong>
                            </span>
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setHistKind('device');
                                setHistTarget(inv.psKey);
                                setTab('history');
                              }}
                              className="inline-flex items-center gap-1 font-semibold text-[var(--sp-core)] hover:underline"
                            >
                              <span>{tx('Histori', 'History')}</span>
                              <PixelArrowUpRightIcon className="h-3 w-3" />
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Full Technical Device Table */}
              <section className="sp-liquid-glass rounded-[24px] overflow-hidden">
                <div className="border-b border-[var(--sp-border)] px-5 py-3.5 flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-[var(--sp-text)]">
                    {tx('Seluruh Perangkat Sungrow', 'All Sungrow Devices')} ({devices.length})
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
                        <th className="px-4 py-2.5 font-semibold">{tx('Nama / Model', 'Name / Model')}</th>
                        <th className="px-4 py-2.5 font-semibold">SN / ps_key</th>
                        <th className="px-4 py-2.5 font-semibold">Status</th>
                        <th className="px-4 py-2.5 text-right font-semibold">AC (kW)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">DC (kW)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">{tx('Hari Ini (kWh)', 'Today (kWh)')}</th>
                        <th className="px-4 py-2.5 text-right font-semibold">Freq (Hz)</th>
                        <th className="px-4 py-2.5 text-right font-semibold">{tx('Suhu (°C)', 'Temp (°C)')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--sp-border)] tabular-num">
                      {devices.map((d) => {
                        const st = getStatusMeta(d.devStatus, d.devFaultStatus);
                        return (
                          <tr key={d.psKey} className="hover:bg-[var(--sp-surface-2)]">
                            <td className="px-4 py-2.5">
                              <div className="font-semibold text-[var(--sp-text)]">{d.deviceName}</div>
                              <div className="text-[11px] text-[var(--sp-text-muted)]">
                                {d.typeName ?? `Type ${d.deviceType}`}
                                {d.deviceModelCode ? ` · ${d.deviceModelCode}` : ''}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-[var(--sp-text-muted)]">
                              <div>{d.deviceSn || '--'}</div>
                              <div className="text-[11px]">{d.psKey}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <span className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${st.textCls}`}>
                                <span className={`h-[6px] w-[6px] rounded-[1px] ${st.squareCls}`} aria-hidden="true" />
                                {st.label}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-[var(--sp-core)]">
                              {!st.isOffline && d.activePowerW != null ? fmtNum(d.activePowerW / 1000, 2) : '--'}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[var(--sp-text)]">
                              {!st.isOffline && d.dcPowerW != null ? fmtNum(d.dcPowerW / 1000, 2) : '--'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold text-[var(--sp-text)]">
                              {!st.isOffline && d.yieldTodayWh != null ? fmtNum(d.yieldTodayWh / 1000, 2) : '--'}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[var(--sp-text-muted)]">
                              {!st.isOffline ? fmtNum(d.freqHz, 2) : '--'}
                            </td>
                            <td className="px-4 py-2.5 text-right text-[var(--sp-text-muted)]">
                              {!st.isOffline ? fmtNum(d.internalTempC, 1) : '--'}
                            </td>
                          </tr>
                        );
                      })}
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
        <div role="tabpanel" id="isolar-panel-history" aria-labelledby="isolar-tab-history" className="space-y-4">
          <div className="sp-liquid-glass rounded-[22px] p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="isolar-hist-kind" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Tipe', 'Type')}
                </label>
                <select
                  id="isolar-hist-kind"
                  value={histKind}
                  onChange={(e) => {
                    const k = e.target.value as 'plant' | 'device';
                    setHistKind(k);
                    setHistTarget(k === 'plant' ? String(plants[0]?.psId ?? '') : inverterDevices[0]?.psKey ?? '');
                  }}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  <option value="plant">Plant</option>
                  <option value="device">Inverter</option>
                </select>
              </div>
              <div>
                <label htmlFor="isolar-hist-target" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Target
                </label>
                <select
                  id="isolar-hist-target"
                  value={histTarget}
                  onChange={(e) => setHistTarget(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  {histKind === 'plant'
                    ? plants.map((p) => (
                        <option key={p.psId} value={String(p.psId)}>
                          {p.psName} ({p.psId})
                        </option>
                      ))
                    : inverterDevices.map((d) => (
                        <option key={d.psKey} value={d.psKey}>
                          {d.deviceName} ({d.deviceSn})
                        </option>
                      ))}
                </select>
              </div>
              <div>
                <label htmlFor="isolar-hist-start" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Dari', 'From')}
                </label>
                <input
                  id="isolar-hist-start"
                  type="date"
                  value={histStart}
                  onChange={(e) => setHistStart(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="isolar-hist-end" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  {tx('Sampai', 'To')}
                </label>
                <input
                  id="isolar-hist-end"
                  type="date"
                  value={histEnd}
                  onChange={(e) => setHistEnd(e.target.value)}
                  className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <button
                type="button"
                onClick={() => loadHistory()}
                disabled={histLoading || !histTarget}
                className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                {histLoading ? tx('Memuat...', 'Loading...') : tx('Tampilkan', 'Show')}
              </button>
            </div>

            {histTarget && (
              <a
                href={`/api/isolar/export.xlsx?kind=${histKind}&target=${encodeURIComponent(histTarget)}&start=${histStart}&end=${histEnd}`}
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
                {tx('Memuat data histori iSolarCloud...', 'Loading iSolarCloud history...')}
              </div>
            ) : histRows.length > 0 ? (
              <TimeSeriesChart
                title={`iSolarCloud ${histKind === 'plant' ? 'Plant' : 'Inverter'}: ${histTarget} (${histStart} - ${histEnd})`}
                series={
                  histKind === 'plant'
                    ? [
                        {
                          name: 'Plant Power (kW)',
                          color: '#3B38F2',
                          area: true,
                          data: histRows.map((r) => [r.recordedAt, r.powerW != null ? Number((r.powerW / 1000).toFixed(2)) : null]),
                        },
                        {
                          name: 'PV Active Power (kW)',
                          color: '#0EA5E9',
                          data: histRows.map((r) => [r.recordedAt, r.pvActivePowerW != null ? Number((r.pvActivePowerW / 1000).toFixed(2)) : null]),
                        },
                      ]
                    : [
                        {
                          name: 'AC Active Power (kW)',
                          color: '#3B38F2',
                          area: true,
                          data: histRows.map((r) => [r.recordedAt, r.activePowerW != null ? Number((r.activePowerW / 1000).toFixed(2)) : null]),
                        },
                        {
                          name: 'DC Power (kW)',
                          color: '#0EA5E9',
                          data: histRows.map((r) => [r.recordedAt, r.dcPowerW != null ? Number((r.dcPowerW / 1000).toFixed(2)) : null]),
                        },
                      ]
                }
              />
            ) : (
              <div className="py-12 text-center text-xs text-[var(--sp-text-muted)]">
                {tx(
                  `Belum ada titik data pada ${histStart} s.d. ${histEnd}. Pilih tanggal sinkronisasi terakhir atau jalankan Backfill.`,
                  `No data points from ${histStart} to ${histEnd}. Choose the latest sync date or run Backfill.`
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: SETTINGS & OAUTH2.0 (ADMIN ONLY) */}
      {tab === 'settings' && user.level <= 2 && (
        <div role="tabpanel" id="isolar-panel-settings" aria-labelledby="isolar-tab-settings" className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveConfig}
            className="sp-liquid-glass rounded-[24px] p-6 space-y-4"
          >
            <h2 className="text-sm font-bold text-[var(--sp-text)]">1. Kredensial Aplikasi &amp; Poller</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="cfg-appname" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Nama Aplikasi
                </label>
                <input
                  id="cfg-appname"
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="cfg-gateway" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Gateway Domain
                </label>
                <select
                  id="cfg-gateway"
                  value={gatewayUrl}
                  onChange={(e) => setGatewayUrl(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                >
                  <option value="https://gateway.isolarcloud.com.hk">International (.com.hk)</option>
                  <option value="https://gateway.isolarcloud.com">China (.com)</option>
                  <option value="https://gateway.isolarcloud.eu">Europe (.eu)</option>
                  <option value="https://augateway.isolarcloud.com">Australia (au)</option>
                  <option value="https://gateway.isolarcloud.in">India (.in)</option>
                </select>
              </div>
              <div>
                <label htmlFor="cfg-appkey" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  AppKey {status?.config.hasAppkey && `(${status.config.appkeyMasked})`}
                </label>
                <input
                  id="cfg-appkey"
                  type="text"
                  value={appkey}
                  onChange={(e) => setAppkey(e.target.value)}
                  placeholder={status?.config.hasAppkey ? 'Kosongkan jika tetap' : 'Masukkan AppKey'}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="cfg-secret" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Secret Key (x-access-key)
                </label>
                <input
                  id="cfg-secret"
                  type="password"
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder={status?.config.hasAccessKey ? 'Tersimpan (kosongkan jika tetap)' : 'Masukkan Secret key'}
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div>
                <label htmlFor="cfg-appid" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                  Application ID
                </label>
                <input
                  id="cfg-appid"
                  type="text"
                  value={applicationId}
                  onChange={(e) => setApplicationId(e.target.value)}
                  placeholder="Angka applicationId"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="cfg-cloudid" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                    Cloud ID
                  </label>
                  <input
                    id="cfg-cloudid"
                    type="text"
                    value={cloudId}
                    onChange={(e) => setCloudId(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
                <div>
                  <label htmlFor="cfg-interval" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                    Interval (dtk)
                  </label>
                  <input
                    id="cfg-interval"
                    type="number"
                    min={60}
                    value={pollIntervalSec}
                    onChange={(e) => setPollIntervalSec(Number(e.target.value))}
                    className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="cfg-redirect" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                Redirect URI (harus sama dengan Sungrow Developer Portal)
              </label>
              <input
                id="cfg-redirect"
                type="text"
                value={redirectUri}
                onChange={(e) => setRedirectUri(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
              />
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-xs text-[var(--sp-text)]">
              <label className="inline-flex min-h-[40px] items-center gap-2">
                <input type="checkbox" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
                <span>Aktifkan Poller Otomatis</span>
              </label>
              <label className="inline-flex min-h-[40px] items-center gap-2">
                <input type="checkbox" checked={mqttEnabled} onChange={(e) => setMqttEnabled(e.target.checked)} />
                <span>Aktifkan Live Data MQTT</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="sp-cobalt-btn min-h-[44px] rounded-full px-6 text-xs font-semibold disabled:opacity-50"
            >
              Simpan Konfigurasi
            </button>
          </form>

          <div className="space-y-5">
            <div className="sp-liquid-glass rounded-[24px] p-6 space-y-3">
              <h2 className="text-sm font-bold text-[var(--sp-text)] flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-[var(--sp-core)]" aria-hidden="true" />
                2. Otorisasi OAuth2.0 &amp; Sinkronisasi
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                Klik tombol otorisasi untuk menyetujui akses di portal Sungrow, atau tempel parameter code hasil redirect secara manual.
              </p>

              <div className="flex flex-wrap gap-2">
                {status?.config.oauthAuthorizeUrl && (
                  <a
                    href={status.config.oauthAuthorizeUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="sp-cobalt-btn inline-flex min-h-[42px] items-center gap-1.5 rounded-full px-5 text-xs font-semibold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Otorisasi OAuth2.0 Sungrow
                  </a>
                )}
                {status?.token.hasToken && (
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={busy}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-4 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Sync Sekarang
                  </button>
                )}
              </div>

              <div className="pt-2 space-y-1.5">
                <label htmlFor="oauth-code-input" className="block text-xs font-semibold text-[var(--sp-text)]">
                  Authorization Code (opsional jika redirect manual)
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="oauth-code-input"
                    type="text"
                    value={authCode}
                    onChange={(e) => setAuthCode(e.target.value)}
                    placeholder="Tempel code atau URL callback"
                    className="flex-1 min-w-[200px] min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                  <button
                    type="button"
                    onClick={handleExchangeCode}
                    disabled={busy || !authCode.trim()}
                    className="sp-cobalt-btn min-h-[42px] rounded-full px-5 text-xs font-semibold disabled:opacity-50"
                  >
                    Tukar Token
                  </button>
                </div>
              </div>
            </div>

            <div className="sp-liquid-glass rounded-[24px] p-6 space-y-3">
              <h2 className="text-sm font-bold text-[var(--sp-text)]">3. Backfill Data Menit Historis</h2>
              <p className="text-xs text-[var(--sp-text-muted)]">
                Tarik riwayat per-5-menit dari Sungrow dalam rentang tanggal (otomatis dipecah per 3 jam).
              </p>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label htmlFor="bf-start" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                    Dari
                  </label>
                  <input
                    id="bf-start"
                    type="date"
                    value={bfStart}
                    onChange={(e) => setBfStart(e.target.value)}
                    className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
                <div>
                  <label htmlFor="bf-end" className="mb-1 block text-xs font-semibold text-[var(--sp-text)]">
                    Sampai
                  </label>
                  <input
                    id="bf-end"
                    type="date"
                    value={bfEnd}
                    onChange={(e) => setBfEnd(e.target.value)}
                    className="min-h-[42px] rounded-xl border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-3 text-xs text-[var(--sp-text)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleBackfill}
                  disabled={busy || !status?.token.hasToken}
                  className="min-h-[42px] rounded-full border border-[var(--sp-border-strong)] bg-[var(--sp-surface)] px-5 text-xs font-semibold text-[var(--sp-text)] hover:bg-[var(--sp-surface-2)] disabled:opacity-50"
                >
                  Jalankan Backfill
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
