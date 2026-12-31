import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { ColumnarTable, DatasetMeta } from '@/types/schema';
import { excelSerialToISO, makeId, toISODate } from '@/engine/utils/formatters';
import { profileRawTable } from '@/engine/profiler/profiler';

export interface ParsedFileResult {
  meta: DatasetMeta;
  table: ColumnarTable;
}

function deduplicateHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((raw, idx) => {
    const base = String(raw ?? '').trim() || `Column_${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}_${count + 1}`;
  });
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function flattenObject(obj: Record<string, unknown>, prefix = '', depth = 0): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (UNSAFE_KEYS.has(key)) continue;
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (
      val !== null &&
      typeof val === 'object' &&
      !(val instanceof Date) &&
      !Array.isArray(val) &&
      depth < 2
    ) {
      Object.assign(result, flattenObject(val as Record<string, unknown>, fullKey, depth + 1));
    } else if (Array.isArray(val)) {
      result[fullKey] = val.join(', ');
    } else {
      result[fullKey] = val;
    }
  }
  return result;
}

function rowsToColumnar(rows: Record<string, unknown>[]): {
  columnNames: string[];
  rawColumns: Record<string, unknown[]>;
  rowCount: number;
} {
  if (rows.length === 0) {
    throw new Error('The uploaded file contains no data rows.');
  }

  const keySet = new Set<string>();
  const scanCount = Math.min(rows.length, 500);
  for (let i = 0; i < scanCount; i++) {
    const row = rows[i];
    if (row && typeof row === 'object') {
      for (const k of Object.keys(row)) {
        if (k !== '__parsed_extra') keySet.add(k);
      }
    }
  }

  const originalKeys = Array.from(keySet);
  if (originalKeys.length === 0) {
    throw new Error('No columns could be detected in the uploaded file.');
  }

  const cleanHeaders = deduplicateHeaders(originalKeys);
  const rowCount = rows.length;
  const rawColumns: Record<string, unknown[]> = {};

  for (let c = 0; c < cleanHeaders.length; c++) {
    const clean = cleanHeaders[c];
    const orig = originalKeys[c];
    const colArr = new Array<unknown>(rowCount);
    for (let r = 0; r < rowCount; r++) {
      const row = rows[r];
      let val = row ? row[orig] : null;
      if (val instanceof Date && !Number.isNaN(val.getTime())) {
        val = toISODate(val);
      }
      colArr[r] = val === undefined ? null : val;
    }
    rawColumns[clean] = colArr;
  }

  return { columnNames: cleanHeaders, rawColumns, rowCount };
}

function parseExcelSheet(
  sheet: XLSX.WorkSheet,
  name: string,
  datasetId?: string
): ParsedFileResult | null {
  if (!sheet || !sheet['!ref']) return null;
  const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: null,
    raw: true,
  });
  if (rawRows.length === 0) return null;

  const cleanedRows = rawRows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        out[k] = toISODate(v);
      } else if (typeof v === 'number' && /date|time|day/i.test(k) && v > 25000 && v < 60000) {
        out[k] = excelSerialToISO(v) ?? v;
      } else {
        out[k] = v;
      }
    }
    return out;
  });

  const { columnNames, rawColumns, rowCount } = rowsToColumnar(cleanedRows);
  return profileRawTable({
    datasetId: datasetId ?? makeId('ds'),
    name,
    sourceType: 'xlsx',
    columnNames,
    rawColumns,
    rowCount,
  });
}

/**
 * Parses CSV, Excel (importing ALL non-empty sheets in multi-sheet workbooks), or JSON.
 */
export function parseFileBuffers(params: {
  fileName: string;
  buffer: ArrayBuffer;
  datasetId?: string;
  singleSheetOnly?: boolean;
}): ParsedFileResult[] {
  const { fileName, buffer, singleSheetOnly = false } = params;
  const lower = fileName.toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '');

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
    if (workbook.SheetNames.length === 0) {
      throw new Error('The Excel workbook has no sheets.');
    }

    const results: ParsedFileResult[] = [];
    const nonEmptyNames = workbook.SheetNames.filter((sName) => {
      const sheet = workbook.Sheets[sName];
      return Boolean(sheet && sheet['!ref']);
    });

    const targetSheets = singleSheetOnly ? nonEmptyNames.slice(0, 1) : nonEmptyNames;
    for (let i = 0; i < targetSheets.length; i++) {
      const sName = targetSheets[i];
      const sheet = workbook.Sheets[sName];
      const useSheetName =
        targetSheets.length > 1
          ? /^sheet\d+$/i.test(sName)
            ? `${baseName} (${sName})`
            : sName
          : baseName;

      const parsed = parseExcelSheet(
        sheet,
        useSheetName,
        i === 0 ? params.datasetId : undefined
      );
      if (parsed) results.push(parsed);
    }

    if (results.length === 0) {
      throw new Error('No non-empty sheets with data rows were found in this Excel workbook.');
    }
    return results;
  }

  return [parseFileBuffer(params)];
}

export function parseFileBuffer(params: {
  fileName: string;
  buffer: ArrayBuffer;
  datasetId?: string;
}): ParsedFileResult {
  const { fileName, buffer } = params;
  const datasetId = params.datasetId ?? makeId('ds');
  const lower = fileName.toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '');

  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(buffer);
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
    });

    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
    }

    const { columnNames, rawColumns, rowCount } = rowsToColumnar(parsed.data);
    return profileRawTable({
      datasetId,
      name: baseName,
      sourceType: 'csv',
      columnNames,
      rawColumns,
      rowCount,
    });
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const results = parseFileBuffers({ ...params, singleSheetOnly: true });
    return results[0];
  }

  if (lower.endsWith('.json')) {
    const decoder = new TextDecoder('utf-8');
    const text = decoder.decode(buffer);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(`Invalid JSON file: ${err instanceof Error ? err.message : 'syntax error'}`);
    }

    let records: unknown[] | null = null;
    if (Array.isArray(parsed)) {
      records = parsed;
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      for (const candidateKey of ['data', 'rows', 'items', 'records', 'results']) {
        if (Array.isArray(obj[candidateKey])) {
          records = obj[candidateKey] as unknown[];
          break;
        }
      }
      if (!records) {
        const firstArray = Object.values(obj).find((v) => Array.isArray(v));
        if (Array.isArray(firstArray)) records = firstArray;
      }
    }

    if (!records || records.length === 0) {
      throw new Error('JSON file must contain an array of row objects.');
    }

    const flattened = records
      .filter((r): r is Record<string, unknown> => r !== null && typeof r === 'object' && !Array.isArray(r))
      .map((r) => flattenObject(r));

    const { columnNames, rawColumns, rowCount } = rowsToColumnar(flattened);
    return profileRawTable({
      datasetId,
      name: baseName,
      sourceType: 'json',
      columnNames,
      rawColumns,
      rowCount,
    });
  }

  throw new Error('Unsupported file type. Please upload a .csv, .xlsx, .xls, or .json file.');
}

/**
 * Parses clipboard-pasted tabular data (Excel/Google Sheets TSV or CSV).
 */
export function parsePastedText(params: {
  name: string;
  text: string;
  datasetId?: string;
}): ParsedFileResult {
  const { name, text } = params;
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Pasted text is empty.');
  }

  const parsed = Papa.parse<Record<string, unknown>>(trimmed, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  });

  if (parsed.errors.length > 0 && parsed.data.length === 0) {
    throw new Error(`Could not parse pasted data: ${parsed.errors[0].message}`);
  }

  const { columnNames, rawColumns, rowCount } = rowsToColumnar(parsed.data);
  return profileRawTable({
    datasetId: params.datasetId ?? makeId('ds'),
    name: name.trim() || 'Pasted Table',
    sourceType: 'csv',
    columnNames,
    rawColumns,
    rowCount,
  });
}
