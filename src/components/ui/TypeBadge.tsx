import React from 'react';
import {
  Activity,
  ArrowDownWideNarrow,
  Calendar,
  DollarSign,
  Globe2,
  Hash,
  KeyRound,
  Percent,
  Sparkles,
  Tag,
  ToggleLeft,
  Type,
} from 'lucide-react';
import type { CategorySubtype, SemanticType } from '@/types/schema';
import { getTypeBadgeColor } from '@/store/useWorkspaceStore';

const TYPE_META: Record<SemanticType, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  currency: { label: 'Currency', icon: DollarSign },
  number: { label: 'Number', icon: Hash },
  percentage: { label: 'Percent', icon: Percent },
  date: { label: 'Date', icon: Calendar },
  category: { label: 'Category', icon: Tag },
  boolean: { label: 'Boolean', icon: ToggleLeft },
  id: { label: 'ID / Key', icon: KeyRound },
  text: { label: 'Text', icon: Type },
};

const SUBTYPE_META: Record<
  CategorySubtype,
  { label: string; cls: string; icon: React.ComponentType<{ className?: string }>; tip: string }
> = {
  status: {
    label: 'Status',
    cls: 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/25',
    icon: Activity,
    tip: 'Detected lifecycle/status values — great for conditional KPIs & rates',
  },
  ordinal: {
    label: 'Ordinal',
    cls: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    icon: ArrowDownWideNarrow,
    tip: 'Detected natural ordered scale — charts sort in logical order',
  },
  geo: {
    label: 'Geo',
    cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/25',
    icon: Globe2,
    tip: 'Detected geographic region or location values',
  },
  binary: {
    label: 'Binary',
    cls: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
    icon: ToggleLeft,
    tip: '2-value categorical split',
  },
  numeric_code: {
    label: 'Code',
    cls: 'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/25',
    icon: Hash,
    tip: 'Low-cardinality discrete numeric code treated as category instead of summed',
  },
  nominal: {
    label: 'Nominal',
    cls: 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20',
    icon: Tag,
    tip: 'Unordered categorical labels',
  },
};

export const ALL_SEMANTIC_TYPES: SemanticType[] = [
  'number',
  'currency',
  'percentage',
  'date',
  'category',
  'boolean',
  'id',
  'text',
];

export function TypeIcon({ type, className = 'w-3.5 h-3.5' }: { type: SemanticType; className?: string }) {
  const Icon = TYPE_META[type]?.icon ?? Type;
  return <Icon className={className} />;
}

export function TypeBadge({
  type,
  isCalculated,
  compact = false,
}: {
  type: SemanticType;
  isCalculated?: boolean;
  compact?: boolean;
}) {
  const meta = TYPE_META[type] ?? TYPE_META.text;
  const Icon = meta.icon;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-medium ${getTypeBadgeColor(
        type
      )} ${compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'}`}
    >
      <Icon className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
      <span>{meta.label}</span>
      {isCalculated && (
        <span title="Calculated Field" className="ml-0.5 inline-flex items-center text-indigo-600 dark:text-indigo-300">
          <Sparkles className="w-2.5 h-2.5" />
        </span>
      )}
    </span>
  );
}

export function CategorySubtypeBadge({ subtype }: { subtype: CategorySubtype }) {
  const meta = SUBTYPE_META[subtype];
  if (!meta) return null;
  const Icon = meta.icon;
  return (
    <span
      title={meta.tip}
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${meta.cls}`}
    >
      <Icon className="w-2.5 h-2.5" />
      <span>{meta.label}</span>
    </span>
  );
}
