import React, { useState } from 'react';
import { AlertTriangle, Layers, Sparkles, Trash2, X } from 'lucide-react';
import type {
  AggregationFn,
  ColumnSchema,
  DateSubtype,
  NumberFormat,
  SemanticType,
} from '@/types/schema';
import { getEffectiveDateSubtype, getEffectiveType } from '@/types/schema';
import { ALL_SEMANTIC_TYPES, CategorySubtypeBadge } from '@/components/ui/TypeBadge';

interface ColumnEditorModalProps {
  column: ColumnSchema;
  onClose: () => void;
  onSave: (patch: {
    label: string;
    overrideType: SemanticType;
    overrideDateSubtype?: DateSubtype;
    format?: NumberFormat;
    defaultAggregation: AggregationFn;
  }) => Promise<void>;
  onDeleteCalculated?: () => Promise<void>;
  onCreateCategoryKpis?: () => void;
  onCleanColumn?: () => Promise<void>;
  onFillNulls?: (fillValue: string) => Promise<void>;
}

const AGG_OPTIONS: Array<{ value: AggregationFn; label: string }> = [
  { value: 'sum', label: 'Sum' },
  { value: 'avg', label: 'Average' },
  { value: 'count', label: 'Count' },
  { value: 'count_distinct', label: 'Count Distinct' },
  { value: 'min', label: 'Minimum' },
  { value: 'max', label: 'Maximum' },
];

export function ColumnEditorModal({
  column,
  onClose,
  onSave,
  onDeleteCalculated,
  onCreateCategoryKpis,
  onCleanColumn,
  onFillNulls,
}: ColumnEditorModalProps) {
  const [label, setLabel] = useState(column.label);
  const [type, setType] = useState<SemanticType>(getEffectiveType(column));
  const [dateSubtype, setDateSubtype] = useState<DateSubtype>(getEffectiveDateSubtype(column));
  const [agg, setAgg] = useState<AggregationFn>(column.defaultAggregation);
  const [currency, setCurrency] = useState(column.format?.currency ?? 'USD');
  const [decimals, setDecimals] = useState<number>(column.format?.decimals ?? (type === 'percentage' ? 1 : 0));
  const [compact, setCompact] = useState<boolean>(Boolean(column.format?.compact));
  const [fillVal, setFillVal] = useState(
    type === 'number' || type === 'currency' || type === 'percentage' ? '0' : 'Unknown'
  );
  const [saving, setSaving] = useState(false);

  const isNumeric = type === 'number' || type === 'currency' || type === 'percentage';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setSaving(true);
    try {
      const format: NumberFormat | undefined = isNumeric
        ? {
            ...(type === 'currency' ? { currency } : {}),
            ...(type === 'percentage' ? { percentage: true } : {}),
            decimals,
            compact,
          }
        : undefined;
      await onSave({
        label: label.trim(),
        overrideType: type,
        overrideDateSubtype: type === 'date' ? dateSubtype : undefined,
        format,
        defaultAggregation: agg,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131924] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Column Settings
            </h3>
            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              Raw key: {column.name}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto">
          {column.isCalculated && column.formula && (
            <div className="rounded-lg bg-indigo-500/10 border border-indigo-500/20 px-3 py-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                Formula
              </div>
              <div className="font-mono text-xs text-slate-800 dark:text-slate-200 mt-0.5 break-all">
                {column.formula}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Display Label
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Semantic Type
              </label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as SemanticType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {ALL_SEMANTIC_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.charAt(0).toUpperCase() + t.slice(1)}
                    {t === column.detectedType ? ' (detected)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Default Aggregation
              </label>
              <select
                value={agg}
                onChange={(e) => setAgg(e.target.value as AggregationFn)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {AGG_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {type === 'date' && (
            <div className="rounded-xl border border-violet-200 dark:border-violet-500/30 bg-violet-50/60 dark:bg-violet-500/10 p-3 space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                Date Role / Subtype
              </div>
              <select
                value={dateSubtype}
                onChange={(e) => setDateSubtype(e.target.value as DateSubtype)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-violet-300 dark:border-violet-500/40 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
              >
                <option value="event_time">Event / Transaction Time (drives trends)</option>
                <option value="snapshot_date">Snapshot / Reporting Period (latest snapshot KPIs)</option>
                <option value="lifecycle_date">Lifecycle / Milestone Date (Hire, TMT, Promo)</option>
                <option value="attribute_date">Attribute / Personal Date (Birth Date, DOB)</option>
              </select>
              <p className="text-[10px] text-violet-700/80 dark:text-violet-300/80 leading-relaxed">
                Lifecycle &amp; Attribute dates won&apos;t accidentally trigger KPI % drops on rosters, while remaining selectable manually on any KPI card.
              </p>
            </div>
          )}

          {isNumeric && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Number Formatting
              </div>
              <div className="grid grid-cols-2 gap-3">
                {type === 'currency' && (
                  <div>
                    <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                      Currency
                    </label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    >
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR (€)</option>
                      <option value="GBP">GBP (£)</option>
                      <option value="IDR">IDR (Rp)</option>
                      <option value="JPY">JPY (¥)</option>
                      <option value="INR">INR (₹)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs text-slate-600 dark:text-slate-400 mb-1">
                    Decimal Places
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={4}
                    value={decimals}
                    onChange={(e) => setDecimals(Math.max(0, Math.min(4, Number(e.target.value))))}
                    className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compact}
                  onChange={(e) => setCompact(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Compact notation (e.g. 1.2K, 4.5M)</span>
              </label>
            </div>
          )}

          {(type === 'category' || type === 'boolean') && column.stats.topCategories && column.stats.topCategories.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Detected Category Breakdown
                </span>
                {column.stats.categorySubtype && (
                  <CategorySubtypeBadge subtype={column.stats.categorySubtype} />
                )}
              </div>

              {column.stats.ordinalOrder && (
                <div className="text-[10px] text-indigo-600 dark:text-indigo-400">
                  Natural sort order: <span className="font-mono">{column.stats.ordinalOrder.join(' → ')}</span>
                </div>
              )}

              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {column.stats.topCategories.slice(0, 8).map((item) => (
                  <div key={item.value} className="space-y-0.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                        {item.value}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0 ml-2">
                        {item.count.toLocaleString()} ({item.pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-500/80"
                        style={{ width: `${Math.max(3, item.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {((column.stats.casingAnomalies ?? 0) > 0 || (column.stats.whitespaceAnomalies ?? 0) > 0) &&
                onCleanColumn && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 flex items-center justify-between gap-2">
                    <div className="flex items-start gap-1.5 text-[11px] text-amber-800 dark:text-amber-200">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <span>
                        Detected{' '}
                        {[
                          column.stats.casingAnomalies
                            ? `${column.stats.casingAnomalies} casing duplicate${column.stats.casingAnomalies > 1 ? 's' : ''}`
                            : null,
                          column.stats.whitespaceAnomalies
                            ? `${column.stats.whitespaceAnomalies} extra-space value${column.stats.whitespaceAnomalies > 1 ? 's' : ''}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' & ')}
                        .
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await onCleanColumn();
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-500 text-slate-950 text-[11px] font-semibold hover:bg-amber-400 shrink-0 transition-colors"
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>Clean Now</span>
                    </button>
                  </div>
                )}

              {onCreateCategoryKpis && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCreateCategoryKpis();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 hover:bg-indigo-500/20 transition-colors"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Generate KPI Cards from This Category</span>
                </button>
              )}
            </div>
          )}

          {column.stats.nullCount > 0 && onFillNulls && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-3 space-y-2">
              <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                Fill Empty Values ({column.stats.nullCount.toLocaleString()} blank
                {column.stats.nullCount > 1 ? 's' : ''})
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={fillVal}
                  onChange={(e) => setFillVal(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!fillVal.trim()) return;
                    await onFillNulls(fillVal.trim());
                    onClose();
                  }}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 shrink-0"
                >
                  Fill Blanks
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              {column.isCalculated && onDeleteCalculated && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteCalculated();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Field</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {saving ? 'Applying...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
