import type { ColumnarTable, DatasetMeta } from '@/types/schema';
import type { WorkerEnvelopeRequest, WorkerEnvelopeResponse, WorkerRequest } from '@/engine/worker/protocol';
import { parseFileBuffer, parseFileBuffers, parsePastedText } from '@/engine/parsers/fileParser';
import { detectDatasetKind, profileColumnValues } from '@/engine/profiler/profiler';
import { applyWrangleOperation, previewWrangleOperation } from '@/engine/wrangling/wrangleEngine';
import { setFormattingLocale } from '@/engine/utils/formatters';
import { evaluateFormulaColumn, validateAndPreviewFormula } from '@/engine/formulas/formulaEngine';
import { analyzeRelationshipMatch, computePropagatedMasks, suggestRelationships } from '@/engine/relationships/relationshipEngine';
import {
  executeWidgetQuery,
  exportFilteredCsv,
  getFilterColumnMeta,
  getTablePreviewSlice,
} from '@/engine/query/queryExecutor';
import { generateAutoDashboard } from '@/engine/autoDashboard/autoDashboard';
import { generateAutoInsights } from '@/engine/insights/insightEngine';

import type { DatasetRelationship, GlobalFilter, WidgetQueryResult } from '@/types/schema';

const MAX_QUERY_CACHE = 150;
const MAX_MASK_CACHE = 16;

function buildMaskCacheKey(
  dataVersion: number,
  relationships: DatasetRelationship[],
  filters: GlobalFilter[]
): string {
  const relKey = relationships
    .map(
      (r) =>
        `${r.fromDatasetId}.${r.fromColumnId}>${r.toDatasetId}.${r.toColumnId}:${r.cardinality}:${r.filterDirection}`
    )
    .sort()
    .join('|');
  const fltKey = filters
    .map((f) => `${f.datasetId}.${f.columnId}:${f.type}:${JSON.stringify(f.value)}`)
    .sort()
    .join('|');
  return `v${dataVersion}#${relKey}#${fltKey}`;
}

export class DataEngineRuntime {
  private datasets = new Map<string, DatasetMeta>();
  private tables = new Map<string, ColumnarTable>();
  private dataVersion = 1;
  private maskCache = new Map<string, Map<string, Uint8Array>>();
  private queryCache = new Map<string, WidgetQueryResult>();
  public cacheHits = 0;
  public cacheMisses = 0;

  private invalidateCaches(): void {
    this.dataVersion++;
    this.maskCache.clear();
    this.queryCache.clear();
  }

  private getOrComputeMasks(
    relationships: DatasetRelationship[],
    filters: GlobalFilter[]
  ): { key: string; masks: Map<string, Uint8Array> } {
    const key = buildMaskCacheKey(this.dataVersion, relationships, filters);
    const hit = this.maskCache.get(key);
    if (hit) {
      // Refresh LRU order
      this.maskCache.delete(key);
      this.maskCache.set(key, hit);
      return { key, masks: hit };
    }
    const masks = computePropagatedMasks(this.tables, relationships, filters);
    if (this.maskCache.size >= MAX_MASK_CACHE) {
      const oldest = this.maskCache.keys().next().value;
      if (oldest !== undefined) this.maskCache.delete(oldest);
    }
    this.maskCache.set(key, masks);
    return { key, masks };
  }

  getCacheStats() {
    return {
      dataVersion: this.dataVersion,
      maskEntries: this.maskCache.size,
      queryEntries: this.queryCache.size,
      hits: this.cacheHits,
      misses: this.cacheMisses,
    };
  }

  handleRequest(req: WorkerRequest): unknown {
    switch (req.type) {
      case 'SET_LOCALE': {
        setFormattingLocale(req.locale, req.dateOrder);
        return { ok: true };
      }

      case 'SYNC_STATE': {
        this.datasets.clear();
        for (const ds of req.datasets) {
          this.datasets.set(ds.id, ds);
        }
        if (req.tables) {
          this.tables.clear();
          for (const t of req.tables) {
            this.tables.set(t.datasetId, t);
          }
        }
        this.invalidateCaches();
        return { ok: true };
      }

      case 'INGEST_FILE': {
        const items = parseFileBuffers({
          fileName: req.fileName,
          buffer: req.buffer,
          datasetId: req.datasetId,
        });
        for (const parsed of items) {
          this.datasets.set(parsed.meta.id, parsed.meta);
          this.tables.set(parsed.meta.id, parsed.table);
        }
        this.invalidateCaches();
        return { items };
      }

      case 'INGEST_PASTED': {
        const parsed = parsePastedText({
          name: req.name,
          text: req.text,
          datasetId: req.datasetId,
        });
        this.datasets.set(parsed.meta.id, parsed.meta);
        this.tables.set(parsed.meta.id, parsed.table);
        this.invalidateCaches();
        return parsed;
      }

      case 'REPLACE_DATASET_FILE': {
        const prevMeta = this.datasets.get(req.datasetId);
        const parsed = parseFileBuffer({
          fileName: req.fileName,
          buffer: req.buffer,
          datasetId: req.datasetId,
        });

        // Preserve dataset display name, model position, column overrides, and re-evaluate calculated fields
        const nextMeta: DatasetMeta = {
          ...parsed.meta,
          name: prevMeta?.name ?? parsed.meta.name,
          modelPosition: prevMeta?.modelPosition,
        };
        const nextTable = parsed.table;

        if (prevMeta) {
          const prevByName = new Map(prevMeta.columns.map((c) => [c.name, c]));
          nextMeta.columns = nextMeta.columns.map((col) => {
            const old = prevByName.get(col.name);
            if (!old) return col;
            if (old.overrideType && old.overrideType !== col.detectedType) {
              const re = profileColumnValues(
                col.id,
                col.name,
                nextTable.columns[col.id] ?? [],
                nextTable.rowCount,
                { overrideType: old.overrideType, label: old.label }
              );
              nextTable.columns[col.id] = re.normalized;
              return {
                ...re.schema,
                format: old.format ?? re.schema.format,
                defaultAggregation: old.defaultAggregation,
              };
            }
            return {
              ...col,
              label: old.label,
              format: old.format ?? col.format,
              defaultAggregation: old.defaultAggregation,
            };
          });

          // Recompute existing calculated fields against the refreshed rows
          for (const calc of prevMeta.columns.filter((c) => c.isCalculated && c.formula)) {
            try {
              const evalVals = evaluateFormulaColumn(calc.formula!, nextMeta.columns, nextTable);
              const re = profileColumnValues(calc.id, calc.name, evalVals, nextTable.rowCount, {
                overrideType: calc.overrideType,
                isCalculated: true,
                formula: calc.formula,
                label: calc.label,
              });
              nextTable.columns[calc.id] = re.normalized;
              nextMeta.columns.push({
                ...re.schema,
                format: calc.format ?? re.schema.format,
                defaultAggregation: calc.defaultAggregation,
              });
            } catch {
              // Skip calculated column if referenced columns no longer exist in refreshed file
            }
          }
        }

        this.datasets.set(req.datasetId, nextMeta);
        this.tables.set(req.datasetId, nextTable);
        this.invalidateCaches();
        return { meta: nextMeta, table: nextTable };
      }

      case 'APPEND_DATASET_FILE': {
        const prevMeta = this.datasets.get(req.datasetId);
        const prevTable = this.tables.get(req.datasetId);
        if (!prevMeta || !prevTable) throw new Error('Target dataset not found.');

        const incoming = parseFileBuffer({
          fileName: req.fileName,
          buffer: req.buffer,
        });
        const addedRows = incoming.table.rowCount;
        const totalRows = prevTable.rowCount + addedRows;

        const mergedColumnsData: Record<string, unknown[]> = {};
        const incomingByName = new Map(incoming.meta.columns.map((c) => [c.name.toLowerCase(), c]));
        const baseCols = prevMeta.columns.filter((c) => !c.isCalculated);

        for (const col of baseCols) {
          const oldVals = prevTable.columns[col.id] ?? new Array(prevTable.rowCount).fill(null);
          const matchCol = incomingByName.get(col.name.toLowerCase());
          const newVals = matchCol
            ? (incoming.table.columns[matchCol.id] ?? new Array(addedRows).fill(null))
            : new Array(addedRows).fill(null);
          mergedColumnsData[col.id] = [...oldVals, ...newVals];
        }

        const nextColumnsMeta = baseCols.map((col) => {
          const { schema, normalized } = profileColumnValues(
            col.id,
            col.name,
            mergedColumnsData[col.id],
            totalRows,
            { overrideType: col.overrideType, label: col.label }
          );
          mergedColumnsData[col.id] = normalized;
          return {
            ...schema,
            format: col.format ?? schema.format,
            defaultAggregation: col.defaultAggregation,
            ...(col.excludeFromAutoDashboard !== undefined
              ? { excludeFromAutoDashboard: col.excludeFromAutoDashboard }
              : {}),
          };
        });

        const nextTable: ColumnarTable = {
          datasetId: req.datasetId,
          rowCount: totalRows,
          columns: mergedColumnsData as Record<string, import('@/types/schema').CellValue[]>,
        };

        // Recompute calculated fields across the full appended row set
        for (const calc of prevMeta.columns.filter((c) => c.isCalculated && c.formula)) {
          try {
            const evalVals = evaluateFormulaColumn(calc.formula!, nextColumnsMeta, nextTable);
            const re = profileColumnValues(calc.id, calc.name, evalVals, totalRows, {
              overrideType: calc.overrideType,
              isCalculated: true,
              formula: calc.formula,
              label: calc.label,
            });
            nextTable.columns[calc.id] = re.normalized;
            nextColumnsMeta.push({
              ...re.schema,
              format: calc.format ?? re.schema.format,
              defaultAggregation: calc.defaultAggregation,
            });
          } catch {
            // Skip invalid calc column
          }
        }

        const nextMeta: DatasetMeta = {
          ...prevMeta,
          rowCount: totalRows,
          columns: nextColumnsMeta,
        };
        this.datasets.set(req.datasetId, nextMeta);
        this.tables.set(req.datasetId, nextTable);
        this.invalidateCaches();
        return { meta: nextMeta, table: nextTable, addedRows };
      }

      case 'DEDUPLICATE_DATASET': {
        const prevMeta = this.datasets.get(req.datasetId);
        const prevTable = this.tables.get(req.datasetId);
        if (!prevMeta || !prevTable) throw new Error('Dataset not found.');

        const baseCols = prevMeta.columns.filter((c) => !c.isCalculated);
        const seen = new Set<string>();
        const keptIndices: number[] = [];

        for (let r = 0; r < prevTable.rowCount; r++) {
          const sig = baseCols
            .map((c) => {
              const v = prevTable.columns[c.id]?.[r];
              return v === null || v === undefined ? '\0' : String(v);
            })
            .join('\x1f');
          if (!seen.has(sig)) {
            seen.add(sig);
            keptIndices.push(r);
          }
        }

        const removedCount = prevTable.rowCount - keptIndices.length;
        if (removedCount === 0) {
          return { meta: prevMeta, table: prevTable, removedCount: 0 };
        }

        const nextColsData: Record<string, import('@/types/schema').CellValue[]> = {};
        for (const col of prevMeta.columns) {
          const src = prevTable.columns[col.id] ?? [];
          nextColsData[col.id] = keptIndices.map((idx) => src[idx] ?? null);
        }

        const nextColumnsMeta = prevMeta.columns.map((col) => {
          const { schema, normalized } = profileColumnValues(
            col.id,
            col.name,
            nextColsData[col.id],
            keptIndices.length,
            {
              overrideType: col.overrideType,
              isCalculated: col.isCalculated,
              formula: col.formula,
              label: col.label,
            }
          );
          nextColsData[col.id] = normalized;
          return {
            ...schema,
            format: col.format ?? schema.format,
            defaultAggregation: col.defaultAggregation,
            ...(col.excludeFromAutoDashboard !== undefined
              ? { excludeFromAutoDashboard: col.excludeFromAutoDashboard }
              : {}),
          };
        });

        const nextMeta: DatasetMeta = {
          ...prevMeta,
          rowCount: keptIndices.length,
          columns: nextColumnsMeta,
        };
        const nextTable: ColumnarTable = {
          datasetId: req.datasetId,
          rowCount: keptIndices.length,
          columns: nextColsData,
        };
        this.datasets.set(req.datasetId, nextMeta);
        this.tables.set(req.datasetId, nextTable);
        this.invalidateCaches();
        return { meta: nextMeta, table: nextTable, removedCount };
      }

      case 'FILL_NULLS': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found.');
        const existingCol = ds.columns.find((c) => c.id === req.columnId);
        if (!existingCol) throw new Error('Column not found.');

        const rawCol = table.columns[req.columnId] ?? [];
        let filledCount = 0;
        const filledRaw = rawCol.map((v) => {
          if (v === null || v === undefined || v === '') {
            filledCount++;
            return req.fillValue;
          }
          return v;
        });

        const { schema, normalized } = profileColumnValues(
          existingCol.id,
          existingCol.name,
          filledRaw,
          table.rowCount,
          {
            overrideType: existingCol.overrideType,
            isCalculated: existingCol.isCalculated,
            formula: existingCol.formula,
            label: existingCol.label,
          }
        );

        const finalSchema = {
          ...schema,
          format: existingCol.format ?? schema.format,
          defaultAggregation: existingCol.defaultAggregation,
          ...(existingCol.excludeFromAutoDashboard !== undefined
            ? { excludeFromAutoDashboard: existingCol.excludeFromAutoDashboard }
            : {}),
        };
        table.columns[req.columnId] = normalized;
        ds.columns = ds.columns.map((c) => (c.id === req.columnId ? finalSchema : c));
        this.invalidateCaches();
        return { schema: finalSchema, normalized, filledCount };
      }

      case 'CLEAN_COLUMN': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found.');
        const existingCol = ds.columns.find((c) => c.id === req.columnId);
        if (!existingCol) throw new Error('Column not found.');

        const rawCol = table.columns[req.columnId] ?? [];
        // Determine canonical casing for each trimmed lower-case token (most frequent casing wins)
        const freqByLower = new Map<string, Map<string, number>>();
        for (let i = 0; i < rawCol.length; i++) {
          const v = rawCol[i];
          if (typeof v !== 'string') continue;
          const trimmed = v.trim().replace(/\s+/g, ' ');
          if (!trimmed) continue;
          const low = trimmed.toLowerCase();
          let inner = freqByLower.get(low);
          if (!inner) {
            inner = new Map<string, number>();
            freqByLower.set(low, inner);
          }
          inner.set(trimmed, (inner.get(trimmed) ?? 0) + 1);
        }

        const canonicalByLower = new Map<string, string>();
        for (const [low, counts] of freqByLower.entries()) {
          let bestVal = '';
          let bestCount = -1;
          for (const [val, cnt] of counts.entries()) {
            // Prefer higher count; tie-break by preferring capitalized over all-lowercase
            const tieWin =
              cnt === bestCount &&
              val[0] === val[0].toUpperCase() &&
              bestVal[0] !== bestVal[0]?.toUpperCase();
            if (cnt > bestCount || tieWin) {
              bestVal = val;
              bestCount = cnt;
            }
          }
          canonicalByLower.set(low, bestVal);
        }

        let fixedCount = 0;
        const cleanedRaw = rawCol.map((v) => {
          if (typeof v !== 'string') return v;
          const trimmed = v.trim().replace(/\s+/g, ' ');
          if (!trimmed) {
            if (v !== '') fixedCount++;
            return null;
          }
          const canonical = canonicalByLower.get(trimmed.toLowerCase()) ?? trimmed;
          if (canonical !== v) fixedCount++;
          return canonical;
        });

        const { schema, normalized } = profileColumnValues(
          existingCol.id,
          existingCol.name,
          cleanedRaw,
          table.rowCount,
          {
            overrideType: existingCol.overrideType,
            isCalculated: existingCol.isCalculated,
            formula: existingCol.formula,
            label: existingCol.label,
          }
        );

        const finalSchema = {
          ...schema,
          format: existingCol.format ?? schema.format,
          defaultAggregation: existingCol.defaultAggregation,
        };
        table.columns[req.columnId] = normalized;
        ds.columns = ds.columns.map((c) => (c.id === req.columnId ? finalSchema : c));
        this.invalidateCaches();
        return { schema: finalSchema, normalized, fixedCount };
      }

      case 'EXPORT_CSV': {
        return exportFilteredCsv({
          datasetId: req.datasetId,
          datasets: this.datasets,
          tables: this.tables,
          relationships: req.relationships,
          filters: req.filters,
          localFilters: req.localFilters,
          columnIds: req.columnIds,
          search: req.search,
        });
      }

      case 'REMOVE_DATASET': {
        this.datasets.delete(req.datasetId);
        this.tables.delete(req.datasetId);
        this.invalidateCaches();
        return { ok: true };
      }

      case 'REPROFILE_COLUMN': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found in engine.');
        const existingCol = ds.columns.find((c) => c.id === req.columnId);
        if (!existingCol) throw new Error('Column not found.');
        const rawVals = table.columns[req.columnId] ?? [];
        const { schema, normalized } = profileColumnValues(
          existingCol.id,
          existingCol.name,
          rawVals,
          table.rowCount,
          {
            overrideType: req.overrideType,
            isCalculated: existingCol.isCalculated,
            formula: existingCol.formula,
            label: existingCol.label,
          }
        );
        table.columns[req.columnId] = normalized;
        ds.columns = ds.columns.map((c) => (c.id === req.columnId ? schema : c));
        this.invalidateCaches();
        return { schema, normalized };
      }

      case 'REPROFILE_DATASET': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found in engine.');
        const nextCols = ds.columns.map((existingCol) => {
          const rawVals = table.columns[existingCol.id] ?? [];
          const { schema, normalized } = profileColumnValues(
            existingCol.id,
            existingCol.name,
            rawVals,
            table.rowCount,
            {
              overrideType: existingCol.overrideType,
              isCalculated: existingCol.isCalculated,
              formula: existingCol.formula,
              label: existingCol.label,
            }
          );
          table.columns[existingCol.id] = normalized;
          return {
            ...schema,
            format: existingCol.format ?? schema.format,
            defaultAggregation: existingCol.defaultAggregation ?? schema.defaultAggregation,
            ...(existingCol.excludeFromAutoDashboard !== undefined
              ? { excludeFromAutoDashboard: existingCol.excludeFromAutoDashboard }
              : {}),
          };
        });
        ds.columns = nextCols;
        this.invalidateCaches();
        return { columns: nextCols };
      }

      case 'APPLY_DATASET_SETUP': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found in engine.');
        const changeById = new Map(req.changes.map((c) => [c.columnId, c]));

        const nextCols = ds.columns.map((existingCol) => {
          const change = changeById.get(existingCol.id);
          if (!change) return existingCol;

          const currentEff = existingCol.overrideType ?? existingCol.detectedType;
          const nextOverride = change.overrideType;
          const typeChanged = Boolean(nextOverride && nextOverride !== currentEff);

          if (typeChanged) {
            const rawVals = table.columns[existingCol.id] ?? [];
            const { schema, normalized } = profileColumnValues(
              existingCol.id,
              existingCol.name,
              rawVals,
              table.rowCount,
              {
                overrideType: nextOverride,
                isCalculated: existingCol.isCalculated,
                formula: existingCol.formula,
                label: change.label ?? existingCol.label,
              }
            );
            table.columns[existingCol.id] = normalized;
            return {
              ...schema,
              ...(change.overrideDateSubtype !== undefined
                ? { overrideDateSubtype: change.overrideDateSubtype }
                : {}),
              defaultAggregation: change.defaultAggregation ?? schema.defaultAggregation,
              format: change.format ?? schema.format,
              ...(change.excludeFromAutoDashboard !== undefined
                ? { excludeFromAutoDashboard: change.excludeFromAutoDashboard }
                : existingCol.excludeFromAutoDashboard !== undefined
                  ? { excludeFromAutoDashboard: existingCol.excludeFromAutoDashboard }
                  : {}),
            };
          }

          return {
            ...existingCol,
            ...(change.label !== undefined ? { label: change.label } : {}),
            ...(change.overrideDateSubtype !== undefined
              ? { overrideDateSubtype: change.overrideDateSubtype }
              : {}),
            ...(change.defaultAggregation !== undefined
              ? { defaultAggregation: change.defaultAggregation }
              : {}),
            ...(change.format !== undefined ? { format: change.format } : {}),
            ...(change.excludeFromAutoDashboard !== undefined
              ? { excludeFromAutoDashboard: change.excludeFromAutoDashboard }
              : {}),
          };
        });

        const updatedMeta: DatasetMeta = {
          ...ds,
          columns: nextCols,
          datasetKind: detectDatasetKind(nextCols, table.rowCount),
          ...(req.overrideDatasetKind !== undefined
            ? { overrideDatasetKind: req.overrideDatasetKind }
            : {}),
        };
        this.datasets.set(req.datasetId, updatedMeta);
        this.invalidateCaches();
        return { meta: updatedMeta, table };
      }

      case 'SET_DATASET_KIND': {
        const ds = this.datasets.get(req.datasetId);
        if (!ds) throw new Error('Dataset not found in engine.');
        const updatedMeta: DatasetMeta = {
          ...ds,
          overrideDatasetKind: req.datasetKind,
        };
        this.datasets.set(req.datasetId, updatedMeta);
        this.invalidateCaches();
        return { meta: updatedMeta };
      }

      case 'PREVIEW_WRANGLE': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found in engine.');
        return previewWrangleOperation(ds, table, req.operation);
      }

      case 'APPLY_WRANGLE': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found in engine.');
        const res = applyWrangleOperation(ds, table, req.operation);
        this.datasets.set(req.datasetId, res.meta);
        this.tables.set(req.datasetId, res.table);
        this.invalidateCaches();
        return res;
      }

      case 'PREVIEW_FORMULA': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found.');
        return validateAndPreviewFormula(req.formula, ds.columns, table, 5);
      }

      case 'CREATE_CALCULATED_COLUMN': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) throw new Error('Dataset not found.');
        const evaluated = evaluateFormulaColumn(req.formula, ds.columns, table);
        const { schema, normalized } = profileColumnValues(
          req.columnId,
          req.columnId,
          evaluated,
          table.rowCount,
          {
            overrideType: req.overrideType,
            isCalculated: true,
            formula: req.formula,
            label: req.label,
          }
        );
        table.columns[req.columnId] = normalized;
        const exists = ds.columns.some((c) => c.id === req.columnId);
        ds.columns = exists
          ? ds.columns.map((c) => (c.id === req.columnId ? schema : c))
          : [...ds.columns, schema];
        this.invalidateCaches();
        return { schema, values: normalized };
      }

      case 'ANALYZE_RELATIONSHIP': {
        const fromTable = this.tables.get(req.fromDatasetId);
        const toTable = this.tables.get(req.toDatasetId);
        if (!fromTable || !toTable) {
          throw new Error('Both datasets must be loaded to analyze a relationship.');
        }
        return analyzeRelationshipMatch(fromTable, req.fromColumnId, toTable, req.toColumnId);
      }

      case 'SUGGEST_RELATIONSHIPS': {
        return suggestRelationships(
          Array.from(this.datasets.values()),
          this.tables,
          req.existingRelationships
        );
      }

      case 'RUN_WIDGET_QUERY': {
        const { key: maskKey, masks } = this.getOrComputeMasks(req.relationships, req.filters);
        const qKey = `${maskKey}|${req.widget.datasetId}|${req.widget.type}|${JSON.stringify(
          req.widget.query
        )}|${req.tableParams ? JSON.stringify(req.tableParams) : ''}`;

        const cached = this.queryCache.get(qKey);
        if (cached) {
          this.cacheHits++;
          // Refresh LRU position
          this.queryCache.delete(qKey);
          this.queryCache.set(qKey, cached);
          return cached;
        }

        this.cacheMisses++;
        const result = executeWidgetQuery({
          widget: req.widget,
          datasets: this.datasets,
          tables: this.tables,
          relationships: req.relationships,
          filters: req.filters,
          tableParams: req.tableParams,
          precomputedMasks: masks,
        });

        if (this.queryCache.size >= MAX_QUERY_CACHE) {
          const oldest = this.queryCache.keys().next().value;
          if (oldest !== undefined) this.queryCache.delete(oldest);
        }
        this.queryCache.set(qKey, result);
        return result;
      }

      case 'GET_FILTER_META': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) return { type: 'category_multi', categories: [] };

        if (req.activeFilters && req.activeFilters.length > 0) {
          const selfFilter = req.excludeFilterId
            ? req.activeFilters.find((f) => f.id === req.excludeFilterId)
            : undefined;
          const otherPopulated = req.activeFilters.filter((f) => {
            if (f.id === req.excludeFilterId) return false;
            if (f.type === 'category_multi') return Array.isArray(f.value) && f.value.length > 0;
            if (f.type === 'date_range') {
              const v = f.value as { start?: string | null; end?: string | null };
              return Boolean(v?.start || v?.end);
            }
            const v = f.value as { min?: number | null; max?: number | null };
            return (v?.min !== null && v?.min !== undefined) || (v?.max !== null && v?.max !== undefined);
          });

          if (otherPopulated.length > 0) {
            const { masks } = this.getOrComputeMasks(req.relationships ?? [], otherPopulated);
            const mask = masks.get(req.datasetId);
            const selectedValues =
              selfFilter?.type === 'category_multi' && Array.isArray(selfFilter.value)
                ? (selfFilter.value as string[])
                : undefined;
            return getFilterColumnMeta(ds, table, req.columnId, {
              mask,
              selectedValues,
              isCascaded: true,
            });
          }
        }

        return getFilterColumnMeta(ds, table, req.columnId);
      }

      case 'GET_TABLE_PREVIEW': {
        const ds = this.datasets.get(req.datasetId);
        const table = this.tables.get(req.datasetId);
        if (!ds || !table) return { rows: [], totalMatched: 0 };
        return getTablePreviewSlice({
          dataset: ds,
          table,
          search: req.search,
          offset: req.offset,
          limit: req.limit,
        });
      }

      case 'GENERATE_AUTO_DASHBOARD': {
        return generateAutoDashboard({
          datasets: Array.from(this.datasets.values()),
          relationships: req.relationships,
          primaryDatasetId: req.primaryDatasetId,
        });
      }

      case 'GENERATE_INSIGHTS': {
        return generateAutoInsights({
          datasets: this.datasets,
          tables: this.tables,
          relationships: req.relationships,
          filters: req.filters,
          primaryDatasetId: req.primaryDatasetId,
        });
      }
    }
  }
}

// Only bind self.onmessage when running inside an actual Web Worker context
if (typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  const runtime = new DataEngineRuntime();
  self.onmessage = (event: MessageEvent<WorkerEnvelopeRequest>) => {
    const { id, payload } = event.data;
    try {
      const result = runtime.handleRequest(payload);
      const response: WorkerEnvelopeResponse = { id, ok: true, result };
      self.postMessage(response);
    } catch (err) {
      const response: WorkerEnvelopeResponse = {
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
      self.postMessage(response);
    }
  };
}
