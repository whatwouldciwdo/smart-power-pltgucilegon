import { memo, useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { useTheme } from '../theme';
import { nextStaggerIndex, staggerDelayMs, whenVisible } from './AnimatedNumber';

interface GaugeChartProps {
  title: string;
  value: number | null | undefined;
  unit: string;
  min?: number;
  max?: number;
  yellowFrom?: number;
  redFrom?: number;
  height?: number;
  accentColor?: string;
}

export const GaugeChart = memo(function GaugeChart({
  title,
  value,
  unit,
  min = 0,
  max = 100,
  yellowFrom = 70,
  redFrom = 90,
  height = 175,
  accentColor,
}: GaugeChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const animatedOnceRef = useRef(false);
  const lastConfigSigRef = useRef<string>('');
  const [ready, setReady] = useState(false);
  const [order] = useState(() => nextStaggerIndex());
  const { theme } = useTheme();

  // Create the chart lazily: only when visible, and staggered so charts never init together.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let chart: echarts.ECharts | null = null;
    const handleResize = () => chart?.resize();

    const cancelWait = whenVisible(el, staggerDelayMs(order, 70, 1400), () => {
      chart = echarts.init(el);
      chartRef.current = chart;
      window.addEventListener('resize', handleResize);
      setReady(true);
    });

    return () => {
      cancelWait();
      window.removeEventListener('resize', handleResize);
      chart?.dispose();
      chartRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const isDark = theme === 'dark';
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const pointerColor = isDark ? '#E0E7FF' : '#1E1B8B';
    const tickColor = isDark ? '#141414' : '#FFFFFF';
    const okColor = accentColor ?? (isDark ? '#6366F1' : '#3B38F2');
    const warnColor = isDark ? '#818CF8' : '#6366F1';
    const errColor = isDark ? '#F87171' : '#EF4444';

    const span = max - min || 1;
    const yellowStop = Math.min(Math.max((yellowFrom - min) / span, 0), 1);
    const redStop = Math.min(Math.max((redFrom - min) / span, yellowStop), 1);
    const numericVal = typeof value === 'number' && Number.isFinite(value) ? value : min;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const buildOption = (val: number) => ({
      animation: !reduceMotion,
      animationDuration: 950,
      animationDurationUpdate: 650,
      animationEasing: 'cubicOut' as const,
      series: [
        {
          type: 'gauge',
          min,
          max,
          splitNumber: 4,
          radius: '92%',
          center: ['50%', '58%'],
          axisLine: {
            lineStyle: {
              width: 10,
              color: [
                [yellowStop, okColor],
                [redStop, warnColor],
                [1, errColor],
              ],
            },
          },
          pointer: {
            width: 4,
            length: '62%',
            itemStyle: { color: pointerColor },
          },
          axisTick: { distance: -10, length: 5, lineStyle: { color: tickColor, width: 1 } },
          splitLine: { distance: -10, length: 10, lineStyle: { color: tickColor, width: 2 } },
          axisLabel: {
            color: textMuted,
            distance: 14,
            fontSize: 10,
            formatter: (v: number) => `${Math.round(v)}`,
          },
          title: {
            offsetCenter: [0, '74%'],
            fontSize: 11,
            fontWeight: 600,
            color: textMuted,
          },
          detail: {
            valueAnimation: !reduceMotion,
            formatter: (v: number) =>
              value === null || value === undefined ? '--' : `${v.toFixed(1)} ${unit}`,
            color: textPrimary,
            fontSize: 13,
            fontWeight: 700,
            offsetCenter: [0, '42%'],
          },
          data: [{ value: val, name: title }],
        },
      ],
    });

    const configSig = `${theme}|${min}|${max}|${yellowFrom}|${redFrom}|${unit}|${accentColor ?? ''}`;
    const configChanged = lastConfigSigRef.current !== configSig;
    lastConfigSigRef.current = configSig;

    if (reduceMotion) {
      animatedOnceRef.current = true;
      chart.setOption(buildOption(numericVal));
      return;
    }

    // Sweep from 0 only on the first render of this gauge.
    if (!animatedOnceRef.current) {
      animatedOnceRef.current = true;
      chart.setOption(buildOption(min));
      const rafId = window.requestAnimationFrame(() => {
        chart.setOption({ series: [{ data: [{ value: numericVal, name: title }] }] });
      });
      return () => window.cancelAnimationFrame(rafId);
    }

    if (configChanged) {
      chart.setOption(buildOption(numericVal));
    } else {
      // Lightweight data-only update: moves only the needle & text without redrawing axes/ticks
      chart.setOption({ series: [{ data: [{ value: numericVal, name: title }] }] });
    }
  }, [ready, title, value, unit, min, max, yellowFrom, redFrom, theme, accentColor]);

  return (
    <div
      ref={containerRef}
      style={{ height }}
      className="w-full"
      role="img"
      aria-label={`${title}: ${value === null || value === undefined ? 'Belum ada data' : `${value.toFixed(1)} ${unit}`}`}
    />
  );
});
