import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart2,
  BarChart3,
  BarChartBig,
  Check,
  FileText,
  Filter,
  GitBranch,
  Grid3X3,
  Hash,
  LayoutGrid,
  LineChart,
  Link2,
  MapPin,
  Percent,
  PieChart,
  Plus,
  Ruler,
  ScatterChart,
  Search,
  Sparkles,
  Table2,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AggregationFn,
  DatasetMeta,
  DateGranularity,
  DateSubtype,
  KpiComparisonBasis,
  KpiDisplayMode,
  KpiTrendMode,
  LocalFilterOperator,
  LocalFilterRule,
  MovingAverageWindow,
  NumericBinConfig,
  ReferenceLineConfig,
  ReferenceLineMode,
  TableCalcMode,
  TimeComparisonMode,
  WidgetConfig,
  WidgetType,
} from '@/types/schema';
import { getEffectiveDateSubtype, getEffectiveType } from '@/types/schema';
import { getProjectPages, getWidgetPageId, useWorkspaceStore } from '@/store/useWorkspaceStore';
import {
  detectCombinedCoordColumn,
  detectLatColumn,
  detectLonColumn,
  isLikelyCoordColumnName,
} from '@/engine/maps/coordParser';
import { engineClient } from '@/engine/worker/engineClient';
import { makeId } from '@/engine/utils/formatters';
import { findRelationshipPath } from '@/engine/relationships/relationshipEngine';
import { CHART_PALETTES } from '@/features/widgets/palettes';
import {
  MapDataSettings,
  MapStyleSettings,
} from '@/features/inspector/MapInspectorSections';

const WIDGET_TYPES: Array<{
  type: WidgetType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { type: 'kpi', label: 'KPI', icon: Hash },
  { type: 'bar', label: 'Bar', icon: BarChart3 },
  { type: 'line', label: 'Line', icon: LineChart },
  { type: 'area', label: 'Area', icon: Activity },
  { type: 'pie', label: 'Pie', icon: PieChart },
  { type: 'combo', label: 'Combo', icon: BarChartBig },
  { type: 'scatter', label: 'Scatter', icon: ScatterChart },
  { type: 'treemap', label: 'Treemap', icon: LayoutGrid },
  { type: 'boxplot', label: 'Box Plot', icon: BarChart2 },
  { type: 'waterfall', label: 'Waterfall', icon: TrendingUp },
  { type: 'map', label: 'Map', icon: MapPin },
  { type: 'pivot', label: 'Pivot', icon: Grid3X3 },
  { type: 'table', label: 'Table', icon: Table2 },
  { type: 'text', label: 'Text', icon: FileText },
];

const AGG_OPTIONS: Array<{ value: AggregationFn; label: string }> = [
  { value: 'sum', label: 'SUM' },
  { value: 'avg', label: 'AVG' },
  { value: 'count', label: 'COUNT' },
  { value: 'count_distinct', label: 'DISTINCT' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
];

const GRANULARITY_OPTIONS: DateGranularity[] = ['day', 'week', 'month', 'quarter', 'year'];

const DATE_SUBTYPE_SHORT: Record<DateSubtype, string> = {
  event_time: 'Event',
  snapshot_date: 'Snapshot',
  lifecycle_date: 'Lifecycle',
  attribute_date: 'Attribute',
};

function LocalFilterRuleEditor({
  rule,
  primaryDatasetId,
  reachableDatasets,
  onChange,
  onRemove,
}: {
  rule: LocalFilterRule;
  primaryDatasetId: string;
  reachableDatasets: DatasetMeta[];
  onChange: (next: LocalFilterRule) => void;
  onRemove: () => void;
}) {
  const [options, setOptions] = useState<Array<{ value: string; count: number }>>([]);
  const [loadingOpts, setLoadingOpts] = useState(false);
  const [optSearch, setOptSearch] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoadingOpts(true);
    setOptSearch('');
    engineClient
      .request({
        type: 'GET_FILTER_META',
        datasetId: rule.datasetId,
        columnId: rule.columnId,
      })
      .then((meta) => {
        if (!cancelled) {
          setOptions(meta.categories ?? []);
          setLoadingOpts(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingOpts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rule.datasetId, rule.columnId]);

  const toggleValue = (val: string) => {
    const exists = rule.values.includes(val);
    const nextVals = exists ? rule.values.filter((v) => v !== val) : [...rule.values, val];
    onChange({ ...rule, values: nextVals });
  };

  const visibleOptions = optSearch.trim()
    ? options.filter((o) => o.value.toLowerCase().includes(optSearch.trim().toLowerCase()))
    : options;

  return (
    <div className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 space-y-2">
      <div className="flex items-center gap-1.5">
        <select
          value={`${rule.datasetId}::${rule.columnId}`}
          onChange={(e) => {
            const [datasetId, columnId] = e.target.value.split('::');
            if (!datasetId || !columnId) return;
            onChange({ ...rule, datasetId, columnId, values: [] });
          }}
          className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          {reachableDatasets.map((ds) => {
            const filterableCols = ds.columns.filter((c) => {
              const t = getEffectiveType(c);
              return t === 'category' || t === 'boolean' || t === 'text';
            });
            if (filterableCols.length === 0) return null;
            return (
              <optgroup
                key={ds.id}
                label={ds.id === primaryDatasetId ? ds.name : `Linked · ${ds.name}`}
              >
                {filterableCols.map((col) => (
                  <option key={col.id} value={`${ds.id}::${col.id}`}>
                    {col.label}
                    {col.stats.categorySubtype ? ` (${col.stats.categorySubtype})` : ''}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>

        <select
          value={rule.operator}
          onChange={(e) => onChange({ ...rule, operator: e.target.value as LocalFilterOperator })}
          className="w-20 px-1.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <option value="in">is</option>
          <option value="not_in">is not</option>
        </select>

        <button
          onClick={onRemove}
          title="Remove condition"
          className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Clickable Category Value Chips */}
      {loadingOpts ? (
        <div className="text-[11px] text-slate-400 py-1">Loading categories...</div>
      ) : options.length === 0 ? (
        <div className="text-[11px] text-slate-400 py-1">No category values found</div>
      ) : (
        <div className="space-y-1.5">
          {(options.length > 6 || rule.values.length > 0) && (
            <div className="flex items-center gap-1.5">
              {options.length > 6 && (
                <div className="relative flex-1">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={optSearch}
                    onChange={(e) => setOptSearch(e.target.value)}
                    placeholder="Filter values..."
                    className="w-full pl-6 pr-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              )}
              {rule.values.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange({ ...rule, values: [] })}
                  className="text-[10px] font-medium text-slate-500 hover:text-rose-500 px-1.5 py-0.5 rounded hover:bg-rose-500/10 shrink-0"
                >
                  Clear ({rule.values.length})
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto pt-0.5">
            {visibleOptions.slice(0, 30).map((opt) => {
              const active = rule.values.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => toggleValue(opt.value)}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] transition-colors ${
                    active
                      ? 'bg-indigo-600 border-indigo-600 text-white font-medium'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                  }`}
                >
                  {active && <Check className="w-2.5 h-2.5" />}
                  <span className="truncate max-w-[115px]">{opt.value}</span>
                  <span className={`text-[9px] font-mono ${active ? 'text-indigo-200' : 'text-slate-400'}`}>
                    {opt.count}
                  </span>
                </button>
              );
            })}
            {visibleOptions.length === 0 && (
              <span className="text-[11px] text-slate-400 py-1">No matching values</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WidgetInspector({ widget }: { widget: WidgetConfig }) {
  const { activeProject, selectWidget, updateWidget, moveWidgetToPage } = useWorkspaceStore();
  const [tab, setTab] = useState<'data' | 'style'>('data');

  const pages = getProjectPages(activeProject);
  const currentWidgetPageId = getWidgetPageId(widget, pages);

  const datasets = activeProject?.datasets ?? [];
  const relationships = activeProject?.relationships ?? [];
  const primaryDataset = datasets.find((d) => d.id === widget.datasetId) ?? datasets[0];

  // Datasets reachable from primaryDataset via relationships (for cross-dataset dimensions & metrics!)
  const reachableDatasets = useMemo(() => {
    if (!primaryDataset) return [];
    return datasets.filter((ds) => {
      if (ds.id === primaryDataset.id) return true;
      const path = findRelationshipPath(relationships, primaryDataset.id, ds.id);
      return path !== null && path.length > 0;
    });
  }, [datasets, relationships, primaryDataset]);

  if (!primaryDataset) return null;

  const selectedDimDataset = datasets.find((d) => d.id === widget.query.dimension?.datasetId);
  const selectedDimCol = selectedDimDataset?.columns.find(
    (c) => c.id === widget.query.dimension?.columnId
  );
  const isDateDim = selectedDimCol ? getEffectiveType(selectedDimCol) === 'date' : false;
  const isNumericDim = selectedDimCol
    ? ['number', 'currency', 'percentage'].includes(getEffectiveType(selectedDimCol))
    : false;

  const generateSmartTitle = () => {
    const firstMetric = widget.query.metrics[0];
    const mDs = firstMetric ? datasets.find((d) => d.id === firstMetric.datasetId) : primaryDataset;
    const mCol = firstMetric ? mDs?.columns.find((c) => c.id === firstMetric.columnId) : undefined;
    const activeRule = (widget.query.localFilters ?? []).find((r) => r.values.length > 0);
    const rulePrefix = activeRule
      ? activeRule.operator === 'not_in'
        ? `Excl. ${activeRule.values[0]}`
        : activeRule.values[0]
      : '';

    let nextTitle = widget.title;
    if (widget.type === 'table') {
      nextTitle = rulePrefix ? `${rulePrefix} ${primaryDataset.name}` : `${primaryDataset.name} Explorer`;
    } else if (widget.type === 'kpi' && firstMetric) {
      const base =
        firstMetric.agg === 'count' || firstMetric.agg === 'count_distinct'
          ? primaryDataset.name
          : mCol?.label ?? firstMetric.label ?? 'Metric';
      if (widget.query.kpiDisplayMode === 'share_only' && rulePrefix) {
        nextTitle = `${rulePrefix} Share`;
      } else if (rulePrefix) {
        nextTitle = `${rulePrefix} ${base}`;
      } else {
        const aggWord = firstMetric.agg === 'avg' ? 'Avg' : 'Total';
        nextTitle = `${aggWord} ${base}`;
      }
    } else if (firstMetric && selectedDimCol) {
      const mName =
        firstMetric.agg === 'count' || firstMetric.agg === 'count_distinct'
          ? primaryDataset.name
          : mCol?.label ?? firstMetric.label ?? 'Metric';
      const dimPart = isDateDim ? 'Over Time' : `by ${selectedDimCol.label}`;
      nextTitle = rulePrefix ? `${rulePrefix} ${mName} ${dimPart}` : `${mName} ${dimPart}`;
    }

    updateWidget(widget.id, (w) => ({ ...w, title: nextTitle }));
  };

  const handleDatasetChange = (newDatasetId: string) => {
    const ds = datasets.find((d) => d.id === newDatasetId);
    if (!ds) return;
    const nonCoordMeasures = ds.columns.filter(
      (c) => c.role === 'measure' && !isLikelyCoordColumnName(c.name)
    );
    const firstMeasure = nonCoordMeasures[0] ?? ds.columns.find((c) => c.role === 'measure') ?? ds.columns[0];
    const firstDim =
      ds.columns.find((c) => c.role === 'dimension' || c.role === 'time') ?? ds.columns[0];
    const latCol = detectLatColumn(ds.columns);
    const lonCol = detectLonColumn(ds.columns);
    const pairCol = !latCol || !lonCol ? detectCombinedCoordColumn(ds.columns) : undefined;
    const geoCol = ds.columns.find((c) => c.stats.categorySubtype === 'geo') ?? firstDim;

    updateWidget(widget.id, (w) => ({
      ...w,
      datasetId: ds.id,
      query: {
        ...w.query,
        dimension:
          w.type === 'kpi' || w.type === 'table'
            ? undefined
            : { datasetId: ds.id, columnId: (w.type === 'map' ? geoCol : firstDim).id },
        metrics:
          w.type === 'table'
            ? []
            : [
                {
                  id: makeId('m'),
                  datasetId: ds.id,
                  columnId: firstMeasure.id,
                  agg: firstMeasure.defaultAggregation,
                  label: firstMeasure.label,
                },
              ],
        tableColumns: w.type === 'table' ? ds.columns.slice(0, 8).map((c) => c.id) : undefined,
        drillHierarchy: undefined,
        ...(w.type === 'kpi'
          ? {
              sparklineDate: undefined,
              sparklineDateColumnId: undefined,
              sparklineGranularity: undefined,
              kpiTrendMode: 'none' as KpiTrendMode,
            }
          : {}),
        map:
          w.type === 'map'
            ? {
                ...(w.query.map ?? {
                  mode: latCol && lonCol ? 'bubble' : 'choropleth',
                  coordFormat: latCol && lonCol ? 'separate' : pairCol ? 'combined' : 'region',
                  boundaryPack: 'indonesia_38_prov',
                  matchProperty: 'PROVINSI',
                }),
                coordFormat: latCol && lonCol ? 'separate' : pairCol ? 'combined' : 'region',
                latColumn: latCol ? { datasetId: ds.id, columnId: latCol.id } : undefined,
                lonColumn: lonCol ? { datasetId: ds.id, columnId: lonCol.id } : undefined,
                combinedCoordColumn: pairCol ? { datasetId: ds.id, columnId: pairCol.id } : undefined,
                regionColumn: geoCol ? { datasetId: ds.id, columnId: geoCol.id } : undefined,
                labelColumn: geoCol ? { datasetId: ds.id, columnId: geoCol.id } : undefined,
                groupByKey: undefined,
                colorByDimension: undefined,
                colorByMetric: undefined,
                tooltipColumns: [],
              }
            : w.query.map,
      },
    }));
  };

  const handleTypeChange = (nextType: WidgetType) => {
    updateWidget(widget.id, (w) => {
      const ds = primaryDataset;
      const firstDim =
        ds.columns.find((c) => c.role === 'dimension' || c.role === 'time') ?? ds.columns[0];
      const firstMeasure = ds.columns.find((c) => c.role === 'measure') ?? ds.columns[0];

      return {
        ...w,
        type: nextType,
        query: {
          ...w.query,
          dimension:
            nextType === 'kpi' || nextType === 'table'
              ? undefined
              : w.query.dimension ?? { datasetId: ds.id, columnId: firstDim.id },
          breakdown:
            nextType === 'pivot' && !w.query.breakdown
              ? {
                  datasetId: ds.id,
                  columnId:
                    (ds.columns.find(
                      (c) =>
                        c.id !== (w.query.dimension?.columnId ?? firstDim.id) &&
                        (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean')
                    ) ?? firstDim).id,
                }
              : nextType === 'waterfall' || nextType === 'boxplot'
                ? undefined
                : w.query.breakdown,
          metrics:
            nextType === 'table'
              ? []
              : w.query.metrics.length > 0
                ? nextType === 'kpi' ||
                  nextType === 'pie' ||
                  nextType === 'treemap' ||
                  nextType === 'boxplot' ||
                  nextType === 'waterfall'
                  ? [w.query.metrics[0]]
                  : w.query.metrics
                : [
                    {
                      id: makeId('m'),
                      datasetId: ds.id,
                      columnId: firstMeasure.id,
                      agg: firstMeasure.defaultAggregation,
                      label: firstMeasure.label,
                    },
                  ],
          tableColumns:
            nextType === 'table'
              ? w.query.tableColumns ?? ds.columns.slice(0, 8).map((c) => c.id)
              : w.query.tableColumns,
          map:
            nextType === 'map'
              ? w.query.map ?? {
                  mode: 'choropleth',
                  coordFormat: 'region',
                  boundaryPack: 'indonesia_38_prov',
                  matchProperty: 'PROVINSI',
                  regionColumn: w.query.dimension ?? { datasetId: ds.id, columnId: firstDim.id },
                }
              : w.query.map,
        },
        style: {
          ...w.style,
          variant:
            nextType === 'pie'
              ? 'donut'
              : nextType === 'bar'
                ? w.style.variant === 'horizontal' || w.style.variant === 'stacked'
                  ? w.style.variant
                  : 'vertical'
                : w.style.variant,
        },
      };
    });
  };

  return (
    <aside className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-col overflow-hidden">
        {/* Header */}
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
            Widget Inspector
          </h3>
          <p className="text-[11px] text-slate-400 truncate max-w-[180px]">{widget.title}</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={generateSmartTitle}
            title="Auto-generate title from current metric, dimension & filters"
            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/20 transition-colors"
          >
            <Sparkles className="w-3 h-3" />
            <span>Auto-title</span>
          </button>
          <button
            onClick={() => selectWidget(null)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-2 p-2 gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0d121b]">
        <button
          onClick={() => setTab('data')}
          className={`py-1.5 text-xs font-semibold rounded-lg transition-colors ${
            tab === 'data'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-300 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Data & Query
        </button>
        <button
          onClick={() => setTab('style')}
          className={`py-1.5 text-xs font-semibold rounded-lg transition-colors ${
            tab === 'style'
              ? 'bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-300 shadow-sm'
              : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Appearance
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === 'data' ? (
          <>
            {/* Visualization Type */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                Visualization Type
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {WIDGET_TYPES.map((wt) => {
                  const Icon = wt.icon;
                  const active = widget.type === wt.type;
                  return (
                    <button
                      key={wt.type}
                      onClick={() => handleTypeChange(wt.type)}
                      className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[11px] font-medium transition-all ${
                        active
                          ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/60 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{wt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Text / Section Header quick editor inside Data tab */}
            {widget.type === 'text' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Block Style
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'section', label: 'Section Header' },
                        { id: 'note', label: 'Markdown Note' },
                      ] as const
                    ).map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() =>
                          updateWidget(widget.id, (w) => ({
                            ...w,
                            style: { ...w.style, textVariant: v.id },
                          }))
                        }
                        className={`py-1.5 text-xs font-medium rounded-lg border ${
                          (widget.style.textVariant ?? 'section') === v.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    Content (Markdown)
                  </label>
                  <textarea
                    rows={6}
                    value={widget.style.textContent ?? ''}
                    onChange={(e) =>
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        style: { ...w.style, textContent: e.target.value },
                      }))
                    }
                    className="w-full px-3 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            ) : (
            <>
            {/* Primary Dataset */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Primary Dataset
              </label>
              <select
                value={widget.datasetId}
                onChange={(e) => handleDatasetChange(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.rowCount.toLocaleString()} rows)
                  </option>
                ))}
              </select>
              {reachableDatasets.length > 1 && (
                <div className="mt-1.5 flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400">
                  <Link2 className="w-3 h-3" />
                  <span>
                    Linked to{' '}
                    {reachableDatasets
                      .filter((d) => d.id !== primaryDataset.id)
                      .map((d) => d.name)
                      .join(', ')}
                  </span>
                </div>
              )}
            </div>

            {widget.type === 'map' && (
              <MapDataSettings
                widget={widget}
                primaryDataset={primaryDataset}
                reachableDatasets={reachableDatasets}
                updateWidget={updateWidget}
                updateMapQuery={(patch) =>
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    query: {
                      ...w.query,
                      map: {
                        ...(w.query.map ?? {
                          mode: 'choropleth',
                          coordFormat: 'region',
                          boundaryPack: 'indonesia_38_prov',
                          matchProperty: 'PROVINSI',
                        }),
                        ...patch,
                      },
                    },
                  }))
                }
              />
            )}

            {/* Dimension (for charts & optional grouping for scatter) */}
            {widget.type !== 'kpi' && widget.type !== 'table' && widget.type !== 'map' && (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                    {widget.type === 'scatter'
                      ? 'Group Point By (optional)'
                      : widget.type === 'pivot'
                        ? 'Pivot Rows'
                        : 'Dimension (X-Axis / Group By)'}
                  </label>
                  <select
                    value={
                      widget.query.dimension
                        ? `${widget.query.dimension.datasetId}::${widget.query.dimension.columnId}`
                        : ''
                    }
                    onChange={(e) => {
                      const [datasetId, columnId] = e.target.value.split('::');
                      if (!datasetId || !columnId) return;
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        query: {
                          ...w.query,
                          dimension: { datasetId, columnId },
                        },
                      }));
                    }}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    {reachableDatasets.map((ds) => (
                      <optgroup
                        key={ds.id}
                        label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                      >
                        {ds.columns.map((col) => (
                          <option key={col.id} value={`${ds.id}::${col.id}`}>
                            {col.label} ({getEffectiveType(col)})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                {isDateDim && (
                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Date Grouping
                      </label>
                      <div className="grid grid-cols-5 gap-1">
                        {GRANULARITY_OPTIONS.map((g) => {
                          const active = (widget.query.dimension?.dateGranularity ?? 'month') === g;
                          return (
                            <button
                              key={g}
                              onClick={() =>
                                updateWidget(widget.id, (w) => ({
                                  ...w,
                                  query: {
                                    ...w.query,
                                    dimension: w.query.dimension
                                      ? { ...w.query.dimension, dateGranularity: g }
                                      : undefined,
                                  },
                                }))
                              }
                              className={`py-1 text-[11px] font-medium capitalize rounded-md border ${
                                active
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              {g}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {(widget.type === 'line' ||
                      widget.type === 'area' ||
                      widget.type === 'bar' ||
                      widget.type === 'combo') && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-2.5">
                        <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          Time-Series Analytics
                        </label>

                        <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <span>Running Total (Cumulative)</span>
                          <input
                            type="checkbox"
                            checked={Boolean(widget.query.cumulative)}
                            onChange={(e) =>
                              updateWidget(widget.id, (w) => ({
                                ...w,
                                query: { ...w.query, cumulative: e.target.checked },
                              }))
                            }
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                        </label>

                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">
                            Moving Average Overlay
                          </label>
                          <div className="grid grid-cols-5 gap-1">
                            {([undefined, 3, 7, 14, 30] as Array<MovingAverageWindow | undefined>).map(
                              (win) => {
                                const active = widget.query.movingAverageWindow === win;
                                return (
                                  <button
                                    key={win ?? 'off'}
                                    type="button"
                                    onClick={() =>
                                      updateWidget(widget.id, (w) => ({
                                        ...w,
                                        query: { ...w.query, movingAverageWindow: win },
                                        style: win ? { ...w.style, showLegend: true } : w.style,
                                      }))
                                    }
                                    className={`py-1 text-[10px] font-semibold rounded-md border ${
                                      active
                                        ? 'bg-amber-500 text-white border-amber-500'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                    }`}
                                  >
                                    {win ? `${win}pt` : 'Off'}
                                  </button>
                                );
                              }
                            )}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">
                            Compare Period
                          </label>
                          <div className="grid grid-cols-3 gap-1">
                            {(
                              [
                                { id: 'none', label: 'Off' },
                                { id: 'previous_period', label: 'Prev Period' },
                                { id: 'yoy', label: 'YoY (-1y)' },
                              ] as Array<{ id: TimeComparisonMode; label: string }>
                            ).map((opt) => {
                              const active = (widget.query.comparisonMode ?? 'none') === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() =>
                                    updateWidget(widget.id, (w) => ({
                                      ...w,
                                      query: { ...w.query, comparisonMode: opt.id },
                                      style: opt.id !== 'none' ? { ...w.style, showLegend: true } : w.style,
                                    }))
                                  }
                                  className={`py-1 text-[10px] font-semibold rounded-md border ${
                                    active
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isNumericDim && widget.type !== 'scatter' && widget.type !== 'pie' && (() => {
                  const binning = widget.query.dimension?.binning;
                  const binMode: 'off' | 'auto' | 'fixed' = !binning?.enabled
                    ? 'off'
                    : binning.mode;
                  const setBinning = (next: NumericBinConfig | undefined) => {
                    updateWidget(widget.id, (w) => ({
                      ...w,
                      query: {
                        ...w.query,
                        dimension: w.query.dimension
                          ? { ...w.query.dimension, binning: next }
                          : undefined,
                        ...(next?.enabled
                          ? {
                              sortBy: { field: 'dimension', direction: 'asc' },
                              limit: Math.max(w.query.limit ?? 0, 50),
                            }
                          : {}),
                      },
                    }));
                  };
                  return (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          Numeric Binning (Histogram)
                        </label>
                        {binning?.enabled && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 font-semibold">
                            Binned
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: 'off', label: 'Off' },
                            { id: 'auto', label: 'Auto Bins' },
                            { id: 'fixed', label: 'Fixed Size' },
                          ] as const
                        ).map((opt) => {
                          const active = binMode === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                if (opt.id === 'off') {
                                  setBinning(undefined);
                                } else if (opt.id === 'auto') {
                                  setBinning({
                                    enabled: true,
                                    mode: 'auto',
                                    maxBins: binning?.maxBins ?? 8,
                                  });
                                } else {
                                  setBinning({
                                    enabled: true,
                                    mode: 'fixed',
                                    binSize: binning?.binSize ?? 10,
                                  });
                                }
                              }}
                              className={`py-1 text-[10px] font-semibold rounded-md border ${
                                active
                                  ? 'bg-indigo-600 text-white border-indigo-600'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      {binMode === 'auto' && (
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">
                            Target Bin Count
                          </label>
                          <div className="grid grid-cols-4 gap-1">
                            {[5, 8, 10, 15].map((cnt) => {
                              const active = (binning?.maxBins ?? 8) === cnt;
                              return (
                                <button
                                  key={cnt}
                                  type="button"
                                  onClick={() =>
                                    setBinning({ enabled: true, mode: 'auto', maxBins: cnt })
                                  }
                                  className={`py-1 text-[10px] font-semibold rounded-md border ${
                                    active
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                  }`}
                                >
                                  ~{cnt}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {binMode === 'fixed' && (
                        <div className="space-y-1.5">
                          <label className="block text-[10px] text-slate-500">
                            Bin Size (Width)
                          </label>
                          <input
                            type="number"
                            min={0.01}
                            step="any"
                            value={binning?.binSize ?? 10}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              if (!Number.isFinite(v) || v <= 0) return;
                              setBinning({ enabled: true, mode: 'fixed', binSize: v });
                            }}
                            className="w-full px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                          />
                          <div className="flex flex-wrap gap-1">
                            {[1, 5, 10, 25, 50, 100].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() =>
                                  setBinning({ enabled: true, mode: 'fixed', binSize: preset })
                                }
                                className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                                  binning?.binSize === preset
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                }`}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* 2nd Dimension Breakdown ("Color By" / split series) for Bar, Line, Area, Treemap & Pivot */}
            {(widget.type === 'bar' ||
              widget.type === 'line' ||
              widget.type === 'area' ||
              widget.type === 'treemap' ||
              widget.type === 'pivot') && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {widget.type === 'pivot'
                      ? 'Pivot Columns'
                      : widget.type === 'treemap'
                        ? 'Nested Sub-Category (optional)'
                        : 'Color By (2nd Dimension)'}
                  </label>
                  {widget.query.breakdown && (
                    <button
                      type="button"
                      onClick={() =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          query: { ...w.query, breakdown: undefined },
                        }))
                      }
                      className="text-[10px] font-medium text-slate-400 hover:text-rose-500"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <select
                  value={
                    widget.query.breakdown
                      ? `${widget.query.breakdown.datasetId}::${widget.query.breakdown.columnId}`
                      : ''
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (!val) {
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        query: { ...w.query, breakdown: undefined },
                      }));
                      return;
                    }
                    const [datasetId, columnId] = val.split('::');
                    updateWidget(widget.id, (w) => ({
                      ...w,
                      query: {
                        ...w.query,
                        breakdown: { datasetId, columnId },
                        // Split series uses the primary metric cleanly
                        metrics: w.query.metrics.length > 1 ? [w.query.metrics[0]] : w.query.metrics,
                      },
                      style: {
                        ...w.style,
                        showLegend: true,
                        variant: w.type === 'bar' ? 'stacked' : w.style.variant,
                      },
                    }));
                  }}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">None (single breakdown)</option>
                  {reachableDatasets.map((ds) => {
                    const catCols = ds.columns.filter((c) => {
                      const t = getEffectiveType(c);
                      return t === 'category' || t === 'boolean';
                    });
                    if (catCols.length === 0) return null;
                    return (
                      <optgroup
                        key={ds.id}
                        label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                      >
                        {catCols.map((col) => (
                          <option key={col.id} value={`${ds.id}::${col.id}`}>
                            {col.label} ({col.stats.uniqueCount} vals)
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
                {widget.query.breakdown && (
                  <p className="mt-1 text-[10px] text-slate-400">
                    {widget.type === 'treemap'
                      ? 'Creates a 2-level nested hierarchy inside each parent tile.'
                      : 'Splits primary metric into up to 8 series (remaining grouped as “Other”).'}
                  </p>
                )}
              </div>
            )}

            {/* Click-to-Drill-Down Hierarchy (ordered sub-levels below primary Dimension) */}
            {(widget.type === 'bar' ||
              widget.type === 'pie' ||
              widget.type === 'combo' ||
              widget.type === 'treemap' ||
              widget.type === 'waterfall' ||
              widget.type === 'boxplot') &&
              widget.query.dimension && (() => {
                const subLevels = widget.query.drillHierarchy ?? [];
                const usedKeys = new Set([
                  `${widget.query.dimension.datasetId}::${widget.query.dimension.columnId}`,
                  ...subLevels.map((l) => `${l.datasetId}::${l.columnId}`),
                ]);

                const pickNextSubLevel = () => {
                  for (const ds of reachableDatasets) {
                    const candidate = ds.columns.find((c) => {
                      const t = getEffectiveType(c);
                      return (
                        (t === 'category' || t === 'boolean') &&
                        !usedKeys.has(`${ds.id}::${c.id}`)
                      );
                    });
                    if (candidate) return { datasetId: ds.id, columnId: candidate.id };
                  }
                  return null;
                };

                return (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        <GitBranch className="w-3 h-3 text-indigo-500" />
                        <span>Drill-Down Hierarchy</span>
                      </label>
                      {subLevels.length < 3 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = pickNextSubLevel();
                            if (!next) return;
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              query: {
                                ...w.query,
                                drillHierarchy: [...(w.query.drillHierarchy ?? []), next],
                              },
                            }));
                          }}
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Add Level</span>
                        </button>
                      )}
                    </div>

                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      L1: <strong className="text-slate-700 dark:text-slate-200">{selectedDimCol?.label ?? 'Dimension'}</strong>
                    </div>

                    {subLevels.length === 0 ? (
                      <p className="text-[10px] text-slate-400 leading-relaxed">
                        Add sub-levels (e.g. Region › Country › City) so clicking a bar drills deeper with breadcrumbs.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {subLevels.map((lvl, idx) => (
                          <div key={`${lvl.datasetId}::${lvl.columnId}_${idx}`} className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono text-slate-400 w-5 shrink-0">
                              L{idx + 2}
                            </span>
                            <select
                              value={`${lvl.datasetId}::${lvl.columnId}`}
                              onChange={(e) => {
                                const [datasetId, columnId] = e.target.value.split('::');
                                if (!datasetId || !columnId) return;
                                updateWidget(widget.id, (w) => ({
                                  ...w,
                                  query: {
                                    ...w.query,
                                    drillHierarchy: (w.query.drillHierarchy ?? []).map((item, i) =>
                                      i === idx ? { datasetId, columnId } : item
                                    ),
                                  },
                                }));
                              }}
                              className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                            >
                              {reachableDatasets.map((ds) => {
                                const cats = ds.columns.filter((c) => {
                                  const t = getEffectiveType(c);
                                  return t === 'category' || t === 'boolean' || t === 'date';
                                });
                                if (cats.length === 0) return null;
                                return (
                                  <optgroup
                                    key={ds.id}
                                    label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                                  >
                                    {cats.map((col) => (
                                      <option key={col.id} value={`${ds.id}::${col.id}`}>
                                        {col.label}
                                      </option>
                                    ))}
                                  </optgroup>
                                );
                              })}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                updateWidget(widget.id, (w) => ({
                                  ...w,
                                  query: {
                                    ...w.query,
                                    drillHierarchy: (w.query.drillHierarchy ?? []).filter(
                                      (_, i) => i !== idx
                                    ),
                                  },
                                }))
                              }
                              title="Remove drill level"
                              className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })()}

            {/* Metrics (for KPI & Charts) */}
            {widget.type !== 'table' && widget.type !== 'map' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {widget.type === 'kpi' ||
                    widget.type === 'pie' ||
                    widget.type === 'treemap' ||
                    widget.type === 'boxplot' ||
                    widget.type === 'waterfall'
                      ? 'Metric'
                      : 'Metrics (Y-Axis)'}
                  </label>
                  {widget.type !== 'kpi' &&
                    widget.type !== 'pie' &&
                    widget.type !== 'treemap' &&
                    widget.type !== 'boxplot' &&
                    widget.type !== 'waterfall' && (
                    <button
                      onClick={() => {
                        const fallback =
                          primaryDataset.columns.find((c) => c.role === 'measure') ??
                          primaryDataset.columns[0];
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          query: {
                            ...w.query,
                            metrics: [
                              ...w.query.metrics,
                              {
                                id: makeId('m'),
                                datasetId: primaryDataset.id,
                                columnId: fallback.id,
                                agg: fallback.defaultAggregation,
                                label: fallback.label,
                              },
                            ],
                          },
                        }));
                      }}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Series</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {widget.query.metrics.map((m, idx) => (
                    <div
                      key={m.id}
                      className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 space-y-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <select
                          value={m.agg}
                          onChange={(e) => {
                            const agg = e.target.value as AggregationFn;
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              query: {
                                ...w.query,
                                metrics: w.query.metrics.map((item) =>
                                  item.id === m.id ? { ...item, agg } : item
                                ),
                              },
                            }));
                          }}
                          className="w-24 px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          {AGG_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>

                        <select
                          value={`${m.datasetId}::${m.columnId}`}
                          onChange={(e) => {
                            const [datasetId, columnId] = e.target.value.split('::');
                            const ds = datasets.find((d) => d.id === datasetId);
                            const col = ds?.columns.find((c) => c.id === columnId);
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              query: {
                                ...w.query,
                                metrics: w.query.metrics.map((item) =>
                                  item.id === m.id
                                    ? { ...item, datasetId, columnId, label: col?.label ?? columnId }
                                    : item
                                ),
                              },
                            }));
                          }}
                          className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                        >
                          {reachableDatasets.map((ds) => (
                            <optgroup
                              key={ds.id}
                              label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                            >
                              {ds.columns.map((col) => (
                                <option key={col.id} value={`${ds.id}::${col.id}`}>
                                  {col.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>

                        {widget.query.metrics.length > 1 && idx >= 0 && (
                          <button
                            onClick={() =>
                              updateWidget(widget.id, (w) => ({
                                ...w,
                                query: {
                                  ...w.query,
                                  metrics: w.query.metrics.filter((item) => item.id !== m.id),
                                },
                              }))
                            }
                            className="p-1 text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Table Calculation (% of Total / % of Row / % of Col / Rank) */}
            {(widget.type === 'bar' ||
              widget.type === 'line' ||
              widget.type === 'area' ||
              widget.type === 'pie' ||
              widget.type === 'combo' ||
              widget.type === 'treemap' ||
              widget.type === 'pivot') && (
              <div>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  <Percent className="w-3 h-3 text-indigo-500" />
                  <span>Quick Table Calc</span>
                </label>
                <select
                  value={widget.query.tableCalc ?? 'none'}
                  onChange={(e) =>
                    updateWidget(widget.id, (w) => ({
                      ...w,
                      query: { ...w.query, tableCalc: e.target.value as TableCalcMode },
                    }))
                  }
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="none">None (Raw Values)</option>
                  <option value="pct_of_total">% of Total</option>
                  {(widget.type === 'pivot' || Boolean(widget.query.breakdown)) && (
                    <option value="pct_of_row">
                      {widget.type === 'pivot' ? '% of Row' : '% of Category (100% Stack)'}
                    </option>
                  )}
                  {widget.type === 'pivot' && <option value="pct_of_col">% of Column</option>}
                  <option value="rank_desc">Rank (High → Low)</option>
                  <option value="rank_asc">Rank (Low → High)</option>
                </select>
                {(widget.query.tableCalc ?? 'none') !== 'none' && (
                  <p className="mt-1 text-[10px] text-slate-400">
                    {widget.query.tableCalc === 'pct_of_total'
                      ? 'Converts each value to its share of the grand total.'
                      : widget.query.tableCalc === 'pct_of_row'
                        ? widget.type === 'pivot'
                          ? 'Each row sums to 100%.'
                          : 'Each category bar stacks to 100%.'
                        : widget.query.tableCalc === 'pct_of_col'
                          ? 'Each column sums to 100%.'
                          : 'Shows competition rank (#1, #2, #3...) with inverted axis.'}
                  </p>
                )}
              </div>
            )}

            {/* Sort & Limit for Charts */}
            {widget.type !== 'kpi' && widget.type !== 'table' && widget.type !== 'map' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Sort Order
                  </label>
                  <select
                    value={`${widget.query.sortBy?.field ?? 'metric'}:${
                      widget.query.sortBy?.direction ?? 'desc'
                    }`}
                    onChange={(e) => {
                      const [field, direction] = e.target.value.split(':') as [
                        'dimension' | 'metric',
                        'asc' | 'desc',
                      ];
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        query: { ...w.query, sortBy: { field, direction } },
                      }));
                    }}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    <option value="metric:desc">Value (High → Low)</option>
                    <option value="metric:asc">Value (Low → High)</option>
                    <option value="dimension:asc">Label (A → Z)</option>
                    <option value="dimension:desc">Label (Z → A)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Max Groups
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={200}
                    value={widget.query.limit ?? 12}
                    onChange={(e) =>
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        query: { ...w.query, limit: Math.max(1, Number(e.target.value) || 10) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
            )}

                {/* Table Column Selector */}
            {widget.type === 'table' && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Visible Columns
                </label>
                <div className="space-y-1 max-h-64 overflow-y-auto p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                  {primaryDataset.columns.map((col) => {
                    const selectedCols =
                      widget.query.tableColumns ?? primaryDataset.columns.slice(0, 8).map((c) => c.id);
                    const checked = selectedCols.includes(col.id);
                    return (
                      <label
                        key={col.id}
                        className="flex items-center justify-between gap-2 px-2 py-1 rounded-md hover:bg-white dark:hover:bg-slate-800 cursor-pointer text-xs"
                      >
                        <span className="flex items-center gap-2 truncate">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? selectedCols.filter((id) => id !== col.id)
                                : [...selectedCols, col.id];
                              if (next.length === 0) return;
                              updateWidget(widget.id, (w) => ({
                                ...w,
                                query: { ...w.query, tableColumns: next },
                              }));
                            }}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className="truncate">{col.label}</span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {getEffectiveType(col).slice(0, 4)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* KPI Trend & Period Comparison (Option B: Explicit & Modifiable across Primary or Linked Date Columns) */}
            {widget.type === 'kpi' && (() => {
              const allDateOptions = reachableDatasets.flatMap((ds) =>
                ds.columns
                  .filter((c) => getEffectiveType(c) === 'date')
                  .map((col) => {
                    const fillPct =
                      ds.rowCount > 0
                        ? Math.round((col.stats.nonNullCount / ds.rowCount) * 100)
                        : 100;
                    return { ds, col, fillPct, subtype: getEffectiveDateSubtype(col) };
                  })
              );

              const currentBinding =
                widget.query.sparklineDate ??
                (widget.query.sparklineDateColumnId
                  ? { datasetId: primaryDataset.id, columnId: widget.query.sparklineDateColumnId }
                  : undefined);
              const effectiveTrendMode: KpiTrendMode =
                widget.query.kpiTrendMode ?? (currentBinding ? 'period_trend' : 'none');

              const selectedDateOpt = currentBinding
                ? allDateOptions.find(
                    (o) =>
                      o.ds.id === currentBinding.datasetId && o.col.id === currentBinding.columnId
                  )
                : undefined;

              const pickBestDefaultDate = () =>
                allDateOptions.find(
                  (o) => o.fillPct >= 65 && o.subtype === 'event_time'
                ) ??
                allDateOptions.find(
                  (o) => o.fillPct >= 65 && o.subtype === 'snapshot_date'
                ) ??
                allDateOptions.find(
                  (o) => o.fillPct >= 65 && o.subtype !== 'attribute_date'
                ) ??
                allDateOptions[0];

              return (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <TrendingUp className="w-3 h-3 text-indigo-500" />
                      <span>Trend &amp; Comparison</span>
                    </label>
                    <span className="text-[10px] text-slate-400">
                      {effectiveTrendMode === 'none'
                        ? 'Clean Stat'
                        : effectiveTrendMode === 'latest_snapshot'
                          ? 'Snapshot'
                          : 'Period'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'none', label: 'Off (Stat)' },
                        { id: 'period_trend', label: 'Period Trend' },
                        { id: 'latest_snapshot', label: 'Latest Snap' },
                      ] as Array<{ id: KpiTrendMode; label: string }>
                    ).map((mode) => {
                      const active = effectiveTrendMode === mode.id;
                      const disabled = mode.id !== 'none' && allDateOptions.length === 0;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          disabled={disabled}
                          title={
                            disabled
                              ? 'No date column available on this dataset or linked tables'
                              : mode.id === 'none'
                                ? 'Show clean headline stat without sparkline or % drop'
                                : mode.id === 'latest_snapshot'
                                  ? 'Headline equals the latest date snapshot instead of summing all periods'
                                  : 'Show sparkline and % change across date buckets'
                          }
                          onClick={() => {
                            if (mode.id === 'none') {
                              updateWidget(widget.id, (w) => ({
                                ...w,
                                query: {
                                  ...w.query,
                                  kpiTrendMode: 'none',
                                  sparklineDate: undefined,
                                  sparklineDateColumnId: undefined,
                                },
                              }));
                            } else {
                              const targetOpt = selectedDateOpt ?? pickBestDefaultDate();
                              updateWidget(widget.id, (w) => ({
                                ...w,
                                query: {
                                  ...w.query,
                                  kpiTrendMode: mode.id,
                                  sparklineDate: targetOpt
                                    ? { datasetId: targetOpt.ds.id, columnId: targetOpt.col.id }
                                    : undefined,
                                  sparklineDateColumnId:
                                    targetOpt && targetOpt.ds.id === primaryDataset.id
                                      ? targetOpt.col.id
                                      : undefined,
                                  kpiComparisonBasis: w.query.kpiComparisonBasis ?? 'previous_period',
                                },
                              }));
                            }
                          }}
                          className={`py-1.5 px-1 text-[10px] font-semibold rounded-lg border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>

                  {effectiveTrendMode === 'none' ? (
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                      Clean stat card — no automatic date comparison. Ideal for employee rosters, inventory counts, or timeless totals.
                    </p>
                  ) : (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 space-y-2.5">
                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">
                          Trend Date Column (Primary or Linked)
                        </label>
                        <select
                          value={
                            currentBinding
                              ? `${currentBinding.datasetId}::${currentBinding.columnId}`
                              : ''
                          }
                          onChange={(e) => {
                            const [datasetId, columnId] = e.target.value.split('::');
                            if (!datasetId || !columnId) return;
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              query: {
                                ...w.query,
                                sparklineDate: { datasetId, columnId },
                                sparklineDateColumnId:
                                  datasetId === primaryDataset.id ? columnId : undefined,
                              },
                            }));
                          }}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                        >
                          {reachableDatasets.map((ds) => {
                            const dateCols = ds.columns.filter((c) => getEffectiveType(c) === 'date');
                            if (dateCols.length === 0) return null;
                            return (
                              <optgroup
                                key={ds.id}
                                label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                              >
                                {dateCols.map((col) => {
                                  const fillPct =
                                    ds.rowCount > 0
                                      ? Math.round((col.stats.nonNullCount / ds.rowCount) * 100)
                                      : 100;
                                  const sub = DATE_SUBTYPE_SHORT[getEffectiveDateSubtype(col)];
                                  return (
                                    <option key={col.id} value={`${ds.id}::${col.id}`}>
                                      {col.label} ({sub} · {fillPct}%)
                                    </option>
                                  );
                                })}
                              </optgroup>
                            );
                          })}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">
                          Granularity
                        </label>
                        <div className="grid grid-cols-6 gap-1">
                          {([undefined, ...GRANULARITY_OPTIONS] as Array<DateGranularity | undefined>).map(
                            (g) => {
                              const active = widget.query.sparklineGranularity === g;
                              return (
                                <button
                                  key={g ?? 'auto'}
                                  type="button"
                                  onClick={() =>
                                    updateWidget(widget.id, (w) => ({
                                      ...w,
                                      query: { ...w.query, sparklineGranularity: g },
                                    }))
                                  }
                                  className={`py-1 text-[10px] font-medium capitalize rounded-md border ${
                                    active
                                      ? 'bg-indigo-600 text-white border-indigo-600'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                  }`}
                                >
                                  {g ? g.slice(0, 3) : 'Auto'}
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-medium text-slate-500 mb-1">
                          Compare Against
                        </label>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'previous_period', label: 'Prev Period' },
                              { id: 'yoy', label: 'YoY (-1y)' },
                              { id: 'vs_avg', label: 'vs Avg' },
                            ] as Array<{ id: KpiComparisonBasis; label: string }>
                          ).map((opt) => {
                            const active =
                              (widget.query.kpiComparisonBasis ?? 'previous_period') === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  updateWidget(widget.id, (w) => ({
                                    ...w,
                                    query: { ...w.query, kpiComparisonBasis: opt.id },
                                  }))
                                }
                                className={`py-1 text-[10px] font-semibold rounded-md border ${
                                  active
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {selectedDateOpt &&
                        (selectedDateOpt.fillPct < 75 ||
                          selectedDateOpt.subtype === 'attribute_date') && (
                          <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[10px] text-amber-800 dark:text-amber-200 leading-relaxed">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                            <span>
                              {selectedDateOpt.subtype === 'attribute_date'
                                ? `"${selectedDateOpt.col.label}" is tagged as an Attribute Date (e.g. birth date) — trend deltas may not represent recent performance.`
                                : `Only ${selectedDateOpt.fillPct}% of rows have "${selectedDateOpt.col.label}". Undated rows are excluded from the sparkline & % delta.`}
                            </span>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Local Categorical Conditions / WHERE Filters (supported on KPIs, Charts & Tables!) */}
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <Filter className="w-3 h-3 text-fuchsia-500" />
                  <span>
                    {widget.type === 'kpi' ? 'Category Condition (WHERE)' : 'Widget Local Filters'}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    // Pick best default categorical column (prefer status, then any category on primary/linked)
                    let chosenDs = primaryDataset;
                    let chosenCol =
                      primaryDataset.columns.find(
                        (c) => getEffectiveType(c) === 'category' && c.stats.categorySubtype === 'status'
                      ) ??
                      primaryDataset.columns.find((c) => getEffectiveType(c) === 'category');

                    if (!chosenCol) {
                      for (const ds of reachableDatasets) {
                        const found = ds.columns.find(
                          (c) => getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean'
                        );
                        if (found) {
                          chosenDs = ds;
                          chosenCol = found;
                          break;
                        }
                      }
                    }
                    if (!chosenCol) chosenCol = primaryDataset.columns[0];
                    const defaultVal = chosenCol.stats.topCategories?.[0]?.value;

                    const newRule: LocalFilterRule = {
                      id: makeId('lf'),
                      datasetId: chosenDs.id,
                      columnId: chosenCol.id,
                      operator: 'in',
                      values: defaultVal ? [defaultVal] : [],
                    };

                    updateWidget(widget.id, (w) => ({
                      ...w,
                      query: {
                        ...w.query,
                        localFilters: [...(w.query.localFilters ?? []), newRule],
                        ...(w.type === 'kpi' && !w.query.kpiDisplayMode
                          ? { kpiDisplayMode: 'value_and_share' as KpiDisplayMode }
                          : {}),
                      },
                    }));
                  }}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Rule</span>
                </button>
              </div>

              {(widget.query.localFilters ?? []).length === 0 ? (
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {widget.type === 'kpi'
                    ? 'Scope this KPI to a specific category (e.g. Status = Completed or Segment = Enterprise) to track filtered totals or % share.'
                    : 'Add local rules to scope this widget independently of the global filter bar (e.g. exclude Refunded orders).'}
                </p>
              ) : (
                <div className="space-y-2">
                  {(widget.query.localFilters ?? []).map((rule) => (
                    <LocalFilterRuleEditor
                      key={rule.id}
                      rule={rule}
                      primaryDatasetId={primaryDataset.id}
                      reachableDatasets={reachableDatasets}
                      onChange={(nextRule) =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          query: {
                            ...w.query,
                            localFilters: (w.query.localFilters ?? []).map((r) =>
                              r.id === rule.id ? nextRule : r
                            ),
                          },
                        }))
                      }
                      onRemove={() =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          query: {
                            ...w.query,
                            localFilters: (w.query.localFilters ?? []).filter((r) => r.id !== rule.id),
                          },
                        }))
                      }
                    />
                  ))}
                </div>
              )}

              {/* KPI Share-of-Total Display Mode when local rules exist */}
              {widget.type === 'kpi' && (widget.query.localFilters ?? []).length > 0 && (
                <div className="pt-1">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    KPI Calculation Mode
                  </label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'value_and_share', label: 'Val + %' },
                        { id: 'share_only', label: '% Share' },
                        { id: 'value', label: 'Val Only' },
                      ] as const
                    ).map((mode) => {
                      const active = (widget.query.kpiDisplayMode ?? 'value_and_share') === mode.id;
                      return (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() =>
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              query: { ...w.query, kpiDisplayMode: mode.id },
                            }))
                          }
                          className={`py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {mode.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            </>
            )}
          </>
        ) : (
          /* Style Tab */
          <>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Title
                </label>
                <button
                  type="button"
                  onClick={generateSmartTitle}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Auto-title</span>
                </button>
              </div>
              <input
                type="text"
                value={widget.title}
                onChange={(e) =>
                  updateWidget(widget.id, (w) => ({ ...w, title: e.target.value }))
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Subtitle
              </label>
              <input
                type="text"
                value={widget.style.subtitle ?? ''}
                onChange={(e) =>
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    style: { ...w.style, subtitle: e.target.value },
                  }))
                }
                placeholder="Optional helper text..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>

            {pages.length > 1 && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Dashboard Page
                </label>
                <select
                  value={currentWidgetPageId}
                  onChange={(e) => moveWidgetToPage(widget.id, e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* KPI Goal / Target & Threshold Colors */}
            {widget.type === 'kpi' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Target className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Goal / Target</span>
                  </label>
                  {widget.style.kpiTarget && (
                    <button
                      type="button"
                      onClick={() =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: { ...w.style, kpiTarget: undefined },
                        }))
                      }
                      className="text-[10px] font-medium text-slate-400 hover:text-rose-500"
                    >
                      Clear
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Target Value</label>
                    <input
                      type="number"
                      step="any"
                      placeholder={
                        widget.query.kpiDisplayMode === 'share_only' ? 'e.g. 15' : 'e.g. 750000'
                      }
                      value={widget.style.kpiTarget?.value ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        if (raw === '') {
                          updateWidget(widget.id, (w) => ({
                            ...w,
                            style: { ...w.style, kpiTarget: undefined },
                          }));
                          return;
                        }
                        const num = Number(raw);
                        if (!Number.isFinite(num)) return;
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: {
                            ...w.style,
                            kpiTarget: {
                              mode: w.style.kpiTarget?.mode ?? 'higher_is_better',
                              label: w.style.kpiTarget?.label,
                              value: num,
                            },
                          },
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Label</label>
                    <input
                      type="text"
                      placeholder="Goal"
                      value={widget.style.kpiTarget?.label ?? ''}
                      onChange={(e) =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: {
                            ...w.style,
                            kpiTarget: w.style.kpiTarget
                              ? { ...w.style.kpiTarget, label: e.target.value }
                              : undefined,
                          },
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                </div>

                {widget.style.kpiTarget && (
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'higher_is_better', label: 'Higher is better' },
                        { id: 'lower_is_better', label: 'Lower is better' },
                      ] as const
                    ).map((opt) => {
                      const active = (widget.style.kpiTarget?.mode ?? 'higher_is_better') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateWidget(widget.id, (w) => ({
                              ...w,
                              style: {
                                ...w.style,
                                kpiTarget: w.style.kpiTarget
                                  ? { ...w.style.kpiTarget, mode: opt.id }
                                  : undefined,
                              },
                            }))
                          }
                          className={`py-1.5 px-2 text-[10px] font-semibold rounded-lg border transition-colors ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                <p className="text-[10px] text-slate-400">
                  {widget.query.kpiDisplayMode === 'share_only'
                    ? 'For % Share KPIs, enter a percentage number (e.g. 15 for 15%).'
                    : 'Shows progress bar + On Track / At Risk / Below Goal badge.'}
                </p>
              </div>
            )}

            {widget.type === 'bar' && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Bar Style
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['vertical', 'horizontal', 'stacked'] as const).map((v) => (
                    <button
                      key={v}
                      onClick={() =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: { ...w.style, variant: v },
                        }))
                      }
                      className={`py-1.5 text-xs font-medium capitalize rounded-lg border ${
                        (widget.style.variant ?? 'vertical') === v
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {widget.type === 'pie' && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                  Pie Style
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'donut' as const, label: 'Donut Ring' },
                    { id: 'vertical' as const, label: 'Full Pie' },
                  ].map((v) => (
                    <button
                      key={v.id}
                      onClick={() =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: { ...w.style, variant: v.id },
                        }))
                      }
                      className={`py-1.5 text-xs font-medium rounded-lg border ${
                        (widget.style.variant ?? 'donut') === v.id
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {widget.type === 'map' && (
              <MapStyleSettings
                widget={widget}
                updateMapStyle={(patch) =>
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    style: {
                      ...w.style,
                      map: { ...w.style.map, ...patch },
                    },
                  }))
                }
                updatePalette={(paletteKey) =>
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    style: { ...w.style, palette: paletteKey },
                  }))
                }
              />
            )}

            {/* Reference Lines & Target Bands (Bar, Line, Area, Combo, Scatter, Waterfall, Boxplot) */}
            {(widget.type === 'bar' ||
              widget.type === 'line' ||
              widget.type === 'area' ||
              widget.type === 'combo' ||
              widget.type === 'scatter' ||
              widget.type === 'waterfall' ||
              widget.type === 'boxplot') && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Ruler className="w-3.5 h-3.5 text-amber-500" />
                    <span>Reference Lines</span>
                  </label>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { mode: 'avg', label: '+ Avg', color: '#f59e0b' },
                        { mode: 'median', label: '+ Med', color: '#8b5cf6' },
                        { mode: 'constant', label: '+ Target', color: '#10b981' },
                      ] as const
                    ).map((btn) => (
                      <button
                        key={btn.mode}
                        type="button"
                        onClick={() => {
                          const newRef: ReferenceLineConfig = {
                            id: makeId('ref'),
                            mode: btn.mode,
                            label:
                              btn.mode === 'avg'
                                ? 'Avg'
                                : btn.mode === 'median'
                                  ? 'Median'
                                  : 'Target',
                            color: btn.color,
                            ...(btn.mode === 'constant' ? { value: 0 } : {}),
                            ...(widget.type === 'scatter' ? { axis: 'y' } : {}),
                          };
                          updateWidget(widget.id, (w) => ({
                            ...w,
                            style: {
                              ...w.style,
                              referenceLines: [...(w.style.referenceLines ?? []), newRef],
                            },
                          }));
                        }}
                        className="px-1.5 py-0.5 text-[10px] font-semibold rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300"
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                </div>

                {(widget.style.referenceLines ?? []).length === 0 ? (
                  <p className="text-[10px] text-slate-400 leading-relaxed">
                    Add dashed Average, Median, or fixed Target lines (with optional shaded target band).
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(widget.style.referenceLines ?? []).map((ref) => {
                      const patchRef = (patch: Partial<ReferenceLineConfig>) =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: {
                            ...w.style,
                            referenceLines: (w.style.referenceLines ?? []).map((r) =>
                              r.id === ref.id ? { ...r, ...patch } : r
                            ),
                          },
                        }));
                      return (
                        <div
                          key={ref.id}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2"
                        >
                          <div className="flex items-center gap-1.5">
                            <select
                              value={ref.mode}
                              onChange={(e) => {
                                const mode = e.target.value as ReferenceLineMode;
                                patchRef({
                                  mode,
                                  label:
                                    mode === 'avg'
                                      ? 'Avg'
                                      : mode === 'median'
                                        ? 'Median'
                                        : 'Target',
                                  ...(mode === 'constant' && ref.value === undefined
                                    ? { value: 0 }
                                    : {}),
                                });
                              }}
                              className="w-24 px-1.5 py-1 text-[11px] font-medium rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            >
                              <option value="avg">Average</option>
                              <option value="median">Median</option>
                              <option value="constant">Constant</option>
                            </select>
                            <input
                              type="text"
                              value={ref.label ?? ''}
                              onChange={(e) => patchRef({ label: e.target.value })}
                              placeholder="Label"
                              className="flex-1 min-w-0 px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateWidget(widget.id, (w) => ({
                                  ...w,
                                  style: {
                                    ...w.style,
                                    referenceLines: (w.style.referenceLines ?? []).filter(
                                      (r) => r.id !== ref.id
                                    ),
                                  },
                                }))
                              }
                              title="Remove reference line"
                              className="p-1 text-slate-400 hover:text-rose-500 shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>

                          {ref.mode === 'constant' && (
                            <div className="grid grid-cols-2 gap-1.5">
                              <div>
                                <label className="block text-[9px] text-slate-400 mb-0.5">
                                  Value
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  value={ref.value ?? 0}
                                  onChange={(e) => {
                                    const num = Number(e.target.value);
                                    if (Number.isFinite(num)) patchRef({ value: num });
                                  }}
                                  className="w-full px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                              </div>
                              <div>
                                <label className="block text-[9px] text-slate-400 mb-0.5">
                                  Band Max (opt.)
                                </label>
                                <input
                                  type="number"
                                  step="any"
                                  placeholder="Upper bound"
                                  value={ref.bandMax ?? ''}
                                  onChange={(e) => {
                                    if (e.target.value === '') {
                                      patchRef({ bandMax: undefined });
                                      return;
                                    }
                                    const num = Number(e.target.value);
                                    if (Number.isFinite(num)) patchRef({ bandMax: num });
                                  }}
                                  className="w-full px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                                />
                              </div>
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              {['#f59e0b', '#10b981', '#ef4444', '#6366f1'].map((sw) => (
                                <button
                                  key={sw}
                                  type="button"
                                  onClick={() => patchRef({ color: sw })}
                                  title={`Use color ${sw}`}
                                  className={`w-4 h-4 rounded-full border-2 transition-transform ${
                                    (ref.color ?? '#f59e0b') === sw
                                      ? 'border-slate-900 dark:border-white scale-110'
                                      : 'border-transparent opacity-75 hover:opacity-100'
                                  }`}
                                  style={{ backgroundColor: sw }}
                                />
                              ))}
                            </div>
                            {widget.type === 'scatter' && (
                              <div className="flex items-center gap-1">
                                {(['y', 'x'] as const).map((ax) => (
                                  <button
                                    key={ax}
                                    type="button"
                                    onClick={() => patchRef({ axis: ax })}
                                    className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                                      (ref.axis ?? 'y') === ax
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-500'
                                    }`}
                                  >
                                    {ax}-axis
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {(widget.style.referenceLines ?? []).some((r) => r.mode === 'constant') && (
                      <p className="text-[9px] text-slate-400">
                        Leave Band Max blank for a line, or set an upper bound for a shaded target zone.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {widget.type !== 'table' && widget.type !== 'map' && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  Color Palette
                </label>
                <div className="space-y-1.5">
                  {Object.entries(CHART_PALETTES).map(([key, pal]) => {
                    const active = (widget.style.palette ?? 'indigo') === key;
                    return (
                      <button
                        key={key}
                        onClick={() =>
                          updateWidget(widget.id, (w) => ({
                            ...w,
                            style: { ...w.style, palette: key },
                          }))
                        }
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                          active
                            ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/10 font-semibold'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <span>{pal.label}</span>
                        <span className="flex items-center gap-1">
                          {pal.colors.slice(0, 5).map((c) => (
                            <span
                              key={c}
                              className="w-3 h-3 rounded-full"
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {widget.type === 'waterfall' && (
              <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <span>Show Final Total Bar</span>
                <input
                  type="checkbox"
                  checked={widget.style.showWaterfallTotal ?? true}
                  onChange={(e) =>
                    updateWidget(widget.id, (w) => ({
                      ...w,
                      style: { ...w.style, showWaterfallTotal: e.target.checked },
                    }))
                  }
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
              </label>
            )}

            {widget.type !== 'kpi' && widget.type !== 'table' && widget.type !== 'pivot' && widget.type !== 'map' && widget.type !== 'boxplot' && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Show Legend</span>
                  <input
                    type="checkbox"
                    checked={widget.style.showLegend ?? widget.type === 'pie'}
                    onChange={(e) =>
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        style: { ...w.style, showLegend: e.target.checked },
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Show Data Labels</span>
                  <input
                    type="checkbox"
                    checked={Boolean(widget.style.showValues)}
                    onChange={(e) =>
                      updateWidget(widget.id, (w) => ({
                        ...w,
                        style: { ...w.style, showValues: e.target.checked },
                      }))
                    }
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>

                {(widget.type === 'line' || widget.type === 'area') && (
                  <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <span>Smooth Curves</span>
                    <input
                      type="checkbox"
                      checked={widget.style.smooth ?? true}
                      onChange={(e) =>
                        updateWidget(widget.id, (w) => ({
                          ...w,
                          style: { ...w.style, smooth: e.target.checked },
                        }))
                      }
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                  </label>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
