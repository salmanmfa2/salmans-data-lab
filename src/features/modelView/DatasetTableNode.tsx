import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Database, Link2 } from 'lucide-react';
import type { DatasetMeta } from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { TypeIcon } from '@/components/ui/TypeBadge';

export interface DatasetNodeData extends Record<string, unknown> {
  dataset: DatasetMeta;
  linkedColumnIds: string[];
}

export type DatasetNode = Node<DatasetNodeData, 'datasetTable'>;

export function DatasetTableNode({ data, selected }: NodeProps<DatasetNode>) {
  const { dataset, linkedColumnIds } = data;
  const linkedSet = new Set(linkedColumnIds);

  return (
    <div
      className={`w-64 rounded-2xl border bg-white dark:bg-[#131924] shadow-md overflow-visible transition-shadow ${
        selected
          ? 'border-indigo-500 ring-2 ring-indigo-500/20'
          : 'border-slate-200 dark:border-slate-700/80'
      }`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 rounded-t-2xl bg-slate-900 dark:bg-[#1a2333] text-white flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Database className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
          <span className="text-xs font-semibold truncate">{dataset.name}</span>
        </div>
        <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] font-mono text-slate-300 shrink-0">
          {dataset.rowCount.toLocaleString()}
        </span>
      </div>

      {/* Columns */}
      <div className="py-1.5 divide-y divide-slate-100 dark:divide-slate-800/70">
        {dataset.columns.map((col) => {
          const effType = getEffectiveType(col);
          const isLinked = linkedSet.has(col.id);
          const isKey = effType === 'id';

          return (
            <div
              key={col.id}
              className={`relative px-3.5 py-1.5 flex items-center justify-between gap-2 text-xs transition-colors ${
                isLinked
                  ? 'bg-indigo-50/70 dark:bg-indigo-500/15'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <Handle
                type="source"
                position={Position.Left}
                id={`${col.id}::left`}
                className={`!w-2.5 !h-2.5 !border-2 !border-white dark:!border-[#131924] transition-transform hover:!scale-125 ${
                  isLinked || isKey ? '!bg-indigo-500' : '!bg-slate-400 dark:!bg-slate-600'
                }`}
              />

              <div className="flex items-center gap-1.5 min-w-0">
                <TypeIcon
                  type={effType}
                  className={`w-3 h-3 shrink-0 ${
                    isKey
                      ? 'text-rose-500'
                      : isLinked
                        ? 'text-indigo-500'
                        : 'text-slate-400'
                  }`}
                />
                <span
                  className={`truncate ${
                    isLinked || isKey
                      ? 'font-semibold text-slate-900 dark:text-slate-100'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {col.label}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isLinked && <Link2 className="w-3 h-3 text-indigo-500" />}
                <span className="text-[10px] font-mono text-slate-400 uppercase">
                  {effType.slice(0, 3)}
                </span>
              </div>

              <Handle
                type="source"
                position={Position.Right}
                id={`${col.id}::right`}
                className={`!w-2.5 !h-2.5 !border-2 !border-white dark:!border-[#131924] transition-transform hover:!scale-125 ${
                  isLinked || isKey ? '!bg-indigo-500' : '!bg-slate-400 dark:!bg-slate-600'
                }`}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
