export const CHART_PALETTES: Record<string, { label: string; colors: string[]; accent: string }> = {
  indigo: {
    label: 'Indigo Prism',
    accent: '#6366f1',
    colors: ['#6366f1', '#10b981', '#f59e0b', '#0ea5e9', '#ec4899', '#8b5cf6', '#14b8a6', '#f97316'],
  },
  emerald: {
    label: 'Emerald Growth',
    accent: '#10b981',
    colors: ['#10b981', '#0ea5e9', '#6366f1', '#f59e0b', '#14b8a6', '#84cc16', '#ec4899', '#64748b'],
  },
  amber: {
    label: 'Warm Sunset',
    accent: '#f59e0b',
    colors: ['#f59e0b', '#f97316', '#ec4899', '#8b5cf6', '#0ea5e9', '#10b981', '#eab308', '#ef4444'],
  },
  sky: {
    label: 'Ocean Analytics',
    accent: '#0ea5e9',
    colors: ['#0ea5e9', '#3b82f6', '#6366f1', '#14b8a6', '#06b6d4', '#8b5cf6', '#10b981', '#f59e0b'],
  },
  ocean: {
    label: 'Executive Slate',
    accent: '#3b82f6',
    colors: ['#3b82f6', '#64748b', '#0ea5e9', '#10b981', '#f59e0b', '#6366f1', '#94a3b8', '#ec4899'],
  },
};

export const STATUS_CATEGORY_COLORS: Record<string, string> = {
  completed: '#10b981',
  complete: '#10b981',
  paid: '#10b981',
  active: '#10b981',
  success: '#10b981',
  delivered: '#10b981',
  won: '#10b981',
  pending: '#f59e0b',
  processing: '#f59e0b',
  shipped: '#0ea5e9',
  open: '#6366f1',
  refunded: '#ef4444',
  cancelled: '#ef4444',
  canceled: '#ef4444',
  failed: '#ef4444',
  overdue: '#ef4444',
  lost: '#ef4444',
  churned: '#ef4444',
};

export function getPalette(name?: string) {
  return CHART_PALETTES[name ?? 'indigo'] ?? CHART_PALETTES.indigo;
}
