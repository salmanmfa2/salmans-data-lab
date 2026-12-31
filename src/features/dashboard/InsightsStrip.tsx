import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Lightbulb,
  PieChart,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type { InsightItem } from '@/types/schema';
import { engineClient } from '@/engine/worker/engineClient';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

function getInsightStyle(item: InsightItem) {
  switch (item.tone) {
    case 'positive':
      return {
        border: 'border-emerald-500/25 bg-emerald-500/[0.07]',
        iconCls: 'text-emerald-600 dark:text-emerald-400',
        titleCls: 'text-emerald-900 dark:text-emerald-200',
      };
    case 'negative':
      return {
        border: 'border-rose-500/25 bg-rose-500/[0.07]',
        iconCls: 'text-rose-600 dark:text-rose-400',
        titleCls: 'text-rose-900 dark:text-rose-200',
      };
    case 'warn':
      return {
        border: 'border-amber-500/30 bg-amber-500/[0.08]',
        iconCls: 'text-amber-600 dark:text-amber-400',
        titleCls: 'text-amber-900 dark:text-amber-200',
      };
    default:
      return {
        border: 'border-indigo-500/20 bg-indigo-500/[0.06]',
        iconCls: 'text-indigo-600 dark:text-indigo-400',
        titleCls: 'text-slate-900 dark:text-slate-100',
      };
  }
}

function InsightIcon({ item, className }: { item: InsightItem; className: string }) {
  if (item.kind === 'trend') {
    return item.tone === 'negative' ? (
      <TrendingDown className={className} />
    ) : (
      <TrendingUp className={className} />
    );
  }
  if (item.kind === 'peak') return <Award className={className} />;
  if (item.kind === 'concentration') return <PieChart className={className} />;
  if (item.kind === 'status' && item.tone === 'warn') return <AlertTriangle className={className} />;
  return <Lightbulb className={className} />;
}

export function InsightsStrip() {
  const { activeProject, engineRevision, toggleInsights, presentMode } = useWorkspaceStore();
  const [insights, setInsights] = useState<InsightItem[]>([]);

  const datasets = activeProject?.datasets ?? [];
  const relationships = activeProject?.relationships ?? [];
  const filters = activeProject?.filters ?? [];

  useEffect(() => {
    if (datasets.length === 0) {
      setInsights([]);
      return;
    }
    let cancelled = false;
    engineClient
      .request(
        {
          type: 'GENERATE_INSIGHTS',
          relationships,
          filters,
        },
        { channel: 'insights' }
      )
      .then((res) => {
        if (!cancelled) setInsights(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [datasets.length, relationships, filters, engineRevision]);

  if (insights.length === 0) return null;

  return (
    <div className="mb-3.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-[#101621]/90 p-2.5 flex flex-wrap items-center gap-2 print:mb-4">
      <div className="flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 shrink-0">
        <Lightbulb className="w-3.5 h-3.5" />
        <span>Key Insights</span>
      </div>

      <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 min-w-[260px]">
        {insights.map((item) => {
          const st = getInsightStyle(item);
          return (
            <div
              key={item.id}
              className={`rounded-lg border px-2.5 py-1.5 flex items-start gap-2 min-w-0 ${st.border}`}
            >
              <InsightIcon item={item} className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${st.iconCls}`} />
              <div className="min-w-0">
                <div className={`text-[11px] font-semibold truncate ${st.titleCls}`}>
                  {item.title}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  {item.detail}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {!presentMode && (
        <button
          type="button"
          onClick={toggleInsights}
          title="Hide Auto-Insights strip"
          className="no-print p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
