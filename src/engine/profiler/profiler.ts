import type {
  AggregationFn,
  CategoryDistributionItem,
  CategorySubtype,
  CellValue,
  ColumnRole,
  ColumnSchema,
  ColumnStats,
  ColumnarTable,
  DatasetKind,
  DatasetMeta,
  DateSubtype,
  NumberFormat,
  SemanticType,
} from '@/types/schema';
import { getEffectiveDateSubtype, getEffectiveType } from '@/types/schema';
import {
  humanizeColumnName,
  parseDateISO,
  parseNumericValue,
} from '@/engine/utils/formatters';
import { isLikelyCoordColumnName } from '@/engine/maps/coordParser';

const CURRENCY_NAME_RE =
  /(price|revenue|cost|sales|amount|profit|margin_val|salary|budget|spend|fee|tax|gmv|arr|mrr|ltv|cac|subtotal|discount_amt|cogs|margin_usd|total_usd|harga|biaya|pendapatan|omzet|gaji|tarif|nilai|anggaran)/i;
const PERCENT_NAME_RE = /(pct|percent|rate|margin|ratio|share|churn|conversion|ctr|roi|discount_pct|persen|rasio)/i;
const ID_NAME_RE =
  /(^id$|^id_|_id$|id$|uuid|guid|sku|^no$|_no$|^nomor|nomor_|^num$|_num$|_number$|^nik$|^nip$|^nim$|^nrp$|^npwp$|^ktp$|^kode|kode_|code$|_code$|^ref$|_ref$|ref_no|invoice|receipt|order_no|ticket_no|tracking|^seq$|_seq$|^idx$|^index$|row_num|account_no|phone|telp|mobile|hp$|zip|postal)/i;
const CURRENCY_SYMBOL_RE = /([$€£¥₹]|^(USD|EUR|GBP|IDR|Rp)\s*)/i;
const NUMERIC_CATEGORY_NAME_RE =
  /(^year$|_year$|fiscal_year|^tahun|quarter|triwulan|^tw$|month_num|^bulan|rating|stars|priority|tier|level|grade|rank|status_code|http_status|zip|postal|cohort|cluster|class|group_id|bucket)/i;
const GEO_NAME_RE = /(region|country|state|province|provinsi|city|kota|kabupaten|territory|market|continent|zone|area|location|wilayah|cabang|branch|homebase)/i;
const STATUS_NAME_RE = /(status|state|stage|phase|outcome|result|disposition|lifecycle|verdict|tahap)/i;
const LEADING_ZERO_NUM_RE = /^0\d{2,}$/;

const NON_SUMMABLE_MEASURE_RE =
  /(^age$|_age$|\bage\b|^usia|usia_|_usia|\busia\b|^umur|umur_|\bumur\b|mkerja|masa_kerja|lama_kerja|tenure|rating|score|skor|nilai|ipk|gpa|bmi|ratio|indeks|index|avg_|average|mean|suhu|temp|height|tinggi|weight|berat)/i;

const ATTRIBUTE_DATE_RE =
  /(birth|dob|tgl_lahir|tanggal_lahir|lahir|expiry|expired|due_date|pensiun|kadaluarsa|deadline|maturity)/i;
const SNAPSHOT_DATE_RE =
  /(snapshot|as_of|asof|report_date|report_month|periode|period_date|cutoff|cut_off)/i;
const LIFECYCLE_DATE_RE =
  /(^tmt\b|tmt_|_tmt|\btmt\b|hire|join|start_date|end_date|resign|terminate|signup|sign_up|mulai|tgl_sk|tanggal_sk|tanggal_masuk|masuk_kerja|kontrak|probation|promosi|mutasi)/i;
const EVENT_DATE_RE =
  /(order_date|sale_date|transaction|transaksi|invoice|created_at|paid_at|ship_date|event_date|log_date|timestamp|tgl_order|tgl_jual|tgl_transaksi)/i;

export function classifyDateSubtype(
  colName: string,
  rowCount: number,
  nonNullCount: number
): DateSubtype {
  if (ATTRIBUTE_DATE_RE.test(colName)) return 'attribute_date';
  if (SNAPSHOT_DATE_RE.test(colName)) return 'snapshot_date';
  if (LIFECYCLE_DATE_RE.test(colName)) return 'lifecycle_date';
  if (EVENT_DATE_RE.test(colName)) return 'event_time';
  const fillRatio = rowCount > 0 ? nonNullCount / rowCount : 0;
  if (fillRatio < 0.65) return 'lifecycle_date';
  return 'event_time';
}

export function detectDatasetKind(columns: ColumnSchema[], rowCount: number): DatasetKind {
  const dateCols = columns.filter((c) => getEffectiveType(c) === 'date');
  const denseDates = dateCols.filter((c) => rowCount > 0 && c.stats.nonNullCount / rowCount >= 0.65);

  const hasSnapshotDate = denseDates.some(
    (c) =>
      getEffectiveDateSubtype(c) === 'snapshot_date' &&
      c.stats.uniqueCount >= 2 &&
      c.stats.uniqueCount <= Math.max(60, rowCount * 0.5)
  );
  if (hasSnapshotDate) return 'snapshot';

  const hasDenseEventDate = denseDates.some((c) => getEffectiveDateSubtype(c) === 'event_time');
  if (hasDenseEventDate) return 'transactional';

  return 'roster';
}

const STATUS_VALUES = new Set([
  'completed', 'complete', 'paid', 'active', 'open', 'closed', 'pending', 'processing',
  'shipped', 'delivered', 'refunded', 'cancelled', 'canceled', 'failed', 'error',
  'success', 'succeeded', 'won', 'lost', 'approved', 'rejected', 'draft', 'published',
  'churned', 'trial', 'paused', 'overdue', 'unpaid', 'in progress', 'done', 'todo', 'blocked',
]);

const GEO_VALUES = new Set([
  'north america', 'south america', 'latin america', 'europe', 'asia', 'asia pacific',
  'apac', 'emea', 'americas', 'latam', 'mena', 'africa', 'oceania',
  'us', 'usa', 'united states', 'uk', 'united kingdom', 'canada', 'germany', 'france',
  'japan', 'china', 'india', 'indonesia', 'singapore', 'australia', 'brazil', 'mexico',
  'east', 'west', 'north', 'south', 'central', 'midwest', 'northeast', 'southeast', 'southwest',
  'dki jakarta', 'jakarta', 'jawa barat', 'jawa tengah', 'jawa timur', 'banten', 'bali',
  'yogyakarta', 'diy', 'jogja', 'sumatera utara', 'sumatera barat', 'sumatera selatan',
  'kalimantan timur', 'kalimantan barat', 'sulawesi selatan', 'aceh', 'riau', 'papua',
]);

const ORDINAL_SCALES: string[][] = [
  ['very low', 'low', 'medium', 'high', 'very high'],
  ['low', 'medium', 'high', 'critical'],
  ['xs', 's', 'm', 'l', 'xl', 'xxl'],
  ['small', 'medium', 'large', 'extra large'],
  ['smb', 'mid-market', 'mid market', 'enterprise'],
  ['starter', 'basic', 'pro', 'business', 'enterprise'],
  ['free', 'starter', 'growth', 'scale', 'enterprise'],
  ['entry', 'core', 'flagship'],
  ['bronze', 'silver', 'gold', 'platinum', 'diamond'],
  ['poor', 'fair', 'good', 'very good', 'excellent'],
  ['q1', 'q2', 'q3', 'q4'],
  ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'],
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
  ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
  ['p0', 'p1', 'p2', 'p3', 'p4'],
  ['tier 1', 'tier 2', 'tier 3', 'tier 4'],
];

function detectCurrencyCode(samples: string[]): string {
  for (const s of samples) {
    if (s.includes('€') || /EUR/i.test(s)) return 'EUR';
    if (s.includes('£') || /GBP/i.test(s)) return 'GBP';
    if (s.includes('¥') || /JPY/i.test(s)) return 'JPY';
    if (s.includes('₹') || /INR/i.test(s)) return 'INR';
    if (/Rp|IDR/i.test(s)) return 'IDR';
    if (s.includes('$') || /USD/i.test(s)) return 'USD';
  }
  return 'USD';
}

export function inferColumnRole(type: SemanticType): ColumnRole {
  switch (type) {
    case 'date':
      return 'time';
    case 'number':
    case 'currency':
    case 'percentage':
      return 'measure';
    case 'id':
      return 'key';
    case 'category':
    case 'boolean':
    case 'text':
    default:
      return 'dimension';
  }
}

export function inferDefaultAggregation(type: SemanticType, colName?: string): AggregationFn {
  switch (type) {
    case 'currency':
      return 'sum';
    case 'number':
      if (colName && NON_SUMMABLE_MEASURE_RE.test(colName)) return 'avg';
      return 'sum';
    case 'percentage':
      return 'avg';
    case 'id':
      return 'count_distinct';
    default:
      return 'count';
  }
}

export function inferDefaultFormat(
  type: SemanticType,
  currencyCode?: string,
  colName?: string
): NumberFormat | undefined {
  if (type === 'currency') {
    return { currency: currencyCode || 'USD', decimals: 0, compact: false };
  }
  if (type === 'percentage') {
    return { percentage: true, decimals: 1 };
  }
  if (type === 'number') {
    const isAvgMeasure = Boolean(colName && NON_SUMMABLE_MEASURE_RE.test(colName));
    return { decimals: isAvgMeasure ? 1 : 0, compact: false };
  }
  return undefined;
}

function detectOrdinalOrder(uniqueValues: string[]): string[] | undefined {
  if (uniqueValues.length < 2 || uniqueValues.length > 24) return undefined;

  // Check if all values are numeric codes (e.g., "1", "2", "3", "4", "5" or "2024", "2025")
  const allNumeric = uniqueValues.every((v) => /^-?\d+(\.\d+)?$/.test(v));
  if (allNumeric) {
    return [...uniqueValues].sort((a, b) => Number(a) - Number(b));
  }

  // Match against known ordinal scales
  const lowerToOriginal = new Map<string, string>();
  for (const v of uniqueValues) {
    lowerToOriginal.set(v.toLowerCase(), v);
  }

  for (const scale of ORDINAL_SCALES) {
    const matched = scale.filter((item) => lowerToOriginal.has(item));
    if (matched.length >= 2 && matched.length >= Math.ceil(uniqueValues.length * 0.65)) {
      const ordered = matched.map((m) => lowerToOriginal.get(m)!);
      const extras = uniqueValues.filter((v) => !ordered.includes(v));
      return [...ordered, ...extras];
    }
  }

  return undefined;
}

function classifyCategorySubtype(
  colName: string,
  uniqueValues: string[],
  wasNumericCode: boolean
): { subtype: CategorySubtype; ordinalOrder?: string[] } {
  if (wasNumericCode) {
    return {
      subtype: 'numeric_code',
      ordinalOrder: detectOrdinalOrder(uniqueValues),
    };
  }

  const lowerVals = uniqueValues.map((v) => v.toLowerCase());

  // Status / lifecycle detection
  const statusHits = lowerVals.filter((v) => STATUS_VALUES.has(v)).length;
  if (
    (statusHits >= 2 && statusHits / uniqueValues.length >= 0.45) ||
    (STATUS_NAME_RE.test(colName) && statusHits >= 1)
  ) {
    return { subtype: 'status' };
  }

  // Ordinal scale detection
  const ordinalOrder = detectOrdinalOrder(uniqueValues);
  if (ordinalOrder) {
    return { subtype: 'ordinal', ordinalOrder };
  }

  // Geographic detection
  const geoHits = lowerVals.filter((v) => GEO_VALUES.has(v)).length;
  if (
    (geoHits >= 2 && geoHits / uniqueValues.length >= 0.45) ||
    (GEO_NAME_RE.test(colName) && uniqueValues.length <= 80)
  ) {
    return { subtype: 'geo' };
  }

  // Binary categorical (e.g. Paid / Unpaid, New / Returning)
  if (uniqueValues.length === 2) {
    return { subtype: 'binary' };
  }

  return { subtype: 'nominal' };
}

export function profileColumnValues(
  colId: string,
  colName: string,
  rawValues: unknown[],
  rowCount: number,
  options?: { overrideType?: SemanticType; isCalculated?: boolean; formula?: string; label?: string }
): { schema: ColumnSchema; normalized: CellValue[] } {
  const sampleLimit = Math.min(rowCount, 2500);
  const nonNullSamples: unknown[] = [];
  const stringSamples: string[] = [];

  for (let i = 0; i < sampleLimit; i++) {
    const v = rawValues[i];
    if (v !== null && v !== undefined && v !== '') {
      nonNullSamples.push(v);
      if (typeof v === 'string') stringSamples.push(v.trim());
    }
  }

  let detectedType: SemanticType = 'text';
  let currencyCode = 'USD';
  let hadPercentSign = false;
  let wasNumericCode = false;

  if (nonNullSamples.length > 0) {
    let boolMatches = 0;
    let dateMatches = 0;
    let numMatches = 0;
    let intMatches = 0;
    let currencySignMatches = 0;
    let percentSignMatches = 0;
    let leadingZeroMatches = 0;
    let minSampleNum = Infinity;
    let maxSampleNum = -Infinity;

    for (const v of nonNullSamples) {
      if (typeof v === 'boolean') {
        boolMatches++;
        continue;
      }
      if (v instanceof Date && !Number.isNaN(v.getTime())) {
        dateMatches++;
        continue;
      }
      const str = String(v).trim();
      const lower = str.toLowerCase();
      if (lower === 'true' || lower === 'false' || lower === 'yes' || lower === 'no') {
        boolMatches++;
        continue;
      }
      if (parseDateISO(v) !== null) {
        dateMatches++;
        continue;
      }
      if (typeof v === 'string' && LEADING_ZERO_NUM_RE.test(str)) {
        leadingZeroMatches++;
        continue;
      }
      const num = parseNumericValue(v);
      if (num !== null) {
        numMatches++;
        if (Number.isInteger(num)) intMatches++;
        if (num < minSampleNum) minSampleNum = num;
        if (num > maxSampleNum) maxSampleNum = num;
        if (typeof v === 'string') {
          if (CURRENCY_SYMBOL_RE.test(str)) currencySignMatches++;
          if (str.endsWith('%')) percentSignMatches++;
        }
      }
    }

    const total = nonNullSamples.length;
    const sampleUnique = new Set(nonNullSamples.map((v) => String(v).trim())).size;
    const sampleUniqueRatio = sampleUnique / total;

    if (boolMatches / total >= 0.95) {
      detectedType = 'boolean';
    } else if (dateMatches / total >= 0.85) {
      detectedType = 'date';
    } else if (leadingZeroMatches / total >= 0.5) {
      // Strings with leading zeros like "00123" or "081234567" are IDs/codes/phones, never summable numbers
      detectedType = 'id';
    } else if (numMatches / total >= 0.9) {
      const looksLikeId =
        ID_NAME_RE.test(colName) &&
        currencySignMatches === 0 &&
        percentSignMatches === 0;

      const allInts = intMatches / numMatches >= 0.98;
      const looksLikeYear =
        allInts &&
        minSampleNum >= 1970 &&
        maxSampleNum <= 2050 &&
        sampleUnique <= 25 &&
        /year|yr|fy/i.test(colName);
      const looksLikeNumericCategory =
        allInts &&
        currencySignMatches === 0 &&
        percentSignMatches === 0 &&
        !CURRENCY_NAME_RE.test(colName) &&
        !PERCENT_NAME_RE.test(colName) &&
        ((NUMERIC_CATEGORY_NAME_RE.test(colName) && sampleUnique <= 25) ||
          looksLikeYear ||
          // Low-cardinality discrete code on sufficiently sized tables when explicitly status/tier/rating-like
          (total >= 30 && sampleUnique >= 2 && sampleUnique <= 6 && /code|rating|priority|level|tier|grade|class|status|star/i.test(colName)));

      if (looksLikeId) {
        detectedType = 'id';
      } else if (percentSignMatches / numMatches >= 0.5) {
        detectedType = 'percentage';
        hadPercentSign = true;
      } else if (currencySignMatches / numMatches >= 0.5) {
        detectedType = 'currency';
        currencyCode = detectCurrencyCode(stringSamples);
      } else if (PERCENT_NAME_RE.test(colName) && minSampleNum >= -2 && maxSampleNum <= 100) {
        detectedType = 'percentage';
      } else if (CURRENCY_NAME_RE.test(colName)) {
        detectedType = 'currency';
      } else if (looksLikeNumericCategory) {
        detectedType = 'category';
        wasNumericCode = true;
      } else {
        detectedType = 'number';
      }
    } else {
      const avgLen =
        stringSamples.length > 0
          ? stringSamples.reduce((acc, s) => acc + s.length, 0) / stringSamples.length
          : 0;
      if (ID_NAME_RE.test(colName) || (sampleUniqueRatio >= 0.96 && total >= 15 && avgLen <= 28)) {
        detectedType = 'id';
      } else if (sampleUnique <= 60 || sampleUniqueRatio <= 0.35) {
        detectedType = 'category';
      } else {
        detectedType = 'text';
      }
    }
  }

  const effectiveType = options?.overrideType ?? detectedType;
  const normalized: CellValue[] = new Array(rowCount);
  let nonNullCount = 0;
  let nullCount = 0;
  const valueCounts = new Map<string, number>();
  const lowerVariants = new Map<string, Set<string>>();
  let whitespaceAnomalies = 0;
  let minNum = Infinity;
  let maxNum = -Infinity;
  let minDate: string | undefined;
  let maxDate: string | undefined;
  const sampleValues: unknown[] = [];
  const sampleValSet = new Set<string>();

  for (let i = 0; i < rowCount; i++) {
    const raw = rawValues[i];
    if (raw === null || raw === undefined || raw === '') {
      normalized[i] = null;
      nullCount++;
      continue;
    }

    if (typeof raw === 'string' && raw !== raw.trim()) {
      whitespaceAnomalies++;
    }

    let val: CellValue = null;

    if (effectiveType === 'date') {
      const iso = parseDateISO(raw);
      val = iso ?? String(raw).trim();
      if (iso) {
        if (!minDate || iso < minDate) minDate = iso;
        if (!maxDate || iso > maxDate) maxDate = iso;
      }
    } else if (effectiveType === 'currency' || effectiveType === 'number' || effectiveType === 'percentage') {
      let num = parseNumericValue(raw);
      if (num !== null && effectiveType === 'percentage') {
        if (hadPercentSign || (typeof raw === 'string' && raw.trim().endsWith('%'))) {
          num = num / 100;
        }
      }
      val = num;
      if (num !== null) {
        if (num < minNum) minNum = num;
        if (num > maxNum) maxNum = num;
      }
    } else if (effectiveType === 'boolean') {
      if (typeof raw === 'boolean') {
        val = raw;
      } else {
        const lower = String(raw).trim().toLowerCase();
        val = lower === 'true' || lower === 'yes' || lower === '1';
      }
    } else {
      val = String(raw).trim();
    }

    normalized[i] = val;
    if (val === null) {
      nullCount++;
    } else {
      nonNullCount++;
      const key = String(val);
      if (valueCounts.size < 100000 || valueCounts.has(key)) {
        valueCounts.set(key, (valueCounts.get(key) ?? 0) + 1);
      }
      if (valueCounts.size <= 500) {
        const low = key.toLowerCase();
        let variants = lowerVariants.get(low);
        if (!variants) {
          variants = new Set<string>();
          lowerVariants.set(low, variants);
        }
        variants.add(key);
      }
      if (sampleValues.length < 5 && !sampleValSet.has(key)) {
        sampleValSet.add(key);
        sampleValues.push(val);
      }
    }
  }

  // Refine category vs text with exact uniqueCount if needed
  if (!options?.overrideType && detectedType === 'text' && nonNullCount > 0) {
    if (valueCounts.size <= 50 || valueCounts.size / nonNullCount <= 0.25) {
      detectedType = 'category';
    }
  }

  const finalType = options?.overrideType ?? detectedType;

  // Compute categorical distribution & subtype metadata for category & boolean columns
  let categorySubtype: CategorySubtype | undefined;
  let ordinalOrder: string[] | undefined;
  let topCategories: CategoryDistributionItem[] | undefined;
  let casingAnomalies = 0;

  if (finalType === 'category' || finalType === 'boolean') {
    const uniqueValues = Array.from(valueCounts.keys());
    if (finalType === 'boolean') {
      categorySubtype = 'binary';
    } else {
      const classified = classifyCategorySubtype(colName, uniqueValues, wasNumericCode);
      categorySubtype = classified.subtype;
      ordinalOrder = classified.ordinalOrder;
    }

    topCategories = Array.from(valueCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([value, count]) => ({
        value,
        count,
        pct: nonNullCount > 0 ? Math.round((count / nonNullCount) * 1000) / 10 : 0,
      }));

    for (const variants of lowerVariants.values()) {
      if (variants.size > 1) casingAnomalies += variants.size - 1;
    }
  }

  const dateSubtype: DateSubtype | undefined =
    finalType === 'date' ? classifyDateSubtype(colName, rowCount, nonNullCount) : undefined;

  const stats: ColumnStats = {
    nonNullCount,
    nullCount,
    uniqueCount: valueCounts.size,
    ...(Number.isFinite(minNum) ? { min: minNum } : {}),
    ...(Number.isFinite(maxNum) ? { max: maxNum } : {}),
    ...(minDate ? { minDate } : {}),
    ...(maxDate ? { maxDate } : {}),
    sampleValues,
    ...(categorySubtype ? { categorySubtype } : {}),
    ...(dateSubtype ? { dateSubtype } : {}),
    ...(ordinalOrder ? { ordinalOrder } : {}),
    ...(topCategories ? { topCategories } : {}),
    ...(casingAnomalies > 0 ? { casingAnomalies } : {}),
    ...(whitespaceAnomalies > 0 ? { whitespaceAnomalies } : {}),
  };

  const schema: ColumnSchema = {
    id: colId,
    name: colName,
    label: options?.label ?? humanizeColumnName(colName),
    detectedType,
    ...(options?.overrideType ? { overrideType: options.overrideType } : {}),
    role: inferColumnRole(finalType),
    defaultAggregation: inferDefaultAggregation(finalType, colName),
    format: inferDefaultFormat(finalType, currencyCode, colName),
    ...(options?.isCalculated ? { isCalculated: true, formula: options.formula } : {}),
    stats,
  };

  return { schema, normalized };
}

export function profileRawTable(params: {
  datasetId: string;
  name: string;
  sourceType: DatasetMeta['sourceType'];
  columnNames: string[];
  rawColumns: Record<string, unknown[]>;
  rowCount: number;
  modelPosition?: { x: number; y: number };
}): { meta: DatasetMeta; table: ColumnarTable } {
  const { datasetId, name, sourceType, columnNames, rawColumns, rowCount, modelPosition } = params;
  const columns: ColumnSchema[] = [];
  const normalizedColumns: Record<string, CellValue[]> = {};

  for (const colName of columnNames) {
    const colId = colName;
    const raw = rawColumns[colName] ?? new Array(rowCount).fill(null);
    const { schema, normalized } = profileColumnValues(colId, colName, raw, rowCount);
    columns.push(schema);
    normalizedColumns[colId] = normalized;
  }

  const meta: DatasetMeta = {
    id: datasetId,
    name,
    sourceType,
    datasetKind: detectDatasetKind(columns, rowCount),
    rowCount,
    columns,
    createdAt: Date.now(),
    modelPosition,
  };

  const table: ColumnarTable = {
    datasetId,
    rowCount,
    columns: normalizedColumns,
  };

  return { meta, table };
}

export interface ColumnReviewHint {
  severity: 'warn' | 'info';
  message: string;
  suggestedType?: SemanticType;
  actionLabel?: string;
}

const SUSPICIOUS_ID_NAME_RE =
  /(id|no|num|number|nomor|kode|code|key|ref|seq|idx|index|nik|nip|nim|nrp|phone|tel|hp|zip|pos|sku|account|acc|rek)/i;

const SUSPICIOUS_MEASURE_NAME_RE =
  /(price|revenue|cost|sales|amount|profit|total|qty|quantity|units|count|sum|score|salary|budget|spend|harga|biaya|jumlah|omzet|pendapatan|nilai|saldo)/i;

const SUSPICIOUS_CATEGORY_NAME_RE =
  /(year|tahun|bulan|month|quarter|tw|triwulan|rating|star|priority|prioritas|level|tier|grade|kelas|status|tipe|type|group|cluster|rank)/i;

/**
 * Flags columns that may have been misclassified (e.g. numeric IDs read as summable numbers,
 * or low-cardinality integer codes that make more sense as Categories) so the Data Setup Wizard
 * can highlight them before generating an automatic dashboard.
 */
export function detectColumnReviewHint(
  col: ColumnSchema,
  rowCount: number,
  currentType: SemanticType = col.overrideType ?? col.detectedType
): ColumnReviewHint | null {
  const nonNull = col.stats.nonNullCount;
  if (nonNull === 0) {
    return {
      severity: 'info',
      message: 'All values are empty',
    };
  }

  const uniqueRatio = col.stats.uniqueCount / Math.max(1, nonNull);
  const samples = col.stats.sampleValues;
  const allIntegers =
    samples.length > 0 &&
    samples.every((v) => typeof v === 'number' && Number.isInteger(v)) &&
    (col.stats.min === undefined || Number.isInteger(col.stats.min)) &&
    (col.stats.max === undefined || Number.isInteger(col.stats.max));

  const isSequentialRange =
    allIntegers &&
    col.stats.min !== undefined &&
    col.stats.max !== undefined &&
    nonNull >= 5 &&
    col.stats.uniqueCount === nonNull &&
    col.stats.max - col.stats.min === nonNull - 1;

  if (currentType === 'number') {
    const coordKind = isLikelyCoordColumnName(col.name);
    if (
      coordKind &&
      ((coordKind === 'lat' && (col.stats.min ?? 0) >= -90 && (col.stats.max ?? 0) <= 90) ||
        (coordKind === 'lon' && (col.stats.min ?? 0) >= -180 && (col.stats.max ?? 0) <= 180))
    ) {
      return {
        severity: 'info',
        message: `Looks like a ${coordKind === 'lat' ? 'latitude' : 'longitude'} coordinate — ideal for Map widgets (avoid summing)`,
      };
    }

    const looksLikeMeasureName =
      SUSPICIOUS_MEASURE_NAME_RE.test(col.name) || SUSPICIOUS_MEASURE_NAME_RE.test(col.label);
    const looksLikeIdName =
      SUSPICIOUS_ID_NAME_RE.test(col.name) || SUSPICIOUS_ID_NAME_RE.test(col.label);

    if (isSequentialRange && !looksLikeMeasureName) {
      return {
        severity: 'warn',
        message: 'Sequential integers — looks like a row number or ID',
        suggestedType: 'id',
        actionLabel: 'Set as ID / Key',
      };
    }

    if (
      allIntegers &&
      uniqueRatio >= 0.9 &&
      nonNull >= 8 &&
      (looksLikeIdName || (!looksLikeMeasureName && col.stats.min !== undefined && col.stats.min >= 100))
    ) {
      return {
        severity: 'warn',
        message: `${Math.round(uniqueRatio * 100)}% unique integers — likely an ID / Key?`,
        suggestedType: 'id',
        actionLabel: 'Set as ID / Key',
      };
    }

    if (
      allIntegers &&
      rowCount >= 15 &&
      col.stats.uniqueCount >= 2 &&
      col.stats.uniqueCount <= 12 &&
      SUSPICIOUS_CATEGORY_NAME_RE.test(col.name)
    ) {
      return {
        severity: 'warn',
        message: `Only ${col.stats.uniqueCount} discrete values — group as Category?`,
        suggestedType: 'category',
        actionLabel: 'Set as Category',
      };
    }

    if (allIntegers && !looksLikeMeasureName && uniqueRatio >= 0.95 && nonNull >= 15) {
      return {
        severity: 'info',
        message: `${Math.round(uniqueRatio * 100)}% unique integers — confirm if metric or ID`,
        suggestedType: 'id',
        actionLabel: 'Set as ID / Key',
      };
    }
  }

  if (currentType === 'date' && rowCount > 0) {
    const nullPct = Math.round((col.stats.nullCount / rowCount) * 100);
    if (nullPct >= 35) {
      return {
        severity: 'info',
        message: `${nullPct}% empty — skipped for automatic timelines & KPI trends`,
      };
    }
  }

  if (currentType === 'text' && nonNull >= 10 && (col.stats.uniqueCount <= 25 || uniqueRatio <= 0.25)) {
    return {
      severity: 'info',
      message: `Only ${col.stats.uniqueCount} unique values — usable as Category`,
      suggestedType: 'category',
      actionLabel: 'Set as Category',
    };
  }

  if (currentType === 'id' && uniqueRatio < 0.7 && nonNull >= 10 && !SUSPICIOUS_ID_NAME_RE.test(col.name)) {
    return {
      severity: 'info',
      message: 'Repeated values — foreign key or Category?',
      suggestedType: 'category',
      actionLabel: 'Set as Category',
    };
  }

  if ((col.stats.casingAnomalies ?? 0) > 0 || (col.stats.whitespaceAnomalies ?? 0) > 0) {
    return {
      severity: 'info',
      message: 'Minor casing or whitespace inconsistencies detected',
    };
  }

  return null;
}
