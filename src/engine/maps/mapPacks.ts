import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection, Geometry } from 'geojson';
import type { BuiltInMapPackId, CustomMapPackMeta } from '@/types/schema';
import { makeId } from '@/engine/utils/formatters';
export { BUILT_IN_MAP_PACKS, type BuiltInMapPackDef } from '@/engine/maps/mapPackMeta';

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024; // 12 MB safety cap
const MAX_FEATURES = 2500;
const UNSAFE_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

type Pos = [number, number];

function samePos(a: Pos, b: Pos): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function closeRing(ring: Pos[]): Pos[] {
  if (ring.length === 0) return ring;
  if (!samePos(ring[0], ring[ring.length - 1])) {
    return [...ring, [ring[0][0], ring[0][1]]];
  }
  return ring;
}

/**
 * Splits Polygon / MultiPolygon outer rings that cross the antimeridian (±180° longitude)
 * into clean Eastern (<= +180°) and Western (>= -180°) closed polygons so flat Canvas
 * renderers (ECharts geo) never draw horizontal "scratch lines" across the world map.
 */
function splitRingAtAntimeridian(ring: Pos[]): Pos[][] {
  if (ring.length < 4) return [ring];
  let jumpCount = 0;
  for (let i = 1; i < ring.length; i++) {
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) jumpCount++;
  }
  if (jumpCount === 0) return [ring];

  // Polar wrap-around ring (odd number of jumps, e.g. Antarctica): leave intact so it stays filled
  if (jumpCount % 2 !== 0) return [ring];

  const segments: Pos[][] = [];
  let current: Pos[] = [ring[0]];

  for (let i = 1; i < ring.length; i++) {
    const p1 = ring[i - 1];
    const p2 = ring[i];
    const dl = p2[0] - p1[0];

    if (Math.abs(dl) > 180) {
      let exitLon: number;
      let enterLon: number;
      let d1: number;
      let d2: number;
      if (p1[0] >= 0 && p2[0] < 0) {
        // Crossing eastwards +180° -> -180°
        exitLon = 180;
        enterLon = -180;
        d1 = 180 - p1[0];
        d2 = 180 + p2[0];
      } else {
        // Crossing westwards -180° -> +180°
        exitLon = -180;
        enterLon = 180;
        d1 = 180 + p1[0];
        d2 = 180 - p2[0];
      }
      const denom = d1 + d2;
      const t = denom > 0 ? d1 / denom : 0;
      const crossLat = p1[1] + t * (p2[1] - p1[1]);
      current.push([exitLon, crossLat]);
      segments.push(current);
      current = [[enterLon, crossLat], p2];
    } else {
      current.push(p2);
    }
  }
  segments.push(current);

  // Merge closing segment back into opening segment if ring did not jump right at its seam
  if (segments.length >= 2) {
    const first = segments[0];
    const last = segments[segments.length - 1];
    if (samePos(last[last.length - 1], first[0])) {
      segments[0] = [...last, ...first.slice(1)];
      segments.pop();
    }
  }

  return segments
    .filter((seg) => seg.length >= 3)
    .map((seg) => closeRing(seg));
}

function fixAntimeridianGeometry(geom: Geometry): Geometry {
  if (geom.type === 'Polygon') {
    const [outer, ...holes] = geom.coordinates as Pos[][];
    const splitOuters = splitRingAtAntimeridian(outer);
    if (splitOuters.length === 1) return geom;
    return {
      type: 'MultiPolygon',
      coordinates: splitOuters.map((ring, idx) => (idx === 0 && holes.length > 0 ? [ring, ...holes] : [ring])),
    };
  }
  if (geom.type === 'MultiPolygon') {
    let changed = false;
    const nextPolys: Pos[][][] = [];
    for (const poly of geom.coordinates as Pos[][][]) {
      const [outer, ...holes] = poly;
      const splitOuters = splitRingAtAntimeridian(outer);
      if (splitOuters.length === 1) {
        nextPolys.push(poly);
      } else {
        changed = true;
        splitOuters.forEach((ring, idx) => {
          nextPolys.push(idx === 0 && holes.length > 0 ? [ring, ...holes] : [ring]);
        });
      }
    }
    return changed ? { type: 'MultiPolygon', coordinates: nextPolys } : geom;
  }
  return geom;
}

export interface ParsedMapGeoData {
  geoJson: FeatureCollection<Geometry, Record<string, unknown>>;
  availableProperties: string[];
  featureKeysByProperty: Record<string, string[]>;
  duplicateKeysByProperty: Record<string, string[]>;
  isoLookupForWorld?: Map<string, string>; // a3/a2/id -> name for fuzzy world matching
}

function sanitizeProps(obj: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    if (UNSAFE_JSON_KEYS.has(k)) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    }
  }
  return out;
}

export function decodeTopologyOrGeoJson(
  raw: unknown,
  objectKey?: string
): {
  geoJson: FeatureCollection<Geometry, Record<string, unknown>>;
  availableObjectKeys: string[];
  chosenObjectKey?: string;
  availableProperties: string[];
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Map file must be a valid TopoJSON or GeoJSON object.');
  }

  const typed = raw as { type?: string; objects?: Record<string, unknown>; features?: unknown[] };
  let fc: FeatureCollection<Geometry, Record<string, unknown>>;
  let availableObjectKeys: string[] = [];
  let chosenObjectKey: string | undefined;

  if (typed.type === 'Topology' && typed.objects && typeof typed.objects === 'object') {
    availableObjectKeys = Object.keys(typed.objects).filter((k) => !UNSAFE_JSON_KEYS.has(k));
    if (availableObjectKeys.length === 0) {
      throw new Error('TopoJSON has no geometry objects.');
    }
    chosenObjectKey =
      objectKey && availableObjectKeys.includes(objectKey) ? objectKey : availableObjectKeys[0];
    const obj = typed.objects[chosenObjectKey] as GeometryCollection;
    const converted = feature(typed as unknown as Topology, obj) as unknown as FeatureCollection<
      Geometry,
      Record<string, unknown>
    >;
    fc = converted;
  } else if (typed.type === 'FeatureCollection' && Array.isArray(typed.features)) {
    fc = typed as unknown as FeatureCollection<Geometry, Record<string, unknown>>;
  } else {
    throw new Error('Unsupported format. Upload a TopoJSON ("Topology") or GeoJSON ("FeatureCollection").');
  }

  if (!Array.isArray(fc.features) || fc.features.length === 0) {
    throw new Error('Map geometry contains zero features.');
  }
  if (fc.features.length > MAX_FEATURES) {
    throw new Error(`Too many map features (${fc.features.length.toLocaleString()}). Maximum supported is ${MAX_FEATURES.toLocaleString()}.`);
  }

  const propSet = new Set<string>();
  let hasId = false;

  const cleanFeatures = fc.features.map((f, idx) => {
    const props = sanitizeProps(f.properties);
    if (f.id !== undefined && f.id !== null && String(f.id) !== '') {
      hasId = true;
      props.id = String(f.id);
    } else if (props.id !== undefined) {
      hasId = true;
      props.id = String(props.id);
    }
    for (const k of Object.keys(props)) {
      if (k !== 'id') propSet.add(k);
    }
    // Guarantee `name` doesn't vanish if no properties exist
    if (Object.keys(props).length === 0) {
      props.name = `Feature ${idx + 1}`;
      propSet.add('name');
    }
    return {
      ...f,
      id: props.id as string | undefined,
      properties: props,
      geometry: f.geometry ? fixAntimeridianGeometry(f.geometry) : f.geometry,
    };
  });

  const preferredOrder = ['PROVINSI', 'name', 'a3', 'NAME', 'ADM1_NAME', 'KODE_PROV'];
  const sortedProps = Array.from(propSet).sort((a, b) => {
    const ia = preferredOrder.indexOf(a);
    const ib = preferredOrder.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    return a.localeCompare(b);
  });
  if (hasId && !sortedProps.includes('id')) sortedProps.push('id');

  return {
    geoJson: { type: 'FeatureCollection', features: cleanFeatures },
    availableObjectKeys,
    chosenObjectKey,
    availableProperties: sortedProps,
  };
}

export function indexParsedGeoData(
  geoJson: FeatureCollection<Geometry, Record<string, unknown>>,
  availableProperties: string[],
  isWorld = false
): ParsedMapGeoData {
  const featureKeysByProperty: Record<string, string[]> = {};
  const duplicateKeysByProperty: Record<string, string[]> = {};

  for (const prop of availableProperties) {
    const seen = new Map<string, number>();
    const keys: string[] = [];
    for (const f of geoJson.features) {
      const raw = prop === 'id' ? f.id ?? f.properties?.id : f.properties?.[prop];
      if (raw === undefined || raw === null || raw === '') continue;
      const s = String(raw);
      keys.push(s);
      seen.set(s, (seen.get(s) ?? 0) + 1);
    }
    featureKeysByProperty[prop] = keys;
    duplicateKeysByProperty[prop] = Array.from(seen.entries())
      .filter(([, count]) => count > 1)
      .map(([k]) => k);
  }

  let isoLookupForWorld: Map<string, string> | undefined;
  if (isWorld) {
    isoLookupForWorld = new Map<string, string>();
    for (const f of geoJson.features) {
      const nm = f.properties?.name ? String(f.properties.name) : null;
      if (!nm) continue;
      if (f.properties?.a3) isoLookupForWorld.set(String(f.properties.a3).toUpperCase(), nm);
      if (f.id !== undefined && f.id !== null) isoLookupForWorld.set(String(f.id), nm);
    }
  }

  return {
    geoJson,
    availableProperties,
    featureKeysByProperty,
    duplicateKeysByProperty,
    isoLookupForWorld,
  };
}

export function validateAndInspectCustomMapFile(
  fileName: string,
  jsonText: string
): { meta: CustomMapPackMeta; rawJson: string } {
  if (jsonText.length > MAX_UPLOAD_BYTES) {
    throw new Error('Map file is too large (max 12 MB). Simplify it with mapshaper first.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Uploaded file is not valid JSON.');
  }

  const isTopo = (parsed as { type?: string })?.type === 'Topology';
  const decoded = decodeTopologyOrGeoJson(parsed);
  const label = fileName.replace(/\.(topo\.json|topojson|geojson|json)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Custom Map';

  return {
    rawJson: jsonText,
    meta: {
      id: makeId('map_pack'),
      label,
      format: isTopo ? 'topojson' : 'geojson',
      objectKey: decoded.chosenObjectKey,
      availableObjectKeys: decoded.availableObjectKeys,
      availableProperties: decoded.availableProperties,
      defaultMatchProperty: decoded.availableProperties[0] ?? 'name',
      featureCount: decoded.geoJson.features.length,
      createdAt: Date.now(),
    },
  };
}

/** Lazy memory cache so built-in TopoJSON bundles are fetched & decoded at most once. */
const builtInCache = new Map<BuiltInMapPackId, Promise<ParsedMapGeoData>>();

export function loadBuiltInMapPack(packId: BuiltInMapPackId): Promise<ParsedMapGeoData> {
  const existing = builtInCache.get(packId);
  if (existing) return existing;

  const promise = (async () => {
    if (packId === 'indonesia_38_prov') {
      const mod = await import('@/assets/maps/indonesia-38-prov-topo.json');
      const raw = mod.default ?? mod;
      const decoded = decodeTopologyOrGeoJson(raw, 'indonesia-38-prov-topo');
      return indexParsedGeoData(decoded.geoJson, decoded.availableProperties, false);
    }
    const mod = await import('visionscarto-world-atlas/world/110m.json');
    const raw = mod.default ?? mod;
    const decoded = decodeTopologyOrGeoJson(raw, 'countries');
    return indexParsedGeoData(decoded.geoJson, decoded.availableProperties, true);
  })();

  builtInCache.set(packId, promise);
  promise.catch(() => builtInCache.delete(packId));
  return promise;
}

/** Builds an ECharts-friendly GeoJSON where every feature's `properties.name` equals the chosen `matchProperty`. */
export function buildNamedGeoJsonForProperty(
  geoJson: FeatureCollection<Geometry, Record<string, unknown>>,
  matchProperty: string
): FeatureCollection<Geometry, Record<string, unknown>> {
  return {
    type: 'FeatureCollection',
    features: geoJson.features.map((f, idx) => {
      const raw =
        matchProperty === 'id' ? f.id ?? f.properties?.id : f.properties?.[matchProperty];
      const nameVal = raw !== undefined && raw !== null && raw !== '' ? String(raw) : `Feature ${idx + 1}`;
      return {
        ...f,
        properties: {
          ...f.properties,
          __origName: f.properties?.name ?? f.properties?.PROVINSI ?? nameVal,
          name: nameVal,
        },
      };
    }),
  };
}
