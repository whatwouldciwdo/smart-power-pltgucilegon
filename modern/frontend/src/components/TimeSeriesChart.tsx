import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { useTheme } from '../theme';

export interface ChartSeries {
  name: string;
  color: string;
  data: Array<[string, number | null]>;
  area?: boolean;
  unit?: string;
}

interface TimeSeriesChartProps {
  title: string;
  series: ChartSeries[];
  height?: number;
}

export function TimeSeriesChart({ title, series, height = 360 }: TimeSeriesChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el);
    chartRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const isDark = theme === 'dark';
    const textPrimary = isDark ? '#F5F5F5' : '#111827';
    const textMuted = isDark ? '#A3A3A3' : '#4B5563';
    const axisColor = isDark ? '#333333' : '#CBD5E1';
    const splitColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)';
    const tooltipBg = isDark ? 'rgba(20,20,20,0.96)' : 'rgba(255,255,255,0.96)';
    const tooltipBorder = isDark ? '#303030' : '#E5E7F0';

    chart.setOption(
      {
        backgroundColor: 'transparent',
        animationDuration: 550,
        title: title
          ? {
              text: title,
              left: 4,
              top: 4,
              textStyle: { color: textPrimary, fontSize: 13, fontWeight: 600 },
            }
          : undefined,
        tooltip: {
          trigger: 'axis',
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          borderWidth: 1,
          padding: [10, 14],
          textStyle: { color: textPrimary, fontSize: 12 },
          axisPointer: {
            type: 'line',
            lineStyle: { color: '#3B38F2', width: 1, type: 'dashed' },
          },
        },
        legend: {
          top: title ? 32 : 4,
          left: 4,
          icon: 'roundRect',
          itemWidth: 10,
          itemHeight: 4,
          textStyle: { color: textMuted, fontSize: 11 },
        },
        grid: {
          left: 52,
          right: 20,
          top: title ? 70 : 40,
          bottom: 54,
        },
        xAxis: {
          type: 'time',
          axisLine: { lineStyle: { color: axisColor } },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { show: false },
        },
        yAxis: {
          type: 'value',
          axisLine: { show: false },
          axisLabel: { color: textMuted, fontSize: 11 },
          splitLine: { lineStyle: { color: splitColor } },
        },
        dataZoom: [
          { type: 'inside', throttle: 50 },
          {
            type: 'slider',
            height: 20,
            bottom: 8,
            borderColor: 'transparent',
            backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)',
            fillerColor: 'rgba(59,56,242,0.16)',
            handleStyle: { color: '#3B38F2', borderColor: '#3B38F2' },
            textStyle: { color: textMuted, fontSize: 10 },
          },
        ],
        series: series.map((s, idx) => ({
          name: s.name,
          type: 'line',
          showSymbol: false,
          smooth: 0.25,
          lineStyle: { width: idx === 0 ? 2.4 : 1.8, color: s.color },
          itemStyle: { color: s.color },
          areaStyle:
            s.area || idx === 0
              ? {
                  color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                    { offset: 0, color: `${s.color}38` },
                    { offset: 1, color: `${s.color}02` },
                  ]),
                }
              : undefined,
          data: s.data,
        })),
      },
      true
    );
  }, [title, series, theme]);

  return <div ref={containerRef} style={{ height }} className="w-full" />;
}
