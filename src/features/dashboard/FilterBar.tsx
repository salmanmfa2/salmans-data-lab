import { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  Filter,
  Hash,
  Plus,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DatasetRelationship,
  DateRangeValue,
  FilterColumnMeta,
  GlobalFilter,
  NumberRangeValue,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { engineClient } from '@/engine/worker/engineClient';

function isFilterPopulated(f: GlobalFilter): boolean {
  if (f.type === 'category_multi') return Array.isArray(f.value) && f.value.length > 0;
  if (f.type === 'date_range') {
    const v = f.value as DateRangeValue;
    return Boolean(v?.start || v?.end);
  }
  const v = f.value as NumberRangeValue;
  return v?.min !== null && v?.min !== undefined ? true : v?.max !== null && v?.max !== undefined;
}

function FilterPill({
  filter,
  allFilters,
  relationships,
  cascadeEnabled,
  onToggleCascade,
  presentMode,
  onClearValue,
  onRemove,
  onUpdate,
}: {
  filter: GlobalFilter;
  allFilters: GlobalFilter[];
  relationships: DatasetRelationship[];
  cascadeEnabled: boolean;
  onToggleCascade: () => void;
  presentMode: boolean;
  onClearValue: () => void;
  onRemove: () => void;
  onUpdate: (val: GlobalFilter['value']) => void;
}) {
  const { engineRevision } = useWorkspaceStore();
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState<FilterColumnMeta | null>(null);
  const [search, setSearch] = useState('');
  const popRef = useRef<HTMLDivElement>(null);

  const hasOtherActiveFilters = allFilters.some(
    (f) => f.id !== filter.id && isFilterPopulated(f)
  );

  useEffect(() => {
    if (!open) return;
    engineClient
      .request({
        type: 'GET_FILTER_META',
        datasetId: filter.datasetId,
        columnId: filter.columnId,
        relationships,
        activeFilters: cascadeEnabled ? allFilters : undefined,
        excludeFilterId: filter.id,
      })
      .then((res) => setMeta(res))
      .catch(() => {});
  }, [
    open,
    filter.id,
    filter.datasetId,
    filter.columnId,
    engineRevision,
    allFilters,
    relationships,
    cascadeEnabled,
  ]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const active = isFilterPopulated(filter);

  const renderSummary = () => {
    if (filter.type === 'category_multi') {
      const vals = (filter.value as string[]) ?? [];
      if (vals.length === 0) return 'All';
      if (vals.length === 1) return vals[0];
      return `${vals[0]} +${vals.length - 1}`;
    }
    if (filter.type === 'date_range') {
      const { start, end } = (filter.value as DateRangeValue) ?? {};
      if (!start && !end) return 'All dates';
      if (start && end) return `${start} → ${end}`;
      return start ? `From ${start}` : `Until ${end}`;
    }
    const { min, max } = (filter.value as NumberRangeValue) ?? {};
    if (min == null && max == null) return 'Any';
    if (min != null && max != null) return `${min} – ${max}`;
    return min != null ? `≥ ${min}` : `≤ ${max}`;
  };

  const Icon =
    filter.type === 'date_range' ? Calendar : filter.type === 'number_range' ? Hash : Tag;

  const filteredCats = (meta?.categories ?? []).filter((c) =>
    c.value.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div ref={popRef} className="relative">
      <div
        className={`group inline-flex items-center rounded-lg border text-xs transition-colors ${
          active
            ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-300 dark:border-indigo-500/40 text-indigo-800 dark:text-indigo-200'
            : 'bg-white dark:bg-[#141b27] border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
        }`}
      >
        <button
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5"
        >
          <Icon className="w-3.5 h-3.5 opacity-70" />
          <span className="font-medium">{filter.label ?? filter.columnId}:</span>
          <span className={`max-w-[140px] truncate ${active ? 'font-semibold' : 'opacity-75'}`}>
            {renderSummary()}
          </span>
          <ChevronDown className="w-3 h-3 opacity-60" />
        </button>

        {active ? (
          <button
            onClick={onClearValue}
            title="Clear filter selection (keeps filter on bar)"
            className="pr-2 pl-0.5 py-1.5 text-indigo-500 hover:text-indigo-700 dark:text-indigo-300 dark:hover:text-white transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        ) : (
          !presentMode && (
            <button
              onClick={onRemove}
              title="Remove filter from bar"
              className="pr-2 pl-0.5 py-1.5 text-slate-400 hover:text-rose-500 transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          )
        )}
      </div>

      {/* Popover */}
      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141b27] shadow-2xl overflow-hidden">
          <div className="p-3">
            {hasOtherActiveFilters && (
              <div className="mb-2.5 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={cascadeEnabled}
                    onChange={onToggleCascade}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>Only relevant values</span>
                </label>
                {meta?.isCascaded && (
                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[9px] font-semibold">
                    Cascaded
                  </span>
                )}
              </div>
            )}
            {filter.type === 'category_multi' && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search options..."
                    className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    autoFocus
                  />
                </div>

                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-2.5">
                    <button
                      onClick={() => onUpdate(filteredCats.map((c) => c.value))}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline font-medium"
                    >
                      Select all
                    </button>
                    <button
                      onClick={() => onUpdate([])}
                      className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline font-medium"
                    >
                      Clear
                    </button>
                  </div>
                  <span className="text-slate-400 tabular-nums">
                    {((filter.value as string[]) ?? []).length} selected
                  </span>
                </div>

                <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60">
                  {filteredCats.map((cat) => {
                    const selected = ((filter.value as string[]) ?? []).includes(cat.value);
                    return (
                      <div
                        key={cat.value}
                        className={`group/row flex items-center justify-between gap-1 px-1.5 py-1 hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded ${
                          cat.count === 0 ? 'opacity-60' : ''
                        }`}
                      >
                        <button
                          onClick={() => {
                            const curr = (filter.value as string[]) ?? [];
                            const next = selected
                              ? curr.filter((x) => x !== cat.value)
                              : [...curr, cat.value];
                            onUpdate(next);
                          }}
                          className="flex-1 flex items-center gap-2 min-w-0 py-0.5 text-xs text-left"
                        >
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              selected
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            }`}
                          >
                            {selected && <Check className="w-3 h-3" />}
                          </span>
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            {cat.value}
                          </span>
                        </button>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdate([cat.value]);
                            }}
                            title={`Filter to only "${cat.value}"`}
                            className="opacity-0 group-hover/row:opacity-100 px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 text-[10px] font-semibold hover:bg-indigo-500/25 transition-opacity"
                          >
                            Only
                          </button>
                          <span className="text-[11px] font-mono text-slate-400">
                            {cat.count.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  {meta && filteredCats.length === 0 && (
                    <div className="py-4 text-center text-xs text-slate-400">No values found</div>
                  )}
                </div>
              </div>
            )}

            {filter.type === 'date_range' && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Start Date</label>
                    <input
                      type="date"
                      value={(filter.value as DateRangeValue)?.start ?? ''}
                      min={meta?.minDate}
                      max={meta?.maxDate}
                      onChange={(e) =>
                        onUpdate({
                          ...((filter.value as DateRangeValue) ?? { start: null, end: null }),
                          start: e.target.value || null,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">End Date</label>
                    <input
                      type="date"
                      value={(filter.value as DateRangeValue)?.end ?? ''}
                      min={meta?.minDate}
                      max={meta?.maxDate}
                      onChange={(e) =>
                        onUpdate({
                          ...((filter.value as DateRangeValue) ?? { start: null, end: null }),
                          end: e.target.value || null,
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                </div>

                {meta?.minDate && meta?.maxDate && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] text-slate-400">
                      Dataset range: {meta.minDate} to {meta.maxDate}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: 'All Time', days: 0, ytd: false },
                        { label: 'Last 30d', days: 30, ytd: false },
                        { label: 'Last 90d', days: 90, ytd: false },
                        { label: 'Last 6m', days: 180, ytd: false },
                        { label: 'Last 12m', days: 365, ytd: false },
                        { label: 'YTD', days: 0, ytd: true },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          onClick={() => {
                            if (!preset.days && !preset.ytd) {
                              onUpdate({ start: null, end: null });
                              return;
                            }
                            if (preset.ytd) {
                              const yr = meta.maxDate!.slice(0, 4);
                              onUpdate({ start: `${yr}-01-01`, end: meta.maxDate ?? null });
                              return;
                            }
                            const end = new Date(`${meta.maxDate}T00:00:00Z`);
                            const start = new Date(end.getTime() - preset.days * 86400000);
                            onUpdate({
                              start: start.toISOString().slice(0, 10),
                              end: meta.maxDate ?? null,
                            });
                          }}
                          className="px-2 py-1 text-[11px] rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {filter.type === 'number_range' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Min</label>
                    <input
                      type="number"
                      placeholder={meta?.minNumber !== undefined ? String(meta.minNumber) : 'Min'}
                      value={(filter.value as NumberRangeValue)?.min ?? ''}
                      onChange={(e) =>
                        onUpdate({
                          ...((filter.value as NumberRangeValue) ?? { min: null, max: null }),
                          min: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Max</label>
                    <input
                      type="number"
                      placeholder={meta?.maxNumber !== undefined ? String(meta.maxNumber) : 'Max'}
                      value={(filter.value as NumberRangeValue)?.max ?? ''}
                      onChange={(e) =>
                        onUpdate({
                          ...((filter.value as NumberRangeValue) ?? { min: null, max: null }),
                          max: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                </div>
                {meta?.minNumber !== undefined && meta?.maxNumber !== undefined && (
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>
                      Bounds: {meta.minNumber.toLocaleString()} – {meta.maxNumber.toLocaleString()}
                    </span>
                    <button
                      onClick={() => onUpdate({ min: null, max: null })}
                      className="text-indigo-500 hover:underline"
                    >
                      Reset
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {!presentMode && (
            <div className="px-3 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0f141f] flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onRemove();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-rose-500 transition-colors"
              >
                <Trash2 className="w-3 h-3" />
                <span>Remove filter</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Done
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function FilterBar() {
  const {
    activeProject,
    presentMode,
    addFilter,
    updateFilterValue,
    clearFilterValue,
    removeFilter,
    clearAllFilters,
  } = useWorkspaceStore();

  const [addOpen, setAddOpen] = useState(false);
  const [cascadeFilters, setCascadeFilters] = useState(true);
  const addRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!addOpen) return;
    const handler = (e: MouseEvent) => {
      if (addRef.current && !addRef.current.contains(e.target as Node)) setAddOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddOpen(false);
    };
    document.addEventListener('mousedown', handler);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handler);
      document.removeEventListener('keydown', handleKey);
    };
  }, [addOpen]);

  const datasets = activeProject?.datasets ?? [];
  const relationships = activeProject?.relationships ?? [];
  const filters = activeProject?.filters ?? [];
  const activeCount = filters.filter(isFilterPopulated).length;

  if (datasets.length === 0) return null;

  return (
    <div className="relative z-30 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0f141e]/95 backdrop-blur-sm flex flex-wrap items-center gap-2 shrink-0">
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
        <Filter className="w-3.5 h-3.5 text-indigo-500" />
        <span>Filters</span>
        {activeCount > 0 && (
          <span className="px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-semibold">
            {activeCount}
          </span>
        )}
      </div>

      {filters.map((f) => (
        <FilterPill
          key={f.id}
          filter={f}
          allFilters={filters}
          relationships={relationships}
          cascadeEnabled={cascadeFilters}
          onToggleCascade={() => setCascadeFilters((v) => !v)}
          presentMode={presentMode}
          onClearValue={() => clearFilterValue(f.id)}
          onRemove={() => removeFilter(f.id)}
          onUpdate={(val) => updateFilterValue(f.id, val)}
        />
      ))}

      {!presentMode && (
        <div ref={addRef} className="relative">
          <button
            onClick={() => setAddOpen((o) => !o)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Filter</span>
          </button>

          {addOpen && (
            <div className="absolute left-0 top-full mt-1.5 z-50 w-64 max-h-80 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141b27] shadow-2xl p-2 space-y-2">
              {datasets.map((ds) => (
                <div key={ds.id}>
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {ds.name}
                  </div>
                  <div className="space-y-0.5">
                    {ds.columns
                      .filter((c) => getEffectiveType(c) !== 'id')
                      .map((col) => (
                        <button
                          key={col.id}
                          onClick={async () => {
                            await addFilter(ds.id, col.id);
                            setAddOpen(false);
                          }}
                          className="w-full flex items-center justify-between px-2 py-1.5 text-xs rounded-lg text-left text-slate-700 dark:text-slate-200 hover:bg-indigo-50 dark:hover:bg-indigo-500/15"
                        >
                          <span className="truncate">{col.label}</span>
                          <span className="text-[10px] text-slate-400 uppercase font-mono">
                            {getEffectiveType(col).slice(0, 4)}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeCount > 0 && (
        <button
          onClick={clearAllFilters}
          className="ml-auto inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Reset Filters</span>
        </button>
      )}
    </div>
  );
}
