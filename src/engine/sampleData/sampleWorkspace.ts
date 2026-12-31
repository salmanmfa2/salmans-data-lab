import type {
  ColumnarTable,
  DatasetMeta,
  DatasetRelationship,
  WidgetConfig,
  WorkspaceProject,
} from '@/types/schema';
import { profileColumnValues, profileRawTable } from '@/engine/profiler/profiler';
import { evaluateFormulaColumn } from '@/engine/formulas/formulaEngine';
import { analyzeRelationshipMatch } from '@/engine/relationships/relationshipEngine';
import { generateAutoDashboard } from '@/engine/autoDashboard/autoDashboard';
import { makeId } from '@/engine/utils/formatters';

// Deterministic PRNG (Mulberry32) so sample workspace is always rich and repeatable
function createRng(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, items: T[]): T {
  return items[Math.floor(rng() * items.length)];
}

export interface GeneratedSampleBundle {
  project: WorkspaceProject;
  tables: ColumnarTable[];
}

export function createEcommerceSampleWorkspace(): GeneratedSampleBundle {
  const rng = createRng(20260420);

  // 1. Products table (32 products across 5 categories)
  const productSpecs = [
    { name: 'Aurora Mechanical Keyboard', cat: 'Hardware', price: 149, cost: 64 },
    { name: 'Nebula 4K Studio Monitor', cat: 'Hardware', price: 599, cost: 310 },
    { name: 'Pulse Ergonomic Mouse', cat: 'Hardware', price: 89, cost: 32 },
    { name: 'Vortex USB-C Dock Pro', cat: 'Hardware', price: 199, cost: 85 },
    { name: 'Echo ANC Headphones', cat: 'Audio', price: 279, cost: 112 },
    { name: 'Studio Condenser Mic', cat: 'Audio', price: 169, cost: 68 },
    { name: 'Mini Desk Soundbar', cat: 'Audio', price: 129, cost: 52 },
    { name: 'AirBuds Wireless Pro', cat: 'Audio', price: 189, cost: 74 },
    { name: 'Lumina Smart Desk Lamp', cat: 'Workspace', price: 95, cost: 38 },
    { name: 'Aero Standing Desk Mat', cat: 'Workspace', price: 69, cost: 24 },
    { name: 'Modular Monitor Riser', cat: 'Workspace', price: 119, cost: 46 },
    { name: 'Leather Desk Organizer', cat: 'Workspace', price: 54, cost: 19 },
    { name: 'CloudSync Team License', cat: 'Software', price: 240, cost: 28 },
    { name: 'DataFlow Pro Add-on', cat: 'Software', price: 360, cost: 40 },
    { name: 'Security Vault Annual', cat: 'Software', price: 180, cost: 22 },
    { name: 'DesignKit Asset Suite', cat: 'Software', price: 120, cost: 15 },
    { name: 'Nomad Tech Backpack', cat: 'Accessories', price: 139, cost: 54 },
    { name: 'MagSafe Travel Charger', cat: 'Accessories', price: 79, cost: 27 },
    { name: 'Braided Thunderbolt Cable', cat: 'Accessories', price: 39, cost: 11 },
    { name: 'Aluminum Laptop Stand', cat: 'Accessories', price: 65, cost: 22 },
  ];

  const prodRows = productSpecs.length;
  const prodCols: Record<string, unknown[]> = {
    product_id: [],
    product_name: [],
    category: [],
    unit_price: [],
    unit_cost: [],
    tier: [],
  };

  productSpecs.forEach((p, idx) => {
    prodCols.product_id.push(`PRD-${String(idx + 101)}`);
    prodCols.product_name.push(p.name);
    prodCols.category.push(p.cat);
    prodCols.unit_price.push(p.price);
    prodCols.unit_cost.push(p.cost);
    prodCols.tier.push(p.price >= 240 ? 'Flagship' : p.price >= 110 ? 'Core' : 'Entry');
  });

  const productsProfiled = profileRawTable({
    datasetId: 'ds_products',
    name: 'Products',
    sourceType: 'sample',
    columnNames: Object.keys(prodCols),
    rawColumns: prodCols,
    rowCount: prodRows,
    modelPosition: { x: 640, y: 290 },
  });

  // 2. Customers table (180 customers across 4 regions & 3 segments + real geo hubs for Map widgets)
  const regions = ['North America', 'Europe', 'Asia Pacific', 'Latin America'];
  const regionWeights = [0.42, 0.28, 0.2, 0.1];
  const channels = ['Organic Search', 'Direct', 'Partner', 'Paid Social'];
  const companyPrefixes = [
    'Northstar', 'Apex', 'Summit', 'Horizon', 'Vertex', 'Cobalt', 'Silverline',
    'Meridian', 'Crest', 'Lumen', 'Harbor', 'Redwood', 'Atlas', 'Vanguard', 'Nova',
  ];
  const companySuffixes = ['Labs', 'Systems', 'Co', 'Group', 'Digital', 'Works', 'Tech', 'Studio'];

  // Separate PRNG for geo hub assignment so existing sample numeric/order totals stay identical
  const geoRng = createRng(99887766);
  const regionHubs: Record<string, Array<{ country: string; city: string; lat: number; lon: number }>> = {
    'North America': [
      { country: 'USA', city: 'New York', lat: 40.7128, lon: -74.006 },
      { country: 'USA', city: 'San Francisco', lat: 37.7749, lon: -122.4194 },
      { country: 'USA', city: 'Chicago', lat: 41.8781, lon: -87.6298 },
      { country: 'USA', city: 'Austin', lat: 30.2672, lon: -97.7431 },
      { country: 'CAN', city: 'Toronto', lat: 43.6532, lon: -79.3832 },
      { country: 'CAN', city: 'Vancouver', lat: 49.2827, lon: -123.1207 },
    ],
    Europe: [
      { country: 'GBR', city: 'London', lat: 51.5072, lon: -0.1276 },
      { country: 'DEU', city: 'Berlin', lat: 52.52, lon: 13.405 },
      { country: 'FRA', city: 'Paris', lat: 48.8566, lon: 2.3522 },
      { country: 'NLD', city: 'Amsterdam', lat: 52.3676, lon: 4.9041 },
      { country: 'ESP', city: 'Madrid', lat: 40.4168, lon: -3.7038 },
      { country: 'ITA', city: 'Milan', lat: 45.4642, lon: 9.19 },
      { country: 'SWE', city: 'Stockholm', lat: 59.3293, lon: 18.0686 },
    ],
    'Asia Pacific': [
      { country: 'IDN', city: 'Jakarta', lat: -6.2088, lon: 106.8456 },
      { country: 'IDN', city: 'Surabaya', lat: -7.2575, lon: 112.7521 },
      { country: 'IDN', city: 'Denpasar', lat: -8.65, lon: 115.2167 },
      { country: 'JPN', city: 'Tokyo', lat: 35.6762, lon: 139.6503 },
      { country: 'KOR', city: 'Seoul', lat: 37.5665, lon: 126.978 },
      { country: 'AUS', city: 'Sydney', lat: -33.8688, lon: 151.2093 },
      { country: 'IND', city: 'Mumbai', lat: 19.076, lon: 72.8777 },
      { country: 'MYS', city: 'Kuala Lumpur', lat: 3.139, lon: 101.6869 },
      { country: 'THA', city: 'Bangkok', lat: 13.7563, lon: 100.5018 },
    ],
    'Latin America': [
      { country: 'BRA', city: 'São Paulo', lat: -23.5505, lon: -46.6333 },
      { country: 'MEX', city: 'Mexico City', lat: 19.4326, lon: -99.1332 },
      { country: 'ARG', city: 'Buenos Aires', lat: -34.6037, lon: -58.3816 },
      { country: 'COL', city: 'Bogotá', lat: 4.711, lon: -74.0721 },
      { country: 'CHL', city: 'Santiago', lat: -33.4489, lon: -70.6693 },
    ],
  };

  const custCount = 180;
  const custCols: Record<string, unknown[]> = {
    customer_id: [],
    company_name: [],
    region: [],
    country: [],
    city: [],
    lat: [],
    lon: [],
    segment: [],
    acquisition_channel: [],
    signup_date: [],
  };

  function pickWeightedRegion(): string {
    const r = rng();
    let acc = 0;
    for (let i = 0; i < regions.length; i++) {
      acc += regionWeights[i];
      if (r <= acc) return regions[i];
    }
    return regions[0];
  }

  for (let i = 0; i < custCount; i++) {
    const cid = `CUST-${String(1001 + i)}`;
    const seg = i % 5 === 0 ? 'Enterprise' : i % 2 === 0 ? 'Mid-Market' : 'SMB';
    const year = rng() < 0.45 ? 2024 : 2025;
    const month = 1 + Math.floor(rng() * 12);
    const day = 1 + Math.floor(rng() * 28);
    const pickedRegion = pickWeightedRegion();
    const hub = pick(geoRng, regionHubs[pickedRegion]);
    custCols.customer_id.push(cid);
    custCols.company_name.push(
      `${pick(rng, companyPrefixes)} ${pick(rng, companySuffixes)} #${i + 1}`
    );
    custCols.region.push(pickedRegion);
    custCols.country.push(hub.country);
    custCols.city.push(hub.city);
    custCols.lat.push(hub.lat);
    custCols.lon.push(hub.lon);
    custCols.segment.push(seg);
    custCols.acquisition_channel.push(pick(rng, channels));
    custCols.signup_date.push(
      `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    );
  }

  const customersProfiled = profileRawTable({
    datasetId: 'ds_customers',
    name: 'Customers',
    sourceType: 'sample',
    columnNames: Object.keys(custCols),
    rawColumns: custCols,
    rowCount: custCount,
    modelPosition: { x: 640, y: 30 },
  });

  // 3. Orders table (1,400 orders across 18 months: Jan 2025 - Jun 2026)
  const orderCount = 1400;
  const statuses = ['Completed', 'Completed', 'Completed', 'Completed', 'Shipped', 'Refunded'];
  const paymentMethods = ['Credit Card', 'Invoice', 'Wire Transfer', 'PayPal'];

  const orderCols: Record<string, unknown[]> = {
    order_id: [],
    order_date: [],
    customer_id: [],
    product_id: [],
    quantity: [],
    revenue: [],
    cost: [],
    discount_rate: [],
    status: [],
    payment_method: [],
  };

  const startTs = Date.UTC(2025, 0, 1);
  const spanDays = 545; // 18 months

  for (let i = 0; i < orderCount; i++) {
    // Slightly upward growth distribution over time
    const u = Math.pow(rng(), 0.82);
    const dayOffset = Math.floor(u * spanDays);
    const d = new Date(startTs + dayOffset * 86400000);
    const month = d.getUTCMonth();
    const isoDate = `${d.getUTCFullYear()}-${String(month + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;

    const custIdx = Math.floor(rng() * custCount);
    const custSeg = custCols.segment[custIdx] as string;
    const prodIdx = Math.floor(rng() * prodRows);
    const prod = productSpecs[prodIdx];

    // Seasonal Q4 boost & segment quantity multiplier
    const seasonalMult = month === 10 || month === 11 ? 1.35 : month === 0 ? 0.85 : 1.0;
    const baseQty =
      custSeg === 'Enterprise'
        ? 4 + Math.floor(rng() * 14)
        : custSeg === 'Mid-Market'
          ? 2 + Math.floor(rng() * 6)
          : 1 + Math.floor(rng() * 3);
    const qty = Math.max(1, Math.round(baseQty * seasonalMult));

    const discount =
      qty >= 10 ? 0.15 : qty >= 5 ? 0.08 : rng() < 0.25 ? 0.05 : 0;

    const revenue = Math.round(prod.price * qty * (1 - discount) * 100) / 100;
    const cost = Math.round(prod.cost * qty * 100) / 100;

    orderCols.order_id.push(`ORD-${String(10001 + i)}`);
    orderCols.order_date.push(isoDate);
    orderCols.customer_id.push(custCols.customer_id[custIdx]);
    orderCols.product_id.push(prodCols.product_id[prodIdx]);
    orderCols.quantity.push(qty);
    orderCols.revenue.push(revenue);
    orderCols.cost.push(cost);
    orderCols.discount_rate.push(discount);
    orderCols.status.push(pick(rng, statuses));
    orderCols.payment_method.push(pick(rng, paymentMethods));
  }

  const ordersProfiled = profileRawTable({
    datasetId: 'ds_orders',
    name: 'Orders',
    sourceType: 'sample',
    columnNames: Object.keys(orderCols),
    rawColumns: orderCols,
    rowCount: orderCount,
    modelPosition: { x: 80, y: 120 },
  });

  // Add a Calculated Column: Profit = [Revenue] - [Cost]
  const profitFormula = '[Revenue] - [Cost]';
  const profitValues = evaluateFormulaColumn(
    profitFormula,
    ordersProfiled.meta.columns,
    ordersProfiled.table
  );
  const profitProfiled = profileColumnValues('calc_profit', 'profit', profitValues, orderCount, {
    overrideType: 'currency',
    isCalculated: true,
    formula: profitFormula,
    label: 'Profit',
  });
  ordersProfiled.meta.columns.push(profitProfiled.schema);
  ordersProfiled.table.columns['calc_profit'] = profitProfiled.normalized;

  // Wire relationships: Orders -> Customers & Orders -> Products
  const relCustMatch = analyzeRelationshipMatch(
    ordersProfiled.table,
    'customer_id',
    customersProfiled.table,
    'customer_id'
  );
  const relProdMatch = analyzeRelationshipMatch(
    ordersProfiled.table,
    'product_id',
    productsProfiled.table,
    'product_id'
  );

  const relationships: DatasetRelationship[] = [
    {
      id: 'rel_orders_customers',
      fromDatasetId: 'ds_orders',
      fromColumnId: 'customer_id',
      toDatasetId: 'ds_customers',
      toColumnId: 'customer_id',
      cardinality: relCustMatch.cardinality,
      filterDirection: 'single',
      matchRate: relCustMatch.matchRate,
      matchedCount: relCustMatch.matchedCount,
      totalCount: relCustMatch.totalCount,
    },
    {
      id: 'rel_orders_products',
      fromDatasetId: 'ds_orders',
      fromColumnId: 'product_id',
      toDatasetId: 'ds_products',
      toColumnId: 'product_id',
      cardinality: relProdMatch.cardinality,
      filterDirection: 'single',
      matchRate: relProdMatch.matchRate,
      matchedCount: relProdMatch.matchedCount,
      totalCount: relProdMatch.totalCount,
    },
  ];

  const datasets: DatasetMeta[] = [
    ordersProfiled.meta,
    customersProfiled.meta,
    productsProfiled.meta,
  ];

  const auto = generateAutoDashboard({
    datasets,
    relationships,
    primaryDatasetId: 'ds_orders',
  });

  // Ensure all starter widgets belong to Overview and add showcase Geo Maps tab + Overview World Map
  const pages = [
    { id: 'page_main', name: 'Overview' },
    { id: 'page_geo', name: 'Geo Maps' },
  ];

  const overviewWidgets: WidgetConfig[] = auto.widgets.map((w) => {
    if (
      w.type === 'bar' &&
      w.query.dimension?.datasetId === 'ds_customers' &&
      w.query.dimension?.columnId === 'region'
    ) {
      return {
        ...w,
        pageId: 'page_main',
        query: {
          ...w.query,
          drillHierarchy: [
            { datasetId: 'ds_customers', columnId: 'country' },
            { datasetId: 'ds_customers', columnId: 'city' },
          ],
        },
      };
    }
    return {
      ...w,
      pageId: 'page_main',
    };
  });

  const geoMapHybridOverview: WidgetConfig = {
    id: makeId('w'),
    type: 'map',
    title: 'Global Revenue & City Hubs',
    datasetId: 'ds_orders',
    pageId: 'page_main',
    layout: { x: 0, y: 15, w: 12, h: 7 },
    query: {
      dimension: { datasetId: 'ds_customers', columnId: 'country' },
      metrics: [{ id: makeId('m'), datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
      map: {
        mode: 'hybrid',
        coordFormat: 'separate',
        boundaryPack: 'world_110m',
        matchProperty: 'a3',
        regionColumn: { datasetId: 'ds_customers', columnId: 'country' },
        latColumn: { datasetId: 'ds_customers', columnId: 'lat' },
        lonColumn: { datasetId: 'ds_customers', columnId: 'lon' },
        groupByKey: { datasetId: 'ds_customers', columnId: 'city' },
        labelColumn: { datasetId: 'ds_customers', columnId: 'city' },
        colorByDimension: { datasetId: 'ds_customers', columnId: 'region' },
        tooltipColumns: [],
      },
    },
    style: {
      palette: 'indigo',
      showLegend: true,
      subtitle: 'Linked via Customers · shaded countries + city bubbles by region',
      map: {
        basemap: 'auto',
        markerShape: 'circle',
        colorMode: 'category',
        sizeMode: 'proportional',
        minRadius: 6,
        maxRadius: 28,
        fillOpacity: 0.85,
        strokeWidth: 0.9,
        showLabels: 'hover',
        legendPosition: 'bottom-left',
        roam: true,
        fitBounds: true,
        showZoomControls: true,
      },
    },
  };

  const geoTabWidgets: WidgetConfig[] = [
    {
      id: makeId('w'),
      type: 'map',
      title: 'Global Revenue & City Hubs',
      datasetId: 'ds_orders',
      pageId: 'page_geo',
      layout: { x: 0, y: 0, w: 7, h: 7 },
      query: {
        dimension: { datasetId: 'ds_customers', columnId: 'country' },
        metrics: [{ id: makeId('m'), datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        map: {
          mode: 'hybrid',
          coordFormat: 'separate',
          boundaryPack: 'world_110m',
          matchProperty: 'a3',
          regionColumn: { datasetId: 'ds_customers', columnId: 'country' },
          latColumn: { datasetId: 'ds_customers', columnId: 'lat' },
          lonColumn: { datasetId: 'ds_customers', columnId: 'lon' },
          groupByKey: { datasetId: 'ds_customers', columnId: 'city' },
          labelColumn: { datasetId: 'ds_customers', columnId: 'city' },
          colorByDimension: { datasetId: 'ds_customers', columnId: 'region' },
          tooltipColumns: [],
        },
      },
      style: {
        palette: 'indigo',
        showLegend: true,
        subtitle: 'Category-colored city hubs overlaid on country totals',
        map: {
          basemap: 'auto',
          markerShape: 'circle',
          colorMode: 'category',
          sizeMode: 'proportional',
          minRadius: 6,
          maxRadius: 26,
          fillOpacity: 0.86,
          strokeWidth: 0.8,
          showLabels: 'hover',
          legendPosition: 'bottom-left',
          roam: true,
          fitBounds: true,
          showZoomControls: true,
        },
      },
    },
    {
      id: makeId('w'),
      type: 'map',
      title: 'Profit by Country',
      datasetId: 'ds_orders',
      pageId: 'page_geo',
      layout: { x: 7, y: 0, w: 5, h: 7 },
      query: {
        dimension: { datasetId: 'ds_customers', columnId: 'country' },
        metrics: [{ id: makeId('m'), datasetId: 'ds_orders', columnId: 'calc_profit', agg: 'sum', label: 'Profit' }],
        map: {
          mode: 'choropleth',
          coordFormat: 'region',
          boundaryPack: 'world_110m',
          matchProperty: 'a3',
          regionColumn: { datasetId: 'ds_customers', columnId: 'country' },
          tooltipColumns: [],
        },
      },
      style: {
        palette: 'indigo',
        showLegend: true,
        subtitle: 'Continuous quantile scale (World 110m ISO-A3)',
        map: {
          basemap: 'auto',
          colorMode: 'continuous',
          continuousPalette: 'viridis',
          scaleMethod: 'quantile',
          fillOpacity: 0.9,
          strokeWidth: 0.7,
          showLabels: 'hover',
          legendPosition: 'bottom-left',
          roam: true,
          fitBounds: true,
          showZoomControls: true,
        },
      },
    },
    {
      id: makeId('w'),
      type: 'map',
      title: 'Order Activity Heatmap',
      datasetId: 'ds_orders',
      pageId: 'page_geo',
      layout: { x: 0, y: 7, w: 12, h: 6 },
      query: {
        metrics: [{ id: makeId('m'), datasetId: 'ds_orders', columnId: 'revenue', agg: 'sum', label: 'Revenue' }],
        map: {
          mode: 'heatmap',
          coordFormat: 'separate',
          boundaryPack: 'world_110m',
          latColumn: { datasetId: 'ds_customers', columnId: 'lat' },
          lonColumn: { datasetId: 'ds_customers', columnId: 'lon' },
          groupByKey: { datasetId: 'ds_customers', columnId: 'city' },
          tooltipColumns: [],
        },
      },
      style: {
        palette: 'amber',
        showLegend: true,
        subtitle: 'Weighted revenue intensity across global customer hubs',
        map: {
          basemap: 'auto',
          colorMode: 'continuous',
          continuousPalette: 'amber_red',
          heatmapRadius: 22,
          heatmapBlur: 18,
          fillOpacity: 0.9,
          strokeWidth: 0.6,
          legendPosition: 'bottom-left',
          roam: true,
          fitBounds: true,
          showZoomControls: true,
        },
      },
    },
  ];

  const now = Date.now();
  const project: WorkspaceProject = {
    id: makeId('proj'),
    name: 'Global Commerce Analytics',
    description: 'Sample multi-table workspace with linked Orders, Customers (with geo coords), and Products.',
    datasets,
    relationships,
    filters: auto.filters,
    pages,
    widgets: [...overviewWidgets, geoMapHybridOverview, ...geoTabWidgets],
    createdAt: now,
    updatedAt: now,
  };

  return {
    project,
    tables: [ordersProfiled.table, customersProfiled.table, productsProfiled.table],
  };
}
