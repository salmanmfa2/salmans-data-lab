import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { RotateCcw } from 'lucide-react';
import { echarts, type PrismEChartsOption } from '@/lib/echarts';
import type { BoxplotQueryResult, ReferenceLineConfig, WidgetConfig } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import { getPalette } from '@/features/widgets/palettes';
import type { ChartWidgetHandle } from '@/features/widgets/ChartWidget';

interface BoxplotWidgetProps {
  widget: WidgetConfig;
  result: BoxplotQueryResult;
  theme: 'light' | 'dark';
  canCrossFilter?: boolean;
  onCategoryClick?: (category: string) => void;
  hasActiveGlobalFilters?: boolean;
  onResetFilters?: () => void;
}

function calcMedian(vals: number[]): number | null {
  if (vals.length === 0) return null;
  const s = [...vals].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function buildBoxRefOverlays(params: {
  refs: ReferenceLineConfig[] | undefined;
  medians: number[];
  isDark: boolean;
  formatVal: (v: number) => string;
}) {
  const { refs, medians, isDark, formatVal } = params;
  if (!refs || refs.length === 0) return { markLine: undefined, markArea: undefined };
  const avgVal =
    medians.length > 0 ? medians.reduce((s, v) => s + v, 0) / medians.length : null;
  const medVal = calcMedian(medians);

  const lineData: Array<Record<string, unknown>> = [];
  const areaData: Array<[Record<string, unknown>, Record<string, unknown>]> = [];

  for (const ref of refs) {
    let val: number | null = null;
    let defaultLbl = 'Ref';
    let defaultColor = '#f59e0b';
    if (ref.mode === 'avg') {
      val = avgVal;
      defaultLbl = 'Avg Median';
      defaultColor = '#f59e0b';
    } else if (ref.mode === 'median') {
      val = medVal;
      defaultLbl = 'Median';
      defaultColor = '#8b5cf6';
    } else if (typeof ref.value === 'number' && Number.isFinite(ref.value)) {
      val = ref.value;
      defaultLbl = 'Target';
      defaultColor = '#10b981';
    }
    if (val === null || !Number.isFinite(val)) continue;
    const color = ref.color || defaultColor;
    lineData.push({
      yAxis: val,
      lineStyle: { color, type: 'dashed', width: 1.6 },
      label: {
        show: true,
        position: 'insideEndTop',
        formatter: `${ref.label?.trim() || defaultLbl}: ${formatVal(val)}`,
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
        { yAxis: val, itemStyle: { color: `${color}1f` } },
        { yAxis: ref.bandMax },
      ]);
    }
  }

  return {
    markLine:
      lineData.length > 0
        ? { symbol: ['none', 'none'], silent: true, animation: false, data: lineData }
        : undefined,
    markArea:
      areaData.length > 0
        ? { silent: true, animation: false, data: areaData }
        : undefined,
  };
}

export const BoxplotWidget = React.forwardRef<ChartWidgetHandle, BoxplotWidgetProps>(
  function BoxplotWidget(
    {
      widget,
      result,
      theme,
      canCrossFilter = false,
      onCategoryClick,
      hasActiveGlobalFilters = false,
      onResetFilters,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<echarts.ECharts | null>(null);
    const clickCallbackRef = useRef(onCategoryClick);
    clickCallbackRef.current = onCategoryClick;

    useImperativeHandle(ref, () => ({
      exportPng: (fileName: string) => {
        const inst = chartRef.current;
        if (!inst) return;
        const url = inst.getDataURL({
          type: 'png',
          pixelRatio: 2,
          backgroundColor: theme === 'dark' ? '#131924' : '#ffffff',
        });
        const a = document.createElement('a');
        a.href = url;
        a.download = `${fileName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'boxplot'}.png`;
        a.click();
      },
    }));

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const chart = echarts.init(el, undefined, { renderer: 'canvas' });
      chartRef.current = chart;

      chart.on('click', (params: { name?: string; event?: { event?: Event } }) => {
        if (!params?.name || params.name === 'All Records' || params.name === '(Blank)') return;
        if (clickCallbackRef.current) {
          params.event?.event?.stopPropagation?.();
          clickCallbackRef.current(params.name);
        }
      });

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
      if (!chart || result.groups.length === 0) return;

      const isDark = theme === 'dark';
      const palette = getPalette(widget.style.palette);
      const accent = palette.accent;
      const textColor = isDark ? '#94a3b8' : '#475569';
      const axisLineColor = isDark ? '#243044' : '#e2e8f0';
      const splitLineColor = isDark ? 'rgba(148, 163, 184, 0.1)' : 'rgba(148, 163, 184, 0.22)';
      const tooltipBg = isDark ? '#151c29' : '#ffffff';
      const tooltipBorder = isDark ? '#2c3a52' : '#e2e8f0';
      const tooltipText = isDark ? '#f1f5f9' : '#0f172a';

      const fmtVal = (v: number, compact = false) =>
        formatValue(v, result.semanticType, result.format, compact);

      const categories = result.groups.map((g) => g.category);
      const boxData = result.groups.map((g) => [g.min, g.q1, g.median, g.q3, g.max]);
      const outlierData: Array<[number, number]> = [];
      result.groups.forEach((g, idx) => {
        for (const o of g.outliers) outlierData.push([idx, o]);
      });

      const refOverlays = buildBoxRefOverlays({
        refs: widget.style.referenceLines,
        medians: result.groups.map((g) => g.median),
        isDark,
        formatVal: (v) => fmtVal(v, true),
      });

      const option: PrismEChartsOption = {
        animationDuration: 280,
        grid: {
          top: 20,
          right: 18,
          bottom: 28,
          left: 14,
          containLabel: true,
        },
        tooltip: {
          trigger: 'item',
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: tooltipText, fontSize: 12 },
          formatter: (params: unknown) => {
            const p = params as {
              seriesType?: string;
              dataIndex: number;
              data?: [number, number] | number[];
            };
            if (p.seriesType === 'scatter' && Array.isArray(p.data)) {
              const g = result.groups[p.data[0]];
              return `<div style="font-weight:600;margin-bottom:2px">${g?.category ?? ''} (Outlier)</div>
                <div style="font-family:monospace">${result.metricLabel}: <strong>${fmtVal(p.data[1])}</strong></div>`;
            }
            const g = result.groups[p.dataIndex];
            if (!g) return '';
            const row = (lbl: string, val: string) =>
              `<div style="display:flex;justify-content:space-between;gap:14px"><span style="opacity:.75">${lbl}</span><strong style="font-family:monospace">${val}</strong></div>`;
            return `<div style="font-weight:700;margin-bottom:4px">${g.category} <span style="font-weight:400;opacity:.65">(n=${g.count.toLocaleString()})</span></div>
              ${row('Max', fmtVal(g.max))}
              ${row('Q3 (75%)', fmtVal(g.q3))}
              ${row('Median', fmtVal(g.median))}
              ${row('Mean', fmtVal(g.mean))}
              ${row('Q1 (25%)', fmtVal(g.q1))}
              ${row('Min', fmtVal(g.min))}
              ${g.outliers.length > 0 ? row('Outliers', String(g.outliers.length)) : ''}`;
          },
        },
        xAxis: {
          type: 'category',
          data: categories,
          boundaryGap: true,
          axisLine: { lineStyle: { color: axisLineColor } },
          axisTick: { show: false },
          axisLabel: {
            color: textColor,
            fontSize: 11,
            width: 84,
            overflow: 'truncate',
          },
        },
        yAxis: {
          type: 'value',
          scale: true,
          splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
          axisLabel: {
            color: textColor,
            fontSize: 11,
            formatter: (v: number) => fmtVal(v, true),
          },
        },
        series: [
          {
            name: result.metricLabel,
            type: 'boxplot',
            cursor: canCrossFilter ? 'pointer' : 'default',
            itemStyle: {
              color: `${accent}33`,
              borderColor: accent,
              borderWidth: 1.8,
            },
            boxWidth: ['28%', '55%'],
            data: boxData,
            ...(refOverlays.markLine ? { markLine: refOverlays.markLine as never } : {}),
            ...(refOverlays.markArea ? { markArea: refOverlays.markArea as never } : {}),
          },
          ...(outlierData.length > 0
            ? [
                {
                  name: 'Outliers',
                  type: 'scatter' as const,
                  symbolSize: 6,
                  itemStyle: {
                    color: '#f43f5e',
                    opacity: 0.78,
                  },
                  data: outlierData,
                },
              ]
            : []),
        ],
      };

      chart.setOption(option, true);
    }, [widget, result, theme, canCrossFilter]);

    if (result.groups.length === 0) {
      return (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400 p-4 text-center">
          <span>Choose a numeric Metric to plot quartile distributions (Min · Q1 · Median · Q3 · Max).</span>
          {hasActiveGlobalFilters && onResetFilters && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onResetFilters();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold hover:bg-indigo-500/25 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      );
    }

    return <div ref={containerRef} className="w-full h-full min-h-[120px]" />;
  }
);
