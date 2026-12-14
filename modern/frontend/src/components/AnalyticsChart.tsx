import { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { useTheme } from '../theme';

interface AnalyticsChartProps {
  option: echarts.EChartsOption;
  height?: number;
  className?: string;
  onPointClick?: (params: { name?: string; seriesName?: string; dataIndex?: number }) => void;
}

export function AnalyticsChart({
  option,
  height = 280,
  className = '',
  onPointClick,
}: AnalyticsChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onPointClick);
  clickRef.current = onPointClick;
  const { theme } = useTheme();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el);
    chartRef.current = chart;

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
    chart.setOption(option, true);
  }, [option, theme]);

  return <div ref={containerRef} style={{ height }} className={`w-full ${className}`} />;
}
