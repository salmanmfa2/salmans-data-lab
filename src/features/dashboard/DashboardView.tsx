import React, { useEffect, useRef, useState } from 'react';
import GridLayout, { type Layout } from 'react-grid-layout';
import {
  Activity,
  BarChart2,
  BarChart3,
  BarChartBig,
  FileText,
  Grid3X3,
  Hash,
  Layers,
  LayoutGrid,
  Lightbulb,
  LineChart,
  MapPin,
  PieChart,
  Plus,
  ScatterChart,
  Sparkles,
  Table2,
  TrendingUp,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type {
  DateRangeValue,
  LocalFilterRule,
  NumberRangeValue,
  WidgetConfig,
  WidgetType,
} from '@/types/schema';
import {
  getProjectPages,
  getWidgetPageId,
  useWorkspaceStore,
} from '@/store/useWorkspaceStore';
import { FilterBar } from '@/features/dashboard/FilterBar';
import { InsightsStrip } from '@/features/dashboard/InsightsStrip';
import { DrillThroughDrawer } from '@/features/dashboard/DrillThroughDrawer';
import { WidgetCard } from '@/features/widgets/WidgetCard';
import { WidgetInspector } from '@/features/inspector/WidgetInspector';
import { CategoryKpiBuilderModal } from '@/features/dashboard/CategoryKpiBuilderModal';

const QUICK_ADD_WIDGETS: Array<{
  type: WidgetType;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { type: 'kpi', label: 'KPI Card', icon: Hash },
  { type: 'bar', label: 'Bar', icon: BarChart3 },
  { type: 'line', label: 'Line', icon: LineChart },
  { type: 'area', label: 'Area', icon: Activity },
  { type: 'pie', label: 'Donut', icon: PieChart },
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

export function DashboardView() {
  const {
    activeProject,
    activePageId,
    showInsights,
    presentMode,
    selectedWidgetId,
    selectWidget,
    setActivePage,
    addPage,
    renamePage,
    deletePage,
    toggleInsights,
    addWidget,
    duplicateWidget,
    removeWidget,
    updateWidgetLayouts,
    runAutoDashboard,
    setActiveView,
  } = useWorkspaceStore();

  const canvasRef = useRef<HTMLDivElement>(null);
  const [canvasWidth, setCanvasWidth] = useState(1100);
  const [showCategoryKpiModal, setShowCategoryKpiModal] = useState(false);
  const [editingPageId, setEditingPageId] = useState<string | null>(null);
  const [pageDraftName, setPageDraftName] = useState('');
  const [drillTarget, setDrillTarget] = useState<{
    widget: WidgetConfig;
    extraFilters?: LocalFilterRule[];
    label?: string;
  } | null>(null);

  // Canvas keyboard shortcuts: Delete selected widget, Ctrl+D duplicate, Escape deselect
  useEffect(() => {
    if (presentMode || !selectedWidgetId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        removeWidget(selectedWidgetId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        duplicateWidget(selectedWidgetId);
      } else if (e.key === 'Escape') {
        selectWidget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [presentMode, selectedWidgetId, removeWidget, duplicateWidget, selectWidget]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.clientWidth - 32));
      setCanvasWidth(next);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const datasets = activeProject?.datasets ?? [];
  const pages = getProjectPages(activeProject);
  const currentPage = pages.find((p) => p.id === activePageId) ?? pages[0];
  const allWidgets = activeProject?.widgets ?? [];
  const pageWidgets = allWidgets.filter((w) => getWidgetPageId(w, pages) === currentPage.id);
  const selectedWidget = pageWidgets.find((w) => w.id === selectedWidgetId) ?? null;

  const gridLayouts: Layout[] = pageWidgets.map((w) => ({
    i: w.id,
    x: w.layout.x,
    y: w.layout.y,
    w: w.layout.w,
    h: w.layout.h,
    minW: w.type === 'kpi' || w.type === 'text' ? 2 : w.type === 'map' ? 4 : 3,
    minH: w.type === 'kpi' || w.type === 'text' ? 2 : 4,
  }));

  const activeFilterSummary = (activeProject?.filters ?? [])
    .map((f) => {
      if (f.type === 'category_multi') {
        const vals = (f.value as string[]) ?? [];
        return vals.length > 0 ? `${f.label}: ${vals.join(', ')}` : null;
      }
      if (f.type === 'date_range') {
        const v = f.value as DateRangeValue;
        return v?.start || v?.end ? `${f.label}: ${v.start ?? '…'} → ${v.end ?? '…'}` : null;
      }
      const v = f.value as NumberRangeValue;
      return v?.min != null || v?.max != null ? `${f.label}: ${v.min ?? '…'}–${v.max ?? '…'}` : null;
    })
    .filter((s): s is string => Boolean(s));

  const commitPageRename = () => {
    if (editingPageId && pageDraftName.trim()) {
      renamePage(editingPageId, pageDraftName.trim());
    }
    setEditingPageId(null);
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-50/70 dark:bg-[#0b0f17] print:bg-white">
        {/* Multi-Page Dashboard Tabs */}
        {datasets.length > 0 && (
          <div className="no-print px-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0d121b] flex items-center gap-1 overflow-x-auto shrink-0">
            {pages.map((p) => {
              const active = p.id === currentPage.id;
              const count = allWidgets.filter((w) => getWidgetPageId(w, pages) === p.id).length;
              return (
                <div
                  key={p.id}
                  onClick={() => setActivePage(p.id)}
                  onDoubleClick={() => {
                    if (presentMode) return;
                    setEditingPageId(p.id);
                    setPageDraftName(p.name);
                  }}
                  title={presentMode ? p.name : `${p.name} (double-click to rename)`}
                  className={`group flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 cursor-pointer whitespace-nowrap transition-colors ${
                    active
                      ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400 bg-white dark:bg-[#10151f]'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {editingPageId === p.id ? (
                    <input
                      type="text"
                      value={pageDraftName}
                      onChange={(e) => setPageDraftName(e.target.value)}
                      onBlur={commitPageRename}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitPageRename();
                        else if (e.key === 'Escape') setEditingPageId(null);
                      }}
                      className="w-28 px-1.5 py-0.5 text-xs rounded border border-indigo-400 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none"
                      autoFocus
                    />
                  ) : (
                    <span>{p.name}</span>
                  )}
                  <span className="px-1.5 py-0.5 rounded-full bg-slate-200/70 dark:bg-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                    {count}
                  </span>
                  {!presentMode && pages.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        deletePage(p.id);
                      }}
                      title={`Delete "${p.name}" page`}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-slate-400 hover:text-rose-500 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {!presentMode && (
              <button
                type="button"
                onClick={() => addPage()}
                className="ml-1 inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-300 hover:bg-white/70 dark:hover:bg-slate-800/70 transition-colors shrink-0"
              >
                <Plus className="w-3 h-3" />
                <span>Add Page</span>
              </button>
            )}
          </div>
        )}

        {/* Edit Toolbar: Quick Widget Add */}
        {!presentMode && datasets.length > 0 && (
          <div className="no-print px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mr-1">
                Add Widget:
              </span>
              {QUICK_ADD_WIDGETS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.type}
                    onClick={() => addWidget(item.type)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#141b27] text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                  >
                    <Icon className="w-3.5 h-3.5 text-indigo-500" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
              <button
                onClick={() => setShowCategoryKpiModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-fuchsia-300/70 dark:border-fuchsia-500/35 bg-fuchsia-50/70 dark:bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300 hover:bg-fuchsia-100/80 dark:hover:bg-fuchsia-500/20 transition-colors"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>KPIs by Category</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={toggleInsights}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                  showInsights
                    ? 'border-amber-400/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Insights</span>
              </button>

              <button
                onClick={() => runAutoDashboard('replace')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 hover:bg-indigo-500/20 transition-colors"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>Auto-Generate Layout</span>
              </button>
            </div>
          </div>
        )}

        {/* Global Dashboard Filter Bar */}
        <div className="no-print">
          <FilterBar />
        </div>

        {/* Scrollable 12-Col Grid Canvas */}
        <div
          ref={canvasRef}
          onClick={() => selectWidget(null)}
          className="dashboard-print-area flex-1 overflow-y-auto overflow-x-hidden p-4 print:p-0 print:overflow-visible"
        >
          {/* Print-Only Executive Report Header */}
          <div className="hidden print:block mb-4 pb-3 border-b border-slate-300">
            <div className="flex items-baseline justify-between gap-4">
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  {activeProject?.name ?? "Salman's Data Lab Report"}
                </h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Page: <strong>{currentPage.name}</strong>
                  {activeFilterSummary.length > 0 && ` · Filters: ${activeFilterSummary.join(' | ')}`}
                </p>
              </div>
              <span className="text-[11px] text-slate-400">
                Printed {new Date().toLocaleDateString()}
              </span>
            </div>
          </div>

          {datasets.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <div className="max-w-md text-center p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924]">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center mx-auto mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  No data loaded yet
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                  Upload a CSV, Excel, or JSON file in Data View and confirm column types in the setup wizard before building your dashboard.
                </p>
                <button
                  onClick={() => setActiveView('data')}
                  className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-500"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Go to Data View</span>
                </button>
              </div>
            </div>
          ) : pageWidgets.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <div className="max-w-md text-center p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131924]">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center mx-auto mb-3">
                  <Sparkles className="w-6 h-6" />
                </div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  &ldquo;{currentPage.name}&rdquo; is ready
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                  Add individual KPIs, charts, and tables from the bar above — or auto-generate a layout for this page.
                </p>
                <button
                  onClick={() => runAutoDashboard('replace')}
                  className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-500"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Auto-Generate This Page</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {showInsights && <InsightsStrip />}
              <GridLayout
                className="layout"
                layout={gridLayouts}
                cols={12}
                rowHeight={56}
                width={canvasWidth}
                margin={[14, 14]}
                containerPadding={[0, 0]}
                isDraggable={!presentMode}
                isResizable={!presentMode}
                draggableHandle=".widget-drag-handle"
                onDragStop={(layout) => updateWidgetLayouts(layout)}
                onResizeStop={(layout) => updateWidgetLayouts(layout)}
              >
                {pageWidgets.map((widget) => (
                  <div key={widget.id}>
                    <WidgetCard
                      widget={widget}
                      selected={selectedWidgetId === widget.id}
                      presentMode={presentMode}
                      onSelect={() => selectWidget(widget.id)}
                      onDrillThrough={(extraFilters, label) =>
                        setDrillTarget({ widget, extraFilters, label })
                      }
                    />
                  </div>
                ))}
              </GridLayout>
            </>
          )}
        </div>
      </div>

      {/* Right Widget Inspector */}
      {!presentMode && selectedWidget && (
        <div className="no-print flex h-full">
          <WidgetInspector widget={selectedWidget} />
        </div>
      )}

      {/* Category KPI Generator Modal */}
      {showCategoryKpiModal && (
        <CategoryKpiBuilderModal onClose={() => setShowCategoryKpiModal(false)} />
      )}

      {/* Drill-Through Underlying Rows Drawer */}
      {drillTarget && (
        <DrillThroughDrawer
          widget={drillTarget.widget}
          extraFilters={drillTarget.extraFilters}
          label={drillTarget.label}
          onClose={() => setDrillTarget(null)}
        />
      )}
    </div>
  );
}
