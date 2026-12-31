import type {
  CellValue,
  ColumnSchema,
  ColumnarTable,
  DatasetMeta,
  WrangleOperation,
  WranglePreviewResult,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { detectDatasetKind, profileColumnValues } from '@/engine/profiler/profiler';

function toTitleCase(str: string): string {
  return str
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function applyReplaceToCell(
  val: CellValue,
  findValues: string[],
  replaceWith: string | null,
  matchMode: 'exact' | 'contains',
  caseSensitive: boolean
): { changed: boolean; next: CellValue } {
  if (val === null || val === undefined) {
    const matchEmpty = findValues.includes('');
    if (matchEmpty) return { changed: replaceWith !== null, next: replaceWith };
    return { changed: false, next: val };
  }
  const str = String(val);
  const cmpStr = caseSensitive ? str : str.toLowerCase();

  if (matchMode === 'exact') {
    for (const f of findValues) {
      const cmpFind = caseSensitive ? f : f.toLowerCase();
      if (cmpStr === cmpFind || cmpStr.trim() === cmpFind) {
        return { changed: true, next: replaceWith === '' ? null : replaceWith };
      }
    }
    return { changed: false, next: val };
  }

  // Substring replace
  let out = str;
  let changed = false;
  for (const f of findValues) {
    if (!f) continue;
    const re = new RegExp(escapeRegex(f), caseSensitive ? 'g' : 'gi');
    if (re.test(out)) {
      out = out.replace(re, replaceWith ?? '');
      changed = true;
    }
  }
  if (!changed) return { changed: false, next: val };
  const trimmed = out.trim();
  return { changed: true, next: trimmed === '' && replaceWith === null ? null : out };
}

function matchesRowCondition(
  val: CellValue,
  condition: 'is_empty' | 'is_not_empty' | 'equals' | 'not_equals' | 'contains',
  target?: string
): boolean {
  const isEmpty = val === null || val === undefined || String(val).trim() === '';
  if (condition === 'is_empty') return isEmpty;
  if (condition === 'is_not_empty') return !isEmpty;
  const s = isEmpty ? '' : String(val).trim().toLowerCase();
  const t = (target ?? '').trim().toLowerCase();
  if (condition === 'equals') return s === t;
  if (condition === 'not_equals') return s !== t;
  return s.includes(t);
}

function makeUniqueColId(base: string, existingIds: Set<string>): string {
  const slug =
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'col';
  let candidate = slug;
  let idx = 2;
  while (existingIds.has(candidate)) {
    candidate = `${slug}_${idx++}`;
  }
  return candidate;
}

export function previewWrangleOperation(
  meta: DatasetMeta,
  table: ColumnarTable,
  op: WrangleOperation
): WranglePreviewResult {
  const samples: Array<{ before: string; after: string }> = [];

  if (op.kind === 'replace_values') {
    const targetCols = op.columnId
      ? meta.columns.filter((c) => c.id === op.columnId)
      : meta.columns.filter((c) => {
          const t = getEffectiveType(c);
          return t === 'category' || t === 'text' || t === 'id' || t === 'date';
        });
    let affected = 0;
    for (const col of targetCols) {
      const vals = table.columns[col.id] ?? [];
      for (let i = 0; i < table.rowCount; i++) {
        const res = applyReplaceToCell(
          vals[i] ?? null,
          op.findValues,
          op.replaceWith,
          op.matchMode,
          Boolean(op.caseSensitive)
        );
        if (res.changed) {
          affected++;
          if (samples.length < 6) {
            samples.push({
              before: `${col.label}: ${vals[i] === null ? '(Empty)' : String(vals[i])}`,
              after: res.next === null ? '(Empty / Null)' : String(res.next),
            });
          }
        }
      }
    }
    return {
      affectedCount: affected,
      resultingRowCount: table.rowCount,
      samples,
      summary:
        affected > 0
          ? `Will update ${affected.toLocaleString()} cell${affected > 1 ? 's' : ''}`
          : 'No matching cells found',
    };
  }

  if (op.kind === 'split_column') {
    const vals = table.columns[op.columnId] ?? [];
    const delim = op.delimiter || '-';
    let matched = 0;
    for (let i = 0; i < table.rowCount; i++) {
      const v = vals[i];
      if (v === null || v === undefined) continue;
      const s = String(v);
      const idx = s.indexOf(delim);
      if (idx !== -1) {
        matched++;
        if (samples.length < 6) {
          const left = s.slice(0, idx).trim();
          const right = s.slice(idx + delim.length).trim();
          samples.push({
            before: s,
            after: `[${left || '(Blank)'}]  |  [${right || '(Blank)'}]`,
          });
        }
      }
    }
    return {
      affectedCount: matched,
      resultingRowCount: table.rowCount,
      samples,
      summary: `Will split ${matched.toLocaleString()} of ${table.rowCount.toLocaleString()} rows into "${op.leftLabel}" & "${op.rightLabel}"`,
    };
  }

  if (op.kind === 'filter_rows') {
    const vals = table.columns[op.columnId] ?? [];
    let removeCount = 0;
    for (let i = 0; i < table.rowCount; i++) {
      const hit = matchesRowCondition(vals[i] ?? null, op.condition, op.value);
      const willDrop = op.action === 'drop' ? hit : !hit;
      if (willDrop) {
        removeCount++;
        if (samples.length < 6) {
          samples.push({
            before: vals[i] === null || vals[i] === '' ? '(Empty)' : String(vals[i]),
            after: 'Removed',
          });
        }
      }
    }
    return {
      affectedCount: removeCount,
      resultingRowCount: table.rowCount - removeCount,
      samples,
      summary:
        removeCount > 0
          ? `Will remove ${removeCount.toLocaleString()} rows (${(table.rowCount - removeCount).toLocaleString()} remaining)`
          : 'No rows would be removed',
    };
  }

  // standardize_text
  const vals = table.columns[op.columnId] ?? [];
  let affected = 0;
  for (let i = 0; i < table.rowCount; i++) {
    const raw = vals[i];
    if (raw === null || raw === undefined) continue;
    let next = String(raw);
    if (op.trim) next = next.trim().replace(/\s+/g, ' ');
    if (op.casing === 'title') next = toTitleCase(next);
    else if (op.casing === 'upper') next = next.toUpperCase();
    else if (op.casing === 'lower') next = next.toLowerCase();
    if (next !== String(raw)) {
      affected++;
      if (samples.length < 6) {
        samples.push({ before: String(raw), after: next });
      }
    }
  }
  return {
    affectedCount: affected,
    resultingRowCount: table.rowCount,
    samples,
    summary:
      affected > 0
        ? `Will standardize ${affected.toLocaleString()} cell${affected > 1 ? 's' : ''}`
        : 'All values are already standardized',
  };
}

export function applyWrangleOperation(
  meta: DatasetMeta,
  table: ColumnarTable,
  op: WrangleOperation
): { meta: DatasetMeta; table: ColumnarTable; affectedCount: number; summary: string } {
  const nextTable: ColumnarTable = {
    datasetId: table.datasetId,
    rowCount: table.rowCount,
    columns: { ...table.columns },
  };
  let nextCols: ColumnSchema[] = [...meta.columns];

  if (op.kind === 'replace_values') {
    const targetIds = new Set(
      op.columnId
        ? [op.columnId]
        : meta.columns
            .filter((c) => {
              const t = getEffectiveType(c);
              return t === 'category' || t === 'text' || t === 'id' || t === 'date';
            })
            .map((c) => c.id)
    );
    let affected = 0;

    nextCols = nextCols.map((col) => {
      if (!targetIds.has(col.id)) return col;
      const oldVals = nextTable.columns[col.id] ?? [];
      const updated: unknown[] = new Array(table.rowCount);
      let colChanged = false;
      for (let i = 0; i < table.rowCount; i++) {
        const res = applyReplaceToCell(
          oldVals[i] ?? null,
          op.findValues,
          op.replaceWith,
          op.matchMode,
          Boolean(op.caseSensitive)
        );
        updated[i] = res.next;
        if (res.changed) {
          affected++;
          colChanged = true;
        }
      }
      if (!colChanged) return col;
      const re = profileColumnValues(col.id, col.name, updated, table.rowCount, {
        overrideType: col.overrideType,
        isCalculated: col.isCalculated,
        formula: col.formula,
        label: col.label,
      });
      nextTable.columns[col.id] = re.normalized;
      return {
        ...re.schema,
        overrideDateSubtype: col.overrideDateSubtype,
        format: col.format ?? re.schema.format,
        defaultAggregation: col.defaultAggregation,
        excludeFromAutoDashboard: col.excludeFromAutoDashboard,
      };
    });

    const nextMeta: DatasetMeta = {
      ...meta,
      columns: nextCols,
      datasetKind: detectDatasetKind(nextCols, nextTable.rowCount),
    };
    const targetLabel = op.replaceWith === null ? 'Empty (Null)' : `"${op.replaceWith}"`;
    return {
      meta: nextMeta,
      table: nextTable,
      affectedCount: affected,
      summary: `Replaced ${affected.toLocaleString()} cell${affected !== 1 ? 's' : ''} with ${targetLabel}.`,
    };
  }

  if (op.kind === 'split_column') {
    const srcCol = meta.columns.find((c) => c.id === op.columnId);
    if (!srcCol) throw new Error('Source column not found.');
    const vals = nextTable.columns[op.columnId] ?? [];
    const delim = op.delimiter || '-';
    const existingIds = new Set(nextCols.map((c) => c.id));
    const leftId = makeUniqueColId(op.leftLabel || `${srcCol.name}_1`, existingIds);
    existingIds.add(leftId);
    const rightId = makeUniqueColId(op.rightLabel || `${srcCol.name}_2`, existingIds);

    const leftRaw: unknown[] = new Array(table.rowCount);
    const rightRaw: unknown[] = new Array(table.rowCount);
    let matched = 0;

    for (let i = 0; i < table.rowCount; i++) {
      const v = vals[i];
      if (v === null || v === undefined || String(v).trim() === '') {
        leftRaw[i] = null;
        rightRaw[i] = null;
        continue;
      }
      const s = String(v);
      const idx = s.indexOf(delim);
      if (idx === -1) {
        leftRaw[i] = s.trim() || null;
        rightRaw[i] = null;
      } else {
        matched++;
        leftRaw[i] = s.slice(0, idx).trim() || null;
        rightRaw[i] = s.slice(idx + delim.length).trim() || null;
      }
    }

    const leftProf = profileColumnValues(leftId, leftId, leftRaw, table.rowCount, {
      label: op.leftLabel.trim() || `${srcCol.label} (Part 1)`,
    });
    const rightProf = profileColumnValues(rightId, rightId, rightRaw, table.rowCount, {
      label: op.rightLabel.trim() || `${srcCol.label} (Part 2)`,
    });
    nextTable.columns[leftId] = leftProf.normalized;
    nextTable.columns[rightId] = rightProf.normalized;

    const srcIdx = nextCols.findIndex((c) => c.id === op.columnId);
    nextCols.splice(srcIdx + 1, 0, leftProf.schema, rightProf.schema);

    return {
      meta: {
        ...meta,
        columns: nextCols,
        datasetKind: detectDatasetKind(nextCols, nextTable.rowCount),
      },
      table: nextTable,
      affectedCount: matched,
      summary: `Split "${srcCol.label}" into "${leftProf.schema.label}" and "${rightProf.schema.label}".`,
    };
  }

  if (op.kind === 'filter_rows') {
    const vals = nextTable.columns[op.columnId] ?? [];
    const keepIndices: number[] = [];
    for (let i = 0; i < table.rowCount; i++) {
      const hit = matchesRowCondition(vals[i] ?? null, op.condition, op.value);
      const keep = op.action === 'drop' ? !hit : hit;
      if (keep) keepIndices.push(i);
    }
    const removed = table.rowCount - keepIndices.length;
    if (keepIndices.length === 0) {
      throw new Error('This filter would remove every row in the dataset.');
    }

    nextTable.rowCount = keepIndices.length;
    nextCols = nextCols.map((col) => {
      const oldArr = nextTable.columns[col.id] ?? [];
      const sliced: CellValue[] = keepIndices.map((idx) => oldArr[idx] ?? null);
      const re = profileColumnValues(col.id, col.name, sliced, keepIndices.length, {
        overrideType: col.overrideType,
        isCalculated: col.isCalculated,
        formula: col.formula,
        label: col.label,
      });
      nextTable.columns[col.id] = re.normalized;
      return {
        ...re.schema,
        overrideDateSubtype: col.overrideDateSubtype,
        format: col.format ?? re.schema.format,
        defaultAggregation: col.defaultAggregation,
        excludeFromAutoDashboard: col.excludeFromAutoDashboard,
      };
    });

    return {
      meta: {
        ...meta,
        rowCount: keepIndices.length,
        columns: nextCols,
        datasetKind: detectDatasetKind(nextCols, keepIndices.length),
      },
      table: nextTable,
      affectedCount: removed,
      summary: `Removed ${removed.toLocaleString()} row${removed !== 1 ? 's' : ''} (${keepIndices.length.toLocaleString()} remaining).`,
    };
  }

  // standardize_text
  const col = meta.columns.find((c) => c.id === op.columnId);
  if (!col) throw new Error('Column not found.');
  const oldVals = nextTable.columns[col.id] ?? [];
  const updated: unknown[] = new Array(table.rowCount);
  let affected = 0;
  for (let i = 0; i < table.rowCount; i++) {
    const raw = oldVals[i];
    if (raw === null || raw === undefined) {
      updated[i] = null;
      continue;
    }
    let next = String(raw);
    if (op.trim) next = next.trim().replace(/\s+/g, ' ');
    if (op.casing === 'title') next = toTitleCase(next);
    else if (op.casing === 'upper') next = next.toUpperCase();
    else if (op.casing === 'lower') next = next.toLowerCase();
    if (next !== String(raw)) affected++;
    updated[i] = next === '' ? null : next;
  }

  const re = profileColumnValues(col.id, col.name, updated, table.rowCount, {
    overrideType: col.overrideType,
    isCalculated: col.isCalculated,
    formula: col.formula,
    label: col.label,
  });
  nextTable.columns[col.id] = re.normalized;
  nextCols = nextCols.map((c) =>
    c.id === col.id
      ? {
          ...re.schema,
          overrideDateSubtype: c.overrideDateSubtype,
          format: c.format ?? re.schema.format,
          defaultAggregation: c.defaultAggregation,
          excludeFromAutoDashboard: c.excludeFromAutoDashboard,
        }
      : c
  );

  return {
    meta: {
      ...meta,
      columns: nextCols,
      datasetKind: detectDatasetKind(nextCols, nextTable.rowCount),
    },
    table: nextTable,
    affectedCount: affected,
    summary: `Standardized ${affected.toLocaleString()} cell${affected !== 1 ? 's' : ''} in "${col.label}".`,
  };
}
