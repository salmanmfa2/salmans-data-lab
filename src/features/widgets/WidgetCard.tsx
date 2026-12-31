import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  Copy,
  CornerLeftUp,
  Download,
  Filter,
  GripVertical,
  Link2,
  Rows3,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type {
  DateRangeValue,
  DimensionBinding,
  LocalFilterRule,
  NumberRangeValue,
  WidgetConfig,
  WidgetQueryResult,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { engineClient, isRequestCancelled } from '@/engine/worker/engineClient';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { WidgetErrorBoundary } from '@/components/ui/WidgetErrorBoundary';
import { KpiWidget } from '@/features/widgets/KpiWidget';
import { ChartWidget, type ChartWidgetHandle } from '@/features/widgets/ChartWidget';
import { BoxplotWidget } from '@/features/widgets/BoxplotWidget';
import { TableWidget } from '@/features/widgets/TableWidget';
import { PivotWidget } from '@/features/widgets/PivotWidget';
import { ScatterWidget } from '@/features/widgets/ScatterWidget';
import { TextWidget } from '@/features/widgets/TextWidget';
import type { MapWidgetHandle } from '@/features/widgets/MapWidget';

const LazyMapWidget = lazy(() =>
  import('@/features/widgets/MapWidget').then((m) => ({ default: m.MapWidget }))
);

interface WidgetCardProps {
  widget: WidgetConfig;
  selected: boolean;
  presentMode: boolean;
  onSelect: () => void;
  onDrillThrough?: (extraFilters?: LocalFilterRule[], label?: string) => void;
}

export function WidgetCard({
  widget,
  selected,
  presentMode,
  onSelect,
  onDrillThrough,
}: WidgetCardProps) {
  const {
    activeProject,
    theme,
    engineRevision,
    updateWidget,
    duplicateWidget,
    removeWidget,
    toggleCrossFilter,
    clearAllFilters,
    exportWidgetTableCsv,
  } = useWorkspaceStore();

  const chartHandleRef = useRef<ChartWidgetHandle>(null);
  const mapHandleRef = useRef<MapWidgetHandle>(null);

  const [result, setResult] = useState<WidgetQueryResult | null>(null);
  const [tableSearch, setTableSearch] = useState('');
  const [sortColumnId, setSortColumnId] = useState<string | undefined>(undefined);
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(0);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(widget.title);
  const [drillPath, setDrillPath] = useState<
    Array<{ dimension: DimensionBinding; label: string; value: string }>
  >([]);

  const relationships = activeProject?.relationships ?? [];
  const filters = activeProject?.filters ?? [];
  const datasets = activeProject?.datasets ?? [];

  const activeLocalFilters = (widget.query.localFilters ?? []).filter(
    (r) => r.values && r.values.length > 0
  );

  const hierarchyKey = JSON.stringify(widget.query.drillHierarchy ?? []);
  useEffect(() => {
    setDrillPath([]);
  }, [
    widget.datasetId,
    widget.query.dimension?.datasetId,
    widget.query.dimension?.columnId,
    hierarchyKey,
  ]);

  const hierarchyLevels = useMemo<DimensionBinding[]>(() => {
    if (!widget.query.dimension) return [];
    return [widget.query.dimension, ...(widget.query.drillHierarchy ?? [])];
  }, [widget.query.dimension, widget.query.drillHierarchy]);

  const supportsHierarchy =
    widget.type === 'bar' ||
    widget.type === 'pie' ||
    widget.type === 'combo' ||
    widget.type === 'treemap' ||
    widget.type === 'waterfall' ||
    widget.type === 'boxplot';
  const hasHierarchy = supportsHierarchy && hierarchyLevels.length > 1;
  const activeLevelIdx = hasHierarchy ? Math.min(drillPath.length, hierarchyLevels.length - 1) : 0;
  const activeLevelDim = hasHierarchy ? hierarchyLevels[activeLevelIdx] : widget.query.dimension;
  const canDrillDeeper = hasHierarchy && drillPath.length < hierarchyLevels.length - 1;

  const effectiveWidget = useMemo<WidgetConfig>(() => {
    if (!hasHierarchy || drillPath.length === 0 || !activeLevelDim) return widget;
    const drillLocalRules: LocalFilterRule[] = drillPath.map((step, idx) => ({
      id: `__drill_${idx}`,
      datasetId: step.dimension.datasetId,
      columnId: step.dimension.columnId,
      operator: 'in',
      values: [step.value],
    }));
    return {
      ...widget,
      query: {
        ...widget.query,
        dimension: activeLevelDim,
        localFilters: [...(widget.query.localFilters ?? []), ...drillLocalRules],
      },
    };
  }, [widget, hasHierarchy, drillPath, activeLevelDim]);

  const isCrossDataset =
    Boolean(widget.query.dimension && widget.query.dimension.datasetId !== widget.datasetId) ||
    Boolean(widget.query.breakdown && widget.query.breakdown.datasetId !== widget.datasetId) ||
    Boolean(widget.query.sparklineDate && widget.query.sparklineDate.datasetId !== widget.datasetId) ||
    Boolean((widget.query.drillHierarchy ?? []).some((d) => d.datasetId !== widget.datasetId)) ||
    widget.query.metrics.some((m) => m.datasetId !== widget.datasetId) ||
    activeLocalFilters.some((lf) => lf.datasetId !== widget.datasetId);

  const localFilterSummary = activeLocalFilters.map((lf) => {
    const ds = datasets.find((d) => d.id === lf.datasetId);
    const col = ds?.columns.find((c) => c.id === lf.columnId);
    const op = lf.operator === 'not_in' ? '≠' : '=';
    const valStr =
      lf.values.length === 1 ? lf.values[0] : `${lf.values[0]} +${lf.values.length - 1}`;
    return `${col?.label ?? lf.columnId} ${op} ${valStr}`;
  });

  useEffect(() => {
    setPage(0);
  }, [tableSearch, sortColumnId, sortDirection, widget.datasetId]);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(
      () => {
        engineClient
          .request(
            {
              type: 'RUN_WIDGET_QUERY',
              widget: effectiveWidget,
              relationships,
              filters,
              tableParams:
                widget.type === 'table'
                  ? {
                      search: tableSearch,
                      sortColumnId,
                      sortDirection,
                      page,
                      pageSize: 25,
                    }
                  : undefined,
            },
            { channel: `widget:${widget.id}` }
          )
          .then((res) => {
            if (!cancelled) setResult(res);
          })
          .catch((err) => {
            if (!isRequestCancelled(err)) {
              console.error('Widget query error:', err);
            }
          });
      },
      widget.type === 'table' && tableSearch ? 150 : 0
    );

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    effectiveWidget,
    widget.id,
    widget.type,
    relationships,
    filters,
    engineRevision,
    tableSearch,
    sortColumnId,
    sortDirection,
    page,
  ]);

  const handleToggleSort = (colId: string) => {
    if (sortColumnId === colId) {
      setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumnId(colId);
      setSortDirection('asc');
    }
  };

  const isChart =
    widget.type === 'bar' ||
    widget.type === 'line' ||
    widget.type === 'area' ||
    widget.type === 'pie' ||
    widget.type === 'combo' ||
    widget.type === 'treemap' ||
    widget.type === 'waterfall';
  const canExportPng = isChart || widget.type === 'map' || widget.type === 'boxplot';

  const dimBinding = activeLevelDim;
  const dimSchema = dimBinding
    ? datasets
        .find((d) => d.id === dimBinding.datasetId)
        ?.columns.find((c) => c.id === dimBinding.columnId)
    : undefined;
  const canCrossFilter =
    supportsHierarchy &&
    !dimBinding?.binning?.enabled &&
    Boolean(
      dimBinding &&
        (canDrillDeeper ||
          (dimSchema &&
            (getEffectiveType(dimSchema) === 'category' || getEffectiveType(dimSchema) === 'boolean')))
    );

  const handleCategoryInteract = (category: string) => {
    if (!dimBinding) return;
    if (canDrillDeeper) {
      setDrillPath((prev) => [
        ...prev,
        {
          dimension: dimBinding,
          label: dimSchema?.label ?? dimBinding.columnId,
          value: category,
        },
      ]);
      return;
    }
    toggleCrossFilter(dimBinding.datasetId, dimBinding.columnId, category);
  };

  const getDimLabel = (d: DimensionBinding) =>
    datasets
      .find((ds) => ds.id === d.datasetId)
      ?.columns.find((c) => c.id === d.columnId)?.label ?? d.columnId;

  const hasActiveGlobalFilters = filters.some((f) => {
    if (f.type === 'category_multi') return Array.isArray(f.value) && f.value.length > 0;
    if (f.type === 'date_range') {
      const v = f.value as DateRangeValue;
      return Boolean(v?.start || v?.end);
    }
    const v = f.value as NumberRangeValue;
    return v?.min != null || v?.max != null;
  });

  const commitInlineTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== widget.title) {
      updateWidget(widget.id, (w) => ({ ...w, title: trimmed }));
    }
    setEditingTitle(false);
  };

  return (
    <div
      onClick={(e) => {
        if (!presentMode) {
          e.stopPropagation();
          onSelect();
        }
      }}
      className={`group h-full w-full rounded-2xl border bg-white dark:bg-[#131924] flex flex-col overflow-hidden transition-shadow ${
        selected && !presentMode
          ? 'border-indigo-500 ring-2 ring-indigo-500/20 shadow-md'
          : 'border-slate-200/90 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 shadow-sm'
      }`}
    >
      {/* Card Header */}
      <div className="px-3.5 pt-3 pb-1.5 flex items-start justify-between gap-2 shrink-0">
        <div className="flex items-start gap-1.5 min-w-0">
          {!presentMode && (
            <div
              className="widget-drag-handle mt-0.5 cursor-grab active:cursor-grabbing text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-slate-400 shrink-0"
              title="Drag to move widget"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              {editingTitle && !presentMode ? (
                <input
                  type="text"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={commitInlineTitle}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitInlineTitle();
                    else if (e.key === 'Escape') {
                      setTitleDraft(widget.title);
                      setEditingTitle(false);
                    }
                  }}
                  className="px-1.5 py-0.5 text-[13px] font-semibold rounded border border-indigo-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none w-44"
                  autoFocus
                />
              ) : (
                <h3
                  onDoubleClick={(e) => {
                    if (presentMode) return;
                    e.stopPropagation();
                    setTitleDraft(widget.title);
                    setEditingTitle(true);
                  }}
                  title={presentMode ? widget.title : `${widget.title} (double-click to rename)`}
                  className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate cursor-text"
                >
                  {widget.title}
                </h3>
              )}
              {isCrossDataset && (
                <span
                  title="Cross-dataset query powered by table relationships"
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-[10px] font-medium shrink-0"
                >
                  <Link2 className="w-2.5 h-2.5" />
                  <span>Linked</span>
                </span>
              )}
              {localFilterSummary.length > 0 && (
                <span
                  title={`Local filter: ${localFilterSummary.join(' AND ')}`}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 text-[10px] font-medium max-w-[170px] truncate shrink-0"
                >
                  <Filter className="w-2.5 h-2.5 shrink-0" />
                  <span className="truncate">{localFilterSummary[0]}</span>
                  {localFilterSummary.length > 1 && <span>+{localFilterSummary.length - 1}</span>}
                </span>
              )}
            </div>
            {widget.style.subtitle &&
              widget.type !== 'pivot' &&
              !localFilterSummary.includes(widget.style.subtitle) && (
                <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {widget.style.subtitle}
                </p>
              )}
          </div>
        </div>

        {/* Actions */}
        <div
          className={`flex items-center gap-0.5 shrink-0 transition-opacity ${
            selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {onDrillThrough && widget.type !== 'table' && widget.type !== 'text' && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (drillPath.length > 0) {
                  const extra = drillPath.map((step, idx) => ({
                    id: `drill_h_${idx}`,
                    datasetId: step.dimension.datasetId,
                    columnId: step.dimension.columnId,
                    operator: 'in' as const,
                    values: [step.value],
                  }));
                  onDrillThrough(extra, drillPath.map((s) => s.value).join(' › '));
                } else {
                  onDrillThrough();
                }
              }}
              title="Inspect underlying rows (drill-through)"
              className="p-1 rounded-md text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10"
            >
              <Rows3 className="w-3.5 h-3.5" />
            </button>
          )}
          {canExportPng && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                if (widget.type === 'map') {
                  mapHandleRef.current?.exportPng(widget.title);
                } else {
                  chartHandleRef.current?.exportPng(widget.title);
                }
              }}
              title="Download PNG"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          {!presentMode && (
            <>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect();
                }}
                title="Configure widget"
                className="p-1 rounded-md text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-500/10"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  duplicateWidget(widget.id);
                }}
                title="Duplicate widget"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  removeWidget(widget.id);
                }}
                title="Delete widget"
                className="p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Interactive Drill-Down Hierarchy Breadcrumb Bar */}
      {hasHierarchy && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="px-3.5 pb-1 flex items-center justify-between gap-2 text-[10px] shrink-0"
        >
          <div className="flex items-center gap-1 min-w-0 flex-wrap">
            {drillPath.length === 0 ? (
              <span className="text-slate-400 dark:text-slate-500 truncate">
                Drill: {hierarchyLevels.map(getDimLabel).join(' › ')} (click to drill)
              </span>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setDrillPath([])}
                  className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                >
                  All
                </button>
                {drillPath.map((step, idx) => (
                  <span key={`${step.dimension.columnId}_${idx}`} className="inline-flex items-center gap-1 min-w-0">
                    <ChevronRight className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0" />
                    <button
                      type="button"
                      onClick={() => setDrillPath((prev) => prev.slice(0, idx + 1))}
                      className={`truncate max-w-[110px] ${
                        idx === drillPath.length - 1
                          ? 'font-semibold text-slate-800 dark:text-slate-100'
                          : 'font-medium text-indigo-600 dark:text-indigo-400 hover:underline'
                      }`}
                    >
                      {step.value}
                    </button>
                  </span>
                ))}
                {canDrillDeeper && (
                  <span className="inline-flex items-center gap-1 text-slate-400 shrink-0">
                    <ChevronRight className="w-3 h-3 text-slate-300 dark:text-slate-600" />
                    <span>{getDimLabel(hierarchyLevels[activeLevelIdx])}</span>
                  </span>
                )}
              </>
            )}
          </div>
          {drillPath.length > 0 && (
            <button
              type="button"
              onClick={() => setDrillPath((prev) => prev.slice(0, -1))}
              title="Step up one level"
              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-300 font-semibold shrink-0"
            >
              <CornerLeftUp className="w-2.5 h-2.5" />
              <span>Up</span>
            </button>
          )}
        </div>
      )}

      {/* Card Body wrapped in per-widget Error Boundary */}
      <div className="flex-1 min-h-0 overflow-hidden">
        <WidgetErrorBoundary widgetTitle={widget.title}>
        {!result ? (
          <div className="h-full flex items-center justify-center">
            <div className="w-5 h-5 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
          </div>
        ) : result.kind === 'kpi' ? (
          <KpiWidget
            result={result}
            paletteName={widget.style.palette}
            kpiTarget={widget.style.kpiTarget}
          />
        ) : result.kind === 'text' ? (
          <TextWidget
            widget={widget}
            presentMode={presentMode}
            onSaveContent={(textContent) =>
              updateWidget(widget.id, (w) => ({
                ...w,
                style: { ...w.style, textContent },
              }))
            }
          />
        ) : result.kind === 'scatter' ? (
          <div className="h-full px-2 pb-2">
            <ScatterWidget widget={widget} result={result} theme={theme} />
          </div>
        ) : result.kind === 'boxplot' ? (
          <div className="h-full px-2 pb-2">
            <BoxplotWidget
              ref={chartHandleRef}
              widget={effectiveWidget}
              result={result}
              theme={theme}
              canCrossFilter={canCrossFilter}
              onCategoryClick={canCrossFilter && dimBinding ? handleCategoryInteract : undefined}
              hasActiveGlobalFilters={hasActiveGlobalFilters}
              onResetFilters={clearAllFilters}
            />
          </div>
        ) : result.kind === 'map' ? (
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-400">
                <div className="w-4 h-4 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
                <span>Loading map…</span>
              </div>
            }
          >
            <LazyMapWidget
              ref={mapHandleRef}
              widget={widget}
              result={result}
              theme={theme}
              selected={selected}
              presentMode={presentMode}
              onCrossFilter={(dsId, colId, val) => toggleCrossFilter(dsId, colId, val)}
              onSaveViewport={(center, zoom) =>
                updateWidget(widget.id, (w) => ({
                  ...w,
                  style: {
                    ...w.style,
                    map: {
                      ...w.style.map,
                      fitBounds: false,
                      savedCenter: center,
                      savedZoom: zoom,
                    },
                  },
                }))
              }
            />
          </Suspense>
        ) : result.kind === 'pivot' ? (
          <PivotWidget
            result={result}
            onCellClick={
              onDrillThrough && widget.query.dimension && widget.query.breakdown
                ? (rowKey, colKey) =>
                    onDrillThrough(
                      [
                        {
                          id: 'drill_r',
                          datasetId: widget.query.dimension!.datasetId,
                          columnId: widget.query.dimension!.columnId,
                          operator: 'in',
                          values: [rowKey],
                        },
                        {
                          id: 'drill_c',
                          datasetId: widget.query.breakdown!.datasetId,
                          columnId: widget.query.breakdown!.columnId,
                          operator: 'in',
                          values: [colKey],
                        },
                      ],
                      `${rowKey} × ${colKey}`
                    )
                : undefined
            }
          />
        ) : result.kind === 'chart' ? (
          <div className="h-full px-2 pb-2">
            <ChartWidget
              ref={chartHandleRef}
              widget={effectiveWidget}
              result={result}
              theme={theme}
              canCrossFilter={canCrossFilter}
              onCategoryClick={canCrossFilter && dimBinding ? handleCategoryInteract : undefined}
              hasActiveGlobalFilters={hasActiveGlobalFilters}
              onResetFilters={clearAllFilters}
            />
          </div>
        ) : (
          <TableWidget
            result={result}
            search={tableSearch}
            onSearchChange={setTableSearch}
            sortColumnId={sortColumnId}
            sortDirection={sortDirection}
            onToggleSort={handleToggleSort}
            onPageChange={setPage}
            onExportCsv={() => exportWidgetTableCsv(widget, tableSearch)}
          />
        )}
        </WidgetErrorBoundary>
      </div>
    </div>
  );
}
