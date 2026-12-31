import { describe, expect, it } from 'vitest';
import { parseFileBuffer, parsePastedText } from '@/engine/parsers/fileParser';
import { evaluateFormulaColumn, validateAndPreviewFormula } from '@/engine/formulas/formulaEngine';
import {
  analyzeRelationshipMatch,
  computePropagatedMasks,
  suggestRelationships,
  validateRelationship,
} from '@/engine/relationships/relationshipEngine';
import { executeWidgetQuery, exportFilteredCsv } from '@/engine/query/queryExecutor';
import { createEcommerceSampleWorkspace } from '@/engine/sampleData/sampleWorkspace';
import { generateAutoDashboard } from '@/engine/autoDashboard/autoDashboard';
import { generateAutoInsights } from '@/engine/insights/insightEngine';
import { buildStandaloneHtmlReport } from '@/utils/exportHtmlReport';
import { DataEngineRuntime } from '@/engine/worker/dataEngine.worker';
import { detectColumnReviewHint } from '@/engine/profiler/profiler';
import { applyWrangleOperation, previewWrangleOperation } from '@/engine/wrangling/wrangleEngine';
import { formatValue, parseDateISO, parseNumericValue, setFormattingLocale } from '@/engine/utils/formatters';
import type {
  BoxplotQueryResult,
  ChartQueryResult,
  KpiQueryResult,
  MapQueryResult,
  PivotQueryResult,
  ScatterQueryResult,
  WidgetConfig,
} from '@/types/schema';
import {
  computeQuantileBreaks,
  parseCoordPair,
  validateLatLon,
} from '@/engine/maps/coordParser';
import { resolveRegionMatchKey } from '@/engine/maps/geoAliases';
import {
  decodeTopologyOrGeoJson,
  indexParsedGeoData,
} from '@/engine/maps/mapPacks';
import indonesiaTopo from '@/assets/maps/indonesia-38-prov-topo.json';
import worldTopo from 'visionscarto-world-atlas/world/110m.json';

describe('Prism BI Core Data Engine', () => {
  it('parses CSV and detects currency, percentage, date, category, and ID columns', () => {
    const csv = [
      'order_id,order_date,region,revenue,discount_pct,is_vip',
      'ORD-1,2026-01-10,North America,"$1,200.50",10%,true',
      'ORD-2,2026-01-15,Europe,$850.00,5%,false',
      'ORD-3,2026-02-01,North America,"$2,400.00",15%,true',
    ].join('\n');
    const buf = new TextEncoder().encode(csv).buffer;
    const { meta, table } = parseFileBuffer({ fileName: 'orders.csv', buffer: buf });

    expect(meta.rowCount).toBe(3);
    const byName = new Map(meta.columns.map((c) => [c.name, c]));
    expect(byName.get('order_id')?.detectedType).toBe('id');
    expect(byName.get('order_date')?.detectedType).toBe('date');
    expect(byName.get('region')?.detectedType).toBe('category');
    expect(byName.get('revenue')?.detectedType).toBe('currency');
    expect(byName.get('discount_pct')?.detectedType).toBe('percentage');
    expect(byName.get('is_vip')?.detectedType).toBe('boolean');

    expect(table.columns['revenue']).toEqual([1200.5, 850, 2400]);
    expect(table.columns['discount_pct']).toEqual([0.1, 0.05, 0.15]);
  });

  it('safely validates and evaluates calculated field formulas without eval', () => {
    const sample = createEcommerceSampleWorkspace();
    const ordersMeta = sample.project.datasets.find((d) => d.id === 'ds_orders')!;
    const ordersTable = sample.tables.find((t) => t.datasetId === 'ds_orders')!;

    const preview = validateAndPreviewFormula(
      'SAFE_DIV([Revenue] - [Cost], [Revenue])',
      ordersMeta.columns,
      ordersTable,
      5
    );
    expect(preview.valid).toBe(true);
    expect(preview.previewValues?.length).toBe(5);
    expect(typeof preview.previewValues?.[0]).toBe('number');

    const bad = validateAndPreviewFormula('[NonExistent] + 1', ordersMeta.columns, ordersTable);
    expect(bad.valid).toBe(false);

    const vals = evaluateFormulaColumn('IF([Quantity] >= 5, "Bulk", "Standard")', ordersMeta.columns, ordersTable);
    expect(vals.length).toBe(ordersTable.rowCount);
    expect(vals.every((v) => v === 'Bulk' || v === 'Standard')).toBe(true);
  });

  it('detects relationship matches, prevents cycles, and propagates global filters across linked datasets', () => {
    const sample = createEcommerceSampleWorkspace();
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));

    // Auto-suggestions when no relationships exist yet
    const suggestions = suggestRelationships(sample.project.datasets, tablesMap, []);
    expect(suggestions.length).toBe(2);
    expect(suggestions.every((s) => s.matchRate === 1)).toBe(true);

    // Match analysis
    const match = analyzeRelationshipMatch(
      tablesMap.get('ds_orders')!,
      'customer_id',
      tablesMap.get('ds_customers')!,
      'customer_id'
    );
    expect(match.cardinality).toBe('many_to_one');
    expect(match.matchRate).toBe(1);

    // Cycle detection: Orders -> Customers and Orders -> Products already exist; linking Customers -> Products forms a cycle!
    const cycleCheck = validateRelationship(sample.project.relationships, {
      fromDatasetId: 'ds_customers',
      fromColumnId: 'customer_id',
      toDatasetId: 'ds_products',
      toColumnId: 'product_id',
      cardinality: 'many_to_one',
      filterDirection: 'single',
    });
    expect(cycleCheck.valid).toBe(false);

    // Filter on Customers.region = ['Europe'] should propagate to Orders!
    const masks = computePropagatedMasks(tablesMap, sample.project.relationships, [
      {
        id: 'f1',
        datasetId: 'ds_customers',
        columnId: 'region',
        type: 'category_multi',
        value: ['Europe'],
      },
    ]);

    const ordersMask = masks.get('ds_orders')!;
    const activeOrders = ordersMask.reduce((acc, v) => acc + v, 0);
    expect(activeOrders).toBeGreaterThan(0);
    expect(activeOrders).toBeLessThan(ordersMask.length);

    // Cross-dataset chart query: SUM(Orders.revenue) grouped by Customers.segment
    const crossWidget: WidgetConfig = {
      id: 'w_cross',
      type: 'bar',
      title: 'Revenue by Segment',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_customers', columnId: 'segment' },
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum' }],
      },
      style: {},
    };

    const res = executeWidgetQuery({
      widget: crossWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [
        {
          id: 'f1',
          datasetId: 'ds_customers',
          columnId: 'region',
          type: 'category_multi',
          value: ['Europe'],
        },
      ],
    }) as ChartQueryResult;

    expect(res.kind).toBe('chart');
    expect(res.categories.length).toBeGreaterThanOrEqual(2);
    expect(res.rowCount).toBe(activeOrders);
    expect(res.series[0].values.every((v) => (v ?? 0) > 0)).toBe(true);
  });

  it('auto-generates a complete starter dashboard with KPIs, charts, table, and filters', () => {
    const sample = createEcommerceSampleWorkspace();
    const plan = generateAutoDashboard({
      datasets: sample.project.datasets,
      relationships: sample.project.relationships,
      primaryDatasetId: 'ds_orders',
    });

    expect(plan.widgets.some((w) => w.type === 'kpi')).toBe(true);
    expect(plan.widgets.some((w) => w.type === 'area')).toBe(true);
    expect(plan.widgets.some((w) => w.type === 'bar')).toBe(true);
    expect(plan.widgets.some((w) => w.type === 'pie')).toBe(true);
    expect(plan.widgets.some((w) => w.type === 'table')).toBe(true);
    expect(plan.filters.length).toBeGreaterThanOrEqual(2);

    // Execute generated KPI widget and verify sparkline & total
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));
    const firstKpi = plan.widgets.find((w) => w.type === 'kpi')!;
    const kpiRes = executeWidgetQuery({
      widget: firstKpi,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as KpiQueryResult;

    expect(kpiRes.kind).toBe('kpi');
    expect((kpiRes.value ?? 0) > 0).toBe(true);
    expect((kpiRes.sparkline?.length ?? 0) > 2).toBe(true);

    // Auto-dashboard should automatically include conditional status KPIs when a status column is detected
    const statusKpis = plan.widgets.filter(
      (w) => w.type === 'kpi' && (w.query.localFilters?.length ?? 0) > 0
    );
    expect(statusKpis.length).toBeGreaterThanOrEqual(2);
  });

  it('detects categorical subtypes (status, ordinal, geo, numeric_code), distributions, and hygiene anomalies', () => {
    const csv = [
      'ticket_id,priority,fiscal_year,status,tier,region',
      'T-1,1,2024,Completed,SMB,North America',
      'T-2,2,2025,Pending,Mid-Market,Europe',
      'T-3,3,2026,Refunded,Enterprise,Asia Pacific',
      'T-4,1,2025,Completed,Enterprise,europe ',
      'T-5,2,2026,Completed,SMB,North America',
    ].join('\n');
    const buf = new TextEncoder().encode(csv).buffer;
    const { meta } = parseFileBuffer({ fileName: 'tickets.csv', buffer: buf });
    const byName = new Map(meta.columns.map((c) => [c.name, c]));

    // Numeric-encoded categories detected as category instead of summed numbers
    expect(byName.get('priority')?.detectedType).toBe('category');
    expect(byName.get('priority')?.stats.categorySubtype).toBe('numeric_code');
    expect(byName.get('priority')?.stats.ordinalOrder).toEqual(['1', '2', '3']);

    expect(byName.get('fiscal_year')?.detectedType).toBe('category');
    expect(byName.get('fiscal_year')?.stats.categorySubtype).toBe('numeric_code');
    expect(byName.get('fiscal_year')?.stats.ordinalOrder).toEqual(['2024', '2025', '2026']);

    // Status, Ordinal, Geo subtypes & topCategories
    expect(byName.get('status')?.stats.categorySubtype).toBe('status');
    expect(byName.get('status')?.stats.topCategories?.[0].value).toBe('Completed');
    expect(byName.get('status')?.stats.topCategories?.[0].pct).toBe(60);

    expect(byName.get('tier')?.stats.categorySubtype).toBe('ordinal');
    expect(byName.get('tier')?.stats.ordinalOrder).toEqual(['SMB', 'Mid-Market', 'Enterprise']);

    expect(byName.get('region')?.stats.categorySubtype).toBe('geo');
    expect(byName.get('region')?.stats.casingAnomalies).toBe(1);
    expect(byName.get('region')?.stats.whitespaceAnomalies).toBe(1);
  });

  it('computes conditional KPIs based on local & cross-dataset categorical columns, share-of-total, and natural ordinal sorting', () => {
    const sample = createEcommerceSampleWorkspace();
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));

    // 1. Cross-dataset conditional KPI: SUM(Orders.revenue) WHERE Customers.segment = 'Enterprise'
    const enterpriseKpi: WidgetConfig = {
      id: 'w_ent_kpi',
      type: 'kpi',
      title: 'Enterprise Revenue',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 3, h: 3 },
      query: {
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum' }],
        localFilters: [
          {
            id: 'lf1',
            datasetId: 'ds_customers',
            columnId: 'segment',
            operator: 'in',
            values: ['Enterprise'],
          },
        ],
        kpiDisplayMode: 'value_and_share',
      },
      style: {},
    };

    const entRes = executeWidgetQuery({
      widget: enterpriseKpi,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as KpiQueryResult;

    expect(entRes.hasLocalFilters).toBe(true);
    expect((entRes.value ?? 0) > 0).toBe(true);
    expect((entRes.baselineValue ?? 0) > (entRes.value ?? 0)).toBe(true);
    expect((entRes.shareOfTotalPct ?? 0) > 5 && (entRes.shareOfTotalPct ?? 0) < 95).toBe(true);
    expect(entRes.shareOfTotalPct).toBeCloseTo(((entRes.value ?? 0) / (entRes.baselineValue ?? 1)) * 100, 4);

    // 2. Per-widget local exclude filter + natural ordinal sorting on Customers.segment (SMB -> Mid-Market -> Enterprise)
    const ordinalChart: WidgetConfig = {
      id: 'w_ord_bar',
      type: 'bar',
      title: 'Non-Refunded Revenue by Segment',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_customers', columnId: 'segment' },
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum' }],
        localFilters: [
          {
            id: 'lf_no_refund',
            datasetId: 'ds_orders',
            columnId: 'status',
            operator: 'not_in',
            values: ['Refunded'],
          },
        ],
        sortBy: { field: 'dimension', direction: 'asc' },
      },
      style: {},
    };

    const chartRes = executeWidgetQuery({
      widget: ordinalChart,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;

    expect(chartRes.categories).toEqual(['SMB', 'Mid-Market', 'Enterprise']);
    expect(chartRes.rowCount).toBeLessThan(chartRes.totalRows);
  });

  it('supports compact precision formatting, clipboard TSV paste, one-click column cleaning, dataset refresh, CSV export, and orphan key samples', () => {
    // 1. Compact currency precision ($1.04M instead of $1M)
    expect(formatValue(1_042_000, 'currency', { currency: 'USD', compact: true }, true)).toBe('$1.04M');

    // 2. Clipboard TSV paste
    const tsv = 'id\tregion\trevenue\tcost\n1\tEurope\t1000\t400\n2\teurope \t500\t200\n3\tNorth America\t800\t300';
    const pasted = parsePastedText({ name: 'Targets', text: tsv, datasetId: 'ds_targets' });
    expect(pasted.meta.rowCount).toBe(3);

    // 3. One-click Clean Column via DataEngineRuntime
    const runtime = new DataEngineRuntime();
    runtime.handleRequest({
      type: 'SYNC_STATE',
      datasets: [pasted.meta],
      tables: [pasted.table],
    });
    const cleaned = runtime.handleRequest({
      type: 'CLEAN_COLUMN',
      datasetId: 'ds_targets',
      columnId: 'region',
    }) as { schema: { stats: { casingAnomalies?: number; whitespaceAnomalies?: number } }; normalized: unknown[]; fixedCount: number };

    expect(cleaned.fixedCount).toBe(1);
    expect(cleaned.normalized).toEqual(['Europe', 'Europe', 'North America']);
    expect(cleaned.schema.stats.casingAnomalies).toBeUndefined();
    expect(cleaned.schema.stats.whitespaceAnomalies).toBeUndefined();

    // 4. Add calculated column then refresh dataset with new file -> calculated column preserved!
    runtime.handleRequest({
      type: 'CREATE_CALCULATED_COLUMN',
      datasetId: 'ds_targets',
      columnId: 'calc_margin',
      label: 'Margin',
      formula: '[Revenue] - [Cost]',
      overrideType: 'currency',
    });

    const newCsv = 'id,region,revenue,cost\n1,Europe,2000,700\n2,Asia Pacific,1500,500';
    const refreshed = runtime.handleRequest({
      type: 'REPLACE_DATASET_FILE',
      datasetId: 'ds_targets',
      fileName: 'targets_v2.csv',
      buffer: new TextEncoder().encode(newCsv).buffer,
    }) as { meta: { rowCount: number; columns: Array<{ id: string }> }; table: { columns: Record<string, unknown[]> } };

    expect(refreshed.meta.rowCount).toBe(2);
    expect(refreshed.meta.columns.some((c) => c.id === 'calc_margin')).toBe(true);
    expect(refreshed.table.columns['calc_margin']).toEqual([1300, 1000]);

    // 5. Filtered CSV export
    const csvOut = exportFilteredCsv({
      datasetId: 'ds_targets',
      datasets: new Map([[pasted.meta.id, refreshed.meta as never]]),
      tables: new Map([[pasted.meta.id, refreshed.table as never]]),
      relationships: [],
      filters: [],
      localFilters: [
        { id: 'lf', datasetId: 'ds_targets', columnId: 'region', operator: 'in', values: ['Europe'] },
      ],
    });
    expect(csvOut.rowCount).toBe(1);
    expect(csvOut.csv).toContain('Europe');
    expect(csvOut.csv).toContain('1300');

    // 6. Unmatched key sample diagnostics in relationships
    const dimParsed = parsePastedText({
      name: 'Lookup',
      text: 'id\tlabel\n1\tOne',
      datasetId: 'ds_lookup',
    });
    const match = analyzeRelationshipMatch(refreshed.table as never, 'id', dimParsed.table, 'id');
    expect(match.matchRate).toBe(0.5);
    expect(match.unmatchedSamples).toEqual(['2']);
  });

  it('catches leading-zero/named IDs, emits suspicious numeric ID hints, and applies batched Data Setup Wizard overrides before auto-dashboard', () => {
    const rows = ['no,customer_ref,zip_code,mystery_key,sales_amount,order_date'];
    for (let i = 1; i <= 12; i++) {
      rows.push(`${i},00${100 + i},0123${i},${5000 + i},${i * 100},2026-01-${String(i).padStart(2, '0')}`);
    }
    const buf = new TextEncoder().encode(rows.join('\n')).buffer;
    const { meta, table } = parseFileBuffer({ fileName: 'sales.csv', buffer: buf });
    const byName = new Map(meta.columns.map((c) => [c.name, c]));

    // Expanded ID heuristics catch "no", leading-zero "customer_ref" & "zip_code"
    expect(byName.get('no')?.detectedType).toBe('id');
    expect(byName.get('customer_ref')?.detectedType).toBe('id');
    expect(byName.get('zip_code')?.detectedType).toBe('id');
    expect(byName.get('sales_amount')?.detectedType).toBe('currency');

    // Numeric sequential column "mystery_key" flags a warning review hint suggesting ID / Key!
    const hint = detectColumnReviewHint(byName.get('mystery_key')!, meta.rowCount);
    expect(hint?.severity).toBe('warn');
    expect(hint?.suggestedType).toBe('id');

    // Batch APPLY_DATASET_SETUP converts mystery_key to 'id' and excludes an extra column from auto-dashboard
    const runtime = new DataEngineRuntime();
    runtime.handleRequest({ type: 'SYNC_STATE', datasets: [meta], tables: [table] });
    const applied = runtime.handleRequest({
      type: 'APPLY_DATASET_SETUP',
      datasetId: meta.id,
      changes: [
        {
          columnId: 'mystery_key',
          label: 'Mystery Key',
          overrideType: 'id',
          defaultAggregation: 'count_distinct',
        },
        {
          columnId: 'no',
          excludeFromAutoDashboard: true,
        },
      ],
    }) as { meta: typeof meta; table: typeof table };

    const updatedKey = applied.meta.columns.find((c) => c.id === 'mystery_key')!;
    expect(updatedKey.overrideType).toBe('id');
    expect(updatedKey.role).toBe('key');
    expect(updatedKey.defaultAggregation).toBe('count_distinct');
    expect(typeof applied.table.columns['mystery_key'][0]).toBe('string');

    // Verify auto-dashboard never sums mystery_key as a KPI measure
    const plan = generateAutoDashboard({
      datasets: [applied.meta],
      relationships: [],
      primaryDatasetId: applied.meta.id,
    });
    const kpiMetrics = plan.widgets
      .filter((w) => w.type === 'kpi')
      .flatMap((w) => w.query.metrics.map((m) => ({ col: m.columnId, agg: m.agg })));
    expect(kpiMetrics.some((m) => m.col === 'mystery_key' && m.agg === 'sum')).toBe(false);
    expect(kpiMetrics.some((m) => m.col === 'sales_amount' && m.agg === 'sum')).toBe(true);
  });

  it('splits charts by a 2nd linked dimension (Color By), emits status subtype on tables, and generates deterministic Auto-Insights', () => {
    const sample = createEcommerceSampleWorkspace();
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));

    // 1. Cross-dataset 2nd-dim breakdown: Orders.revenue grouped by Order Date (month) split by Customers.segment (ordinal)
    const stackedWidget: WidgetConfig = {
      id: 'w_stacked',
      type: 'bar',
      title: 'Monthly Revenue by Segment',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 8, h: 6 },
      query: {
        dimension: { datasetId: 'ds_orders', columnId: 'order_date', dateGranularity: 'month' },
        breakdown: { datasetId: 'ds_customers', columnId: 'segment' },
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum' }],
      },
      style: { variant: 'stacked', showLegend: true },
    };

    const stackedRes = executeWidgetQuery({
      widget: stackedWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;

    expect(stackedRes.categories.length).toBeGreaterThan(6);
    // Natural ordinal order preserved on breakdown series
    expect(stackedRes.series.map((s) => s.name)).toEqual(['SMB', 'Mid-Market', 'Enterprise']);
    expect(stackedRes.series.every((s) => s.values.length === stackedRes.categories.length)).toBe(true);

    // 2. Auto-Insights strip returns quantified plain-English insights
    const insights = generateAutoInsights({
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
      primaryDatasetId: 'ds_orders',
    });

    expect(insights.length).toBeGreaterThanOrEqual(3);
    expect(insights.some((i) => i.kind === 'peak')).toBe(true);
    expect(insights.some((i) => i.kind === 'top_driver')).toBe(true);
    expect(insights.some((i) => i.kind === 'status')).toBe(true);

    // 3. Table query includes category subtype for semantic status pill rendering
    const tableWidget: WidgetConfig = {
      id: 'w_tbl',
      type: 'table',
      title: 'Orders Table',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 12, h: 6 },
      query: { metrics: [], tableColumns: ['order_id', 'status', 'revenue'] },
      style: {},
    };
    const tblRes = executeWidgetQuery({
      widget: tableWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    });
    expect(tblRes.kind).toBe('table');
    if (tblRes.kind === 'table') {
      expect(tblRes.columns.find((c) => c.id === 'status')?.subtype).toBe('status');
    }
  });

  it('supports id-ID/DMY locale formatting, Pivot Table cross-tab matrices, Append, Dedup, and Fill Nulls', () => {
    // 1. Indonesian locale (Rp jt/rb) + European/ID numeric parsing + DMY date parsing
    setFormattingLocale('id-ID', 'DMY');
    try {
      expect(parseNumericValue('Rp 1.250.000')).toBe(1250000);
      expect(parseNumericValue('1.234,56')).toBeCloseTo(1234.56, 2);
      expect(parseDateISO('03/08/2026')).toBe('2026-08-03');
      expect(formatValue(1_250_000, 'currency', { currency: 'IDR', compact: true }, true)).toBe('Rp 1,25 jt');
    } finally {
      setFormattingLocale('en-US', 'MDY');
    }

    // 2. Pivot Table matrix: Customers.region x Customers.segment
    const sample = createEcommerceSampleWorkspace();
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));

    const pivotWidget: WidgetConfig = {
      id: 'w_pivot',
      type: 'pivot',
      title: 'Revenue Pivot',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 12, h: 6 },
      query: {
        dimension: { datasetId: 'ds_customers', columnId: 'region' },
        breakdown: { datasetId: 'ds_customers', columnId: 'segment' },
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum' }],
      },
      style: {},
    };
    const pivotRes = executeWidgetQuery({
      widget: pivotWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as PivotQueryResult;

    expect(pivotRes.kind).toBe('pivot');
    expect(pivotRes.colKeys).toEqual(['SMB', 'Mid-Market', 'Enterprise']);
    expect(pivotRes.rows.length).toBe(4);
    const sumRowTotals = pivotRes.rows.reduce((s, r) => s + (r.rowTotal ?? 0), 0);
    expect(sumRowTotals).toBeCloseTo(pivotRes.grandTotal ?? 0, 2);

    // 3. Append, Deduplicate & Fill Nulls via DataEngineRuntime
    const janCsv = 'id,region,amount\n1,North,100\n2,,200\n1,North,100';
    const jan = parseFileBuffer({
      fileName: 'jan.csv',
      buffer: new TextEncoder().encode(janCsv).buffer,
      datasetId: 'ds_m',
    });
    const runtime = new DataEngineRuntime();
    runtime.handleRequest({ type: 'SYNC_STATE', datasets: [jan.meta], tables: [jan.table] });

    const dedup = runtime.handleRequest({
      type: 'DEDUPLICATE_DATASET',
      datasetId: 'ds_m',
    }) as { meta: { rowCount: number }; removedCount: number };
    expect(dedup.removedCount).toBe(1);
    expect(dedup.meta.rowCount).toBe(2);

    const filled = runtime.handleRequest({
      type: 'FILL_NULLS',
      datasetId: 'ds_m',
      columnId: 'region',
      fillValue: 'Unknown',
    }) as { filledCount: number; normalized: unknown[] };
    expect(filled.filledCount).toBe(1);
    expect(filled.normalized).toEqual(['North', 'Unknown']);

    const febCsv = 'id,region,amount\n3,South,300\n4,East,400';
    const appended = runtime.handleRequest({
      type: 'APPEND_DATASET_FILE',
      datasetId: 'ds_m',
      fileName: 'feb.csv',
      buffer: new TextEncoder().encode(febCsv).buffer,
    }) as { meta: { rowCount: number }; addedRows: number };
    expect(appended.addedRows).toBe(2);
    expect(appended.meta.rowCount).toBe(4);
  });

  it('executes Scatter, Combo, and Text widgets and generates a self-contained offline HTML report', () => {
    const sample = createEcommerceSampleWorkspace();
    const tablesMap = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const datasetsMap = new Map(sample.project.datasets.map((d) => [d.id, d]));

    // 1. Grouped Scatter: Quantity vs Profit grouped by Products.product_name, colored by Products.category
    const scatterWidget: WidgetConfig = {
      id: 'w_scat',
      type: 'scatter',
      title: 'Quantity vs Profit',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_products', columnId: 'product_name' },
        breakdown: { datasetId: 'ds_products', columnId: 'category' },
        metrics: [
          { id: 'mx', datasetId: 'ds_orders', columnId: 'quantity', agg: 'sum', label: 'Quantity' },
          { id: 'my', datasetId: 'ds_orders', columnId: 'calc_profit', agg: 'sum', label: 'Profit' },
        ],
      },
      style: {},
    };
    const scatRes = executeWidgetQuery({
      widget: scatterWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    }) as ScatterQueryResult;

    expect(scatRes.kind).toBe('scatter');
    expect(scatRes.series.length).toBeGreaterThanOrEqual(3);
    expect(scatRes.series.flatMap((s) => s.points).length).toBe(20);

    // 2. Standalone HTML report snapshot (zero external CDNs/scripts)
    const insights = generateAutoInsights({
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
      primaryDatasetId: 'ds_orders',
    });
    const kpiWidget = sample.project.widgets.find((w) => w.type === 'kpi')!;
    const kpiRes = executeWidgetQuery({
      widget: kpiWidget,
      datasets: datasetsMap,
      tables: tablesMap,
      relationships: sample.project.relationships,
      filters: [],
    });

    const html = buildStandaloneHtmlReport({
      project: sample.project,
      pageName: 'Overview',
      insights,
      widgets: [
        { widget: kpiWidget, result: kpiRes },
        { widget: scatterWidget, result: scatRes },
      ],
    });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Global Commerce Analytics');
    expect(html).toContain('class="chart-svg"');
    expect(html).not.toContain('<script src=');
  });

  it('hardens CSV formula injection & JSON prototype keys and caches 100k-row queries via LRU + mask DAG cache', () => {
    // 1. JSON prototype-pollution stripping
    const nastyJson = '[{"id":"1","name":"=CMD(\'calc\')","__proto__":{"polluted":true},"amount":-42.5}]';
    const parsedJson = parseFileBuffer({
      fileName: 'unsafe.json',
      buffer: new TextEncoder().encode(nastyJson).buffer,
      datasetId: 'ds_sec',
    });
    expect(parsedJson.meta.columns.some((c) => c.name.includes('__proto__'))).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // 2. CSV formula-injection neutralization (genuine negative number stays untouched!)
    const csvOut = exportFilteredCsv({
      datasetId: 'ds_sec',
      datasets: new Map([[parsedJson.meta.id, parsedJson.meta]]),
      tables: new Map([[parsedJson.meta.id, parsedJson.table]]),
      relationships: [],
      filters: [],
    });
    expect(csvOut.csv).toContain("'=CMD('calc')");
    expect(csvOut.csv).toContain('-42.5');
    expect(csvOut.csv).not.toContain("'-42.5");

    // 3. 100,000-row query latency + memoized mask & LRU query cache hit + invalidation on mutation
    const N = 100_000;
    const regions = ['North', 'South', 'East', 'West'];
    const regCol = new Array<string>(N);
    const revCol = new Array<number>(N);
    for (let i = 0; i < N; i++) {
      regCol[i] = regions[i & 3];
      revCol[i] = (i % 50) + 10;
    }
    const bigMeta = {
      id: 'ds_100k',
      name: 'BigOrders',
      sourceType: 'sample' as const,
      rowCount: N,
      createdAt: Date.now(),
      columns: [
        {
          id: 'region',
          name: 'region',
          label: 'Region',
          detectedType: 'category' as const,
          role: 'dimension' as const,
          defaultAggregation: 'count' as const,
          stats: { nonNullCount: N, nullCount: 0, uniqueCount: 4, sampleValues: regions },
        },
        {
          id: 'revenue',
          name: 'revenue',
          label: 'Revenue',
          detectedType: 'currency' as const,
          role: 'measure' as const,
          defaultAggregation: 'sum' as const,
          stats: { nonNullCount: N, nullCount: 0, uniqueCount: 50, min: 10, max: 59, sampleValues: [10, 20] },
        },
      ],
    };
    const bigTable = {
      datasetId: 'ds_100k',
      rowCount: N,
      columns: { region: regCol, revenue: revCol },
    };

    const runtime = new DataEngineRuntime();
    runtime.handleRequest({ type: 'SYNC_STATE', datasets: [bigMeta], tables: [bigTable] });

    const barWidget: WidgetConfig = {
      id: 'w_big_bar',
      type: 'bar',
      title: '100k Revenue by Region',
      datasetId: 'ds_100k',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_100k', columnId: 'region' },
        metrics: [{ id: 'm1', datasetId: 'ds_100k', columnId: 'revenue', agg: 'sum' }],
      },
      style: {},
    };

    const t0 = performance.now();
    const res1 = runtime.handleRequest({
      type: 'RUN_WIDGET_QUERY',
      widget: barWidget,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    const coldMs = performance.now() - t0;

    const t1 = performance.now();
    const res2 = runtime.handleRequest({
      type: 'RUN_WIDGET_QUERY',
      widget: barWidget,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    const warmMs = performance.now() - t1;

    expect(res1.rowCount).toBe(N);
    expect(res2.categories).toEqual(res1.categories);
    expect(coldMs).toBeLessThan(1500);
    expect(warmMs).toBeLessThan(5);
    expect(runtime.getCacheStats().hits).toBe(1);
    expect(runtime.getCacheStats().misses).toBe(1);
    expect(runtime.getCacheStats().maskEntries).toBe(1);

    // Mutating dataset invalidates LRU & mask caches
    runtime.handleRequest({ type: 'REMOVE_DATASET', datasetId: 'ds_100k' });
    expect(runtime.getCacheStats().queryEntries).toBe(0);
    expect(runtime.getCacheStats().maskEntries).toBe(0);
  });

  it('decodes Indonesia 38-prov & World 110m TopoJSON, detects KODE_PROV collisions, resolves aliases, and executes map queries', () => {
    // 1. Indonesia 38-province TopoJSON verification
    const indoDecoded = decodeTopologyOrGeoJson(indonesiaTopo, 'indonesia-38-prov-topo');
    expect(indoDecoded.geoJson.features.length).toBe(38);
    expect(indoDecoded.availableProperties).toContain('PROVINSI');
    expect(indoDecoded.availableProperties).toContain('KODE_PROV');
    expect(indoDecoded.availableProperties).toContain('id');

    const indoIndexed = indexParsedGeoData(indoDecoded.geoJson, indoDecoded.availableProperties, false);
    expect(indoIndexed.duplicateKeysByProperty['PROVINSI']).toEqual([]);
    expect(indoIndexed.duplicateKeysByProperty['id']).toEqual([]);
    expect(indoIndexed.duplicateKeysByProperty['KODE_PROV'].sort()).toEqual(['91', '92']);

    // Indonesian alias matching
    const provKeys = indoIndexed.featureKeysByProperty['PROVINSI'];
    expect(resolveRegionMatchKey('Jogja', provKeys, 'indonesia_38_prov', 'PROVINSI')).toBe(
      'Daerah Istimewa Yogyakarta'
    );
    expect(resolveRegionMatchKey('Jabar', provKeys, 'indonesia_38_prov', 'PROVINSI')).toBe(
      'Jawa Barat'
    );
    expect(resolveRegionMatchKey('Jakarta', provKeys, 'indonesia_38_prov', 'PROVINSI')).toBe(
      'DKI Jakarta'
    );

    // 2. World 110m TopoJSON verification (visionscarto-world-atlas)
    const worldDecoded = decodeTopologyOrGeoJson(worldTopo, 'countries');
    expect(worldDecoded.geoJson.features.length).toBe(177);
    expect(worldDecoded.availableProperties).toContain('a3');
    expect(worldDecoded.availableProperties).toContain('name');
    const worldIndexed = indexParsedGeoData(worldDecoded.geoJson, worldDecoded.availableProperties, true);
    expect(worldIndexed.geoJson.features.length).toBe(177);
    // Antimeridian rings (Fiji & Russia) must be cleanly split with zero >180° longitude jumps
    for (const code of ['FJI', 'RUS']) {
      const feat = worldIndexed.geoJson.features.find((f) => f.properties?.a3 === code)!;
      expect(feat).toBeDefined();
      const polys =
        feat.geometry.type === 'Polygon'
          ? [feat.geometry.coordinates]
          : feat.geometry.type === 'MultiPolygon'
            ? feat.geometry.coordinates
            : [];
      for (const poly of polys) {
        for (const ring of poly) {
          for (let i = 1; i < ring.length; i++) {
            expect(Math.abs(ring[i][0] - ring[i - 1][0])).toBeLessThanOrEqual(180);
          }
        }
      }
    }
    expect(resolveRegionMatchKey('ID', worldIndexed.featureKeysByProperty['a3'], 'world_110m', 'a3')).toBe('IDN');
    expect(resolveRegionMatchKey('US', worldIndexed.featureKeysByProperty['a3'], 'world_110m', 'a3')).toBe('USA');
    expect(resolveRegionMatchKey('UK', worldIndexed.featureKeysByProperty['name'], 'world_110m', 'name')).toBe('United Kingdom');

    // 3. Coordinate parser & validation
    expect(parseCoordPair('-6.2088, 106.8456')).toEqual({
      status: 'ok',
      lat: -6.2088,
      lon: 106.8456,
    });
    expect(parseCoordPair('106.8456, -6.2088', true)).toEqual({
      status: 'ok',
      lat: -6.2088,
      lon: 106.8456,
    });
    expect(parseCoordPair('-6,2088; 106,8456')).toEqual({
      status: 'ok',
      lat: -6.2088,
      lon: 106.8456,
    });
    expect(validateLatLon(0, 0, false)).toBe('null_island');
    expect(validateLatLon(0, 0, true)).toBe('ok');
    expect(validateLatLon(95, 106, false)).toBe('out_of_range');
    expect(computeQuantileBreaks([10, 20, 30, 40, 50, 60], 3)).toHaveLength(2);

    // 4. Map query execution (hybrid choropleth + grouped bubbles + hygiene counts)
    const csv = [
      'branch,provinsi,lat,lon,segment,revenue',
      'JKT-1,Jakarta,-6.20,106.84,Enterprise,100',
      'JKT-1,Jakarta,-6.22,106.86,Enterprise,50',
      'BDG-1,Jabar,-6.91,107.61,SMB,80',
      'ZERO,Bali,0,0,SMB,40',
      'BAD,Jogja,120,107,SMB,30',
      'NULLC,Bali,,,SMB,20',
    ].join('\n');
    const parsed = parseFileBuffer({
      fileName: 'branches.csv',
      buffer: new TextEncoder().encode(csv).buffer,
      datasetId: 'ds_br',
    });

    const mapWidget: WidgetConfig = {
      id: 'w_map_1',
      type: 'map',
      title: 'Indonesia Branch Map',
      datasetId: 'ds_br',
      layout: { x: 0, y: 0, w: 12, h: 7 },
      query: {
        metrics: [{ id: 'm_rev', datasetId: 'ds_br', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        map: {
          mode: 'hybrid',
          coordFormat: 'separate',
          boundaryPack: 'indonesia_38_prov',
          matchProperty: 'PROVINSI',
          regionColumn: { datasetId: 'ds_br', columnId: 'provinsi' },
          latColumn: { datasetId: 'ds_br', columnId: 'lat' },
          lonColumn: { datasetId: 'ds_br', columnId: 'lon' },
          groupByKey: { datasetId: 'ds_br', columnId: 'branch' },
          labelColumn: { datasetId: 'ds_br', columnId: 'branch' },
          colorByDimension: { datasetId: 'ds_br', columnId: 'segment' },
        },
      },
      style: {},
    };

    const res = executeWidgetQuery({
      widget: mapWidget,
      datasets: new Map([[parsed.meta.id, parsed.meta]]),
      tables: new Map([[parsed.table.datasetId, parsed.table]]),
      relationships: [],
      filters: [],
    }) as MapQueryResult;

    expect(res.kind).toBe('map');
    expect(res.points).toHaveLength(2); // JKT-1 grouped + BDG-1
    const jkt = res.points.find((p) => p.key === 'JKT-1')!;
    expect(jkt.value).toBe(150);
    expect(jkt.count).toBe(2);
    expect(jkt.lat).toBeCloseTo(-6.21, 3);
    expect(jkt.lon).toBeCloseTo(106.85, 3);
    expect(jkt.colorCategory).toBe('Enterprise');
    expect(res.skippedNullIslandCount).toBe(1);
    expect(res.skippedInvalidCount).toBe(1);
    expect(res.skippedNullCount).toBe(1);
    expect(res.regions.find((r) => r.rawKey === 'Jakarta')?.value).toBe(150);
    expect(res.categories).toEqual([
      { value: 'SMB', count: 4 },
      { value: 'Enterprise', count: 2 },
    ]);

    // Offline HTML export handles map cleanly without crashing
    const html = buildStandaloneHtmlReport({
      project: {
        id: 'p1',
        name: 'Geo',
        datasets: [parsed.meta],
        relationships: [],
        filters: [],
        widgets: [mapWidget],
        createdAt: 0,
        updatedAt: 0,
      },
      pageName: 'Overview',
      insights: [],
      widgets: [{ widget: mapWidget, result: res }],
    });
    expect(html).toContain('Indonesia Branch Map');
    expect(html).toContain('3 skipped');

    // 5. Verify sample workspace ships with geo columns + 0 unmatched countries on World 110m
    const sample = createEcommerceSampleWorkspace();
    expect(sample.project.pages?.map((p) => p.name)).toEqual(['Overview', 'Geo Maps']);
    const sampleMap = sample.project.widgets.find((w) => w.type === 'map')!;
    expect(sampleMap).toBeDefined();
    const sRes = executeWidgetQuery({
      widget: sampleMap,
      datasets: new Map(sample.project.datasets.map((d) => [d.id, d])),
      tables: new Map(sample.tables.map((t) => [t.datasetId, t])),
      relationships: sample.project.relationships,
      filters: [],
    }) as MapQueryResult;
    expect(sRes.points.length).toBeGreaterThanOrEqual(15);
    expect(sRes.regions.length).toBeGreaterThanOrEqual(15);
    const a3Keys = worldIndexed.featureKeysByProperty['a3'];
    const unmatchedSampleCountries = sRes.regions.filter(
      (r) => !resolveRegionMatchKey(r.rawKey, a3Keys, 'world_110m', 'a3')
    );
    expect(unmatchedSampleCountries).toEqual([]);
  });

  it('computes cumulative totals, moving averages, prev-period & filtered YoY overlays, and evaluates compiled formulas at 100k rows', () => {
    const sample = createEcommerceSampleWorkspace();
    const datasets = new Map(sample.project.datasets.map((d) => [d.id, d]));
    const tables = new Map(sample.tables.map((t) => [t.datasetId, t]));

    // 1. Base monthly series (unfiltered: 18 months Jan 2025 - Jun 2026)
    const baseWidget: WidgetConfig = {
      id: 'w_ts',
      type: 'line',
      title: 'Monthly Revenue',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 8, h: 6 },
      query: {
        dimension: { datasetId: 'ds_orders', columnId: 'order_date', dateGranularity: 'month' },
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        sortBy: { field: 'dimension', direction: 'asc' },
      },
      style: {},
    };
    const baseRes = executeWidgetQuery({
      widget: baseWidget,
      datasets,
      tables,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;

    const idx202503 = baseRes.categories.indexOf('2025-03');
    const idx202603 = baseRes.categories.indexOf('2026-03');
    expect(idx202503).toBeGreaterThanOrEqual(0);
    expect(idx202603).toBeGreaterThanOrEqual(0);
    const mar2025Val = baseRes.series[0].values[idx202503]!;
    const mar2026Val = baseRes.series[0].values[idx202603]!;

    // 2. Cumulative + 3-pt Moving Average + Previous Period
    const overlayWidget: WidgetConfig = {
      ...baseWidget,
      query: {
        ...baseWidget.query,
        cumulative: true,
        movingAverageWindow: 3,
        comparisonMode: 'previous_period',
      },
    };
    const ovRes = executeWidgetQuery({
      widget: overlayWidget,
      datasets,
      tables,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;
    expect(ovRes.series).toHaveLength(3);
    expect(ovRes.series[0].name).toContain('Cumul.');
    expect(ovRes.series[0].values[1]!).toBeCloseTo(
      (baseRes.series[0].values[0] ?? 0) + (baseRes.series[0].values[1] ?? 0),
      4
    );
    const maSeries = ovRes.series.find((s) => s.overlayKind === 'ma')!;
    expect(maSeries.values[2]!).toBeCloseTo(
      (ovRes.series[0].values[0]! + ovRes.series[0].values[1]! + ovRes.series[0].values[2]!) / 3,
      4
    );
    const prevSeries = ovRes.series.find((s) => s.overlayKind === 'comparison')!;
    expect(prevSeries.values[0]).toBeNull();
    expect(prevSeries.values[1]).toBe(ovRes.series[0].values[0]);

    // 3. YoY with active 2026 date_range filter still resolves 2025-03 from non-date-filtered rows!
    const yoyWidget: WidgetConfig = {
      ...baseWidget,
      query: { ...baseWidget.query, comparisonMode: 'yoy' },
    };
    const yoyRes = executeWidgetQuery({
      widget: yoyWidget,
      datasets,
      tables,
      relationships: sample.project.relationships,
      filters: [
        {
          id: 'flt_2026',
          datasetId: 'ds_orders',
          columnId: 'order_date',
          type: 'date_range',
          value: { start: '2026-01-01', end: '2026-06-30' },
        },
      ],
    }) as ChartQueryResult;
    const filteredMarIdx = yoyRes.categories.indexOf('2026-03');
    expect(filteredMarIdx).toBeGreaterThanOrEqual(0);
    expect(yoyRes.series[0].values[filteredMarIdx]).toBeCloseTo(mar2026Val, 4);
    const yoyComp = yoyRes.series.find((s) => s.overlayKind === 'comparison')!;
    expect(yoyComp.values[filteredMarIdx]).toBeCloseTo(mar2025Val, 4);

    // 4. Compiled formula closures at 100k rows
    const N = 100_000;
    const rev = new Array<number>(N);
    const cost = new Array<number>(N);
    for (let i = 0; i < N; i++) {
      rev[i] = 100 + (i % 50);
      cost[i] = 40 + (i % 20);
    }
    const cols = [
      { id: 'rev', name: 'rev', label: 'Revenue', detectedType: 'number' as const, role: 'measure' as const, defaultAggregation: 'sum' as const, stats: { nonNullCount: N, nullCount: 0, uniqueCount: 50, sampleValues: [100] } },
      { id: 'cost', name: 'cost', label: 'Cost', detectedType: 'number' as const, role: 'measure' as const, defaultAggregation: 'sum' as const, stats: { nonNullCount: N, nullCount: 0, uniqueCount: 20, sampleValues: [40] } },
    ];
    const tbl = { datasetId: 'ds_f', rowCount: N, columns: { rev, cost } };
    const t0 = performance.now();
    const out = evaluateFormulaColumn('SAFE_DIV([Revenue] - [Cost], [Revenue])', cols, tbl);
    const elapsed = performance.now() - t0;
    expect(out.length).toBe(N);
    expect(out[0]).toBeCloseTo(0.6, 6);
    expect(elapsed).toBeLessThan(1000);
  });

  it('handles Point-in-Time Rosters, Periodic Snapshots, linked KPI trend dates, and Data Wrangling procedures', () => {
    // 1. Indonesian HR Employee Roster with sparse TMT date & raw "-" placeholders preserved on import
    const rosterRows = [
      'nip,nama,usia_th,mkerja_th,tmt_jf_keterampilan,region_homebase,unit_kerja,status',
      '199001012015011001,  budi santoso  ,36,11,2020-10-01,Jawa,Jawa - Jakarta,Aktif',
      '198805122014021002,siti aminah,38,12,,Jawa,Jawa - Bandung,Aktif',
      '199203152018032003,andi wijaya,34,8,,Sumatera,Sumatera - Medan,Aktif',
      '198507202010011004,dewi lestari,41,16,,-,Kalimantan - Balikpapan,Cuti',
      '199509082020042005,rizky pratama,31,6,,Jawa,Jawa - Surabaya,Aktif',
      '199111222016051006,rina hartati,35,10,2025-12-01,Sumatera,Sumatera - Padang,Aktif',
      '198702142012011007,agus salim,39,14,,Sulawesi,Sulawesi - Makassar,Aktif',
      '199406302019022008,putri melati,32,7,,-,Papua - Jayapura,Aktif',
      '198908172013031009,hendra gunawan,37,13,,Jawa,Jawa - Semarang,Aktif',
      '199304052017062010,maya sari,33,9,,Jawa,Jawa - Yogyakarta,Cuti',
    ].join('\n');

    const roster = parseFileBuffer({
      fileName: 'pegawai_tw1_2026.csv',
      buffer: new TextEncoder().encode(rosterRows).buffer,
      datasetId: 'ds_roster',
    });

    // Archetype, AVG defaults, Date Subtype & raw "-" untouched on ingest
    expect(roster.meta.datasetKind).toBe('roster');
    const colMap = new Map(roster.meta.columns.map((c) => [c.name, c]));
    expect(colMap.get('nip')?.detectedType).toBe('id');
    expect(colMap.get('usia_th')?.defaultAggregation).toBe('avg');
    expect(colMap.get('mkerja_th')?.defaultAggregation).toBe('avg');
    expect(colMap.get('tmt_jf_keterampilan')?.stats.dateSubtype).toBe('lifecycle_date');
    expect(roster.table.columns['region_homebase']).toContain('-');

    // Mode-aware Auto-Dashboard for Roster: Clean Stat KPIs (NO trend drops!), NO duplicate count card, NO "Over Time" chart, NO sparse TMT filter
    const rosterPlan = generateAutoDashboard({
      datasets: [roster.meta],
      relationships: [],
      primaryDatasetId: 'ds_roster',
    });
    const rosterKpis = rosterPlan.widgets.filter((w) => w.type === 'kpi');
    expect(rosterKpis.length).toBeGreaterThanOrEqual(3);
    for (const kpi of rosterKpis) {
      expect(kpi.query.kpiTrendMode).toBe('none');
      expect(kpi.query.sparklineDate).toBeUndefined();
      expect(kpi.query.sparklineDateColumnId).toBeUndefined();
    }
    expect(rosterKpis.some((w) => w.query.metrics[0]?.columnId === 'usia_th' && w.query.metrics[0]?.agg === 'avg')).toBe(true);
    expect(rosterPlan.widgets.some((w) => w.title.includes('Over Time'))).toBe(false);
    expect(rosterPlan.filters.some((f) => f.columnId === 'tmt_jf_keterampilan')).toBe(false);

    // Executing a roster KPI returns NO bogus deltaPct & NO sparkline
    const rosterDatasets = new Map([[roster.meta.id, roster.meta]]);
    const rosterTables = new Map([[roster.table.datasetId, roster.table]]);
    const headcountRes = executeWidgetQuery({
      widget: rosterKpis[0],
      datasets: rosterDatasets,
      tables: rosterTables,
      relationships: [],
      filters: [],
    }) as KpiQueryResult;
    expect(headcountRes.value).toBe(10);
    expect(headcountRes.deltaPct).toBeNull();
    expect(headcountRes.sparkline).toBeUndefined();

    // Roster Auto-Insights: zero fake trend drops, count-based top group + AVG Usia + sparse TMT completeness warning
    const rosterInsights = generateAutoInsights({
      datasets: rosterDatasets,
      tables: rosterTables,
      relationships: [],
      filters: [],
      primaryDatasetId: 'ds_roster',
    });
    expect(rosterInsights.some((i) => i.id === 'ins_trend' || i.id === 'ins_peak')).toBe(false);
    expect(rosterInsights.some((i) => i.id === 'ins_roster_avg')).toBe(true);
    expect(rosterInsights.some((i) => i.id === 'ins_sparse')).toBe(true);

    // 2. Periodic Snapshot Dataset & Latest Snapshot KPI Mode (does NOT sum across snapshots!)
    const snapCsv = [
      'snapshot_date,region,headcount',
      '2025-10-01,Jawa,100',
      '2025-10-01,Sumatera,50',
      '2026-01-01,Jawa,120',
      '2026-01-01,Sumatera,60',
    ].join('\n');
    const snap = parseFileBuffer({
      fileName: 'headcount_snapshots.csv',
      buffer: new TextEncoder().encode(snapCsv).buffer,
      datasetId: 'ds_snap',
    });
    expect(snap.meta.columns.find((c) => c.name === 'snapshot_date')?.stats.dateSubtype).toBe('snapshot_date');
    expect(snap.meta.datasetKind).toBe('snapshot');

    const snapPlan = generateAutoDashboard({
      datasets: [snap.meta],
      relationships: [],
      primaryDatasetId: 'ds_snap',
    });
    const snapKpi = snapPlan.widgets.find((w) => w.type === 'kpi' && w.query.metrics[0]?.columnId === 'headcount')!;
    expect(snapKpi.query.kpiTrendMode).toBe('latest_snapshot');
    const snapRes = executeWidgetQuery({
      widget: snapKpi,
      datasets: new Map([[snap.meta.id, snap.meta]]),
      tables: new Map([[snap.table.datasetId, snap.table]]),
      relationships: [],
      filters: [],
    }) as KpiQueryResult;
    // Latest snapshot (2026-01) is 120+60 = 180, NOT 330! Delta vs 150 is +20%!
    expect(snapRes.value).toBe(180);
    expect(snapRes.deltaPct).toBeCloseTo(20, 2);
    expect(snapRes.snapshotPeriodLabel).toBe('2026-01');

    // 3. Linked-table KPI Trend Date via relationship
    const sample = createEcommerceSampleWorkspace();
    const sDatasets = new Map(sample.project.datasets.map((d) => [d.id, d]));
    const sTables = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const linkedDateKpi: WidgetConfig = {
      id: 'w_kpi_linked_date',
      type: 'kpi',
      title: 'Revenue by Customer Signup Trend',
      datasetId: 'ds_orders',
      layout: { x: 0, y: 0, w: 3, h: 3 },
      query: {
        metrics: [{ id: 'm1', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        kpiTrendMode: 'period_trend',
        sparklineDate: { datasetId: 'ds_customers', columnId: 'signup_date' },
        sparklineGranularity: 'quarter',
        kpiComparisonBasis: 'vs_avg',
      },
      style: {},
    };
    const linkedKpiRes = executeWidgetQuery({
      widget: linkedDateKpi,
      datasets: sDatasets,
      tables: sTables,
      relationships: sample.project.relationships,
      filters: [],
    }) as KpiQueryResult;
    expect(linkedKpiRes.sparkline && linkedKpiRes.sparkline.length >= 2).toBe(true);
    expect(linkedKpiRes.deltaLabel).toContain('avg');
    expect(linkedKpiRes.dateCoveragePct).toBe(100);

    // 4. Data Wrangling Procedures: Replace "-" -> null, Split Column, Filter Rows, Standardize Text
    const replaceOp = {
      kind: 'replace_values' as const,
      columnId: 'region_homebase',
      findValues: ['-'],
      replaceWith: null,
      matchMode: 'exact' as const,
    };
    const prevReplace = previewWrangleOperation(roster.meta, roster.table, replaceOp);
    expect(prevReplace.affectedCount).toBe(2);
    const afterReplace = applyWrangleOperation(roster.meta, roster.table, replaceOp);
    expect(afterReplace.affectedCount).toBe(2);
    expect(afterReplace.table.columns['region_homebase'].filter((v) => v === null)).toHaveLength(2);
    expect(afterReplace.table.columns['region_homebase']).not.toContain('-');

    const afterSplit = applyWrangleOperation(afterReplace.meta, afterReplace.table, {
      kind: 'split_column',
      columnId: 'unit_kerja',
      delimiter: '-',
      leftLabel: 'Kanwil',
      rightLabel: 'Kota',
    });
    const kotaCol = afterSplit.meta.columns.find((c) => c.label === 'Kota')!;
    expect(kotaCol).toBeDefined();
    expect(afterSplit.table.columns[kotaCol.id][0]).toBe('Jakarta');

    const afterStd = applyWrangleOperation(afterSplit.meta, afterSplit.table, {
      kind: 'standardize_text',
      columnId: 'nama',
      trim: true,
      casing: 'title',
    });
    expect(afterStd.table.columns['nama'][0]).toBe('Budi Santoso');

    const afterFilter = applyWrangleOperation(afterStd.meta, afterStd.table, {
      kind: 'filter_rows',
      columnId: 'region_homebase',
      condition: 'is_empty',
      action: 'drop',
    });
    expect(afterFilter.meta.rowCount).toBe(8);
    expect(afterFilter.affectedCount).toBe(2);
  });

  it('supports numeric auto-binning histograms, quick table calcs (% of total/row/col & rank), and cascading filter options', () => {
    // 1. Numeric fixed & auto binning with numerical (non-lexicographical) sort order
    const numCsv = [
      'score,region,group',
      '6,Jawa,A',
      '12,Jawa,A',
      '14,Sumatera,B',
      '95,Jawa,A',
      '105,Sumatera,B',
    ].join('\n');
    const parsedNum = parseFileBuffer({
      fileName: 'scores.csv',
      buffer: new TextEncoder().encode(numCsv).buffer,
      datasetId: 'ds_scores',
    });
    const numDatasets = new Map([[parsedNum.meta.id, parsedNum.meta]]);
    const numTables = new Map([[parsedNum.table.datasetId, parsedNum.table]]);

    const histWidget: WidgetConfig = {
      id: 'w_hist',
      type: 'bar',
      title: 'Score Histogram',
      datasetId: 'ds_scores',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: {
          datasetId: 'ds_scores',
          columnId: 'score',
          binning: { enabled: true, mode: 'fixed', binSize: 10 },
        },
        metrics: [{ id: 'm_cnt', datasetId: 'ds_scores', columnId: 'score', agg: 'count', label: 'Count' }],
      },
      style: {},
    };
    const histRes = executeWidgetQuery({
      widget: histWidget,
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(histRes.isBinned).toBe(true);
    // "0 – 10" must sort before "10 – 20" and "90 – 100" before "100 – 110" (numeric, not string!)
    expect(histRes.categories[0]).toBe('0 – 10');
    expect(histRes.categories[1]).toBe('10 – 20');
    expect(histRes.categories[histRes.categories.length - 1]).toBe('100 – 110');
    expect(histRes.series[0].values[0]).toBe(1);
    expect(histRes.series[0].values[1]).toBe(2);

    // Auto bins mode produces clean non-empty bins summing to 5 rows
    const autoHistRes = executeWidgetQuery({
      widget: {
        ...histWidget,
        query: {
          ...histWidget.query,
          dimension: {
            datasetId: 'ds_scores',
            columnId: 'score',
            binning: { enabled: true, mode: 'auto', maxBins: 5 },
          },
        },
      },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(autoHistRes.isBinned).toBe(true);
    const totalCount = autoHistRes.series[0].values.reduce<number>((s, v) => s + (v ?? 0), 0);
    expect(totalCount).toBe(5);

    // 2. Quick Table Calcs on Bar & Breakdown Charts
    const barBase: WidgetConfig = {
      id: 'w_tc_bar',
      type: 'bar',
      title: 'By Region',
      datasetId: 'ds_scores',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_scores', columnId: 'region' },
        metrics: [{ id: 'm_sum', datasetId: 'ds_scores', columnId: 'score', agg: 'sum', label: 'Score' }],
        tableCalc: 'pct_of_total',
      },
      style: {},
    };
    const pctRes = executeWidgetQuery({
      widget: barBase,
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(pctRes.tableCalc).toBe('pct_of_total');
    expect(pctRes.series[0].semanticType).toBe('percentage');
    const pctSum = pctRes.series[0].values.reduce<number>((s, v) => s + (v ?? 0), 0);
    expect(pctSum).toBeCloseTo(1, 5);

    const rankRes = executeWidgetQuery({
      widget: { ...barBase, query: { ...barBase.query, tableCalc: 'rank_desc' } },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(rankRes.tableCalc).toBe('rank_desc');
    expect(rankRes.categories).toEqual(['Sumatera', 'Jawa']);
    expect(rankRes.series[0].values).toEqual([1, 2]); // Sumatera=119 (#1), Jawa=113 (#2)

    const stacked100Res = executeWidgetQuery({
      widget: {
        ...barBase,
        query: {
          ...barBase.query,
          breakdown: { datasetId: 'ds_scores', columnId: 'group' },
          tableCalc: 'pct_of_row',
        },
      },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(stacked100Res.series[0].semanticType).toBe('percentage');
    for (let i = 0; i < stacked100Res.categories.length; i++) {
      const catSum = stacked100Res.series.reduce<number>((s, sr) => s + (sr.values[i] ?? 0), 0);
      expect(catSum).toBeCloseTo(1, 5);
    }

    // 3. Quick Table Calcs on Pivot Table (% of Row, % of Col, % of Total, Rank)
    const pivotBase: WidgetConfig = {
      id: 'w_tc_piv',
      type: 'pivot',
      title: 'Region x Group',
      datasetId: 'ds_scores',
      layout: { x: 0, y: 0, w: 6, h: 6 },
      query: {
        dimension: { datasetId: 'ds_scores', columnId: 'region' },
        breakdown: { datasetId: 'ds_scores', columnId: 'group' },
        metrics: [{ id: 'm_c', datasetId: 'ds_scores', columnId: 'score', agg: 'sum', label: 'Score' }],
        tableCalc: 'pct_of_total',
      },
      style: {},
    };
    const pivTotal = executeWidgetQuery({
      widget: pivotBase,
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as PivotQueryResult;
    expect(pivTotal.semanticType).toBe('percentage');
    expect(pivTotal.grandTotal).toBeCloseTo(1, 5);
    expect(pivTotal.metricLabel).toContain('% of Total');

    const pivRow = executeWidgetQuery({
      widget: { ...pivotBase, query: { ...pivotBase.query, tableCalc: 'pct_of_row' } },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as PivotQueryResult;
    for (const r of pivRow.rows) {
      expect(r.rowTotal).toBeCloseTo(1, 5);
    }

    const pivCol = executeWidgetQuery({
      widget: { ...pivotBase, query: { ...pivotBase.query, tableCalc: 'pct_of_col' } },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as PivotQueryResult;
    for (const ct of pivCol.colTotals) {
      expect(ct).toBeCloseTo(1, 5);
    }

    const pivRank = executeWidgetQuery({
      widget: { ...pivotBase, query: { ...pivotBase.query, tableCalc: 'rank_desc' } },
      datasets: numDatasets,
      tables: numTables,
      relationships: [],
      filters: [],
    }) as PivotQueryResult;
    expect(pivRank.grandTotal).toBeNull();
    expect(pivRank.metricLabel).toContain('Rank');

    // 4. Cascading Filters ("Only Relevant Values") via DataEngineRuntime GET_FILTER_META
    const sample = createEcommerceSampleWorkspace();
    const runtime = new DataEngineRuntime();
    runtime.handleRequest({
      type: 'SYNC_STATE',
      datasets: sample.project.datasets,
      tables: sample.tables,
    });

    const fullCityMeta = runtime.handleRequest({
      type: 'GET_FILTER_META',
      datasetId: 'ds_customers',
      columnId: 'city',
    }) as import('@/types/schema').FilterColumnMeta;
    const indoCitiesMeta = runtime.handleRequest({
      type: 'GET_FILTER_META',
      datasetId: 'ds_customers',
      columnId: 'city',
      relationships: sample.project.relationships,
      excludeFilterId: 'flt_city',
      activeFilters: [
        {
          id: 'flt_country',
          datasetId: 'ds_customers',
          columnId: 'country',
          type: 'category_multi',
          value: ['IDN'],
        },
        {
          id: 'flt_city',
          datasetId: 'ds_customers',
          columnId: 'city',
          type: 'category_multi',
          value: ['Tokyo'], // intentionally outside Indonesia — must stay visible with count 0!
        },
      ],
    }) as import('@/types/schema').FilterColumnMeta;

    expect(indoCitiesMeta.isCascaded).toBe(true);
    expect(indoCitiesMeta.categories!.length).toBeLessThan(fullCityMeta.categories!.length);
    expect(indoCitiesMeta.categories!.some((c) => c.value === 'Tokyo' && c.count === 0)).toBe(true);
    expect(indoCitiesMeta.categories!.some((c) => c.value === 'Jakarta' && c.count > 0)).toBe(true);
  });

  it('computes Box Plot quartiles & Tukey outliers, Treemap nested hierarchies, signed Waterfall values, and multi-level Drill-Down queries', () => {
    // 1. Box Plot quartiles + Tukey 1.5xIQR outlier detection
    const boxCsv = [
      'grp,val',
      'A,10',
      'A,12',
      'A,13',
      'A,14',
      'A,15',
      'A,16',
      'A,100',
      'B,20',
      'B,20',
    ].join('\n');
    const parsedBox = parseFileBuffer({
      fileName: 'box.csv',
      buffer: new TextEncoder().encode(boxCsv).buffer,
      datasetId: 'ds_box',
    });
    const boxRes = executeWidgetQuery({
      widget: {
        id: 'w_box',
        type: 'boxplot',
        title: 'Val Distribution',
        datasetId: 'ds_box',
        layout: { x: 0, y: 0, w: 6, h: 6 },
        query: {
          dimension: { datasetId: 'ds_box', columnId: 'grp' },
          metrics: [{ id: 'm_v', datasetId: 'ds_box', columnId: 'val', agg: 'avg', label: 'Val' }],
        },
        style: {},
      },
      datasets: new Map([[parsedBox.meta.id, parsedBox.meta]]),
      tables: new Map([[parsedBox.table.datasetId, parsedBox.table]]),
      relationships: [],
      filters: [],
    }) as BoxplotQueryResult;

    expect(boxRes.kind).toBe('boxplot');
    const grpA = boxRes.groups.find((g) => g.category === 'A')!;
    expect(grpA.count).toBe(7);
    expect(grpA.median).toBe(14);
    expect(grpA.q1).toBeCloseTo(12.5, 4);
    expect(grpA.q3).toBeCloseTo(15.5, 4);
    expect(grpA.max).toBe(16); // clamped to upper Tukey fence (15.5 + 4.5 = 20)
    expect(grpA.outliers).toEqual([100]);
    const grpB = boxRes.groups.find((g) => g.category === 'B')!;
    expect(grpB.min).toBe(20);
    expect(grpB.max).toBe(20);
    expect(grpB.outliers).toEqual([]);

    // 2. Signed Waterfall values preserved without clamping
    const wfCsv = ['step,delta', 'Start,100', 'Hires,30', 'Exits,-15'].join('\n');
    const parsedWf = parseFileBuffer({
      fileName: 'wf.csv',
      buffer: new TextEncoder().encode(wfCsv).buffer,
      datasetId: 'ds_wf',
    });
    const wfRes = executeWidgetQuery({
      widget: {
        id: 'w_wf',
        type: 'waterfall',
        title: 'Headcount Bridge',
        datasetId: 'ds_wf',
        layout: { x: 0, y: 0, w: 6, h: 6 },
        query: {
          dimension: { datasetId: 'ds_wf', columnId: 'step' },
          metrics: [{ id: 'm_d', datasetId: 'ds_wf', columnId: 'delta', agg: 'sum', label: 'Delta' }],
          sortBy: { field: 'metric', direction: 'desc' },
        },
        style: {},
      },
      datasets: new Map([[parsedWf.meta.id, parsedWf.meta]]),
      tables: new Map([[parsedWf.table.datasetId, parsedWf.table]]),
      relationships: [],
      filters: [],
    }) as ChartQueryResult;
    expect(wfRes.series[0].values).toEqual([100, 30, -15]);

    // 3. Treemap 2-level nested breakdown on Global Commerce Analytics
    const sample = createEcommerceSampleWorkspace();
    const sDatasets = new Map(sample.project.datasets.map((d) => [d.id, d]));
    const sTables = new Map(sample.tables.map((t) => [t.datasetId, t]));
    const tmRes = executeWidgetQuery({
      widget: {
        id: 'w_tm',
        type: 'treemap',
        title: 'Revenue Treemap',
        datasetId: 'ds_orders',
        layout: { x: 0, y: 0, w: 6, h: 6 },
        query: {
          dimension: { datasetId: 'ds_customers', columnId: 'region' },
          breakdown: { datasetId: 'ds_customers', columnId: 'segment' },
          metrics: [{ id: 'm_r', datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        },
        style: {},
      },
      datasets: sDatasets,
      tables: sTables,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;
    expect(tmRes.categories.length).toBeGreaterThanOrEqual(4);
    expect(tmRes.series.length).toBeGreaterThanOrEqual(2);

    // 4. Sample workspace ships with 3-level Drill-Down Hierarchy (Region -> Country -> City)
    const regWidget = sample.project.widgets.find(
      (w) =>
        w.type === 'bar' &&
        w.query.dimension?.datasetId === 'ds_customers' &&
        w.query.dimension?.columnId === 'region'
    )!;
    expect(regWidget.query.drillHierarchy).toEqual([
      { datasetId: 'ds_customers', columnId: 'country' },
      { datasetId: 'ds_customers', columnId: 'city' },
    ]);

    const level2Res = executeWidgetQuery({
      widget: {
        ...regWidget,
        query: {
          ...regWidget.query,
          dimension: { datasetId: 'ds_customers', columnId: 'city' },
          localFilters: [
            {
              id: 'd1',
              datasetId: 'ds_customers',
              columnId: 'region',
              operator: 'in',
              values: ['Asia Pacific'],
            },
            {
              id: 'd2',
              datasetId: 'ds_customers',
              columnId: 'country',
              operator: 'in',
              values: ['IDN'],
            },
          ],
        },
      },
      datasets: sDatasets,
      tables: sTables,
      relationships: sample.project.relationships,
      filters: [],
    }) as ChartQueryResult;
    expect([...level2Res.categories].sort()).toEqual(['Denpasar', 'Jakarta', 'Surabaya']);
  });
});
