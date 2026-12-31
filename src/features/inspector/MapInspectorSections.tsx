import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AggregationFn,
  DatasetMeta,
  DimensionBinding,
  MapBasemap,
  MapColorMode,
  MapMarkerShape,
  MapMode,
  MapQueryConfig,
  MapScaleMethod,
  MapStyleConfig,
  MapThresholdRule,
  WidgetConfig,
} from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { MAP_CONTINUOUS_PALETTES, interpolatePaletteColor } from '@/engine/maps/coordParser';
import { BUILT_IN_MAP_PACKS } from '@/engine/maps/mapPackMeta';
import { engineClient } from '@/engine/worker/engineClient';
import { makeId } from '@/engine/utils/formatters';
import { CHART_PALETTES, getPalette, STATUS_CATEGORY_COLORS } from '@/features/widgets/palettes';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';

const MAP_MODES: Array<{ id: MapMode; label: string }> = [
  { id: 'choropleth', label: 'Regions' },
  { id: 'bubble', label: 'Bubbles' },
  { id: 'points', label: 'Points' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'heatmap', label: 'Heat' },
];

const AGG_OPTIONS: Array<{ value: AggregationFn; label: string }> = [
  { value: 'sum', label: 'SUM' },
  { value: 'avg', label: 'AVG' },
  { value: 'count', label: 'COUNT' },
  { value: 'count_distinct', label: 'DISTINCT' },
  { value: 'min', label: 'MIN' },
  { value: 'max', label: 'MAX' },
];

function bindingValue(b?: DimensionBinding): string {
  return b ? `${b.datasetId}::${b.columnId}` : '';
}

function parseBinding(val: string): DimensionBinding | undefined {
  if (!val) return undefined;
  const [datasetId, columnId] = val.split('::');
  if (!datasetId || !columnId) return undefined;
  return { datasetId, columnId };
}

function DatasetColumnSelect({
  value,
  onChange,
  primaryDatasetId,
  reachableDatasets,
  placeholder = 'None',
  filter,
}: {
  value?: DimensionBinding;
  onChange: (next?: DimensionBinding) => void;
  primaryDatasetId: string;
  reachableDatasets: DatasetMeta[];
  placeholder?: string;
  filter?: (col: DatasetMeta['columns'][number]) => boolean;
}) {
  return (
    <select
      value={bindingValue(value)}
      onChange={(e) => onChange(parseBinding(e.target.value))}
      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
    >
      <option value="">{placeholder}</option>
      {reachableDatasets.map((ds) => {
        const cols = filter ? ds.columns.filter(filter) : ds.columns;
        if (cols.length === 0) return null;
        return (
          <optgroup
            key={ds.id}
            label={ds.id === primaryDatasetId ? ds.name : `Linked · ${ds.name}`}
          >
            {cols.map((col) => (
              <option key={col.id} value={`${ds.id}::${col.id}`}>
                {col.label} ({getEffectiveType(col)})
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

export function MapDataSettings({
  widget,
  primaryDataset,
  reachableDatasets,
  updateMapQuery,
  updateWidget,
}: {
  widget: WidgetConfig;
  primaryDataset: DatasetMeta;
  reachableDatasets: DatasetMeta[];
  updateMapQuery: (patch: Partial<MapQueryConfig>) => void;
  updateWidget: (widgetId: string, updater: (prev: WidgetConfig) => WidgetConfig) => void;
}) {
  const { customMapPacks, uploadCustomMapPack, removeCustomMapPack } = useWorkspaceStore();
  const fileRef = useRef<HTMLInputElement>(null);

  const mq: MapQueryConfig = widget.query.map ?? {
    mode: 'choropleth',
    coordFormat: 'region',
    boundaryPack: 'indonesia_38_prov',
    matchProperty: 'PROVINSI',
  };

  const usesRegions = mq.mode === 'choropleth' || mq.mode === 'hybrid';
  const usesCoords = mq.mode === 'points' || mq.mode === 'bubble' || mq.mode === 'hybrid' || mq.mode === 'heatmap';

  const activePackMeta =
    mq.boundaryPack === 'custom'
      ? customMapPacks.find((p) => p.id === mq.customPackId)
      : BUILT_IN_MAP_PACKS.find((p) => p.id === mq.boundaryPack);

  const availableProps = activePackMeta?.availableProperties ?? ['PROVINSI', 'id', 'KODE_PROV'];
  const currentMatchProp = mq.matchProperty ?? activePackMeta?.defaultMatchProperty ?? availableProps[0];
  const isDuplicateKodeProv =
    mq.boundaryPack === 'indonesia_38_prov' && currentMatchProp === 'KODE_PROV';

  const handleUploadPack = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const imported = await uploadCustomMapPack(file);
    if (imported) {
      updateMapQuery({
        boundaryPack: 'custom',
        customPackId: imported.id,
        objectKey: imported.objectKey,
        matchProperty: imported.defaultMatchProperty,
      });
    }
  };

  const metric = widget.query.metrics[0];
  const colorMode: 'none' | 'category' | 'metric' = mq.colorByDimension
    ? 'category'
    : mq.colorByMetric
      ? 'metric'
      : 'none';

  return (
    <div className="space-y-4">
      {/* Mode */}
      <div>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          Map Layer Mode
        </label>
        <div className="grid grid-cols-5 gap-1">
          {MAP_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                const nextCoordFormat =
                  m.id === 'choropleth'
                    ? 'region'
                    : mq.coordFormat === 'region'
                      ? 'separate'
                      : mq.coordFormat;
                updateMapQuery({ mode: m.id, coordFormat: nextCoordFormat });
              }}
              className={`py-1.5 px-1 text-[10px] font-semibold rounded-lg border transition-colors ${
                mq.mode === m.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Boundary Pack */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Map Boundary Pack
          </label>
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            <Upload className="w-3 h-3" />
            <span>Upload JSON</span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.topojson,.geojson"
            className="hidden"
            onChange={handleUploadPack}
          />
        </div>

        <select
          value={mq.boundaryPack === 'custom' ? `custom::${mq.customPackId ?? ''}` : mq.boundaryPack}
          onChange={(e) => {
            const val = e.target.value;
            if (val.startsWith('custom::')) {
              const cid = val.slice('custom::'.length);
              const cp = customMapPacks.find((p) => p.id === cid);
              updateMapQuery({
                boundaryPack: 'custom',
                customPackId: cid,
                objectKey: cp?.objectKey,
                matchProperty: cp?.defaultMatchProperty ?? 'name',
              });
            } else {
              const pack = BUILT_IN_MAP_PACKS.find((p) => p.id === val);
              const nextSubtitle =
                val === 'indonesia_38_prov' ? 'Indonesia (38 Provinces)' : 'World (110m)';
              const prevSub = widget.style.subtitle;
              const shouldUpdateSub =
                !prevSub ||
                prevSub === 'Indonesia (38 Provinces)' ||
                prevSub === 'World (110m)';
              updateWidget(widget.id, (w) => ({
                ...w,
                query: {
                  ...w.query,
                  map: {
                    ...(w.query.map ?? mq),
                    boundaryPack: val as MapQueryConfig['boundaryPack'],
                    customPackId: undefined,
                    objectKey: pack?.objectKey,
                    matchProperty: pack?.defaultMatchProperty ?? 'name',
                  },
                },
                style: shouldUpdateSub
                  ? { ...w.style, subtitle: nextSubtitle }
                  : w.style,
              }));
            }
          }}
          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          {BUILT_IN_MAP_PACKS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
          {customMapPacks.length > 0 && (
            <optgroup label="Uploaded Custom Packs">
              {customMapPacks.map((cp) => (
                <option key={cp.id} value={`custom::${cp.id}`}>
                  {cp.label} ({cp.featureCount} features)
                </option>
              ))}
            </optgroup>
          )}
        </select>

        {mq.boundaryPack === 'custom' && mq.customPackId && (
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span className="truncate">Stored locally in IndexedDB</span>
            <button
              type="button"
              onClick={async () => {
                await removeCustomMapPack(mq.customPackId!);
                updateMapQuery({
                  boundaryPack: 'indonesia_38_prov',
                  customPackId: undefined,
                  matchProperty: 'PROVINSI',
                });
              }}
              className="text-rose-500 hover:underline inline-flex items-center gap-0.5 shrink-0"
            >
              <Trash2 className="w-2.5 h-2.5" />
              <span>Delete</span>
            </button>
          </div>
        )}

        {/* Multi-object TopoJSON picker */}
        {mq.boundaryPack === 'custom' &&
          activePackMeta &&
          'availableObjectKeys' in activePackMeta &&
          (activePackMeta.availableObjectKeys?.length ?? 0) > 1 && (
            <div>
              <label className="block text-[10px] text-slate-500 mb-1">TopoJSON Object Layer</label>
              <select
                value={mq.objectKey ?? activePackMeta.objectKey ?? ''}
                onChange={(e) => updateMapQuery({ objectKey: e.target.value })}
                className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {activePackMeta.availableObjectKeys!.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </div>
          )}

        {usesRegions && (
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">
              Match Feature Property
            </label>
            <select
              value={currentMatchProp}
              onChange={(e) => updateMapQuery({ matchProperty: e.target.value })}
              className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {availableProps.map((prop) => (
                <option key={prop} value={prop}>
                  {prop}
                  {mq.boundaryPack === 'indonesia_38_prov' && prop === 'PROVINSI'
                    ? ' (recommended)'
                    : mq.boundaryPack === 'indonesia_38_prov' && prop === 'id'
                      ? ' (unique codes)'
                      : ''}
                </option>
              ))}
            </select>
            {isDuplicateKodeProv && (
              <div className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-amber-400/50 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
                <span>
                  <code>KODE_PROV</code> repeats <code>91</code> (4 Papua provinces) &amp; <code>92</code> (2). Prefer <strong>PROVINSI</strong> or <strong>id</strong> for exact matches.
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Region Column (Choropleth & Hybrid) */}
      {usesRegions && (
        <div>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
            Region / Province / Country Column
          </label>
          <DatasetColumnSelect
            value={mq.regionColumn ?? widget.query.dimension}
            onChange={(b) =>
              updateWidget(widget.id, (w) => ({
                ...w,
                query: {
                  ...w.query,
                  dimension: b,
                  map: { ...(w.query.map ?? mq), regionColumn: b },
                },
              }))
            }
            primaryDatasetId={primaryDataset.id}
            reachableDatasets={reachableDatasets}
            placeholder="Select region column…"
          />
        </div>
      )}

      {/* Coordinates (Points / Bubble / Hybrid / Heatmap) */}
      {usesCoords && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Coordinates (Lat / Lon)
            </label>
            <button
              type="button"
              onClick={() => {
                if (mq.coordFormat === 'combined') {
                  updateMapQuery({ swapLatLon: !mq.swapLatLon });
                } else {
                  updateMapQuery({
                    latColumn: mq.lonColumn,
                    lonColumn: mq.latColumn,
                    swapLatLon: false,
                  });
                }
              }}
              title="Swap Latitude and Longitude"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border border-slate-300 dark:border-slate-700 hover:border-indigo-400 text-slate-600 dark:text-slate-300"
            >
              <ArrowLeftRight className="w-2.5 h-2.5" />
              <span>Swap{mq.swapLatLon ? ' (swapped)' : ''}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'separate', label: 'Separate Columns' },
                { id: 'combined', label: 'Combined "lat, lon"' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => updateMapQuery({ coordFormat: f.id })}
                className={`py-1 text-[10px] font-semibold rounded-md border ${
                  (mq.coordFormat === 'combined' ? 'combined' : 'separate') === f.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {mq.coordFormat === 'combined' ? (
            <div>
              <label className="block text-[10px] text-slate-500 mb-1">Coordinate Pair Column</label>
              <DatasetColumnSelect
                value={mq.combinedCoordColumn}
                onChange={(b) => updateMapQuery({ combinedCoordColumn: b })}
                primaryDatasetId={primaryDataset.id}
                reachableDatasets={reachableDatasets}
                placeholder='e.g. "-6.2088, 106.8456"'
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Latitude (Y)</label>
                <DatasetColumnSelect
                  value={mq.latColumn}
                  onChange={(b) => updateMapQuery({ latColumn: b })}
                  primaryDatasetId={primaryDataset.id}
                  reachableDatasets={reachableDatasets}
                  placeholder="Select lat…"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Longitude (X)</label>
                <DatasetColumnSelect
                  value={mq.lonColumn}
                  onChange={(b) => updateMapQuery({ lonColumn: b })}
                  primaryDatasetId={primaryDataset.id}
                  reachableDatasets={reachableDatasets}
                  placeholder="Select lon…"
                />
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(mq.includeNullIsland)}
              onChange={(e) => updateMapQuery({ includeNullIsland: e.target.checked })}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Include (0, 0) coordinates</span>
          </label>

          <div>
            <label className="block text-[10px] text-slate-500 mb-1">
              Group Rows By Location Key (optional)
            </label>
            <DatasetColumnSelect
              value={mq.groupByKey}
              onChange={(b) => updateMapQuery({ groupByKey: b })}
              primaryDatasetId={primaryDataset.id}
              reachableDatasets={reachableDatasets}
              placeholder="Plot raw rows (ungrouped)"
            />
          </div>

          <div>
            <label className="block text-[10px] text-slate-500 mb-1">
              Location Label (tooltip &amp; labels)
            </label>
            <DatasetColumnSelect
              value={mq.labelColumn}
              onChange={(b) => updateMapQuery({ labelColumn: b })}
              primaryDatasetId={primaryDataset.id}
              reachableDatasets={reachableDatasets}
              placeholder="Use coordinates as label"
            />
          </div>
        </div>
      )}

      {/* Value / Size Metric */}
      <div>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          {mq.mode === 'choropleth' ? 'Region Metric' : 'Value / Bubble Size Metric'}
        </label>
        <div className="flex items-center gap-1.5">
          <select
            value={metric?.agg ?? 'sum'}
            onChange={(e) => {
              const agg = e.target.value as AggregationFn;
              updateWidget(widget.id, (w) => ({
                ...w,
                query: {
                  ...w.query,
                  metrics: w.query.metrics.length
                    ? [{ ...w.query.metrics[0], agg }]
                    : [
                        {
                          id: makeId('m'),
                          datasetId: primaryDataset.id,
                          columnId: primaryDataset.columns[0].id,
                          agg,
                        },
                      ],
                },
              }));
            }}
            className="w-24 px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {AGG_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value={metric ? `${metric.datasetId}::${metric.columnId}` : ''}
            onChange={(e) => {
              const parsed = parseBinding(e.target.value);
              if (!parsed) return;
              const ds = reachableDatasets.find((d) => d.id === parsed.datasetId);
              const col = ds?.columns.find((c) => c.id === parsed.columnId);
              updateWidget(widget.id, (w) => ({
                ...w,
                query: {
                  ...w.query,
                  metrics: [
                    {
                      id: w.query.metrics[0]?.id ?? makeId('m'),
                      datasetId: parsed.datasetId,
                      columnId: parsed.columnId,
                      agg: w.query.metrics[0]?.agg ?? col?.defaultAggregation ?? 'sum',
                      label: col?.label ?? parsed.columnId,
                    },
                  ],
                },
              }));
            }}
            className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            {reachableDatasets.map((ds) => (
              <optgroup
                key={ds.id}
                label={ds.id === primaryDataset.id ? ds.name : `Linked · ${ds.name}`}
              >
                {ds.columns.map((col) => (
                  <option key={col.id} value={`${ds.id}::${col.id}`}>
                    {col.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      {/* Color Encoding Field */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Color By Field
        </label>
        <div className="grid grid-cols-3 gap-1">
          {(
            [
              { id: 'none', label: 'Primary Val' },
              { id: 'category', label: 'Category' },
              { id: 'metric', label: '2nd Metric' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                if (opt.id === 'none') {
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    query: {
                      ...w.query,
                      map: {
                        ...(w.query.map ?? mq),
                        colorByDimension: undefined,
                        colorByMetric: undefined,
                      },
                    },
                    style: {
                      ...w.style,
                      map: {
                        ...w.style.map,
                        colorMode:
                          w.style.map?.colorMode === 'category'
                            ? 'continuous'
                            : w.style.map?.colorMode ?? 'continuous',
                      },
                    },
                  }));
                } else if (opt.id === 'category') {
                  const cat =
                    primaryDataset.columns.find(
                      (c) => getEffectiveType(c) === 'category' || getEffectiveType(c) === 'boolean'
                    ) ?? primaryDataset.columns[0];
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    query: {
                      ...w.query,
                      map: {
                        ...(w.query.map ?? mq),
                        colorByDimension: { datasetId: primaryDataset.id, columnId: cat.id },
                        colorByMetric: undefined,
                      },
                    },
                    style: {
                      ...w.style,
                      map: { ...w.style.map, colorMode: 'category' },
                    },
                  }));
                } else {
                  const num =
                    primaryDataset.columns.find((c) => c.role === 'measure') ??
                    primaryDataset.columns[0];
                  updateWidget(widget.id, (w) => ({
                    ...w,
                    query: {
                      ...w.query,
                      map: {
                        ...(w.query.map ?? mq),
                        colorByDimension: undefined,
                        colorByMetric: {
                          id: makeId('cm'),
                          datasetId: primaryDataset.id,
                          columnId: num.id,
                          agg: num.role === 'measure' ? num.defaultAggregation : 'avg',
                          label: num.label,
                        },
                      },
                    },
                    style: {
                      ...w.style,
                      map: {
                        ...w.style.map,
                        colorMode:
                          w.style.map?.colorMode === 'category'
                            ? 'continuous'
                            : w.style.map?.colorMode ?? 'continuous',
                      },
                    },
                  }));
                }
              }}
              className={`py-1 text-[10px] font-semibold rounded-md border ${
                colorMode === opt.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {colorMode === 'category' && (
          <DatasetColumnSelect
            value={mq.colorByDimension}
            onChange={(b) => updateMapQuery({ colorByDimension: b })}
            primaryDatasetId={primaryDataset.id}
            reachableDatasets={reachableDatasets}
            placeholder="Choose category…"
            filter={(c) => {
              const t = getEffectiveType(c);
              return t === 'category' || t === 'boolean' || t === 'text';
            }}
          />
        )}

        {colorMode === 'metric' && mq.colorByMetric && (
          <div className="flex items-center gap-1.5">
            <select
              value={mq.colorByMetric.agg}
              onChange={(e) =>
                updateMapQuery({
                  colorByMetric: { ...mq.colorByMetric!, agg: e.target.value as AggregationFn },
                })
              }
              className="w-20 px-1.5 py-1.5 text-[10px] font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {AGG_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <DatasetColumnSelect
              value={{
                datasetId: mq.colorByMetric.datasetId,
                columnId: mq.colorByMetric.columnId,
              }}
              onChange={(b) => {
                if (!b) return;
                const ds = reachableDatasets.find((d) => d.id === b.datasetId);
                const col = ds?.columns.find((c) => c.id === b.columnId);
                updateMapQuery({
                  colorByMetric: {
                    ...mq.colorByMetric!,
                    datasetId: b.datasetId,
                    columnId: b.columnId,
                    label: col?.label,
                  },
                });
              }}
              primaryDatasetId={primaryDataset.id}
              reachableDatasets={reachableDatasets}
              placeholder="Choose metric…"
            />
          </div>
        )}
      </div>

      {/* Extra Tooltip Fields */}
      <div>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          Extra Tooltip Fields
        </label>
        <div className="max-h-32 overflow-y-auto space-y-1 p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
          {primaryDataset.columns.slice(0, 24).map((col) => {
            const list = mq.tooltipColumns ?? [];
            const checked = list.some(
              (b) => b.datasetId === primaryDataset.id && b.columnId === col.id
            );
            return (
              <label
                key={col.id}
                className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => {
                    const next = checked
                      ? list.filter(
                          (b) => !(b.datasetId === primaryDataset.id && b.columnId === col.id)
                        )
                      : [...list, { datasetId: primaryDataset.id, columnId: col.id }];
                    updateMapQuery({ tooltipColumns: next });
                  }}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span className="truncate">{col.label}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function MapStyleSettings({
  widget,
  updateMapStyle,
  updatePalette,
}: {
  widget: WidgetConfig;
  updateMapStyle: (patch: Partial<MapStyleConfig>) => void;
  updatePalette: (paletteKey: string) => void;
}) {
  const mq = widget.query.map;
  const ms: MapStyleConfig = widget.style.map ?? {};
  const colorMode: MapColorMode =
    ms.colorMode ?? (mq?.colorByDimension ? 'category' : 'continuous');
  const [catOptions, setCatOptions] = useState<string[]>([]);

  useEffect(() => {
    const dim = mq?.colorByDimension;
    if (!dim || colorMode !== 'category') {
      setCatOptions([]);
      return;
    }
    let alive = true;
    engineClient
      .request({ type: 'GET_FILTER_META', datasetId: dim.datasetId, columnId: dim.columnId })
      .then((meta) => {
        if (alive) setCatOptions((meta.categories ?? []).slice(0, 16).map((c) => c.value));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [mq?.colorByDimension?.datasetId, mq?.colorByDimension?.columnId, colorMode]);

  const basePal = getPalette(widget.style.palette);
  const overrides = ms.categoryColorMap ?? {};
  const contPalDef =
    MAP_CONTINUOUS_PALETTES[ms.continuousPalette ?? 'indigo'] ?? MAP_CONTINUOUS_PALETTES.indigo;
  const contColors = ms.reversePalette ? [...contPalDef.colors].reverse() : contPalDef.colors;
  const usesCoords =
    mq?.mode === 'points' || mq?.mode === 'bubble' || mq?.mode === 'hybrid' || mq?.mode === 'heatmap';

  return (
    <div className="space-y-4">
      {/* Basemap Style */}
      <div>
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
          Basemap Theme
        </label>
        <div className="grid grid-cols-4 gap-1">
          {(['auto', 'light', 'dark', 'blank'] as MapBasemap[]).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => updateMapStyle({ basemap: b })}
              className={`py-1.5 text-[10px] font-semibold capitalize rounded-lg border ${
                (ms.basemap ?? 'auto') === b
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {b}
            </button>
          ))}
        </div>
      </div>

      {/* Color Coding Mode */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-3">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Color Coding Mode
        </label>
        <div className="grid grid-cols-4 gap-1">
          {(
            [
              { id: 'fixed', label: 'Fixed' },
              { id: 'category', label: 'Category' },
              { id: 'continuous', label: 'Scale' },
              { id: 'threshold', label: 'Rules' },
            ] as const
          ).map((cm) => (
            <button
              key={cm.id}
              type="button"
              onClick={() => updateMapStyle({ colorMode: cm.id })}
              className={`py-1.5 text-[10px] font-semibold rounded-md border ${
                colorMode === cm.id
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {cm.label}
            </button>
          ))}
        </div>

        {colorMode === 'fixed' && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-600 dark:text-slate-300">Fill Color</span>
            <input
              type="color"
              value={ms.fixedColor ?? basePal.accent}
              onChange={(e) => updateMapStyle({ fixedColor: e.target.value })}
              className="w-10 h-7 rounded border border-slate-300 dark:border-slate-700 cursor-pointer bg-transparent"
            />
          </div>
        )}

        {colorMode === 'category' && (
          <div className="space-y-2.5">
            <div>
              <label className="block text-[10px] text-slate-500 mb-1">Base Palette</label>
              <div className="grid grid-cols-5 gap-1">
                {Object.entries(CHART_PALETTES).map(([key, pal]) => (
                  <button
                    key={key}
                    type="button"
                    title={pal.label}
                    onClick={() => updatePalette(key)}
                    className={`h-6 rounded-md border flex overflow-hidden ${
                      (widget.style.palette ?? 'indigo') === key
                        ? 'ring-2 ring-indigo-500 border-indigo-500'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {pal.colors.slice(0, 3).map((c) => (
                      <span key={c} className="flex-1 h-full" style={{ backgroundColor: c }} />
                    ))}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Top N Categories</label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={ms.topNCategories ?? 8}
                  onChange={(e) =>
                    updateMapStyle({ topNCategories: Math.max(2, Math.min(20, Number(e.target.value) || 8)) })
                  }
                  className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div className="flex items-end justify-between gap-2">
                <label className="text-[10px] text-slate-500">
                  Other
                  <input
                    type="color"
                    value={ms.otherColor ?? '#94a3b8'}
                    onChange={(e) => updateMapStyle({ otherColor: e.target.value })}
                    className="block w-9 h-6 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer mt-0.5"
                  />
                </label>
                <label className="text-[10px] text-slate-500">
                  Null
                  <input
                    type="color"
                    value={ms.nullColor ?? '#cbd5e1'}
                    onChange={(e) => updateMapStyle({ nullColor: e.target.value })}
                    className="block w-9 h-6 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer mt-0.5"
                  />
                </label>
              </div>
            </div>

            {catOptions.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Custom Category Colors
                  </span>
                  {Object.keys(overrides).length > 0 && (
                    <button
                      type="button"
                      onClick={() => updateMapStyle({ categoryColorMap: {} })}
                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-rose-500"
                    >
                      <RotateCcw className="w-2.5 h-2.5" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                  {catOptions.slice(0, ms.topNCategories ?? 8).map((val, idx) => (
                    <div key={val} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-slate-700 dark:text-slate-300">{val}</span>
                      <input
                        type="color"
                        value={
                          overrides[val] ??
                          STATUS_CATEGORY_COLORS[val.toLowerCase()] ??
                          basePal.colors[idx % basePal.colors.length]
                        }
                        onChange={(e) =>
                          updateMapStyle({
                            categoryColorMap: { ...overrides, [val]: e.target.value },
                          })
                        }
                        className="w-7 h-5 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {colorMode === 'continuous' && (
          <div className="space-y-2.5">
            <select
              value={ms.continuousPalette ?? 'indigo'}
              onChange={(e) => updateMapStyle({ continuousPalette: e.target.value })}
              className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {Object.entries(MAP_CONTINUOUS_PALETTES).map(([k, p]) => (
                <option key={k} value={k}>
                  {p.label}
                </option>
              ))}
            </select>
            <div
              className="h-2.5 w-full rounded-full border border-black/10"
              style={{
                background: `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1]
                  .map((t) => interpolatePaletteColor(contColors, t))
                  .join(', ')})`,
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500 mb-1">Scale Method</label>
                <select
                  value={ms.scaleMethod ?? 'linear'}
                  onChange={(e) => updateMapStyle({ scaleMethod: e.target.value as MapScaleMethod })}
                  className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="linear">Linear</option>
                  <option value="quantile">Quantile</option>
                  <option value="equal_interval">Equal Interval</option>
                  <option value="log">Logarithmic</option>
                </select>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 mt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(ms.reversePalette)}
                  onChange={(e) => updateMapStyle({ reversePalette: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Reverse</span>
              </label>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <div>
                <label className="block text-[9px] text-slate-500 mb-0.5">Clamp Min</label>
                <input
                  type="number"
                  placeholder="auto"
                  value={ms.domainMin ?? ''}
                  onChange={(e) =>
                    updateMapStyle({
                      domainMin: e.target.value === '' ? undefined : Number(e.target.value),
                    })
                  }
                  className="w-full px-1.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 mb-0.5">Midpoint</label>
                <input
                  type="number"
                  placeholder={contPalDef.diverging ? '0' : 'none'}
                  value={ms.divergingMidpoint ?? ''}
                  onChange={(e) =>
                    updateMapStyle({
                      divergingMidpoint: e.target.value === '' ? undefined : Number(e.target.value),
                    })
                  }
                  className="w-full px-1.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-[9px] text-slate-500 mb-0.5">Clamp Max</label>
                <input
                  type="number"
                  placeholder="auto"
                  value={ms.domainMax ?? ''}
                  onChange={(e) =>
                    updateMapStyle({
                      domainMax: e.target.value === '' ? undefined : Number(e.target.value),
                    })
                  }
                  className="w-full px-1.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
              </div>
            </div>
          </div>
        )}

        {colorMode === 'threshold' && (
          <div className="space-y-2">
            {(ms.thresholds ?? []).map((rule) => (
              <div key={rule.id} className="flex items-center gap-1.5">
                <input
                  type="color"
                  value={rule.color}
                  onChange={(e) =>
                    updateMapStyle({
                      thresholds: (ms.thresholds ?? []).map((r) =>
                        r.id === rule.id ? { ...r, color: e.target.value } : r
                      ),
                    })
                  }
                  className="w-7 h-6 rounded border border-slate-300 dark:border-slate-700 bg-transparent cursor-pointer shrink-0"
                />
                <input
                  type="number"
                  placeholder="≤ ∞"
                  value={rule.max ?? ''}
                  onChange={(e) =>
                    updateMapStyle({
                      thresholds: (ms.thresholds ?? []).map((r) =>
                        r.id === rule.id
                          ? { ...r, max: e.target.value === '' ? undefined : Number(e.target.value) }
                          : r
                      ),
                    })
                  }
                  className="w-20 px-1.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <input
                  type="text"
                  placeholder="Label"
                  value={rule.label ?? ''}
                  onChange={(e) =>
                    updateMapStyle({
                      thresholds: (ms.thresholds ?? []).map((r) =>
                        r.id === rule.id ? { ...r, label: e.target.value } : r
                      ),
                    })
                  }
                  className="flex-1 min-w-0 px-1.5 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateMapStyle({
                      thresholds: (ms.thresholds ?? []).filter((r) => r.id !== rule.id),
                    })
                  }
                  className="p-1 text-slate-400 hover:text-rose-500"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                const existing = ms.thresholds ?? [];
                const defaults = ['#ef4444', '#f59e0b', '#10b981', '#6366f1'];
                const next: MapThresholdRule = {
                  id: makeId('tr'),
                  color: defaults[existing.length % defaults.length],
                  max: existing.length === 0 ? 0 : undefined,
                  label: '',
                };
                updateMapStyle({ thresholds: [...existing, next] });
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <Plus className="w-3 h-3" />
              <span>Add Threshold Rule</span>
            </button>
          </div>
        )}
      </div>

      {/* Marker & Geometry Controls */}
      {usesCoords && mq?.mode !== 'heatmap' && (
        <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Markers &amp; Sizing
          </label>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                { id: 'circle', label: 'Circle' },
                { id: 'pin', label: 'Pin' },
                { id: 'diamond', label: 'Diamond' },
                { id: 'rect', label: 'Square' },
              ] as Array<{ id: MapMarkerShape; label: string }>
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => updateMapStyle({ markerShape: s.id })}
                className={`py-1 text-[10px] font-medium rounded-md border ${
                  (ms.markerShape ?? 'circle') === s.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {(
              [
                { id: 'proportional', label: 'Size by Metric (√)' },
                { id: 'fixed', label: 'Fixed Size' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => updateMapStyle({ sizeMode: s.id })}
                className={`py-1 text-[10px] font-semibold rounded-md border ${
                  (ms.sizeMode ?? 'proportional') === s.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-500">
            <label>
              Min Radius ({ms.minRadius ?? 6}px)
              <input
                type="range"
                min={2}
                max={20}
                value={ms.minRadius ?? 6}
                onChange={(e) => updateMapStyle({ minRadius: Number(e.target.value) })}
                className="w-full accent-indigo-600"
              />
            </label>
            <label>
              Max Radius ({ms.maxRadius ?? 28}px)
              <input
                type="range"
                min={8}
                max={50}
                value={ms.maxRadius ?? 28}
                onChange={(e) => updateMapStyle({ maxRadius: Number(e.target.value) })}
                className="w-full accent-indigo-600"
              />
            </label>
          </div>
        </div>
      )}

      {/* Heatmap Tuning */}
      {mq?.mode === 'heatmap' && (
        <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-500 pt-2 border-t border-slate-200 dark:border-slate-800">
          <label>
            Heat Radius ({ms.heatmapRadius ?? 18})
            <input
              type="range"
              min={6}
              max={48}
              value={ms.heatmapRadius ?? 18}
              onChange={(e) => updateMapStyle({ heatmapRadius: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </label>
          <label>
            Blur ({ms.heatmapBlur ?? 16})
            <input
              type="range"
              min={4}
              max={40}
              value={ms.heatmapBlur ?? 16}
              onChange={(e) => updateMapStyle({ heatmapBlur: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </label>
        </div>
      )}

      {/* Opacity, Stroke, Labels & Legend */}
      <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-500">
          <label>
            Fill Opacity ({Math.round((ms.fillOpacity ?? 0.85) * 100)}%)
            <input
              type="range"
              min={0.15}
              max={1}
              step={0.05}
              value={ms.fillOpacity ?? 0.85}
              onChange={(e) => updateMapStyle({ fillOpacity: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </label>
          <label>
            Border Width ({ms.strokeWidth ?? 0.8}px)
            <input
              type="range"
              min={0}
              max={3}
              step={0.2}
              value={ms.strokeWidth ?? 0.8}
              onChange={(e) => updateMapStyle({ strokeWidth: Number(e.target.value) })}
              className="w-full accent-indigo-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">Labels</label>
            <select
              value={ms.showLabels ?? 'hover'}
              onChange={(e) =>
                updateMapStyle({ showLabels: e.target.value as 'off' | 'hover' | 'always' })
              }
              className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="off">Off</option>
              <option value="hover">On Hover</option>
              <option value="always">Always</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-1">Legend Position</label>
            <select
              value={ms.legendPosition ?? 'bottom-left'}
              onChange={(e) =>
                updateMapStyle({
                  legendPosition: e.target.value as MapStyleConfig['legendPosition'],
                })
              }
              className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <option value="bottom-left">Bottom-Left</option>
              <option value="bottom-right">Bottom-Right</option>
              <option value="top-left">Top-Left</option>
              <option value="top-right">Top-Right</option>
              <option value="hidden">Hidden</option>
            </select>
          </div>
        </div>
      </div>

      {/* Viewport & Controls */}
      <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
        <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Viewport &amp; Controls
        </label>
        <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <span>Enable Pan &amp; Zoom</span>
          <input
            type="checkbox"
            checked={ms.roam ?? true}
            onChange={(e) => updateMapStyle({ roam: e.target.checked })}
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
        </label>
        <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
          <span>Show Zoom Buttons</span>
          <input
            type="checkbox"
            checked={ms.showZoomControls ?? true}
            onChange={(e) => updateMapStyle({ showZoomControls: e.target.checked })}
            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
          />
        </label>
        {ms.fitBounds === false && ms.savedCenter && (
          <div className="flex items-center justify-between rounded-lg border border-indigo-400/40 bg-indigo-500/10 px-2.5 py-1.5 text-[10px] text-indigo-700 dark:text-indigo-300">
            <span className="font-mono">
              Locked z{ms.savedZoom ?? 1} · [{ms.savedCenter[1]}, {ms.savedCenter[0]}]
            </span>
            <button
              type="button"
              onClick={() =>
                updateMapStyle({ fitBounds: true, savedCenter: undefined, savedZoom: undefined })
              }
              className="font-semibold hover:underline"
            >
              Auto-fit
            </button>
          </div>
        )}
        <p className="text-[10px] text-slate-400">
          Tip: select the map and click the crosshair icon in its top-right corner to lock the current zoom &amp; center.
        </p>
      </div>
    </div>
  );
}
