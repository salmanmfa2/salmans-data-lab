import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Rows3,
  Search,
  X,
} from 'lucide-react';
import type { LocalFilterRule, TableQueryResult, WidgetConfig } from '@/types/schema';
import { engineClient } from '@/engine/worker/engineClient';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import { formatValue } from '@/engine/utils/formatters';

interface DrillThroughDrawerProps {
  widget: WidgetConfig;
  extraFilters?: LocalFilterRule[];
  label?: string;
  onClose: () => void;
}

export function DrillThroughDrawer({
  widget,
  extraFilters = [],
  label,
  onClose,
}: DrillThroughDrawerProps) {
  const { activeProject, engineRevision, exportWidgetTableCsv } = useWorkspaceStore();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<TableQueryResult | null>(null);

  const combinedLocalFilters = [...(widget.query.localFilters ?? []), ...extraFilters];
  const syntheticTableWidget: WidgetConfig = {
    ...widget,
    type: 'table',
    query: {
      metrics: [],
      localFilters: combinedLocalFilters,
    },
  };

  useEffect(() => {
    setPage(0);
  }, [search, widget.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!activeProject) return;
    let cancelled = false;
    engineClient
      .request({
        type: 'RUN_WIDGET_QUERY',
        widget: syntheticTableWidget,
        relationships: activeProject.relationships,
        filters: activeProject.filters,
        tableParams: { search, page, pageSize: 30 },
      })
      .then((res) => {
        if (!cancelled && res.kind === 'table') {
          setResult(res);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProject, widget.id, search, page, engineRevision]);

  const totalPages = result ? Math.max(1, Math.ceil(result.totalFilteredRows / result.pageSize)) : 1;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/45 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl h-full bg-white dark:bg-[#101621] border-l border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Rows3 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                Underlying Rows — {widget.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {label ? `Scoped to ${label} · ` : ''}
                {result ? `${result.totalFilteredRows.toLocaleString()} matching records` : 'Loading...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => exportWidgetTableCsv(syntheticTableWidget, search)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-slate-50/70 dark:bg-[#0d121b]">
          <div className="relative w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search underlying rows..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              autoFocus
            />
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>
                Page {page + 1} of {totalPages}
              </span>
              <button
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Table Body */}
        <div className="flex-1 overflow-auto">
          {!result ? (
            <div className="h-full flex items-center justify-center">
              <div className="w-6 h-6 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
            </div>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#161e2c]/95 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  {result.columns.map((col) => {
                    const isNum =
                      col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                    return (
                      <th
                        key={col.id}
                        className={`px-3 py-2 font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap ${
                          isNum ? 'text-right' : 'text-left'
                        }`}
                      >
                        {col.label}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {result.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10">
                    {result.columns.map((col) => {
                      const isNum =
                        col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                      return (
                        <td
                          key={col.id}
                          className={`px-3 py-1.5 whitespace-nowrap max-w-[220px] truncate ${
                            isNum
                              ? 'text-right font-mono tabular-nums text-slate-800 dark:text-slate-200'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {formatValue(row[col.id], col.type, col.format)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
