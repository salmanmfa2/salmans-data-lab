import { create } from 'zustand';
import type {
  AggregationFn,
  CellValue,
  ColumnSchema,
  ColumnarTable,
  CustomMapPackMeta,
  DashboardPage,
  DatasetKind,
  DatasetMeta,
  DatasetRelationship,
  DateOrder,
  DateSubtype,
  FilterDirection,
  FilterValue,
  GlobalFilter,
  KpiDisplayMode,
  NumberFormat,
  RelationshipCardinality,
  RelationshipSuggestion,
  SemanticType,
  WidgetConfig,
  WidgetType,
  WorkspaceLocale,
  WorkspaceProject,
  WrangleOperation,
} from '@/types/schema';
import {
  getEffectiveDatasetKind,
  getEffectiveDateSubtype,
  getEffectiveType,
} from '@/types/schema';
import { engineClient } from '@/engine/worker/engineClient';
import type { DatasetColumnSetupChange } from '@/engine/worker/protocol';
import { createEcommerceSampleWorkspace } from '@/engine/sampleData/sampleWorkspace';
import { buildCategoryKpiWidgets } from '@/engine/autoDashboard/autoDashboard';
import { validateRelationship } from '@/engine/relationships/relationshipEngine';
import { profileColumnValues, profileRawTable } from '@/engine/profiler/profiler';
import {
  detectCombinedCoordColumn,
  detectLatColumn,
  detectLonColumn,
  isLikelyCoordColumnName,
} from '@/engine/maps/coordParser';
import { INDONESIA_PROVINCE_ALIASES } from '@/engine/maps/geoAliases';
import { makeId, setFormattingLocale, suggestDateGranularity } from '@/engine/utils/formatters';
import {
  buildExportBundle,
  deleteCustomMapPack,
  deleteProjectBundle,
  deleteProjectTable,
  listCustomMapPacks,
  listProjects,
  loadProjectBundle,
  parseAndImportBundle,
  saveCustomMapPack,
  saveProject,
  saveProjectBundle,
  saveProjectTable,
} from '@/storage/db';

export type AppView = 'dashboard' | 'data' | 'model' | 'ml';

export interface ToastMessage {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface WorkspaceState {
  initialized: boolean;
  loading: boolean;
  busyMessage: string | null;
  theme: 'light' | 'dark';
  activeView: AppView;
  presentMode: boolean;
  projects: WorkspaceProject[];
  activeProject: WorkspaceProject | null;
  selectedWidgetId: string | null;
  selectedDatasetId: string | null;
  activePageId: string;
  showInsights: boolean;
  pendingSetup: { datasetIds: string[]; mode: 'upload' | 'review' } | null;
  relationshipSuggestions: RelationshipSuggestion[];
  customMapPacks: CustomMapPackMeta[];
  engineRevision: number;
  past: WorkspaceProject[];
  future: WorkspaceProject[];
  toast: ToastMessage | null;

  // Lifecycle & UI
  bootstrap: () => Promise<void>;
  setTheme: (theme: 'light' | 'dark') => void;
  toggleTheme: () => void;
  setActiveView: (view: AppView) => void;
  setPresentMode: (val: boolean) => void;
  selectWidget: (id: string | null) => void;
  selectDataset: (id: string | null) => void;
  showToast: (message: string, tone?: ToastMessage['tone']) => void;
  clearToast: () => void;

  // Projects
  switchProject: (projectId: string) => Promise<void>;
  createEmptyProject: (name?: string) => Promise<void>;
  createSampleProject: () => Promise<void>;
  renameProject: (name: string) => Promise<void>;
  setWorkspaceLocale: (locale: WorkspaceLocale, dateOrder: DateOrder) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  exportActiveWorkspace: () => Promise<void>;
  importWorkspaceFile: (file: File) => Promise<void>;

  // Datasets & Schema
  ingestFiles: (files: File[], options?: { openSetupWizard?: boolean }) => Promise<void>;
  ingestPastedData: (name: string, text: string) => Promise<void>;
  openSetupWizard: (datasetIds: string[], mode?: 'upload' | 'review') => void;
  dismissSetupWizard: () => void;
  completeSetupWizard: (params: {
    datasetChanges: Record<string, DatasetColumnSetupChange[]>;
    datasetKinds?: Record<string, DatasetKind>;
    primaryDatasetId: string;
    dashboardAction: 'build' | 'append' | 'keep' | 'data_only';
    connectSuggestions: RelationshipSuggestion[];
  }) => Promise<void>;
  setDatasetKind: (datasetId: string, datasetKind: DatasetKind) => Promise<void>;
  applyWrangle: (datasetId: string, operation: WrangleOperation) => Promise<{ affectedCount: number; summary: string } | null>;
  replaceDatasetFile: (datasetId: string, file: File) => Promise<void>;
  appendDatasetFile: (datasetId: string, file: File) => Promise<void>;
  deduplicateDataset: (datasetId: string) => Promise<void>;
  fillNulls: (datasetId: string, columnId: string, fillValue: string) => Promise<void>;
  cleanColumn: (datasetId: string, columnId: string) => Promise<void>;
  exportDatasetCsv: (datasetId: string, search?: string) => Promise<void>;
  exportWidgetTableCsv: (widget: WidgetConfig, search?: string) => Promise<void>;
  removeDataset: (datasetId: string) => Promise<void>;
  updateColumnMeta: (
    datasetId: string,
    columnId: string,
    patch: {
      label?: string;
      overrideType?: SemanticType;
      overrideDateSubtype?: DateSubtype;
      format?: NumberFormat;
      defaultAggregation?: AggregationFn;
    }
  ) => Promise<void>;
  addCalculatedColumn: (
    datasetId: string,
    label: string,
    formula: string,
    overrideType?: SemanticType
  ) => Promise<void>;
  removeCalculatedColumn: (datasetId: string, columnId: string) => Promise<void>;
  updateDatasetModelPosition: (datasetId: string, pos: { x: number; y: number }) => void;

  // Relationships
  refreshSuggestions: () => Promise<void>;
  addRelationship: (input: {
    fromDatasetId: string;
    fromColumnId: string;
    toDatasetId: string;
    toColumnId: string;
    filterDirection?: FilterDirection;
  }) => Promise<{ ok: boolean; error?: string }>;
  updateRelationship: (
    relId: string,
    patch: Partial<Pick<DatasetRelationship, 'cardinality' | 'filterDirection'>>
  ) => Promise<void>;
  removeRelationship: (relId: string) => Promise<void>;
  autoLayoutModel: () => void;

  // Filters
  addFilter: (datasetId: string, columnId: string) => Promise<void>;
  updateFilterValue: (filterId: string, value: FilterValue) => void;
  clearFilterValue: (filterId: string) => void;
  toggleCrossFilter: (datasetId: string, columnId: string, value: string) => void;
  removeFilter: (filterId: string) => void;
  clearAllFilters: () => void;

  // Multi-page Dashboard Tabs & Insights
  setActivePage: (pageId: string) => void;
  addPage: (name?: string) => void;
  renamePage: (pageId: string, name: string) => void;
  deletePage: (pageId: string) => void;
  moveWidgetToPage: (widgetId: string, targetPageId: string) => void;
  toggleInsights: () => void;

  // Widgets & Auto Dashboard
  addWidget: (type: WidgetType, datasetId?: string) => void;
  addCategoryKpiRow: (params: {
    primaryDatasetId: string;
    categoryDatasetId: string;
    categoryColumnId: string;
    metricColumnId: string;
    agg: AggregationFn;
    values: string[];
    displayMode: KpiDisplayMode;
  }) => void;
  updateWidget: (widgetId: string, updater: (prev: WidgetConfig) => WidgetConfig) => void;
  updateWidgetLayouts: (layouts: Array<{ i: string; x: number; y: number; w: number; h: number }>) => void;
  duplicateWidget: (widgetId: string) => void;
  removeWidget: (widgetId: string) => void;
  runAutoDashboard: (mode?: 'replace' | 'append', primaryDatasetId?: string) => Promise<void>;

  // Custom Map Packs (persisted in IndexedDB)
  refreshCustomMapPacks: () => Promise<void>;
  uploadCustomMapPack: (file: File) => Promise<CustomMapPackMeta | null>;
  removeCustomMapPack: (packId: string) => Promise<void>;

  // ML Studio integration
  getDatasetRowsForMl: (datasetId: string) => { rows: Record<string, CellValue>[]; rowCount: number } | null;
  createDatasetFromMlResult: (params: {
    name: string;
    sourceDatasetId: string;
    extraColumns: Array<{
      name: string;
      label: string;
      values: CellValue[];
      overrideType?: SemanticType;
    }>;
    includeSourceColumns?: boolean;
    autoLink?: boolean;
    navigateTo?: 'data' | 'dashboard' | null;
  }) => Promise<DatasetMeta | null>;
  appendColumnsToDataset: (
    datasetId: string,
    extraColumns: Array<{
      name: string;
      label: string;
      values: CellValue[];
      overrideType?: SemanticType;
    }>
  ) => Promise<void>;

  // History
  undo: () => void;
  redo: () => void;
}

const MAX_HISTORY = 30;
let toastCounter = 1;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const activeTablesCache = new Map<string, ColumnarTable>();

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  const stored = window.localStorage.getItem('prism_theme');
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyThemeClass(theme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  window.localStorage.setItem('prism_theme', theme);
}

function schedulePersist(project: WorkspaceProject): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    saveProject(project).catch((err) => console.error('Failed to persist project:', err));
  }, 250);
}

function findNextWidgetY(widgets: WidgetConfig[]): number {
  let maxY = 0;
  for (const w of widgets) {
    const bottom = w.layout.y + w.layout.h;
    if (bottom > maxY) maxY = bottom;
  }
  return maxY;
}

function buildDefaultWidget(
  type: WidgetType,
  dataset: DatasetMeta,
  existingWidgets: WidgetConfig[]
): WidgetConfig {
  const y = findNextWidgetY(existingWidgets);
  const measures = dataset.columns.filter(
    (c) => c.role === 'measure' && !isLikelyCoordColumnName(c.name)
  );
  const allMeasures = measures.length > 0 ? measures : dataset.columns.filter((c) => c.role === 'measure');
  const dsKind = getEffectiveDatasetKind(dataset);
  const denseDates = dataset.columns.filter((c) => {
    if (getEffectiveType(c) !== 'date') return false;
    const fillRatio = dataset.rowCount > 0 ? c.stats.nonNullCount / dataset.rowCount : 1;
    return fillRatio >= 0.65 && getEffectiveDateSubtype(c) !== 'attribute_date';
  });
  const timeCol =
    denseDates.find((c) => getEffectiveDateSubtype(c) === (dsKind === 'snapshot' ? 'snapshot_date' : 'event_time')) ??
    denseDates[0];
  const categoryCol =
    dataset.columns.find((c) => getEffectiveType(c) === 'category') ??
    dataset.columns.find((c) => c.role === 'dimension') ??
    dataset.columns[0];
  const primaryMeasure = allMeasures[0] ?? dataset.columns[0];

  const defaultMetric = {
    id: makeId('m'),
    datasetId: dataset.id,
    columnId: primaryMeasure.id,
    agg: primaryMeasure.role === 'measure' ? primaryMeasure.defaultAggregation : ('count' as AggregationFn),
    label: primaryMeasure.label,
  };

  if (type === 'kpi') {
    const kpiTrendMode =
      dsKind === 'roster' || !timeCol
        ? ('none' as const)
        : dsKind === 'snapshot'
          ? ('latest_snapshot' as const)
          : ('period_trend' as const);
    return {
      id: makeId('w'),
      type: 'kpi',
      title:
        defaultMetric.agg === 'count'
          ? `Total ${dataset.name}`
          : `${defaultMetric.agg === 'avg' ? 'Avg' : 'Total'} ${primaryMeasure.label}`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 3, h: 3 },
      query: {
        metrics: [defaultMetric],
        kpiTrendMode,
        ...(kpiTrendMode !== 'none' && timeCol
          ? {
              sparklineDate: { datasetId: dataset.id, columnId: timeCol.id },
              sparklineDateColumnId: timeCol.id,
              kpiComparisonBasis: 'previous_period' as const,
            }
          : {}),
      },
      style: { subtitle: dataset.name, palette: 'indigo' },
    };
  }

  if (type === 'table') {
    return {
      id: makeId('w'),
      type: 'table',
      title: `${dataset.name} Table`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 12, h: 6 },
      query: {
        metrics: [],
        tableColumns: dataset.columns.slice(0, 8).map((c) => c.id),
      },
      style: { subtitle: `${dataset.rowCount.toLocaleString()} rows` },
    };
  }

  if (type === 'text') {
    return {
      id: makeId('w'),
      type: 'text',
      title: 'Section Notes',
      datasetId: dataset.id,
      layout: { x: 0, y, w: 12, h: 2 },
      query: { metrics: [] },
      style: {
        textVariant: 'section',
        subtitle: 'Add executive context, takeaways, or a dashboard section divider',
        textContent:
          '## Key Takeaways\n- Double-click here to write **Markdown** notes, summaries, or metric definitions.\n- Supports headings, bullets, **bold**, *italic*, and `inline code`.',
      },
    };
  }

  if (type === 'combo') {
    const secondMeasure = measures[1] ?? primaryMeasure;
    const comboDim = timeCol ?? categoryCol ?? dataset.columns[0];
    const isComboDate = getEffectiveType(comboDim) === 'date';
    return {
      id: makeId('w'),
      type: 'combo',
      title: `${primaryMeasure.label} & ${secondMeasure.label}`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 8, h: 6 },
      query: {
        dimension: {
          datasetId: dataset.id,
          columnId: comboDim.id,
          ...(isComboDate
            ? { dateGranularity: suggestDateGranularity(comboDim.stats.minDate, comboDim.stats.maxDate) }
            : {}),
        },
        metrics: [
          defaultMetric,
          {
            id: makeId('m'),
            datasetId: dataset.id,
            columnId: secondMeasure.id,
            agg: secondMeasure.role === 'measure' ? secondMeasure.defaultAggregation : 'count',
            label: secondMeasure.label,
          },
        ],
        sortBy: { field: isComboDate ? 'dimension' : 'metric', direction: isComboDate ? 'asc' : 'desc' },
        limit: isComboDate ? 120 : 12,
      },
      style: { showLegend: true, smooth: true, subtitle: 'Bar + Line dual-axis comparison' },
    };
  }

  if (type === 'scatter') {
    const secondMeasure = measures[1] ?? primaryMeasure;
    return {
      id: makeId('w'),
      type: 'scatter',
      title: `${primaryMeasure.label} vs ${secondMeasure.label}`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 6, h: 6 },
      query: {
        breakdown: categoryCol ? { datasetId: dataset.id, columnId: categoryCol.id } : undefined,
        metrics: [
          defaultMetric,
          {
            id: makeId('m'),
            datasetId: dataset.id,
            columnId: secondMeasure.id,
            agg: secondMeasure.role === 'measure' ? secondMeasure.defaultAggregation : 'sum',
            label: secondMeasure.label,
          },
        ],
      },
      style: { showLegend: Boolean(categoryCol), subtitle: 'Correlation explorer' },
    };
  }

  if (type === 'treemap') {
    const secondCat = dataset.columns.find(
      (c) =>
        c.id !== categoryCol?.id &&
        (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean') &&
        c.stats.uniqueCount >= 2 &&
        c.stats.uniqueCount <= 15
    );
    return {
      id: makeId('w'),
      type: 'treemap',
      title: `${primaryMeasure.label} Treemap`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 6, h: 6 },
      query: {
        dimension: { datasetId: dataset.id, columnId: categoryCol.id },
        ...(secondCat ? { breakdown: { datasetId: dataset.id, columnId: secondCat.id } } : {}),
        metrics: [defaultMetric],
        sortBy: { field: 'metric', direction: 'desc' },
        limit: 20,
      },
      style: {
        palette: 'indigo',
        subtitle: secondCat
          ? `${categoryCol.label} › ${secondCat.label}`
          : 'Proportional hierarchy',
      },
    };
  }

  if (type === 'boxplot') {
    const boxMetric = primaryMeasure.role === 'measure' ? primaryMeasure : dataset.columns[0];
    return {
      id: makeId('w'),
      type: 'boxplot',
      title: `${boxMetric.label} Distribution`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 6, h: 6 },
      query: {
        dimension: { datasetId: dataset.id, columnId: categoryCol.id },
        metrics: [
          {
            id: makeId('m'),
            datasetId: dataset.id,
            columnId: boxMetric.id,
            agg: 'avg',
            label: boxMetric.label,
          },
        ],
        limit: 12,
      },
      style: {
        palette: 'indigo',
        subtitle: 'Distribution (Min · Q1 · Median · Q3 · Max)',
      },
    };
  }

  if (type === 'waterfall') {
    return {
      id: makeId('w'),
      type: 'waterfall',
      title: `${primaryMeasure.label} Bridge`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 6, h: 6 },
      query: {
        dimension: { datasetId: dataset.id, columnId: categoryCol.id },
        metrics: [defaultMetric],
        sortBy: { field: 'metric', direction: 'desc' },
        limit: 12,
      },
      style: {
        palette: 'indigo',
        showWaterfallTotal: true,
        showValues: true,
        subtitle: 'Cumulative bridge breakdown',
      },
    };
  }

  if (type === 'pivot') {
    const secondCat =
      dataset.columns.find((c) => c.id !== categoryCol?.id && (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean')) ??
      dataset.columns.find((c) => c.id !== categoryCol?.id) ??
      categoryCol;
    return {
      id: makeId('w'),
      type: 'pivot',
      title: `${primaryMeasure.label} Pivot`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 12, h: 6 },
      query: {
        dimension: { datasetId: dataset.id, columnId: categoryCol.id },
        breakdown: { datasetId: dataset.id, columnId: secondCat.id },
        metrics: [defaultMetric],
        limit: 25,
      },
      style: { subtitle: `${categoryCol.label} × ${secondCat.label}` },
    };
  }

  if (type === 'map') {
    const latCol = detectLatColumn(dataset.columns);
    const lonCol = detectLonColumn(dataset.columns);
    const pairCol = !latCol || !lonCol ? detectCombinedCoordColumn(dataset.columns) : undefined;
    const geoCol =
      dataset.columns.find((c) => c.stats.categorySubtype === 'geo') ??
      dataset.columns.find((c) => /(provinsi|province|region|country|negara|state|kota|city)/i.test(c.name)) ??
      categoryCol;

    const geoSamples = (geoCol?.stats.topCategories ?? []).map((t) => t.value.toLowerCase());
    const looksIndonesianRegion =
      geoSamples.filter((v) => v in INDONESIA_PROVINCE_ALIASES).length >= 1 ||
      (geoCol ? /provinsi|kabupaten|kota/i.test(geoCol.name) : false);
    const looksIndonesianCoord = Boolean(
      latCol &&
        lonCol &&
        latCol.stats.min !== undefined &&
        latCol.stats.max !== undefined &&
        lonCol.stats.min !== undefined &&
        lonCol.stats.max !== undefined &&
        latCol.stats.min >= -12 &&
        latCol.stats.max <= 7 &&
        lonCol.stats.min >= 94 &&
        lonCol.stats.max <= 142
    );

    const hasCoords = Boolean((latCol && lonCol) || pairCol);
    const boundaryPack =
      looksIndonesianRegion || looksIndonesianCoord ? 'indonesia_38_prov' : 'world_110m';
    const matchProperty = boundaryPack === 'indonesia_38_prov' ? 'PROVINSI' : 'name';
    const colorCatCol = dataset.columns.find(
      (c) =>
        c.id !== geoCol?.id &&
        (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean') &&
        c.stats.uniqueCount >= 2 &&
        c.stats.uniqueCount <= 12
    );

    const nonCoordMeasures = dataset.columns.filter(
      (c) => c.role === 'measure' && !isLikelyCoordColumnName(c.name)
    );
    const mapMeasure = nonCoordMeasures[0] ?? primaryMeasure;
    const mapMetric = {
      id: makeId('m'),
      datasetId: dataset.id,
      columnId: mapMeasure.id,
      agg: mapMeasure.role === 'measure' ? mapMeasure.defaultAggregation : ('count' as AggregationFn),
      label: mapMeasure.label,
    };

    return {
      id: makeId('w'),
      type: 'map',
      title: hasCoords
        ? `${mapMeasure.label} Map`
        : `${mapMeasure.label} by ${geoCol.label}`,
      datasetId: dataset.id,
      layout: { x: 0, y, w: 12, h: 7 },
      query: {
        dimension: geoCol ? { datasetId: dataset.id, columnId: geoCol.id } : undefined,
        metrics: [mapMetric],
        map: {
          mode: hasCoords ? 'bubble' : 'choropleth',
          coordFormat: latCol && lonCol ? 'separate' : pairCol ? 'combined' : 'region',
          boundaryPack,
          matchProperty,
          latColumn: latCol ? { datasetId: dataset.id, columnId: latCol.id } : undefined,
          lonColumn: lonCol ? { datasetId: dataset.id, columnId: lonCol.id } : undefined,
          combinedCoordColumn: pairCol ? { datasetId: dataset.id, columnId: pairCol.id } : undefined,
          regionColumn: geoCol ? { datasetId: dataset.id, columnId: geoCol.id } : undefined,
          labelColumn: geoCol ? { datasetId: dataset.id, columnId: geoCol.id } : undefined,
          colorByDimension:
            hasCoords && colorCatCol
              ? { datasetId: dataset.id, columnId: colorCatCol.id }
              : undefined,
          tooltipColumns: [],
        },
      },
      style: {
        palette: 'indigo',
        showLegend: true,
        subtitle:
          boundaryPack === 'indonesia_38_prov'
            ? 'Indonesia (38 Provinces)'
            : 'World (110m)',
        map: {
          basemap: 'auto',
          markerShape: 'circle',
          colorMode: hasCoords && colorCatCol ? 'category' : 'continuous',
          continuousPalette: 'indigo',
          scaleMethod: 'linear',
          sizeMode: hasCoords ? 'proportional' : 'fixed',
          minRadius: 6,
          maxRadius: 28,
          fillOpacity: 0.85,
          strokeWidth: 1,
          showLabels: 'hover',
          legendPosition: 'bottom-left',
          roam: true,
          fitBounds: true,
          showZoomControls: true,
        },
      },
    };
  }

  const preferTime = type === 'line' || type === 'area';
  const dimCol = preferTime && timeCol ? timeCol : categoryCol ?? timeCol ?? dataset.columns[0];
  const isDate = getEffectiveType(dimCol) === 'date';

  return {
    id: makeId('w'),
    type,
    title: `${primaryMeasure.label} by ${dimCol.label}`,
    datasetId: dataset.id,
    layout: { x: 0, y, w: type === 'pie' ? 5 : 6, h: 6 },
    query: {
      dimension: {
        datasetId: dataset.id,
        columnId: dimCol.id,
        ...(isDate
          ? { dateGranularity: suggestDateGranularity(dimCol.stats.minDate, dimCol.stats.maxDate) }
          : {}),
      },
      metrics: [defaultMetric],
      sortBy: {
        field: isDate || preferTime ? 'dimension' : 'metric',
        direction: isDate || preferTime ? 'asc' : 'desc',
      },
      limit: type === 'pie' ? 8 : isDate ? 120 : 12,
    },
    style: {
      variant: type === 'pie' ? 'donut' : type === 'bar' ? 'vertical' : undefined,
      smooth: preferTime,
      showLegend: type === 'pie',
      subtitle: dataset.name,
    },
  };
}

export function getProjectPages(project: WorkspaceProject | null): DashboardPage[] {
  if (!project?.pages || project.pages.length === 0) {
    return [{ id: 'page_main', name: 'Overview' }];
  }
  return project.pages;
}

export function getWidgetPageId(widget: WidgetConfig, pages: DashboardPage[]): string {
  const firstId = pages[0]?.id ?? 'page_main';
  if (!widget.pageId) return firstId;
  return pages.some((p) => p.id === widget.pageId) ? widget.pageId : firstId;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => {
  const commitProject = (
    next: WorkspaceProject,
    opts?: { recordHistory?: boolean; bumpEngine?: boolean; persistNow?: boolean }
  ) => {
    const prev = get().activeProject;
    const stamped: WorkspaceProject = { ...next, updatedAt: Date.now() };
    const recordHistory = opts?.recordHistory ?? true;
    const bumpEngine = opts?.bumpEngine ?? false;

    set((s) => ({
      activeProject: stamped,
      projects: s.projects.some((p) => p.id === stamped.id)
        ? s.projects.map((p) => (p.id === stamped.id ? stamped : p))
        : [stamped, ...s.projects],
      past: recordHistory && prev ? [...s.past.slice(-(MAX_HISTORY - 1)), prev] : s.past,
      future: recordHistory ? [] : s.future,
      engineRevision: bumpEngine ? s.engineRevision + 1 : s.engineRevision,
    }));

    if (opts?.persistNow) {
      saveProject(stamped).catch((err) => console.error('Persist failed:', err));
    } else {
      schedulePersist(stamped);
    }
  };

  return {
    initialized: false,
    loading: true,
    busyMessage: null,
    theme: getInitialTheme(),
    activeView: 'dashboard',
    presentMode: false,
    projects: [],
    activeProject: null,
    selectedWidgetId: null,
    selectedDatasetId: null,
    activePageId: 'page_main',
    showInsights: true,
    pendingSetup: null,
    relationshipSuggestions: [],
    customMapPacks: [],
    engineRevision: 1,
    past: [],
    future: [],
    toast: null,

    setTheme: (theme) => {
      applyThemeClass(theme);
      set({ theme });
    },

    toggleTheme: () => {
      const next = get().theme === 'dark' ? 'light' : 'dark';
      applyThemeClass(next);
      set({ theme: next });
    },

    setActiveView: (activeView) => set({ activeView }),
    setPresentMode: (presentMode) =>
      set({ presentMode, selectedWidgetId: presentMode ? null : get().selectedWidgetId }),
    selectWidget: (selectedWidgetId) => set({ selectedWidgetId }),
    selectDataset: (selectedDatasetId) => set({ selectedDatasetId }),

    showToast: (message, tone = 'info') => {
      const id = toastCounter++;
      set({ toast: { id, message, tone } });
      setTimeout(() => {
        if (get().toast?.id === id) set({ toast: null });
      }, 4200);
    },

    clearToast: () => set({ toast: null }),

    bootstrap: async () => {
      applyThemeClass(get().theme);
      set({ loading: true, busyMessage: 'Loading local workspace...' });
      try {
        let projects = await listProjects();
        let activeBundle: { project: WorkspaceProject; tables: ColumnarTable[] } | null = null;

        if (projects.length === 0) {
          const sample = createEcommerceSampleWorkspace();
          await saveProjectBundle(sample.project, sample.tables);
          projects = [sample.project];
          activeBundle = sample;
        } else {
          activeBundle = await loadProjectBundle(projects[0].id);
          if (!activeBundle) {
            const sample = createEcommerceSampleWorkspace();
            await saveProjectBundle(sample.project, sample.tables);
            projects = [sample.project];
            activeBundle = sample;
          }
        }

        activeTablesCache.clear();
        for (const t of activeBundle.tables) {
          activeTablesCache.set(t.datasetId, t);
        }

        setFormattingLocale(
          activeBundle.project.locale ?? 'en-US',
          activeBundle.project.dateOrder ?? 'MDY'
        );
        await engineClient.request({
          type: 'SET_LOCALE',
          locale: activeBundle.project.locale ?? 'en-US',
          dateOrder: activeBundle.project.dateOrder ?? 'MDY',
        });
        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: activeBundle.project.datasets,
          tables: activeBundle.tables,
        });

        // Transparently upgrade older cached datasets that lack categorical subtype / distribution stats
        let upgradedDatasets = activeBundle.project.datasets;
        let didUpgrade = false;
        for (const ds of upgradedDatasets) {
          const needsCategoryUpgrade = ds.columns.some(
            (c) =>
              (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean') &&
              (!c.stats.categorySubtype || !c.stats.topCategories)
          );
          if (needsCategoryUpgrade) {
            const res = await engineClient.request({
              type: 'REPROFILE_DATASET',
              datasetId: ds.id,
            });
            upgradedDatasets = upgradedDatasets.map((d) =>
              d.id === ds.id ? { ...d, columns: res.columns } : d
            );
            didUpgrade = true;
          }
        }
        if (didUpgrade) {
          activeBundle = {
            ...activeBundle,
            project: { ...activeBundle.project, datasets: upgradedDatasets },
          };
          await saveProject(activeBundle.project);
        }

        const suggestions = await engineClient.request({
          type: 'SUGGEST_RELATIONSHIPS',
          existingRelationships: activeBundle.project.relationships,
        });
        const customMapPacks = await listCustomMapPacks().catch(() => []);

        set({
          initialized: true,
          loading: false,
          busyMessage: null,
          projects,
          activeProject: activeBundle.project,
          selectedDatasetId: activeBundle.project.datasets[0]?.id ?? null,
          activePageId: getProjectPages(activeBundle.project)[0].id,
          selectedWidgetId: null,
          relationshipSuggestions: suggestions,
          customMapPacks,
          engineRevision: get().engineRevision + 1,
          past: [],
          future: [],
        });
      } catch (err) {
        console.error('Bootstrap error:', err);
        set({ initialized: true, loading: false, busyMessage: null });
        get().showToast(
          err instanceof Error ? err.message : 'Failed to initialize workspace.',
          'error'
        );
      }
    },

    switchProject: async (projectId) => {
      set({ loading: true, busyMessage: 'Switching workspace...' });
      try {
        const bundle = await loadProjectBundle(projectId);
        if (!bundle) throw new Error('Workspace could not be loaded.');

        activeTablesCache.clear();
        for (const t of bundle.tables) {
          activeTablesCache.set(t.datasetId, t);
        }

        setFormattingLocale(
          bundle.project.locale ?? 'en-US',
          bundle.project.dateOrder ?? 'MDY'
        );
        await engineClient.request({
          type: 'SET_LOCALE',
          locale: bundle.project.locale ?? 'en-US',
          dateOrder: bundle.project.dateOrder ?? 'MDY',
        });
        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: bundle.project.datasets,
          tables: bundle.tables,
        });

        let switchedProject = bundle.project;
        let didUpgrade = false;
        for (const ds of switchedProject.datasets) {
          const needsCategoryUpgrade = ds.columns.some(
            (c) =>
              (getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean') &&
              (!c.stats.categorySubtype || !c.stats.topCategories)
          );
          if (needsCategoryUpgrade) {
            const res = await engineClient.request({
              type: 'REPROFILE_DATASET',
              datasetId: ds.id,
            });
            switchedProject = {
              ...switchedProject,
              datasets: switchedProject.datasets.map((d) =>
                d.id === ds.id ? { ...d, columns: res.columns } : d
              ),
            };
            didUpgrade = true;
          }
        }
        if (didUpgrade) {
          await saveProject(switchedProject);
        }

        const suggestions = await engineClient.request({
          type: 'SUGGEST_RELATIONSHIPS',
          existingRelationships: switchedProject.relationships,
        });

        set({
          loading: false,
          busyMessage: null,
          activeProject: switchedProject,
          selectedDatasetId: switchedProject.datasets[0]?.id ?? null,
          activePageId: getProjectPages(switchedProject)[0].id,
          selectedWidgetId: null,
          presentMode: false,
          relationshipSuggestions: suggestions,
          engineRevision: get().engineRevision + 1,
          past: [],
          future: [],
        });
      } catch (err) {
        set({ loading: false, busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Switch failed.', 'error');
      }
    },

    createEmptyProject: async (name) => {
      const now = Date.now();
      const project: WorkspaceProject = {
        id: makeId('proj'),
        name: name?.trim() || `Untitled Dashboard ${get().projects.length + 1}`,
        datasets: [],
        relationships: [],
        filters: [],
        widgets: [],
        createdAt: now,
        updatedAt: now,
      };

      await saveProjectBundle(project, []);
      activeTablesCache.clear();
      await engineClient.request({ type: 'SYNC_STATE', datasets: [], tables: [] });

      set((s) => ({
        projects: [project, ...s.projects],
        activeProject: project,
        selectedDatasetId: null,
        selectedWidgetId: null,
        relationshipSuggestions: [],
        activeView: 'data',
        presentMode: false,
        engineRevision: s.engineRevision + 1,
        past: [],
        future: [],
      }));
      get().showToast('New blank workspace created. Drop a CSV, Excel, or JSON file to start!', 'success');
    },

    createSampleProject: async () => {
      set({ loading: true, busyMessage: 'Generating sample multi-table workspace...' });
      try {
        const sample = createEcommerceSampleWorkspace();
        await saveProjectBundle(sample.project, sample.tables);

        activeTablesCache.clear();
        for (const t of sample.tables) {
          activeTablesCache.set(t.datasetId, t);
        }

        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: sample.project.datasets,
          tables: sample.tables,
        });

        set((s) => ({
          loading: false,
          busyMessage: null,
          projects: [sample.project, ...s.projects],
          activeProject: sample.project,
          selectedDatasetId: sample.project.datasets[0]?.id ?? null,
          selectedWidgetId: null,
          relationshipSuggestions: [],
          activeView: 'dashboard',
          presentMode: false,
          engineRevision: s.engineRevision + 1,
          past: [],
          future: [],
        }));
        get().showToast('Loaded Global Commerce sample workspace (3 linked datasets).', 'success');
      } catch (err) {
        set({ loading: false, busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Failed to create sample.', 'error');
      }
    },

    renameProject: async (name) => {
      const project = get().activeProject;
      const trimmed = name.trim();
      if (!project || !trimmed || trimmed === project.name) return;
      commitProject({ ...project, name: trimmed }, { recordHistory: false, persistNow: true });
    },

    setWorkspaceLocale: async (locale, dateOrder) => {
      const project = get().activeProject;
      if (!project) return;
      setFormattingLocale(locale, dateOrder);
      await engineClient.request({ type: 'SET_LOCALE', locale, dateOrder });
      commitProject(
        { ...project, locale, dateOrder },
        { recordHistory: false, bumpEngine: true, persistNow: true }
      );
      get().showToast(
        `Formatting updated: ${locale} · ${dateOrder === 'DMY' ? 'DD/MM/YYYY' : 'MM/DD/YYYY'}`,
        'success'
      );
    },

    deleteProject: async (projectId) => {
      await deleteProjectBundle(projectId);
      const remaining = get().projects.filter((p) => p.id !== projectId);
      set({ projects: remaining });
      if (get().activeProject?.id === projectId) {
        if (remaining.length > 0) {
          await get().switchProject(remaining[0].id);
        } else {
          await get().createEmptyProject('My First Dashboard');
        }
      }
      get().showToast('Workspace deleted.', 'info');
    },

    exportActiveWorkspace: async () => {
      const project = get().activeProject;
      if (!project) return;
      try {
        await saveProject(project);
        const bundle = await buildExportBundle(project.id);
        const json = JSON.stringify(bundle);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        a.href = url;
        a.download = `${safeName || 'salmans-data-lab-workspace'}.json`;
        a.click();
        URL.revokeObjectURL(url);
        get().showToast('Workspace exported as .json', 'success');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Export failed.', 'error');
      }
    },

    importWorkspaceFile: async (file) => {
      set({ loading: true, busyMessage: `Importing ${file.name}...` });
      try {
        const text = await file.text();
        const imported = await parseAndImportBundle(text);

        activeTablesCache.clear();
        for (const t of imported.tables) {
          activeTablesCache.set(t.datasetId, t);
        }

        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: imported.project.datasets,
          tables: imported.tables,
        });

        const suggestions = await engineClient.request({
          type: 'SUGGEST_RELATIONSHIPS',
          existingRelationships: imported.project.relationships,
        });

        set((s) => ({
          loading: false,
          busyMessage: null,
          projects: [imported.project, ...s.projects],
          activeProject: imported.project,
          selectedDatasetId: imported.project.datasets[0]?.id ?? null,
          selectedWidgetId: null,
          relationshipSuggestions: suggestions,
          activeView: 'dashboard',
          engineRevision: s.engineRevision + 1,
          past: [],
          future: [],
        }));
        get().showToast(`Imported "${imported.project.name}" successfully.`, 'success');
      } catch (err) {
        set({ loading: false, busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Import failed.', 'error');
      }
    },

    ingestFiles: async (files, options) => {
      const project = get().activeProject;
      if (!project || files.length === 0) return;

      set({ busyMessage: `Profiling ${files.length > 1 ? `${files.length} files` : files[0].name}...` });
      try {
        const addedMetas: DatasetMeta[] = [];
        let slotIdx = project.datasets.length;

        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          const buffer = await file.arrayBuffer();
          const result = await engineClient.request(
            {
              type: 'INGEST_FILE',
              fileName: file.name,
              buffer,
            },
            [buffer]
          );

          for (const item of result.items) {
            item.meta.modelPosition = {
              x: 80 + (slotIdx % 3) * 340,
              y: 80 + Math.floor(slotIdx / 3) * 280,
            };
            slotIdx++;

            activeTablesCache.set(item.meta.id, item.table);
            await saveProjectTable(project.id, item.table);
            addedMetas.push(item.meta);
          }
        }

        const nextProject: WorkspaceProject = {
          ...project,
          datasets: [...project.datasets, ...addedMetas],
        };

        commitProject(nextProject, { recordHistory: true, bumpEngine: true, persistNow: true });
        await get().refreshSuggestions();

        const shouldOpenWizard = options?.openSetupWizard ?? true;
        set({
          busyMessage: null,
          selectedDatasetId: addedMetas[0]?.id ?? get().selectedDatasetId,
          pendingSetup: shouldOpenWizard
            ? { datasetIds: addedMetas.map((d) => d.id), mode: 'upload' }
            : get().pendingSetup,
          activeView: shouldOpenWizard ? 'data' : get().activeView,
        });

        const totalRows = addedMetas.reduce((acc, d) => acc + d.rowCount, 0);
        get().showToast(
          `Uploaded ${addedMetas.map((d) => d.name).join(', ')} (${totalRows.toLocaleString()} rows) — review detected columns before building your dashboard.`,
          'info'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'File upload failed.', 'error');
      }
    },

    ingestPastedData: async (name, text) => {
      const project = get().activeProject;
      if (!project) return;
      set({ busyMessage: `Profiling pasted table "${name}"...` });
      try {
        const result = await engineClient.request({
          type: 'INGEST_PASTED',
          name,
          text,
        });

        const slotIdx = project.datasets.length;
        result.meta.modelPosition = {
          x: 80 + (slotIdx % 3) * 340,
          y: 80 + Math.floor(slotIdx / 3) * 280,
        };

        activeTablesCache.set(result.meta.id, result.table);
        await saveProjectTable(project.id, result.table);

        const nextProject: WorkspaceProject = {
          ...project,
          datasets: [...project.datasets, result.meta],
        };

        commitProject(nextProject, { recordHistory: true, bumpEngine: true, persistNow: true });
        await get().refreshSuggestions();
        set({
          busyMessage: null,
          selectedDatasetId: result.meta.id,
          pendingSetup: { datasetIds: [result.meta.id], mode: 'upload' },
          activeView: 'data',
        });
        get().showToast(
          `Loaded "${result.meta.name}" (${result.meta.rowCount.toLocaleString()} rows) — confirm detected column types in the setup wizard.`,
          'info'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Could not parse pasted table.', 'error');
      }
    },

    openSetupWizard: (datasetIds, mode = 'review') => {
      if (datasetIds.length === 0) return;
      set({ pendingSetup: { datasetIds, mode } });
    },

    dismissSetupWizard: () => {
      const pending = get().pendingSetup;
      set({
        pendingSetup: null,
        activeView: pending?.mode === 'upload' ? 'data' : get().activeView,
      });
    },

    completeSetupWizard: async ({
      datasetChanges,
      datasetKinds,
      primaryDatasetId,
      dashboardAction,
      connectSuggestions,
    }) => {
      const project = get().activeProject;
      if (!project) return;
      set({ busyMessage: 'Applying schema setup...' });
      try {
        let nextDatasets = [...project.datasets];

        const touchedIds = new Set([
          ...Object.keys(datasetChanges),
          ...Object.keys(datasetKinds ?? {}),
        ]);

        for (const datasetId of touchedIds) {
          const changes = datasetChanges[datasetId] ?? [];
          const overrideDatasetKind = datasetKinds?.[datasetId];
          if (changes.length === 0 && !overrideDatasetKind) continue;
          const res = await engineClient.request({
            type: 'APPLY_DATASET_SETUP',
            datasetId,
            changes,
            overrideDatasetKind,
          });
          activeTablesCache.set(datasetId, res.table);
          await saveProjectTable(project.id, res.table);
          nextDatasets = nextDatasets.map((d) => (d.id === datasetId ? res.meta : d));
        }

        // Connect any relationship suggestions accepted during the wizard
        let nextRelationships = [...project.relationships];
        for (const sug of connectSuggestions) {
          const check = validateRelationship(nextRelationships, {
            fromDatasetId: sug.fromDatasetId,
            fromColumnId: sug.fromColumnId,
            toDatasetId: sug.toDatasetId,
            toColumnId: sug.toColumnId,
            cardinality: sug.cardinality,
            filterDirection: 'single',
          });
          if (!check.valid) continue;
          try {
            const match = await engineClient.request({
              type: 'ANALYZE_RELATIONSHIP',
              fromDatasetId: sug.fromDatasetId,
              fromColumnId: sug.fromColumnId,
              toDatasetId: sug.toDatasetId,
              toColumnId: sug.toColumnId,
            });
            nextRelationships.push({
              id: makeId('rel'),
              fromDatasetId: sug.fromDatasetId,
              fromColumnId: sug.fromColumnId,
              toDatasetId: sug.toDatasetId,
              toColumnId: sug.toColumnId,
              cardinality: match.cardinality,
              filterDirection: 'single',
              matchRate: match.matchRate,
              matchedCount: match.matchedCount,
              totalCount: match.totalCount,
              unmatchedSamples: match.unmatchedSamples,
            });
          } catch {
            // Skip invalid candidate link
          }
        }

        let nextWidgets = project.widgets;
        let nextFilters = project.filters;
        let nextView: AppView = get().activeView;

        if (dashboardAction === 'build' || dashboardAction === 'append') {
          const plan = await engineClient.request({
            type: 'GENERATE_AUTO_DASHBOARD',
            relationships: nextRelationships,
            primaryDatasetId,
          });

          if (dashboardAction === 'append' && project.widgets.length > 0) {
            const yOffset = findNextWidgetY(project.widgets);
            nextWidgets = [
              ...project.widgets,
              ...plan.widgets.map((w) => ({
                ...w,
                layout: { ...w.layout, y: w.layout.y + yOffset },
              })),
            ];
            const existingKeys = new Set(project.filters.map((f) => `${f.datasetId}::${f.columnId}`));
            nextFilters = [
              ...project.filters,
              ...plan.filters.filter((f) => !existingKeys.has(`${f.datasetId}::${f.columnId}`)),
            ];
          } else {
            nextWidgets = plan.widgets;
            nextFilters = plan.filters;
          }
          nextView = 'dashboard';
        } else if (dashboardAction === 'data_only') {
          nextView = 'data';
        }

        const nextProject: WorkspaceProject = {
          ...project,
          datasets: nextDatasets,
          relationships: nextRelationships,
          widgets: nextWidgets,
          filters: nextFilters,
        };

        commitProject(nextProject, { recordHistory: true, bumpEngine: true, persistNow: true });
        set({
          pendingSetup: null,
          busyMessage: null,
          selectedDatasetId: primaryDatasetId || get().selectedDatasetId,
          selectedWidgetId: null,
          activeView: nextView,
        });
        await get().refreshSuggestions();

        get().showToast(
          dashboardAction === 'build'
            ? `Setup saved & built ${nextWidgets.length} dashboard widgets!`
            : dashboardAction === 'append'
              ? `Setup saved & appended starter widgets to your dashboard!`
              : 'Schema setup saved!',
          'success'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(
          err instanceof Error ? err.message : 'Failed to apply data setup.',
          'error'
        );
      }
    },

    setDatasetKind: async (datasetId, datasetKind) => {
      const project = get().activeProject;
      if (!project) return;
      try {
        const res = await engineClient.request({
          type: 'SET_DATASET_KIND',
          datasetId,
          datasetKind,
        });
        const nextDatasets = project.datasets.map((d) => (d.id === datasetId ? res.meta : d));
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        const kindLabel =
          datasetKind === 'roster'
            ? 'Point-in-Time Roster'
            : datasetKind === 'snapshot'
              ? 'Periodic Snapshot'
              : 'Event / Transaction';
        get().showToast(`Dataset type set to "${kindLabel}". Auto-build & Insights now adapt to this mode.`, 'success');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Failed to update dataset type.', 'error');
      }
    },

    applyWrangle: async (datasetId, operation) => {
      const project = get().activeProject;
      if (!project) return null;
      set({ busyMessage: 'Applying data transform...' });
      try {
        const res = await engineClient.request({
          type: 'APPLY_WRANGLE',
          datasetId,
          operation,
        });
        activeTablesCache.set(datasetId, res.table);
        await saveProjectTable(project.id, res.table);
        const nextDatasets = project.datasets.map((d) => (d.id === datasetId ? res.meta : d));
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        set({ busyMessage: null });
        await get().refreshSuggestions();
        get().showToast(res.summary, 'success');
        return { affectedCount: res.affectedCount, summary: res.summary };
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Data transform failed.', 'error');
        return null;
      }
    },

    replaceDatasetFile: async (datasetId, file) => {
      const project = get().activeProject;
      if (!project) return;
      set({ busyMessage: `Refreshing dataset with ${file.name}...` });
      try {
        const buffer = await file.arrayBuffer();
        const result = await engineClient.request(
          {
            type: 'REPLACE_DATASET_FILE',
            datasetId,
            fileName: file.name,
            buffer,
          },
          [buffer]
        );

        activeTablesCache.set(datasetId, result.table);
        await saveProjectTable(project.id, result.table);

        // Re-analyze match health for any relationships touching this dataset
        const updatedRels: DatasetRelationship[] = [];
        for (const rel of project.relationships) {
          if (rel.fromDatasetId === datasetId || rel.toDatasetId === datasetId) {
            try {
              const match = await engineClient.request({
                type: 'ANALYZE_RELATIONSHIP',
                fromDatasetId: rel.fromDatasetId,
                fromColumnId: rel.fromColumnId,
                toDatasetId: rel.toDatasetId,
                toColumnId: rel.toColumnId,
              });
              updatedRels.push({
                ...rel,
                cardinality: match.cardinality,
                matchRate: match.matchRate,
                matchedCount: match.matchedCount,
                totalCount: match.totalCount,
                unmatchedSamples: match.unmatchedSamples,
              });
            } catch {
              updatedRels.push(rel);
            }
          } else {
            updatedRels.push(rel);
          }
        }

        const nextDatasets = project.datasets.map((d) => (d.id === datasetId ? result.meta : d));
        commitProject(
          { ...project, datasets: nextDatasets, relationships: updatedRels },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        set({ busyMessage: null });
        await get().refreshSuggestions();
        get().showToast(
          `Refreshed "${result.meta.name}" (${result.meta.rowCount.toLocaleString()} rows) — calculated fields & widgets preserved!`,
          'success'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Dataset refresh failed.', 'error');
      }
    },

    appendDatasetFile: async (datasetId, file) => {
      const project = get().activeProject;
      if (!project) return;
      set({ busyMessage: `Appending rows from ${file.name}...` });
      try {
        const buffer = await file.arrayBuffer();
        const result = await engineClient.request(
          {
            type: 'APPEND_DATASET_FILE',
            datasetId,
            fileName: file.name,
            buffer,
          },
          [buffer]
        );

        activeTablesCache.set(datasetId, result.table);
        await saveProjectTable(project.id, result.table);

        const nextDatasets = project.datasets.map((d) => (d.id === datasetId ? result.meta : d));
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        set({ busyMessage: null });
        get().showToast(
          `Appended ${result.addedRows.toLocaleString()} rows to "${result.meta.name}" (now ${result.meta.rowCount.toLocaleString()} total)!`,
          'success'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Append failed.', 'error');
      }
    },

    deduplicateDataset: async (datasetId) => {
      const project = get().activeProject;
      if (!project) return;
      set({ busyMessage: 'Scanning for duplicate rows...' });
      try {
        const result = await engineClient.request({
          type: 'DEDUPLICATE_DATASET',
          datasetId,
        });
        if (result.removedCount === 0) {
          set({ busyMessage: null });
          get().showToast('No duplicate rows found — dataset is already unique!', 'info');
          return;
        }
        activeTablesCache.set(datasetId, result.table);
        await saveProjectTable(project.id, result.table);
        const nextDatasets = project.datasets.map((d) => (d.id === datasetId ? result.meta : d));
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        set({ busyMessage: null });
        get().showToast(
          `Removed ${result.removedCount.toLocaleString()} duplicate row${result.removedCount > 1 ? 's' : ''}!`,
          'success'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(err instanceof Error ? err.message : 'Deduplication failed.', 'error');
      }
    },

    fillNulls: async (datasetId, columnId, fillValue) => {
      const project = get().activeProject;
      if (!project) return;
      try {
        const res = await engineClient.request({
          type: 'FILL_NULLS',
          datasetId,
          columnId,
          fillValue,
        });
        const cachedTable = activeTablesCache.get(datasetId);
        if (cachedTable) {
          cachedTable.columns[columnId] = res.normalized;
          await saveProjectTable(project.id, cachedTable);
        }
        const nextDatasets = project.datasets.map((d) =>
          d.id === datasetId
            ? { ...d, columns: d.columns.map((c) => (c.id === columnId ? res.schema : c)) }
            : d
        );
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        get().showToast(
          res.filledCount > 0
            ? `Filled ${res.filledCount.toLocaleString()} empty cell${res.filledCount > 1 ? 's' : ''} with "${fillValue}".`
            : `No empty cells found in "${res.schema.label}".`,
          'success'
        );
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Fill empty values failed.', 'error');
      }
    },

    cleanColumn: async (datasetId, columnId) => {
      const project = get().activeProject;
      if (!project) return;
      try {
        const res = await engineClient.request({
          type: 'CLEAN_COLUMN',
          datasetId,
          columnId,
        });
        const cachedTable = activeTablesCache.get(datasetId);
        if (cachedTable) {
          cachedTable.columns[columnId] = res.normalized;
          await saveProjectTable(project.id, cachedTable);
        }
        const nextDatasets = project.datasets.map((d) =>
          d.id === datasetId
            ? { ...d, columns: d.columns.map((c) => (c.id === columnId ? res.schema : c)) }
            : d
        );
        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        get().showToast(
          res.fixedCount > 0
            ? `Cleaned ${res.fixedCount.toLocaleString()} value${res.fixedCount > 1 ? 's' : ''} in "${res.schema.label}" (trimmed whitespace & merged casing duplicates).`
            : `"${res.schema.label}" is already clean!`,
          'success'
        );
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'Clean column failed.', 'error');
      }
    },

    exportDatasetCsv: async (datasetId, search = '') => {
      const project = get().activeProject;
      if (!project) return;
      const ds = project.datasets.find((d) => d.id === datasetId);
      if (!ds) return;
      try {
        const { csv, rowCount } = await engineClient.request({
          type: 'EXPORT_CSV',
          datasetId,
          relationships: [],
          filters: [],
          search,
        });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${ds.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'dataset'}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        get().showToast(`Exported ${rowCount.toLocaleString()} rows to CSV.`, 'success');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'CSV export failed.', 'error');
      }
    },

    exportWidgetTableCsv: async (widget, search = '') => {
      const project = get().activeProject;
      if (!project) return;
      try {
        const { csv, rowCount } = await engineClient.request({
          type: 'EXPORT_CSV',
          datasetId: widget.datasetId,
          relationships: project.relationships,
          filters: project.filters,
          localFilters: widget.query.localFilters,
          columnIds: widget.query.tableColumns,
          search,
        });
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${widget.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'table'}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        get().showToast(`Exported ${rowCount.toLocaleString()} filtered rows to CSV.`, 'success');
      } catch (err) {
        get().showToast(err instanceof Error ? err.message : 'CSV export failed.', 'error');
      }
    },

    removeDataset: async (datasetId) => {
      const project = get().activeProject;
      if (!project) return;
      await engineClient.request({ type: 'REMOVE_DATASET', datasetId });
      await deleteProjectTable(project.id, datasetId);
      activeTablesCache.delete(datasetId);

      const nextDatasets = project.datasets.filter((d) => d.id !== datasetId);
      const nextRelationships = project.relationships.filter(
        (r) => r.fromDatasetId !== datasetId && r.toDatasetId !== datasetId
      );
      const nextFilters = project.filters.filter((f) => f.datasetId !== datasetId);
      const nextWidgets = project.widgets.filter((w) => w.datasetId !== datasetId);

      commitProject(
        {
          ...project,
          datasets: nextDatasets,
          relationships: nextRelationships,
          filters: nextFilters,
          widgets: nextWidgets,
        },
        { recordHistory: true, bumpEngine: true, persistNow: true }
      );

      set({
        selectedDatasetId: nextDatasets[0]?.id ?? null,
        selectedWidgetId: null,
      });
      await get().refreshSuggestions();
      get().showToast('Dataset removed.', 'info');
    },

    updateColumnMeta: async (datasetId, columnId, patch) => {
      const project = get().activeProject;
      if (!project) return;
      const ds = project.datasets.find((d) => d.id === datasetId);
      if (!ds) return;
      const existing = ds.columns.find((c) => c.id === columnId);
      if (!existing) return;

      let updatedCol: ColumnSchema = {
        ...existing,
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.format !== undefined ? { format: patch.format } : {}),
        ...(patch.defaultAggregation !== undefined
          ? { defaultAggregation: patch.defaultAggregation }
          : {}),
        ...(patch.overrideDateSubtype !== undefined
          ? { overrideDateSubtype: patch.overrideDateSubtype }
          : {}),
      };

      if (patch.overrideType && patch.overrideType !== getEffectiveType(existing)) {
        const res = await engineClient.request({
          type: 'REPROFILE_COLUMN',
          datasetId,
          columnId,
          overrideType: patch.overrideType,
        });
        updatedCol = {
          ...res.schema,
          label: patch.label ?? existing.label,
          format: patch.format ?? res.schema.format,
          ...(patch.overrideDateSubtype !== undefined
            ? { overrideDateSubtype: patch.overrideDateSubtype }
            : {}),
        };
        const cachedTable = activeTablesCache.get(datasetId);
        if (cachedTable) {
          cachedTable.columns[columnId] = res.normalized;
          await saveProjectTable(project.id, cachedTable);
        }
      }

      const nextDatasets = project.datasets.map((d) =>
        d.id === datasetId
          ? { ...d, columns: d.columns.map((c) => (c.id === columnId ? updatedCol : c)) }
          : d
      );

      await engineClient.request({ type: 'SYNC_STATE', datasets: nextDatasets });
      commitProject({ ...project, datasets: nextDatasets }, { recordHistory: true, bumpEngine: true });
    },

    addCalculatedColumn: async (datasetId, label, formula, overrideType) => {
      const project = get().activeProject;
      if (!project) return;
      const columnId = `calc_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36).slice(-4)}`;

      const res = await engineClient.request({
        type: 'CREATE_CALCULATED_COLUMN',
        datasetId,
        columnId,
        label,
        formula,
        overrideType,
      });

      const cachedTable = activeTablesCache.get(datasetId);
      if (cachedTable) {
        cachedTable.columns[columnId] = res.values;
        await saveProjectTable(project.id, cachedTable);
      }

      const nextDatasets = project.datasets.map((d) =>
        d.id === datasetId ? { ...d, columns: [...d.columns, res.schema] } : d
      );

      commitProject({ ...project, datasets: nextDatasets }, { recordHistory: true, bumpEngine: true, persistNow: true });
      get().showToast(`Calculated column "${label}" added!`, 'success');
    },

    removeCalculatedColumn: async (datasetId, columnId) => {
      const project = get().activeProject;
      if (!project) return;

      const cachedTable = activeTablesCache.get(datasetId);
      if (cachedTable) {
        delete cachedTable.columns[columnId];
        await saveProjectTable(project.id, cachedTable);
      }

      const nextDatasets = project.datasets.map((d) =>
        d.id === datasetId
          ? { ...d, columns: d.columns.filter((c) => c.id !== columnId) }
          : d
      );

      await engineClient.request({
        type: 'SYNC_STATE',
        datasets: nextDatasets,
        tables: Array.from(activeTablesCache.values()),
      });

      commitProject({ ...project, datasets: nextDatasets }, { recordHistory: true, bumpEngine: true, persistNow: true });
      get().showToast('Calculated field removed.', 'info');
    },

    updateDatasetModelPosition: (datasetId, pos) => {
      const project = get().activeProject;
      if (!project) return;
      const nextDatasets = project.datasets.map((d) =>
        d.id === datasetId ? { ...d, modelPosition: pos } : d
      );
      commitProject({ ...project, datasets: nextDatasets }, { recordHistory: false, bumpEngine: false });
    },

    refreshSuggestions: async () => {
      const project = get().activeProject;
      if (!project) return;
      const suggestions = await engineClient.request({
        type: 'SUGGEST_RELATIONSHIPS',
        existingRelationships: project.relationships,
      });
      set({ relationshipSuggestions: suggestions });
    },

    addRelationship: async (input) => {
      const project = get().activeProject;
      if (!project) return { ok: false, error: 'No active workspace.' };

      const validation = validateRelationship(project.relationships, {
        fromDatasetId: input.fromDatasetId,
        fromColumnId: input.fromColumnId,
        toDatasetId: input.toDatasetId,
        toColumnId: input.toColumnId,
        cardinality: 'many_to_one',
        filterDirection: input.filterDirection ?? 'single',
      });

      if (!validation.valid) {
        get().showToast(validation.error ?? 'Invalid relationship.', 'error');
        return { ok: false, error: validation.error };
      }

      const match = await engineClient.request({
        type: 'ANALYZE_RELATIONSHIP',
        fromDatasetId: input.fromDatasetId,
        fromColumnId: input.fromColumnId,
        toDatasetId: input.toDatasetId,
        toColumnId: input.toColumnId,
      });

      const rel: DatasetRelationship = {
        id: makeId('rel'),
        fromDatasetId: input.fromDatasetId,
        fromColumnId: input.fromColumnId,
        toDatasetId: input.toDatasetId,
        toColumnId: input.toColumnId,
        cardinality: match.cardinality,
        filterDirection: input.filterDirection ?? 'single',
        matchRate: match.matchRate,
        matchedCount: match.matchedCount,
        totalCount: match.totalCount,
        unmatchedSamples: match.unmatchedSamples,
      };

      commitProject(
        { ...project, relationships: [...project.relationships, rel] },
        { recordHistory: true, bumpEngine: true, persistNow: true }
      );
      await get().refreshSuggestions();
      get().showToast(
        `Linked datasets (${Math.round(match.matchRate * 100)}% key match). Cross-dataset filters & charts are now live!`,
        'success'
      );
      return { ok: true };
    },

    updateRelationship: async (relId, patch) => {
      const project = get().activeProject;
      if (!project) return;
      const nextRels = project.relationships.map((r) => (r.id === relId ? { ...r, ...patch } : r));
      commitProject({ ...project, relationships: nextRels }, { recordHistory: true, bumpEngine: true });
    },

    removeRelationship: async (relId) => {
      const project = get().activeProject;
      if (!project) return;
      const nextRels = project.relationships.filter((r) => r.id !== relId);
      commitProject({ ...project, relationships: nextRels }, { recordHistory: true, bumpEngine: true });
      await get().refreshSuggestions();
      get().showToast('Relationship removed.', 'info');
    },

    autoLayoutModel: () => {
      const project = get().activeProject;
      if (!project || project.datasets.length === 0) return;

      // Identify "many"-side (fact) tables vs "one"-side (dimension) tables
      const manySideIds = new Set<string>();
      const oneSideIds = new Set<string>();
      for (const rel of project.relationships) {
        if (rel.cardinality === 'many_to_one') {
          manySideIds.add(rel.fromDatasetId);
          oneSideIds.add(rel.toDatasetId);
        } else if (rel.cardinality === 'one_to_many') {
          oneSideIds.add(rel.fromDatasetId);
          manySideIds.add(rel.toDatasetId);
        }
      }

      const leftGroup: DatasetMeta[] = [];
      const rightGroup: DatasetMeta[] = [];
      const unlinked: DatasetMeta[] = [];

      for (const ds of project.datasets) {
        if (manySideIds.has(ds.id) && !oneSideIds.has(ds.id)) {
          leftGroup.push(ds);
        } else if (oneSideIds.has(ds.id)) {
          rightGroup.push(ds);
        } else {
          unlinked.push(ds);
        }
      }

      if (leftGroup.length === 0 && rightGroup.length === 0) {
        // Simple clean grid if no links yet
        const positioned = project.datasets.map((ds, idx) => ({
          ...ds,
          modelPosition: {
            x: 70 + (idx % 3) * 340,
            y: 70 + Math.floor(idx / 3) * 340,
          },
        }));
        commitProject({ ...project, datasets: positioned }, { recordHistory: false, bumpEngine: false });
        return;
      }

      const posMap = new Map<string, { x: number; y: number }>();
      let leftY = 80;
      for (const ds of leftGroup) {
        posMap.set(ds.id, { x: 80, y: leftY });
        leftY += Math.max(240, 70 + ds.columns.length * 32);
      }

      let rightY = 40;
      for (const ds of rightGroup) {
        posMap.set(ds.id, { x: 560, y: rightY });
        rightY += Math.max(220, 70 + ds.columns.length * 32);
      }

      let extraY = Math.max(leftY, 80);
      for (const ds of unlinked) {
        posMap.set(ds.id, { x: 80, y: extraY });
        extraY += Math.max(220, 70 + ds.columns.length * 32);
      }

      const nextDatasets = project.datasets.map((ds) => ({
        ...ds,
        modelPosition: posMap.get(ds.id) ?? ds.modelPosition,
      }));
      commitProject({ ...project, datasets: nextDatasets }, { recordHistory: false, bumpEngine: false });
    },

    addFilter: async (datasetId, columnId) => {
      const project = get().activeProject;
      if (!project) return;
      const ds = project.datasets.find((d) => d.id === datasetId);
      const col = ds?.columns.find((c) => c.id === columnId);
      if (!ds || !col) return;

      // Prevent exact duplicate filter
      if (project.filters.some((f) => f.datasetId === datasetId && f.columnId === columnId)) {
        get().showToast(`Filter for "${col.label}" is already on the filter bar.`, 'info');
        return;
      }

      const effType = getEffectiveType(col);
      let filterType: GlobalFilter['type'] = 'category_multi';
      let initValue: FilterValue = [];
      if (effType === 'date') {
        filterType = 'date_range';
        initValue = { start: null, end: null };
      } else if (effType === 'number' || effType === 'currency' || effType === 'percentage') {
        filterType = 'number_range';
        initValue = { min: null, max: null };
      }

      const newFilter: GlobalFilter = {
        id: makeId('flt'),
        datasetId,
        columnId,
        type: filterType,
        label: project.datasets.length > 1 ? `${ds.name} · ${col.label}` : col.label,
        value: initValue,
      };

      commitProject(
        { ...project, filters: [...project.filters, newFilter] },
        { recordHistory: true, bumpEngine: true }
      );
    },

    updateFilterValue: (filterId, value) => {
      const project = get().activeProject;
      if (!project) return;
      const nextFilters = project.filters.map((f) => (f.id === filterId ? { ...f, value } : f));
      commitProject({ ...project, filters: nextFilters }, { recordHistory: false, bumpEngine: true });
    },

    clearFilterValue: (filterId) => {
      const project = get().activeProject;
      if (!project) return;
      const nextFilters = project.filters.map((f) => {
        if (f.id !== filterId) return f;
        if (f.type === 'date_range') return { ...f, value: { start: null, end: null } };
        if (f.type === 'number_range') return { ...f, value: { min: null, max: null } };
        return { ...f, value: [] };
      });
      commitProject({ ...project, filters: nextFilters }, { recordHistory: false, bumpEngine: true });
    },

    toggleCrossFilter: (datasetId, columnId, value) => {
      const project = get().activeProject;
      if (!project) return;
      const ds = project.datasets.find((d) => d.id === datasetId);
      const col = ds?.columns.find((c) => c.id === columnId);
      if (!ds || !col) return;

      const existing = project.filters.find(
        (f) => f.datasetId === datasetId && f.columnId === columnId && f.type === 'category_multi'
      );

      if (existing) {
        const curr = Array.isArray(existing.value) ? (existing.value as string[]) : [];
        const isSameSingle = curr.length === 1 && curr[0] === value;
        const nextVal = isSameSingle ? [] : [value];
        const nextFilters = project.filters.map((f) =>
          f.id === existing.id ? { ...f, value: nextVal } : f
        );
        commitProject({ ...project, filters: nextFilters }, { recordHistory: false, bumpEngine: true });
        get().showToast(
          isSameSingle
            ? `Cleared cross-filter on ${col.label}`
            : `Cross-filtered dashboard by ${col.label} = "${value}" (click again to clear)`,
          'info'
        );
        return;
      }

      const created: GlobalFilter = {
        id: makeId('flt'),
        datasetId,
        columnId,
        type: 'category_multi',
        label: project.datasets.length > 1 ? `${ds.name} · ${col.label}` : col.label,
        value: [value],
      };
      commitProject(
        { ...project, filters: [...project.filters, created] },
        { recordHistory: false, bumpEngine: true }
      );
      get().showToast(
        `Cross-filtered dashboard by ${col.label} = "${value}" (click again to clear)`,
        'info'
      );
    },

    removeFilter: (filterId) => {
      const project = get().activeProject;
      if (!project) return;
      const nextFilters = project.filters.filter((f) => f.id !== filterId);
      commitProject({ ...project, filters: nextFilters }, { recordHistory: true, bumpEngine: true });
    },

    clearAllFilters: () => {
      const project = get().activeProject;
      if (!project) return;
      const cleared = project.filters.map((f) => {
        if (f.type === 'date_range') return { ...f, value: { start: null, end: null } };
        if (f.type === 'number_range') return { ...f, value: { min: null, max: null } };
        return { ...f, value: [] };
      });
      commitProject({ ...project, filters: cleared }, { recordHistory: false, bumpEngine: true });
    },

    toggleInsights: () => set((s) => ({ showInsights: !s.showInsights })),

    setActivePage: (pageId) => set({ activePageId: pageId, selectedWidgetId: null }),

    addPage: (name) => {
      const project = get().activeProject;
      if (!project) return;
      const pages = getProjectPages(project);
      const newPage: DashboardPage = {
        id: makeId('page'),
        name: name?.trim() || `Page ${pages.length + 1}`,
      };
      commitProject(
        { ...project, pages: [...pages, newPage] },
        { recordHistory: true, bumpEngine: false, persistNow: true }
      );
      set({ activePageId: newPage.id, selectedWidgetId: null, activeView: 'dashboard' });
    },

    renamePage: (pageId, name) => {
      const project = get().activeProject;
      const trimmed = name.trim();
      if (!project || !trimmed) return;
      const pages = getProjectPages(project).map((p) =>
        p.id === pageId ? { ...p, name: trimmed } : p
      );
      commitProject({ ...project, pages }, { recordHistory: false, bumpEngine: false, persistNow: true });
    },

    deletePage: (pageId) => {
      const project = get().activeProject;
      if (!project) return;
      const pages = getProjectPages(project);
      if (pages.length <= 1) return;
      const remaining = pages.filter((p) => p.id !== pageId);
      const fallbackId = remaining[0].id;
      const nextWidgets = project.widgets.map((w) =>
        getWidgetPageId(w, pages) === pageId ? { ...w, pageId: fallbackId } : w
      );
      commitProject(
        { ...project, pages: remaining, widgets: nextWidgets },
        { recordHistory: true, bumpEngine: false, persistNow: true }
      );
      if (get().activePageId === pageId) {
        set({ activePageId: fallbackId, selectedWidgetId: null });
      }
      get().showToast(`Deleted page and moved its widgets to "${remaining[0].name}".`, 'info');
    },

    moveWidgetToPage: (widgetId, targetPageId) => {
      const project = get().activeProject;
      if (!project) return;
      const pages = getProjectPages(project);
      const pageWidgets = project.widgets.filter((w) => getWidgetPageId(w, pages) === targetPageId);
      const nextWidgets = project.widgets.map((w) =>
        w.id === widgetId
          ? { ...w, pageId: targetPageId, layout: { ...w.layout, y: findNextWidgetY(pageWidgets) } }
          : w
      );
      commitProject(
        { ...project, pages, widgets: nextWidgets },
        { recordHistory: true, bumpEngine: false, persistNow: true }
      );
      set({ activePageId: targetPageId, selectedWidgetId: widgetId });
      const targetName = pages.find((p) => p.id === targetPageId)?.name ?? 'page';
      get().showToast(`Moved widget to "${targetName}".`, 'info');
    },

    addWidget: (type, datasetId) => {
      const project = get().activeProject;
      if (!project || project.datasets.length === 0) {
        get().showToast('Upload a dataset first before adding widgets.', 'error');
        return;
      }
      const ds =
        project.datasets.find((d) => d.id === datasetId) ??
        project.datasets.find((d) => d.id === get().selectedDatasetId) ??
        project.datasets[0];

      const pages = getProjectPages(project);
      const currentPageId = pages.some((p) => p.id === get().activePageId)
        ? get().activePageId
        : pages[0].id;
      const pageWidgets = project.widgets.filter((w) => getWidgetPageId(w, pages) === currentPageId);

      const widget = { ...buildDefaultWidget(type, ds, pageWidgets), pageId: currentPageId };
      commitProject(
        { ...project, pages, widgets: [...project.widgets, widget] },
        { recordHistory: true, bumpEngine: true }
      );
      set({
        selectedWidgetId: widget.id,
        activePageId: currentPageId,
        activeView: 'dashboard',
        presentMode: false,
      });
    },

    addCategoryKpiRow: (params) => {
      const project = get().activeProject;
      if (!project || params.values.length === 0) return;
      const primaryDataset = project.datasets.find((d) => d.id === params.primaryDatasetId);
      const categoryDataset = project.datasets.find((d) => d.id === params.categoryDatasetId);
      const categoryColumn = categoryDataset?.columns.find((c) => c.id === params.categoryColumnId);
      const metricColumn = primaryDataset?.columns.find((c) => c.id === params.metricColumnId);
      if (!primaryDataset || !categoryDataset || !categoryColumn || !metricColumn) return;

      const pages = getProjectPages(project);
      const currentPageId = pages.some((p) => p.id === get().activePageId)
        ? get().activePageId
        : pages[0].id;
      const pageWidgets = project.widgets.filter((w) => getWidgetPageId(w, pages) === currentPageId);

      const created = buildCategoryKpiWidgets({
        primaryDataset,
        categoryDataset,
        categoryColumn,
        metricColumn,
        agg: params.agg,
        values: params.values,
        displayMode: params.displayMode,
        startY: findNextWidgetY(pageWidgets),
      }).map((w) => ({ ...w, pageId: currentPageId }));

      commitProject(
        { ...project, pages, widgets: [...project.widgets, ...created] },
        { recordHistory: true, bumpEngine: true, persistNow: true }
      );
      set({
        activeView: 'dashboard',
        activePageId: currentPageId,
        presentMode: false,
        selectedWidgetId: created[0]?.id ?? null,
      });
      get().showToast(
        `Added ${created.length} conditional KPI card${created.length > 1 ? 's' : ''} split by ${categoryColumn.label}!`,
        'success'
      );
    },

    updateWidget: (widgetId, updater) => {
      const project = get().activeProject;
      if (!project) return;
      const nextWidgets = project.widgets.map((w) => (w.id === widgetId ? updater(w) : w));
      commitProject({ ...project, widgets: nextWidgets }, { recordHistory: true, bumpEngine: true });
    },

    updateWidgetLayouts: (layouts) => {
      const project = get().activeProject;
      if (!project) return;
      const byId = new Map(layouts.map((l) => [l.i, l]));
      let changed = false;
      const nextWidgets = project.widgets.map((w) => {
        const l = byId.get(w.id);
        if (!l) return w;
        if (
          w.layout.x === l.x &&
          w.layout.y === l.y &&
          w.layout.w === l.w &&
          w.layout.h === l.h
        ) {
          return w;
        }
        changed = true;
        return { ...w, layout: { x: l.x, y: l.y, w: l.w, h: l.h } };
      });
      if (!changed) return;
      commitProject({ ...project, widgets: nextWidgets }, { recordHistory: true, bumpEngine: false });
    },

    duplicateWidget: (widgetId) => {
      const project = get().activeProject;
      if (!project) return;
      const source = project.widgets.find((w) => w.id === widgetId);
      if (!source) return;
      const pages = getProjectPages(project);
      const currentPageId = pages.some((p) => p.id === get().activePageId)
        ? get().activePageId
        : pages[0].id;
      const pageWidgets = project.widgets.filter((w) => getWidgetPageId(w, pages) === currentPageId);
      const copy: WidgetConfig = {
        ...JSON.parse(JSON.stringify(source)),
        id: makeId('w'),
        pageId: currentPageId,
        title: `${source.title} (Copy)`,
        layout: {
          ...source.layout,
          y: findNextWidgetY(pageWidgets),
        },
      };
      commitProject(
        { ...project, widgets: [...project.widgets, copy] },
        { recordHistory: true, bumpEngine: true }
      );
      set({ selectedWidgetId: copy.id });
    },

    removeWidget: (widgetId) => {
      const project = get().activeProject;
      if (!project) return;
      commitProject(
        { ...project, widgets: project.widgets.filter((w) => w.id !== widgetId) },
        { recordHistory: true, bumpEngine: false }
      );
      if (get().selectedWidgetId === widgetId) set({ selectedWidgetId: null });
    },

    runAutoDashboard: async (mode = 'replace', primaryDatasetId) => {
      const project = get().activeProject;
      if (!project || project.datasets.length === 0) {
        get().showToast('Upload at least one dataset to auto-generate a dashboard.', 'error');
        return;
      }

      const plan = await engineClient.request({
        type: 'GENERATE_AUTO_DASHBOARD',
        relationships: project.relationships,
        primaryDatasetId,
      });

      const pages = getProjectPages(project);
      const currentPageId = pages.some((p) => p.id === get().activePageId)
        ? get().activePageId
        : pages[0].id;
      const planWidgets = plan.widgets.map((w) => ({ ...w, pageId: currentPageId }));

      let nextWidgets = [
        ...project.widgets.filter((w) => getWidgetPageId(w, pages) !== currentPageId),
        ...planWidgets,
      ];
      let nextFilters = plan.filters;

      if (mode === 'append' && project.widgets.length > 0) {
        const pageExisting = project.widgets.filter((w) => getWidgetPageId(w, pages) === currentPageId);
        const yOffset = findNextWidgetY(pageExisting);
        nextWidgets = [
          ...project.widgets,
          ...planWidgets.map((w) => ({
            ...w,
            layout: { ...w.layout, y: w.layout.y + yOffset },
          })),
        ];
        const existingKeys = new Set(project.filters.map((f) => `${f.datasetId}::${f.columnId}`));
        nextFilters = [
          ...project.filters,
          ...plan.filters.filter((f) => !existingKeys.has(`${f.datasetId}::${f.columnId}`)),
        ];
      }

      commitProject(
        { ...project, pages, widgets: nextWidgets, filters: nextFilters },
        { recordHistory: true, bumpEngine: true, persistNow: true }
      );
      set({ activeView: 'dashboard', activePageId: currentPageId, selectedWidgetId: null });
      get().showToast(
        `Generated ${plan.widgets.length} smart widgets & ${plan.filters.length} filters!`,
        'success'
      );
    },

    refreshCustomMapPacks: async () => {
      const packs = await listCustomMapPacks().catch(() => []);
      set({ customMapPacks: packs });
    },

    uploadCustomMapPack: async (file) => {
      try {
        const text = await file.text();
        const { validateAndInspectCustomMapFile } = await import('@/engine/maps/mapPacks');
        const { meta, rawJson } = validateAndInspectCustomMapFile(file.name, text);
        await saveCustomMapPack(meta, rawJson);
        set((s) => ({ customMapPacks: [meta, ...s.customMapPacks] }));
        get().showToast(
          `Imported map pack "${meta.label}" (${meta.featureCount} features).`,
          'success'
        );
        return meta;
      } catch (err) {
        get().showToast(
          err instanceof Error ? err.message : 'Failed to import TopoJSON/GeoJSON map pack.',
          'error'
        );
        return null;
      }
    },

    removeCustomMapPack: async (packId) => {
      await deleteCustomMapPack(packId);
      set((s) => ({ customMapPacks: s.customMapPacks.filter((p) => p.id !== packId) }));
      get().showToast('Custom map pack removed.', 'info');
    },

    getDatasetRowsForMl: (datasetId) => {
      const project = get().activeProject;
      const ds = project?.datasets.find((d) => d.id === datasetId);
      const table = activeTablesCache.get(datasetId);
      if (!ds || !table) return null;
      const colIds = ds.columns.map((c) => c.id);
      const rows: Record<string, CellValue>[] = new Array(table.rowCount);
      for (let i = 0; i < table.rowCount; i++) {
        const row: Record<string, CellValue> = {};
        for (const cid of colIds) {
          row[cid] = table.columns[cid]?.[i] ?? null;
        }
        rows[i] = row;
      }
      return { rows, rowCount: table.rowCount };
    },

    createDatasetFromMlResult: async ({
      name,
      sourceDatasetId,
      extraColumns,
      includeSourceColumns = true,
      autoLink = false,
      navigateTo = 'data',
    }) => {
      const project = get().activeProject;
      if (!project) return null;
      const srcDs = project.datasets.find((d) => d.id === sourceDatasetId);
      const srcTable = activeTablesCache.get(sourceDatasetId);
      if (!srcDs || !srcTable) {
        get().showToast('Source dataset table is not loaded.', 'error');
        return null;
      }

      set({ busyMessage: `Creating ML table "${name}"...` });
      try {
        const newDatasetId = makeId('ds');
        const columnNames: string[] = [];
        const rawColumns: Record<string, unknown[]> = {};
        const usedIds = new Set<string>();
        const labelsByName: Record<string, string> = {};
        const overridesByName: Record<string, SemanticType | undefined> = {};

        const idCol = srcDs.columns.find((c) => getEffectiveType(c) === 'id');

        if (includeSourceColumns) {
          for (const col of srcDs.columns) {
            columnNames.push(col.name);
            usedIds.add(col.name.toLowerCase());
            rawColumns[col.name] = [...(srcTable.columns[col.id] ?? new Array(srcTable.rowCount).fill(null))];
            labelsByName[col.name] = col.label;
            if (col.overrideType) overridesByName[col.name] = col.overrideType;
          }
        } else if (idCol) {
          columnNames.push(idCol.name);
          usedIds.add(idCol.name.toLowerCase());
          rawColumns[idCol.name] = [...(srcTable.columns[idCol.id] ?? new Array(srcTable.rowCount).fill(null))];
          labelsByName[idCol.name] = idCol.label;
          overridesByName[idCol.name] = 'id';
        }

        for (const extra of extraColumns) {
          let colName = extra.name;
          let idx = 2;
          while (usedIds.has(colName.toLowerCase())) {
            colName = `${extra.name}_${idx++}`;
          }
          usedIds.add(colName.toLowerCase());
          columnNames.push(colName);
          rawColumns[colName] = extra.values;
          labelsByName[colName] = extra.label;
          if (extra.overrideType) overridesByName[colName] = extra.overrideType;
        }

        const slotIdx = project.datasets.length;
        const profiled = profileRawTable({
          datasetId: newDatasetId,
          name: name.trim() || `${srcDs.name} — ML Results`,
          sourceType: 'sample',
          columnNames,
          rawColumns,
          rowCount: srcTable.rowCount,
          modelPosition: {
            x: 80 + (slotIdx % 3) * 340,
            y: 80 + Math.floor(slotIdx / 3) * 280,
          },
        });

        // Apply custom labels & semantic overrides cleanly
        profiled.meta.columns = profiled.meta.columns.map((col) => {
          const overrideType = overridesByName[col.name];
          const lbl = labelsByName[col.name] ?? col.label;
          if (overrideType && overrideType !== col.detectedType) {
            const re = profileColumnValues(col.id, col.name, rawColumns[col.name], srcTable.rowCount, {
              overrideType,
              label: lbl,
            });
            profiled.table.columns[col.id] = re.normalized;
            return re.schema;
          }
          return { ...col, label: lbl };
        });

        activeTablesCache.set(newDatasetId, profiled.table);
        await saveProjectTable(project.id, profiled.table);

        const nextDatasets = [...project.datasets, profiled.meta];
        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: nextDatasets,
          tables: Array.from(activeTablesCache.values()),
        });

        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );

        if (autoLink && idCol) {
          const newIdCol = profiled.meta.columns.find((c) => c.name === idCol.name);
          if (newIdCol) {
            await get().addRelationship({
              fromDatasetId: newDatasetId,
              fromColumnId: newIdCol.id,
              toDatasetId: srcDs.id,
              toColumnId: idCol.id,
              filterDirection: 'single',
            });
          }
        }

        await get().refreshSuggestions();
        set({
          busyMessage: null,
          selectedDatasetId: newDatasetId,
          ...(navigateTo === 'data' ? { activeView: 'data' as AppView } : {}),
        });

        if (navigateTo === 'dashboard') {
          await get().runAutoDashboard('replace', newDatasetId);
        }

        get().showToast(
          `Created new table "${profiled.meta.name}" (${profiled.meta.rowCount.toLocaleString()} rows · ${profiled.meta.columns.length} cols)!`,
          'success'
        );
        return profiled.meta;
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(
          err instanceof Error ? err.message : 'Failed to create ML result table.',
          'error'
        );
        return null;
      }
    },

    appendColumnsToDataset: async (datasetId, extraColumns) => {
      const project = get().activeProject;
      if (!project) return;
      const ds = project.datasets.find((d) => d.id === datasetId);
      const table = activeTablesCache.get(datasetId);
      if (!ds || !table) {
        get().showToast('Target dataset table is not loaded.', 'error');
        return;
      }

      set({ busyMessage: `Appending ${extraColumns.length} ML column(s)...` });
      try {
        const nextTable: ColumnarTable = {
          ...table,
          columns: { ...table.columns },
        };
        const nextCols = [...ds.columns];
        const usedIds = new Set(nextCols.map((c) => c.id));

        for (const extra of extraColumns) {
          let colId = extra.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_|_$/g, '') || 'ml_col';
          let idx = 2;
          while (usedIds.has(colId)) {
            colId = `${colId}_${idx++}`;
          }
          usedIds.add(colId);
          const re = profileColumnValues(colId, colId, extra.values, table.rowCount, {
            overrideType: extra.overrideType,
            label: extra.label,
          });
          nextTable.columns[colId] = re.normalized;
          nextCols.push(re.schema);
        }

        activeTablesCache.set(datasetId, nextTable);
        await saveProjectTable(project.id, nextTable);

        const nextDatasets = project.datasets.map((d) =>
          d.id === datasetId ? { ...d, columns: nextCols } : d
        );
        await engineClient.request({
          type: 'SYNC_STATE',
          datasets: nextDatasets,
          tables: Array.from(activeTablesCache.values()),
        });

        commitProject(
          { ...project, datasets: nextDatasets },
          { recordHistory: true, bumpEngine: true, persistNow: true }
        );
        set({ busyMessage: null });
        get().showToast(
          `Appended ${extraColumns.length} column${extraColumns.length > 1 ? 's' : ''} to "${ds.name}"!`,
          'success'
        );
      } catch (err) {
        set({ busyMessage: null });
        get().showToast(
          err instanceof Error ? err.message : 'Failed to append ML columns.',
          'error'
        );
      }
    },

    undo: () => {
      const { past, activeProject, future } = get();
      if (past.length === 0 || !activeProject) return;
      const previous = past[past.length - 1];
      set({
        activeProject: previous,
        past: past.slice(0, -1),
        future: [activeProject, ...future].slice(0, MAX_HISTORY),
        engineRevision: get().engineRevision + 1,
      });
      engineClient.request({ type: 'SYNC_STATE', datasets: previous.datasets }).catch(() => {});
      schedulePersist(previous);
    },

    redo: () => {
      const { past, activeProject, future } = get();
      if (future.length === 0 || !activeProject) return;
      const next = future[0];
      set({
        activeProject: next,
        past: [...past, activeProject].slice(-MAX_HISTORY),
        future: future.slice(1),
        engineRevision: get().engineRevision + 1,
      });
      engineClient.request({ type: 'SYNC_STATE', datasets: next.datasets }).catch(() => {});
      schedulePersist(next);
    },
  };
});

export function getTypeBadgeColor(type: SemanticType): string {
  switch (type) {
    case 'currency':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
    case 'number':
      return 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/25';
    case 'percentage':
      return 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/25';
    case 'date':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25';
    case 'category':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25';
    case 'id':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25';
    case 'boolean':
      return 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25';
    default:
      return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/25';
  }
}

export function getCardinalityLabel(card: RelationshipCardinality): string {
  switch (card) {
    case 'many_to_one':
      return 'N : 1';
    case 'one_to_many':
      return '1 : N';
    case 'one_to_one':
      return '1 : 1';
  }
}
