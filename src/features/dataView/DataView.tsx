import React, { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Database,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FilterX,
  FunctionSquare,
  GitBranch,
  Layers,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  Wrench,
} from 'lucide-react';
import type { CellValue, ColumnSchema, DatasetKind, DateSubtype } from '@/types/schema';
import {
  getEffectiveDatasetKind,
  getEffectiveDateSubtype,
  getEffectiveType,
} from '@/types/schema';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { engineClient } from '@/engine/worker/engineClient';
import { detectColumnReviewHint } from '@/engine/profiler/profiler';
import { formatValue } from '@/engine/utils/formatters';
import { CategorySubtypeBadge, TypeBadge } from '@/components/ui/TypeBadge';
import { CalculatedFieldModal } from '@/features/dataView/CalculatedFieldModal';
import { ColumnEditorModal } from '@/features/dataView/ColumnEditorModal';
import { PasteDataModal } from '@/features/dataView/PasteDataModal';
import { WrangleModal } from '@/features/dataView/WrangleModal';
import { CategoryKpiBuilderModal } from '@/features/dashboard/CategoryKpiBuilderModal';

const DATE_ROLE_BADGE: Record<DateSubtype, string> = {
  event_time: 'Event',
  snapshot_date: 'Snapshot',
  lifecycle_date: 'Lifecycle',
  attribute_date: 'Attribute',
};

const CATEGORY_BAR_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#0ea5e9', '#94a3b8'];
type SchemaFilterTab = 'all' | 'measure' | 'category' | 'date' | 'calculated';

const PREVIEW_PAGE_SIZE = 500;

export function DataView() {
  const {
    activeProject,
    selectedDatasetId,
    selectDataset,
    ingestFiles,
    ingestPastedData,
    openSetupWizard,
    setDatasetKind,
    applyWrangle,
    replaceDatasetFile,
    appendDatasetFile,
    deduplicateDataset,
    fillNulls,
    cleanColumn,
    exportDatasetCsv,
    removeDataset,
    updateColumnMeta,
    addCalculatedColumn,
    removeCalculatedColumn,
    runAutoDashboard,
    createSampleProject,
    relationshipSuggestions,
    setActiveView,
    engineRevision,
  } = useWorkspaceStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const appendInputRef = useRef<HTMLInputElement>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);

  const [dragging, setDragging] = useState(false);
  const [search, setSearch] = useState('');
  const [schemaSearch, setSchemaSearch] = useState('');
  const [schemaTab, setSchemaTab] = useState<SchemaFilterTab>('all');
  const [page, setPage] = useState(0);
  const [previewRows, setPreviewRows] = useState<Record<string, CellValue>[]>([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [showFormulaModal, setShowFormulaModal] = useState(false);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showWrangleModal, setShowWrangleModal] = useState(false);
  const [editingColumn, setEditingColumn] = useState<ColumnSchema | null>(null);
  const [categoryKpiTarget, setCategoryKpiTarget] = useState<{
    datasetId: string;
    columnId: string;
  } | null>(null);

  const datasets = activeProject?.datasets ?? [];
  const activeDataset =
    datasets.find((d) => d.id === selectedDatasetId) ?? datasets[0] ?? null;

  useEffect(() => {
    setPage(0);
  }, [activeDataset?.id, search]);

  useEffect(() => {
    if (!activeDataset) {
      setPreviewRows([]);
      setTotalMatched(0);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      engineClient
        .request(
          {
            type: 'GET_TABLE_PREVIEW',
            datasetId: activeDataset.id,
            search,
            offset: page * PREVIEW_PAGE_SIZE,
            limit: PREVIEW_PAGE_SIZE,
          },
          { channel: 'dataPreview' }
        )
        .then((res) => {
          if (!cancelled) {
            setPreviewRows(res.rows);
            setTotalMatched(res.totalMatched);
          }
        })
        .catch(() => {});
    }, search ? 160 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeDataset?.id, search, page, engineRevision]);

  const rowVirtualizer = useVirtualizer({
    count: previewRows.length,
    getScrollElement: () => tableContainerRef.current,
    estimateSize: () => 36,
    overscan: 12,
  });

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      await ingestFiles(files, { openSetupWizard: true });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length > 0) {
      await ingestFiles(files, { openSetupWizard: true });
    }
  };

  const handleReplaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && activeDataset) {
      await replaceDatasetFile(activeDataset.id, file);
    }
  };

  const handleAppendFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file && activeDataset) {
      await appendDatasetFile(activeDataset.id, file);
    }
  };

  const filteredSchemaColumns = (activeDataset?.columns ?? []).filter((col) => {
    const effType = getEffectiveType(col);
    if (schemaTab === 'measure' && col.role !== 'measure') return false;
    if (schemaTab === 'category' && effType !== 'category' && effType !== 'boolean') return false;
    if (schemaTab === 'date' && effType !== 'date') return false;
    if (schemaTab === 'calculated' && !col.isCalculated) return false;
    if (schemaSearch.trim()) {
      const q = schemaSearch.trim().toLowerCase();
      return col.label.toLowerCase().includes(q) || col.name.toLowerCase().includes(q);
    }
    return true;
  });

  const datasetReviewWarningCount = activeDataset
    ? activeDataset.columns.filter(
        (c) => detectColumnReviewHint(c, activeDataset.rowCount)?.severity === 'warn'
      ).length
    : 0;

  const totalPages = Math.max(1, Math.ceil(totalMatched / PREVIEW_PAGE_SIZE));

  return (
    <div
      className="flex h-full w-full overflow-hidden relative"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={handleDrop}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx,.xls,.json"
        multiple
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={replaceInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx,.xls,.json"
        onChange={handleReplaceFileChange}
        className="hidden"
      />
      <input
        ref={appendInputRef}
        type="file"
        accept=".csv,.tsv,.xlsx,.xls,.json"
        onChange={handleAppendFileChange}
        className="hidden"
      />

      {/* Drag Overlay */}
      {dragging && (
        <div className="absolute inset-0 z-40 bg-indigo-600/15 backdrop-blur-sm border-2 border-dashed border-indigo-500 flex items-center justify-center pointer-events-none">
          <div className="rounded-2xl bg-white dark:bg-slate-900 px-8 py-6 shadow-xl border border-indigo-500/40 text-center">
            <Upload className="w-8 h-8 text-indigo-500 mx-auto mb-2" />
            <div className="text-base font-semibold text-slate-900 dark:text-white">
              Drop CSV, Excel, or JSON files here
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Salman&apos;s Data Lab will automatically detect column types and profile your data
            </div>
          </div>
        </div>
      )}

      {/* Left Dataset Sidebar */}
      <aside className="w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-col">
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-indigo-500" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Datasets ({datasets.length})
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
            >
              <Upload className="w-3 h-3" />
              <span>Upload</span>
            </button>
            <button
              onClick={() => setShowPasteModal(true)}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
            >
              <ClipboardPaste className="w-3 h-3" />
              <span>Paste</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
          {datasets.map((ds) => {
            const selected = activeDataset?.id === ds.id;
            return (
              <div
                key={ds.id}
                onClick={() => selectDataset(ds.id)}
                className={`group flex items-start justify-between p-2.5 rounded-xl border cursor-pointer transition-all ${
                  selected
                    ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-300 dark:border-indigo-500/40 shadow-sm'
                    : 'bg-transparent border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <FileSpreadsheet
                      className={`w-3.5 h-3.5 shrink-0 ${
                        selected ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                      }`}
                    />
                    <span className="text-xs font-semibold truncate text-slate-900 dark:text-slate-100">
                      {ds.name}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{ds.rowCount.toLocaleString()} rows</span>
                    <span>·</span>
                    <span>{ds.columns.length} cols</span>
                    <span className="uppercase text-[9px] px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 font-mono">
                      {ds.sourceType}
                    </span>
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    removeDataset(ds.id);
                  }}
                  title="Remove dataset"
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-all"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}

          {datasets.length === 0 && (
            <div className="text-center py-8 px-3">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No datasets yet. Upload a CSV, Excel, or JSON file.
              </p>
            </div>
          )}
        </div>

        {/* Relationship suggestion nudge */}
        {relationshipSuggestions.length > 0 && (
          <div className="m-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
              <GitBranch className="w-3.5 h-3.5" />
              <span>
                {relationshipSuggestions.length} Link Suggestion
                {relationshipSuggestions.length > 1 ? 's' : ''}
              </span>
            </div>
            <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 mt-1">
              Matching keys were detected across your tables.
            </p>
            <button
              onClick={() => setActiveView('model')}
              className="mt-2 w-full py-1.5 text-xs font-semibold rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors"
            >
              Review in Model View
            </button>
          </div>
        )}
      </aside>

      {/* Main Data & Schema Panel */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-50/70 dark:bg-[#0b0f17]">
        {!activeDataset ? (
          <div className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-lg w-full rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111722] p-10 text-center shadow-sm">
              <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4">
                <Upload className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                Drop your spreadsheet or data file
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
                Supports <span className="font-medium text-slate-700 dark:text-slate-200">CSV, Excel (.xlsx/.xls), and JSON</span>. Everything runs locally in your browser — up to 100k rows with zero server uploads.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>Choose Files</span>
                </button>
                <button
                  onClick={() => setShowPasteModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <ClipboardPaste className="w-4 h-4 text-indigo-500" />
                  <span>Paste Table</span>
                </button>
                <button
                  onClick={() => createSampleProject()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  <Sparkles className="w-4 h-4 text-indigo-500" />
                  <span>Sample Workspace</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Top Action Bar */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {activeDataset.name}
                  </h2>
                  <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {activeDataset.rowCount.toLocaleString()} rows
                  </span>
                  <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {activeDataset.columns.length} columns
                  </span>
                  <select
                    value={getEffectiveDatasetKind(activeDataset)}
                    onChange={(e) =>
                      setDatasetKind(activeDataset.id, e.target.value as DatasetKind)
                    }
                    title="Dataset Type controls Auto-Dashboard charts, KPI trend defaults & Auto-Insights"
                    className="px-2.5 py-0.5 text-[11px] font-semibold rounded-full border border-indigo-300/70 dark:border-indigo-500/40 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="transactional">Mode: Event / Transaction</option>
                    <option value="roster">Mode: Point-in-Time Roster</option>
                    <option value="snapshot">Mode: Periodic Snapshot</option>
                  </select>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Click any column profile card below to rename, override detected types, or format numbers.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => openSetupWizard([activeDataset.id], 'review')}
                  title="Open the Data Setup Wizard to review column types, roles & IDs"
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                    datasetReviewWarningCount > 0
                      ? 'border-amber-400/70 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
                      : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Setup Wizard</span>
                  {datasetReviewWarningCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[10px] font-bold leading-none">
                      {datasetReviewWarningCount}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => setShowWrangleModal(true)}
                  title="Clean placeholders (like '-' to Empty), split columns, filter rows, or standardize text"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <Wrench className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Wrangle</span>
                </button>
                <button
                  onClick={() => replaceInputRef.current?.click()}
                  title="Replace this dataset with a newer CSV/Excel file while keeping calculated fields, links & widgets"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-slate-500" />
                  <span>Refresh</span>
                </button>
                <button
                  onClick={() => appendInputRef.current?.click()}
                  title="Stack/append rows from another CSV or Excel file with matching columns (e.g. Feb.csv onto Jan.csv)"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>Append</span>
                </button>
                <button
                  onClick={() => deduplicateDataset(activeDataset.id)}
                  title="Remove exact duplicate rows from this dataset"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <FilterX className="w-3.5 h-3.5 text-slate-500" />
                  <span>Dedup</span>
                </button>
                <button
                  onClick={() => exportDatasetCsv(activeDataset.id, search)}
                  title="Download current rows (including calculated columns) as CSV"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>CSV</span>
                </button>
                <button
                  onClick={() => setShowFormulaModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <FunctionSquare className="w-3.5 h-3.5 text-indigo-500" />
                  <span>+ Calculated Field</span>
                </button>
                <button
                  onClick={() => runAutoDashboard('replace', activeDataset.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>Auto-Build Dashboard</span>
                </button>
              </div>
            </div>

            {/* Detected Schema Profile Strip */}
            <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0e131d]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Detected Schema ({filteredSchemaColumns.length}/{activeDataset.columns.length})
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'measure', label: 'Measures' },
                        { id: 'category', label: 'Categories' },
                        { id: 'date', label: 'Dates' },
                        { id: 'calculated', label: 'Calculated' },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSchemaTab(t.id)}
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors ${
                          schemaTab === t.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="relative w-44">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={schemaSearch}
                    onChange={(e) => setSchemaSearch(e.target.value)}
                    placeholder="Find column..."
                    className="w-full pl-7 pr-2 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  />
                </div>
              </div>
              <div className="flex gap-2.5 overflow-x-auto pb-1.5">
                {filteredSchemaColumns.map((col) => {
                  const effType = getEffectiveType(col);
                  const fillPct =
                    activeDataset.rowCount > 0
                      ? Math.round((col.stats.nonNullCount / activeDataset.rowCount) * 100)
                      : 0;
                  const isCat = effType === 'category' || effType === 'boolean';
                  const topCats = col.stats.topCategories ?? [];
                  const hasHygieneIssues =
                    (col.stats.casingAnomalies ?? 0) > 0 || (col.stats.whitespaceAnomalies ?? 0) > 0;

                  return (
                    <div
                      key={col.id}
                      onClick={() => setEditingColumn(col)}
                      className="group shrink-0 w-56 text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141b27] p-2.5 hover:border-indigo-400 dark:hover:border-indigo-500/60 transition-all shadow-sm cursor-pointer flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                            {col.label}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            {isCat && (
                              <button
                                type="button"
                                title="Create KPI cards split by this category"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setCategoryKpiTarget({
                                    datasetId: activeDataset.id,
                                    columnId: col.id,
                                  });
                                }}
                                className="opacity-0 group-hover:opacity-100 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold hover:bg-indigo-500/25 transition-opacity"
                              >
                                <Layers className="w-2.5 h-2.5" />
                                <span>KPIs</span>
                              </button>
                            )}
                            <Settings2 className="w-3.5 h-3.5 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center gap-1 flex-wrap">
                          <TypeBadge type={effType} isCalculated={col.isCalculated} compact />
                          {effType === 'date' && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 text-[9px] font-semibold">
                              {DATE_ROLE_BADGE[getEffectiveDateSubtype(col)]}
                            </span>
                          )}
                          {isCat && col.stats.categorySubtype && (
                            <CategorySubtypeBadge subtype={col.stats.categorySubtype} />
                          )}
                          {hasHygieneIssues && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                cleanColumn(activeDataset.id, col.id);
                              }}
                              title="Click to trim whitespace & standardize casing duplicates in 1 click"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[9px] font-semibold hover:bg-amber-500 hover:text-slate-950 transition-colors"
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                              <span>Clean</span>
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="mt-2">
                        {isCat && topCats.length > 0 ? (
                          <>
                            {/* Mini stacked category distribution bar */}
                            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex gap-px">
                              {topCats.slice(0, 4).map((cat, idx) => (
                                <div
                                  key={cat.value}
                                  title={`${cat.value}: ${cat.count.toLocaleString()} (${cat.pct}%)`}
                                  style={{
                                    width: `${Math.max(4, cat.pct)}%`,
                                    backgroundColor: CATEGORY_BAR_COLORS[idx % CATEGORY_BAR_COLORS.length],
                                  }}
                                  className="h-full"
                                />
                              ))}
                            </div>
                            <div className="mt-1.5 flex items-center gap-1 flex-wrap">
                              {topCats.slice(0, 2).map((cat) => (
                                <span
                                  key={cat.value}
                                  className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90 text-[10px] text-slate-600 dark:text-slate-300 truncate max-w-[98px]"
                                  title={`${cat.value}: ${cat.pct}%`}
                                >
                                  {cat.value} <span className="opacity-65">{cat.pct}%</span>
                                </span>
                              ))}
                              {col.stats.uniqueCount > 2 && (
                                <span className="text-[10px] text-slate-400">
                                  +{col.stats.uniqueCount - 2}
                                </span>
                              )}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                              <span>{col.stats.uniqueCount.toLocaleString()} unique</span>
                              <span>{fillPct}% filled</span>
                            </div>
                            <div className="mt-1 h-1 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-indigo-500/70"
                                style={{ width: `${fillPct}%` }}
                              />
                            </div>
                            {(col.stats.minDate || col.stats.min !== undefined) && (
                              <div className="mt-1.5 text-[10px] font-mono text-slate-400 truncate">
                                {col.stats.minDate
                                  ? `${col.stats.minDate} → ${col.stats.maxDate}`
                                  : `${formatValue(col.stats.min, effType, col.format, true)} – ${formatValue(
                                      col.stats.max,
                                      effType,
                                      col.format,
                                      true
                                    )}`}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Preview Toolbar */}
            <div className="px-5 py-2.5 flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f]">
              <div className="relative w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search rows across all columns..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Showing{' '}
                  <strong className="text-slate-700 dark:text-slate-200">
                    {totalMatched === 0 ? 0 : page * PREVIEW_PAGE_SIZE + 1}–
                    {Math.min((page + 1) * PREVIEW_PAGE_SIZE, totalMatched)}
                  </strong>{' '}
                  of <strong className="text-slate-700 dark:text-slate-200">{totalMatched.toLocaleString()}</strong> rows
                </span>
                {totalPages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      disabled={page === 0}
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="px-1.5 font-mono text-[11px]">
                      {page + 1}/{totalPages}
                    </span>
                    <button
                      disabled={page + 1 >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                      className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Virtualized Table Preview */}
            <div ref={tableContainerRef} className="flex-1 overflow-auto bg-white dark:bg-[#0d121b]">
              <div style={{ minWidth: `${Math.max(700, activeDataset.columns.length * 165)}px` }}>
                {/* Sticky Header */}
                <div className="sticky top-0 z-10 flex border-b border-slate-200 dark:border-slate-800 bg-slate-100/95 dark:bg-[#141b27]/95 backdrop-blur-sm text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  <div className="w-12 shrink-0 px-3 py-2 text-right text-slate-400 border-r border-slate-200/70 dark:border-slate-800">
                    #
                  </div>
                  {activeDataset.columns.map((col) => (
                    <div
                      key={col.id}
                      onClick={() => setEditingColumn(col)}
                      className="flex-1 min-w-[155px] px-3 py-2 border-r border-slate-200/70 dark:border-slate-800 flex items-center justify-between gap-1 cursor-pointer hover:bg-slate-200/60 dark:hover:bg-slate-800/80"
                    >
                      <span className="truncate">{col.label}</span>
                      <span className="text-[9px] uppercase font-mono text-slate-400 shrink-0">
                        {getEffectiveType(col).slice(0, 4)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Virtual Rows */}
                <div
                  style={{
                    height: `${rowVirtualizer.getTotalSize()}px`,
                    position: 'relative',
                  }}
                >
                  {rowVirtualizer.getVirtualItems().map((vRow) => {
                    const row = previewRows[vRow.index];
                    if (!row) return null;
                    const absoluteRowNum = page * PREVIEW_PAGE_SIZE + vRow.index + 1;
                    return (
                      <div
                        key={vRow.key}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${vRow.size}px`,
                          transform: `translateY(${vRow.start}px)`,
                        }}
                        className={`flex items-center border-b border-slate-100 dark:border-slate-800/70 text-xs ${
                          vRow.index % 2 === 0
                            ? 'bg-white dark:bg-[#0d121b]'
                            : 'bg-slate-50/50 dark:bg-[#101622]'
                        } hover:bg-indigo-50/50 dark:hover:bg-indigo-500/10`}
                      >
                        <div className="w-12 shrink-0 px-3 text-right font-mono text-[11px] text-slate-400 border-r border-slate-100 dark:border-slate-800/70">
                          {absoluteRowNum}
                        </div>
                        {activeDataset.columns.map((col) => {
                          const effType = getEffectiveType(col);
                          const isNum =
                            effType === 'number' || effType === 'currency' || effType === 'percentage';
                          return (
                            <div
                              key={col.id}
                              className={`flex-1 min-w-[155px] px-3 truncate border-r border-slate-100 dark:border-slate-800/70 ${
                                isNum
                                  ? 'text-right font-mono text-slate-800 dark:text-slate-200'
                                  : 'text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {formatValue(row[col.id], effType, col.format)}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        )}
      </main>

      {/* Modals */}
      {showFormulaModal && activeDataset && (
        <CalculatedFieldModal
          dataset={activeDataset}
          onClose={() => setShowFormulaModal(false)}
          onCreate={(label, formula, overrideType) =>
            addCalculatedColumn(activeDataset.id, label, formula, overrideType)
          }
        />
      )}

      {showPasteModal && (
        <PasteDataModal
          onClose={() => setShowPasteModal(false)}
          onImport={(name, text) => ingestPastedData(name, text)}
        />
      )}

      {showWrangleModal && activeDataset && (
        <WrangleModal
          dataset={activeDataset}
          onClose={() => setShowWrangleModal(false)}
          onApply={(operation) => applyWrangle(activeDataset.id, operation)}
        />
      )}

      {editingColumn && activeDataset && (
        <ColumnEditorModal
          column={editingColumn}
          onClose={() => setEditingColumn(null)}
          onSave={(patch) => updateColumnMeta(activeDataset.id, editingColumn.id, patch)}
          onCleanColumn={() => cleanColumn(activeDataset.id, editingColumn.id)}
          onFillNulls={(val) => fillNulls(activeDataset.id, editingColumn.id, val)}
          onDeleteCalculated={
            editingColumn.isCalculated
              ? () => removeCalculatedColumn(activeDataset.id, editingColumn.id)
              : undefined
          }
          onCreateCategoryKpis={
            getEffectiveType(editingColumn) === 'category' ||
            getEffectiveType(editingColumn) === 'boolean'
              ? () =>
                  setCategoryKpiTarget({
                    datasetId: activeDataset.id,
                    columnId: editingColumn.id,
                  })
              : undefined
          }
        />
      )}

      {categoryKpiTarget && (
        <CategoryKpiBuilderModal
          initialCategoryDatasetId={categoryKpiTarget.datasetId}
          initialCategoryColumnId={categoryKpiTarget.columnId}
          onClose={() => setCategoryKpiTarget(null)}
        />
      )}
    </div>
  );
}
