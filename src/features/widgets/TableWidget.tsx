import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
} from 'lucide-react';
import type { TableQueryResult } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';

function getStatusPillClass(val: string): string {
  const lower = val.trim().toLowerCase();
  if (/^(completed|complete|paid|active|won|approved|success|succeeded|delivered|done|published)$/.test(lower)) {
    return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/25';
  }
  if (/^(refunded|cancelled|canceled|churned|lost|failed|rejected|overdue|unpaid|error|blocked)$/.test(lower)) {
    return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/25';
  }
  if (/^(pending|processing|shipped|in progress|paused|trial|draft|open|todo)$/.test(lower)) {
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25';
  }
  return 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/25';
}

interface TableWidgetProps {
  result: TableQueryResult;
  search: string;
  onSearchChange: (val: string) => void;
  sortColumnId?: string;
  sortDirection?: 'asc' | 'desc';
  onToggleSort: (colId: string) => void;
  onPageChange: (page: number) => void;
  onExportCsv?: () => void;
}

export function TableWidget({
  result,
  search,
  onSearchChange,
  sortColumnId,
  sortDirection,
  onToggleSort,
  onPageChange,
  onExportCsv,
}: TableWidgetProps) {
  const totalPages = Math.max(1, Math.ceil(result.totalFilteredRows / result.pageSize));

  return (
    <div className="h-full flex flex-col overflow-hidden">
      {/* Compact search toolbar */}
      <div className="px-3 pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="relative flex-1 max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter table..."
            className="w-full pl-8 pr-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/70 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] text-slate-400 tabular-nums">
            {result.totalFilteredRows.toLocaleString()} rows
          </span>
          {onExportCsv && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onExportCsv();
              }}
              title="Export filtered rows to CSV"
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
            >
              <Download className="w-3 h-3" />
              <span>CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Scrollable table body */}
      <div className="flex-1 overflow-auto border-t border-slate-200/80 dark:border-slate-800">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-[#171f2e]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
            <tr>
              {result.columns.map((col) => {
                const isNumeric =
                  col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                const activeSort = sortColumnId === col.id;
                return (
                  <th
                    key={col.id}
                    onClick={() => onToggleSort(col.id)}
                    className={`px-3 py-2 font-semibold text-slate-600 dark:text-slate-300 cursor-pointer select-none hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap ${
                      isNumeric ? 'text-right' : 'text-left'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1">
                      <span>{col.label}</span>
                      {activeSort ? (
                        sortDirection === 'desc' ? (
                          <ArrowDown className="w-3 h-3 text-indigo-500" />
                        ) : (
                          <ArrowUp className="w-3 h-3 text-indigo-500" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-30" />
                      )}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {result.rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className="hover:bg-indigo-50/40 dark:hover:bg-indigo-500/10 transition-colors"
              >
                {result.columns.map((col) => {
                  const isNumeric =
                    col.type === 'number' || col.type === 'currency' || col.type === 'percentage';
                  const cellVal = row[col.id];
                  const isStatusPill =
                    col.subtype === 'status' && cellVal !== null && cellVal !== undefined && String(cellVal) !== '';
                  return (
                    <td
                      key={col.id}
                      className={`px-3 py-1.5 whitespace-nowrap max-w-[220px] truncate ${
                        isNumeric
                          ? 'text-right font-mono tabular-nums text-slate-800 dark:text-slate-200'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {isStatusPill ? (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium ${getStatusPillClass(
                            String(cellVal)
                          )}`}
                        >
                          {String(cellVal)}
                        </span>
                      ) : (
                        formatValue(cellVal, col.type, col.format)
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {result.rows.length === 0 && (
              <tr>
                <td
                  colSpan={Math.max(1, result.columns.length)}
                  className="px-4 py-8 text-center text-slate-400"
                >
                  No matching rows found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      {totalPages > 1 && (
        <div className="px-3 py-1.5 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 shrink-0 bg-slate-50/60 dark:bg-[#111722]">
          <span>
            Page {result.page + 1} of {totalPages}
          </span>
          <div className="flex items-center gap-1">
            <button
              disabled={result.page === 0}
              onClick={() => onPageChange(result.page - 1)}
              className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-white dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={result.page + 1 >= totalPages}
              onClick={() => onPageChange(result.page + 1)}
              className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-white dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
