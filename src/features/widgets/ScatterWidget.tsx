import { useEffect, useRef } from 'react';
import { echarts, type PrismEChartsOption } from '@/lib/echarts';
import type { ScatterQueryResult, WidgetConfig } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import { getPalette } from '@/features/widgets/palettes';

interface ScatterWidgetProps {
  widget: WidgetConfig;
  result: ScatterQueryResult;
  theme: 'light' | 'dark';
}

export function ScatterWidget({ widget, result, theme }: ScatterWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(el);
    return () => {
      obs.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const isDark = theme === 'dark';
    const palette = getPalette(widget.style.palette);
    const textColor = isDark ? '#94a3b8' : '#475569';
    const axisLineColor = isDark ? '#243044' : '#e2e8f0';
    const splitLineColor = isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.22)';
    const showLegend = widget.style.showLegend ?? result.series.length > 1;

    const allPts = result.series.flatMap((s) => s.points);
    const calcStats = (arr: number[]) => {
      if (arr.length === 0) return { avg: null as number | null, med: null as number | null };
      const avg = arr.reduce((sum, v) => sum + v, 0) / arr.length;
      const sorted = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const med = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
      return { avg, med };
    };
    const xStats = calcStats(allPts.map((p) => p.x));
    const yStats = calcStats(allPts.map((p) => p.y));

    const lineData: Array<Record<string, unknown>> = [];
    const areaData: Array<[Record<string, unknown>, Record<string, unknown>]> = [];
    for (const ref of widget.style.referenceLines ?? []) {
      const axis = ref.axis === 'x' ? 'x' : 'y';
      const stats = axis === 'x' ? xStats : yStats;
      const val =
        ref.mode === 'avg'
          ? stats.avg
          : ref.mode === 'median'
            ? stats.med
            : typeof ref.value === 'number' && Number.isFinite(ref.value)
              ? ref.value
              : null;
      if (val === null || !Number.isFinite(val)) continue;
      const color =
        ref.color ||
        (ref.mode === 'avg' ? '#f59e0b' : ref.mode === 'median' ? '#8b5cf6' : '#10b981');
      const fmtVal =
        axis === 'x'
          ? formatValue(val, result.xType, result.xFormat, true)
          : formatValue(val, result.yType, result.yFormat, true);
      const defaultLbl = ref.mode === 'avg' ? 'Avg' : ref.mode === 'median' ? 'Median' : 'Target';
      const key = axis === 'x' ? 'xAxis' : 'yAxis';
      lineData.push({
        [key]: val,
        lineStyle: { color, type: 'dashed', width: 1.5 },
        label: {
          show: true,
          formatter: `${ref.label?.trim() || defaultLbl}: ${fmtVal}`,
          color,
          fontSize: 10,
          fontWeight: 600,
          backgroundColor: isDark ? 'rgba(19, 25, 36, 0.88)' : 'rgba(255, 255, 255, 0.9)',
          padding: [2, 5],
          borderRadius: 4,
        },
      });
      if (
        ref.mode === 'constant' &&
        typeof ref.bandMax === 'number' &&
        Number.isFinite(ref.bandMax) &&
        ref.bandMax > val
      ) {
        areaData.push([
          { [key]: val, itemStyle: { color: `${color}1f` } },
          { [key]: ref.bandMax },
        ]);
      }
    }

    const option: PrismEChartsOption = {
      color: palette.colors,
      animationDuration: 260,
      grid: {
        top: showLegend ? 32 : 16,
        right: 22,
        bottom: 34,
        left: 16,
        containLabel: true,
      },
      legend: showLegend
        ? {
            top: 0,
            type: 'scroll',
            textStyle: { color: textColor, fontSize: 11 },
            itemWidth: 10,
            itemHeight: 10,
          }
        : { show: false },
      tooltip: {
        trigger: 'item',
        backgroundColor: isDark ? '#151c29' : '#ffffff',
        borderColor: isDark ? '#2c3a52' : '#e2e8f0',
        textStyle: { color: isDark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as {
            seriesName: string;
            marker: string;
            data: [number, number, string?];
          };
          const [xv, yv, label] = p.data;
          const title = label ? `${p.marker}${label} (${p.seriesName})` : `${p.marker}${p.seriesName}`;
          return `<div style="font-weight:600;margin-bottom:3px">${title}</div>
            <div>${result.xLabel}: <strong style="font-family:monospace">${formatValue(xv, result.xType, result.xFormat)}</strong></div>
            <div>${result.yLabel}: <strong style="font-family:monospace">${formatValue(yv, result.yType, result.yFormat)}</strong></div>`;
        },
      },
      xAxis: {
        type: 'value',
        name: result.xLabel,
        nameLocation: 'middle',
        nameGap: 22,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLine: { lineStyle: { color: axisLineColor } },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          formatter: (val: number) => formatValue(val, result.xType, result.xFormat, true),
        },
      },
      yAxis: {
        type: 'value',
        name: result.yLabel,
        nameTextStyle: { color: textColor, fontSize: 11 },
        axisLine: { lineStyle: { color: axisLineColor } },
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
        axisLabel: {
          color: textColor,
          fontSize: 10,
          formatter: (val: number) => formatValue(val, result.yType, result.yFormat, true),
        },
      },
      series: result.series.map((s, idx) => ({
        name: s.name,
        type: 'scatter',
        symbolSize: 8,
        itemStyle: { opacity: 0.78 },
        data: s.points.map((pt) => [pt.x, pt.y, pt.name]),
        ...(idx === 0 && lineData.length > 0
          ? { markLine: { symbol: ['none', 'none'], silent: true, animation: false, data: lineData } as never }
          : {}),
        ...(idx === 0 && areaData.length > 0
          ? { markArea: { silent: true, animation: false, data: areaData } as never }
          : {}),
      })),
    };

    chart.setOption(option, true);
  }, [widget, result, theme]);

  if (result.series.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-4 text-xs text-slate-400 text-center">
        Choose two numeric Metrics (X and Y) in the Widget Inspector to plot a scatter correlation.
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col">
      <div ref={containerRef} className="flex-1 w-full min-h-[120px]" />
      {result.sampled && (
        <div className="px-3 pb-1 text-right text-[10px] text-slate-400">
          Showing representative sample (max 1,500 points) of {result.rowCount.toLocaleString()} rows
        </div>
      )}
    </div>
  );
}
