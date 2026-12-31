import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FunctionSquare, Sparkles, X } from 'lucide-react';
import type { DatasetMeta, SemanticType } from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { engineClient } from '@/engine/worker/engineClient';
import { FORMULA_FUNCTIONS_HELP, type FormulaValidationResult } from '@/engine/formulas/formulaEngine';
import { formatValue } from '@/engine/utils/formatters';
import { TypeIcon } from '@/components/ui/TypeBadge';

interface CalculatedFieldModalProps {
  dataset: DatasetMeta;
  onClose: () => void;
  onCreate: (label: string, formula: string, overrideType?: SemanticType) => Promise<void>;
}

export function CalculatedFieldModal({ dataset, onClose, onCreate }: CalculatedFieldModalProps) {
  const [label, setLabel] = useState('');
  const [formula, setFormula] = useState('');
  const [overrideType, setOverrideType] = useState<SemanticType | 'auto'>('auto');
  const [preview, setPreview] = useState<FormulaValidationResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!formula.trim()) {
      setPreview(null);
      return;
    }
    const timer = setTimeout(() => {
      engineClient
        .request({ type: 'PREVIEW_FORMULA', datasetId: dataset.id, formula })
        .then((res) => setPreview(res))
        .catch((err) =>
          setPreview({
            valid: false,
            error: err instanceof Error ? err.message : 'Preview error',
            referencedColumnIds: [],
          })
        );
    }, 180);
    return () => clearTimeout(timer);
  }, [dataset.id, formula]);

  const insertToken = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setFormula((f) => `${f}${token}`);
      return;
    }
    const start = el.selectionStart ?? formula.length;
    const end = el.selectionEnd ?? formula.length;
    const next = formula.slice(0, start) + token + formula.slice(end);
    setFormula(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !formula.trim() || !preview?.valid) return;
    setSubmitting(true);
    try {
      await onCreate(
        label.trim(),
        formula.trim(),
        overrideType === 'auto' ? undefined : overrideType
      );
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131924] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <FunctionSquare className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                New Calculated Field
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add a derived formula column to <span className="font-medium">{dataset.name}</span>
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
          {/* Quick Zero-Typing Formula Templates */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
              Quick Templates (1-click)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(() => {
                const nums = dataset.columns.filter((c) => c.role === 'measure');
                const dates = dataset.columns.filter((c) => getEffectiveType(c) === 'date');
                const cats = dataset.columns.filter(
                  (c) => getEffectiveType(c) === 'category' || getEffectiveType(c) === 'text'
                );
                const m1 = nums[0]?.label;
                const m2 = nums[1]?.label;
                const d1 = dates[0]?.label;
                const c1 = cats[0]?.label;
                const c2 = cats[1]?.label;

                const templates: Array<{
                  chip: string;
                  name: string;
                  expr: string;
                  type: SemanticType | 'auto';
                }> = [];

                if (m1 && m2) {
                  templates.push({
                    chip: 'Difference (A − B)',
                    name: `${m1} - ${m2}`,
                    expr: `[${m1}] - [${m2}]`,
                    type: 'currency',
                  });
                  templates.push({
                    chip: 'Margin / Ratio %',
                    name: `${m1} Margin %`,
                    expr: `SAFE_DIV([${m1}] - [${m2}], [${m1}])`,
                    type: 'percentage',
                  });
                }
                if (m1) {
                  templates.push({
                    chip: 'High / Low Bucket',
                    name: `${m1} Tier`,
                    expr: `IF([${m1}] >= ${Math.round(((nums[0].stats.min ?? 0) + (nums[0].stats.max ?? 100)) / 3)}, "High", "Low")`,
                    type: 'category',
                  });
                }
                if (d1) {
                  templates.push({
                    chip: 'Extract Year',
                    name: `${d1} Year`,
                    expr: `YEAR([${d1}])`,
                    type: 'category',
                  });
                  templates.push({
                    chip: 'Extract Month',
                    name: `${d1} Month`,
                    expr: `MONTH([${d1}])`,
                    type: 'category',
                  });
                }
                if (c1 && c2) {
                  templates.push({
                    chip: 'Join 2 Columns',
                    name: `${c1} - ${c2}`,
                    expr: `CONCAT([${c1}], " - ", [${c2}])`,
                    type: 'category',
                  });
                }

                return templates.map((t) => (
                  <button
                    key={t.chip}
                    type="button"
                    onClick={() => {
                      setLabel(t.name);
                      setFormula(t.expr);
                      setOverrideType(t.type);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25 text-[11px] font-medium hover:bg-indigo-500/20 transition-colors"
                  >
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>{t.chip}</span>
                  </button>
                ));
              })()}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Field Name
              </label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Gross Margin %, Net Revenue, Order Tier"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                autoFocus
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Output Type
              </label>
              <select
                value={overrideType}
                onChange={(e) => setOverrideType(e.target.value as SemanticType | 'auto')}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="auto">Auto-detect</option>
                <option value="currency">Currency ($)</option>
                <option value="percentage">Percentage (%)</option>
                <option value="number">Number</option>
                <option value="category">Category</option>
                <option value="text">Text</option>
              </select>
            </div>
          </div>

          {/* Clickable columns */}
          <div>
            <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Click a column to insert into formula
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
              {dataset.columns.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  onClick={() => insertToken(`[${col.label}]`)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                >
                  <TypeIcon type={getEffectiveType(col)} className="w-3 h-3 opacity-70" />
                  <span>{col.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Formula input */}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Expression
            </label>
            <textarea
              ref={textareaRef}
              value={formula}
              onChange={(e) => setFormula(e.target.value)}
              rows={3}
              placeholder='Example: SAFE_DIV([Revenue] - [Cost], [Revenue])'
              className="w-full px-3 py-2 font-mono text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Live Preview */}
          {preview && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                preview.valid
                  ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-800 dark:text-emerald-200'
                  : 'border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300'
              }`}
            >
              {preview.valid ? (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Valid formula — live sample output (first 5 rows):</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(preview.previewValues ?? []).map((val, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 border border-emerald-500/20 font-mono text-[11px]"
                      >
                        Row {idx + 1}:{' '}
                        {overrideType !== 'auto'
                          ? formatValue(val, overrideType)
                          : val === null
                            ? 'null'
                            : typeof val === 'number'
                              ? String(Number(val.toPrecision(10)))
                              : String(val)}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-rose-500" />
                  <span>{preview.error}</span>
                </div>
              )}
            </div>
          )}

          {/* Quick function cheat-sheet */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-800 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
              Supported Functions (click to insert)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {FORMULA_FUNCTIONS_HELP.map((fn) => (
                <button
                  key={fn.name}
                  type="button"
                  onClick={() => insertToken(fn.name.split('(')[0] + '(')}
                  className="text-left px-2 py-1 rounded-md hover:bg-white dark:hover:bg-slate-800 transition-colors"
                >
                  <div className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400">
                    {fn.name}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{fn.desc}</div>
                </button>
              ))}
            </div>
          </div>

          </div>

          <div className="px-5 py-3.5 flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0f141f] shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !label.trim() || !preview?.valid}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{submitting ? 'Computing...' : 'Create Calculated Field'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
