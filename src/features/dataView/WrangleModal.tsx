import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Eraser,
  Filter,
  Scissors,
  Sparkles,
  Type,
  Wrench,
  X,
} from 'lucide-react';
import type {
  DatasetMeta,
  WrangleOperation,
  WranglePreviewResult,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { engineClient, isRequestCancelled } from '@/engine/worker/engineClient';

type WrangleTab = 'replace_values' | 'split_column' | 'filter_rows' | 'standardize_text';

const COMMON_PLACEHOLDERS = ['-', '--', 'N/A', 'null', '#N/A', 'None'];
const COMMON_DELIMITERS: Array<{ label: string; value: string }> = [
  { label: 'Hyphen (-)', value: '-' },
  { label: 'Comma (,)', value: ',' },
  { label: 'Slash (/)', value: '/' },
  { label: 'Pipe (|)', value: '|' },
  { label: 'Underscore (_)', value: '_' },
  { label: 'Space', value: ' ' },
];

interface WrangleModalProps {
  dataset: DatasetMeta;
  initialColumnId?: string;
  onClose: () => void;
  onApply: (operation: WrangleOperation) => Promise<{ affectedCount: number; summary: string } | null>;
}

export function WrangleModal({
  dataset,
  initialColumnId,
  onClose,
  onApply,
}: WrangleModalProps) {
  const textOrCatCols = useMemo(
    () =>
      dataset.columns.filter((c) => {
        const t = getEffectiveType(c);
        return t === 'category' || t === 'text' || t === 'id' || t === 'boolean';
      }),
    [dataset.columns]
  );

  const defaultColId =
    initialColumnId ?? textOrCatCols[0]?.id ?? dataset.columns[0]?.id ?? '';

  const [tab, setTab] = useState<WrangleTab>('replace_values');
  const [applying, setApplying] = useState(false);

  // Tab 1: Replace Values / Convert Placeholders to Empty
  const [replaceColId, setReplaceColId] = useState<string>(initialColumnId ?? '');
  const [selectedChips, setSelectedChips] = useState<string[]>(['-']);
  const [customFind, setCustomFind] = useState('');
  const [replaceToNull, setReplaceToNull] = useState(true);
  const [replaceText, setReplaceText] = useState('');
  const [matchMode, setMatchMode] = useState<'exact' | 'contains'>('exact');
  const [caseSensitive, setCaseSensitive] = useState(false);

  // Tab 2: Split Column
  const [splitColId, setSplitColId] = useState<string>(defaultColId);
  const [delimiter, setDelimiter] = useState<string>('-');
  const splitSrcLabel =
    dataset.columns.find((c) => c.id === splitColId)?.label ?? 'Column';
  const [leftLabel, setLeftLabel] = useState<string>(`${splitSrcLabel} (Part 1)`);
  const [rightLabel, setRightLabel] = useState<string>(`${splitSrcLabel} (Part 2)`);

  // Tab 3: Filter / Remove Rows
  const [filterColId, setFilterColId] = useState<string>(defaultColId);
  const [filterCondition, setFilterCondition] = useState<
    'is_empty' | 'is_not_empty' | 'equals' | 'not_equals' | 'contains'
  >('is_empty');
  const [filterValue, setFilterValue] = useState<string>('');
  const [filterAction, setFilterAction] = useState<'drop' | 'keep'>('drop');

  // Tab 4: Standardize Text
  const [stdColId, setStdColId] = useState<string>(defaultColId);
  const [stdTrim, setStdTrim] = useState<boolean>(true);
  const [stdCasing, setStdCasing] = useState<'none' | 'title' | 'upper' | 'lower'>('title');

  // Live preview state
  const [preview, setPreview] = useState<WranglePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const handleSplitColChange = (colId: string) => {
    setSplitColId(colId);
    const lbl = dataset.columns.find((c) => c.id === colId)?.label ?? 'Column';
    setLeftLabel(`${lbl} (Part 1)`);
    setRightLabel(`${lbl} (Part 2)`);
  };

  const operation = useMemo<WrangleOperation | null>(() => {
    if (tab === 'replace_values') {
      const findValues = [
        ...selectedChips,
        ...(customFind.trim() ? [customFind] : []),
      ];
      if (findValues.length === 0) return null;
      return {
        kind: 'replace_values',
        columnId: replaceColId || undefined,
        findValues,
        replaceWith: replaceToNull ? null : replaceText,
        matchMode,
        caseSensitive,
      };
    }
    if (tab === 'split_column') {
      if (!splitColId || !delimiter) return null;
      return {
        kind: 'split_column',
        columnId: splitColId,
        delimiter,
        leftLabel: leftLabel.trim() || `${splitSrcLabel} (Part 1)`,
        rightLabel: rightLabel.trim() || `${splitSrcLabel} (Part 2)`,
      };
    }
    if (tab === 'filter_rows') {
      if (!filterColId) return null;
      return {
        kind: 'filter_rows',
        columnId: filterColId,
        condition: filterCondition,
        value: filterValue,
        action: filterAction,
      };
    }
    if (!stdColId) return null;
    return {
      kind: 'standardize_text',
      columnId: stdColId,
      trim: stdTrim,
      casing: stdCasing,
    };
  }, [
    tab,
    replaceColId,
    selectedChips,
    customFind,
    replaceToNull,
    replaceText,
    matchMode,
    caseSensitive,
    splitColId,
    delimiter,
    leftLabel,
    rightLabel,
    splitSrcLabel,
    filterColId,
    filterCondition,
    filterValue,
    filterAction,
    stdColId,
    stdTrim,
    stdCasing,
  ]);

  useEffect(() => {
    if (!operation) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = setTimeout(() => {
      engineClient
        .request(
          {
            type: 'PREVIEW_WRANGLE',
            datasetId: dataset.id,
            operation,
          },
          { channel: 'wranglePreview' }
        )
        .then((res) => {
          if (!cancelled) {
            setPreview(res);
            setPreviewLoading(false);
          }
        })
        .catch((err) => {
          if (!cancelled && !isRequestCancelled(err)) {
            setPreview(null);
            setPreviewLoading(false);
          }
        });
    }, 100);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [dataset.id, operation]);

  const toggleChip = (chip: string) => {
    setSelectedChips((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip]
    );
  };

  const canApply =
    Boolean(operation) &&
    !applying &&
    !previewLoading &&
    (preview ? preview.affectedCount > 0 && preview.resultingRowCount > 0 : false);

  const handleApply = async () => {
    if (!operation || !canApply) return;
    setApplying(true);
    try {
      const res = await onApply(operation);
      if (res) {
        onClose();
      }
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#111722] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <Wrench className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Data Wrangling — {dataset.name}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Clean placeholders, split fields, filter rows, or standardize text with live impact preview
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Procedure Tabs */}
        <div className="px-5 pt-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111722] flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: 'replace_values', label: 'Replace / Empty', icon: Eraser },
              { id: 'split_column', label: 'Split Column', icon: Scissors },
              { id: 'filter_rows', label: 'Filter Rows', icon: Filter },
              { id: 'standardize_text', label: 'Standardize Text', icon: Type },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {tab === 'replace_values' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Target Column Scope
                </label>
                <select
                  value={replaceColId}
                  onChange={(e) => setReplaceColId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  <option value="">All text, category, ID &amp; date columns</option>
                  {dataset.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({getEffectiveType(c)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Find Values (1-click placeholders or custom value)
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {COMMON_PLACEHOLDERS.map((chip) => {
                    const active = selectedChips.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => toggleChip(chip)}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-mono transition-colors ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
                <input
                  type="text"
                  value={customFind}
                  onChange={(e) => setCustomFind(e.target.value)}
                  placeholder="Optional custom text to find (e.g. TBD, Belum Ada)..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Replace With
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setReplaceToNull(true)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        replaceToNull
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Empty (Null)
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplaceToNull(false)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                        !replaceToNull
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Custom Value
                    </button>
                  </div>
                </div>

                {!replaceToNull && (
                  <input
                    type="text"
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    placeholder="Enter replacement value..."
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                )}

                <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-600 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={matchMode === 'exact'}
                      onChange={() => setMatchMode('exact')}
                      className="text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Exact cell match</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      checked={matchMode === 'contains'}
                      onChange={() => setMatchMode('contains')}
                      className="text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Contains substring</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer ml-auto">
                    <input
                      type="checkbox"
                      checked={caseSensitive}
                      onChange={(e) => setCaseSensitive(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Case sensitive</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {tab === 'split_column' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Column to Split
                </label>
                <select
                  value={splitColId}
                  onChange={(e) => handleSplitColChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {dataset.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({getEffectiveType(c)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Delimiter
                </label>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {COMMON_DELIMITERS.map((d) => (
                    <button
                      key={d.value}
                      type="button"
                      onClick={() => setDelimiter(d.value)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                        delimiter === d.value
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  value={delimiter}
                  onChange={(e) => setDelimiter(e.target.value)}
                  placeholder="Custom delimiter..."
                  className="w-40 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    New Left Column Name
                  </label>
                  <input
                    type="text"
                    value={leftLabel}
                    onChange={(e) => setLeftLabel(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    New Right Column Name
                  </label>
                  <input
                    type="text"
                    value={rightLabel}
                    onChange={(e) => setRightLabel(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'filter_rows' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Column
                  </label>
                  <select
                    value={filterColId}
                    onChange={(e) => setFilterColId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    {dataset.columns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Condition
                  </label>
                  <select
                    value={filterCondition}
                    onChange={(e) =>
                      setFilterCondition(
                        e.target.value as
                          | 'is_empty'
                          | 'is_not_empty'
                          | 'equals'
                          | 'not_equals'
                          | 'contains'
                      )
                    }
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    <option value="is_empty">Is Empty / Blank</option>
                    <option value="is_not_empty">Is Not Empty</option>
                    <option value="equals">Equals</option>
                    <option value="not_equals">Does Not Equal</option>
                    <option value="contains">Contains</option>
                  </select>
                </div>
              </div>

              {filterCondition !== 'is_empty' && filterCondition !== 'is_not_empty' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                    Match Value
                  </label>
                  <input
                    type="text"
                    value={filterValue}
                    onChange={(e) => setFilterValue(e.target.value)}
                    placeholder="e.g. -, Test, Archived..."
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Row Action
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFilterAction('drop')}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      filterAction === 'drop'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Drop matching rows
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterAction('keep')}
                    className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-colors ${
                      filterAction === 'keep'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Keep only matching rows
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'standardize_text' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Column
                </label>
                <select
                  value={stdColId}
                  onChange={(e) => setStdColId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                >
                  {dataset.columns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label} ({getEffectiveType(c)})
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stdTrim}
                  onChange={(e) => setStdTrim(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Trim leading/trailing whitespace &amp; collapse double spaces</span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  Letter Casing
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'none', label: 'Keep' },
                      { id: 'title', label: 'Title Case' },
                      { id: 'upper', label: 'UPPER' },
                      { id: 'lower', label: 'lower' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStdCasing(opt.id)}
                      className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                        stdCasing === opt.id
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Live Impact Preview */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#0e131d] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                <span>Live Impact Preview</span>
              </div>
              {previewLoading ? (
                <span className="text-[11px] text-slate-400">Scanning {dataset.rowCount.toLocaleString()} rows...</span>
              ) : preview ? (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums ${
                    preview.resultingRowCount === 0
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : preview.affectedCount > 0
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200/70 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {preview.summary}
                </span>
              ) : (
                <span className="text-[11px] text-slate-400">Configure rule above</span>
              )}
            </div>

            {preview && preview.resultingRowCount === 0 && (
              <div className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Cannot apply — this filter would remove every row in the dataset.</span>
              </div>
            )}

            {preview && preview.samples.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {preview.samples.map((s, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 text-[11px] font-mono bg-white dark:bg-[#141b27] px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800"
                  >
                    <span className="text-slate-600 dark:text-slate-300 truncate max-w-[44%]">
                      {s.before}
                    </span>
                    <ArrowRight className="w-3 h-3 text-indigo-500 shrink-0" />
                    <span className="text-emerald-700 dark:text-emerald-300 font-semibold truncate">
                      {s.after}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0e131d] flex items-center justify-between gap-3 shrink-0">
          <span className="text-[11px] text-slate-400">
            Re-profiles affected columns automatically.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canApply}
              onClick={handleApply}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed shadow-sm transition-colors"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{applying ? 'Applying...' : 'Apply Transform'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
