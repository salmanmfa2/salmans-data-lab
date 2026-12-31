import type {
  AggregationFn,
  CellValue,
  ColumnSchema,
  ColumnarTable,
  DatasetMeta,
  DatasetRelationship,
  MapPointDatum,
  MapQueryResult,
  MapRegionDatum,
  WidgetConfig,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import {
  computeQuantileBreaks,
  parseCoordNumber,
  parseCoordPair,
  validateLatLon,
} from '@/engine/maps/coordParser';

interface MapAcc {
  sum: number;
  count: number;
  min: number;
  max: number;
  distinct?: Set<string>;
}

function createAcc(agg: AggregationFn): MapAcc {
  return {
    sum: 0,
    count: 0,
    min: Infinity,
    max: -Infinity,
    distinct: agg === 'count_distinct' ? new Set<string>() : undefined,
  };
}

function updateAcc(acc: MapAcc, val: CellValue, agg: AggregationFn): void {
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
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return;
  acc.count++;
  acc.sum += n;
  if (n < acc.min) acc.min = n;
  if (n > acc.max) acc.max = n;
}

function finalizeAcc(acc: MapAcc, agg: AggregationFn): number | null {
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

function pickModeCategory(counts: Map<string, number>): string | undefined {
  let bestKey: string | undefined;
  let bestCount = -1;
  for (const [k, c] of counts.entries()) {
    if (c > bestCount) {
      bestCount = c;
      bestKey = k;
    }
  }
  return bestKey;
}

export interface ExecuteMapQueryContext {
  widget: WidgetConfig;
  primaryMeta: DatasetMeta;
  primaryTable: ColumnarTable;
  datasets: Map<string, DatasetMeta>;
  tables: Map<string, ColumnarTable>;
  relationships: DatasetRelationship[];
  effectiveMask: Uint8Array;
  activeRowCount: number;
  startMs: number;
  resolveGetter: (
    primaryDatasetId: string,
    targetDatasetId: string,
    targetColumnId: string,
    tables: Map<string, ColumnarTable>,
    relationships: DatasetRelationship[]
  ) => ((rowIdx: number) => CellValue) | null;
  getSchema: (
    datasets: Map<string, DatasetMeta>,
    datasetId: string,
    columnId: string
  ) => ColumnSchema | undefined;
}

export function executeMapQuery(ctx: ExecuteMapQueryContext): MapQueryResult {
  const {
    widget,
    primaryMeta,
    primaryTable,
    datasets,
    tables,
    relationships,
    effectiveMask,
    activeRowCount,
    startMs,
    resolveGetter,
    getSchema,
  } = ctx;

  const mapCfg = widget.query.map;
  const mode = mapCfg?.mode ?? 'choropleth';
  const metric = widget.query.metrics[0];
  const metricAgg: AggregationFn = metric?.agg ?? 'count';
  const metricSchema = metric ? getSchema(datasets, metric.datasetId, metric.columnId) : undefined;
  const metricGetter = metric
    ? resolveGetter(widget.datasetId, metric.datasetId, metric.columnId, tables, relationships)
    : null;
  const metricLabel = metric?.label ?? metricSchema?.label ?? 'Records';
  const metricType =
    metricAgg === 'count' || metricAgg === 'count_distinct'
      ? 'number'
      : metricSchema
        ? getEffectiveType(metricSchema)
        : 'number';
  const metricFormat =
    metricAgg === 'count' || metricAgg === 'count_distinct'
      ? { decimals: 0, compact: true }
      : metricSchema?.format;

  const colorDim = mapCfg?.colorByDimension;
  const colorDimSchema = colorDim
    ? getSchema(datasets, colorDim.datasetId, colorDim.columnId)
    : undefined;
  const colorDimGetter = colorDim
    ? resolveGetter(widget.datasetId, colorDim.datasetId, colorDim.columnId, tables, relationships)
    : null;

  const colorMetric = mapCfg?.colorByMetric;
  const colorMetricAgg: AggregationFn = colorMetric?.agg ?? 'avg';
  const colorMetricSchema = colorMetric
    ? getSchema(datasets, colorMetric.datasetId, colorMetric.columnId)
    : undefined;
  const colorMetricGetter = colorMetric
    ? resolveGetter(
        widget.datasetId,
        colorMetric.datasetId,
        colorMetric.columnId,
        tables,
        relationships
      )
    : null;
  const colorMetricType =
    colorMetric && (colorMetricAgg === 'count' || colorMetricAgg === 'count_distinct')
      ? 'number'
      : colorMetricSchema
        ? getEffectiveType(colorMetricSchema)
        : undefined;
  const colorMetricFormat =
    colorMetric && (colorMetricAgg === 'count' || colorMetricAgg === 'count_distinct')
      ? { decimals: 0, compact: true }
      : colorMetricSchema?.format;

  const tooltipSpecs = (mapCfg?.tooltipColumns ?? [])
    .map((tb) => {
      const schema = getSchema(datasets, tb.datasetId, tb.columnId);
      const getter = resolveGetter(widget.datasetId, tb.datasetId, tb.columnId, tables, relationships);
      if (!schema || !getter) return null;
      return { label: schema.label, getter };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const labelGetter = mapCfg?.labelColumn
    ? resolveGetter(
        widget.datasetId,
        mapCfg.labelColumn.datasetId,
        mapCfg.labelColumn.columnId,
        tables,
        relationships
      )
    : null;

  const groupGetter = mapCfg?.groupByKey
    ? resolveGetter(
        widget.datasetId,
        mapCfg.groupByKey.datasetId,
        mapCfg.groupByKey.columnId,
        tables,
        relationships
      )
    : null;

  const categoryCountsGlobal = new Map<string, number>();

  // 1. Region aggregation (Choropleth or Hybrid)
  const regions: MapRegionDatum[] = [];
  if (mode === 'choropleth' || mode === 'hybrid') {
    const regionBinding = mapCfg?.regionColumn ?? widget.query.dimension;
    const regionGetter = regionBinding
      ? resolveGetter(
          widget.datasetId,
          regionBinding.datasetId,
          regionBinding.columnId,
          tables,
          relationships
        )
      : null;

    if (regionGetter) {
      interface RegionGroup {
        rawKey: string;
        acc: MapAcc;
        colorAcc: MapAcc | null;
        catCounts: Map<string, number> | null;
        rowCount: number;
        sampleExtras: Array<{ label: string; value: string }>;
      }
      const regionMap = new Map<string, RegionGroup>();

      for (let i = 0; i < primaryTable.rowCount; i++) {
        if (effectiveMask[i] === 0) continue;
        const raw = regionGetter(i);
        if (raw === null || raw === undefined || String(raw).trim() === '') continue;
        const rawKey = String(raw).trim();
        let grp = regionMap.get(rawKey);
        if (!grp) {
          grp = {
            rawKey,
            acc: createAcc(metricAgg),
            colorAcc: colorMetricGetter ? createAcc(colorMetricAgg) : null,
            catCounts: colorDimGetter ? new Map<string, number>() : null,
            rowCount: 0,
            sampleExtras: tooltipSpecs.map((ts) => {
              const tv = ts.getter(i);
              return { label: ts.label, value: tv === null || tv === undefined ? '—' : String(tv) };
            }),
          };
          regionMap.set(rawKey, grp);
        }
        grp.rowCount++;
        const mv = metric ? (metricGetter ? metricGetter(i) : null) : 1;
        updateAcc(grp.acc, mv, metricAgg);
        if (grp.colorAcc && colorMetricGetter) {
          updateAcc(grp.colorAcc, colorMetricGetter(i), colorMetricAgg);
        }
        if (grp.catCounts && colorDimGetter) {
          const cv = colorDimGetter(i);
          const ck = cv === null || cv === undefined || String(cv).trim() === '' ? '(Blank)' : String(cv).trim();
          grp.catCounts.set(ck, (grp.catCounts.get(ck) ?? 0) + 1);
          if (mode === 'choropleth' || mode === 'hybrid') {
            categoryCountsGlobal.set(ck, (categoryCountsGlobal.get(ck) ?? 0) + 1);
          }
        }
      }

      for (const grp of regionMap.values()) {
        regions.push({
          rawKey: grp.rawKey,
          value: finalizeAcc(grp.acc, metricAgg),
          colorCategory: grp.catCounts ? pickModeCategory(grp.catCounts) : undefined,
          colorValue: grp.colorAcc ? finalizeAcc(grp.colorAcc, colorMetricAgg) : undefined,
          count: grp.rowCount,
          extras: grp.sampleExtras,
        });
      }
    }
  }

  // 2. Point / Bubble / Heatmap aggregation
  let points: MapPointDatum[] = [];
  let skippedNullCount = 0;
  let skippedInvalidCount = 0;
  let skippedNullIslandCount = 0;
  let sampled = false;

  if (mode === 'points' || mode === 'bubble' || mode === 'hybrid' || mode === 'heatmap') {
    const coordFormat = mapCfg?.coordFormat ?? 'separate';
    const includeNullIsland = Boolean(mapCfg?.includeNullIsland);
    const swapLatLon = Boolean(mapCfg?.swapLatLon);
    const maxPoints = Math.min(Math.max(mapCfg?.maxPoints ?? 4000, 100), 10000);

    const latGetter =
      coordFormat === 'separate' && mapCfg?.latColumn
        ? resolveGetter(
            widget.datasetId,
            mapCfg.latColumn.datasetId,
            mapCfg.latColumn.columnId,
            tables,
            relationships
          )
        : null;
    const lonGetter =
      coordFormat === 'separate' && mapCfg?.lonColumn
        ? resolveGetter(
            widget.datasetId,
            mapCfg.lonColumn.datasetId,
            mapCfg.lonColumn.columnId,
            tables,
            relationships
          )
        : null;
    const pairGetter =
      coordFormat === 'combined' && mapCfg?.combinedCoordColumn
        ? resolveGetter(
            widget.datasetId,
            mapCfg.combinedCoordColumn.datasetId,
            mapCfg.combinedCoordColumn.columnId,
            tables,
            relationships
          )
        : null;

    const hasCoordSource = Boolean((latGetter && lonGetter) || pairGetter);

    if (hasCoordSource) {
      if (groupGetter || mode === 'bubble' && !pairGetter && mapCfg?.groupByKey) {
        interface PointGroup {
          key: string;
          label: string;
          sumLat: number;
          sumLon: number;
          coordCount: number;
          acc: MapAcc;
          colorAcc: MapAcc | null;
          catCounts: Map<string, number> | null;
          rowCount: number;
          extras: Array<{ label: string; value: string }>;
        }
        const groups = new Map<string, PointGroup>();
        for (let i = 0; i < primaryTable.rowCount; i++) {
          if (effectiveMask[i] === 0) continue;
          let status: 'ok' | 'missing' | 'out_of_range' | 'null_island' = 'missing';
          let lat: number | null = null;
          let lon: number | null = null;

          if (coordFormat === 'combined' && pairGetter) {
            const p = parseCoordPair(pairGetter(i), swapLatLon, includeNullIsland);
            status = p.status;
            lat = p.lat;
            lon = p.lon;
          } else if (latGetter && lonGetter) {
            const a = parseCoordNumber(latGetter(i));
            const b = parseCoordNumber(lonGetter(i));
            lat = swapLatLon ? b : a;
            lon = swapLatLon ? a : b;
            status = validateLatLon(lat, lon, includeNullIsland);
          }

          if (status === 'missing') {
            skippedNullCount++;
            continue;
          }
          if (status === 'null_island') {
            skippedNullIslandCount++;
            continue;
          }
          if (status === 'out_of_range' || lat === null || lon === null) {
            skippedInvalidCount++;
            continue;
          }

          const rawG = groupGetter ? groupGetter(i) : null;
          const gKey =
            rawG !== null && rawG !== undefined && String(rawG).trim() !== ''
              ? String(rawG).trim()
              : `${lat.toFixed(4)},${lon.toFixed(4)}`;

          let grp = groups.get(gKey);
          if (!grp) {
            const rawLbl = labelGetter ? labelGetter(i) : rawG;
            grp = {
              key: gKey,
              label:
                rawLbl !== null && rawLbl !== undefined && String(rawLbl).trim() !== ''
                  ? String(rawLbl).trim()
                  : gKey,
              sumLat: 0,
              sumLon: 0,
              coordCount: 0,
              acc: createAcc(metricAgg),
              colorAcc: colorMetricGetter ? createAcc(colorMetricAgg) : null,
              catCounts: colorDimGetter ? new Map<string, number>() : null,
              rowCount: 0,
              extras: tooltipSpecs.map((ts) => {
                const tv = ts.getter(i);
                return { label: ts.label, value: tv === null || tv === undefined ? '—' : String(tv) };
              }),
            };
            groups.set(gKey, grp);
          }
          grp.sumLat += lat;
          grp.sumLon += lon;
          grp.coordCount++;
          grp.rowCount++;
          const mv = metric ? (metricGetter ? metricGetter(i) : null) : 1;
          updateAcc(grp.acc, mv, metricAgg);
          if (grp.colorAcc && colorMetricGetter) {
            updateAcc(grp.colorAcc, colorMetricGetter(i), colorMetricAgg);
          }
          if (grp.catCounts && colorDimGetter) {
            const cv = colorDimGetter(i);
            const ck = cv === null || cv === undefined || String(cv).trim() === '' ? '(Blank)' : String(cv).trim();
            grp.catCounts.set(ck, (grp.catCounts.get(ck) ?? 0) + 1);
            if (regions.length === 0) {
              categoryCountsGlobal.set(ck, (categoryCountsGlobal.get(ck) ?? 0) + 1);
            }
          }
        }

        const all = Array.from(groups.values()).map((grp) => ({
          key: grp.key,
          label: grp.label,
          lat: grp.sumLat / grp.coordCount,
          lon: grp.sumLon / grp.coordCount,
          value: finalizeAcc(grp.acc, metricAgg),
          colorCategory: grp.catCounts ? pickModeCategory(grp.catCounts) : undefined,
          colorValue: grp.colorAcc ? finalizeAcc(grp.colorAcc, colorMetricAgg) : undefined,
          count: grp.rowCount,
          extras: grp.extras,
          filterValue: grp.key,
        }));

        if (all.length > maxPoints) {
          sampled = true;
          const step = Math.ceil(all.length / maxPoints);
          points = all.filter((_, idx) => idx % step === 0).slice(0, maxPoints);
        } else {
          points = all;
        }
      } else {
        // Raw point rows
        const rawPoints: MapPointDatum[] = [];
        for (let i = 0; i < primaryTable.rowCount; i++) {
          if (effectiveMask[i] === 0) continue;
          let status: 'ok' | 'missing' | 'out_of_range' | 'null_island' = 'missing';
          let lat: number | null = null;
          let lon: number | null = null;

          if (coordFormat === 'combined' && pairGetter) {
            const p = parseCoordPair(pairGetter(i), swapLatLon, includeNullIsland);
            status = p.status;
            lat = p.lat;
            lon = p.lon;
          } else if (latGetter && lonGetter) {
            const a = parseCoordNumber(latGetter(i));
            const b = parseCoordNumber(lonGetter(i));
            lat = swapLatLon ? b : a;
            lon = swapLatLon ? a : b;
            status = validateLatLon(lat, lon, includeNullIsland);
          }

          if (status === 'missing') {
            skippedNullCount++;
            continue;
          }
          if (status === 'null_island') {
            skippedNullIslandCount++;
            continue;
          }
          if (status === 'out_of_range' || lat === null || lon === null) {
            skippedInvalidCount++;
            continue;
          }

          const rawLbl = labelGetter ? labelGetter(i) : null;
          const lbl =
            rawLbl !== null && rawLbl !== undefined && String(rawLbl).trim() !== ''
              ? String(rawLbl).trim()
              : `${lat.toFixed(3)}, ${lon.toFixed(3)}`;

          let numVal: number | null = null;
          if (metric && metricGetter) {
            const mv = metricGetter(i);
            const n = typeof mv === 'number' ? mv : Number(mv);
            numVal = mv !== null && mv !== undefined && Number.isFinite(n) ? n : null;
          } else {
            numVal = 1;
          }

          let colorCategory: string | undefined;
          if (colorDimGetter) {
            const cv = colorDimGetter(i);
            const ck = cv === null || cv === undefined || String(cv).trim() === '' ? '(Blank)' : String(cv).trim();
            colorCategory = ck;
            if (regions.length === 0) {
              categoryCountsGlobal.set(ck, (categoryCountsGlobal.get(ck) ?? 0) + 1);
            }
          }

          let colorValue: number | null | undefined;
          if (colorMetricGetter) {
            const cmv = colorMetricGetter(i);
            const n = typeof cmv === 'number' ? cmv : Number(cmv);
            colorValue = cmv !== null && cmv !== undefined && Number.isFinite(n) ? n : null;
          }

          rawPoints.push({
            key: `r_${i}`,
            label: lbl,
            lat,
            lon,
            value: numVal,
            colorCategory,
            colorValue,
            count: 1,
            extras: tooltipSpecs.map((ts) => {
              const tv = ts.getter(i);
              return { label: ts.label, value: tv === null || tv === undefined ? '—' : String(tv) };
            }),
            filterValue: colorCategory,
          });
        }

        if (rawPoints.length > maxPoints) {
          sampled = true;
          const step = Math.ceil(rawPoints.length / maxPoints);
          points = rawPoints.filter((_, idx) => idx % step === 0).slice(0, maxPoints);
        } else {
          points = rawPoints;
        }
      }
    } else if (primaryMeta.columns.length > 0 && mode !== 'hybrid') {
      // No coordinate columns selected yet
      skippedNullCount = 0;
    }
  }

  // Min / max & quantile breaks
  const sourceValues = (mode === 'choropleth' ? regions : points.length > 0 ? points : regions)
    .map((d) => d.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const valueMin = sourceValues.length > 0 ? Math.min(...sourceValues) : null;
  const valueMax = sourceValues.length > 0 ? Math.max(...sourceValues) : null;

  const sourceColorValues = colorMetricGetter
    ? (mode === 'choropleth' ? regions : points.length > 0 ? points : regions)
        .map((d) => d.colorValue)
        .filter((v): v is number => v !== null && v !== undefined && Number.isFinite(v))
    : [];

  const colorValueMin = sourceColorValues.length > 0 ? Math.min(...sourceColorValues) : valueMin;
  const colorValueMax = sourceColorValues.length > 0 ? Math.max(...sourceColorValues) : valueMax;
  const quantileBreaks = computeQuantileBreaks(
    colorMetricGetter ? sourceColorValues : sourceValues,
    5
  );

  const categories = Array.from(categoryCountsGlobal.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([value, count]) => ({ value, count }));

  return {
    kind: 'map',
    mode,
    metricLabel,
    semanticType: metricType,
    format: metricFormat,
    colorMetricLabel: colorMetric?.label ?? colorMetricSchema?.label,
    colorMetricType,
    colorMetricFormat,
    colorDimensionLabel: colorDimSchema?.label,
    points,
    regions,
    categories,
    valueMin,
    valueMax,
    colorValueMin,
    colorValueMax,
    quantileBreaks,
    skippedNullCount,
    skippedInvalidCount,
    skippedNullIslandCount,
    sampled,
    rowCount: activeRowCount,
    totalRows: primaryTable.rowCount,
    executionMs: performance.now() - startMs,
  };
}
