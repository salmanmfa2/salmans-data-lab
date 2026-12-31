import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Database,
  Filter,
  GitBranch,
  Hash,
  Info,
  KeyRound,
  LayoutDashboard,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AggregationFn,
  ColumnSchema,
  DatasetKind,
  DatasetMeta,
  DateSubtype,
  RelationshipSuggestion,
  SemanticType,
} from '@/types/schema';
import {
  getEffectiveDatasetKind,
  getEffectiveDateSubtype,
  getEffectiveType,
} from '@/types/schema';
import {
  detectColumnReviewHint,
  inferColumnRole,
  inferDefaultAggregation,
  inferDefaultFormat,
} from '@/engine/profiler/profiler';
import { generateAutoDashboard } from '@/engine/autoDashboard/autoDashboard';
import { formatValue } from '@/engine/utils/formatters';
import type { DatasetColumnSetupChange } from '@/engine/worker/protocol';
import { getCardinalityLabel, useWorkspaceStore } from '@/store/useWorkspaceStore';
import { ALL_SEMANTIC_TYPES } from '@/components/ui/TypeBadge';

interface ColumnDraft {
  label: string;
  type: SemanticType;
  dateSubtype?: DateSubtype;
  agg: AggregationFn;
  includeInAuto: boolean;
}

const DATASET_KIND_OPTIONS: Array<{
  id: DatasetKind;
  label: string;
  desc: string;
}> = [
  {
    id: 'transactional',
    label: 'Event / Transaction',
    desc: 'Orders, sales, or logs over time — enables KPI sparklines & period comparisons',
  },
  {
    id: 'roster',
    label: 'Point-in-Time Roster',
    desc: 'Employees, inventory, or catalog — clean stat KPIs without misleading % drops',
  },
  {
    id: 'snapshot',
    label: 'Periodic Snapshot',
    desc: 'Monthly/quarterly headcount or balances — KPIs show latest snapshot period',
  },
];

const DATE_SUBTYPE_OPTIONS: Array<{ value: DateSubtype; label: string }> = [
  { value: 'event_time', label: 'Event Time' },
  { value: 'snapshot_date', label: 'Snapshot Date' },
  { value: 'lifecycle_date', label: 'Lifecycle / TMT' },
  { value: 'attribute_date', label: 'Attribute / Birth' },
];

type ReviewFilter = 'all' | 'review' | 'id' | 'measure' | 'category' | 'date';

const AGG_OPTIONS: Array<{ value: AggregationFn; label: string }> = [
  { value: 'sum', label: 'SUM' },
  { value: 'avg', label: 'AVG' },
  { value: 'count', label: 'COUNT' },
  { value: 'count_distinct', label: 'DISTINCT' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
];

const TYPE_LABELS: Record<SemanticType, string> = {
  id: 'ID / Key',
  number: 'Number',
  currency: 'Currency ($)',
  percentage: 'Percentage (%)',
  date: 'Date',
  category: 'Category',
  boolean: 'Boolean',
  text: 'Text',
};

const ROLE_STYLES: Record<string, string> = {
  key: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  measure: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  time: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  dimension: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
};

export function DataSetupWizardModal() {
  const {
    activeProject,
    pendingSetup,
    relationshipSuggestions,
    dismissSetupWizard,
    completeSetupWizard,
  } = useWorkspaceStore();

  const targetDatasets = useMemo<DatasetMeta[]>(() => {
    if (!activeProject || !pendingSetup) return [];
    const byId = new Map(activeProject.datasets.map((d) => [d.id, d]));
    return pendingSetup.datasetIds
      .map((id) => byId.get(id))
      .filter((d): d is DatasetMeta => Boolean(d));
  }, [activeProject, pendingSetup]);

  const [step, setStep] = useState<1 | 2>(1);
  const [activeTabId, setActiveTabId] = useState<string>(() => targetDatasets[0]?.id ?? '');
  const [filterTab, setFilterTab] = useState<ReviewFilter>('all');
  const [submitting, setSubmitting] = useState(false);

  // Initialize editable dataset kinds & column drafts keyed by `${datasetId}::${columnId}`
  const [datasetKinds, setDatasetKinds] = useState<Record<string, DatasetKind>>(() => {
    const initial: Record<string, DatasetKind> = {};
    for (const ds of targetDatasets) {
      initial[ds.id] = getEffectiveDatasetKind(ds);
    }
    return initial;
  });

  const [drafts, setDrafts] = useState<Record<string, ColumnDraft>>(() => {
    const initial: Record<string, ColumnDraft> = {};
    for (const ds of targetDatasets) {
      for (const col of ds.columns) {
        const effType = getEffectiveType(col);
        initial[`${ds.id}::${col.id}`] = {
          label: col.label,
          type: effType,
          dateSubtype: effType === 'date' ? getEffectiveDateSubtype(col) : undefined,
          agg: col.defaultAggregation,
          includeInAuto: !col.excludeFromAutoDashboard,
        };
      }
    }
    return initial;
  });

  const existingWidgetCount = activeProject?.widgets.length ?? 0;
  const [primaryDatasetId, setPrimaryDatasetId] = useState<string>(
    () => targetDatasets[0]?.id ?? activeProject?.datasets[0]?.id ?? ''
  );
  const [dashboardAction, setDashboardAction] = useState<'build' | 'append' | 'keep' | 'data_only'>(
    () =>
      pendingSetup?.mode === 'review'
        ? existingWidgetCount > 0
          ? 'keep'
          : 'build'
        : existingWidgetCount > 0
          ? 'keep'
          : 'build'
  );

  // Pre-select high-confidence relationship suggestions touching uploaded datasets
  const relevantSuggestions = useMemo<RelationshipSuggestion[]>(() => {
    const idSet = new Set(targetDatasets.map((d) => d.id));
    return relationshipSuggestions.filter(
      (s) => idSet.has(s.fromDatasetId) || idSet.has(s.toDatasetId)
    );
  }, [relationshipSuggestions, targetDatasets]);

  const [acceptedSuggestionKeys, setAcceptedSuggestionKeys] = useState<Set<string>>(() => {
    const keys = new Set<string>();
    for (const s of relevantSuggestions) {
      if (s.matchRate >= 0.7) {
        keys.add(`${s.fromDatasetId}.${s.fromColumnId}->${s.toDatasetId}.${s.toColumnId}`);
      }
    }
    return keys;
  });

  const activeDataset =
    targetDatasets.find((d) => d.id === activeTabId) ?? targetDatasets[0] ?? null;

  const getDraft = (dsId: string, col: ColumnSchema): ColumnDraft => {
    const effType = getEffectiveType(col);
    return (
      drafts[`${dsId}::${col.id}`] ?? {
        label: col.label,
        type: effType,
        dateSubtype: effType === 'date' ? getEffectiveDateSubtype(col) : undefined,
        agg: col.defaultAggregation,
        includeInAuto: !col.excludeFromAutoDashboard,
      }
    );
  };

  const updateDraft = (dsId: string, col: ColumnSchema, patch: Partial<ColumnDraft>) => {
    const key = `${dsId}::${col.id}`;
    setDrafts((prev) => {
      const curr = prev[key] ?? getDraft(dsId, col);
      const next: ColumnDraft = { ...curr, ...patch };
      if (patch.type && patch.type !== curr.type) {
        if (patch.agg === undefined) {
          next.agg = inferDefaultAggregation(patch.type, col.name);
        }
        if (patch.type === 'date' && !next.dateSubtype) {
          next.dateSubtype = getEffectiveDateSubtype(col);
        }
      }
      return { ...prev, [key]: next };
    });
  };

  // Compute hints for every column across activeDataset
  const datasetHintCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ds of targetDatasets) {
      let n = 0;
      for (const col of ds.columns) {
        const d = getDraft(ds.id, col);
        const hint = detectColumnReviewHint(col, ds.rowCount, d.type);
        if (hint && hint.severity === 'warn') n++;
      }
      counts.set(ds.id, n);
    }
    return counts;
  }, [targetDatasets, drafts]);

  const activeColumnRows = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.columns.map((col) => {
      const draft = getDraft(activeDataset.id, col);
      const hint = detectColumnReviewHint(col, activeDataset.rowCount, draft.type);
      const role = inferColumnRole(draft.type);
      return { col, draft, hint, role };
    });
  }, [activeDataset, drafts]);

  const activeFixableHints = activeColumnRows.filter(
    (r) => r.hint?.suggestedType && r.hint.severity === 'warn'
  );

  const visibleRows = activeColumnRows.filter(({ draft, hint, role }) => {
    if (filterTab === 'review') return Boolean(hint && (hint.severity === 'warn' || hint.suggestedType));
    if (filterTab === 'id') return draft.type === 'id';
    if (filterTab === 'measure') return role === 'measure';
    if (filterTab === 'category') return draft.type === 'category' || draft.type === 'boolean';
    if (filterTab === 'date') return draft.type === 'date';
    return true;
  });

  const applyAllSuggestedFixes = () => {
    if (!activeDataset) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const { col, draft, hint } of activeColumnRows) {
        if (hint?.suggestedType && hint.severity === 'warn') {
          next[`${activeDataset.id}::${col.id}`] = {
            ...draft,
            type: hint.suggestedType,
            agg: inferDefaultAggregation(hint.suggestedType),
          };
        }
      }
      return next;
    });
  };

  // Build simulated draft DatasetMeta[] so Step 2 shows a real live preview of the dashboard plan
  const previewPlan = useMemo(() => {
    if (!activeProject) return null;
    const simulatedDatasets: DatasetMeta[] = activeProject.datasets.map((ds) => {
      const inWizard = targetDatasets.some((t) => t.id === ds.id);
      if (!inWizard) return ds;
      const chosenKind = datasetKinds[ds.id] ?? getEffectiveDatasetKind(ds);
      return {
        ...ds,
        overrideDatasetKind: chosenKind,
        columns: ds.columns.map((col) => {
          const d = getDraft(ds.id, col);
          return {
            ...col,
            label: d.label.trim() || col.label,
            overrideType: d.type !== col.detectedType ? d.type : undefined,
            overrideDateSubtype: d.type === 'date' ? d.dateSubtype : undefined,
            role: inferColumnRole(d.type),
            defaultAggregation: d.agg,
            format:
              d.type !== getEffectiveType(col)
                ? inferDefaultFormat(d.type, col.format?.currency, col.name)
                : col.format,
            excludeFromAutoDashboard: !d.includeInAuto,
          };
        }),
      };
    });

    const chosenSugs = relevantSuggestions.filter((s) =>
      acceptedSuggestionKeys.has(`${s.fromDatasetId}.${s.fromColumnId}->${s.toDatasetId}.${s.toColumnId}`)
    );

    const simulatedRels = [
      ...activeProject.relationships,
      ...chosenSugs.map((s, idx) => ({
        id: `preview_rel_${idx}`,
        fromDatasetId: s.fromDatasetId,
        fromColumnId: s.fromColumnId,
        toDatasetId: s.toDatasetId,
        toColumnId: s.toColumnId,
        cardinality: s.cardinality,
        filterDirection: 'single' as const,
        matchRate: s.matchRate,
      })),
    ];

    const plan = generateAutoDashboard({
      datasets: simulatedDatasets,
      relationships: simulatedRels,
      primaryDatasetId,
    });

    const primaryMeta =
      simulatedDatasets.find((d) => d.id === primaryDatasetId) ?? simulatedDatasets[0];
    const ignoredCols =
      primaryMeta?.columns.filter((c) => c.role === 'key' || c.excludeFromAutoDashboard) ?? [];

    return { plan, primaryMeta, ignoredCols };
  }, [
    activeProject,
    targetDatasets,
    drafts,
    datasetKinds,
    primaryDatasetId,
    relevantSuggestions,
    acceptedSuggestionKeys,
  ]);

  if (!pendingSetup || !activeProject || targetDatasets.length === 0 || !activeDataset) {
    return null;
  }

  const getDatasetName = (id: string) =>
    activeProject.datasets.find((d) => d.id === id)?.name ?? id;
  const getColLabel = (dsId: string, colId: string) => {
    const ds = activeProject.datasets.find((d) => d.id === dsId);
    const col = ds?.columns.find((c) => c.id === colId);
    if (!col) return colId;
    return drafts[`${dsId}::${colId}`]?.label ?? col.label;
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      const datasetChanges: Record<string, DatasetColumnSetupChange[]> = {};
      for (const ds of targetDatasets) {
        datasetChanges[ds.id] = ds.columns.map((col) => {
          const d = getDraft(ds.id, col);
          const typeChanged = d.type !== getEffectiveType(col);
          return {
            columnId: col.id,
            label: d.label.trim() || col.label,
            overrideType: typeChanged || col.overrideType ? d.type : undefined,
            overrideDateSubtype: d.type === 'date' ? d.dateSubtype : undefined,
            defaultAggregation: d.agg,
            ...(typeChanged
              ? { format: inferDefaultFormat(d.type, col.format?.currency, col.name) }
              : {}),
            excludeFromAutoDashboard: !d.includeInAuto,
          };
        });
      }

      const connectSuggestions = relevantSuggestions.filter((s) =>
        acceptedSuggestionKeys.has(`${s.fromDatasetId}.${s.fromColumnId}->${s.toDatasetId}.${s.toColumnId}`)
      );

      await completeSetupWizard({
        datasetChanges,
        datasetKinds,
        primaryDatasetId,
        dashboardAction,
        connectSuggestions,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalWarnings = Array.from(datasetHintCounts.values()).reduce((a, b) => a + b, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111722] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate">
                {pendingSetup.mode === 'upload' ? 'Data Setup Wizard' : 'Review Dataset Schema'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Verify column types (like IDs vs. Numbers) before building your dashboard
              </p>
            </div>
          </div>

          {/* Step Indicator */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setStep(1)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                step === 1
                  ? 'bg-indigo-600 text-white'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {step > 1 ? <Check className="w-3 h-3" /> : <span>1</span>}
              <span>Columns & Types</span>
            </button>
            <span className="text-slate-300 dark:text-slate-700">→</span>
            <button
              type="button"
              onClick={() => setStep(2)}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold transition-colors ${
                step === 2
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              <span>2</span>
              <span>Dashboard Preview</span>
            </button>
          </div>

          <button
            type="button"
            onClick={dismissSetupWizard}
            title="Skip setup and open Data View"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        {step === 1 ? (
          <div className="flex-1 min-h-0 flex flex-col">
            {/* Multi-dataset tabs (if >1 uploaded file or Excel sheets) */}
            {targetDatasets.length > 1 && (
              <div className="px-6 pt-3 flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111722] overflow-x-auto shrink-0">
                {targetDatasets.map((ds) => {
                  const active = ds.id === activeDataset.id;
                  const warnCount = datasetHintCounts.get(ds.id) ?? 0;
                  return (
                    <button
                      key={ds.id}
                      type="button"
                      onClick={() => {
                        setActiveTabId(ds.id);
                        setFilterTab('all');
                      }}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                        active
                          ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                          : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <span>{ds.name}</span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {ds.rowCount.toLocaleString()}
                      </span>
                      {warnCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-semibold">
                          <AlertTriangle className="w-2.5 h-2.5" />
                          <span>{warnCount}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Dataset Archetype + Hints Summary Banner + Filter Pills */}
            <div className="px-6 py-3 space-y-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111722] shrink-0">
              {/* Dataset Type Selector */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Dataset Type — shapes Auto-Dashboard, KPIs &amp; Insights
                  </span>
                  <span className="text-[10px] text-slate-400">
                    Detected:{' '}
                    <strong className="text-indigo-600 dark:text-indigo-400">
                      {DATASET_KIND_OPTIONS.find((o) => o.id === (activeDataset.datasetKind ?? 'transactional'))?.label}
                    </strong>
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {DATASET_KIND_OPTIONS.map((opt) => {
                    const selectedKind =
                      datasetKinds[activeDataset.id] ?? getEffectiveDatasetKind(activeDataset);
                    const active = selectedKind === opt.id;
                    const isDetected = (activeDataset.datasetKind ?? 'transactional') === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setDatasetKinds((prev) => ({ ...prev, [activeDataset.id]: opt.id }))
                        }
                        className={`text-left px-2.5 py-2 rounded-lg border transition-all ${
                          active
                            ? 'border-indigo-500 bg-indigo-50/80 dark:bg-indigo-500/15 ring-1 ring-indigo-500/25'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141b27] hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span
                            className={`text-[11px] font-semibold ${
                              active
                                ? 'text-indigo-700 dark:text-indigo-300'
                                : 'text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {opt.label}
                          </span>
                          {isDetected && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-[9px] font-semibold">
                              Auto
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeFixableHints.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>
                      <strong>
                        {activeFixableHints.length} column
                        {activeFixableHints.length > 1 ? 's' : ''}
                      </strong>{' '}
                      may be misclassified (e.g., numeric IDs or codes read as summable numbers). Review below or apply suggested fixes in one click.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={applyAllSuggestedFixes}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold hover:bg-amber-400 transition-colors shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Apply Suggested Fixes</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  {(
                    [
                      { id: 'all', label: `All (${activeColumnRows.length})` },
                      {
                        id: 'review',
                        label: `Needs Review (${activeColumnRows.filter((r) => r.hint && (r.hint.severity === 'warn' || r.hint.suggestedType)).length})`,
                      },
                      { id: 'id', label: `IDs (${activeColumnRows.filter((r) => r.draft.type === 'id').length})` },
                      {
                        id: 'measure',
                        label: `Measures (${activeColumnRows.filter((r) => r.role === 'measure').length})`,
                      },
                      {
                        id: 'category',
                        label: `Categories (${activeColumnRows.filter((r) => r.draft.type === 'category' || r.draft.type === 'boolean').length})`,
                      },
                      { id: 'date', label: `Dates (${activeColumnRows.filter((r) => r.draft.type === 'date').length})` },
                    ] as Array<{ id: ReviewFilter; label: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilterTab(t.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-lg transition-colors ${
                        filterTab === t.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <span className="text-[11px] text-slate-400">
                  {activeDataset.rowCount.toLocaleString()} rows in <strong>{activeDataset.name}</strong>
                </span>
              </div>
            </div>

            {/* Column Review Table */}
            <div className="flex-1 overflow-auto">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#161e2c]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="w-12 px-3 py-2.5 text-center" title="Include in auto-generated dashboard">
                      Use
                    </th>
                    <th className="px-3 py-2.5 text-left min-w-[180px]">Column Name</th>
                    <th className="px-3 py-2.5 text-left min-w-[210px]">Sample Values & Stats</th>
                    <th className="px-3 py-2.5 text-left w-44">Data Type</th>
                    <th className="px-3 py-2.5 text-left w-28">Role</th>
                    <th className="px-3 py-2.5 text-left w-32">Default Agg</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {visibleRows.map(({ col, draft, hint, role }) => {
                    const isWarn = hint?.severity === 'warn';
                    const fillPct =
                      activeDataset.rowCount > 0
                        ? Math.round((col.stats.nonNullCount / activeDataset.rowCount) * 100)
                        : 0;
                    const typeChanged = draft.type !== col.detectedType;

                    return (
                      <tr
                        key={col.id}
                        className={`transition-colors ${
                          isWarn
                            ? 'bg-amber-500/[0.06] hover:bg-amber-500/10'
                            : !draft.includeInAuto
                              ? 'opacity-60 hover:opacity-100 bg-slate-50/40 dark:bg-slate-900/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-3 py-3 text-center align-top">
                          <input
                            type="checkbox"
                            checked={draft.includeInAuto}
                            onChange={(e) =>
                              updateDraft(activeDataset.id, col, { includeInAuto: e.target.checked })
                            }
                            title={
                              draft.includeInAuto
                                ? 'Included in auto-generated KPIs & charts'
                                : 'Excluded from auto-generated dashboard'
                            }
                            className="mt-1.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                          />
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <input
                            type="text"
                            value={draft.label}
                            onChange={(e) =>
                              updateDraft(activeDataset.id, col, { label: e.target.value })
                            }
                            className="w-full px-2 py-1 text-xs font-semibold rounded-md border border-transparent hover:border-slate-300 dark:hover:border-slate-700 focus:border-indigo-500 bg-transparent focus:bg-white dark:focus:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <div className="px-2 text-[10px] font-mono text-slate-400 truncate">
                            {col.name}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <div className="flex flex-wrap gap-1">
                            {col.stats.sampleValues.slice(0, 3).map((v, idx) => (
                              <span
                                key={idx}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono text-slate-700 dark:text-slate-300 max-w-[120px] truncate"
                              >
                                {formatValue(v, draft.type, col.format, false)}
                              </span>
                            ))}
                          </div>
                          <div className="mt-1 text-[10px] text-slate-400 tabular-nums">
                            {col.stats.uniqueCount.toLocaleString()} unique · {fillPct}% filled
                            {col.stats.min !== undefined && col.stats.max !== undefined && role === 'measure'
                              ? ` · range ${col.stats.min}–${col.stats.max}`
                              : ''}
                          </div>

                          {hint && (
                            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                  isWarn
                                    ? 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                                    : 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                }`}
                              >
                                {isWarn ? (
                                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                ) : (
                                  <Info className="w-2.5 h-2.5 shrink-0" />
                                )}
                                <span>{hint.message}</span>
                              </span>
                              {hint.suggestedType && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(activeDataset.id, col, {
                                      type: hint.suggestedType!,
                                      agg: inferDefaultAggregation(hint.suggestedType!),
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-semibold hover:bg-indigo-500 transition-colors"
                                >
                                  → {hint.actionLabel ?? TYPE_LABELS[hint.suggestedType]}
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <select
                            value={draft.type}
                            onChange={(e) =>
                              updateDraft(activeDataset.id, col, {
                                type: e.target.value as SemanticType,
                              })
                            }
                            className={`w-full px-2.5 py-1.5 text-xs font-medium rounded-lg border bg-white dark:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                              typeChanged
                                ? 'border-indigo-400 text-indigo-700 dark:text-indigo-300'
                                : 'border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                            }`}
                          >
                            {ALL_SEMANTIC_TYPES.map((t) => (
                              <option key={t} value={t}>
                                {TYPE_LABELS[t]}
                                {t === col.detectedType ? ' (detected)' : ''}
                              </option>
                            ))}
                          </select>
                          {typeChanged && (
                            <div className="mt-1 text-[10px] text-indigo-600 dark:text-indigo-400">
                              Changed from {TYPE_LABELS[col.detectedType]}
                            </div>
                          )}
                          {draft.type === 'date' && (
                            <select
                              value={draft.dateSubtype ?? getEffectiveDateSubtype(col)}
                              onChange={(e) =>
                                updateDraft(activeDataset.id, col, {
                                  dateSubtype: e.target.value as DateSubtype,
                                })
                              }
                              title="Date role controls whether this date drives time trends"
                              className="mt-1.5 w-full px-2 py-1 text-[10px] font-medium rounded-md border border-violet-300/70 dark:border-violet-500/40 bg-violet-50/70 dark:bg-violet-500/10 text-violet-800 dark:text-violet-200 focus:outline-none focus:ring-1 focus:ring-violet-500"
                            >
                              {DATE_SUBTYPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  Role: {opt.label}
                                </option>
                              ))}
                            </select>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <span
                            className={`inline-flex items-center px-2 py-1 rounded-md text-[10px] font-semibold uppercase tracking-wider ${
                              ROLE_STYLES[role] ?? ROLE_STYLES.dimension
                            }`}
                          >
                            {role}
                          </span>
                        </td>

                        <td className="px-3 py-2.5 align-top">
                          <select
                            value={draft.agg}
                            onChange={(e) =>
                              updateDraft(activeDataset.id, col, {
                                agg: e.target.value as AggregationFn,
                              })
                            }
                            className="w-full px-2 py-1.5 text-[11px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          >
                            {AGG_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}

                  {visibleRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-xs text-slate-400">
                        No columns match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* Step 2: Relationships & Dashboard Preview */
          <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
            {/* Primary Dataset Selector if workspace has multiple datasets */}
            {activeProject.datasets.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d]">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    Primary Dataset for Starter Dashboard
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Charts and KPIs will focus on this table (and pull categories from any linked tables).
                  </div>
                </div>
                <select
                  value={primaryDatasetId}
                  onChange={(e) => setPrimaryDatasetId(e.target.value)}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {activeProject.datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name} ({ds.rowCount.toLocaleString()} rows)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Detected Relationship Suggestions */}
            {relevantSuggestions.length > 0 && (
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                  <GitBranch className="w-4 h-4" />
                  <span>Detected Table Relationships ({relevantSuggestions.length})</span>
                </div>
                <div className="space-y-2">
                  {relevantSuggestions.map((sug) => {
                    const key = `${sug.fromDatasetId}.${sug.fromColumnId}->${sug.toDatasetId}.${sug.toColumnId}`;
                    const checked = acceptedSuggestionKeys.has(key);
                    return (
                      <label
                        key={key}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-lg bg-white dark:bg-[#141b27] border border-slate-200 dark:border-slate-800 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 text-xs">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setAcceptedSuggestionKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(key)) next.delete(key);
                                else next.add(key);
                                return next;
                              });
                            }}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className="font-medium text-slate-800 dark:text-slate-100">
                            {getDatasetName(sug.fromDatasetId)}.
                            <span className="font-mono text-indigo-600 dark:text-indigo-400">
                              {getColLabel(sug.fromDatasetId, sug.fromColumnId)}
                            </span>{' '}
                            → {getDatasetName(sug.toDatasetId)}.
                            <span className="font-mono text-indigo-600 dark:text-indigo-400">
                              {getColLabel(sug.toDatasetId, sug.toColumnId)}
                            </span>
                          </span>
                        </span>
                        <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                          {getCardinalityLabel(sug.cardinality)} · {Math.round(sug.matchRate * 100)}% match
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {/* What Should Happen Next */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                After Saving Your Confirmed Schema
              </div>
              <div className={`grid gap-2.5 ${existingWidgetCount > 0 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                {(existingWidgetCount > 0
                  ? ([
                      {
                        id: 'keep',
                        title: 'Keep Current Dashboard',
                        desc: 'Save column types & links without changing existing widgets.',
                        icon: CheckCircle2,
                      },
                      {
                        id: 'append',
                        title: 'Append Starter Widgets',
                        desc: 'Add KPIs & charts for this dataset below your current canvas.',
                        icon: LayoutDashboard,
                      },
                      {
                        id: 'build',
                        title: 'Rebuild Starter Dashboard',
                        desc: 'Replace existing widgets using your confirmed schema.',
                        icon: Wand2,
                      },
                    ] as const)
                  : ([
                      {
                        id: 'build',
                        title: 'Build Starter Dashboard',
                        desc: 'Auto-generate KPIs, charts, table & filters from confirmed types.',
                        icon: Wand2,
                      },
                      {
                        id: 'data_only',
                        title: 'Open Data View Only',
                        desc: 'Save schema first and build widgets manually whenever you like.',
                        icon: Database,
                      },
                    ] as const)
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = dashboardAction === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDashboardAction(opt.id)}
                      className={`p-3.5 rounded-xl border text-left transition-all ${
                        active
                          ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15 ring-1 ring-indigo-500/30'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                        <Icon
                          className={`w-4 h-4 ${active ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}
                        />
                        <span>{opt.title}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                        {opt.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Planned Dashboard Preview */}
            {previewPlan && (dashboardAction === 'build' || dashboardAction === 'append') && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                    <Sparkles className="w-4 h-4 text-indigo-500" />
                    <span>
                      Starter Dashboard Preview ({previewPlan.plan.widgets.length} widgets ·{' '}
                      {previewPlan.plan.filters.length} filters)
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold text-[10px]">
                      {
                        DATASET_KIND_OPTIONS.find(
                          (o) =>
                            o.id ===
                            (previewPlan.primaryMeta
                              ? getEffectiveDatasetKind(previewPlan.primaryMeta)
                              : 'transactional')
                        )?.label
                      }
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* KPIs */}
                  <div className="p-3 rounded-lg bg-white dark:bg-[#141b27] border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <Hash className="w-3 h-3 text-emerald-500" />
                      <span>KPI Cards</span>
                    </div>
                    {previewPlan.plan.widgets
                      .filter((w) => w.type === 'kpi')
                      .map((w) => (
                        <div key={w.id} className="text-xs text-slate-800 dark:text-slate-100 font-medium">
                          • {w.title}
                        </div>
                      ))}
                  </div>

                  {/* Charts & Table */}
                  <div className="p-3 rounded-lg bg-white dark:bg-[#141b27] border border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      <BarChart3 className="w-3 h-3 text-indigo-500" />
                      <span>Charts & Table</span>
                    </div>
                    {previewPlan.plan.widgets
                      .filter((w) => w.type !== 'kpi')
                      .map((w) => (
                        <div key={w.id} className="text-xs text-slate-700 dark:text-slate-200">
                          • {w.title}{' '}
                          <span className="text-[10px] uppercase font-mono text-slate-400">
                            ({w.type})
                          </span>
                        </div>
                      ))}
                  </div>

                  {/* Filters & Excluded Keys */}
                  <div className="p-3 rounded-lg bg-white dark:bg-[#141b27] border border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        <Filter className="w-3 h-3 text-violet-500" />
                        <span>Global Filters</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {previewPlan.plan.filters.length > 0 ? (
                          previewPlan.plan.filters.map((f) => (
                            <span
                              key={f.id}
                              className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-700 dark:text-slate-300"
                            >
                              {f.label}
                            </span>
                          ))
                        ) : (
                          <span className="text-[11px] text-slate-400">None suggested</span>
                        )}
                      </div>
                    </div>

                    {previewPlan.ignoredCols.length > 0 && (
                      <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                        <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          <KeyRound className="w-3 h-3 text-rose-500" />
                          <span>Protected Keys / Excluded</span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {previewPlan.ignoredCols.map((c) => (
                            <span
                              key={c.id}
                              className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[10px] font-medium"
                            >
                              {c.label}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={dismissSetupWizard}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 transition-colors"
          >
            Skip to Data View
          </button>

          <div className="flex items-center gap-2">
            {step === 2 ? (
              <>
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleConfirm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50 shadow-sm transition-colors"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>
                    {submitting
                      ? 'Applying...'
                      : dashboardAction === 'build'
                        ? 'Apply & Build Dashboard'
                        : dashboardAction === 'append'
                          ? 'Apply & Append Widgets'
                          : 'Apply Schema Setup'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm transition-colors"
              >
                <span>
                  {totalWarnings > 0
                    ? `Next (${totalWarnings} to review)`
                    : 'Next: Preview Dashboard'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
