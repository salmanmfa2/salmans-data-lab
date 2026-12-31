import { useEffect, useRef } from 'react';
import { echarts, type PrismEChartsOption } from '@/lib/echarts';
import type { MlFeatureImportance } from '@/services/mlClient';

function useEChart(option: PrismEChartsOption) {
  const ref = useRef<HTMLDivElement>(null);
  const instRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: 'canvas' });
    instRef.current = chart;
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(el);
    return () => {
      obs.disconnect();
      chart.dispose();
      instRef.current = null;
    };
  }, []);

  useEffect(() => {
    instRef.current?.setOption(option, true);
  }, [option]);

  return ref;
}

export function FeatureImportanceChart({
  items,
  theme,
}: {
  items: MlFeatureImportance[];
  theme: 'light' | 'dark';
}) {
  const isDark = theme === 'dark';
  const top = items.slice(0, 12).reverse();
  const textColor = isDark ? '#94a3b8' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(148,163,184,0.25)';

  const option: PrismEChartsOption = {
    animationDuration: 260,
    grid: { top: 10, right: 20, bottom: 20, left: 10, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: isDark ? '#151c29' : '#ffffff',
      borderColor: isDark ? '#2c3a52' : '#e2e8f0',
      textStyle: { color: isDark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
      formatter: (params: unknown) => {
        const p = (Array.isArray(params) ? params[0] : params) as { dataIndex: number };
        const it = top[p.dataIndex];
        if (!it) return '';
        const dirTag =
          it.direction === 'positive'
            ? '<span style="color:#10b981;font-weight:700"> (+)</span>'
            : it.direction === 'negative'
              ? '<span style="color:#f43f5e;font-weight:700"> (-)</span>'
              : '';
        return `<div style="font-weight:600">${it.label ?? it.feature}${dirTag}</div>
          <div style="font-family:monospace">Relative Impact: <strong>${it.normalizedPct ?? 0}%</strong></div>
          <div style="font-family:monospace;opacity:.75">Weight: ${it.rawValue ?? it.importance}</div>`;
      },
    },
    xAxis: {
      type: 'value',
      max: 100,
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10, formatter: '{value}%' },
    },
    yAxis: {
      type: 'category',
      data: top.map((i) => i.label ?? i.feature),
      axisLine: { lineStyle: { color: isDark ? '#243044' : '#e2e8f0' } },
      axisTick: { show: false },
      axisLabel: { color: textColor, fontSize: 11, width: 115, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 22,
        data: top.map((it) => ({
          value: it.normalizedPct ?? 0,
          itemStyle: {
            borderRadius: [0, 4, 4, 0],
            color:
              it.direction === 'positive'
                ? '#10b981'
                : it.direction === 'negative'
                  ? '#f43f5e'
                  : '#6366f1',
          },
        })),
      },
    ],
  };

  const ref = useEChart(option);
  return <div ref={ref} className="w-full h-64" />;
}

export function ActualVsPredictedChart({
  points,
  theme,
}: {
  points: Array<{ actual: number | null; predicted: number | null }>;
  theme: 'light' | 'dark';
}) {
  const isDark = theme === 'dark';
  const valid = points.filter(
    (p): p is { actual: number; predicted: number } =>
      typeof p.actual === 'number' && typeof p.predicted === 'number'
  );
  const allVals = valid.flatMap((p) => [p.actual, p.predicted]);
  const minV = allVals.length ? Math.min(...allVals) : 0;
  const maxV = allVals.length ? Math.max(...allVals) : 1;
  const textColor = isDark ? '#94a3b8' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(148,163,184,0.25)';

  const option: PrismEChartsOption = {
    animationDuration: 240,
    grid: { top: 14, right: 18, bottom: 32, left: 14, containLabel: true },
    tooltip: {
      trigger: 'item',
      backgroundColor: isDark ? '#151c29' : '#ffffff',
      borderColor: isDark ? '#2c3a52' : '#e2e8f0',
      textStyle: { color: isDark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
      formatter: (params: unknown) => {
        const d = (params as { data: [number, number] }).data;
        if (!Array.isArray(d)) return '';
        return `<div>Actual: <strong style="font-family:monospace">${d[0].toLocaleString()}</strong></div>
          <div>Predicted: <strong style="font-family:monospace">${d[1].toLocaleString()}</strong></div>`;
      },
    },
    xAxis: {
      type: 'value',
      name: 'Actual',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: textColor, fontSize: 11 },
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10 },
    },
    yAxis: {
      type: 'value',
      name: 'Predicted',
      nameTextStyle: { color: textColor, fontSize: 11 },
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10 },
    },
    series: [
      {
        type: 'scatter',
        symbolSize: 7,
        itemStyle: { color: '#6366f1', opacity: 0.65 },
        data: valid.map((p) => [p.actual, p.predicted]),
        markLine: {
          silent: true,
          symbol: ['none', 'none'],
          animation: false,
          lineStyle: { color: '#10b981', type: 'dashed', width: 1.5 },
          label: { show: true, formatter: 'Ideal (y = x)', color: '#10b981', fontSize: 10 },
          data: [[{ coord: [minV, minV] }, { coord: [maxV, maxV] }]] as never,
        },
      },
    ],
  };

  const ref = useEChart(option);
  return <div ref={ref} className="w-full h-64" />;
}

export function ResidualHistogramChart({
  bins,
  theme,
}: {
  bins: Array<{ label: string; min: number; max: number; count: number }>;
  theme: 'light' | 'dark';
}) {
  const isDark = theme === 'dark';
  const textColor = isDark ? '#94a3b8' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(148,163,184,0.25)';

  const option: PrismEChartsOption = {
    animationDuration: 240,
    grid: { top: 14, right: 16, bottom: 28, left: 10, containLabel: true },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: isDark ? '#151c29' : '#ffffff',
      borderColor: isDark ? '#2c3a52' : '#e2e8f0',
      textStyle: { color: isDark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
    },
    xAxis: {
      type: 'category',
      data: bins.map((b) => b.label),
      axisLabel: { color: textColor, fontSize: 9, rotate: 24, width: 70, overflow: 'truncate' },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10 },
    },
    series: [
      {
        name: 'Test Rows',
        type: 'bar',
        barCategoryGap: '8%',
        itemStyle: { color: '#8b5cf6', borderRadius: [4, 4, 0, 0] },
        data: bins.map((b) => b.count),
      },
    ],
  };

  const ref = useEChart(option);
  return <div ref={ref} className="w-full h-64" />;
}

export function RocCurveChart({
  curve,
  auc,
  theme,
}: {
  curve: Array<{ fpr: number; tpr: number }>;
  auc: number | null | undefined;
  theme: 'light' | 'dark';
}) {
  const isDark = theme === 'dark';
  const textColor = isDark ? '#94a3b8' : '#475569';
  const gridColor = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(148,163,184,0.25)';

  const option: PrismEChartsOption = {
    animationDuration: 240,
    grid: { top: 20, right: 16, bottom: 32, left: 14, containLabel: true },
    tooltip: {
      trigger: 'item',
      backgroundColor: isDark ? '#151c29' : '#ffffff',
      borderColor: isDark ? '#2c3a52' : '#e2e8f0',
      textStyle: { color: isDark ? '#f1f5f9' : '#0f172a', fontSize: 12 },
      formatter: (p: unknown) => {
        const d = (p as { data: [number, number] }).data;
        if (!Array.isArray(d)) return '';
        return `<div>FPR: <strong>${d[0]}</strong> · TPR: <strong>${d[1]}</strong></div>`;
      },
    },
    xAxis: {
      type: 'value',
      min: 0,
      max: 1,
      name: 'False Positive Rate',
      nameLocation: 'middle',
      nameGap: 20,
      nameTextStyle: { color: textColor, fontSize: 10 },
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10 },
    },
    yAxis: {
      type: 'value',
      min: 0,
      max: 1,
      name: 'True Positive Rate',
      nameTextStyle: { color: textColor, fontSize: 10 },
      splitLine: { lineStyle: { color: gridColor, type: 'dashed' } },
      axisLabel: { color: textColor, fontSize: 10 },
    },
    series: [
      {
        name: auc != null ? `ROC (AUC ${auc.toFixed(3)})` : 'ROC',
        type: 'line',
        showSymbol: false,
        smooth: true,
        lineStyle: { color: '#6366f1', width: 2.5 },
        areaStyle: { color: 'rgba(99, 102, 241, 0.14)' },
        data: curve.map((c) => [c.fpr, c.tpr]),
        markLine: {
          silent: true,
          symbol: ['none', 'none'],
          animation: false,
          lineStyle: { color: isDark ? '#64748b' : '#94a3b8', type: 'dashed', width: 1.2 },
          data: [[{ coord: [0, 0] }, { coord: [1, 1] }]] as never,
        },
      },
    ],
  };

  const ref = useEChart(option);
  return <div ref={ref} className="w-full h-64" />;
}

export function ConfusionMatrixView({
  labels,
  matrix,
}: {
  labels: string[];
  matrix: number[][];
}) {
  const maxVal = Math.max(1, ...matrix.flat());
  return (
    <div className="overflow-auto">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr>
            <th className="p-2 text-left text-[10px] uppercase tracking-wider text-slate-400">
              Actual \ Pred
            </th>
            {labels.map((lbl) => (
              <th
                key={lbl}
                className="p-2 text-center font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
              >
                {lbl}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, rIdx) => (
            <tr key={labels[rIdx]}>
              <td className="p-2 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                {labels[rIdx]}
              </td>
              {row.map((cnt, cIdx) => {
                const isDiag = rIdx === cIdx;
                const intensity = cnt / maxVal;
                const alpha = (0.12 + intensity * 0.55).toFixed(2);
                const bg = isDiag
                  ? `rgba(16, 185, 129, ${alpha})`
                  : cnt > 0
                    ? `rgba(244, 63, 94, ${alpha})`
                    : undefined;
                return (
                  <td
                    key={labels[cIdx]}
                    style={{ backgroundColor: bg }}
                    className="p-3 text-center font-mono font-bold text-slate-900 dark:text-white border border-slate-200/70 dark:border-slate-800 rounded"
                  >
                    {cnt.toLocaleString()}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
