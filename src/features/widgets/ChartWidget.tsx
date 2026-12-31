import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { echarts, type PrismEChartsOption, type PrismSeriesOption } from '@/lib/echarts';
import { RotateCcw } from 'lucide-react';
import type { ChartQueryResult, ReferenceLineConfig, WidgetConfig } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import { getPalette } from '@/features/widgets/palettes';

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildRefLineOverlays(params: {
  refs: ReferenceLineConfig[] | undefined;
  values: Array<number | null>;
  isHorizontal: boolean;
  isDark: boolean;
  formatVal: (v: number) => string;
}) {
  const { refs, values, isHorizontal, isDark, formatVal } = params;
  if (!refs || refs.length === 0) return { markLine: undefined, markArea: undefined };

  const finiteVals = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const avgVal =
    finiteVals.length > 0 ? finiteVals.reduce((s, v) => s + v, 0) / finiteVals.length : null;
  const medVal = computeMedian(finiteVals);

  const lineData: Array<Record<string, unknown>> = [];
  const areaData: Array<[Record<string, unknown>, Record<string, unknown>]> = [];

  for (const ref of refs) {
    let val: number | null = null;
    let defaultLabel = 'Ref';
    let defaultColor = '#f59e0b';
    if (ref.mode === 'avg') {
      val = avgVal;
      defaultLabel = 'Avg';
      defaultColor = '#f59e0b';
    } else if (ref.mode === 'median') {
      val = medVal;
      defaultLabel = 'Median';
      defaultColor = '#8b5cf6';
    } else if (typeof ref.value === 'number' && Number.isFinite(ref.value)) {
      val = ref.value;
      defaultLabel = 'Target';
      defaultColor = '#10b981';
    }
    if (val === null || !Number.isFinite(val)) continue;

    const color = ref.color || defaultColor;
    const labelText = `${ref.label?.trim() || defaultLabel}: ${formatVal(val)}`;
    const coordKey = isHorizontal ? 'xAxis' : 'yAxis';

    lineData.push({
      [coordKey]: val,
      lineStyle: { color, type: 'dashed', width: 1.6 },
      label: {
        show: true,
        position: isHorizontal ? 'insideEndTop' : 'insideEndTop',
        formatter: labelText,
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
        {
          [coordKey]: val,
          itemStyle: { color: `${color}1f` },
        },
        { [coordKey]: ref.bandMax },
      ]);
    }
  }

  return {
    markLine:
      lineData.length > 0
        ? {
            symbol: ['none', 'none'],
            silent: true,
            animation: false,
            data: lineData,
          }
        : undefined,
    markArea:
      areaData.length > 0
        ? {
            silent: true,
            animation: false,
            data: areaData,
          }
        : undefined,
  };
}

export interface ChartWidgetHandle {
  exportPng: (fileName: string) => void;
}

interface ChartWidgetProps {
  widget: WidgetConfig;
  result: ChartQueryResult;
  theme: 'light' | 'dark';
  canCrossFilter?: boolean;
  onCategoryClick?: (category: string) => void;
  hasActiveGlobalFilters?: boolean;
  onResetFilters?: () => void;
}

export const ChartWidget = React.forwardRef<ChartWidgetHandle, ChartWidgetProps>(
  function ChartWidget(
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
        a.download = `${fileName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'chart'}.png`;
        a.click();
      },
    }));

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const chart = echarts.init(el, undefined, { renderer: 'canvas' });
      chartRef.current = chart;

      chart.on('click', (params) => {
        const rawData = params?.data;
        const parentName =
          rawData && typeof rawData === 'object' && 'parentName' in rawData
            ? String((rawData as { parentName?: unknown }).parentName ?? '')
            : '';
        const clickedName = parentName || params?.name;
        if (!clickedName) return;
        if (clickedName === 'Other' || clickedName === '(Blank)' || clickedName === 'Total') return;
        if (clickCallbackRef.current) {
          params.event?.event?.stopPropagation?.();
          clickCallbackRef.current(clickedName);
        }
      });

      const observer = new ResizeObserver(() => {
        chart.resize();
      });
      observer.observe(el);

      return () => {
        observer.disconnect();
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
      const tooltipBg = isDark ? '#151c29' : '#ffffff';
      const tooltipBorder = isDark ? '#2c3a52' : '#e2e8f0';
      const tooltipText = isDark ? '#f1f5f9' : '#0f172a';

      const primarySeries = result.series[0];
      const primaryType = primarySeries?.semanticType ?? 'number';
      const primaryFormat = primarySeries?.format;
      const isRankCalc = result.tableCalc === 'rank_desc' || result.tableCalc === 'rank_asc';

      const fmtVal = (v: unknown, sIdx = 0, compact = false) => {
        if (isRankCalc && typeof v === 'number' && Number.isFinite(v)) {
          return `#${Math.round(v)}`;
        }
        const s = result.series[sIdx] ?? primarySeries;
        return formatValue(v, s?.semanticType ?? 'number', s?.format, compact);
      };

      const showLegend = widget.style.showLegend ?? (result.series.length > 1 || widget.type === 'pie');

      if (widget.type === 'pie') {
        const isDonut = widget.style.variant !== 'vertical' && widget.style.variant !== 'horizontal';
        const pieData = result.categories.map((cat, idx) => ({
          name: cat,
          value: primarySeries?.values[idx] ?? 0,
        }));

        const option: PrismEChartsOption = {
          color: palette.colors,
          animationDuration: 320,
          tooltip: {
            trigger: 'item',
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            textStyle: { color: tooltipText, fontSize: 12 },
            formatter: (params: unknown) => {
              const p = params as { name: string; value: number; percent: number; marker: string };
              return `<div style="font-weight:600;margin-bottom:2px">${p.marker}${p.name}</div>
                <div style="font-family:monospace">${fmtVal(p.value, 0)} <span style="opacity:.7">(${p.percent}%)</span></div>`;
            },
          },
          legend: showLegend
            ? {
                type: 'scroll',
                bottom: 0,
                textStyle: { color: textColor, fontSize: 11 },
                itemWidth: 10,
                itemHeight: 10,
              }
            : { show: false },
          series: [
            {
              type: 'pie',
              cursor: canCrossFilter ? 'pointer' : 'default',
              radius: isDonut ? ['48%', '76%'] : ['0%', '76%'],
              center: ['50%', showLegend ? '45%' : '50%'],
              avoidLabelOverlap: true,
              itemStyle: {
                borderRadius: 5,
                borderColor: isDark ? '#131924' : '#ffffff',
                borderWidth: 2,
              },
              label: {
                show: Boolean(widget.style.showValues),
                color: textColor,
                fontSize: 11,
                formatter: '{b}: {d}%',
              },
              data: pieData,
            },
          ],
        };
        chart.setOption(option, true);
        return;
      }

      if (widget.type === 'treemap') {
        const baseSeriesList = result.series.filter((s) => !s.overlayKind);
        const hasNested = baseSeriesList.length > 1;
        let grandTotal = 0;

        const treemapData = hasNested
          ? result.categories
              .map((cat, cIdx) => {
                const children = baseSeriesList
                  .map((s) => {
                    const rawVal = s.values[cIdx] ?? 0;
                    const posVal = Math.max(0, rawVal);
                    grandTotal += posVal;
                    return {
                      name: s.name,
                      value: posVal,
                      rawValue: rawVal,
                      parentName: cat,
                    };
                  })
                  .filter((ch) => ch.value > 0);
                const parentSum = children.reduce((acc, ch) => acc + ch.value, 0);
                return { name: cat, value: parentSum, rawValue: parentSum, children };
              })
              .filter((node) => node.value > 0)
          : result.categories
              .map((cat, idx) => {
                const rawVal = primarySeries?.values[idx] ?? 0;
                const posVal = Math.max(0, rawVal);
                grandTotal += posVal;
                return { name: cat, value: posVal, rawValue: rawVal };
              })
              .filter((node) => node.value > 0);

        const option: PrismEChartsOption = {
          color: palette.colors,
          animationDuration: 300,
          tooltip: {
            trigger: 'item',
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            textStyle: { color: tooltipText, fontSize: 12 },
            formatter: (params: unknown) => {
              const p = params as {
                name: string;
                value: number;
                data?: { parentName?: string; rawValue?: number };
              };
              const val = p.data?.rawValue ?? p.value;
              const pct = grandTotal > 0 ? ((p.value / grandTotal) * 100).toFixed(1) : '0.0';
              const title = p.data?.parentName ? `${p.data.parentName} › ${p.name}` : p.name;
              return `<div style="font-weight:600;margin-bottom:2px">${title}</div>
                <div style="font-family:monospace">${fmtVal(val, 0)} <span style="opacity:.7">(${pct}%)</span></div>`;
            },
          },
          series: [
            {
              type: 'treemap',
              roam: false,
              nodeClick: false,
              breadcrumb: { show: false },
              top: 6,
              right: 6,
              bottom: 6,
              left: 6,
              cursor: canCrossFilter ? 'pointer' : 'default',
              itemStyle: {
                borderRadius: 4,
                gapWidth: 2,
                borderColor: isDark ? '#131924' : '#ffffff',
              },
              label: {
                show: true,
                color: '#ffffff',
                fontSize: 11,
                fontWeight: 600,
                formatter: (params: unknown) => {
                  const p = params as { name: string; value: number };
                  return widget.style.showValues
                    ? `${p.name}\n${fmtVal(p.value, 0, true)}`
                    : p.name;
                },
              },
              upperLabel: hasNested
                ? {
                    show: true,
                    height: 20,
                    color: isDark ? '#e2e8f0' : '#ffffff',
                    fontSize: 10,
                    fontWeight: 700,
                  }
                : { show: false },
              levels: hasNested
                ? [
                    {
                      itemStyle: {
                        borderColor: isDark ? '#0f141f' : '#ffffff',
                        borderWidth: 0,
                        gapWidth: 4,
                      },
                      upperLabel: { show: false },
                    },
                    {
                      itemStyle: {
                        borderColor: isDark ? '#0f141f' : '#ffffff',
                        borderWidth: 2,
                        gapWidth: 2,
                        borderRadius: 5,
                      },
                      upperLabel: {
                        show: true,
                        height: 20,
                        color: '#ffffff',
                        fontSize: 10,
                        fontWeight: 700,
                      },
                    },
                    {
                      colorSaturation: [0.45, 0.72],
                      itemStyle: {
                        borderColor: isDark ? '#131924' : '#ffffff',
                        borderWidth: 1,
                        gapWidth: 1,
                        borderRadius: 3,
                      },
                    },
                  ]
                : undefined,
              data: treemapData,
            },
          ],
        };
        chart.setOption(option, true);
        return;
      }

      if (widget.type === 'waterfall') {
        const showTotal = widget.style.showWaterfallTotal ?? true;
        const wfCategories = showTotal ? [...result.categories, 'Total'] : [...result.categories];
        const baseVals: Array<number | null> = [];
        const incVals: Array<number | null> = [];
        const decVals: Array<number | null> = [];
        const totVals: Array<number | null> = [];
        const stepMeta: Array<{ delta: number; running: number; isTotal?: boolean }> = [];

        let running = 0;
        const rawVals = primarySeries?.values ?? [];
        for (let i = 0; i < result.categories.length; i++) {
          const v = rawVals[i] ?? 0;
          const prev = running;
          const next = prev + v;
          running = next;

          if (v >= 0) {
            if (prev >= 0) {
              baseVals.push(prev);
              incVals.push(v);
              decVals.push(null);
            } else if (next <= 0) {
              baseVals.push(next);
              incVals.push(v);
              decVals.push(null);
            } else {
              baseVals.push(0);
              incVals.push(next);
              decVals.push(null);
            }
          } else {
            if (next >= 0) {
              baseVals.push(next);
              incVals.push(null);
              decVals.push(Math.abs(v));
            } else if (prev <= 0) {
              baseVals.push(prev);
              incVals.push(null);
              decVals.push(v);
            } else {
              baseVals.push(0);
              incVals.push(null);
              decVals.push(next);
            }
          }
          totVals.push(null);
          stepMeta.push({ delta: v, running: next });
        }

        if (showTotal) {
          baseVals.push(0);
          incVals.push(null);
          decVals.push(null);
          totVals.push(running);
          stepMeta.push({ delta: running, running, isTotal: true });
        }

        const wfRefOverlays = buildRefLineOverlays({
          refs: widget.style.referenceLines,
          values: rawVals,
          isHorizontal: false,
          isDark,
          formatVal: (v) => fmtVal(v, 0, true),
        });

        const option: PrismEChartsOption = {
          animationDuration: 280,
          grid: { top: 24, right: 18, bottom: 24, left: 12, containLabel: true },
          legend: {
            top: 0,
            data: showTotal ? ['Increase', 'Decrease', 'Total'] : ['Increase', 'Decrease'],
            textStyle: { color: textColor, fontSize: 11 },
            itemWidth: 10,
            itemHeight: 10,
          },
          tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'shadow' },
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            textStyle: { color: tooltipText, fontSize: 12 },
            formatter: (params: unknown) => {
              const list = Array.isArray(params) ? params : [params];
              const idx = (list[0] as { dataIndex?: number })?.dataIndex ?? 0;
              const meta = stepMeta[idx];
              const lbl = wfCategories[idx] ?? '';
              if (!meta) return lbl;
              if (meta.isTotal) {
                return `<div style="font-weight:700;margin-bottom:2px">${lbl}</div>
                  <div>Final Total: <strong style="font-family:monospace">${fmtVal(meta.running, 0)}</strong></div>`;
              }
              const sign = meta.delta > 0 ? '+' : '';
              const dColor = meta.delta >= 0 ? '#10b981' : '#f43f5e';
              return `<div style="font-weight:700;margin-bottom:3px">${lbl}</div>
                <div>Change: <strong style="font-family:monospace;color:${dColor}">${sign}${fmtVal(meta.delta, 0)}</strong></div>
                <div>Running Total: <strong style="font-family:monospace">${fmtVal(meta.running, 0)}</strong></div>`;
            },
          },
          xAxis: {
            type: 'category',
            data: wfCategories,
            axisLine: { lineStyle: { color: axisLineColor } },
            axisTick: { show: false },
            axisLabel: { color: textColor, fontSize: 11, width: 80, overflow: 'truncate' },
          },
          yAxis: {
            type: 'value',
            splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' } },
            axisLabel: {
              color: textColor,
              fontSize: 11,
              formatter: (val: number) => formatValue(val, primaryType, primaryFormat, true),
            },
          },
          series: [
            {
              name: '_base',
              type: 'bar',
              stack: 'wf',
              silent: true,
              itemStyle: { borderColor: 'transparent', color: 'transparent' },
              emphasis: { itemStyle: { borderColor: 'transparent', color: 'transparent' } },
              data: baseVals,
            },
            {
              name: 'Increase',
              type: 'bar',
              stack: 'wf',
              cursor: canCrossFilter ? 'pointer' : 'default',
              barMaxWidth: 38,
              itemStyle: { color: '#10b981', borderRadius: [4, 4, 0, 0] },
              label: widget.style.showValues
                ? {
                    show: true,
                    position: 'top',
                    color: '#10b981',
                    fontSize: 10,
                    fontWeight: 600,
                    formatter: (p: unknown) => {
                      const d = stepMeta[(p as { dataIndex: number }).dataIndex];
                      return d ? `+${fmtVal(d.delta, 0, true)}` : '';
                    },
                  }
                : undefined,
              ...(wfRefOverlays.markLine ? { markLine: wfRefOverlays.markLine as never } : {}),
              ...(wfRefOverlays.markArea ? { markArea: wfRefOverlays.markArea as never } : {}),
              data: incVals,
            },
            {
              name: 'Decrease',
              type: 'bar',
              stack: 'wf',
              cursor: canCrossFilter ? 'pointer' : 'default',
              barMaxWidth: 38,
              itemStyle: { color: '#f43f5e', borderRadius: [0, 0, 4, 4] },
              label: widget.style.showValues
                ? {
                    show: true,
                    position: 'bottom',
                    color: '#f43f5e',
                    fontSize: 10,
                    fontWeight: 600,
                    formatter: (p: unknown) => {
                      const d = stepMeta[(p as { dataIndex: number }).dataIndex];
                      return d ? fmtVal(d.delta, 0, true) : '';
                    },
                  }
                : undefined,
              data: decVals,
            },
            {
              name: 'Total',
              type: 'bar',
              stack: 'wf',
              barMaxWidth: 38,
              itemStyle: { color: palette.accent, borderRadius: [4, 4, 0, 0] },
              label: widget.style.showValues
                ? {
                    show: true,
                    position: 'top',
                    color: textColor,
                    fontSize: 10,
                    fontWeight: 700,
                    formatter: (p: unknown) => {
                      const d = stepMeta[(p as { dataIndex: number }).dataIndex];
                      return d ? fmtVal(d.running, 0, true) : '';
                    },
                  }
                : undefined,
              data: totVals,
            },
          ],
        };
        chart.setOption(option, true);
        return;
      }

      const isHorizontal = widget.type === 'bar' && widget.style.variant === 'horizontal';
      const isStacked = widget.type === 'bar' && widget.style.variant === 'stacked';
      const isCombo = widget.type === 'combo';
      const isArea = widget.type === 'area';
      const isLine = widget.type === 'line' || isArea;
      const secondarySeries = result.series[1];
      const useDualAxis = isCombo && result.series.length >= 2;

      const categoryAxis = {
        type: 'category' as const,
        data: result.categories,
        boundaryGap: !isLine,
        axisLine: { lineStyle: { color: axisLineColor } },
        axisTick: { show: false },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          width: isHorizontal ? 96 : 80,
          overflow: 'truncate' as const,
        },
      };

      const valueAxis = {
        type: 'value' as const,
        inverse: isRankCalc,
        min: isRankCalc ? 1 : undefined,
        minInterval: isRankCalc ? 1 : undefined,
        splitLine: { lineStyle: { color: splitLineColor, type: 'dashed' as const } },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          formatter: (val: number) =>
            isRankCalc ? `#${Math.round(val)}` : formatValue(val, primaryType, primaryFormat, true),
        },
      };

      const secondaryAxis = {
        type: 'value' as const,
        splitLine: { show: false },
        axisLabel: {
          color: textColor,
          fontSize: 11,
          formatter: (val: number) =>
            formatValue(
              val,
              secondarySeries?.semanticType ?? 'number',
              secondarySeries?.format,
              true
            ),
        },
      };

      const refOverlays = buildRefLineOverlays({
        refs: isRankCalc ? undefined : widget.style.referenceLines,
        values: primarySeries?.values ?? [],
        isHorizontal,
        isDark,
        formatVal: (v) => fmtVal(v, 0, true),
      });

      const seriesOptions: PrismSeriesOption[] = result.series.map((s, idx) => {
        const isOverlay = Boolean(s.overlayKind);
        const color =
          s.overlayKind === 'ma'
            ? '#f59e0b'
            : s.overlayKind === 'comparison'
              ? isDark
                ? '#94a3b8'
                : '#64748b'
              : palette.colors[idx % palette.colors.length];

        if (isOverlay) {
          return {
            name: s.name,
            type: 'line',
            yAxisIndex: 0,
            smooth: s.overlayKind === 'ma' ? true : widget.style.smooth ?? true,
            showSymbol: false,
            z: s.overlayKind === 'ma' ? 6 : 4,
            data: s.values,
            itemStyle: { color },
            lineStyle: {
              width: s.overlayKind === 'ma' ? 2.2 : 1.8,
              color,
              type: s.overlayKind === 'ma' ? 'dashed' : [4, 4],
            },
          };
        }

        if (widget.type === 'bar' || (isCombo && idx === 0)) {
          return {
            name: s.name,
            type: 'bar',
            yAxisIndex: 0,
            cursor: canCrossFilter ? 'pointer' : 'default',
            stack: isStacked ? 'total' : undefined,
            data: s.values,
            ...(result.isBinned ? { barCategoryGap: '6%' } : { barMaxWidth: 36 }),
            ...(idx === 0 && refOverlays.markLine
              ? { markLine: refOverlays.markLine as never }
              : {}),
            ...(idx === 0 && refOverlays.markArea
              ? { markArea: refOverlays.markArea as never }
              : {}),
            itemStyle: {
              borderRadius: isStacked
                ? idx === result.series.length - 1
                  ? isHorizontal
                    ? [0, 4, 4, 0]
                    : [4, 4, 0, 0]
                  : 0
                : isHorizontal
                  ? [0, 4, 4, 0]
                  : [4, 4, 0, 0],
            },
            label: widget.style.showValues
              ? {
                  show: true,
                  position: isHorizontal ? 'right' : 'top',
                  color: textColor,
                  fontSize: 10,
                  formatter: (p: unknown) => fmtVal((p as { value: unknown }).value, idx, true),
                }
              : undefined,
          };
        }

        return {
          name: s.name,
          type: 'line',
          yAxisIndex: useDualAxis ? 1 : 0,
          smooth: widget.style.smooth ?? true,
          showSymbol: result.categories.length <= 24,
          symbolSize: 6,
          data: s.values,
          lineStyle: { width: 2.5 },
          ...(idx === 0 && refOverlays.markLine
            ? { markLine: refOverlays.markLine as never }
            : {}),
          ...(idx === 0 && refOverlays.markArea
            ? { markArea: refOverlays.markArea as never }
            : {}),
          areaStyle: isArea
            ? {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: `${color}48` },
                  { offset: 1, color: `${color}04` },
                ]),
              }
            : undefined,
          label: widget.style.showValues
            ? {
                show: true,
                position: 'top',
                color: textColor,
                fontSize: 10,
                formatter: (p: unknown) => fmtVal((p as { value: unknown }).value, idx, true),
              }
            : undefined,
        };
      });

      const option: PrismEChartsOption = {
        color: palette.colors,
        animationDuration: 280,
        grid: {
          top: showLegend ? 32 : 16,
          right: 18,
          bottom: 24,
          left: isHorizontal ? 10 : 12,
          containLabel: true,
        },
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: widget.type === 'bar' ? 'shadow' : 'line' },
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: tooltipText, fontSize: 12 },
          formatter: (params: unknown) => {
            const list = Array.isArray(params) ? params : [params];
            const first = list[0] as { axisValueLabel?: string; dataIndex?: number } | undefined;
            const dIdx = first?.dataIndex ?? -1;
            const compIdx = result.series.findIndex((s) => s.overlayKind === 'comparison');
            const compVal = compIdx >= 0 && dIdx >= 0 ? result.series[compIdx]?.values[dIdx] : null;
            const primVal = dIdx >= 0 ? result.series[0]?.values[dIdx] : null;
            let deltaBadge = '';
            if (
              compVal !== null &&
              compVal !== undefined &&
              compVal !== 0 &&
              primVal !== null &&
              primVal !== undefined
            ) {
              const pct = ((primVal - compVal) / Math.abs(compVal)) * 100;
              const up = pct >= 0;
              const badgeColor = up ? '#10b981' : '#f43f5e';
              deltaBadge = `<span style="margin-left:6px;font-size:10px;font-weight:700;color:${badgeColor}">${up ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%</span>`;
            }
            const header = `<div style="font-weight:600;margin-bottom:4px">${first?.axisValueLabel ?? ''}</div>`;
            const lines = list
              .map((item, idx) => {
                const it = item as { marker: string; seriesName: string; value: unknown; seriesIndex?: number };
                const sIdx = it.seriesIndex ?? idx;
                const extra = sIdx === 0 && deltaBadge ? deltaBadge : '';
                return `<div style="display:flex;justify-content:space-between;gap:14px">
                  <span>${it.marker}${it.seriesName}</span>
                  <strong style="font-family:monospace">${fmtVal(it.value, sIdx)}${extra}</strong>
                </div>`;
              })
              .join('');
            return header + lines;
          },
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
        xAxis: isHorizontal ? valueAxis : categoryAxis,
        yAxis: isHorizontal
          ? categoryAxis
          : useDualAxis
            ? [valueAxis, secondaryAxis]
            : valueAxis,
        series: seriesOptions,
      };

      chart.setOption(option, true);
    }, [widget, result, theme, canCrossFilter]);

    if (result.categories.length === 0) {
      return (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-slate-400 p-4 text-center">
          <span>No matching data for current filters or column selection.</span>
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
