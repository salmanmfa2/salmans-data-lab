import React, { useMemo, useState } from 'react';
import { ClipboardPaste, Sparkles, X } from 'lucide-react';

interface PasteDataModalProps {
  onClose: () => void;
  onImport: (name: string, text: string) => Promise<void>;
}

export function PasteDataModal({ onClose, onImport }: PasteDataModalProps) {
  const [name, setName] = useState('Pasted Dataset');
  const [text, setText] = useState('');
  const [importing, setImporting] = useState(false);

  const quickStats = useMemo(() => {
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return null;
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const cols = lines[0].split(sep).filter((c) => c.trim().length > 0).length;
    return {
      rows: lines.length - 1,
      cols,
      format: sep === '\t' ? 'TSV (Excel / Sheets)' : 'CSV',
    };
  }, [text]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setImporting(true);
    try {
      await onImport(name.trim() || 'Pasted Dataset', text);
      onClose();
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#131924] shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <ClipboardPaste className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Paste Tabular Data
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Copy cells directly from Excel, Google Sheets, or any CSV and paste below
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
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Dataset Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Monthly Targets, Q2 Pipeline"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tabular Data (first row = column headers)
                </label>
                {quickStats && (
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    Detected {quickStats.rows.toLocaleString()} rows · {quickStats.cols} cols · {quickStats.format}
                  </span>
                )}
              </div>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={10}
                placeholder={'region,month,target\nNorth America,2026-01,85000\nEurope,2026-01,62000'}
                className="w-full px-3 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                autoFocus
              />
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
              disabled={importing || !quickStats}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{importing ? 'Profiling...' : 'Import Pasted Table'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
