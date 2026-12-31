import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Check,
  Minus,
  PieChart,
  Target,
} from 'lucide-react';
import type { KpiQueryResult, KpiTargetConfig } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import { getPalette } from '@/features/widgets/palettes';

interface KpiWidgetProps {
  result: KpiQueryResult;
  paletteName?: string;
  kpiTarget?: KpiTargetConfig;
}

export function KpiWidget({ result, paletteName, kpiTarget }: KpiWidgetProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const palette = getPalette(paletteName);
  const accent = palette.accent;

  const formattedVal = formatValue(result.value, result.semanticType, result.format, true);
  const fullFormattedVal = formatValue(result.value, result.semanticType, result.format, false);
  const formattedBaseline =
    result.baselineValue !== undefined && result.baselineValue !== null
      ? formatValue(result.baselineValue, result.semanticType, result.format, true)
      : null;

  const hasShare =
    result.hasLocalFilters &&
    result.shareOfTotalPct !== null &&
    result.shareOfTotalPct !== undefined &&
    Number.isFinite(result.shareOfTotalPct);
  const sharePct = hasShare ? Math.max(0, result.shareOfTotalPct!) : 0;
  const shareLabel = `${sharePct.toFixed(1)}%`;

  const showShareAsHeadline = hasShare && result.displayMode === 'share_only';
  const showShareBadge = hasShare && result.displayMode === 'value_and_share';

  // Target / Goal threshold calculation
  const targetVal = kpiTarget?.value;
  const hasTarget =
    targetVal !== undefined &&
    Number.isFinite(targetVal) &&
    targetVal > 0 &&
    (showShareAsHeadline ? hasShare : result.value !== null && Number.isFinite(result.value));
  const currentForTarget = hasTarget
    ? showShareAsHeadline
      ? sharePct
      : (result.value as number)
    : 0;
  const lowerIsBetter = kpiTarget?.mode === 'lower_is_better';
  const pctOfTarget = hasTarget ? (currentForTarget / targetVal!) * 100 : 0;
  const targetStatus: 'good' | 'warn' | 'bad' = !hasTarget
    ? 'good'
    : lowerIsBetter
      ? currentForTarget <= targetVal!
        ? 'good'
        : currentForTarget <= targetVal! * 1.2
          ? 'warn'
          : 'bad'
      : pctOfTarget >= 100
        ? 'good'
        : pctOfTarget >= 75
          ? 'warn'
          : 'bad';
  const targetBadgeMeta =
    targetStatus === 'good'
      ? {
          label: lowerIsBetter ? 'Within Limit' : 'On Track',
          cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
          bar: '#10b981',
        }
      : targetStatus === 'warn'
        ? {
            label: lowerIsBetter ? 'Slightly High' : 'At Risk',
            cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
            bar: '#f59e0b',
          }
        : {
            label: lowerIsBetter ? 'Over Limit' : 'Below Goal',
            cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
            bar: '#f43f5e',
          };
  const formattedTarget = hasTarget
    ? showShareAsHeadline
      ? `${targetVal}%`
      : formatValue(targetVal, result.semanticType, result.format, true)
    : '';

  const delta = result.deltaPct;
  const hasDelta = delta !== null && delta !== undefined && Number.isFinite(delta);
  const isPositive = hasDelta && delta > 0.05;
  const isNegative = hasDelta && delta < -0.05;

  const deltaTooltip = result.deltaLabel
    ? `${result.deltaLabel}${
        result.deltaCurrValue !== undefined && result.deltaPrevValue !== undefined
          ? `: ${formatValue(result.deltaCurrValue, result.semanticType, result.format, true)} vs ${formatValue(
              result.deltaPrevValue,
              result.semanticType,
              result.format,
              true
            )}`
          : ''
      }`
    : 'Change vs previous period';

  const spark = result.sparkline ?? [];
  const width = 200;
  const height = 38;
  const padY = 5;

  let coords: Array<{ x: number; y: number; label: string; value: number }> = [];
  let svgPath = '';
  let areaPath = '';
  if (spark.length >= 2) {
    const vals = spark.map((p) => p.value);
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const range = max - min || 1;

    coords = spark.map((p, idx) => {
      const x = (idx / (spark.length - 1)) * width;
      const y = height - padY - ((p.value - min) / range) * (height - padY * 2);
      return { x, y, label: p.label, value: p.value };
    });

    svgPath = coords
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(' ');
    areaPath = `${svgPath} L ${width} ${height} L 0 ${height} Z`;
  }

  const hoveredPoint = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;

  const handleCopyHeadline = (e: React.MouseEvent) => {
    e.stopPropagation();
    const textToCopy = showShareAsHeadline ? shareLabel : fullFormattedVal;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(textToCopy).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    }
  };

  const gradId = `kpi-grad-${paletteName ?? 'indigo'}-${result.metricLabel.replace(/[^a-z0-9]/gi, '')}-${
    result.hasLocalFilters ? 'cond' : 'base'
  }`;

  return (
    <div className="h-full flex flex-col justify-between px-4 pb-3 pt-0.5 select-none">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleCopyHeadline}
            title={
              showShareAsHeadline
                ? `Click to copy ${shareLabel} (${fullFormattedVal} of ${formattedBaseline ?? 'total'})`
                : `Click to copy exact value: ${fullFormattedVal}`
            }
            className="text-left text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white truncate hover:opacity-80 transition-opacity cursor-copy"
          >
            {showShareAsHeadline ? shareLabel : formattedVal}
          </button>

          {copied && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
              <Check className="w-2.5 h-2.5" />
              <span>Copied</span>
            </span>
          )}

          {showShareBadge && !copied && (
            <span
              title={`${fullFormattedVal} out of ${formattedBaseline ?? 'total'}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold tabular-nums"
            >
              <PieChart className="w-2.5 h-2.5" />
              <span>{shareLabel} of total</span>
            </span>
          )}

          {result.snapshotPeriodLabel && !copied && (
            <span
              title={`Latest snapshot value as of ${result.snapshotPeriodLabel}${result.trendDateLabel ? ` (${result.trendDateLabel})` : ''}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[10px] font-semibold tabular-nums"
            >
              <Calendar className="w-2.5 h-2.5" />
              <span>as of {result.snapshotPeriodLabel}</span>
            </span>
          )}
        </div>

        {/* Subtitle / Delta / Scrubbing Readout */}
        <div className="mt-1 flex items-center gap-2 flex-wrap min-h-[20px]">
          {hoveredPoint ? (
            <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-200 tabular-nums">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: accent }}
              />
              <span>{hoveredPoint.label}:</span>
              <strong>
                {formatValue(hoveredPoint.value, result.semanticType, result.format, true)}
              </strong>
            </span>
          ) : showShareAsHeadline ? (
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {formattedVal}
              {formattedBaseline ? ` of ${formattedBaseline}` : ''}
              <span className="opacity-70"> · {result.rowCount.toLocaleString()} rows</span>
            </span>
          ) : (
            <>
              {hasDelta && (
                <span
                  title={deltaTooltip}
                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums cursor-help ${
                    isPositive
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : isNegative
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-500/10 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {isPositive ? (
                    <ArrowUpRight className="w-3 h-3" />
                  ) : isNegative ? (
                    <ArrowDownRight className="w-3 h-3" />
                  ) : (
                    <Minus className="w-3 h-3" />
                  )}
                  <span>
                    {delta > 0 ? '+' : ''}
                    {delta.toFixed(1)}%
                  </span>
                </span>
              )}
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {result.hasLocalFilters
                  ? `${result.rowCount.toLocaleString()} of ${result.baselineRowCount.toLocaleString()} rows`
                  : result.rowCount < result.totalRows
                    ? `${result.rowCount.toLocaleString()} of ${result.totalRows.toLocaleString()} rows`
                    : `${result.rowCount.toLocaleString()} rows`}
              </span>
              {result.kpiTrendMode &&
                result.kpiTrendMode !== 'none' &&
                result.dateCoveragePct !== undefined &&
                result.dateCoveragePct < 75 && (
                  <span
                    title={`Only ${result.dateCoveragePct}% of rows have a date in "${result.trendDateLabel ?? 'Trend Date'}". Sparkline and % change reflect dated rows only.`}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold cursor-help tabular-nums"
                  >
                    <AlertTriangle className="w-2.5 h-2.5" />
                    <span>{result.dateCoveragePct}% dated</span>
                  </span>
                )}
            </>
          )}
        </div>

        {/* Share-of-total progress bar when scoped by category (and no explicit goal bar) */}
        {!hasTarget && hasShare && (result.displayMode === 'share_only' || result.displayMode === 'value_and_share') && (
          <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.max(2, sharePct))}%`,
                backgroundColor: accent,
              }}
            />
          </div>
        )}

        {/* KPI Goal / Target Progress Bar & Threshold Pill */}
        {hasTarget && (
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-medium tabular-nums truncate">
                <Target className="w-2.5 h-2.5 opacity-75 shrink-0" />
                <span>
                  {kpiTarget?.label || 'Goal'}: {formattedTarget} ({pctOfTarget.toFixed(0)}%)
                </span>
              </span>
              <span
                className={`px-1.5 py-0.5 rounded font-semibold shrink-0 ${targetBadgeMeta.cls}`}
              >
                {targetBadgeMeta.label}
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.min(100, Math.max(3, pctOfTarget))}%`,
                  backgroundColor: targetBadgeMeta.bar,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Interactive Scrubbing Sparkline */}
      {spark.length >= 2 && (
        <div
          className={`mt-1.5 w-full ${hasShare || hasTarget ? 'h-6' : 'h-10'} overflow-visible cursor-crosshair`}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
            const idx = Math.round(ratio * (coords.length - 1));
            setHoverIdx(idx);
          }}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="w-full h-full overflow-visible"
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accent} stopOpacity="0.28" />
                <stop offset="100%" stopColor={accent} stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill={`url(#${gradId})`} />
            <path
              d={svgPath}
              fill="none"
              stroke={accent}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {hoveredPoint && (
              <>
                <line
                  x1={hoveredPoint.x}
                  x2={hoveredPoint.x}
                  y1={0}
                  y2={height}
                  stroke={accent}
                  strokeWidth="1"
                  strokeDasharray="2 2"
                  opacity="0.7"
                />
                <circle
                  cx={hoveredPoint.x}
                  cy={hoveredPoint.y}
                  r="3.2"
                  fill={accent}
                  stroke="white"
                  strokeWidth="1.4"
                />
              </>
            )}
          </svg>
        </div>
      )}
    </div>
  );
}
