import type {
  ColumnSchema,
  ColumnarTable,
  DatasetMeta,
  DatasetRelationship,
  GlobalFilter,
  InsightItem,
} from '@/types/schema';
import {
  getEffectiveDatasetKind,
  getEffectiveDateSubtype,
  getEffectiveType,
} from '@/types/schema';
import { bucketDate, formatValue, suggestDateGranularity } from '@/engine/utils/formatters';
import { isLikelyCoordColumnName } from '@/engine/maps/coordParser';
import {
  computePropagatedMasks,
  findRelationshipPath,
  normalizeKey,
} from '@/engine/relationships/relationshipEngine';

const NEGATIVE_STATUS_RE = /^(refunded|cancelled|canceled|churned|lost|failed|rejected|overdue|unpaid|error)$/i;
const POSITIVE_STATUS_RE = /^(completed|complete|paid|active|won|approved|success|succeeded|delivered|done)$/i;

function scoreMeasureForInsight(col: ColumnSchema): number {
  if (col.excludeFromAutoDashboard) return -1;
  if (isLikelyCoordColumnName(col.name)) return -1;
  const t = getEffectiveType(col);
  if (t === 'currency') return 50 + (/profit|revenue|sales|amount|gmv/i.test(col.name) ? 35 : 0);
  if (t === 'number') return 25 + (/total|qty|units|sales|amount/i.test(col.name) ? 20 : 0);
  return -1;
}

function resolveLookupGetter(
  primaryDatasetId: string,
  targetDatasetId: string,
  targetColumnId: string,
  tables: Map<string, ColumnarTable>,
  relationships: DatasetRelationship[]
): ((rowIdx: number) => string | null) | null {
  const primaryTable = tables.get(primaryDatasetId);
  if (!primaryTable) return null;

  if (primaryDatasetId === targetDatasetId) {
    const col = primaryTable.columns[targetColumnId];
    if (!col) return null;
    return (i: number) => {
      const v = col[i];
      return v === null || v === undefined || v === '' ? null : String(v);
    };
  }

  const path = findRelationshipPath(relationships, primaryDatasetId, targetDatasetId);
  if (!path || path.length === 0) return null;
  const targetTable = tables.get(targetDatasetId);
  if (!targetTable) return null;
  const targetCol = targetTable.columns[targetColumnId];
  if (!targetCol) return null;

  const lastHop = path[path.length - 1];
  const lastKeyCol = targetTable.columns[lastHop.toColumnId];
  if (!lastKeyCol) return null;

  let lookup = new Map<string, string>();
  for (let i = 0; i < targetTable.rowCount; i++) {
    const k = normalizeKey(lastKeyCol[i]);
    const v = targetCol[i];
    if (k !== null && v !== null && v !== undefined && v !== '' && !lookup.has(k)) {
      lookup.set(k, String(v));
    }
  }

  for (let h = path.length - 2; h >= 0; h--) {
    const hop = path[h];
    const nextHop = path[h + 1];
    const midTable = tables.get(hop.toDatasetId);
    if (!midTable) return null;
    const inKey = midTable.columns[hop.toColumnId];
    const outKey = midTable.columns[nextHop.fromColumnId];
    if (!inKey || !outKey) return null;
    const nextLookup = new Map<string, string>();
    for (let i = 0; i < midTable.rowCount; i++) {
      const ik = normalizeKey(inKey[i]);
      const ok = normalizeKey(outKey[i]);
      if (ik !== null && ok !== null && lookup.has(ok) && !nextLookup.has(ik)) {
        nextLookup.set(ik, lookup.get(ok)!);
      }
    }
    lookup = nextLookup;
  }

  const primaryKeyCol = primaryTable.columns[path[0].fromColumnId];
  if (!primaryKeyCol) return null;
  return (i: number) => {
    const k = normalizeKey(primaryKeyCol[i]);
    return k === null ? null : (lookup.get(k) ?? null);
  };
}

/**
 * Generates concise, deterministic, plain-English insights across the active filtered dataset
 * and its linked tables — 100% locally with zero API calls.
 */
export function generateAutoInsights(params: {
  datasets: Map<string, DatasetMeta>;
  tables: Map<string, ColumnarTable>;
  relationships: DatasetRelationship[];
  filters: GlobalFilter[];
  primaryDatasetId?: string;
}): InsightItem[] {
  const { datasets, tables, relationships, filters, primaryDatasetId } = params;
  const dsList = Array.from(datasets.values());
  if (dsList.length === 0) return [];

  const primary =
    (primaryDatasetId ? datasets.get(primaryDatasetId) : undefined) ??
    [...dsList].sort((a, b) => {
      const aM = a.columns.filter((c) => c.role === 'measure' && !c.excludeFromAutoDashboard).length;
      const bM = b.columns.filter((c) => c.role === 'measure' && !c.excludeFromAutoDashboard).length;
      return b.rowCount * (bM + 1) - a.rowCount * (aM + 1);
    })[0];

  const table = tables.get(primary.id);
  if (!table || table.rowCount === 0) return [];

  const masks = computePropagatedMasks(tables, relationships, filters);
  const mask = masks.get(primary.id);
  if (!mask) return [];

  let activeRows = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 1) activeRows++;
  }
  if (activeRows === 0) {
    return [
      {
        id: 'ins_empty',
        kind: 'status',
        tone: 'warn',
        title: 'No matching rows',
        detail: 'Current filters exclude all records. Reset filters to restore insights.',
      },
    ];
  }

  const insights: InsightItem[] = [];
  const datasetKind = getEffectiveDatasetKind(primary);

  const primaryMeasure = primary.columns
    .filter((c) => scoreMeasureForInsight(c) > 0)
    .sort((a, b) => scoreMeasureForInsight(b) - scoreMeasureForInsight(a))[0];

  const measureIsAdditive = Boolean(
    primaryMeasure && primaryMeasure.defaultAggregation !== 'avg'
  );
  const measureVals = primaryMeasure ? table.columns[primaryMeasure.id] : undefined;
  let totalMeasure = 0;
  let measureValidCount = 0;
  if (measureVals) {
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const v = measureVals[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        totalMeasure += v;
        measureValidCount++;
      }
    }
  }

  // 1. Time Series Peak & Period-over-Period Trend (ONLY for transactional / snapshot with dense event/snapshot date!)
  const dateCol =
    datasetKind === 'roster'
      ? undefined
      : primary.columns.find((c) => {
          if (c.excludeFromAutoDashboard || getEffectiveType(c) !== 'date') return false;
          if (primary.rowCount > 0 && c.stats.nonNullCount / primary.rowCount < 0.65) return false;
          const st = getEffectiveDateSubtype(c);
          return datasetKind === 'snapshot'
            ? st === 'snapshot_date' || st === 'event_time'
            : st === 'event_time' || st === 'snapshot_date';
        });

  if (dateCol && primaryMeasure && measureVals) {
    const dateVals = table.columns[dateCol.id];
    const gran = suggestDateGranularity(dateCol.stats.minDate, dateCol.stats.maxDate);
    const buckets = new Map<string, number>();

    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const d = dateVals[i];
      const v = measureVals[i];
      if (typeof d === 'string' && d.length >= 10 && typeof v === 'number' && Number.isFinite(v)) {
        const key = bucketDate(d, gran);
        buckets.set(key, (buckets.get(key) ?? 0) + v);
      }
    }

    const entries = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    if (entries.length >= 3) {
      let peak = entries[0];
      let sumBuckets = 0;
      for (const e of entries) {
        sumBuckets += e[1];
        if (e[1] > peak[1]) peak = e;
      }
      const avgBucket = sumBuckets / entries.length;
      if (avgBucket > 0) {
        const pctAbove = Math.round(((peak[1] - avgBucket) / avgBucket) * 100);
        insights.push({
          id: 'ins_peak',
          kind: 'peak',
          tone: 'positive',
          title: `Peak ${primaryMeasure.label}: ${peak[0]}`,
          detail: `${formatValue(peak[1], getEffectiveType(primaryMeasure), primaryMeasure.format, true)} (+${pctAbove}% vs ${gran} avg)`,
        });
      }

      const prev = entries[entries.length - 2];
      const curr = entries[entries.length - 1];
      if (prev[1] !== 0) {
        const change = ((curr[1] - prev[1]) / Math.abs(prev[1])) * 100;
        const absChange = Math.abs(change).toFixed(1);
        insights.push({
          id: 'ins_trend',
          kind: 'trend',
          tone: change >= 0 ? 'positive' : 'negative',
          title: `${curr[0]} ${change >= 0 ? 'up' : 'down'} ${absChange}%`,
          detail: `${primaryMeasure.label} vs ${prev[0]} (${formatValue(curr[1], getEffectiveType(primaryMeasure), primaryMeasure.format, true)} vs ${formatValue(prev[1], getEffectiveType(primaryMeasure), primaryMeasure.format, true)})`,
        });
      }
    }
  } else if (datasetKind === 'roster' && primaryMeasure && measureValidCount > 0) {
    // Roster-appropriate headline metric summary (e.g. Avg Usia instead of fake Peak Birth Month)
    const avgVal = totalMeasure / measureValidCount;
    insights.push({
      id: 'ins_roster_avg',
      kind: 'peak',
      tone: 'info',
      title: `Avg ${primaryMeasure.label}: ${formatValue(avgVal, getEffectiveType(primaryMeasure), primaryMeasure.format, false)}`,
      detail: `Across ${measureValidCount.toLocaleString()} records in ${primary.name}`,
    });
  }

  // 2. Top Contributor & Concentration across best dimension (count-based on rosters / avg measures!)
  const candidateDims: Array<{ ds: DatasetMeta; col: ColumnSchema; priority: number }> = [];
  for (const ds of dsList) {
    if (ds.id !== primary.id && !findRelationshipPath(relationships, primary.id, ds.id)) continue;
    for (const col of ds.columns) {
      if (col.excludeFromAutoDashboard) continue;
      if (getEffectiveType(col) !== 'category') continue;
      if (col.stats.categorySubtype === 'status') continue;
      if (col.stats.uniqueCount < 2 || col.stats.uniqueCount > 20) continue;
      const priority =
        (ds.id !== primary.id ? 20 : 0) +
        (col.stats.categorySubtype === 'geo' ? 15 : col.stats.categorySubtype === 'ordinal' ? 10 : 0) +
        (col.stats.uniqueCount <= 8 ? 10 : 0);
      candidateDims.push({ ds, col, priority });
    }
  }
  candidateDims.sort((a, b) => b.priority - a.priority);

  const bestDim = candidateDims[0];
  const useAdditiveSum = datasetKind !== 'roster' && measureIsAdditive && primaryMeasure && measureVals && totalMeasure > 0;
  if (bestDim) {
    const getter = resolveLookupGetter(primary.id, bestDim.ds.id, bestDim.col.id, tables, relationships);
    if (getter) {
      const sums = new Map<string, number>();
      let denom = 0;
      for (let i = 0; i < mask.length; i++) {
        if (mask[i] === 0) continue;
        const cat = getter(i);
        if (cat === null) continue;
        if (useAdditiveSum && measureVals) {
          const v = measureVals[i];
          if (typeof v === 'number' && Number.isFinite(v)) {
            sums.set(cat, (sums.get(cat) ?? 0) + v);
            denom += v;
          }
        } else {
          sums.set(cat, (sums.get(cat) ?? 0) + 1);
          denom += 1;
        }
      }
      const sorted = Array.from(sums.entries()).sort((a, b) => b[1] - a[1]);
      if (sorted.length >= 2 && denom > 0) {
        const [topName, topVal] = sorted[0];
        const sharePct = ((topVal / denom) * 100).toFixed(1);
        insights.push({
          id: 'ins_top',
          kind: 'top_driver',
          tone: 'info',
          title: `Top ${bestDim.col.label}: ${topName}`,
          detail: useAdditiveSum && primaryMeasure
            ? `${sharePct}% of ${primaryMeasure.label} (${formatValue(topVal, getEffectiveType(primaryMeasure), primaryMeasure.format, true)})`
            : `${sharePct}% of ${primary.name} (${topVal.toLocaleString()} records)`,
        });

        if (sorted.length >= 4) {
          const top2Share = (((sorted[0][1] + sorted[1][1]) / denom) * 100).toFixed(1);
          insights.push({
            id: 'ins_conc',
            kind: 'concentration',
            tone: 'info',
            title: `Top 2 drive ${top2Share}%`,
            detail: `${sorted[0][0]} + ${sorted[1][0]} lead ${bestDim.col.label}`,
          });
        }
      }
    }
  }

  // Roster completeness callout (e.g. sparse TMT date columns)
  if (datasetKind === 'roster' && primary.rowCount > 0) {
    const sparseCol = primary.columns.find(
      (c) =>
        !c.excludeFromAutoDashboard &&
        c.stats.nullCount / primary.rowCount >= 0.4 &&
        c.stats.nonNullCount > 0
    );
    if (sparseCol) {
      const missPct = Math.round((sparseCol.stats.nullCount / primary.rowCount) * 100);
      insights.push({
        id: 'ins_sparse',
        kind: 'status',
        tone: 'warn',
        title: `${missPct}% missing ${sparseCol.label}`,
        detail: `${sparseCol.stats.nonNullCount.toLocaleString()} of ${primary.rowCount.toLocaleString()} records populated`,
      });
    }
  }

  // 3. Status Health Highlight (high executive signal — place before concentration)
  const statusCol = primary.columns.find(
    (c) => !c.excludeFromAutoDashboard && getEffectiveType(c) === 'category' && c.stats.categorySubtype === 'status'
  );
  if (statusCol) {
    const sVals = table.columns[statusCol.id];
    const counts = new Map<string, number>();
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const v = sVals[i];
      if (v !== null && v !== undefined && v !== '') {
        const s = String(v);
        counts.set(s, (counts.get(s) ?? 0) + 1);
      }
    }
    const negEntry = Array.from(counts.entries()).find(([k]) => NEGATIVE_STATUS_RE.test(k));
    const posEntry = Array.from(counts.entries()).find(([k]) => POSITIVE_STATUS_RE.test(k));

    if (negEntry && activeRows > 0) {
      const rate = (negEntry[1] / activeRows) * 100;
      insights.push({
        id: 'ins_status_neg',
        kind: 'status',
        tone: rate >= 15 ? 'warn' : 'info',
        title: `${rate.toFixed(1)}% ${negEntry[0]}`,
        detail: `${negEntry[1].toLocaleString()} of ${activeRows.toLocaleString()} ${primary.name.toLowerCase()}`,
      });
    } else if (posEntry && activeRows > 0) {
      const rate = (posEntry[1] / activeRows) * 100;
      insights.push({
        id: 'ins_status_pos',
        kind: 'status',
        tone: 'positive',
        title: `${rate.toFixed(1)}% ${posEntry[0]}`,
        detail: `${posEntry[1].toLocaleString()} of ${activeRows.toLocaleString()} ${primary.name.toLowerCase()}`,
      });
    }
  }

  // Keep top 4 most actionable insights
  const concIdx = insights.findIndex((i) => i.kind === 'concentration');
  if (insights.length > 4 && concIdx !== -1) {
    insights.splice(concIdx, 1);
  }
  return insights.slice(0, 4);
}
