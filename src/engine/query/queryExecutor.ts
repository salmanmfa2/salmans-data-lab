import type {
  AggregationFn,
  BoxplotGroupStat,
  BoxplotQueryResult,
  CellValue,
  ChartQueryResult,
  ChartSeriesResult,
  ColumnSchema,
  ColumnarTable,
  DatasetMeta,
  DatasetRelationship,
  FilterColumnMeta,
  GlobalFilter,
  KpiQueryResult,
  LocalFilterRule,
  NumberFormat,
  NumericBinConfig,
  PivotQueryResult,
  ScatterPoint,
  ScatterQueryResult,
  SemanticType,
  TableCalcMode,
  TableQueryResult,
  WidgetConfig,
  WidgetQueryResult,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { bucketDate, formatValue, suggestDateGranularity } from '@/engine/utils/formatters';
import {
  computePropagatedMasks,
  findRelationshipPath,
  normalizeKey,
} from '@/engine/relationships/relationshipEngine';
import { executeMapQuery } from '@/engine/query/mapQueryExecutor';

function computeNiceBinSize(min: number, max: number, targetBins = 8): number {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return 1;
  const raw = span / Math.max(1, targetBins);
  if (raw <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  if (norm <= 1) return Number((1 * mag).toPrecision(10));
  if (norm <= 2) return Number((2 * mag).toPrecision(10));
  if (norm <= 2.5) return Number((2.5 * mag).toPrecision(10));
  if (norm <= 5) return Number((5 * mag).toPrecision(10));
  return Number((10 * mag).toPrecision(10));
}

function formatBinEdge(val: number, semType: SemanticType, fmt?: NumberFormat): string {
  const clean = Math.abs(val) < 1e-12 ? 0 : Number(val.toPrecision(10));
  if (semType === 'currency') {
    return formatValue(clean, semType, { ...fmt, decimals: Number.isInteger(clean) ? 0 : Math.min(2, fmt?.decimals ?? 1), compact: Math.abs(clean) >= 1000 }, Math.abs(clean) >= 1000);
  }
  if (semType === 'percentage') {
    return `${(clean * 100).toFixed(Number.isInteger(clean * 100) ? 0 : 1)}%`;
  }
  if (Number.isInteger(clean)) {
    return clean.toLocaleString();
  }
  return Number(clean.toFixed(2)).toLocaleString();
}

function formatBinLabel(start: number, end: number, semType: SemanticType, fmt?: NumberFormat): string {
  return `${formatBinEdge(start, semType, fmt)} – ${formatBinEdge(end, semType, fmt)}`;
}

interface NumericBinner {
  binSize: number;
  origin: number;
  minIdx: number;
  maxIdx: number;
  getBinKey: (raw: CellValue) => { key: string; sortNum: number } | null;
  allBinLabels: Array<{ key: string; sortNum: number }>;
}

function buildNumericBinner(
  getter: (rowIdx: number) => CellValue,
  mask: Uint8Array,
  rowCount: number,
  binning: NumericBinConfig,
  semType: SemanticType,
  fmt?: NumberFormat
): NumericBinner | null {
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < rowCount; i++) {
    if (mask[i] === 0) continue;
    const raw = getter(i);
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      if (raw < minVal) minVal = raw;
      if (raw > maxVal) maxVal = raw;
    }
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) return null;

  const targetBins = Math.max(2, Math.min(30, binning.maxBins ?? 8));
  let binSize =
    binning.mode === 'fixed' && binning.binSize && Number.isFinite(binning.binSize) && binning.binSize > 0
      ? binning.binSize
      : computeNiceBinSize(minVal, maxVal, targetBins);
  if (!Number.isFinite(binSize) || binSize <= 0) binSize = 1;

  // Prevent pathological fixed bin sizes from creating huge loops
  const estCount = Math.floor((maxVal - minVal) / binSize) + 1;
  const origin = Math.floor(minVal / binSize) * binSize;
  const minIdx = Math.floor((minVal - origin) / binSize);
  const maxIdx = Math.max(minIdx, Math.floor((maxVal - origin) / binSize));

  const labelForIdx = (idx: number): { key: string; sortNum: number } => {
    const start = Number((origin + idx * binSize).toPrecision(10));
    const end = Number((origin + (idx + 1) * binSize).toPrecision(10));
    return { key: formatBinLabel(start, end, semType, fmt), sortNum: start };
  };

  const allBinLabels: Array<{ key: string; sortNum: number }> = [];
  if (estCount <= 50 && maxIdx - minIdx + 1 <= 50) {
    for (let idx = minIdx; idx <= maxIdx; idx++) {
      allBinLabels.push(labelForIdx(idx));
    }
  }

  return {
    binSize,
    origin,
    minIdx,
    maxIdx,
    getBinKey: (raw: CellValue) => {
      if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
      const idx = Math.floor((raw - origin) / binSize);
      return labelForIdx(idx);
    },
    allBinLabels,
  };
}

function computeCompetitionRanks(
  values: Array<number | null>,
  dir: 'desc' | 'asc'
): Array<number | null> {
  const indexed: Array<{ idx: number; val: number }> = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v !== null && v !== undefined && Number.isFinite(v)) {
      indexed.push({ idx: i, val: v });
    }
  }
  indexed.sort((a, b) => (dir === 'desc' ? b.val - a.val : a.val - b.val));
  const out: Array<number | null> = new Array(values.length).fill(null);
  let prevRank = 1;
  for (let k = 0; k < indexed.length; k++) {
    if (k > 0 && indexed[k].val !== indexed[k - 1].val) {
      prevRank = k + 1;
    }
    out[indexed[k].idx] = prevRank;
  }
  return out;
}

function applyChartTableCalc(
  series: ChartSeriesResult[],
  tableCalc: TableCalcMode,
  hasBreakdown: boolean,
  categoryCount: number
): ChartSeriesResult[] {
  if (tableCalc === 'none' || series.length === 0) return series;

  const pctFormat: NumberFormat = { percentage: true, decimals: 1 };
  const rankFormat: NumberFormat = { decimals: 0 };

  if (tableCalc === 'rank_desc' || tableCalc === 'rank_asc') {
    const dir = tableCalc === 'rank_desc' ? 'desc' : 'asc';
    return series
      .filter((s) => !s.overlayKind)
      .map((s) => ({
        ...s,
        values: computeCompetitionRanks(s.values, dir),
        semanticType: 'number' as SemanticType,
        format: rankFormat,
      }));
  }

  if (tableCalc === 'pct_of_row' && hasBreakdown) {
    const base = series.filter((s) => !s.overlayKind);
    const catTotals = new Array<number>(categoryCount).fill(0);
    for (let i = 0; i < categoryCount; i++) {
      for (const s of base) {
        const v = s.values[i];
        if (v !== null && Number.isFinite(v)) catTotals[i] += v;
      }
    }
    return base.map((s) => ({
      ...s,
      values: s.values.map((v, i) =>
        v === null || !Number.isFinite(v) || catTotals[i] === 0 ? null : v / catTotals[i]
      ),
      semanticType: 'percentage' as SemanticType,
      format: pctFormat,
    }));
  }

  if (tableCalc === 'pct_of_total' || tableCalc === 'pct_of_row') {
    const base = series.filter((s) => !s.overlayKind);
    if (hasBreakdown) {
      let grandSum = 0;
      for (const s of base) {
        for (const v of s.values) {
          if (v !== null && Number.isFinite(v)) grandSum += v;
        }
      }
      return base.map((s) => ({
        ...s,
        values: s.values.map((v) =>
          v === null || !Number.isFinite(v) || grandSum === 0 ? null : v / grandSum
        ),
        semanticType: 'percentage' as SemanticType,
        format: pctFormat,
      }));
    }

    return base.map((s) => {
      let sum = 0;
      for (const v of s.values) {
        if (v !== null && Number.isFinite(v)) sum += v;
      }
      return {
        ...s,
        values: s.values.map((v) =>
          v === null || !Number.isFinite(v) || sum === 0 ? null : v / sum
        ),
        semanticType: 'percentage' as SemanticType,
        format: pctFormat,
      };
    });
  }

  return series;
}

function applyPivotTableCalc(result: PivotQueryResult, tableCalc: TableCalcMode): PivotQueryResult {
  if (tableCalc === 'none' || result.rows.length === 0) return { ...result, tableCalc };

  const suffixMap: Record<TableCalcMode, string> = {
    none: '',
    pct_of_total: '· % of Total',
    pct_of_row: '· % of Row',
    pct_of_col: '· % of Col',
    rank_desc: '· Rank (High→Low)',
    rank_asc: '· Rank (Low→High)',
  };

  if (tableCalc === 'rank_desc' || tableCalc === 'rank_asc') {
    const dir = tableCalc === 'rank_desc' ? 'desc' : 'asc';
    const flatVals: Array<number | null> = [];
    for (const r of result.rows) {
      for (const c of r.cells) flatVals.push(c);
    }
    const flatRanks = computeCompetitionRanks(flatVals, dir);
    const colCount = result.colKeys.length;
    const rowTotalRanks = computeCompetitionRanks(
      result.rows.map((r) => r.rowTotal),
      dir
    );
    const colTotalRanks = computeCompetitionRanks(result.colTotals, dir);

    let maxAbsCell = 0;
    const rows = result.rows.map((r, rIdx) => {
      const cells = r.cells.map((_, cIdx) => {
        const rank = flatRanks[rIdx * colCount + cIdx];
        if (rank !== null && Math.abs(rank) > maxAbsCell) maxAbsCell = Math.abs(rank);
        return rank;
      });
      return { rowKey: r.rowKey, cells, rowTotal: rowTotalRanks[rIdx] };
    });

    return {
      ...result,
      metricLabel: `${result.metricLabel} ${suffixMap[tableCalc]}`,
      rows,
      colTotals: colTotalRanks,
      grandTotal: null,
      maxAbsCell,
      semanticType: 'number',
      format: { decimals: 0 },
      tableCalc,
    };
  }

  const grand = result.grandTotal && result.grandTotal !== 0 ? result.grandTotal : 0;
  let maxAbsCell = 0;

  const rows = result.rows.map((r) => {
    const rTot = r.rowTotal && r.rowTotal !== 0 ? r.rowTotal : 0;
    const cells = r.cells.map((val, cIdx) => {
      if (val === null || !Number.isFinite(val)) return null;
      const denom =
        tableCalc === 'pct_of_row'
          ? rTot
          : tableCalc === 'pct_of_col'
            ? (result.colTotals[cIdx] ?? 0)
            : grand;
      if (!denom || denom === 0) return null;
      const pct = val / denom;
      if (Math.abs(pct) > maxAbsCell) maxAbsCell = Math.abs(pct);
      return pct;
    });
    const nextRowTotal =
      tableCalc === 'pct_of_row'
        ? rTot !== 0
          ? 1
          : null
        : r.rowTotal !== null && grand !== 0
          ? r.rowTotal / grand
          : null;
    return { rowKey: r.rowKey, cells, rowTotal: nextRowTotal };
  });

  const colTotals = result.colTotals.map((ct) => {
    if (ct === null || !Number.isFinite(ct)) return null;
    if (tableCalc === 'pct_of_col') return ct !== 0 ? 1 : null;
    return grand !== 0 ? ct / grand : null;
  });

  return {
    ...result,
    metricLabel: `${result.metricLabel} ${suffixMap[tableCalc]}`,
    rows,
    colTotals,
    grandTotal: grand !== 0 ? 1 : null,
    maxAbsCell,
    semanticType: 'percentage',
    format: { percentage: true, decimals: 1 },
    tableCalc,
  };
}

function computePercentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeBoxplotGroup(category: string, rawValues: number[]): BoxplotGroupStat {
  const sorted = [...rawValues].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  const q1 = computePercentile(sorted, 0.25);
  const median = computePercentile(sorted, 0.5);
  const q3 = computePercentile(sorted, 0.75);
  const iqr = q3 - q1;

  if (iqr === 0) {
    return {
      category,
      min: sorted[0],
      q1,
      median,
      q3,
      max: sorted[n - 1],
      mean,
      count: n,
      outliers: [],
    };
  }

  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  let wMin = Infinity;
  let wMax = -Infinity;
  const allOutliers: number[] = [];

  for (let i = 0; i < n; i++) {
    const v = sorted[i];
    if (v < lowFence || v > highFence) {
      allOutliers.push(v);
    } else {
      if (v < wMin) wMin = v;
      if (v > wMax) wMax = v;
    }
  }

  if (!Number.isFinite(wMin)) wMin = sorted[0];
  if (!Number.isFinite(wMax)) wMax = sorted[n - 1];

  // Keep up to 40 representative outliers (preserving extremes)
  let outliers = allOutliers;
  if (allOutliers.length > 40) {
    outliers = [];
    const step = (allOutliers.length - 1) / 39;
    for (let k = 0; k < 40; k++) {
      outliers.push(allOutliers[Math.round(k * step)]);
    }
  }

  return {
    category,
    min: wMin,
    q1,
    median,
    q3,
    max: wMax,
    mean,
    count: n,
    outliers,
  };
}

function shiftBucketBackOneYear(bucket: string): string | null {
  // Matches YYYY, YYYY-MM, YYYY-MM-DD, YYYY-Q#, YYYY-W##
  const m = /^(\d{4})(.*)$/.exec(bucket);
  if (!m) return null;
  const prevYear = Number(m[1]) - 1;
  if (!Number.isFinite(prevYear)) return null;
  return `${prevYear}${m[2]}`;
}

function applyTimeSeriesOverlays(params: {
  widget: WidgetConfig;
  categories: string[];
  baseSeries: Array<{
    name: string;
    values: Array<number | null>;
    format?: WidgetConfig['query']['metrics'][number] extends never ? never : import('@/types/schema').NumberFormat;
    semanticType?: import('@/types/schema').SemanticType;
  }>;
  isDateDim: boolean;
  hasBreakdown: boolean;
  yoyLookup?: Map<string, number | null>;
}): import('@/types/schema').ChartSeriesResult[] {
  const { widget, categories, baseSeries, isDateDim, hasBreakdown, yoyLookup } = params;
  if (!isDateDim || categories.length === 0 || baseSeries.length === 0) return baseSeries;

  const isCumulative = Boolean(widget.query.cumulative);
  const maWindow = widget.query.movingAverageWindow;
  const compMode = widget.query.comparisonMode ?? 'none';
  if (!isCumulative && !maWindow && compMode === 'none') return baseSeries;

  // 1. Optional cumulative / running total transformation
  const workingSeries: import('@/types/schema').ChartSeriesResult[] = baseSeries.map((s) => {
    if (!isCumulative) return s;
    let running = 0;
    let seenAny = false;
    const cumVals = s.values.map((v) => {
      if (v === null || !Number.isFinite(v)) return seenAny ? running : null;
      seenAny = true;
      running += v;
      return Number(running.toPrecision(12));
    });
    return {
      ...s,
      name: `${s.name} (Cumul.)`,
      values: cumVals,
    };
  });

  // Skip overlay lines when multi-series breakdown makes overlays noisy (unless cumulative only)
  if (hasBreakdown) return workingSeries;

  const primary = workingSeries[0];
  const extras: import('@/types/schema').ChartSeriesResult[] = [];

  // 2. Moving Average overlay on primary metric
  if (maWindow && maWindow >= 2 && primary.values.length >= 2) {
    const maVals: Array<number | null> = primary.values.map((_, i) => {
      const start = Math.max(0, i - maWindow + 1);
      let sum = 0;
      let count = 0;
      for (let j = start; j <= i; j++) {
        const v = primary.values[j];
        if (v !== null && Number.isFinite(v)) {
          sum += v;
          count++;
        }
      }
      return count > 0 ? Number((sum / count).toPrecision(10)) : null;
    });
    extras.push({
      name: `${primary.name} (${maWindow}-pt MA)`,
      values: maVals,
      format: primary.format,
      semanticType: primary.semanticType,
      overlayKind: 'ma',
    });
  }

  // 3. Period Comparison overlay (Previous Period OR Year-over-Year)
  if (compMode === 'previous_period' && primary.values.length >= 2) {
    const prevVals: Array<number | null> = primary.values.map((_, i) =>
      i === 0 ? null : primary.values[i - 1]
    );
    extras.push({
      name: `${primary.name} (Prev Period)`,
      values: prevVals,
      format: primary.format,
      semanticType: primary.semanticType,
      overlayKind: 'comparison',
    });
  } else if (compMode === 'yoy') {
    const currMap = new Map<string, number | null>();
    categories.forEach((cat, i) => currMap.set(cat, primary.values[i]));

    let runningPrev = 0;
    let seenPrev = false;
    const yoyVals: Array<number | null> = categories.map((cat) => {
      const prevKey = shiftBucketBackOneYear(cat);
      if (!prevKey) return null;
      const rawPrev = yoyLookup?.has(prevKey)
        ? (yoyLookup.get(prevKey) ?? null)
        : (currMap.get(prevKey) ?? null);
      if (!isCumulative) return rawPrev;
      if (rawPrev === null || !Number.isFinite(rawPrev)) return seenPrev ? runningPrev : null;
      seenPrev = true;
      runningPrev += rawPrev;
      return Number(runningPrev.toPrecision(12));
    });
    if (yoyVals.some((v) => v !== null)) {
      extras.push({
        name: `${primary.name} (YoY)`,
        values: yoyVals,
        format: primary.format,
        semanticType: primary.semanticType,
        overlayKind: 'comparison',
      });
    }
  }

  return [...workingSeries, ...extras];
}

interface MetricAcc {
  sum: number;
  count: number;
  min: number;
  max: number;
  distinct?: Set<string>;
}

function createAcc(agg: AggregationFn): MetricAcc {
  return {
    sum: 0,
    count: 0,
    min: Infinity,
    max: -Infinity,
    distinct: agg === 'count_distinct' ? new Set<string>() : undefined,
  };
}

function updateAcc(acc: MetricAcc, val: CellValue, agg: AggregationFn): void {
  if (val === null || val === undefined || val === '') return;

  if (agg === 'count') {
    acc.count++;
    return;
  }

  if (agg === 'count_distinct') {
    acc.distinct!.add(String(val));
    acc.count++;
    return;
  }

  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return;
  acc.count++;
  acc.sum += num;
  if (num < acc.min) acc.min = num;
  if (num > acc.max) acc.max = num;
}

function finalizeAcc(acc: MetricAcc, agg: AggregationFn): number | null {
  switch (agg) {
    case 'count':
      return acc.count;
    case 'count_distinct':
      return acc.distinct ? acc.distinct.size : 0;
    case 'sum':
      return acc.count > 0 ? acc.sum : 0;
    case 'avg':
      return acc.count > 0 ? acc.sum / acc.count : null;
    case 'min':
      return acc.count > 0 ? acc.min : null;
    case 'max':
      return acc.count > 0 ? acc.max : null;
  }
}

/**
 * Resolves a column from either the primary dataset or any dataset reachable via relationships.
 * Returns an O(1) getter function keyed by row index of primaryDatasetId.
 */
function resolveColumnGetter(
  primaryDatasetId: string,
  targetDatasetId: string,
  targetColumnId: string,
  tables: Map<string, ColumnarTable>,
  relationships: DatasetRelationship[]
): ((rowIdx: number) => CellValue) | null {
  const primaryTable = tables.get(primaryDatasetId);
  if (!primaryTable) return null;

  if (primaryDatasetId === targetDatasetId) {
    const col = primaryTable.columns[targetColumnId];
    if (!col) return null;
    return (rowIdx: number) => col[rowIdx] ?? null;
  }

  const path = findRelationshipPath(relationships, primaryDatasetId, targetDatasetId);
  if (!path || path.length === 0) return null;

  const targetTable = tables.get(targetDatasetId);
  if (!targetTable) return null;
  const targetCol = targetTable.columns[targetColumnId];
  if (!targetCol) return null;

  // Build hash lookup backwards from targetTable to primaryTable
  const lastHop = path[path.length - 1];
  const lastToKeyCol = targetTable.columns[lastHop.toColumnId];
  if (!lastToKeyCol) return null;

  let currentLookup = new Map<string, CellValue>();
  for (let i = 0; i < targetTable.rowCount; i++) {
    const k = normalizeKey(lastToKeyCol[i]);
    if (k !== null && !currentLookup.has(k)) {
      currentLookup.set(k, targetCol[i] ?? null);
    }
  }

  // Collapse intermediate hops (if multi-hop)
  for (let h = path.length - 2; h >= 0; h--) {
    const hop = path[h];
    const nextHop = path[h + 1];
    const midTable = tables.get(hop.toDatasetId);
    if (!midTable) return null;
    const midInKeyCol = midTable.columns[hop.fromColumnId === hop.toColumnId ? hop.toColumnId : hop.toColumnId];
    const midOutKeyCol = midTable.columns[nextHop.fromColumnId];
    if (!midInKeyCol || !midOutKeyCol) return null;

    const nextLookup = new Map<string, CellValue>();
    for (let i = 0; i < midTable.rowCount; i++) {
      const inKey = normalizeKey(midInKeyCol[i]);
      const outKey = normalizeKey(midOutKeyCol[i]);
      if (inKey !== null && outKey !== null && currentLookup.has(outKey) && !nextLookup.has(inKey)) {
        nextLookup.set(inKey, currentLookup.get(outKey) ?? null);
      }
    }
    currentLookup = nextLookup;
  }

  const firstHop = path[0];
  const primaryKeyCol = primaryTable.columns[firstHop.fromColumnId];
  if (!primaryKeyCol) return null;

  const finalLookup = currentLookup;
  return (rowIdx: number) => {
    const k = normalizeKey(primaryKeyCol[rowIdx]);
    if (k === null) return null;
    return finalLookup.get(k) ?? null;
  };
}

/**
 * Applies per-widget categorical WHERE rules (supporting local & cross-dataset columns)
 * on top of the global dashboard filter mask.
 */
function applyLocalFiltersToMask(
  primaryDatasetId: string,
  baseMask: Uint8Array,
  localFilters: LocalFilterRule[] | undefined,
  tables: Map<string, ColumnarTable>,
  relationships: DatasetRelationship[]
): { effectiveMask: Uint8Array; hasActiveLocalFilters: boolean } {
  const activeRules = (localFilters ?? []).filter((r) => r.values && r.values.length > 0);
  if (activeRules.length === 0) {
    return { effectiveMask: baseMask, hasActiveLocalFilters: false };
  }

  const effectiveMask = new Uint8Array(baseMask);
  const compiled = activeRules
    .map((rule) => {
      const getter = resolveColumnGetter(
        primaryDatasetId,
        rule.datasetId,
        rule.columnId,
        tables,
        relationships
      );
      return getter
        ? {
            getter,
            operator: rule.operator,
            valueSet: new Set(rule.values.map((v) => String(v))),
          }
        : null;
    })
    .filter((c): c is NonNullable<typeof c> => c !== null);

  if (compiled.length === 0) {
    return { effectiveMask, hasActiveLocalFilters: false };
  }

  for (let i = 0; i < effectiveMask.length; i++) {
    if (effectiveMask[i] === 0) continue;
    for (let r = 0; r < compiled.length; r++) {
      const rule = compiled[r];
      const raw = rule.getter(i);
      const key = raw === null || raw === undefined ? '' : String(raw);
      const inSet = key !== '' && rule.valueSet.has(key);
      if ((rule.operator === 'in' && !inSet) || (rule.operator === 'not_in' && inSet)) {
        effectiveMask[i] = 0;
        break;
      }
    }
  }

  return { effectiveMask, hasActiveLocalFilters: true };
}

function getColumnSchema(
  datasets: Map<string, DatasetMeta>,
  datasetId: string,
  columnId: string
): ColumnSchema | undefined {
  return datasets.get(datasetId)?.columns.find((c) => c.id === columnId);
}

export interface TableQueryParams {
  search?: string;
  sortColumnId?: string;
  sortDirection?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function executeWidgetQuery(params: {
  widget: WidgetConfig;
  datasets: Map<string, DatasetMeta>;
  tables: Map<string, ColumnarTable>;
  relationships: DatasetRelationship[];
  filters: GlobalFilter[];
  tableParams?: TableQueryParams;
  precomputedMasks?: Map<string, Uint8Array>;
}): WidgetQueryResult {
  const startMs = performance.now();
  const { widget, datasets, tables, relationships, filters, tableParams, precomputedMasks } = params;

  if (widget.type === 'text') {
    return { kind: 'text' };
  }

  const primaryMeta = datasets.get(widget.datasetId);
  const primaryTable = tables.get(widget.datasetId);

  if (!primaryMeta || !primaryTable) {
    const elapsed = performance.now() - startMs;
    if (widget.type === 'kpi') {
      return {
        kind: 'kpi',
        value: null,
        displayMode: widget.query.kpiDisplayMode ?? 'value',
        hasLocalFilters: false,
        semanticType: 'number',
        metricLabel: widget.title,
        rowCount: 0,
        baselineRowCount: 0,
        totalRows: 0,
        executionMs: elapsed,
      };
    }
    if (widget.type === 'scatter') {
      return {
        kind: 'scatter',
        xLabel: 'X',
        yLabel: 'Y',
        xType: 'number',
        yType: 'number',
        series: [],
        rowCount: 0,
        totalRows: 0,
        sampled: false,
        executionMs: elapsed,
      };
    }
    if (widget.type === 'table') {
      return {
        kind: 'table',
        columns: [],
        rows: [],
        totalFilteredRows: 0,
        totalRows: 0,
        page: 0,
        pageSize: 25,
        executionMs: elapsed,
      };
    }
    if (widget.type === 'pivot') {
      return {
        kind: 'pivot',
        rowHeader: 'Row',
        colHeader: 'Column',
        metricLabel: widget.title,
        colKeys: [],
        rows: [],
        colTotals: [],
        grandTotal: null,
        maxAbsCell: 0,
        semanticType: 'number',
        rowCount: 0,
        totalRows: 0,
        executionMs: elapsed,
      };
    }
    if (widget.type === 'map') {
      return {
        kind: 'map',
        mode: widget.query.map?.mode ?? 'choropleth',
        metricLabel: widget.title,
        semanticType: 'number',
        points: [],
        regions: [],
        categories: [],
        valueMin: null,
        valueMax: null,
        colorValueMin: null,
        colorValueMax: null,
        quantileBreaks: [],
        skippedNullCount: 0,
        skippedInvalidCount: 0,
        skippedNullIslandCount: 0,
        sampled: false,
        rowCount: 0,
        totalRows: 0,
        executionMs: elapsed,
      };
    }
    return {
      kind: 'chart',
      categories: [],
      series: [],
      rowCount: 0,
      totalRows: 0,
      executionMs: elapsed,
    };
  }

  const masks = precomputedMasks ?? computePropagatedMasks(tables, relationships, filters);
  const baseMask = masks.get(widget.datasetId)!;
  const { effectiveMask, hasActiveLocalFilters } = applyLocalFiltersToMask(
    widget.datasetId,
    baseMask,
    widget.query.localFilters,
    tables,
    relationships
  );

  let baselineRowCount = 0;
  let activeRowCount = 0;
  for (let i = 0; i < baseMask.length; i++) {
    if (baseMask[i] === 1) baselineRowCount++;
    if (effectiveMask[i] === 1) activeRowCount++;
  }

  // 0. Map Widget (choropleth, points, bubble, hybrid, heatmap)
  if (widget.type === 'map') {
    return executeMapQuery({
      widget,
      primaryMeta,
      primaryTable,
      datasets,
      tables,
      relationships,
      effectiveMask,
      activeRowCount,
      startMs,
      resolveGetter: resolveColumnGetter,
      getSchema: getColumnSchema,
    });
  }

  // 1. KPI Widget (explicit modifiable Trend/Snapshot/Clean Stat mode + linked-table date support!)
  if (widget.type === 'kpi') {
    const metric = widget.query.metrics[0];
    const agg: AggregationFn = metric?.agg ?? 'count';
    const colSchema = metric ? getColumnSchema(datasets, metric.datasetId, metric.columnId) : undefined;
    const metricGetter = metric
      ? resolveColumnGetter(widget.datasetId, metric.datasetId, metric.columnId, tables, relationships)
      : null;

    const scopedAcc = createAcc(agg);
    const baselineAcc = hasActiveLocalFilters ? createAcc(agg) : null;

    const explicitBinding =
      widget.query.sparklineDate ??
      (widget.query.sparklineDateColumnId
        ? { datasetId: widget.datasetId, columnId: widget.query.sparklineDateColumnId }
        : undefined);

    // Explicit trend mode: never silently fall back to an unrelated/sparse date column!
    const kpiTrendMode =
      widget.query.kpiTrendMode ?? (explicitBinding ? 'period_trend' : 'none');

    const dateColSchema =
      kpiTrendMode !== 'none' && explicitBinding
        ? getColumnSchema(datasets, explicitBinding.datasetId, explicitBinding.columnId)
        : undefined;
    const dateGetter =
      kpiTrendMode !== 'none' && explicitBinding
        ? resolveColumnGetter(
            widget.datasetId,
            explicitBinding.datasetId,
            explicitBinding.columnId,
            tables,
            relationships
          )
        : null;

    let autoGran = dateColSchema
      ? suggestDateGranularity(dateColSchema.stats.minDate, dateColSchema.stats.maxDate)
      : ('month' as const);
    if (
      !widget.query.sparklineGranularity &&
      kpiTrendMode === 'latest_snapshot' &&
      dateColSchema &&
      autoGran === 'week' &&
      dateColSchema.stats.uniqueCount <= 16
    ) {
      autoGran =
        dateColSchema.stats.minDate?.slice(0, 7) === dateColSchema.stats.maxDate?.slice(0, 7)
          ? 'day'
          : 'month';
    }
    const sparkGranularity = widget.query.sparklineGranularity ?? autoGran;
    const sparkBuckets = dateGetter ? new Map<string, MetricAcc>() : null;
    const baselineSparkBuckets =
      dateGetter && kpiTrendMode === 'latest_snapshot' && hasActiveLocalFilters
        ? new Map<string, MetricAcc>()
        : null;
    let datedRowCount = 0;

    for (let i = 0; i < primaryTable.rowCount; i++) {
      if (baseMask[i] === 0) continue;
      const val = metric ? (metricGetter ? metricGetter(i) : null) : 1;

      if (baselineAcc) {
        updateAcc(baselineAcc, val, agg);
      }
      if (baselineSparkBuckets && dateGetter) {
        const rawDate = dateGetter(i);
        if (typeof rawDate === 'string' && rawDate.length >= 10) {
          const bKey = bucketDate(rawDate, sparkGranularity);
          let bAcc = baselineSparkBuckets.get(bKey);
          if (!bAcc) {
            bAcc = createAcc(agg);
            baselineSparkBuckets.set(bKey, bAcc);
          }
          updateAcc(bAcc, val, agg);
        }
      }

      if (effectiveMask[i] === 0) continue;
      updateAcc(scopedAcc, val, agg);

      if (sparkBuckets && dateGetter) {
        const rawDate = dateGetter(i);
        if (typeof rawDate === 'string' && rawDate.length >= 10) {
          datedRowCount++;
          const bKey = bucketDate(rawDate, sparkGranularity);
          let bAcc = sparkBuckets.get(bKey);
          if (!bAcc) {
            bAcc = createAcc(agg);
            sparkBuckets.set(bKey, bAcc);
          }
          updateAcc(bAcc, val, agg);
        }
      }
    }

    let sparkline: Array<{ label: string; value: number }> | undefined;
    let deltaPct: number | null = null;
    let deltaLabel: string | undefined;
    let deltaPrevValue: number | undefined;
    let deltaCurrValue: number | undefined;
    let snapshotPeriodLabel: string | undefined;
    let snapshotScopedValue: number | null | undefined;
    let snapshotBaselineValue: number | null | undefined;

    if (sparkBuckets && sparkBuckets.size >= 1) {
      const sortedKeys = Array.from(sparkBuckets.keys()).sort((a, b) => a.localeCompare(b));
      const fullSeries = sortedKeys.map((label) => ({
        label,
        value: finalizeAcc(sparkBuckets.get(label)!, agg) ?? 0,
      }));
      const trimmedSeries = fullSeries.slice(-24);
      if (trimmedSeries.length >= 2) {
        sparkline = trimmedSeries;
      }

      const currItem = fullSeries[fullSeries.length - 1];
      if (kpiTrendMode === 'latest_snapshot' && currItem) {
        snapshotPeriodLabel = currItem.label;
        snapshotScopedValue = currItem.value;
        if (baselineSparkBuckets && baselineSparkBuckets.has(currItem.label)) {
          snapshotBaselineValue = finalizeAcc(baselineSparkBuckets.get(currItem.label)!, agg);
        }
      }

      if (fullSeries.length >= 2 && currItem) {
        const basis = widget.query.kpiComparisonBasis ?? 'previous_period';
        if (basis === 'yoy') {
          const prevYrKey = shiftBucketBackOneYear(currItem.label);
          const prevYrItem = prevYrKey ? fullSeries.find((p) => p.label === prevYrKey) : undefined;
          if (prevYrItem) {
            deltaPrevValue = prevYrItem.value;
            deltaCurrValue = currItem.value;
            deltaLabel = `${currItem.label} vs ${prevYrItem.label} (YoY)`;
            if (prevYrItem.value !== 0) {
              deltaPct = ((currItem.value - prevYrItem.value) / Math.abs(prevYrItem.value)) * 100;
            }
          }
        } else if (basis === 'vs_avg') {
          const avgAll = fullSeries.reduce((s, p) => s + p.value, 0) / fullSeries.length;
          deltaPrevValue = avgAll;
          deltaCurrValue = currItem.value;
          deltaLabel = `${currItem.label} vs ${sparkGranularity} avg`;
          if (avgAll !== 0) {
            deltaPct = ((currItem.value - avgAll) / Math.abs(avgAll)) * 100;
          }
        } else {
          const prevItem = fullSeries[fullSeries.length - 2];
          deltaPrevValue = prevItem.value;
          deltaCurrValue = currItem.value;
          deltaLabel = `${currItem.label} vs ${prevItem.label}`;
          if (prevItem.value !== 0) {
            deltaPct = ((currItem.value - prevItem.value) / Math.abs(prevItem.value)) * 100;
          }
        }
      }
    }

    const scopedValue =
      kpiTrendMode === 'latest_snapshot' && snapshotScopedValue !== undefined
        ? snapshotScopedValue
        : finalizeAcc(scopedAcc, agg);
    const baselineValue =
      kpiTrendMode === 'latest_snapshot' && snapshotBaselineValue !== undefined
        ? snapshotBaselineValue
        : baselineAcc
          ? finalizeAcc(baselineAcc, agg)
          : scopedValue;

    let shareOfTotalPct: number | null = null;
    if (hasActiveLocalFilters) {
      const isAdditive = agg === 'sum' || agg === 'count' || agg === 'count_distinct';
      if (isAdditive && baselineValue !== null && baselineValue !== 0 && scopedValue !== null) {
        shareOfTotalPct = (scopedValue / baselineValue) * 100;
      } else if (baselineRowCount > 0) {
        shareOfTotalPct = (activeRowCount / baselineRowCount) * 100;
      }
    }

    const effType =
      agg === 'count' || agg === 'count_distinct'
        ? 'number'
        : colSchema
          ? getEffectiveType(colSchema)
          : 'number';

    const displayMode =
      widget.query.kpiDisplayMode ?? (hasActiveLocalFilters ? 'value_and_share' : 'value');

    const dateCoveragePct =
      kpiTrendMode !== 'none' && dateGetter && activeRowCount > 0
        ? Math.round((datedRowCount / activeRowCount) * 1000) / 10
        : undefined;

    const result: KpiQueryResult = {
      kind: 'kpi',
      value: scopedValue,
      baselineValue,
      shareOfTotalPct,
      displayMode,
      hasLocalFilters: hasActiveLocalFilters,
      format:
        agg === 'count' || agg === 'count_distinct'
          ? { decimals: 0, compact: true }
          : colSchema?.format,
      semanticType: effType,
      metricLabel: metric?.label ?? colSchema?.label ?? 'Total Rows',
      sparkline,
      deltaPct,
      deltaLabel,
      deltaPrevValue,
      deltaCurrValue,
      kpiTrendMode,
      snapshotPeriodLabel,
      dateCoveragePct,
      trendDateLabel: dateColSchema?.label,
      rowCount: activeRowCount,
      baselineRowCount,
      totalRows: primaryTable.rowCount,
      executionMs: performance.now() - startMs,
    };
    return result;
  }

  // 2. Table Widget
  if (widget.type === 'table') {
    const selectedIds =
      widget.query.tableColumns && widget.query.tableColumns.length > 0
        ? widget.query.tableColumns
        : primaryMeta.columns.slice(0, 10).map((c) => c.id);

    const cols = selectedIds
      .map((id) => primaryMeta.columns.find((c) => c.id === id))
      .filter((c): c is ColumnSchema => Boolean(c));

    const searchLower = (tableParams?.search ?? '').trim().toLowerCase();
    const matchedIndices: number[] = [];

    for (let i = 0; i < primaryTable.rowCount; i++) {
      if (effectiveMask[i] === 0) continue;
      if (searchLower) {
        let hit = false;
        for (let c = 0; c < cols.length; c++) {
          const v = primaryTable.columns[cols[c].id]?.[i];
          if (v !== null && v !== undefined && String(v).toLowerCase().includes(searchLower)) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
      }
      matchedIndices.push(i);
    }

    if (tableParams?.sortColumnId) {
      const sortCol = primaryTable.columns[tableParams.sortColumnId];
      if (sortCol) {
        const dir = tableParams.sortDirection === 'desc' ? -1 : 1;
        matchedIndices.sort((a, b) => {
          const va = sortCol[a];
          const vb = sortCol[b];
          if (va === vb) return 0;
          if (va === null || va === undefined) return 1;
          if (vb === null || vb === undefined) return -1;
          if (typeof va === 'number' && typeof vb === 'number') {
            return (va - vb) * dir;
          }
          return String(va).localeCompare(String(vb)) * dir;
        });
      }
    }

    const pageSize = tableParams?.pageSize ?? 25;
    const page = Math.max(0, tableParams?.page ?? 0);
    const sliceStart = page * pageSize;
    const sliceEnd = Math.min(matchedIndices.length, sliceStart + pageSize);

    const rows: Record<string, CellValue>[] = [];
    for (let k = sliceStart; k < sliceEnd; k++) {
      const rIdx = matchedIndices[k];
      const row: Record<string, CellValue> = {};
      for (const col of cols) {
        row[col.id] = primaryTable.columns[col.id]?.[rIdx] ?? null;
      }
      rows.push(row);
    }

    const result: TableQueryResult = {
      kind: 'table',
      columns: cols.map((c) => ({
        id: c.id,
        label: c.label,
        type: getEffectiveType(c),
        subtype: c.stats.categorySubtype,
        format: c.format,
      })),
      rows,
      totalFilteredRows: matchedIndices.length,
      totalRows: primaryTable.rowCount,
      page,
      pageSize,
      executionMs: performance.now() - startMs,
    };
    return result;
  }

  // 2b. Pivot Table Widget (Rows x Columns cross-tab matrix with totals & heatmap scaling)
  if (widget.type === 'pivot') {
    const rowDim = widget.query.dimension;
    const colDim = widget.query.breakdown;
    const metric = widget.query.metrics[0];
    const agg: AggregationFn = metric?.agg ?? 'count';
    const metricSchema = metric ? getColumnSchema(datasets, metric.datasetId, metric.columnId) : undefined;
    const rowSchema = rowDim ? getColumnSchema(datasets, rowDim.datasetId, rowDim.columnId) : undefined;
    const colSchema = colDim ? getColumnSchema(datasets, colDim.datasetId, colDim.columnId) : undefined;

    const rowGetter = rowDim
      ? resolveColumnGetter(widget.datasetId, rowDim.datasetId, rowDim.columnId, tables, relationships)
      : null;
    const colGetter = colDim
      ? resolveColumnGetter(widget.datasetId, colDim.datasetId, colDim.columnId, tables, relationships)
      : null;
    const metricGetter = metric
      ? resolveColumnGetter(widget.datasetId, metric.datasetId, metric.columnId, tables, relationships)
      : null;

    if (!rowGetter || !colGetter) {
      return {
        kind: 'pivot',
        rowHeader: rowSchema?.label ?? 'Row',
        colHeader: colSchema?.label ?? 'Column',
        metricLabel: metric?.label ?? metricSchema?.label ?? 'Count',
        colKeys: [],
        rows: [],
        colTotals: [],
        grandTotal: null,
        maxAbsCell: 0,
        semanticType: 'number',
        rowCount: activeRowCount,
        totalRows: primaryTable.rowCount,
        executionMs: performance.now() - startMs,
      };
    }

    const isDateRow = rowSchema ? getEffectiveType(rowSchema) === 'date' : false;
    const isNumericRow = rowSchema
      ? ['number', 'currency', 'percentage'].includes(getEffectiveType(rowSchema))
      : false;
    const rowBinner =
      isNumericRow && rowDim?.binning?.enabled && rowSchema
        ? buildNumericBinner(
            rowGetter,
            effectiveMask,
            primaryTable.rowCount,
            rowDim.binning,
            getEffectiveType(rowSchema),
            rowSchema.format
          )
        : null;
    const rowGran =
      rowDim?.dateGranularity ??
      (isDateRow ? suggestDateGranularity(rowSchema?.stats.minDate, rowSchema?.stats.maxDate) : 'month');

    const matrix = new Map<string, Map<string, MetricAcc>>();
    const rowTotalAccs = new Map<string, MetricAcc>();
    const colTotalAccs = new Map<string, MetricAcc>();
    const rowBinOrder = new Map<string, number>();
    const grandAcc = createAcc(agg);

    if (rowBinner) {
      for (const b of rowBinner.allBinLabels) {
        rowBinOrder.set(b.key, b.sortNum);
        rowTotalAccs.set(b.key, createAcc(agg));
      }
    }

    for (let i = 0; i < primaryTable.rowCount; i++) {
      if (effectiveMask[i] === 0) continue;
      const rawR = rowGetter(i);
      let rKey: string;
      if (rowBinner) {
        const binned = rowBinner.getBinKey(rawR);
        if (!binned) continue;
        rKey = binned.key;
        rowBinOrder.set(binned.key, binned.sortNum);
      } else {
        rKey =
          rawR === null || rawR === undefined || rawR === ''
            ? '(Blank)'
            : isDateRow
              ? bucketDate(String(rawR), rowGran)
              : String(rawR);
      }

      const rawC = colGetter(i);
      const cKey =
        rawC === null || rawC === undefined || rawC === '' ? '(Blank)' : String(rawC);

      const val = metric ? (metricGetter ? metricGetter(i) : null) : 1;

      let inner = matrix.get(rKey);
      if (!inner) {
        inner = new Map<string, MetricAcc>();
        matrix.set(rKey, inner);
      }
      let cAcc = inner.get(cKey);
      if (!cAcc) {
        cAcc = createAcc(agg);
        inner.set(cKey, cAcc);
      }
      updateAcc(cAcc, val, agg);

      let rTot = rowTotalAccs.get(rKey);
      if (!rTot) {
        rTot = createAcc(agg);
        rowTotalAccs.set(rKey, rTot);
      }
      updateAcc(rTot, val, agg);

      let colTot = colTotalAccs.get(cKey);
      if (!colTot) {
        colTot = createAcc(agg);
        colTotalAccs.set(cKey, colTot);
      }
      updateAcc(colTot, val, agg);
      updateAcc(grandAcc, val, agg);
    }

    const colOrd = colSchema?.stats.ordinalOrder;
    const colRank = colOrd ? new Map(colOrd.map((v, idx) => [v.toLowerCase(), idx])) : null;
    const colKeys = Array.from(colTotalAccs.entries())
      .map(([k, a]) => ({ k, total: finalizeAcc(a, agg) ?? 0 }))
      .sort((a, b) => {
        if (colRank) {
          const ra = colRank.get(a.k.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          const rb = colRank.get(b.k.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          if (ra !== rb) return ra - rb;
        }
        return b.total - a.total;
      })
      .slice(0, 12)
      .map((x) => x.k);

    const rowOrd = rowSchema?.stats.ordinalOrder;
    const rowRank = rowOrd ? new Map(rowOrd.map((v, idx) => [v.toLowerCase(), idx])) : null;
    const sortedRowKeys = Array.from(rowTotalAccs.entries())
      .map(([k, a]) => ({ k, total: finalizeAcc(a, agg) ?? 0 }))
      .sort((a, b) => {
        if (rowBinner) {
          const oa = rowBinOrder.get(a.k) ?? Number.MAX_SAFE_INTEGER;
          const ob = rowBinOrder.get(b.k) ?? Number.MAX_SAFE_INTEGER;
          return oa - ob;
        }
        if (isDateRow) return a.k.localeCompare(b.k);
        if (rowRank) {
          const ra = rowRank.get(a.k.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          const rb = rowRank.get(b.k.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          if (ra !== rb) return ra - rb;
        }
        return b.total - a.total;
      })
      .slice(0, widget.query.limit ?? (rowBinner ? 50 : 30))
      .map((x) => x.k);

    let maxAbsCell = 0;
    const rows = sortedRowKeys.map((rKey) => {
      const inner = matrix.get(rKey);
      const cells = colKeys.map((cKey) => {
        const a = inner?.get(cKey);
        const v = a ? finalizeAcc(a, agg) : null;
        if (v !== null && Math.abs(v) > maxAbsCell) maxAbsCell = Math.abs(v);
        return v;
      });
      const rTotAcc = rowTotalAccs.get(rKey);
      return {
        rowKey: rKey,
        cells,
        rowTotal: rTotAcc ? finalizeAcc(rTotAcc, agg) : null,
      };
    });

    const colTotals = colKeys.map((cKey) => {
      const a = colTotalAccs.get(cKey);
      return a ? finalizeAcc(a, agg) : null;
    });

    const effType =
      agg === 'count' || agg === 'count_distinct'
        ? 'number'
        : metricSchema
          ? getEffectiveType(metricSchema)
          : 'number';

    const pivotResult: PivotQueryResult = {
      kind: 'pivot',
      rowHeader: rowSchema?.label ?? 'Row',
      colHeader: colSchema?.label ?? 'Column',
      metricLabel: metric?.label ?? metricSchema?.label ?? 'Count',
      colKeys,
      rows,
      colTotals,
      grandTotal: finalizeAcc(grandAcc, agg),
      maxAbsCell,
      semanticType: effType,
      format:
        agg === 'count' || agg === 'count_distinct'
          ? { decimals: 0, compact: false }
          : metricSchema?.format,
      rowCount: activeRowCount,
      totalRows: primaryTable.rowCount,
      executionMs: performance.now() - startMs,
    };
    return applyPivotTableCalc(pivotResult, widget.query.tableCalc ?? 'none');
  }

  // 2c. Scatter Plot Widget (X measure vs Y measure, optionally grouped by Dimension or Color-By!)
  if (widget.type === 'scatter') {
    const xMetric = widget.query.metrics[0];
    const yMetric = widget.query.metrics[1] ?? widget.query.metrics[0];
    const xSchema = xMetric ? getColumnSchema(datasets, xMetric.datasetId, xMetric.columnId) : undefined;
    const ySchema = yMetric ? getColumnSchema(datasets, yMetric.datasetId, yMetric.columnId) : undefined;
    const xGetter = xMetric
      ? resolveColumnGetter(widget.datasetId, xMetric.datasetId, xMetric.columnId, tables, relationships)
      : null;
    const yGetter = yMetric
      ? resolveColumnGetter(widget.datasetId, yMetric.datasetId, yMetric.columnId, tables, relationships)
      : null;

    if (!xGetter || !yGetter) {
      return {
        kind: 'scatter',
        xLabel: xSchema?.label ?? 'X',
        yLabel: ySchema?.label ?? 'Y',
        xType: xSchema ? getEffectiveType(xSchema) : 'number',
        yType: ySchema ? getEffectiveType(ySchema) : 'number',
        series: [],
        rowCount: activeRowCount,
        totalRows: primaryTable.rowCount,
        sampled: false,
        executionMs: performance.now() - startMs,
      };
    }

    const groupDim = widget.query.breakdown;
    const groupGetter = groupDim
      ? resolveColumnGetter(widget.datasetId, groupDim.datasetId, groupDim.columnId, tables, relationships)
      : null;
    const labelDim = widget.query.dimension;
    const labelGetter = labelDim
      ? resolveColumnGetter(widget.datasetId, labelDim.datasetId, labelDim.columnId, tables, relationships)
      : null;

    const MAX_POINTS = 1500;
    const seriesMap = new Map<string, ScatterPoint[]>();
    let totalCollected = 0;

    if (labelDim && labelGetter) {
      // Grouped scatter: 1 bubble per Dimension value (e.g. Product or Region)
      const buckets = new Map<string, { x: MetricAcc; y: MetricAcc; group: string }>();
      const xAgg = xMetric.agg === 'count' ? 'sum' : xMetric.agg;
      const yAgg = yMetric.agg === 'count' ? 'sum' : yMetric.agg;
      for (let i = 0; i < primaryTable.rowCount; i++) {
        if (effectiveMask[i] === 0) continue;
        const lblRaw = labelGetter(i);
        const key = lblRaw === null || lblRaw === undefined || lblRaw === '' ? '(Blank)' : String(lblRaw);
        let b = buckets.get(key);
        if (!b) {
          const gRaw = groupGetter ? groupGetter(i) : null;
          b = {
            x: createAcc(xAgg),
            y: createAcc(yAgg),
            group: gRaw === null || gRaw === undefined || gRaw === '' ? 'Series' : String(gRaw),
          };
          buckets.set(key, b);
        }
        updateAcc(b.x, xGetter(i), xAgg);
        updateAcc(b.y, yGetter(i), yAgg);
      }

      for (const [name, b] of buckets.entries()) {
        if (totalCollected >= MAX_POINTS) break;
        const xv = finalizeAcc(b.x, xAgg);
        const yv = finalizeAcc(b.y, yAgg);
        if (xv === null || yv === null) continue;
        let arr = seriesMap.get(b.group);
        if (!arr) {
          arr = [];
          seriesMap.set(b.group, arr);
        }
        arr.push({ x: xv, y: yv, name, group: b.group });
        totalCollected++;
      }
    } else {
      // Raw row-level correlation scatter
      const step = Math.max(1, Math.floor(activeRowCount / MAX_POINTS));
      let seen = 0;
      for (let i = 0; i < primaryTable.rowCount; i++) {
        if (effectiveMask[i] === 0) continue;
        if (seen++ % step !== 0) continue;
        const xv = xGetter(i);
        const yv = yGetter(i);
        if (typeof xv !== 'number' || typeof yv !== 'number' || !Number.isFinite(xv) || !Number.isFinite(yv)) {
          continue;
        }
        const gRaw = groupGetter ? groupGetter(i) : null;
        const group = gRaw === null || gRaw === undefined || gRaw === '' ? 'Records' : String(gRaw);
        let arr = seriesMap.get(group);
        if (!arr) {
          arr = [];
          seriesMap.set(group, arr);
        }
        arr.push({ x: xv, y: yv, group });
        totalCollected++;
        if (totalCollected >= MAX_POINTS) break;
      }
    }

    const scatterRes: ScatterQueryResult = {
      kind: 'scatter',
      xLabel: xMetric.label ?? xSchema?.label ?? 'X',
      yLabel: yMetric.label ?? ySchema?.label ?? 'Y',
      xType: xSchema ? getEffectiveType(xSchema) : 'number',
      yType: ySchema ? getEffectiveType(ySchema) : 'number',
      xFormat: xSchema?.format,
      yFormat: ySchema?.format,
      series: Array.from(seriesMap.entries())
        .slice(0, 8)
        .map(([name, points]) => ({ name, points })),
      rowCount: activeRowCount,
      totalRows: primaryTable.rowCount,
      sampled: activeRowCount > MAX_POINTS && !labelDim,
      executionMs: performance.now() - startMs,
    };
    return scatterRes;
  }

  // 2d. Box-and-Whisker Plot (quartiles + Tukey 1.5×IQR whiskers & outliers per group)
  if (widget.type === 'boxplot') {
    const metric = widget.query.metrics[0];
    const metricSchema = metric
      ? getColumnSchema(datasets, metric.datasetId, metric.columnId)
      : undefined;
    const metricGetter = metric
      ? resolveColumnGetter(
          widget.datasetId,
          metric.datasetId,
          metric.columnId,
          tables,
          relationships
        )
      : null;

    if (!metric || !metricGetter) {
      return {
        kind: 'boxplot',
        metricLabel: metricSchema?.label ?? 'Value',
        semanticType: metricSchema ? getEffectiveType(metricSchema) : 'number',
        format: metricSchema?.format,
        groups: [],
        rowCount: activeRowCount,
        totalRows: primaryTable.rowCount,
        executionMs: performance.now() - startMs,
      };
    }

    const dim = widget.query.dimension;
    const dimSchema = dim ? getColumnSchema(datasets, dim.datasetId, dim.columnId) : undefined;
    const dimGetter = dim
      ? resolveColumnGetter(widget.datasetId, dim.datasetId, dim.columnId, tables, relationships)
      : null;
    const isDateDim = dimSchema ? getEffectiveType(dimSchema) === 'date' : false;
    const isNumericDim = dimSchema
      ? ['number', 'currency', 'percentage'].includes(getEffectiveType(dimSchema))
      : false;
    const binner =
      dim && dimGetter && isNumericDim && dim.binning?.enabled && dimSchema
        ? buildNumericBinner(
            dimGetter,
            effectiveMask,
            primaryTable.rowCount,
            dim.binning,
            getEffectiveType(dimSchema),
            dimSchema.format
          )
        : null;
    const dateGranularity =
      dim?.dateGranularity ??
      (isDateDim
        ? suggestDateGranularity(dimSchema?.stats.minDate, dimSchema?.stats.maxDate)
        : 'month');

    const bucketMap = new Map<string, number[]>();
    const binOrderMap = new Map<string, number>();

    for (let i = 0; i < primaryTable.rowCount; i++) {
      if (effectiveMask[i] === 0) continue;
      const v = metricGetter(i);
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;

      let key = 'All Records';
      if (dim && dimGetter) {
        const raw = dimGetter(i);
        if (binner) {
          const b = binner.getBinKey(raw);
          if (!b) continue;
          key = b.key;
          binOrderMap.set(b.key, b.sortNum);
        } else if (raw === null || raw === undefined || raw === '') {
          key = '(Blank)';
        } else if (isDateDim) {
          key = bucketDate(String(raw), dateGranularity);
        } else {
          key = String(raw);
        }
      }

      let arr = bucketMap.get(key);
      if (!arr) {
        arr = [];
        bucketMap.set(key, arr);
      }
      arr.push(v);
    }

    const ordinalOrder = dimSchema?.stats.ordinalOrder;
    const ordinalRank = ordinalOrder
      ? new Map(ordinalOrder.map((val, idx) => [val.toLowerCase(), idx]))
      : null;

    let groups = Array.from(bucketMap.entries())
      .filter(([, vals]) => vals.length > 0)
      .map(([cat, vals]) => computeBoxplotGroup(cat, vals));

    const sortField =
      widget.query.sortBy?.field ??
      (isDateDim || binner || ordinalRank ? 'dimension' : 'metric');
    const sortDir =
      widget.query.sortBy?.direction ?? (sortField === 'dimension' ? 'asc' : 'desc');
    const dirMult = sortDir === 'asc' ? 1 : -1;

    groups.sort((a, b) => {
      if (sortField === 'dimension') {
        if (binner) {
          const oa = binOrderMap.get(a.category) ?? Number.MAX_SAFE_INTEGER;
          const ob = binOrderMap.get(b.category) ?? Number.MAX_SAFE_INTEGER;
          return (oa - ob) * dirMult;
        }
        if (ordinalRank) {
          const ra = ordinalRank.get(a.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          const rb = ordinalRank.get(b.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
          if (ra !== rb) return (ra - rb) * dirMult;
        }
        return a.category.localeCompare(b.category) * dirMult;
      }
      return (a.median - b.median) * dirMult;
    });

    const limit = widget.query.limit ?? (binner ? 50 : 15);
    if (limit > 0 && groups.length > limit) {
      groups = groups.slice(0, limit);
    }

    const boxResult: BoxplotQueryResult = {
      kind: 'boxplot',
      metricLabel: metric.label ?? metricSchema?.label ?? 'Value',
      semanticType: metricSchema ? getEffectiveType(metricSchema) : 'number',
      format: metricSchema?.format,
      groups,
      rowCount: activeRowCount,
      totalRows: primaryTable.rowCount,
      executionMs: performance.now() - startMs,
    };
    return boxResult;
  }

  // 3. Chart Widgets (Bar, Line, Area, Pie, Combo, Treemap, Waterfall)
  const dim = widget.query.dimension;
  const metrics = widget.query.metrics;
  if (!dim || metrics.length === 0) {
    return {
      kind: 'chart',
      categories: [],
      series: [],
      rowCount: activeRowCount,
      totalRows: primaryTable.rowCount,
      executionMs: performance.now() - startMs,
    };
  }

  const dimSchema = getColumnSchema(datasets, dim.datasetId, dim.columnId);
  const dimGetter = resolveColumnGetter(
    widget.datasetId,
    dim.datasetId,
    dim.columnId,
    tables,
    relationships
  );

  if (!dimGetter) {
    return {
      kind: 'chart',
      categories: [],
      series: [],
      rowCount: activeRowCount,
      totalRows: primaryTable.rowCount,
      executionMs: performance.now() - startMs,
    };
  }

  const isDateDim = dimSchema ? getEffectiveType(dimSchema) === 'date' : false;
  const isNumericDim = dimSchema
    ? ['number', 'currency', 'percentage'].includes(getEffectiveType(dimSchema))
    : false;
  const binner =
    isNumericDim && dim.binning?.enabled && dimSchema
      ? buildNumericBinner(
          dimGetter,
          effectiveMask,
          primaryTable.rowCount,
          dim.binning,
          getEffectiveType(dimSchema),
          dimSchema.format
        )
      : null;
  const isBinned = Boolean(binner);
  const binOrderMap = new Map<string, number>();
  const dateGranularity =
    dim.dateGranularity ??
    (isDateDim ? suggestDateGranularity(dimSchema?.stats.minDate, dimSchema?.stats.maxDate) : 'month');
  const tableCalc: TableCalcMode = widget.query.tableCalc ?? 'none';
  const isRankCalc = tableCalc === 'rank_desc' || tableCalc === 'rank_asc';

  const metricSpecs = metrics.map((m) => {
    const schema = getColumnSchema(datasets, m.datasetId, m.columnId);
    const getter = resolveColumnGetter(widget.datasetId, m.datasetId, m.columnId, tables, relationships);
    const effType =
      m.agg === 'count' || m.agg === 'count_distinct'
        ? 'number'
        : schema
          ? getEffectiveType(schema)
          : 'number';
    return {
      binding: m,
      schema,
      getter,
      name: m.label || `${schema?.label ?? m.columnId} (${m.agg.toUpperCase()})`,
      format:
        m.agg === 'count' || m.agg === 'count_distinct'
          ? { decimals: 0 }
          : schema?.format,
      semanticType: effType,
    };
  });

  // 2nd Dimension Breakdown ("Color By" / split series) for Bar, Line, Area & Treemap charts
  const breakdown =
    widget.type !== 'pie' && widget.type !== 'waterfall' ? widget.query.breakdown : undefined;
  if (breakdown && metricSpecs.length > 0) {
    const bdSchema = getColumnSchema(datasets, breakdown.datasetId, breakdown.columnId);
    const bdGetter = resolveColumnGetter(
      widget.datasetId,
      breakdown.datasetId,
      breakdown.columnId,
      tables,
      relationships
    );

    if (bdGetter) {
      const primaryMetric = metricSpecs[0];
      const cellMap = new Map<string, Map<string, MetricAcc>>();
      const bdTotals = new Map<string, MetricAcc>();

      if (binner) {
        for (const b of binner.allBinLabels) {
          binOrderMap.set(b.key, b.sortNum);
          cellMap.set(b.key, new Map<string, MetricAcc>());
        }
      }

      for (let i = 0; i < primaryTable.rowCount; i++) {
        if (effectiveMask[i] === 0) continue;
        const rawDim = dimGetter(i);
        let dimKey: string;
        if (binner) {
          const binned = binner.getBinKey(rawDim);
          if (!binned) continue;
          dimKey = binned.key;
          binOrderMap.set(binned.key, binned.sortNum);
        } else {
          dimKey =
            rawDim === null || rawDim === undefined || rawDim === ''
              ? '(Blank)'
              : isDateDim
                ? bucketDate(String(rawDim), dateGranularity)
                : String(rawDim);
        }

        const rawBd = bdGetter(i);
        const bdKey =
          rawBd === null || rawBd === undefined || rawBd === '' ? '(Blank)' : String(rawBd);

        const val = primaryMetric.getter ? primaryMetric.getter(i) : null;

        let inner = cellMap.get(dimKey);
        if (!inner) {
          inner = new Map<string, MetricAcc>();
          cellMap.set(dimKey, inner);
        }
        let acc = inner.get(bdKey);
        if (!acc) {
          acc = createAcc(primaryMetric.binding.agg);
          inner.set(bdKey, acc);
        }
        updateAcc(acc, val, primaryMetric.binding.agg);

        let bTot = bdTotals.get(bdKey);
        if (!bTot) {
          bTot = createAcc(primaryMetric.binding.agg);
          bdTotals.set(bdKey, bTot);
        }
        updateAcc(bTot, val, primaryMetric.binding.agg);
      }

      // Order breakdown series (natural ordinal order if available, otherwise highest total first)
      const bdOrdinalOrder = bdSchema?.stats.ordinalOrder;
      const bdOrdinalRank = bdOrdinalOrder
        ? new Map(bdOrdinalOrder.map((v, idx) => [v.toLowerCase(), idx]))
        : null;

      let seriesKeys = Array.from(bdTotals.entries())
        .map(([k, a]) => ({ key: k, total: finalizeAcc(a, primaryMetric.binding.agg) ?? 0 }))
        .sort((a, b) => {
          if (bdOrdinalRank) {
            const ra = bdOrdinalRank.get(a.key.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
            const rb = bdOrdinalRank.get(b.key.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
            if (ra !== rb) return ra - rb;
          }
          return b.total - a.total;
        })
        .map((x) => x.key);

      const MAX_SERIES = 8;
      let collapsedKeys: Set<string> | null = null;
      if (seriesKeys.length > MAX_SERIES) {
        collapsedKeys = new Set(seriesKeys.slice(MAX_SERIES - 1));
        seriesKeys = [...seriesKeys.slice(0, MAX_SERIES - 1), 'Other'];
      }

      // Compute row totals across breakdown for sorting & Top-N limiting
      const ordinalOrder = dimSchema?.stats.ordinalOrder;
      const ordinalRank = ordinalOrder
        ? new Map(ordinalOrder.map((val, idx) => [val.toLowerCase(), idx]))
        : null;

      let dimEntries = Array.from(cellMap.entries()).map(([category, inner]) => {
        let rowTotal = 0;
        for (const a of inner.values()) {
          rowTotal += finalizeAcc(a, primaryMetric.binding.agg) ?? 0;
        }
        return { category, inner, rowTotal };
      });

      const sortField =
        widget.query.sortBy?.field ??
        (isDateDim || isBinned || ordinalRank || widget.type === 'line' || widget.type === 'area'
          ? 'dimension'
          : 'metric');
      const sortDir =
        widget.query.sortBy?.direction ?? (sortField === 'dimension' ? 'asc' : 'desc');
      const dirMult = sortDir === 'asc' ? 1 : -1;

      dimEntries.sort((a, b) => {
        if (sortField === 'dimension') {
          if (isBinned) {
            const oa = binOrderMap.get(a.category) ?? Number.MAX_SAFE_INTEGER;
            const ob = binOrderMap.get(b.category) ?? Number.MAX_SAFE_INTEGER;
            return (oa - ob) * dirMult;
          }
          if (ordinalRank) {
            const ra = ordinalRank.get(a.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
            const rb = ordinalRank.get(b.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
            if (ra !== rb) return (ra - rb) * dirMult;
          }
          return a.category.localeCompare(b.category) * dirMult;
        }
        return (a.rowTotal - b.rowTotal) * dirMult;
      });

      const limit =
        widget.query.limit ??
        (isDateDim ? 200 : isBinned ? 50 : widget.type === 'treemap' ? 25 : 15);
      if (limit > 0 && dimEntries.length > limit) {
        dimEntries = dimEntries.slice(0, limit);
      }

      const categories = dimEntries.map((e) => e.category);
      const isAdditive =
        primaryMetric.binding.agg === 'sum' || primaryMetric.binding.agg === 'count';

      const baseBdSeries = seriesKeys.map((sKey) => ({
        name: sKey,
        values: dimEntries.map(({ inner }) => {
          if (sKey === 'Other' && collapsedKeys) {
            let sum = 0;
            let anyHit = false;
            for (const orig of collapsedKeys) {
              const a = inner.get(orig);
              if (!a) continue;
              const v = finalizeAcc(a, primaryMetric.binding.agg);
              if (v !== null) {
                sum += v;
                anyHit = true;
              }
            }
            return anyHit ? sum : isAdditive ? 0 : null;
          }
          const a = inner.get(sKey);
          if (!a) return isAdditive ? 0 : null;
          return finalizeAcc(a, primaryMetric.binding.agg);
        }),
        format: primaryMetric.format,
        semanticType: primaryMetric.semanticType,
      }));

      const rawBdSeries = isRankCalc
        ? baseBdSeries
        : applyTimeSeriesOverlays({
            widget,
            categories,
            baseSeries: baseBdSeries,
            isDateDim,
            hasBreakdown: true,
          });
      const series = applyChartTableCalc(rawBdSeries, tableCalc, true, categories.length);

      return {
        kind: 'chart',
        categories,
        series,
        isBinned,
        tableCalc,
        rowCount: activeRowCount,
        totalRows: primaryTable.rowCount,
        executionMs: performance.now() - startMs,
      };
    }
  }

  const groups = new Map<string, MetricAcc[]>();

  if (binner) {
    for (const b of binner.allBinLabels) {
      binOrderMap.set(b.key, b.sortNum);
      groups.set(b.key, metricSpecs.map((ms) => createAcc(ms.binding.agg)));
    }
  }

  for (let i = 0; i < primaryTable.rowCount; i++) {
    if (effectiveMask[i] === 0) continue;
    const rawDim = dimGetter(i);
    let key: string;
    if (binner) {
      const binned = binner.getBinKey(rawDim);
      if (!binned) continue;
      key = binned.key;
      binOrderMap.set(binned.key, binned.sortNum);
    } else if (rawDim === null || rawDim === undefined || rawDim === '') {
      key = '(Blank)';
    } else if (isDateDim) {
      key = bucketDate(String(rawDim), dateGranularity);
    } else {
      key = String(rawDim);
    }

    let accs = groups.get(key);
    if (!accs) {
      accs = metricSpecs.map((ms) => createAcc(ms.binding.agg));
      groups.set(key, accs);
    }

    for (let mIdx = 0; mIdx < metricSpecs.length; mIdx++) {
      const ms = metricSpecs[mIdx];
      const val = ms.getter ? ms.getter(i) : null;
      updateAcc(accs[mIdx], val, ms.binding.agg);
    }
  }

  let rows = Array.from(groups.entries()).map(([category, accs]) => ({
    category,
    values: accs.map((a, idx) => {
      const v = finalizeAcc(a, metricSpecs[idx].binding.agg);
      if (v === null && isBinned && (metricSpecs[idx].binding.agg === 'count' || metricSpecs[idx].binding.agg === 'sum')) {
        return 0;
      }
      return v;
    }),
  }));

  // Natural ordinal order map when dimension is detected as ordinal / numeric_code
  const ordinalOrder = dimSchema?.stats.ordinalOrder;
  const ordinalRank = ordinalOrder
    ? new Map(ordinalOrder.map((val, idx) => [val.toLowerCase(), idx]))
    : null;

  // Sorting
  const sortField =
    widget.query.sortBy?.field ??
    (isDateDim || isBinned || ordinalRank || widget.type === 'line' || widget.type === 'area'
      ? 'dimension'
      : 'metric');
  const sortDir =
    widget.query.sortBy?.direction ?? (sortField === 'dimension' ? 'asc' : 'desc');
  const dirMult = sortDir === 'asc' ? 1 : -1;

  rows.sort((a, b) => {
    if (sortField === 'dimension') {
      if (isBinned) {
        const oa = binOrderMap.get(a.category) ?? Number.MAX_SAFE_INTEGER;
        const ob = binOrderMap.get(b.category) ?? Number.MAX_SAFE_INTEGER;
        return (oa - ob) * dirMult;
      }
      if (ordinalRank) {
        const ra = ordinalRank.get(a.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        const rb = ordinalRank.get(b.category.toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return (ra - rb) * dirMult;
      }
      return a.category.localeCompare(b.category) * dirMult;
    }
    const va = a.values[0] ?? -Infinity;
    const vb = b.values[0] ?? -Infinity;
    return (va - vb) * dirMult;
  });

  // Top-N limiting (for Pie charts, collapse tail into "Other")
  const limit =
    widget.query.limit ??
    (widget.type === 'pie' ? 8 : widget.type === 'treemap' ? 25 : isDateDim ? 200 : isBinned ? 50 : 15);
  if (limit > 0 && rows.length > limit) {
    if (widget.type === 'pie' && metricSpecs[0].binding.agg === 'sum') {
      const head = rows.slice(0, limit - 1);
      const tail = rows.slice(limit - 1);
      const otherVals = metricSpecs.map((_, mIdx) =>
        tail.reduce((sum, r) => sum + (r.values[mIdx] ?? 0), 0)
      );
      rows = [...head, { category: 'Other', values: otherVals }];
    } else {
      rows = rows.slice(0, limit);
    }
  }

  const categories = rows.map((r) => r.category);

  // When YoY comparison is active with a global date_range filter, compute prior-year buckets
  // ignoring ONLY date_range filters on the dimension column so 2026 still compares against 2025.
  let yoyLookup: Map<string, number | null> | undefined;
  if (isDateDim && widget.query.comparisonMode === 'yoy' && metricSpecs[0] && widget.query.dimension) {
    const dimRef = widget.query.dimension;
    const nonDateFilters = filters.filter(
      (f) => !(f.type === 'date_range' && f.datasetId === dimRef.datasetId && f.columnId === dimRef.columnId)
    );
    if (nonDateFilters.length !== filters.length) {
      const ndMasks = computePropagatedMasks(tables, relationships, nonDateFilters);
      const { effectiveMask: ndMask } = applyLocalFiltersToMask(
        widget.datasetId,
        ndMasks.get(widget.datasetId)!,
        widget.query.localFilters,
        tables,
        relationships
      );
      const pm = metricSpecs[0];
      const bucketAccs = new Map<string, MetricAcc>();
      for (let i = 0; i < primaryTable.rowCount; i++) {
        if (ndMask[i] === 0) continue;
        const rawDim = dimGetter(i);
        if (rawDim === null || rawDim === undefined || rawDim === '') continue;
        const key = bucketDate(String(rawDim), dateGranularity);
        let acc = bucketAccs.get(key);
        if (!acc) {
          acc = createAcc(pm.binding.agg);
          bucketAccs.set(key, acc);
        }
        updateAcc(acc, pm.getter ? pm.getter(i) : null, pm.binding.agg);
      }
      yoyLookup = new Map();
      for (const [k, acc] of bucketAccs.entries()) {
        yoyLookup.set(k, finalizeAcc(acc, pm.binding.agg));
      }
    }
  }

  const baseChartSeries = metricSpecs.map((ms, mIdx) => ({
    name: ms.name,
    values: rows.map((r) => r.values[mIdx]),
    format: ms.format,
    semanticType: ms.semanticType,
  }));

  const rawChartSeries = isRankCalc
    ? baseChartSeries
    : applyTimeSeriesOverlays({
        widget,
        categories,
        baseSeries: baseChartSeries,
        isDateDim: isDateDim && sortField === 'dimension' && sortDir === 'asc',
        hasBreakdown: false,
        yoyLookup,
      });
  const series = applyChartTableCalc(rawChartSeries, tableCalc, false, categories.length);

  const result: ChartQueryResult = {
    kind: 'chart',
    categories,
    series,
    isBinned,
    tableCalc,
    rowCount: activeRowCount,
    totalRows: primaryTable.rowCount,
    executionMs: performance.now() - startMs,
  };
  return result;
}

export function getFilterColumnMeta(
  dataset: DatasetMeta,
  table: ColumnarTable,
  columnId: string,
  options?: {
    mask?: Uint8Array;
    selectedValues?: string[];
    isCascaded?: boolean;
  }
): FilterColumnMeta {
  const col = dataset.columns.find((c) => c.id === columnId);
  if (!col) return { type: 'category_multi', categories: [] };

  const effType = getEffectiveType(col);
  const colVals = table.columns[columnId] ?? [];
  const mask = options?.mask;
  let totalMatchingRows: number | undefined;
  if (mask) {
    totalMatchingRows = 0;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 1) totalMatchingRows++;
    }
  }

  if (effType === 'date') {
    let minDate: string | undefined;
    let maxDate: string | undefined;
    for (let i = 0; i < colVals.length; i++) {
      if (mask && mask[i] === 0) continue;
      const v = colVals[i];
      if (typeof v === 'string' && v.length >= 10) {
        const d = v.slice(0, 10);
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
    }
    return {
      type: 'date_range',
      minDate,
      maxDate,
      ...(options?.isCascaded ? { isCascaded: true, totalMatchingRows } : {}),
    };
  }

  if (effType === 'number' || effType === 'currency' || effType === 'percentage') {
    let minNumber = Infinity;
    let maxNumber = -Infinity;
    for (let i = 0; i < colVals.length; i++) {
      if (mask && mask[i] === 0) continue;
      const v = colVals[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < minNumber) minNumber = v;
        if (v > maxNumber) maxNumber = v;
      }
    }
    return {
      type: 'number_range',
      minNumber: Number.isFinite(minNumber) ? minNumber : 0,
      maxNumber: Number.isFinite(maxNumber) ? maxNumber : 100,
      ...(options?.isCascaded ? { isCascaded: true, totalMatchingRows } : {}),
    };
  }

  const counts = new Map<string, number>();
  for (let i = 0; i < colVals.length; i++) {
    if (mask && mask[i] === 0) continue;
    const v = colVals[i];
    if (v === null || v === undefined || v === '') continue;
    const s = String(v);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }

  // Keep currently-selected values visible with count 0 so users can still uncheck them when cascaded
  if (options?.selectedValues) {
    for (const sel of options.selectedValues) {
      if (!counts.has(sel)) counts.set(sel, 0);
    }
  }

  const categories = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 500)
    .map(([value, count]) => ({ value, count }));

  return {
    type: 'category_multi',
    categories,
    ...(options?.isCascaded ? { isCascaded: true, totalMatchingRows } : {}),
  };
}

export function getTablePreviewSlice(params: {
  dataset: DatasetMeta;
  table: ColumnarTable;
  search?: string;
  offset?: number;
  limit?: number;
}): { rows: Record<string, CellValue>[]; totalMatched: number } {
  const { dataset, table, search = '', offset = 0, limit = 100 } = params;
  const searchLower = search.trim().toLowerCase();
  const colIds = dataset.columns.map((c) => c.id);

  if (!searchLower) {
    const end = Math.min(table.rowCount, offset + limit);
    const rows: Record<string, CellValue>[] = [];
    for (let i = offset; i < end; i++) {
      const row: Record<string, CellValue> = {};
      for (const cid of colIds) {
        row[cid] = table.columns[cid]?.[i] ?? null;
      }
      rows.push(row);
    }
    return { rows, totalMatched: table.rowCount };
  }

  const matched: number[] = [];
  for (let i = 0; i < table.rowCount; i++) {
    for (const cid of colIds) {
      const v = table.columns[cid]?.[i];
      if (v !== null && v !== undefined && String(v).toLowerCase().includes(searchLower)) {
        matched.push(i);
        break;
      }
    }
  }

  const end = Math.min(matched.length, offset + limit);
  const rows: Record<string, CellValue>[] = [];
  for (let k = offset; k < end; k++) {
    const rIdx = matched[k];
    const row: Record<string, CellValue> = {};
    for (const cid of colIds) {
      row[cid] = table.columns[cid]?.[rIdx] ?? null;
    }
    rows.push(row);
  }
  return { rows, totalMatched: matched.length };
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const PURE_NUMERIC_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function escapeCsvCell(val: CellValue | undefined): string {
  if (val === null || val === undefined) return '';
  let str = String(val);
  // Mitigate CSV formula injection (Excel/Sheets DDE/formula execution) while leaving genuine numbers untouched
  if (typeof val !== 'number' && FORMULA_PREFIX_RE.test(str) && !PURE_NUMERIC_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportFilteredCsv(params: {
  datasetId: string;
  datasets: Map<string, DatasetMeta>;
  tables: Map<string, ColumnarTable>;
  relationships: DatasetRelationship[];
  filters: GlobalFilter[];
  localFilters?: LocalFilterRule[];
  columnIds?: string[];
  search?: string;
}): { csv: string; rowCount: number } {
  const { datasetId, datasets, tables, relationships, filters, localFilters, columnIds, search = '' } =
    params;
  const meta = datasets.get(datasetId);
  const table = tables.get(datasetId);
  if (!meta || !table) return { csv: '', rowCount: 0 };

  const cols = (
    columnIds && columnIds.length > 0
      ? columnIds
          .map((id) => meta.columns.find((c) => c.id === id))
          .filter((c): c is ColumnSchema => Boolean(c))
      : meta.columns
  );

  const masks = computePropagatedMasks(tables, relationships, filters);
  const baseMask = masks.get(datasetId)!;
  const { effectiveMask } = applyLocalFiltersToMask(
    datasetId,
    baseMask,
    localFilters,
    tables,
    relationships
  );

  const searchLower = search.trim().toLowerCase();
  const lines: string[] = [cols.map((c) => escapeCsvCell(c.label)).join(',')];
  let exportedCount = 0;

  for (let i = 0; i < table.rowCount; i++) {
    if (effectiveMask[i] === 0) continue;
    if (searchLower) {
      let hit = false;
      for (let c = 0; c < cols.length; c++) {
        const v = table.columns[cols[c].id]?.[i];
        if (v !== null && v !== undefined && String(v).toLowerCase().includes(searchLower)) {
          hit = true;
          break;
        }
      }
      if (!hit) continue;
    }
    lines.push(cols.map((c) => escapeCsvCell(table.columns[c.id]?.[i])).join(','));
    exportedCount++;
  }

  return { csv: lines.join('\r\n'), rowCount: exportedCount };
}
