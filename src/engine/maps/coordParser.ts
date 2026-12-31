import type { CellValue, ColumnSchema } from '@/types/schema';

export type CoordValidationStatus = 'ok' | 'missing' | 'out_of_range' | 'null_island';

const LAT_NAME_RE = /(^lat$|_lat$|^lat_|latitude|lintang|^y_coord$)/i;
const LON_NAME_RE = /(^lon$|^lng$|_lon$|_lng$|^lon_|^lng_|longitude|bujur|^x_coord$)/i;
const COMBINED_COORD_NAME_RE = /(coord|latlon|lat_lon|latlng|lat_lng|geo_point|geopoint|koordinat|location_xy)/i;

export function detectLatColumn(columns: ColumnSchema[]): ColumnSchema | undefined {
  return columns.find(
    (c) =>
      LAT_NAME_RE.test(c.name) &&
      (c.stats.min === undefined || (c.stats.min >= -90 && (c.stats.max ?? 0) <= 90))
  );
}

export function detectLonColumn(columns: ColumnSchema[]): ColumnSchema | undefined {
  return columns.find(
    (c) =>
      LON_NAME_RE.test(c.name) &&
      (c.stats.min === undefined || (c.stats.min >= -180 && (c.stats.max ?? 0) <= 180))
  );
}

export function detectCombinedCoordColumn(columns: ColumnSchema[]): ColumnSchema | undefined {
  return columns.find((c) => {
    if (COMBINED_COORD_NAME_RE.test(c.name)) {
      const sample = c.stats.sampleValues.find((v) => typeof v === 'string');
      if (sample && parseCoordPair(String(sample), false).status === 'ok') return true;
    }
    return c.stats.sampleValues.length > 0 &&
      c.stats.sampleValues.every((v) => typeof v === 'string' && parseCoordPair(v, false).status === 'ok');
  });
}

export function isLikelyCoordColumnName(colName: string): 'lat' | 'lon' | null {
  if (LAT_NAME_RE.test(colName)) return 'lat';
  if (LON_NAME_RE.test(colName)) return 'lon';
  return null;
}

export function parseCoordNumber(raw: CellValue | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (!s) return null;
  // Support European/Indonesian decimal comma ONLY when no dot is present and it looks like a decimal coordinate
  const normalized =
    s.includes(',') && !s.includes('.') && /^-?\d+,\d+$/.test(s)
      ? s.replace(',', '.')
      : s;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function validateLatLon(
  lat: number | null,
  lon: number | null,
  includeNullIsland = false
): CoordValidationStatus {
  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return 'missing';
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return 'out_of_range';
  }
  if (!includeNullIsland && Math.abs(lat) < 1e-6 && Math.abs(lon) < 1e-6) {
    return 'null_island';
  }
  return 'ok';
}

export function parseCoordPair(
  raw: CellValue | undefined,
  swapLatLon = false,
  includeNullIsland = false
): { status: CoordValidationStatus; lat: number | null; lon: number | null } {
  if (raw === null || raw === undefined || raw === '') {
    return { status: 'missing', lat: null, lon: null };
  }
  let s = String(raw).trim();
  if (!s) return { status: 'missing', lat: null, lon: null };
  // Strip outer brackets/parens e.g. "[-6.20, 106.84]" or "(-6.20, 106.84)"
  s = s.replace(/^[\[\(]\s*|\s*[\]\)]$/g, '');

  let parts: string[];
  if (s.includes(';')) {
    parts = s.split(';');
  } else if (s.includes(',')) {
    parts = s.split(',');
  } else {
    parts = s.split(/\s+/);
  }

  if (parts.length !== 2) {
    return { status: 'out_of_range', lat: null, lon: null };
  }

  const a = parseCoordNumber(parts[0]);
  const b = parseCoordNumber(parts[1]);
  if (a === null || b === null) {
    return { status: 'out_of_range', lat: null, lon: null };
  }

  const lat = swapLatLon ? b : a;
  const lon = swapLatLon ? a : b;
  return { status: validateLatLon(lat, lon, includeNullIsland), lat, lon };
}

export function computeQuantileBreaks(values: number[], bins = 5): number[] {
  const finite = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (finite.length === 0) return [];
  if (finite.length === 1) return [finite[0]];
  const breaks: number[] = [];
  for (let i = 1; i < bins; i++) {
    const pos = (i / bins) * (finite.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    const val = finite[lo] + (finite[hi] - finite[lo]) * (pos - lo);
    if (breaks.length === 0 || val > breaks[breaks.length - 1]) {
      breaks.push(Number(val.toPrecision(8)));
    }
  }
  return breaks;
}

export function computeEqualIntervalBreaks(min: number, max: number, bins = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return [];
  const step = (max - min) / bins;
  const breaks: number[] = [];
  for (let i = 1; i < bins; i++) {
    breaks.push(Number((min + step * i).toPrecision(8)));
  }
  return breaks;
}

export const MAP_CONTINUOUS_PALETTES: Record<
  string,
  { label: string; colors: string[]; diverging?: boolean }
> = {
  indigo: {
    label: 'Indigo Ramp',
    colors: ['#e0e7ff', '#a5b4fc', '#6366f1', '#4338ca', '#1e1b4b'],
  },
  blues: {
    label: 'Ocean Blues',
    colors: ['#e0f2fe', '#7dd3fc', '#0ea5e9', '#0369a1', '#0c4a6e'],
  },
  greens: {
    label: 'Emerald Scale',
    colors: ['#dcfce7', '#86efac', '#10b981', '#047857', '#064e3b'],
  },
  viridis: {
    label: 'Viridis (Colorblind-safe)',
    colors: ['#440154', '#3b528b', '#21918c', '#5ec962', '#fde725'],
  },
  amber_red: {
    label: 'Heat (Amber → Red)',
    colors: ['#fef3c7', '#fbbf24', '#f97316', '#dc2626', '#7f1d1d'],
  },
  diverging_rd_gn: {
    label: 'Diverging (Red ↔ Green)',
    colors: ['#dc2626', '#fca5a5', '#f1f5f9', '#86efac', '#059669'],
    diverging: true,
  },
  diverging_bl_or: {
    label: 'Diverging (Blue ↔ Orange)',
    colors: ['#2563eb', '#93c5fd', '#f1f5f9', '#fdba74', '#ea580c'],
    diverging: true,
  },
};

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [99, 102, 241];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(r: number, g: number, b: number): string {
  const clamp = (x: number) => Math.max(0, Math.min(255, Math.round(x)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('')
  );
}

export function interpolatePaletteColor(colors: string[], t: number): string {
  if (colors.length === 0) return '#6366f1';
  if (colors.length === 1) return colors[0];
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (colors.length - 1);
  const idx = Math.floor(scaled);
  const frac = scaled - idx;
  if (idx >= colors.length - 1) return colors[colors.length - 1];
  const [r1, g1, b1] = parseHex(colors[idx]);
  const [r2, g2, b2] = parseHex(colors[idx + 1]);
  return toHex(r1 + (r2 - r1) * frac, g1 + (g2 - g1) * frac, b1 + (b2 - b1) * frac);
}

export function mapContinuousValueToColor(params: {
  value: number;
  min: number;
  max: number;
  colors: string[];
  method?: 'linear' | 'quantile' | 'equal_interval' | 'log';
  breaks?: number[];
  midpoint?: number;
}): string {
  const { value, min, max, colors, method = 'linear', breaks, midpoint } = params;
  if (!Number.isFinite(value)) return '#94a3b8';

  if (method === 'quantile' && breaks && breaks.length > 0) {
    let bin = 0;
    while (bin < breaks.length && value > breaks[bin]) bin++;
    return interpolatePaletteColor(colors, bin / breaks.length);
  }

  if (method === 'equal_interval' && max > min) {
    const stepBreaks = breaks && breaks.length > 0 ? breaks : computeEqualIntervalBreaks(min, max, 5);
    let bin = 0;
    while (bin < stepBreaks.length && value > stepBreaks[bin]) bin++;
    return interpolatePaletteColor(colors, bin / Math.max(1, stepBreaks.length));
  }

  if (method === 'log') {
    const safeMin = Math.log10(Math.max(1, min > 0 ? min : 1));
    const safeMax = Math.log10(Math.max(safeMin + 0.001, max > 0 ? max : 1));
    const safeVal = Math.log10(Math.max(1, value > 0 ? value : 1));
    const t = safeMax > safeMin ? (safeVal - safeMin) / (safeMax - safeMin) : 0.5;
    return interpolatePaletteColor(colors, t);
  }

  if (midpoint !== undefined && Number.isFinite(midpoint) && midpoint > min && midpoint < max) {
    if (value <= midpoint) {
      const t = (value - min) / (midpoint - min);
      return interpolatePaletteColor(colors, Math.max(0, Math.min(0.5, t * 0.5)));
    }
    const t = (value - midpoint) / (max - midpoint);
    return interpolatePaletteColor(colors, 0.5 + Math.max(0, Math.min(0.5, t * 0.5)));
  }

  const t = max > min ? (value - min) / (max - min) : 0.5;
  return interpolatePaletteColor(colors, t);
}
