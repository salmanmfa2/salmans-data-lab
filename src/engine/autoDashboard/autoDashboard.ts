import type {
  AggregationFn,
  ColumnSchema,
  DatasetMeta,
  DatasetRelationship,
  GlobalFilter,
  KpiDisplayMode,
  KpiTrendMode,
  WidgetConfig,
} from '@/types/schema';
import {
  getEffectiveDatasetKind,
  getEffectiveDateSubtype,
  getEffectiveType,
} from '@/types/schema';
import { makeId, suggestDateGranularity } from '@/engine/utils/formatters';
import { isLikelyCoordColumnName } from '@/engine/maps/coordParser';

function scoreMeasure(col: ColumnSchema): number {
  const t = getEffectiveType(col);
  if (isLikelyCoordColumnName(col.name)) return -1;
  let score = 0;
  if (t === 'currency') score += 50;
  else if (t === 'number') score += 30;
  else if (t === 'percentage') score += 20;
  else return -1;

  if (/revenue|sales|amount|profit|gmv|arr|mrr|total|gaji|salary/i.test(col.name)) score += 35;
  if (/cost|price|quantity|units|orders|margin|usia|age|mkerja|tenure/i.test(col.name)) score += 20;
  if (col.isCalculated) score += 10;
  return score;
}

function scoreCategoryDimension(col: ColumnSchema, rowCount?: number): number {
  const t = getEffectiveType(col);
  if (t !== 'category' && t !== 'boolean') return -1;
  const u = col.stats.uniqueCount;
  if (u < 2 || u > 30) return 5;
  const denom = col.stats.nonNullCount || rowCount || 0;
  // Penalize high-uniqueness name/identifier-like columns (e.g. "Nama" with 10/10 unique values on a small table)
  if (denom > 0 && u / denom >= 0.85) return 2;
  let bonus = 0;
  if (col.stats.categorySubtype === 'geo' || col.stats.categorySubtype === 'ordinal') bonus += 10;
  if (col.stats.categorySubtype === 'status') bonus += 5;
  if (u >= 3 && u <= 10) return 60 + bonus;
  if (u === 2) return 50 + bonus;
  if (u <= 15) return 45 + bonus;
  return 25 + bonus;
}

function isDenseDate(col: ColumnSchema, rowCount: number): boolean {
  if (getEffectiveType(col) !== 'date') return false;
  if (rowCount <= 0) return false;
  return col.stats.nonNullCount / rowCount >= 0.65;
}

function pickPrimaryTimelineColumn(dataset: DatasetMeta): ColumnSchema | undefined {
  const kind = getEffectiveDatasetKind(dataset);
  if (kind === 'roster') return undefined;

  const eligibleDates = dataset.columns.filter(
    (c) => !c.excludeFromAutoDashboard && isDenseDate(c, dataset.rowCount)
  );
  if (eligibleDates.length === 0) return undefined;

  if (kind === 'snapshot') {
    return (
      eligibleDates.find((c) => getEffectiveDateSubtype(c) === 'snapshot_date') ??
      eligibleDates.find((c) => getEffectiveDateSubtype(c) === 'event_time') ??
      eligibleDates[0]
    );
  }

  // Transactional: prefer event_time, never attribute_date (birth_date/expiry)
  return (
    eligibleDates.find((c) => getEffectiveDateSubtype(c) === 'event_time') ??
    eligibleDates.find((c) => getEffectiveDateSubtype(c) === 'snapshot_date')
  );
}

const POSITIVE_STATUS_RE = /^(completed|complete|paid|active|aktif|won|approved|success|succeeded|delivered|done|tetap|pns)$/i;
const NEGATIVE_STATUS_RE = /^(refunded|cancelled|canceled|churned|lost|failed|rejected|overdue|unpaid|error|resigned|terminated|inactive|nonaktif|pensiun)$/i;

export interface AutoDashboardPlan {
  widgets: WidgetConfig[];
  filters: GlobalFilter[];
}

export function buildCategoryKpiWidgets(params: {
  primaryDataset: DatasetMeta;
  categoryDataset: DatasetMeta;
  categoryColumn: ColumnSchema;
  metricColumn: ColumnSchema;
  agg: AggregationFn;
  values: string[];
  displayMode: KpiDisplayMode;
  startY: number;
}): WidgetConfig[] {
  const {
    primaryDataset,
    categoryDataset,
    categoryColumn,
    metricColumn,
    agg,
    values,
    displayMode,
    startY,
  } = params;

  const palettes = ['indigo', 'emerald', 'amber', 'sky'];
  const datasetKind = getEffectiveDatasetKind(primaryDataset);
  const timeCol = pickPrimaryTimelineColumn(primaryDataset);
  const kpiTrendMode: KpiTrendMode =
    datasetKind === 'snapshot' && timeCol
      ? 'latest_snapshot'
      : datasetKind === 'transactional' && timeCol
        ? 'period_trend'
        : 'none';

  const perRow = Math.min(4, Math.max(1, values.length));
  const cardW = Math.floor(12 / perRow);

  return values.map((val, idx) => {
    const rowIdx = Math.floor(idx / 4);
    const colIdx = idx % 4;
    const isLastInRow = colIdx === Math.min(4, values.length - rowIdx * 4) - 1;
    const rowCountThisLine = Math.min(4, values.length - rowIdx * 4);
    const wThisRow = Math.floor(12 / rowCountThisLine);
    const w = isLastInRow ? 12 - colIdx * wThisRow : wThisRow;
    const x = colIdx * wThisRow;

    const title =
      displayMode === 'share_only'
        ? `${val} ${agg === 'count' || agg === 'count_distinct' ? 'Share' : `${metricColumn.label} %`}`
        : `${val} ${agg === 'count' || agg === 'count_distinct' ? primaryDataset.name : metricColumn.label}`;

    return {
      id: makeId('w'),
      type: 'kpi',
      title,
      datasetId: primaryDataset.id,
      layout: { x, y: startY + rowIdx * 3, w: Math.max(cardW >= 3 ? w : 3, 3), h: 3 },
      query: {
        metrics: [
          {
            id: makeId('m'),
            datasetId: primaryDataset.id,
            columnId: metricColumn.id,
            agg,
            label: metricColumn.label,
          },
        ],
        localFilters: [
          {
            id: makeId('lf'),
            datasetId: categoryDataset.id,
            columnId: categoryColumn.id,
            operator: 'in',
            values: [val],
          },
        ],
        kpiDisplayMode: displayMode,
        kpiTrendMode,
        ...(timeCol
          ? {
              sparklineDate: { datasetId: primaryDataset.id, columnId: timeCol.id },
              sparklineDateColumnId: timeCol.id,
            }
          : {}),
      },
      style: {
        subtitle:
          categoryDataset.id === primaryDataset.id
            ? `${categoryColumn.label} = ${val}`
            : `${categoryDataset.name}.${categoryColumn.label} = ${val}`,
        palette: palettes[idx % palettes.length],
      },
    };
  });
}

export function generateAutoDashboard(params: {
  datasets: DatasetMeta[];
  relationships: DatasetRelationship[];
  primaryDatasetId?: string;
}): AutoDashboardPlan {
  const { datasets, relationships, primaryDatasetId } = params;
  if (datasets.length === 0) return { widgets: [], filters: [] };

  const primary =
    datasets.find((d) => d.id === primaryDatasetId) ??
    [...datasets].sort((a, b) => {
      const aMeasures = a.columns.filter((c) => c.role === 'measure').length;
      const bMeasures = b.columns.filter((c) => c.role === 'measure').length;
      return b.rowCount * (bMeasures + 1) - a.rowCount * (aMeasures + 1);
    })[0];

  const datasetKind = getEffectiveDatasetKind(primary);
  const eligiblePrimaryCols = primary.columns.filter((c) => !c.excludeFromAutoDashboard);
  const measures = eligiblePrimaryCols
    .filter((c) => scoreMeasure(c) > 0)
    .sort((a, b) => scoreMeasure(b) - scoreMeasure(a));

  const primaryTime = pickPrimaryTimelineColumn(primary);
  const kpiTrendMode: KpiTrendMode =
    datasetKind === 'snapshot' && primaryTime
      ? 'latest_snapshot'
      : datasetKind === 'transactional' && primaryTime
        ? 'period_trend'
        : 'none';
  const kpiTrendFields =
    kpiTrendMode !== 'none' && primaryTime
      ? {
          kpiTrendMode,
          sparklineDate: { datasetId: primary.id, columnId: primaryTime.id },
          sparklineDateColumnId: primaryTime.id,
        }
      : { kpiTrendMode: 'none' as KpiTrendMode };

  const statusCol = eligiblePrimaryCols.find(
    (c) => getEffectiveType(c) === 'category' && c.stats.categorySubtype === 'status'
  );
  const topStatusVals = statusCol?.stats.topCategories?.map((t) => t.value) ?? [];
  const positiveStatus = topStatusVals.find((v) => POSITIVE_STATUS_RE.test(v));
  const negativeStatus = topStatusVals.find((v) => NEGATIVE_STATUS_RE.test(v));

  const ownDims = eligiblePrimaryCols
    .filter((c) => scoreCategoryDimension(c, primary.rowCount) > 0)
    .sort((a, b) => scoreCategoryDimension(b, primary.rowCount) - scoreCategoryDimension(a, primary.rowCount))
    .map((col) => ({ dataset: primary, col, crossDataset: false }));

  const linkedDims: Array<{ dataset: DatasetMeta; col: ColumnSchema; crossDataset: boolean }> = [];
  for (const rel of relationships) {
    const otherId =
      rel.fromDatasetId === primary.id
        ? rel.toDatasetId
        : rel.toDatasetId === primary.id
          ? rel.fromDatasetId
          : null;
    if (!otherId) continue;
    const otherDs = datasets.find((d) => d.id === otherId);
    if (!otherDs) continue;
    const bestOtherDims = otherDs.columns
      .filter((c) => !c.excludeFromAutoDashboard && scoreCategoryDimension(c, otherDs.rowCount) >= 25)
      .sort((a, b) => scoreCategoryDimension(b, otherDs.rowCount) - scoreCategoryDimension(a, otherDs.rowCount))
      .slice(0, 2);
    for (const col of bestOtherDims) {
      linkedDims.push({ dataset: otherDs, col, crossDataset: true });
    }
  }

  const allDims = [...linkedDims, ...ownDims];
  const widgets: WidgetConfig[] = [];
  const filters: GlobalFilter[] = [];

  const primaryMeasure = measures[0];
  const secondaryMeasure = measures[1];
  const idCol = primary.columns.find((c) => getEffectiveType(c) === 'id');

  const countMetricBinding = () => ({
    id: makeId('m'),
    datasetId: primary.id,
    columnId: idCol?.id ?? primary.columns[0].id,
    agg: (idCol ? 'count_distinct' : 'count') as AggregationFn,
    label: idCol ? primary.name : 'Records',
  });

  const defaultMetricBinding = () =>
    primaryMeasure
      ? {
          id: makeId('m'),
          datasetId: primary.id,
          columnId: primaryMeasure.id,
          agg: primaryMeasure.defaultAggregation,
          label: primaryMeasure.label,
        }
      : countMetricBinding();

  // =========================================================================
  // MODE A: POINT-IN-TIME ROSTER / DIRECTORY (Employees, Assets, Catalog)
  // =========================================================================
  if (datasetKind === 'roster') {
    const kpiCards: WidgetConfig[] = [];
    const usedMeasureIds = new Set<string>();

    // Card 1: Total Unique Entities (added ONCE — never duplicated!)
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: idCol ? `Total ${primary.name}` : 'Total Records',
      datasetId: primary.id,
      layout: { x: 0, y: 0, w: 3, h: 3 },
      query: {
        metrics: [countMetricBinding()],
        kpiTrendMode: 'none',
      },
      style: {
        subtitle: idCol ? `Unique ${idCol.label}` : 'Current snapshot count',
        palette: 'indigo',
      },
    });

    // Cards 2 & 3: Up to 2 distinct non-coordinate measures (respecting AVG vs SUM defaults!)
    const rosterPalettes = ['emerald', 'amber', 'sky'];
    measures.slice(0, 2).forEach((col, idx) => {
      usedMeasureIds.add(col.id);
      const agg = col.defaultAggregation;
      kpiCards.push({
        id: makeId('w'),
        type: 'kpi',
        title: agg === 'avg' ? `Avg ${col.label}` : `Total ${col.label}`,
        datasetId: primary.id,
        layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
        query: {
          metrics: [
            {
              id: makeId('m'),
              datasetId: primary.id,
              columnId: col.id,
              agg,
              label: col.label,
            },
          ],
          kpiTrendMode: 'none',
        },
        style: {
          subtitle: primary.name,
          palette: rosterPalettes[idx % rosterPalettes.length],
        },
      });
    });

    // Card 4: Conditional Status Share OR Top Category Leader Share OR 3rd distinct measure
    if (statusCol && (positiveStatus || negativeStatus)) {
      const targetVal = positiveStatus ?? negativeStatus!;
      kpiCards.push({
        id: makeId('w'),
        type: 'kpi',
        title: `${targetVal} Share`,
        datasetId: primary.id,
        layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
        query: {
          metrics: [countMetricBinding()],
          localFilters: [
            {
              id: makeId('lf'),
              datasetId: primary.id,
              columnId: statusCol.id,
              operator: 'in',
              values: [targetVal],
            },
          ],
          kpiDisplayMode: 'value_and_share',
          kpiTrendMode: 'none',
        },
        style: {
          subtitle: `${statusCol.label} = ${targetVal}`,
          palette: 'sky',
        },
      });
    } else if (allDims[0]?.col.stats.topCategories?.[0]) {
      const topDim = allDims[0];
      const topVal = topDim.col.stats.topCategories![0].value;
      kpiCards.push({
        id: makeId('w'),
        type: 'kpi',
        title: `${topVal} Share`,
        datasetId: primary.id,
        layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
        query: {
          metrics: [countMetricBinding()],
          localFilters: [
            {
              id: makeId('lf'),
              datasetId: topDim.dataset.id,
              columnId: topDim.col.id,
              operator: 'in',
              values: [topVal],
            },
          ],
          kpiDisplayMode: 'value_and_share',
          kpiTrendMode: 'none',
        },
        style: {
          subtitle: `${topDim.col.label} = ${topVal}`,
          palette: 'sky',
        },
      });
    } else {
      const extraM = measures.find((m) => !usedMeasureIds.has(m.id));
      if (extraM) {
        const agg = extraM.defaultAggregation;
        kpiCards.push({
          id: makeId('w'),
          type: 'kpi',
          title: agg === 'avg' ? `Avg ${extraM.label}` : `Total ${extraM.label}`,
          datasetId: primary.id,
          layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
          query: {
            metrics: [
              {
                id: makeId('m'),
                datasetId: primary.id,
                columnId: extraM.id,
                agg,
                label: extraM.label,
              },
            ],
            kpiTrendMode: 'none',
          },
          style: { subtitle: primary.name, palette: 'sky' },
        });
      }
    }

    const kpiW = Math.floor(12 / kpiCards.length);
    kpiCards.forEach((c, i) => {
      c.layout.x = i * kpiW;
      c.layout.w = i === kpiCards.length - 1 ? 12 - i * kpiW : kpiW;
      widgets.push(c);
    });

    let currentY = 3;

    // On rosters, prefer Entity Count for composition charts when top measures are AVG-only (e.g. Age/Tenure)
    const additiveCurrency = measures.find((m) => getEffectiveType(m) === 'currency');
    const rosterChartMetric = () =>
      additiveCurrency
        ? {
            id: makeId('m'),
            datasetId: primary.id,
            columnId: additiveCurrency.id,
            agg: additiveCurrency.defaultAggregation,
            label: additiveCurrency.label,
          }
        : countMetricBinding();
    const rosterChartMetricLabel = additiveCurrency ? additiveCurrency.label : primary.name;

    // ROW 2: Primary Category Distribution Bar + Secondary Category Donut (NO forced "Over Time"!)
    const dim1 = allDims[0];
    const dim2 = allDims.find(
      (d) =>
        !(dim1 && d.dataset.id === dim1.dataset.id && d.col.id === dim1.col.id) &&
        d.col.stats.uniqueCount >= 2 &&
        d.col.stats.uniqueCount <= 12
    );

    if (dim1) {
      widgets.push({
        id: makeId('w'),
        type: 'bar',
        title: `${rosterChartMetricLabel} by ${dim1.col.label}`,
        datasetId: primary.id,
        layout: { x: 0, y: currentY, w: dim2 ? 7 : 12, h: 6 },
        query: {
          dimension: { datasetId: dim1.dataset.id, columnId: dim1.col.id },
          metrics: [rosterChartMetric()],
          sortBy: dim1.col.stats.ordinalOrder
            ? { field: 'dimension', direction: 'asc' }
            : { field: 'metric', direction: 'desc' },
          limit: 12,
        },
        style: {
          variant: dim1.col.stats.uniqueCount > 6 ? 'horizontal' : 'vertical',
          showLegend: false,
          subtitle: dim1.crossDataset ? `Linked via ${dim1.dataset.name}` : primary.name,
        },
      });
    }

    if (dim2) {
      widgets.push({
        id: makeId('w'),
        type: 'pie',
        title: `Share by ${dim2.col.label}`,
        datasetId: primary.id,
        layout: { x: dim1 ? 7 : 0, y: currentY, w: dim1 ? 5 : 6, h: 6 },
        query: {
          dimension: { datasetId: dim2.dataset.id, columnId: dim2.col.id },
          metrics: [rosterChartMetric()],
          sortBy: { field: 'metric', direction: 'desc' },
          limit: 8,
        },
        style: {
          variant: 'donut',
          showLegend: true,
          subtitle: dim2.crossDataset ? `Linked via ${dim2.dataset.name}` : primary.name,
        },
      });
    }

    if (dim1 || dim2) currentY += 6;

    // ROW 3: Optional AVG Measure Breakdown + Searchable Roster Table
    const avgMeasure = measures.find((m) => m.defaultAggregation === 'avg');
    const dim3 = allDims[2] ?? dim1;
    if (avgMeasure && dim3) {
      widgets.push({
        id: makeId('w'),
        type: 'bar',
        title: `Avg ${avgMeasure.label} by ${dim3.col.label}`,
        datasetId: primary.id,
        layout: { x: 0, y: currentY, w: 5, h: 6 },
        query: {
          dimension: { datasetId: dim3.dataset.id, columnId: dim3.col.id },
          metrics: [
            {
              id: makeId('m'),
              datasetId: primary.id,
              columnId: avgMeasure.id,
              agg: 'avg',
              label: avgMeasure.label,
            },
          ],
          sortBy: { field: 'metric', direction: 'desc' },
          limit: 10,
        },
        style: {
          variant: 'horizontal',
          showLegend: false,
          palette: 'emerald',
          subtitle: `Average ${avgMeasure.label}`,
        },
      });
    }

    const tableCols = eligiblePrimaryCols.length > 0 ? eligiblePrimaryCols : primary.columns;
    widgets.push({
      id: makeId('w'),
      type: 'table',
      title: `${primary.name} Roster Explorer`,
      datasetId: primary.id,
      layout: {
        x: avgMeasure && dim3 ? 5 : 0,
        y: currentY,
        w: avgMeasure && dim3 ? 7 : 12,
        h: 6,
      },
      query: {
        metrics: [],
        tableColumns: tableCols.slice(0, 8).map((c) => c.id),
      },
      style: {
        subtitle: 'Search, sort, and inspect records',
      },
    });

    // Global Filters: Top 3 categorical dimensions (NO sparse date filter!)
    for (const fd of allDims.slice(0, 3)) {
      filters.push({
        id: makeId('flt'),
        datasetId: fd.dataset.id,
        columnId: fd.col.id,
        type: 'category_multi',
        label: fd.crossDataset ? `${fd.dataset.name} · ${fd.col.label}` : fd.col.label,
        value: [],
      });
    }

    return { widgets, filters };
  }

  // =========================================================================
  // MODE B & C: TRANSACTIONAL LOG & PERIODIC SNAPSHOT
  // =========================================================================
  const kpiCards: WidgetConfig[] = [];

  // Card 1 & 2: Top 2 core measures
  measures.slice(0, 2).forEach((col, idx) => {
    const agg = col.defaultAggregation;
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: agg === 'avg' ? `Avg ${col.label}` : `Total ${col.label}`,
      datasetId: primary.id,
      layout: { x: idx * 3, y: 0, w: 3, h: 3 },
      query: {
        metrics: [
          {
            id: makeId('m'),
            datasetId: primary.id,
            columnId: col.id,
            agg,
            label: col.label,
          },
        ],
        ...kpiTrendFields,
      },
      style: {
        subtitle: primary.name,
        palette: idx === 0 ? 'indigo' : 'emerald',
      },
    });
  });

  // Card 3: Conditional Status KPI (e.g. Completed Revenue with % of total) OR 3rd measure
  if (statusCol && positiveStatus && primaryMeasure) {
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: `${positiveStatus} ${primaryMeasure.label}`,
      datasetId: primary.id,
      layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
      query: {
        metrics: [
          {
            id: makeId('m'),
            datasetId: primary.id,
            columnId: primaryMeasure.id,
            agg: primaryMeasure.defaultAggregation,
            label: primaryMeasure.label,
          },
        ],
        localFilters: [
          {
            id: makeId('lf'),
            datasetId: primary.id,
            columnId: statusCol.id,
            operator: 'in',
            values: [positiveStatus],
          },
        ],
        kpiDisplayMode: 'value_and_share',
        ...kpiTrendFields,
      },
      style: {
        subtitle: `${statusCol.label} = ${positiveStatus}`,
        palette: 'sky',
      },
    });
  } else if (measures[2]) {
    const col = measures[2];
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: col.defaultAggregation === 'avg' ? `Avg ${col.label}` : `Total ${col.label}`,
      datasetId: primary.id,
      layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
      query: {
        metrics: [
          {
            id: makeId('m'),
            datasetId: primary.id,
            columnId: col.id,
            agg: col.defaultAggregation,
            label: col.label,
          },
        ],
        ...kpiTrendFields,
      },
      style: { subtitle: primary.name, palette: 'amber' },
    });
  }

  // Card 4: Conditional Negative Status Rate % OR Record Count
  if (statusCol && negativeStatus) {
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: `${negativeStatus} Rate`,
      datasetId: primary.id,
      layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
      query: {
        metrics: [countMetricBinding()],
        localFilters: [
          {
            id: makeId('lf'),
            datasetId: primary.id,
            columnId: statusCol.id,
            operator: 'in',
            values: [negativeStatus],
          },
        ],
        kpiDisplayMode: 'share_only',
        ...kpiTrendFields,
      },
      style: {
        subtitle: `${statusCol.label} = ${negativeStatus}`,
        palette: 'amber',
      },
    });
  } else {
    kpiCards.push({
      id: makeId('w'),
      type: 'kpi',
      title: idCol ? `Total ${primary.name}` : 'Total Records',
      datasetId: primary.id,
      layout: { x: kpiCards.length * 3, y: 0, w: 3, h: 3 },
      query: {
        metrics: [countMetricBinding()],
        ...kpiTrendFields,
      },
      style: { subtitle: `${primary.name} volume`, palette: 'sky' },
    });
  }

  const kpiWidth = Math.floor(12 / kpiCards.length);
  kpiCards.forEach((card, i) => {
    card.layout.x = i * kpiWidth;
    card.layout.w = i === kpiCards.length - 1 ? 12 - i * kpiWidth : kpiWidth;
    widgets.push(card);
  });

  let currentY = 3;

  // ROW 2: Time Series Area/Line Chart + Primary Category Bar Chart
  if (primaryTime) {
    const trendMetrics = [defaultMetricBinding()];
    if (
      secondaryMeasure &&
      getEffectiveType(secondaryMeasure) === getEffectiveType(primaryMeasure!) &&
      secondaryMeasure.defaultAggregation === primaryMeasure!.defaultAggregation
    ) {
      trendMetrics.push({
        id: makeId('m'),
        datasetId: primary.id,
        columnId: secondaryMeasure.id,
        agg: secondaryMeasure.defaultAggregation,
        label: secondaryMeasure.label,
      });
    }

    widgets.push({
      id: makeId('w'),
      type: datasetKind === 'snapshot' ? 'line' : 'area',
      title: primaryMeasure ? `${primaryMeasure.label} Over Time` : `${primary.name} Trend`,
      datasetId: primary.id,
      layout: { x: 0, y: currentY, w: allDims.length > 0 ? 7 : 12, h: 6 },
      query: {
        dimension: {
          datasetId: primary.id,
          columnId: primaryTime.id,
          dateGranularity: suggestDateGranularity(
            primaryTime.stats.minDate,
            primaryTime.stats.maxDate
          ),
        },
        metrics: trendMetrics,
        sortBy: { field: 'dimension', direction: 'asc' },
      },
      style: {
        smooth: true,
        showLegend: trendMetrics.length > 1,
        subtitle: `Grouped by ${primaryTime.label}`,
      },
    });
  }

  const barDim = allDims[0];
  if (barDim) {
    const barX = primaryTime ? 7 : 0;
    const barW = primaryTime ? 5 : 7;
    widgets.push({
      id: makeId('w'),
      type: 'bar',
      title: primaryMeasure
        ? `${primaryMeasure.label} by ${barDim.col.label}`
        : `Records by ${barDim.col.label}`,
      datasetId: primary.id,
      layout: { x: barX, y: currentY, w: barW, h: 6 },
      query: {
        dimension: {
          datasetId: barDim.dataset.id,
          columnId: barDim.col.id,
        },
        metrics: [defaultMetricBinding()],
        sortBy: barDim.col.stats.ordinalOrder
          ? { field: 'dimension', direction: 'asc' }
          : { field: 'metric', direction: 'desc' },
        limit: 10,
      },
      style: {
        variant: barDim.col.stats.uniqueCount > 6 ? 'horizontal' : 'vertical',
        showLegend: false,
        subtitle: barDim.crossDataset ? `Linked via ${barDim.dataset.name}` : primary.name,
      },
    });
  }

  if (primaryTime || barDim) {
    currentY += 6;
  }

  // ROW 3: Donut Breakdown + Interactive Data Table
  const pieDim = allDims.find(
    (d) =>
      !(barDim && d.dataset.id === barDim.dataset.id && d.col.id === barDim.col.id) &&
      d.col.stats.uniqueCount >= 2 &&
      d.col.stats.uniqueCount <= 12
  );

  if (pieDim) {
    widgets.push({
      id: makeId('w'),
      type: 'pie',
      title: primaryMeasure
        ? `${primaryMeasure.label} Share by ${pieDim.col.label}`
        : `Share by ${pieDim.col.label}`,
      datasetId: primary.id,
      layout: { x: 0, y: currentY, w: 4, h: 6 },
      query: {
        dimension: {
          datasetId: pieDim.dataset.id,
          columnId: pieDim.col.id,
        },
        metrics: [defaultMetricBinding()],
        sortBy: { field: 'metric', direction: 'desc' },
        limit: 7,
      },
      style: {
        variant: 'donut',
        showLegend: true,
        subtitle: pieDim.crossDataset ? `Linked via ${pieDim.dataset.name}` : primary.name,
      },
    });
  }

  const tableCols = eligiblePrimaryCols.length > 0 ? eligiblePrimaryCols : primary.columns;
  widgets.push({
    id: makeId('w'),
    type: 'table',
    title: `${primary.name} Explorer`,
    datasetId: primary.id,
    layout: { x: pieDim ? 4 : 0, y: currentY, w: pieDim ? 8 : 12, h: 6 },
    query: {
      metrics: [],
      tableColumns: tableCols.slice(0, 8).map((c) => c.id),
    },
    style: {
      subtitle: 'Search, sort, and inspect filtered rows',
    },
  });

  // Suggested Global Filters
  if (primaryTime) {
    filters.push({
      id: makeId('flt'),
      datasetId: primary.id,
      columnId: primaryTime.id,
      type: 'date_range',
      label: primaryTime.label,
      value: { start: null, end: null },
    });
  }

  const filterDims = allDims.slice(0, 2);
  for (const fd of filterDims) {
    filters.push({
      id: makeId('flt'),
      datasetId: fd.dataset.id,
      columnId: fd.col.id,
      type: 'category_multi',
      label: fd.crossDataset ? `${fd.dataset.name} · ${fd.col.label}` : fd.col.label,
      value: [],
    });
  }

  return { widgets, filters };
}
