import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Crosshair,
  Info,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import { echarts, type PrismMapEChartsOption, type PrismMapSeriesOption } from '@/lib/echartsMap';
import type {
  BuiltInMapPackId,
  MapQueryResult,
  MapThresholdRule,
  WidgetConfig,
} from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import {
  MAP_CONTINUOUS_PALETTES,
  interpolatePaletteColor,
  mapContinuousValueToColor,
} from '@/engine/maps/coordParser';
import { ISO_A2_TO_A3, WORLD_NAME_ALIASES, resolveRegionMatchKey } from '@/engine/maps/geoAliases';
import {
  buildNamedGeoJsonForProperty,
  decodeTopologyOrGeoJson,
  indexParsedGeoData,
  loadBuiltInMapPack,
  type ParsedMapGeoData,
} from '@/engine/maps/mapPacks';
import { loadCustomMapPack } from '@/storage/db';
import { getPalette, STATUS_CATEGORY_COLORS } from '@/features/widgets/palettes';

export interface MapWidgetHandle {
  exportPng: (fileName: string) => void;
}

interface MapWidgetProps {
  widget: WidgetConfig;
  result: MapQueryResult;
  theme: 'light' | 'dark';
  selected?: boolean;
  presentMode?: boolean;
  onCrossFilter?: (datasetId: string, columnId: string, value: string) => void;
  onSaveViewport?: (center: [number, number], zoom: number) => void;
}

function escHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const registeredMapNames = new Set<string>();

function resolveThresholdColor(value: number, rules: MapThresholdRule[], fallback: string): string {
  const sorted = [...rules].sort((a, b) => (a.max ?? Infinity) - (b.max ?? Infinity));
  for (const r of sorted) {
    if (r.max === undefined || value <= r.max) return r.color;
  }
  return sorted[sorted.length - 1]?.color ?? fallback;
}

const LEGEND_POS_CLASSES: Record<string, string> = {
  'top-left': 'top-2 left-2',
  'top-right': 'top-2 right-11',
  'bottom-left': 'bottom-2 left-2',
  'bottom-right': 'bottom-2 right-2',
};

export const MapWidget = React.forwardRef<MapWidgetHandle, MapWidgetProps>(
  function MapWidget(
    {
      widget,
      result,
      theme,
      selected = false,
      presentMode = false,
      onCrossFilter,
      onSaveViewport,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const chartRef = useRef<echarts.ECharts | null>(null);
    const clickRef = useRef<{
      fn?: MapWidgetProps['onCrossFilter'];
      datasetId?: string;
      columnId?: string;
      mode?: string;
    }>({});

    const [geoData, setGeoData] = useState<ParsedMapGeoData | null>(null);
    const [geoError, setGeoError] = useState<string | null>(null);
    const [hiddenCats, setHiddenCats] = useState<Set<string>>(() => new Set());
    const [registeredName, setRegisteredName] = useState<string | null>(null);
    const [currentZoom, setCurrentZoom] = useState<number>(widget.style.map?.savedZoom ?? 1.05);

    const mapQuery = widget.query.map;
    const mapStyle = widget.style.map;
    const boundaryPack = mapQuery?.boundaryPack ?? 'indonesia_38_prov';
    const customPackId = mapQuery?.customPackId;
    const objectKey = mapQuery?.objectKey;
    const matchProperty =
      mapQuery?.matchProperty ??
      (boundaryPack === 'indonesia_38_prov' ? 'PROVINSI' : 'name');

    useImperativeHandle(ref, () => ({
      exportPng: (fileName: string) => {
        const inst = chartRef.current;
        if (!inst) return;
        const url = inst.getDataURL({
          type: 'png',
          pixelRatio: 2,
          backgroundColor: theme === 'dark' ? '#131924' : '#ffffff',
        });
        const a = document.createElement('a');
        a.href = url;
        a.download = `${fileName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'map'}.png`;
        a.click();
      },
    }));

    // Load TopoJSON / GeoJSON lazily
    useEffect(() => {
      let alive = true;
      setGeoError(null);
      setGeoData(null);

      const load = async () => {
        if (boundaryPack === 'custom') {
          if (!customPackId) {
            throw new Error('Select or upload a custom TopoJSON/GeoJSON map pack in the Inspector.');
          }
          const stored = await loadCustomMapPack(customPackId);
          if (!stored) throw new Error('Custom map pack not found in local storage.');
          const parsed = JSON.parse(stored.rawJson);
          const decoded = decodeTopologyOrGeoJson(parsed, objectKey ?? stored.meta.objectKey);
          return indexParsedGeoData(decoded.geoJson, decoded.availableProperties, false);
        }
        return loadBuiltInMapPack(boundaryPack as BuiltInMapPackId);
      };

      load()
        .then((data) => {
          if (!alive) return;
          setGeoData(data);
          const regKey = `prism_${boundaryPack}_${customPackId ?? ''}_${objectKey ?? ''}_${matchProperty}`;
          if (!registeredMapNames.has(regKey)) {
            const namedGeo = buildNamedGeoJsonForProperty(data.geoJson, matchProperty);
            echarts.registerMap(regKey, namedGeo as unknown as Parameters<typeof echarts.registerMap>[1]);
            registeredMapNames.add(regKey);
          }
          setRegisteredName(regKey);
        })
        .catch((err) => {
          if (!alive) return;
          setGeoError(err instanceof Error ? err.message : String(err));
        });

      return () => {
        alive = false;
      };
    }, [boundaryPack, customPackId, objectKey, matchProperty]);

    // Initialize ECharts canvas instance once
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const chart = echarts.init(el, undefined, { renderer: 'canvas' });
      chartRef.current = chart;

      chart.on('click', (params) => {
        const info = clickRef.current;
        if (!info.fn || !info.datasetId || !info.columnId) return;
        const dataObj =
          params.data && typeof params.data === 'object'
            ? (params.data as { filterValue?: string })
            : undefined;
        const val = dataObj?.filterValue ?? params.name;
        if (!val || val === 'Other' || val === '(Blank)') return;
        params.event?.event?.stopPropagation?.();
        info.fn(info.datasetId, info.columnId, val);
      });

      chart.on('georoam', () => {
        const opt = chart.getOption() as { geo?: Array<{ zoom?: number }> };
        const z = opt.geo?.[0]?.zoom;
        if (typeof z === 'number' && Number.isFinite(z)) setCurrentZoom(z);
      });

      const obs = new ResizeObserver(() => chart.resize());
      obs.observe(el);
      return () => {
        obs.disconnect();
        chart.dispose();
        chartRef.current = null;
      };
    }, []);

    // Reset hidden categories when color dimension changes
    useEffect(() => {
      setHiddenCats(new Set());
    }, [mapQuery?.colorByDimension?.datasetId, mapQuery?.colorByDimension?.columnId]);

    // Compute category palette + matching + duplicate diagnostics
    const computed = useMemo(() => {
      const palette = getPalette(widget.style.palette);
      const colorMode = mapStyle?.colorMode ?? (result.categories.length > 0 ? 'category' : 'continuous');
      const topN = Math.max(2, Math.min(20, mapStyle?.topNCategories ?? 8));
      const otherColor = mapStyle?.otherColor ?? '#94a3b8';
      const nullColor = mapStyle?.nullColor ?? '#cbd5e1';
      const fixedColor = mapStyle?.fixedColor ?? palette.accent;
      const overrides = mapStyle?.categoryColorMap ?? {};

      const topCats = result.categories.slice(0, topN);
      const topCatSet = new Set(topCats.map((c) => c.value));
      const catColorLookup = new Map<string, string>();
      topCats.forEach((cat, idx) => {
        const manual = overrides[cat.value];
        const statusDefault = STATUS_CATEGORY_COLORS[cat.value.toLowerCase()];
        catColorLookup.set(
          cat.value,
          manual ?? statusDefault ?? palette.colors[idx % palette.colors.length]
        );
      });

      const getCategoryColor = (rawCat?: string): { bucket: string; color: string } => {
        if (!rawCat || rawCat === '(Blank)') return { bucket: '(Blank)', color: nullColor };
        if (topCatSet.has(rawCat)) {
          return { bucket: rawCat, color: catColorLookup.get(rawCat) ?? fixedColor };
        }
        return { bucket: 'Other', color: overrides.Other ?? otherColor };
      };

      const contPalDef =
        MAP_CONTINUOUS_PALETTES[mapStyle?.continuousPalette ?? 'indigo'] ??
        MAP_CONTINUOUS_PALETTES.indigo;
      const contColors = mapStyle?.reversePalette
        ? [...contPalDef.colors].reverse()
        : contPalDef.colors;

      const usesColorMetric = Boolean(mapQuery?.colorByMetric);
      const rawMin = usesColorMetric ? result.colorValueMin : result.valueMin;
      const rawMax = usesColorMetric ? result.colorValueMax : result.valueMax;
      const domMin =
        mapStyle?.domainMin !== undefined && Number.isFinite(mapStyle.domainMin)
          ? mapStyle.domainMin
          : rawMin ?? 0;
      const domMax =
        mapStyle?.domainMax !== undefined && Number.isFinite(mapStyle.domainMax)
          ? mapStyle.domainMax
          : rawMax ?? 1;

      const thresholdRules = mapStyle?.thresholds ?? [];

      const getNumericColor = (num: number | null | undefined): string => {
        if (num === null || num === undefined || !Number.isFinite(num)) return nullColor;
        if (colorMode === 'threshold' && thresholdRules.length > 0) {
          return resolveThresholdColor(num, thresholdRules, fixedColor);
        }
        return mapContinuousValueToColor({
          value: num,
          min: domMin,
          max: domMax,
          colors: contColors,
          method: mapStyle?.scaleMethod ?? 'linear',
          breaks: result.quantileBreaks,
          midpoint:
            mapStyle?.divergingMidpoint !== undefined
              ? mapStyle.divergingMidpoint
              : contPalDef.diverging
                ? 0
                : undefined,
        });
      };

      // Region matching against the active map pack
      const canonicalKeys = geoData?.featureKeysByProperty[matchProperty] ?? [];
      const duplicateKeys = geoData?.duplicateKeysByProperty[matchProperty] ?? [];
      const matchedRegions: Array<{
        featureName: string;
        rawKey: string;
        value: number | null;
        colorVal: number | null | undefined;
        colorCategory?: string;
        color: string;
        count: number;
        extras: Array<{ label: string; value: string }>;
      }> = [];
      const unmatchedRegionSamples: string[] = [];
      let unmatchedRegionCount = 0;

      if (geoData && (result.mode === 'choropleth' || result.mode === 'hybrid')) {
        for (const r of result.regions) {
          let hit = resolveRegionMatchKey(r.rawKey, canonicalKeys, boundaryPack, matchProperty);
          // Bonus fallback: allow ISO-A2/ISO-A3 codes when World pack matches by `name`
          if (!hit && boundaryPack === 'world_110m' && matchProperty === 'name' && geoData.isoLookupForWorld) {
            const upper = r.rawKey.trim().toUpperCase();
            const fromA3 = geoData.isoLookupForWorld.get(upper);
            const fromA2 = ISO_A2_TO_A3[upper]
              ? geoData.isoLookupForWorld.get(ISO_A2_TO_A3[upper])
              : undefined;
            const fromAlias = WORLD_NAME_ALIASES[r.rawKey.trim().toLowerCase()];
            hit = fromA3 ?? fromA2 ?? (fromAlias && canonicalKeys.includes(fromAlias) ? fromAlias : null);
          }

          if (!hit) {
            unmatchedRegionCount++;
            if (unmatchedRegionSamples.length < 5) unmatchedRegionSamples.push(r.rawKey);
            continue;
          }

          const numForColor = usesColorMetric ? r.colorValue : r.value;
          const color =
            colorMode === 'fixed'
              ? fixedColor
              : colorMode === 'category'
                ? getCategoryColor(r.colorCategory).color
                : getNumericColor(numForColor);

          matchedRegions.push({
            featureName: hit,
            rawKey: r.rawKey,
            value: r.value,
            colorVal: numForColor,
            colorCategory: r.colorCategory,
            color,
            count: r.count,
            extras: r.extras,
          });
        }
      }

      const legendItems =
        colorMode === 'category'
          ? [
              ...topCats.map((c) => ({
                label: c.value,
                color: catColorLookup.get(c.value) ?? fixedColor,
                count: c.count,
              })),
              ...(result.categories.length > topN
                ? [
                    {
                      label: 'Other',
                      color: overrides.Other ?? otherColor,
                      count: result.categories
                        .slice(topN)
                        .reduce((s, x) => s + x.count, 0),
                    },
                  ]
                : []),
            ]
          : [];

      return {
        colorMode,
        fixedColor,
        contColors,
        domMin,
        domMax,
        thresholdRules,
        getCategoryColor,
        getNumericColor,
        matchedRegions,
        unmatchedRegionCount,
        unmatchedRegionSamples,
        duplicateKeys,
        legendItems,
        usesColorMetric,
      };
    }, [widget.style.palette, mapStyle, mapQuery?.colorByMetric, result, geoData, boundaryPack, matchProperty]);

    // Update click handler metadata
    const activeFilterBinding =
      result.mode === 'choropleth'
        ? mapQuery?.regionColumn ?? widget.query.dimension
        : mapQuery?.groupByKey ?? mapQuery?.colorByDimension ?? mapQuery?.regionColumn;
    clickRef.current = {
      fn: onCrossFilter,
      datasetId: activeFilterBinding?.datasetId,
      columnId: activeFilterBinding?.columnId,
      mode: result.mode,
    };

    // Push ECharts option
    useEffect(() => {
      const chart = chartRef.current;
      if (!chart || !registeredName || !geoData) return;

      const basemapMode = mapStyle?.basemap ?? 'auto';
      const isDark = basemapMode === 'dark' || (basemapMode === 'auto' && theme === 'dark');
      const isBlank = basemapMode === 'blank';

      const landFill = isBlank
        ? 'transparent'
        : isDark
          ? '#1e293b'
          : '#eef2f6';
      const landBorder = isBlank
        ? 'transparent'
        : mapStyle?.strokeColor ?? (isDark ? '#334155' : '#cbd5e1');
      const borderWidth = isBlank ? 0 : Math.max(0.25, Math.min(3, mapStyle?.strokeWidth ?? 0.8));
      const hoverFill = isDark ? '#334155' : '#e0e7ff';
      const labelColor = isDark ? '#e2e8f0' : '#0f172a';
      const tooltipBg = isDark ? '#151c29' : '#ffffff';
      const tooltipBorder = isDark ? '#2c3a52' : '#e2e8f0';
      const tooltipText = isDark ? '#f1f5f9' : '#0f172a';

      const opacity = Math.max(0.15, Math.min(1, mapStyle?.fillOpacity ?? 0.85));
      const sizeMode = mapStyle?.sizeMode ?? (result.mode === 'points' ? 'fixed' : 'proportional');
      const minR = Math.max(2, Math.min(24, mapStyle?.minRadius ?? 6));
      const maxR = Math.max(minR, Math.min(54, mapStyle?.maxRadius ?? 28));
      const showLabels = mapStyle?.showLabels ?? 'hover';
      const markerShape = mapStyle?.markerShape ?? 'circle';
      const roam = mapStyle?.roam ?? true;

      const vMin = result.valueMin ?? 0;
      const vMax = result.valueMax ?? 1;

      const calcSize = (val: number | null) => {
        if (sizeMode === 'fixed' || result.mode === 'points') return minR * 1.4;
        if (val === null || !Number.isFinite(val)) return minR;
        if (vMax <= vMin) return (minR + maxR) / 2;
        // Square-root scaling preserves perceptual area proportionality
        const t = Math.max(0, Math.min(1, (val - vMin) / (vMax - vMin)));
        return minR + Math.sqrt(t) * (maxR - minR);
      };

      const series: PrismMapSeriesOption[] = [];

      // Choropleth regions shaded directly onto the geo layer via regions[]
      const geoRegions: Array<{
        name: string;
        itemStyle: { areaColor: string; opacity?: number; borderColor?: string; borderWidth?: number };
        label?: { show: boolean; color: string; fontSize: number };
      }> = [];

      if (result.mode === 'choropleth' || result.mode === 'hybrid') {
        const regionColorByFeature = new Map<string, typeof computed.matchedRegions[number]>();
        for (const mr of computed.matchedRegions) {
          if (
            computed.colorMode === 'category' &&
            mr.colorCategory &&
            hiddenCats.has(computed.getCategoryColor(mr.colorCategory).bucket)
          ) {
            continue;
          }
          // For hybrid mode keep regions slightly softer so overlaid bubbles pop clearly
          regionColorByFeature.set(mr.featureName, mr);
          geoRegions.push({
            name: mr.featureName,
            itemStyle: {
              areaColor: mr.color,
              opacity: result.mode === 'hybrid' ? Math.min(0.45, opacity) : opacity,
              borderColor: landBorder,
              borderWidth,
            },
          });
        }

        // Add interactive `map` series bound to geoIndex=0 for crisp hover tooltips & click cross-filtering
        series.push({
          type: 'map',
          name: result.metricLabel,
          map: registeredName,
          geoIndex: 0,
          data: Array.from(regionColorByFeature.values()).map((mr) => ({
            name: mr.featureName,
            value: mr.value ?? 0,
            rawKey: mr.rawKey,
            colorCategory: mr.colorCategory,
            colorVal: mr.colorVal,
            rowCount: mr.count,
            extras: mr.extras,
            filterValue: mr.rawKey,
          })),
        });
      }

      // Heatmap layer
      if (result.mode === 'heatmap' && result.points.length > 0) {
        const hRadius = mapStyle?.heatmapRadius ?? 18;
        const hBlur = mapStyle?.heatmapBlur ?? 16;
        series.push({
          type: 'heatmap',
          name: result.metricLabel,
          coordinateSystem: 'geo',
          pointSize: hRadius,
          blurSize: hBlur,
          data: result.points.map((pt) => [pt.lon, pt.lat, pt.value ?? 1]),
        });
      }

      // Point / Bubble / Hybrid scatter overlay
      if (
        (result.mode === 'points' || result.mode === 'bubble' || result.mode === 'hybrid') &&
        result.points.length > 0
      ) {
        const visiblePts = result.points.filter((pt) => {
          if (computed.colorMode !== 'category') return true;
          return !hiddenCats.has(computed.getCategoryColor(pt.colorCategory).bucket);
        });

        series.push({
          type: 'scatter',
          name: result.metricLabel,
          coordinateSystem: 'geo',
          symbol: markerShape,
          large: visiblePts.length > 1500,
          largeThreshold: 1500,
          data: visiblePts.map((pt) => {
            const colorVal = computed.usesColorMetric ? pt.colorValue : pt.value;
            const fill =
              computed.colorMode === 'fixed'
                ? computed.fixedColor
                : computed.colorMode === 'category'
                  ? computed.getCategoryColor(pt.colorCategory).color
                  : computed.getNumericColor(colorVal);
            return {
              name: pt.label,
              value: [pt.lon, pt.lat, pt.value ?? 0],
              symbolSize: calcSize(pt.value),
              itemStyle: {
                color: fill,
                opacity,
                borderColor: isDark ? '#0f172a' : '#ffffff',
                borderWidth: mapStyle?.strokeWidth !== undefined ? Math.min(3, mapStyle.strokeWidth) : 1,
              },
              label:
                showLabels === 'always'
                  ? {
                      show: true,
                      position: 'top',
                      formatter: '{b}',
                      color: labelColor,
                      fontSize: 10,
                      textBorderColor: isDark ? '#0f172a' : '#ffffff',
                      textBorderWidth: 2,
                    }
                  : { show: false },
              colorCategory: pt.colorCategory,
              colorVal,
              rowCount: pt.count,
              extras: pt.extras,
              filterValue: pt.filterValue ?? pt.label,
            };
          }),
        });
      }

      const fitBounds = mapStyle?.fitBounds !== false;
      const option: PrismMapEChartsOption = {
        animationDuration: 260,
        tooltip: {
          trigger: 'item',
          backgroundColor: tooltipBg,
          borderColor: tooltipBorder,
          textStyle: { color: tooltipText, fontSize: 12 },
          formatter: (params: unknown) => {
            const p = params as {
              componentSubType?: string;
              name?: string;
              value?: number | [number, number, number];
              color?: string;
              data?: {
                rawKey?: string;
                colorCategory?: string;
                colorVal?: number | null;
                rowCount?: number;
                extras?: Array<{ label: string; value: string }>;
              };
            };
            if (!p?.data && p.componentSubType !== 'heatmap') {
              return `<div style="font-weight:600">${escHtml(p?.name ?? '')}</div><div style="opacity:.65;font-size:11px">No data</div>`;
            }
            if (p.componentSubType === 'heatmap' && Array.isArray(p.value)) {
              const [lon, lat, w] = p.value;
              return `<div style="font-weight:600">${escHtml(result.metricLabel)}: ${escHtml(formatValue(w, result.semanticType, result.format))}</div>
                <div style="font-size:10px;opacity:.7;font-family:monospace">${lat.toFixed(4)}, ${lon.toFixed(4)}</div>`;
            }
            const d = p.data!;
            const title = escHtml(d.rawKey ?? p.name ?? '');
            const primaryVal = Array.isArray(p.value) ? p.value[2] : p.value;
            const lines: string[] = [
              `<div style="font-weight:700;margin-bottom:4px">${title}</div>`,
              `<div>${escHtml(result.metricLabel)}: <strong style="font-family:monospace">${escHtml(formatValue(primaryVal, result.semanticType, result.format))}</strong></div>`,
            ];
            if (Array.isArray(p.value) && p.value.length >= 2) {
              lines.push(
                `<div style="font-size:10px;opacity:.68;font-family:monospace">Lat ${p.value[1].toFixed(4)}, Lon ${p.value[0].toFixed(4)}</div>`
              );
            }
            if (d.colorCategory) {
              lines.push(
                `<div style="margin-top:2px;font-size:11px">${escHtml(result.colorDimensionLabel ?? 'Category')}: <span style="font-weight:600">${escHtml(d.colorCategory)}</span></div>`
              );
            }
            if (computed.usesColorMetric && d.colorVal !== undefined && d.colorVal !== null) {
              lines.push(
                `<div style="font-size:11px">${escHtml(result.colorMetricLabel ?? 'Color')}: <strong style="font-family:monospace">${escHtml(formatValue(d.colorVal, result.colorMetricType ?? 'number', result.colorMetricFormat))}</strong></div>`
              );
            }
            if (d.rowCount && d.rowCount > 1) {
              lines.push(`<div style="font-size:10px;opacity:.7">${d.rowCount.toLocaleString()} rows grouped</div>`);
            }
            if (d.extras && d.extras.length > 0) {
              lines.push('<div style="margin-top:4px;padding-top:4px;border-top:1px solid rgba(148,163,184,0.25);font-size:10px">');
              for (const ex of d.extras.slice(0, 5)) {
                lines.push(`<div><span style="opacity:.7">${escHtml(ex.label)}:</span> ${escHtml(ex.value)}</div>`);
              }
              lines.push('</div>');
            }
            return lines.join('');
          },
        },
        geo: {
          map: registeredName,
          roam,
          scaleLimit: { min: 0.7, max: 24 },
          ...(!fitBounds && mapStyle?.savedCenter
            ? { center: mapStyle.savedCenter }
            : {}),
          ...(!fitBounds && mapStyle?.savedZoom
            ? { zoom: mapStyle.savedZoom }
            : { zoom: 1.0 }),
          layoutCenter: ['50%', '52%'],
          layoutSize: '96%',
          itemStyle: {
            areaColor: landFill,
            borderColor: landBorder,
            borderWidth,
          },
          emphasis: {
            itemStyle: {
              areaColor: hoverFill,
              borderColor: isDark ? '#818cf8' : '#4f46e5',
              borderWidth: Math.max(1.2, borderWidth),
            },
            label: {
              show: showLabels !== 'off',
              color: labelColor,
              fontSize: 10,
            },
          },
          label: {
            show: showLabels === 'always' && result.mode === 'choropleth',
            color: labelColor,
            fontSize: 9,
          },
          regions: geoRegions,
        },
        ...(result.mode === 'heatmap'
          ? {
              visualMap: {
                show: false,
                min: result.valueMin ?? 0,
                max: Math.max((result.valueMin ?? 0) + 1, result.valueMax ?? 1),
                calculable: false,
                inRange: {
                  color: computed.contColors,
                },
              },
            }
          : {}),
        series,
      };

      chart.setOption(option, true);
    }, [registeredName, geoData, result, mapStyle, theme, computed, hiddenCats, boundaryPack]);

    const handleZoom = (factor: number) => {
      const chart = chartRef.current;
      if (!chart) return;
      const opt = chart.getOption() as { geo?: Array<{ zoom?: number }> };
      const z = opt.geo?.[0]?.zoom ?? 1.1;
      const next = Math.max(0.7, Math.min(24, Number((z * factor).toFixed(2))));
      setCurrentZoom(next);
      chart.setOption({ geo: [{ zoom: next }] });
    };

    const handleResetView = () => {
      const chart = chartRef.current;
      if (!chart) return;
      setCurrentZoom(1.0);
      chart.setOption({
        geo: [{ zoom: 1.0, center: undefined, layoutCenter: ['50%', '52%'], layoutSize: '96%' }],
      });
    };

    const handleCaptureView = () => {
      const chart = chartRef.current;
      if (!chart || !onSaveViewport) return;
      const opt = chart.getOption() as { geo?: Array<{ zoom?: number; center?: [number, number] }> };
      const geo = opt.geo?.[0];
      if (!geo?.center && !geo?.zoom) return;
      const center: [number, number] =
        Array.isArray(geo?.center) && geo.center.length === 2
          ? [Number(geo.center[0].toFixed(4)), Number(geo.center[1].toFixed(4))]
          : boundaryPack === 'indonesia_38_prov'
            ? [118.0, -2.5]
            : [10, 15];
      onSaveViewport(center, Number((geo?.zoom ?? currentZoom).toFixed(2)));
    };

    const legendPos = mapStyle?.legendPosition ?? 'bottom-left';
    const showLegend = (widget.style.showLegend ?? true) && legendPos !== 'hidden';
    const totalSkipped =
      result.skippedNullCount + result.skippedInvalidCount + result.skippedNullIslandCount;

    const noDataHint =
      result.mode === 'choropleth'
        ? result.regions.length === 0
        : result.mode === 'hybrid'
          ? result.regions.length === 0 && result.points.length === 0
          : result.points.length === 0;

    return (
      <div className="relative h-full w-full flex flex-col overflow-hidden">
        {geoError ? (
          <div className="h-full flex items-center justify-center p-4 text-center">
            <div className="max-w-xs space-y-1.5">
              <AlertTriangle className="w-5 h-5 text-amber-500 mx-auto" />
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Could not load map boundary
              </div>
              <p className="text-[11px] text-slate-500">{geoError}</p>
            </div>
          </div>
        ) : !registeredName ? (
          <div className="h-full flex items-center justify-center gap-2 text-xs text-slate-400">
            <div className="w-4 h-4 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
            <span>Loading {boundaryPack === 'indonesia_38_prov' ? 'Indonesia' : 'map'} geometry…</span>
          </div>
        ) : null}

        <div
          ref={containerRef}
          className={`flex-1 w-full min-h-[160px] ${!registeredName || geoError ? 'hidden' : ''}`}
        />

        {/* Empty bindings hint */}
        {registeredName && !geoError && noDataHint && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/85 dark:bg-slate-900/85 backdrop-blur-sm px-4 py-3 text-center text-[11px] text-slate-500 dark:text-slate-300 shadow-sm">
              {result.mode === 'choropleth'
                ? 'Select a Region / Province / Country column in the Widget Inspector to shade map regions.'
                : 'Select Latitude & Longitude columns (or a Combined Coord column) in the Widget Inspector to plot locations.'}
            </div>
          </div>
        )}

        {/* Map Zoom & Capture View Controls */}
        {registeredName && !geoError && (mapStyle?.showZoomControls ?? true) && (
          <div className="absolute top-2 right-2 flex flex-col gap-1 z-10">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleZoom(1.35);
              }}
              title="Zoom in"
              className="w-7 h-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleZoom(1 / 1.35);
              }}
              title="Zoom out"
              className="w-7 h-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 shadow-sm"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleResetView();
              }}
              title="Reset view"
              className="w-7 h-7 flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 text-slate-600 dark:text-slate-300 hover:border-indigo-400 hover:text-indigo-600 shadow-sm"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
            {selected && !presentMode && onSaveViewport && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCaptureView();
                }}
                title="Save current zoom & position as default view"
                className="w-7 h-7 flex items-center justify-center rounded-lg border border-indigo-400/70 bg-indigo-50/95 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 shadow-sm"
              >
                <Crosshair className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Interactive Legend (Categorical / Continuous / Threshold) */}
        {registeredName && !geoError && showLegend && !noDataHint && (
          <div
            onClick={(e) => e.stopPropagation()}
            className={`absolute ${LEGEND_POS_CLASSES[legendPos] ?? 'bottom-2 left-2'} z-10 max-w-[210px] rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/90 dark:bg-slate-900/88 backdrop-blur-sm px-2.5 py-2 shadow-sm`}
          >
            {computed.colorMode === 'category' && computed.legendItems.length > 0 && (
              <div className="space-y-1 max-h-40 overflow-y-auto">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                  {result.colorDimensionLabel ?? 'Category'}
                </div>
                {computed.legendItems.map((item) => {
                  const hidden = hiddenCats.has(item.label);
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() =>
                        setHiddenCats((prev) => {
                          const next = new Set(prev);
                          if (next.has(item.label)) next.delete(item.label);
                          else next.add(item.label);
                          return next;
                        })
                      }
                      className={`w-full flex items-center justify-between gap-2 text-[11px] text-left rounded px-1 py-0.5 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                        hidden ? 'opacity-40 line-through' : ''
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="truncate text-slate-700 dark:text-slate-200">{item.label}</span>
                      </span>
                      <span className="text-[9px] font-mono text-slate-400 shrink-0">{item.count}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {computed.colorMode === 'continuous' && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                  {computed.usesColorMetric ? result.colorMetricLabel : result.metricLabel}
                </div>
                <div
                  className="h-2 w-36 rounded-full border border-black/5"
                  style={{
                    background: `linear-gradient(to right, ${[0, 0.25, 0.5, 0.75, 1]
                      .map((t) => interpolatePaletteColor(computed.contColors, t))
                      .join(', ')})`,
                  }}
                />
                <div className="flex items-center justify-between text-[9px] font-mono text-slate-500 dark:text-slate-400">
                  <span>
                    {formatValue(
                      computed.domMin,
                      computed.usesColorMetric ? result.colorMetricType ?? 'number' : result.semanticType,
                      computed.usesColorMetric ? result.colorMetricFormat : result.format,
                      true
                    )}
                  </span>
                  <span>
                    {formatValue(
                      computed.domMax,
                      computed.usesColorMetric ? result.colorMetricType ?? 'number' : result.semanticType,
                      computed.usesColorMetric ? result.colorMetricFormat : result.format,
                      true
                    )}
                  </span>
                </div>
              </div>
            )}

            {computed.colorMode === 'threshold' && computed.thresholdRules.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 truncate">
                  Thresholds
                </div>
                {[...computed.thresholdRules]
                  .sort((a, b) => (a.max ?? Infinity) - (b.max ?? Infinity))
                  .map((r, i, arr) => {
                    const prev = i > 0 ? arr[i - 1].max : undefined;
                    const autoLbl =
                      r.label?.trim() ||
                      (r.max === undefined
                        ? `> ${prev ?? 0}`
                        : prev === undefined
                          ? `≤ ${r.max}`
                          : `${prev} – ${r.max}`);
                    return (
                      <div key={r.id} className="flex items-center gap-1.5 text-[10px] text-slate-600 dark:text-slate-300">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="truncate">{autoLbl}</span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
        )}

        {/* Data Hygiene & Match Diagnostics Pills */}
        {registeredName && !geoError && (
          <div className="pointer-events-none absolute bottom-2 right-2 z-10 flex flex-wrap justify-end gap-1 max-w-[65%]">
            {computed.duplicateKeys.length > 0 && (
              <span
                title={`Selected match property "${matchProperty}" has duplicate keys in this map pack: ${computed.duplicateKeys.join(', ')}. Switch to PROVINSI or id for unique matching.`}
                className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/40 text-[10px] font-semibold backdrop-blur-sm"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                <span>Dup {matchProperty}: {computed.duplicateKeys.join(', ')}</span>
              </span>
            )}
            {computed.unmatchedRegionCount > 0 && (
              <span
                title={`Unmatched values: ${computed.unmatchedRegionSamples.join(', ')}`}
                className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-medium backdrop-blur-sm"
              >
                <Info className="w-2.5 h-2.5" />
                <span>{computed.unmatchedRegionCount} unmatched</span>
              </span>
            )}
            {totalSkipped > 0 && (
              <span
                title={`Skipped: ${result.skippedNullCount} missing, ${result.skippedInvalidCount} out-of-range, ${result.skippedNullIslandCount} at (0,0)`}
                className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/25 text-[10px] font-medium backdrop-blur-sm"
              >
                <span>{totalSkipped.toLocaleString()} skipped</span>
              </span>
            )}
            {result.sampled && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[10px] font-medium backdrop-blur-sm">
                <span>Sampled {result.points.length.toLocaleString()} pts</span>
              </span>
            )}
          </div>
        )}
      </div>
    );
  }
);
