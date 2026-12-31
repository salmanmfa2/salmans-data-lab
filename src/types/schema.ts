export type SemanticType =
  | 'number'
  | 'currency'
  | 'percentage'
  | 'date'
  | 'category'
  | 'boolean'
  | 'id'
  | 'text';

export type ColumnRole = 'time' | 'dimension' | 'measure' | 'key';

export type AggregationFn = 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max';

export type DateGranularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

export type TimeComparisonMode = 'none' | 'previous_period' | 'yoy';
export type MovingAverageWindow = 3 | 7 | 14 | 30;

export type ReferenceLineMode = 'avg' | 'median' | 'constant';

export interface ReferenceLineConfig {
  id: string;
  mode: ReferenceLineMode;
  value?: number;
  bandMax?: number;
  label?: string;
  color?: string;
  axis?: 'y' | 'x';
}

export type TableCalcMode =
  | 'none'
  | 'pct_of_total'
  | 'pct_of_row'
  | 'pct_of_col'
  | 'rank_desc'
  | 'rank_asc';

export interface NumericBinConfig {
  enabled: boolean;
  mode: 'auto' | 'fixed';
  binSize?: number;
  maxBins?: number;
}

export interface NumberFormat {
  currency?: string;
  decimals?: number;
  compact?: boolean;
  percentage?: boolean;
}

export type CategorySubtype = 'status' | 'ordinal' | 'binary' | 'geo' | 'numeric_code' | 'nominal';

export type DateSubtype = 'event_time' | 'snapshot_date' | 'lifecycle_date' | 'attribute_date';

export type DatasetKind = 'transactional' | 'roster' | 'snapshot';

export type KpiTrendMode = 'none' | 'period_trend' | 'latest_snapshot';

export type KpiComparisonBasis = 'previous_period' | 'yoy' | 'vs_avg';

export type WrangleOperation =
  | {
      kind: 'replace_values';
      columnId?: string; // undefined = all text/category columns
      findValues: string[];
      replaceWith: string | null;
      matchMode: 'exact' | 'contains';
      caseSensitive?: boolean;
    }
  | {
      kind: 'split_column';
      columnId: string;
      delimiter: string;
      leftLabel: string;
      rightLabel: string;
    }
  | {
      kind: 'filter_rows';
      columnId: string;
      condition: 'is_empty' | 'is_not_empty' | 'equals' | 'not_equals' | 'contains';
      value?: string;
      action: 'drop' | 'keep';
    }
  | {
      kind: 'standardize_text';
      columnId: string;
      trim: boolean;
      casing: 'none' | 'title' | 'upper' | 'lower';
    };

export interface WranglePreviewResult {
  affectedCount: number;
  resultingRowCount: number;
  samples: Array<{ before: string; after: string }>;
  summary: string;
}

export interface CategoryDistributionItem {
  value: string;
  count: number;
  pct: number;
}

export interface ColumnStats {
  nonNullCount: number;
  nullCount: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  minDate?: string;
  maxDate?: string;
  sampleValues: unknown[];
  categorySubtype?: CategorySubtype;
  dateSubtype?: DateSubtype;
  ordinalOrder?: string[];
  topCategories?: CategoryDistributionItem[];
  casingAnomalies?: number;
  whitespaceAnomalies?: number;
}

export interface ColumnSchema {
  id: string;
  name: string;
  label: string;
  detectedType: SemanticType;
  overrideType?: SemanticType;
  overrideDateSubtype?: DateSubtype;
  role: ColumnRole;
  defaultAggregation: AggregationFn;
  format?: NumberFormat;
  isCalculated?: boolean;
  formula?: string;
  excludeFromAutoDashboard?: boolean;
  stats: ColumnStats;
}

export type CellValue = string | number | boolean | null;

export interface ColumnarTable {
  datasetId: string;
  rowCount: number;
  columns: Record<string, CellValue[]>;
}

export interface DatasetMeta {
  id: string;
  name: string;
  sourceType: 'csv' | 'xlsx' | 'json' | 'sample';
  datasetKind?: DatasetKind;
  overrideDatasetKind?: DatasetKind;
  rowCount: number;
  columns: ColumnSchema[];
  createdAt: number;
  modelPosition?: { x: number; y: number };
}

export type RelationshipCardinality = 'many_to_one' | 'one_to_many' | 'one_to_one';
export type FilterDirection = 'single' | 'both';

export interface DatasetRelationship {
  id: string;
  fromDatasetId: string;
  fromColumnId: string;
  toDatasetId: string;
  toColumnId: string;
  cardinality: RelationshipCardinality;
  filterDirection: FilterDirection;
  matchRate?: number;
  matchedCount?: number;
  totalCount?: number;
  unmatchedSamples?: string[];
}

export interface RelationshipSuggestion {
  fromDatasetId: string;
  fromColumnId: string;
  toDatasetId: string;
  toColumnId: string;
  cardinality: RelationshipCardinality;
  matchRate: number;
  reason: string;
}

export type FilterType = 'date_range' | 'category_multi' | 'number_range';

export interface DateRangeValue {
  start: string | null;
  end: string | null;
}

export interface NumberRangeValue {
  min: number | null;
  max: number | null;
}

export type FilterValue = DateRangeValue | string[] | NumberRangeValue;

export interface GlobalFilter {
  id: string;
  datasetId: string;
  columnId: string;
  type: FilterType;
  label?: string;
  value: FilterValue;
}

export interface FilterColumnMeta {
  type: FilterType;
  categories?: Array<{ value: string; count: number }>;
  minNumber?: number;
  maxNumber?: number;
  minDate?: string;
  maxDate?: string;
  isCascaded?: boolean;
  totalMatchingRows?: number;
}

export type WorkspaceLocale = 'en-US' | 'id-ID' | 'en-GB' | 'de-DE';
export type DateOrder = 'MDY' | 'DMY';

export type WidgetType =
  | 'kpi'
  | 'bar'
  | 'line'
  | 'area'
  | 'pie'
  | 'combo'
  | 'scatter'
  | 'treemap'
  | 'boxplot'
  | 'waterfall'
  | 'table'
  | 'pivot'
  | 'text'
  | 'map';

export type MapMode = 'choropleth' | 'points' | 'bubble' | 'hybrid' | 'heatmap';
export type MapCoordFormat = 'separate' | 'combined' | 'region';
export type MapBasemap = 'auto' | 'light' | 'dark' | 'blank';
export type MapColorMode = 'fixed' | 'category' | 'continuous' | 'threshold';
export type MapScaleMethod = 'linear' | 'quantile' | 'equal_interval' | 'log';
export type MapMarkerShape = 'circle' | 'pin' | 'diamond' | 'rect';
export type BuiltInMapPackId = 'indonesia_38_prov' | 'world_110m';
export type MapBoundaryPackId = BuiltInMapPackId | 'custom';

export interface MapThresholdRule {
  id: string;
  max?: number; // undefined = Infinity (open-ended top bucket)
  color: string;
  label?: string;
}

export interface CustomMapPackMeta {
  id: string;
  label: string;
  format: 'topojson' | 'geojson';
  objectKey?: string;
  availableObjectKeys?: string[];
  availableProperties: string[];
  defaultMatchProperty: string;
  featureCount: number;
  createdAt: number;
}

export interface MetricBinding {
  id: string;
  datasetId: string;
  columnId: string;
  agg: AggregationFn;
  label?: string;
}

export interface DimensionBinding {
  datasetId: string;
  columnId: string;
  dateGranularity?: DateGranularity;
  binning?: NumericBinConfig;
}

export type LocalFilterOperator = 'in' | 'not_in';

export interface LocalFilterRule {
  id: string;
  datasetId: string;
  columnId: string;
  operator: LocalFilterOperator;
  values: string[];
}

export type KpiDisplayMode = 'value' | 'value_and_share' | 'share_only';

export interface MapQueryConfig {
  mode: MapMode;
  coordFormat: MapCoordFormat;
  boundaryPack: MapBoundaryPackId;
  customPackId?: string;
  objectKey?: string;
  matchProperty?: string;
  latColumn?: DimensionBinding;
  lonColumn?: DimensionBinding;
  combinedCoordColumn?: DimensionBinding;
  swapLatLon?: boolean;
  regionColumn?: DimensionBinding;
  labelColumn?: DimensionBinding;
  groupByKey?: DimensionBinding;
  colorByDimension?: DimensionBinding;
  colorByMetric?: MetricBinding;
  tooltipColumns?: DimensionBinding[];
  includeNullIsland?: boolean;
  maxPoints?: number;
}

export interface MapStyleConfig {
  basemap?: MapBasemap;
  markerShape?: MapMarkerShape;
  colorMode?: MapColorMode;
  fixedColor?: string;
  categoryColorMap?: Record<string, string>;
  otherColor?: string;
  nullColor?: string;
  topNCategories?: number;
  continuousPalette?: string;
  reversePalette?: boolean;
  scaleMethod?: MapScaleMethod;
  domainMin?: number;
  domainMax?: number;
  divergingMidpoint?: number;
  thresholds?: MapThresholdRule[];
  sizeMode?: 'fixed' | 'proportional';
  minRadius?: number;
  maxRadius?: number;
  fillOpacity?: number;
  strokeColor?: string;
  strokeWidth?: number;
  showLabels?: 'off' | 'hover' | 'always';
  legendPosition?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'hidden';
  heatmapRadius?: number;
  heatmapBlur?: number;
  roam?: boolean;
  fitBounds?: boolean;
  savedCenter?: [number, number]; // [lon, lat]
  savedZoom?: number;
  showZoomControls?: boolean;
  unmatchedColor?: string;
}

export interface WidgetQuery {
  dimension?: DimensionBinding;
  drillHierarchy?: DimensionBinding[];
  breakdown?: DimensionBinding;
  metrics: MetricBinding[];
  localFilters?: LocalFilterRule[];
  kpiDisplayMode?: KpiDisplayMode;
  sortBy?: { field: 'dimension' | 'metric'; direction: 'asc' | 'desc' };
  limit?: number;
  tableColumns?: string[];
  sparklineDateColumnId?: string; // legacy primary-dataset date id
  sparklineDate?: DimensionBinding; // modifiable primary or linked-table trend date
  sparklineGranularity?: DateGranularity;
  kpiTrendMode?: KpiTrendMode;
  kpiComparisonBasis?: KpiComparisonBasis;
  cumulative?: boolean;
  movingAverageWindow?: MovingAverageWindow;
  comparisonMode?: TimeComparisonMode;
  tableCalc?: TableCalcMode;
  map?: MapQueryConfig;
}

export interface KpiTargetConfig {
  value: number;
  mode?: 'higher_is_better' | 'lower_is_better';
  label?: string;
}

export interface WidgetStyle {
  variant?: 'vertical' | 'horizontal' | 'stacked' | 'donut';
  palette?: string;
  showLegend?: boolean;
  showValues?: boolean;
  subtitle?: string;
  smooth?: boolean;
  kpiTarget?: KpiTargetConfig;
  textContent?: string;
  textVariant?: 'note' | 'section';
  referenceLines?: ReferenceLineConfig[];
  showWaterfallTotal?: boolean;
  map?: MapStyleConfig;
}

export interface WidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DashboardPage {
  id: string;
  name: string;
}

export interface WidgetConfig {
  id: string;
  type: WidgetType;
  title: string;
  datasetId: string;
  pageId?: string;
  layout: WidgetLayout;
  query: WidgetQuery;
  style: WidgetStyle;
}

export interface InsightItem {
  id: string;
  kind: 'peak' | 'trend' | 'top_driver' | 'status' | 'concentration';
  tone: 'positive' | 'negative' | 'info' | 'warn';
  title: string;
  detail: string;
}

export interface KpiQueryResult {
  kind: 'kpi';
  value: number | null;
  baselineValue?: number | null;
  shareOfTotalPct?: number | null;
  displayMode: KpiDisplayMode;
  hasLocalFilters: boolean;
  format?: NumberFormat;
  semanticType: SemanticType;
  metricLabel: string;
  sparkline?: Array<{ label: string; value: number }>;
  deltaPct?: number | null;
  deltaLabel?: string;
  deltaPrevValue?: number;
  deltaCurrValue?: number;
  kpiTrendMode?: KpiTrendMode;
  snapshotPeriodLabel?: string;
  dateCoveragePct?: number;
  trendDateLabel?: string;
  rowCount: number;
  baselineRowCount: number;
  totalRows: number;
  executionMs: number;
}

export interface ChartSeriesResult {
  name: string;
  values: Array<number | null>;
  format?: NumberFormat;
  semanticType?: SemanticType;
  overlayKind?: 'ma' | 'comparison';
}

export interface ChartQueryResult {
  kind: 'chart';
  categories: string[];
  series: ChartSeriesResult[];
  isBinned?: boolean;
  tableCalc?: TableCalcMode;
  rowCount: number;
  totalRows: number;
  executionMs: number;
}

export interface TableQueryResult {
  kind: 'table';
  columns: Array<{
    id: string;
    label: string;
    type: SemanticType;
    subtype?: CategorySubtype;
    format?: NumberFormat;
  }>;
  rows: Record<string, CellValue>[];
  totalFilteredRows: number;
  totalRows: number;
  page: number;
  pageSize: number;
  executionMs: number;
}

export interface PivotQueryResult {
  kind: 'pivot';
  rowHeader: string;
  colHeader: string;
  metricLabel: string;
  colKeys: string[];
  rows: Array<{
    rowKey: string;
    cells: Array<number | null>;
    rowTotal: number | null;
  }>;
  colTotals: Array<number | null>;
  grandTotal: number | null;
  maxAbsCell: number;
  semanticType: SemanticType;
  format?: NumberFormat;
  tableCalc?: TableCalcMode;
  rowCount: number;
  totalRows: number;
  executionMs: number;
}

export interface ScatterPoint {
  x: number;
  y: number;
  name?: string;
  group?: string;
}

export interface ScatterQueryResult {
  kind: 'scatter';
  xLabel: string;
  yLabel: string;
  xType: SemanticType;
  yType: SemanticType;
  xFormat?: NumberFormat;
  yFormat?: NumberFormat;
  series: Array<{
    name: string;
    points: ScatterPoint[];
  }>;
  rowCount: number;
  totalRows: number;
  sampled: boolean;
  executionMs: number;
}

export interface BoxplotGroupStat {
  category: string;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  mean: number;
  count: number;
  outliers: number[];
}

export interface BoxplotQueryResult {
  kind: 'boxplot';
  metricLabel: string;
  semanticType: SemanticType;
  format?: NumberFormat;
  groups: BoxplotGroupStat[];
  rowCount: number;
  totalRows: number;
  executionMs: number;
}

export interface MapPointDatum {
  key: string;
  label: string;
  lat: number;
  lon: number;
  value: number | null;
  colorCategory?: string;
  colorValue?: number | null;
  count: number;
  extras: Array<{ label: string; value: string }>;
  filterValue?: string;
}

export interface MapRegionDatum {
  rawKey: string;
  value: number | null;
  colorCategory?: string;
  colorValue?: number | null;
  count: number;
  extras: Array<{ label: string; value: string }>;
}

export interface MapQueryResult {
  kind: 'map';
  mode: MapMode;
  metricLabel: string;
  semanticType: SemanticType;
  format?: NumberFormat;
  colorMetricLabel?: string;
  colorMetricType?: SemanticType;
  colorMetricFormat?: NumberFormat;
  colorDimensionLabel?: string;
  points: MapPointDatum[];
  regions: MapRegionDatum[];
  categories: Array<{ value: string; count: number }>;
  valueMin: number | null;
  valueMax: number | null;
  colorValueMin: number | null;
  colorValueMax: number | null;
  quantileBreaks: number[];
  skippedNullCount: number;
  skippedInvalidCount: number;
  skippedNullIslandCount: number;
  sampled: boolean;
  rowCount: number;
  totalRows: number;
  executionMs: number;
}

export interface TextQueryResult {
  kind: 'text';
}

export type WidgetQueryResult =
  | KpiQueryResult
  | ChartQueryResult
  | ScatterQueryResult
  | BoxplotQueryResult
  | TableQueryResult
  | PivotQueryResult
  | MapQueryResult
  | TextQueryResult;

export interface WorkspaceProject {
  id: string;
  name: string;
  description?: string;
  locale?: WorkspaceLocale;
  dateOrder?: DateOrder;
  datasets: DatasetMeta[];
  relationships: DatasetRelationship[];
  filters: GlobalFilter[];
  pages?: DashboardPage[];
  widgets: WidgetConfig[];
  createdAt: number;
  updatedAt: number;
}

export interface ExportBundle {
  version: 1;
  exportedAt: number;
  project: WorkspaceProject;
  tables: ColumnarTable[];
}

export function getEffectiveType(col: ColumnSchema): SemanticType {
  return col.overrideType ?? col.detectedType;
}

export function getEffectiveDateSubtype(col: ColumnSchema): DateSubtype {
  return col.overrideDateSubtype ?? col.stats.dateSubtype ?? 'event_time';
}

export function getEffectiveDatasetKind(ds: DatasetMeta): DatasetKind {
  return ds.overrideDatasetKind ?? ds.datasetKind ?? 'transactional';
}
