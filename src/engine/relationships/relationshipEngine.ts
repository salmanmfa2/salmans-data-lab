import type {
  CellValue,
  ColumnarTable,
  DatasetMeta,
  DatasetRelationship,
  DateRangeValue,
  GlobalFilter,
  NumberRangeValue,
  RelationshipCardinality,
  RelationshipSuggestion,
} from '@/types/schema';

export function normalizeKey(val: CellValue | undefined): string | null {
  if (val === null || val === undefined || val === '') return null;
  return String(val).trim();
}

export interface RelationshipValidation {
  valid: boolean;
  error?: string;
}

/**
 * Ensures relationships form an acyclic forest (at most one unambiguous active path
 * between any two datasets, preventing ambiguous join / filter cycles).
 */
export function validateRelationship(
  existing: DatasetRelationship[],
  candidate: Omit<DatasetRelationship, 'id'>,
  ignoreRelationshipId?: string
): RelationshipValidation {
  if (candidate.fromDatasetId === candidate.toDatasetId) {
    return { valid: false, error: 'A dataset cannot be linked to itself.' };
  }

  const active = existing.filter((r) => r.id !== ignoreRelationshipId);

  const dup = active.find(
    (r) =>
      (r.fromDatasetId === candidate.fromDatasetId && r.toDatasetId === candidate.toDatasetId) ||
      (r.fromDatasetId === candidate.toDatasetId && r.toDatasetId === candidate.fromDatasetId)
  );
  if (dup) {
    return {
      valid: false,
      error: 'These two datasets already have an active relationship. Edit or remove it first.',
    };
  }

  // Check if already connected via BFS (adding this edge would form a cycle)
  const path = findRelationshipPath(active, candidate.fromDatasetId, candidate.toDatasetId);
  if (path && path.length > 0) {
    return {
      valid: false,
      error:
        'Adding this link would create a circular path between datasets, causing ambiguous filters.',
    };
  }

  return { valid: true };
}

export interface RelationshipMatchAnalysis {
  cardinality: RelationshipCardinality;
  matchRate: number;
  matchedCount: number;
  totalCount: number;
  fromUniqueRatio: number;
  toUniqueRatio: number;
  unmatchedSamples: string[];
}

export function analyzeRelationshipMatch(
  fromTable: ColumnarTable,
  fromColumnId: string,
  toTable: ColumnarTable,
  toColumnId: string
): RelationshipMatchAnalysis {
  const fromVals = fromTable.columns[fromColumnId] ?? [];
  const toVals = toTable.columns[toColumnId] ?? [];

  const fromKeys = new Set<string>();
  let fromNonNull = 0;
  for (let i = 0; i < fromVals.length; i++) {
    const k = normalizeKey(fromVals[i]);
    if (k !== null) {
      fromNonNull++;
      fromKeys.add(k);
    }
  }

  const toKeys = new Set<string>();
  let toNonNull = 0;
  for (let i = 0; i < toVals.length; i++) {
    const k = normalizeKey(toVals[i]);
    if (k !== null) {
      toNonNull++;
      toKeys.add(k);
    }
  }

  const fromUniqueRatio = fromNonNull > 0 ? fromKeys.size / fromNonNull : 0;
  const toUniqueRatio = toNonNull > 0 ? toKeys.size / toNonNull : 0;

  let cardinality: RelationshipCardinality = 'many_to_one';
  if (fromUniqueRatio >= 0.98 && toUniqueRatio >= 0.98) {
    cardinality = 'one_to_one';
  } else if (toUniqueRatio >= 0.98) {
    cardinality = 'many_to_one';
  } else if (fromUniqueRatio >= 0.98) {
    cardinality = 'one_to_many';
  } else {
    // Fallback based on relative uniqueness
    cardinality = toUniqueRatio >= fromUniqueRatio ? 'many_to_one' : 'one_to_many';
  }

  // Compute match rate & collect up to 6 distinct unmatched sample keys
  let matchedCount = 0;
  let totalCount = 0;
  const unmatchedSet = new Set<string>();
  if (cardinality === 'one_to_many') {
    totalCount = toNonNull;
    for (let i = 0; i < toVals.length; i++) {
      const k = normalizeKey(toVals[i]);
      if (k !== null) {
        if (fromKeys.has(k)) matchedCount++;
        else if (unmatchedSet.size < 6) unmatchedSet.add(k);
      }
    }
  } else {
    totalCount = fromNonNull;
    for (let i = 0; i < fromVals.length; i++) {
      const k = normalizeKey(fromVals[i]);
      if (k !== null) {
        if (toKeys.has(k)) matchedCount++;
        else if (unmatchedSet.size < 6) unmatchedSet.add(k);
      }
    }
  }

  const matchRate = totalCount > 0 ? matchedCount / totalCount : 0;

  return {
    cardinality,
    matchRate,
    matchedCount,
    totalCount,
    fromUniqueRatio,
    toUniqueRatio,
    unmatchedSamples: Array.from(unmatchedSet),
  };
}

export interface RelationshipHop {
  relationship: DatasetRelationship;
  fromDatasetId: string;
  fromColumnId: string;
  toDatasetId: string;
  toColumnId: string;
}

/**
 * Finds the shortest path of hops starting at startDatasetId and ending at targetDatasetId.
 */
export function findRelationshipPath(
  relationships: DatasetRelationship[],
  startDatasetId: string,
  targetDatasetId: string
): RelationshipHop[] | null {
  if (startDatasetId === targetDatasetId) return [];

  const queue: Array<{ datasetId: string; path: RelationshipHop[] }> = [
    { datasetId: startDatasetId, path: [] },
  ];
  const visited = new Set<string>([startDatasetId]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const rel of relationships) {
      let nextDatasetId: string | null = null;
      let hop: RelationshipHop | null = null;

      if (rel.fromDatasetId === current.datasetId && !visited.has(rel.toDatasetId)) {
        nextDatasetId = rel.toDatasetId;
        hop = {
          relationship: rel,
          fromDatasetId: rel.fromDatasetId,
          fromColumnId: rel.fromColumnId,
          toDatasetId: rel.toDatasetId,
          toColumnId: rel.toColumnId,
        };
      } else if (rel.toDatasetId === current.datasetId && !visited.has(rel.fromDatasetId)) {
        nextDatasetId = rel.fromDatasetId;
        hop = {
          relationship: rel,
          fromDatasetId: rel.toDatasetId,
          fromColumnId: rel.toColumnId,
          toDatasetId: rel.fromDatasetId,
          toColumnId: rel.fromColumnId,
        };
      }

      if (nextDatasetId && hop) {
        const nextPath = [...current.path, hop];
        if (nextDatasetId === targetDatasetId) return nextPath;
        visited.add(nextDatasetId);
        queue.push({ datasetId: nextDatasetId, path: nextPath });
      }
    }
  }

  return null;
}

function isFilterActive(filter: GlobalFilter): boolean {
  if (filter.type === 'category_multi') {
    return Array.isArray(filter.value) && filter.value.length > 0;
  }
  if (filter.type === 'date_range') {
    const val = filter.value as DateRangeValue;
    return Boolean(val?.start || val?.end);
  }
  if (filter.type === 'number_range') {
    const val = filter.value as NumberRangeValue;
    return val?.min !== null && val?.min !== undefined
      ? true
      : val?.max !== null && val?.max !== undefined;
  }
  return false;
}

function applySingleFilterToMask(
  mask: Uint8Array,
  colVals: CellValue[],
  filter: GlobalFilter
): boolean {
  let changed = false;
  if (filter.type === 'category_multi') {
    const selected = new Set((filter.value as string[]).map((v) => String(v)));
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const v = colVals[i];
      if (v === null || v === undefined || !selected.has(String(v))) {
        mask[i] = 0;
        changed = true;
      }
    }
  } else if (filter.type === 'date_range') {
    const { start, end } = filter.value as DateRangeValue;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const v = colVals[i];
      if (v === null || v === undefined) {
        mask[i] = 0;
        changed = true;
        continue;
      }
      const str = String(v).slice(0, 10);
      if ((start && str < start) || (end && str > end)) {
        mask[i] = 0;
        changed = true;
      }
    }
  } else if (filter.type === 'number_range') {
    const { min, max } = filter.value as NumberRangeValue;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const v = colVals[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        mask[i] = 0;
        changed = true;
        continue;
      }
      if ((min !== null && min !== undefined && v < min) || (max !== null && max !== undefined && v > max)) {
        mask[i] = 0;
        changed = true;
      }
    }
  }
  return changed;
}

/**
 * Returns directed filter edges derived from relationship cardinality & filterDirection.
 * In Power BI semantics:
 * - many_to_one: One-side (to) filters Many-side (from) by default; 'both' also flows from -> to
 * - one_to_many: One-side (from) filters Many-side (to) by default; 'both' also flows to -> from
 * - one_to_one: flows both ways
 */
export function getFilterFlowDirections(
  rel: DatasetRelationship
): Array<{ sourceDatasetId: string; sourceColumnId: string; targetDatasetId: string; targetColumnId: string }> {
  const toToFrom = {
    sourceDatasetId: rel.toDatasetId,
    sourceColumnId: rel.toColumnId,
    targetDatasetId: rel.fromDatasetId,
    targetColumnId: rel.fromColumnId,
  };
  const fromToTo = {
    sourceDatasetId: rel.fromDatasetId,
    sourceColumnId: rel.fromColumnId,
    targetDatasetId: rel.toDatasetId,
    targetColumnId: rel.toColumnId,
  };

  if (rel.cardinality === 'one_to_one' || rel.filterDirection === 'both') {
    return [toToFrom, fromToTo];
  }
  if (rel.cardinality === 'many_to_one') {
    return [toToFrom];
  }
  return [fromToTo];
}

/**
 * Computes active row masks (1 = visible, 0 = filtered out) for every dataset,
 * propagating active global filters across linked datasets.
 */
export function computePropagatedMasks(
  tables: Map<string, ColumnarTable>,
  relationships: DatasetRelationship[],
  filters: GlobalFilter[]
): Map<string, Uint8Array> {
  const masks = new Map<string, Uint8Array>();
  const constrained = new Set<string>();

  for (const [datasetId, table] of tables.entries()) {
    const mask = new Uint8Array(table.rowCount);
    mask.fill(1);
    masks.set(datasetId, mask);
  }

  for (const filter of filters) {
    if (!isFilterActive(filter)) continue;
    const table = tables.get(filter.datasetId);
    const mask = masks.get(filter.datasetId);
    if (!table || !mask) continue;
    const colVals = table.columns[filter.columnId];
    if (!colVals) continue;
    applySingleFilterToMask(mask, colVals, filter);
    constrained.add(filter.datasetId);
  }

  if (constrained.size === 0 || relationships.length === 0) {
    return masks;
  }

  const flowEdges = relationships.flatMap(getFilterFlowDirections);
  let dirty = new Set<string>(constrained);
  let iterations = 0;
  const maxIterations = Math.max(4, tables.size * 2);

  while (dirty.size > 0 && iterations < maxIterations) {
    iterations++;
    const nextDirty = new Set<string>();

    for (const edge of flowEdges) {
      if (!dirty.has(edge.sourceDatasetId)) continue;

      const srcTable = tables.get(edge.sourceDatasetId);
      const dstTable = tables.get(edge.targetDatasetId);
      const srcMask = masks.get(edge.sourceDatasetId);
      const dstMask = masks.get(edge.targetDatasetId);
      if (!srcTable || !dstTable || !srcMask || !dstMask) continue;

      const srcCol = srcTable.columns[edge.sourceColumnId];
      const dstCol = dstTable.columns[edge.targetColumnId];
      if (!srcCol || !dstCol) continue;

      // Gather surviving keys from source dataset
      const allowedKeys = new Set<string>();
      for (let i = 0; i < srcMask.length; i++) {
        if (srcMask[i] === 1) {
          const k = normalizeKey(srcCol[i]);
          if (k !== null) allowedKeys.add(k);
        }
      }

      let targetChanged = false;
      for (let i = 0; i < dstMask.length; i++) {
        if (dstMask[i] === 0) continue;
        const k = normalizeKey(dstCol[i]);
        if (k === null || !allowedKeys.has(k)) {
          dstMask[i] = 0;
          targetChanged = true;
        }
      }

      if (targetChanged) {
        nextDirty.add(edge.targetDatasetId);
      }
    }

    dirty = nextDirty;
  }

  return masks;
}

function singularize(name: string): string {
  const clean = name.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (clean.endsWith('ies')) return `${clean.slice(0, -3)}y`;
  if (clean.endsWith('s') && clean.length > 3) return clean.slice(0, -1);
  return clean;
}

function columnNamesLookRelated(
  fromDatasetName: string,
  fromColName: string,
  toDatasetName: string,
  toColName: string
): boolean {
  const a = fromColName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = toColName.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (a === b && (a.includes('id') || a.includes('code') || a.includes('sku') || a.includes('key'))) {
    return true;
  }
  const toSing = singularize(toDatasetName);
  const fromSing = singularize(fromDatasetName);

  if ((b === 'id' || b === `${toSing}id`) && (a === `${toSing}id` || a === `${toSing}key`)) {
    return true;
  }
  if ((a === 'id' || a === `${fromSing}id`) && (b === `${fromSing}id` || b === `${fromSing}key`)) {
    return true;
  }
  return false;
}

export function suggestRelationships(
  datasets: DatasetMeta[],
  tables: Map<string, ColumnarTable>,
  existing: DatasetRelationship[]
): RelationshipSuggestion[] {
  const suggestions: RelationshipSuggestion[] = [];

  for (let i = 0; i < datasets.length; i++) {
    for (let j = i + 1; j < datasets.length; j++) {
      const dsA = datasets[i];
      const dsB = datasets[j];

      const validation = validateRelationship(existing, {
        fromDatasetId: dsA.id,
        fromColumnId: '',
        toDatasetId: dsB.id,
        toColumnId: '',
        cardinality: 'many_to_one',
        filterDirection: 'single',
      });
      if (!validation.valid) continue;

      const tableA = tables.get(dsA.id);
      const tableB = tables.get(dsB.id);
      if (!tableA || !tableB) continue;

      let best: RelationshipSuggestion | null = null;

      for (const colA of dsA.columns) {
        for (const colB of dsB.columns) {
          if (!columnNamesLookRelated(dsA.name, colA.name, dsB.name, colB.name)) continue;

          const analysis = analyzeRelationshipMatch(tableA, colA.id, tableB, colB.id);
          if (analysis.matchRate < 0.5) continue;
          if (analysis.fromUniqueRatio < 0.9 && analysis.toUniqueRatio < 0.9) continue;

          // Orient edge so Many -> One when possible
          const flip = analysis.cardinality === 'one_to_many';
          const suggestion: RelationshipSuggestion = {
            fromDatasetId: flip ? dsB.id : dsA.id,
            fromColumnId: flip ? colB.id : colA.id,
            toDatasetId: flip ? dsA.id : dsB.id,
            toColumnId: flip ? colA.id : colB.id,
            cardinality: flip ? 'many_to_one' : analysis.cardinality,
            matchRate: analysis.matchRate,
            reason: `${Math.round(analysis.matchRate * 100)}% key match between ${
              flip ? `${dsB.name}.${colB.name}` : `${dsA.name}.${colA.name}`
            } and ${flip ? `${dsA.name}.${colA.name}` : `${dsB.name}.${colB.name}`}`,
          };

          if (!best || suggestion.matchRate > best.matchRate) {
            best = suggestion;
          }
        }
      }

      if (best) suggestions.push(best);
    }
  }

  return suggestions;
}
