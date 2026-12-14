import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { useTheme } from '../theme';

interface AnalyticsChartProps {
  option: echarts.EChartsOption;
  height?: number;
  className?: string;
  /** Change this key only when switching chart structure/tab (not on live data ticks). */
  resetKey?: string;
  onPointClick?: (params: { name?: string; seriesName?: string; dataIndex?: number }) => void;
}

export function AnalyticsChart({
  option,
  height = 280,
  className = '',
  resetKey = 'default',
  onPointClick,
}: AnalyticsChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const lastResetKeyRef = useRef<string | null>(null);
  const lastThemeRef = useRef<string | null>(null);
  const clickRef = useRef(onPointClick);
  clickRef.current = onPointClick;
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chartRef.current = chart;
    lastResetKeyRef.current = null;

    chart.on('click', (params) => {
      clickRef.current?.({
        name: typeof params.name === 'string' ? params.name : undefined,
        seriesName: typeof params.seriesName === 'string' ? params.seriesName : undefined,
        dataIndex: typeof params.dataIndex === 'number' ? params.dataIndex : undefined,
      });
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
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
    const structureChanged =
      lastResetKeyRef.current !== resetKey || lastThemeRef.current !== theme;
    lastResetKeyRef.current = resetKey;
    lastThemeRef.current = theme;

    if (structureChanged) {
      chart.setOption(
        {
          animationDuration: 420,
          animationDurationUpdate: 280,
          ...option,
        },
        true
      );
    } else {
      // Smooth in-place update on live telemetry ticks without clearing or flashing bars from 0
      chart.setOption(
        {
          animationDurationUpdate: 280,
          ...option,
        },
        false
      );
    }
  }, [option, resetKey, theme]);

  return <div ref={containerRef} style={{ height }} className={`w-full ${className}`} />;
}
