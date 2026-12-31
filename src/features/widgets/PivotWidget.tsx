import type { PivotQueryResult } from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';

interface PivotWidgetProps {
  result: PivotQueryResult;
  onCellClick?: (rowKey: string, colKey: string) => void;
}

export function PivotWidget({ result, onCellClick }: PivotWidgetProps) {
  if (result.colKeys.length === 0 || result.rows.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-4 text-center text-xs text-slate-400">
        Select Row Dimension, Column Dimension (Color By), and Metric in the Widget Inspector to build this Pivot Table.
      </div>
    );
  }

  const maxAbs = result.maxAbsCell || 1;
  const isRank = result.tableCalc === 'rank_desc' || result.tableCalc === 'rank_asc';
  const fmtCell = (val: number) =>
    isRank ? `#${Math.round(val)}` : formatValue(val, result.semanticType, result.format, true);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-3.5 pb-1.5 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
        <span>
          <strong className="text-slate-600 dark:text-slate-300">{result.rowHeader}</strong> ×{' '}
          <strong className="text-slate-600 dark:text-slate-300">{result.colHeader}</strong>
          <span className="ml-1.5 opacity-75">({result.metricLabel})</span>
        </span>
        <span className="tabular-nums">{result.rowCount.toLocaleString()} rows</span>
      </div>

      <div className="flex-1 overflow-auto border-t border-slate-200/80 dark:border-slate-800">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10 bg-slate-100/95 dark:bg-[#171f2e]/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="sticky left-0 z-20 bg-slate-100 dark:bg-[#171f2e] px-3 py-2 text-left font-semibold text-slate-700 dark:text-slate-200 border-r border-slate-200 dark:border-slate-800 whitespace-nowrap">
                {result.rowHeader}
              </th>
              {result.colKeys.map((cKey) => (
                <th
                  key={cKey}
                  className="px-3 py-2 text-right font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                >
                  {cKey}
                </th>
              ))}
              <th className="px-3 py-2 text-right font-bold text-indigo-700 dark:text-indigo-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                Total
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {result.rows.map((r) => (
              <tr key={r.rowKey} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                <td className="sticky left-0 bg-white dark:bg-[#131924] px-3 py-1.5 font-semibold text-slate-800 dark:text-slate-100 border-r border-slate-200/80 dark:border-slate-800 whitespace-nowrap">
                  {r.rowKey}
                </td>
                {r.cells.map((val, cIdx) => {
                  const intensity =
                    val !== null
                      ? isRank
                        ? Math.max(0.08, 1 - (Math.max(1, val) - 1) / Math.max(1, maxAbs))
                        : Math.min(1, Math.abs(val) / maxAbs)
                      : 0;
                  const heatAlpha = (intensity * 0.26).toFixed(3);
                  return (
                    <td
                      key={result.colKeys[cIdx]}
                      onClick={(e) => {
                        if (!onCellClick) return;
                        e.stopPropagation();
                        onCellClick(r.rowKey, result.colKeys[cIdx]);
                      }}
                      style={
                        val !== null && (isRank || val !== 0)
                          ? { backgroundColor: `rgba(99, 102, 241, ${heatAlpha})` }
                          : undefined
                      }
                      className={`px-3 py-1.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-100 ${
                        onCellClick ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-indigo-500' : ''
                      }`}
                    >
                      {val === null ? '—' : fmtCell(val)}
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white border-l border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 whitespace-nowrap">
                  {r.rowTotal === null ? '—' : fmtCell(r.rowTotal)}
                </td>
              </tr>
            ))}
          </tbody>

          <tfoot className="sticky bottom-0 z-10 bg-slate-100/95 dark:bg-[#171f2e]/95 border-t-2 border-slate-300 dark:border-slate-700 font-bold">
            <tr>
              <td className="sticky left-0 bg-slate-100 dark:bg-[#171f2e] px-3 py-2 text-slate-800 dark:text-slate-100 border-r border-slate-200 dark:border-slate-800">
                Total
              </td>
              {result.colTotals.map((tot, idx) => (
                <td
                  key={result.colKeys[idx]}
                  className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap"
                >
                  {tot === null ? '—' : fmtCell(tot)}
                </td>
              ))}
              <td className="px-3 py-2 text-right font-mono tabular-nums text-indigo-700 dark:text-indigo-300 border-l border-slate-200 dark:border-slate-800 whitespace-nowrap">
                {result.grandTotal === null ? '—' : fmtCell(result.grandTotal)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
