import React, { useEffect, useMemo, useState } from 'react';
import { Check, Layers, Link2, Sparkles, X } from 'lucide-react';
import type { AggregationFn, KpiDisplayMode } from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { findRelationshipPath } from '@/engine/relationships/relationshipEngine';
import { engineClient } from '@/engine/worker/engineClient';
import { CategorySubtypeBadge } from '@/components/ui/TypeBadge';

interface CategoryKpiBuilderModalProps {
  initialPrimaryDatasetId?: string;
  initialCategoryDatasetId?: string;
  initialCategoryColumnId?: string;
  onClose: () => void;
}

const AGG_OPTIONS: Array<{ value: AggregationFn; label: string }> = [
  { value: 'sum', label: 'SUM' },
  { value: 'avg', label: 'AVG' },
  { value: 'count', label: 'COUNT' },
  { value: 'count_distinct', label: 'DISTINCT' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
];

export function CategoryKpiBuilderModal({
  initialPrimaryDatasetId,
  initialCategoryDatasetId,
  initialCategoryColumnId,
  onClose,
}: CategoryKpiBuilderModalProps) {
  const { activeProject, addCategoryKpiRow } = useWorkspaceStore();
  const datasets = activeProject?.datasets ?? [];
  const relationships = activeProject?.relationships ?? [];

  // Default primary dataset: explicit prop, or fact table with most rows & measures
  const defaultPrimary = useMemo(() => {
    if (initialPrimaryDatasetId) {
      const found = datasets.find((d) => d.id === initialPrimaryDatasetId);
      if (found) return found;
    }
    return (
      [...datasets].sort((a, b) => {
        const aM = a.columns.filter((c) => c.role === 'measure').length;
        const bM = b.columns.filter((c) => c.role === 'measure').length;
        return b.rowCount * (bM + 1) - a.rowCount * (aM + 1);
      })[0] ?? null
    );
  }, [datasets, initialPrimaryDatasetId]);

  const [primaryDatasetId, setPrimaryDatasetId] = useState(defaultPrimary?.id ?? '');
  const primaryDataset = datasets.find((d) => d.id === primaryDatasetId) ?? datasets[0];

  const reachableDatasets = useMemo(() => {
    if (!primaryDataset) return [];
    return datasets.filter((ds) => {
      if (ds.id === primaryDataset.id) return true;
      const path = findRelationshipPath(relationships, primaryDataset.id, ds.id);
      return path !== null && path.length > 0;
    });
  }, [datasets, relationships, primaryDataset]);

  // All categorical / boolean columns across primary + reachable linked datasets
  const categoricalChoices = useMemo(() => {
    const out: Array<{
      datasetId: string;
      datasetName: string;
      linked: boolean;
      columnId: string;
      columnLabel: string;
      uniqueCount: number;
      subtype?: ReturnType<typeof getEffectiveType> extends string
        ? NonNullable<typeof primaryDataset>['columns'][number]['stats']['categorySubtype']
        : never;
    }> = [];
    for (const ds of reachableDatasets) {
      for (const col of ds.columns) {
        const t = getEffectiveType(col);
        if (t === 'category' || t === 'boolean') {
          out.push({
            datasetId: ds.id,
            datasetName: ds.name,
            linked: ds.id !== primaryDataset?.id,
            columnId: col.id,
            columnLabel: col.label,
            uniqueCount: col.stats.uniqueCount,
            subtype: col.stats.categorySubtype,
          });
        }
      }
    }
    return out;
  }, [reachableDatasets, primaryDataset]);

  const defaultMetricCol = useMemo(() => {
    if (!primaryDataset) return null;
    return primaryDataset.columns.find((c) => c.role === 'measure') ?? primaryDataset.columns[0] ?? null;
  }, [primaryDataset]);

  const [metricColumnId, setMetricColumnId] = useState(defaultMetricCol?.id ?? '');
  const [agg, setAgg] = useState<AggregationFn>(defaultMetricCol?.defaultAggregation ?? 'sum');

  const initialCatKey = useMemo(() => {
    if (initialCategoryDatasetId && initialCategoryColumnId) {
      const exists = categoricalChoices.some(
        (c) => c.datasetId === initialCategoryDatasetId && c.columnId === initialCategoryColumnId
      );
      if (exists) return `${initialCategoryDatasetId}::${initialCategoryColumnId}`;
    }
    const statusChoice = categoricalChoices.find((c) => c.subtype === 'status');
    const first = statusChoice ?? categoricalChoices[0];
    return first ? `${first.datasetId}::${first.columnId}` : '';
  }, [categoricalChoices, initialCategoryDatasetId, initialCategoryColumnId]);

  const [categoryKey, setCategoryKey] = useState(initialCatKey);
  const [displayMode, setDisplayMode] = useState<KpiDisplayMode>('value_and_share');
  const [availableValues, setAvailableValues] = useState<Array<{ value: string; count: number }>>([]);
  const [selectedValues, setSelectedValues] = useState<string[]>([]);

  // Reset metric when primary dataset changes
  useEffect(() => {
    if (!primaryDataset) return;
    if (!primaryDataset.columns.some((c) => c.id === metricColumnId)) {
      const m = primaryDataset.columns.find((c) => c.role === 'measure') ?? primaryDataset.columns[0];
      if (m) {
        setMetricColumnId(m.id);
        setAgg(m.defaultAggregation);
      }
    }
  }, [primaryDataset, metricColumnId]);

  // Keep category selection valid when reachable datasets change
  useEffect(() => {
    if (!categoryKey || !categoricalChoices.some((c) => `${c.datasetId}::${c.columnId}` === categoryKey)) {
      const first = categoricalChoices[0];
      setCategoryKey(first ? `${first.datasetId}::${first.columnId}` : '');
    }
  }, [categoricalChoices, categoryKey]);

  const [catDatasetId, catColumnId] = categoryKey.split('::');
  const selectedCategoryInfo = categoricalChoices.find(
    (c) => c.datasetId === catDatasetId && c.columnId === catColumnId
  );

  // Load distinct category values + counts from Web Worker
  useEffect(() => {
    if (!catDatasetId || !catColumnId) {
      setAvailableValues([]);
      setSelectedValues([]);
      return;
    }
    let cancelled = false;
    engineClient
      .request({ type: 'GET_FILTER_META', datasetId: catDatasetId, columnId: catColumnId })
      .then((meta) => {
        if (cancelled) return;
        const cats = meta.categories ?? [];
        setAvailableValues(cats);
        setSelectedValues(cats.slice(0, Math.min(4, cats.length)).map((c) => c.value));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [catDatasetId, catColumnId]);

  const totalCategoryRows = useMemo(
    () => availableValues.reduce((sum, item) => sum + item.count, 0),
    [availableValues]
  );

  const toggleVal = (val: string) => {
    setSelectedValues((prev) =>
      prev.includes(val) ? prev.filter((v) => v !== val) : [...prev, val]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!primaryDataset || !catDatasetId || !catColumnId || !metricColumnId || selectedValues.length === 0) {
      return;
    }
    addCategoryKpiRow({
      primaryDatasetId: primaryDataset.id,
      categoryDatasetId: catDatasetId,
      categoryColumnId: catColumnId,
      metricColumnId,
      agg,
      values: selectedValues,
      displayMode,
    });
    onClose();
  };

  if (!primaryDataset) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131924] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Create KPI Cards by Category
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Generate conditional KPIs scoped to values of any local or linked categorical column
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
            {/* Step 1: Metric & Dataset */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Metric Dataset
                </label>
                <select
                  value={primaryDataset.id}
                  onChange={(e) => setPrimaryDatasetId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {datasets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Aggregation
                </label>
                <select
                  value={agg}
                  onChange={(e) => setAgg(e.target.value as AggregationFn)}
                  className="w-full px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {AGG_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                  Metric Column
                </label>
                <select
                  value={metricColumnId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    setMetricColumnId(cid);
                    const col = primaryDataset.columns.find((c) => c.id === cid);
                    if (col) setAgg(col.defaultAggregation);
                  }}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {primaryDataset.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Step 2: Categorical Column */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Split By Categorical Column
                </label>
                {selectedCategoryInfo?.subtype && (
                  <CategorySubtypeBadge subtype={selectedCategoryInfo.subtype} />
                )}
              </div>
              {categoricalChoices.length === 0 ? (
                <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
                  No categorical columns detected on {primaryDataset.name} or its linked tables. You can override a column type to Category in Data View.
                </div>
              ) : (
                <select
                  value={categoryKey}
                  onChange={(e) => setCategoryKey(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  {reachableDatasets.map((ds) => {
                    const cols = categoricalChoices.filter((c) => c.datasetId === ds.id);
                    if (cols.length === 0) return null;
                    return (
                      <optgroup
                        key={ds.id}
                        label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
                      >
                        {cols.map((c) => (
                          <option key={c.columnId} value={`${c.datasetId}::${c.columnId}`}>
                            {c.columnLabel} ({c.uniqueCount} categories{c.subtype ? ` · ${c.subtype}` : ''})
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              )}
              {selectedCategoryInfo?.linked && (
                <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-indigo-600 dark:text-indigo-400">
                  <Link2 className="w-3 h-3" />
                  <span>Cross-dataset KPI powered by link to {selectedCategoryInfo.datasetName}</span>
                </div>
              )}
            </div>

            {/* Step 3: Pick Category Values */}
            {availableValues.length > 0 && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Choose Categories ({selectedValues.length} selected)
                  </label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedValues(availableValues.slice(0, 8).map((v) => v.value))}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                    >
                      Top {Math.min(8, availableValues.length)}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedValues([])}
                      className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                <div className="max-h-44 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/70 bg-slate-50/50 dark:bg-slate-900/40">
                  {availableValues.slice(0, 20).map((item) => {
                    const checked = selectedValues.includes(item.value);
                    const pct = totalCategoryRows > 0 ? Math.round((item.count / totalCategoryRows) * 1000) / 10 : 0;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => toggleVal(item.value)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-left hover:bg-white dark:hover:bg-slate-800/70 transition-colors"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                          </span>
                          <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                            {item.value}
                          </span>
                        </span>
                        <span className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-slate-400">
                          <span>{item.count.toLocaleString()}</span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {pct}%
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Step 4: Display Mode */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                KPI Display Mode
              </label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'value_and_share', title: 'Value + % Share', desc: '$441K · 66.8%' },
                    { id: 'share_only', title: '% Share Only', desc: '16.6% rate' },
                    { id: 'value', title: 'Value Only', desc: '$441K' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => setDisplayMode(mode.id)}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      displayMode === mode.id
                        ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      {mode.title}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                      {mode.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0f141f] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedValues.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                Create {selectedValues.length} KPI Card{selectedValues.length !== 1 ? 's' : ''}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
