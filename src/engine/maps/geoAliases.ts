/**
 * Normalized regional alias tables so messy user data ("Jogja", "DIY", "Jabar", "US", "UK", "ID")
 * cleanly matches canonical TopoJSON feature names without manual editing.
 */

export const INDONESIA_PROVINCE_ALIASES: Record<string, string> = {
  aceh: 'Aceh',
  nad: 'Aceh',
  'nanggroe aceh darussalam': 'Aceh',
  'sumatera utara': 'Sumatera Utara',
  'sumatra utara': 'Sumatera Utara',
  sumut: 'Sumatera Utara',
  'sumatera barat': 'Sumatera Barat',
  'sumatra barat': 'Sumatera Barat',
  sumbar: 'Sumatera Barat',
  riau: 'Riau',
  jambi: 'Jambi',
  'sumatera selatan': 'Sumatera Selatan',
  'sumatra selatan': 'Sumatera Selatan',
  sumsel: 'Sumatera Selatan',
  bengkulu: 'Bengkulu',
  lampung: 'Lampung',
  'kepulauan bangka belitung': 'Kepulauan Bangka Belitung',
  'bangka belitung': 'Kepulauan Bangka Belitung',
  babel: 'Kepulauan Bangka Belitung',
  'kep. bangka belitung': 'Kepulauan Bangka Belitung',
  'kepulauan riau': 'Kepulauan Riau',
  'kep. riau': 'Kepulauan Riau',
  kepri: 'Kepulauan Riau',
  'dki jakarta': 'DKI Jakarta',
  jakarta: 'DKI Jakarta',
  dki: 'DKI Jakarta',
  'jakarta raya': 'DKI Jakarta',
  'jawa barat': 'Jawa Barat',
  jabar: 'Jawa Barat',
  'west java': 'Jawa Barat',
  'jawa tengah': 'Jawa Tengah',
  jateng: 'Jawa Tengah',
  'central java': 'Jawa Tengah',
  'daerah istimewa yogyakarta': 'Daerah Istimewa Yogyakarta',
  'di yogyakarta': 'Daerah Istimewa Yogyakarta',
  'd.i. yogyakarta': 'Daerah Istimewa Yogyakarta',
  diy: 'Daerah Istimewa Yogyakarta',
  yogyakarta: 'Daerah Istimewa Yogyakarta',
  jogja: 'Daerah Istimewa Yogyakarta',
  jogjakarta: 'Daerah Istimewa Yogyakarta',
  'jawa timur': 'Jawa Timur',
  jatim: 'Jawa Timur',
  'east java': 'Jawa Timur',
  banten: 'Banten',
  bali: 'Bali',
  'nusa tenggara barat': 'Nusa Tenggara Barat',
  ntb: 'Nusa Tenggara Barat',
  'nusa tenggara timur': 'Nusa Tenggara Timur',
  ntt: 'Nusa Tenggara Timur',
  'kalimantan barat': 'Kalimantan Barat',
  kalbar: 'Kalimantan Barat',
  'west kalimantan': 'Kalimantan Barat',
  'kalimantan tengah': 'Kalimantan Tengah',
  kalteng: 'Kalimantan Tengah',
  'central kalimantan': 'Kalimantan Tengah',
  'kalimantan selatan': 'Kalimantan Selatan',
  kalsel: 'Kalimantan Selatan',
  'south kalimantan': 'Kalimantan Selatan',
  'kalimantan timur': 'Kalimantan Timur',
  kaltim: 'Kalimantan Timur',
  'east kalimantan': 'Kalimantan Timur',
  'kalimantan utara': 'Kalimantan Utara',
  kaltara: 'Kalimantan Utara',
  'north kalimantan': 'Kalimantan Utara',
  'sulawesi utara': 'Sulawesi Utara',
  sulut: 'Sulawesi Utara',
  'sulawesi tengah': 'Sulawesi Tengah',
  sulteng: 'Sulawesi Tengah',
  'sulawesi selatan': 'Sulawesi Selatan',
  sulsel: 'Sulawesi Selatan',
  'sulawesi tenggara': 'Sulawesi Tenggara',
  sultra: 'Sulawesi Tenggara',
  gorontalo: 'Gorontalo',
  'sulawesi barat': 'Sulawesi Barat',
  sulbar: 'Sulawesi Barat',
  maluku: 'Maluku',
  'maluku utara': 'Maluku Utara',
  malut: 'Maluku Utara',
  papua: 'Papua',
  'papua barat': 'Papua Barat',
  papbar: 'Papua Barat',
  'west papua': 'Papua Barat',
  'papua barat daya': 'Papua Barat Daya',
  pbd: 'Papua Barat Daya',
  'southwest papua': 'Papua Barat Daya',
  'papua tengah': 'Papua Tengah',
  papteng: 'Papua Tengah',
  'central papua': 'Papua Tengah',
  'papua selatan': 'Papua Selatan',
  papsel: 'Papua Selatan',
  'south papua': 'Papua Selatan',
  'papua pegunungan': 'Papua Pegunungan',
  papeg: 'Papua Pegunungan',
  'highland papua': 'Papua Pegunungan',
};

/** Compact ISO-A2 -> ISO-A3 map for matching 2-letter country codes against visionscarto-world-atlas `a3`. */
export const ISO_A2_TO_A3: Record<string, string> = {
  AF: 'AFG', AL: 'ALB', DZ: 'DZA', AO: 'AGO', AR: 'ARG', AM: 'ARM', AU: 'AUS', AT: 'AUT', AZ: 'AZE',
  BD: 'BGD', BY: 'BLR', BE: 'BEL', BZ: 'BLZ', BJ: 'BEN', BT: 'BTN', BO: 'BOL', BA: 'BIH', BW: 'BWA',
  BR: 'BRA', BN: 'BRN', BG: 'BGR', BF: 'BFA', BI: 'BDI', KH: 'KHM', CM: 'CMR', CA: 'CAN', CF: 'CAF',
  TD: 'TCD', CL: 'CHL', CN: 'CHN', CO: 'COL', CG: 'COG', CD: 'COD', CR: 'CRI', CI: 'CIV', HR: 'HRV',
  CU: 'CUB', CY: 'CYP', CZ: 'CZE', DK: 'DNK', DJ: 'DJI', DO: 'DOM', EC: 'ECU', EG: 'EGY', SV: 'SLV',
  GQ: 'GNQ', ER: 'ERI', EE: 'EST', ET: 'ETH', FJ: 'FJI', FI: 'FIN', FR: 'FRA', GA: 'GAB', GM: 'GMB',
  GE: 'GEO', DE: 'DEU', GH: 'GHA', GR: 'GRC', GL: 'GRL', GT: 'GTM', GN: 'GIN', GW: 'GNB', GY: 'GUY',
  HT: 'HTI', HN: 'HND', HU: 'HUN', IS: 'ISL', IN: 'IND', ID: 'IDN', IR: 'IRN', IQ: 'IRQ', IE: 'IRL',
  IL: 'ISR', IT: 'ITA', JM: 'JAM', JP: 'JPN', JO: 'JOR', KZ: 'KAZ', KE: 'KEN', KP: 'PRK', KR: 'KOR',
  KW: 'KWT', KG: 'KGZ', LA: 'LAO', LV: 'LVA', LB: 'LBN', LS: 'LSO', LR: 'LBR', LY: 'LBY', LT: 'LTU',
  LU: 'LUX', MK: 'MKD', MG: 'MDG', MW: 'MWI', MY: 'MYS', ML: 'MLI', MR: 'MRT', MX: 'MEX', MD: 'MDA',
  MN: 'MNG', ME: 'MNE', MA: 'MAR', MZ: 'MOZ', MM: 'MMR', NA: 'NAM', NP: 'NPL', NL: 'NLD', NZ: 'NZL',
  NI: 'NIC', NE: 'NER', NG: 'NGA', NO: 'NOR', OM: 'OMN', PK: 'PAK', PA: 'PAN', PG: 'PNG', PY: 'PRY',
  PE: 'PER', PH: 'PHL', PL: 'POL', PT: 'PRT', PR: 'PRI', QA: 'QAT', RO: 'ROU', RU: 'RUS', RW: 'RWA',
  SA: 'SAU', SN: 'SEN', RS: 'SRB', SL: 'SLE', SG: 'SGP', SK: 'SVK', SI: 'SVN', SB: 'SLB', SO: 'SOM',
  ZA: 'ZAF', SS: 'SSD', ES: 'ESP', LK: 'LKA', SD: 'SDN', SR: 'SUR', SE: 'SWE', CH: 'CHE', SY: 'SYR',
  TW: 'TWN', TJ: 'TJK', TZ: 'TZA', TH: 'THA', TL: 'TLS', TG: 'TGO', TT: 'TTO', TN: 'TUN', TR: 'TUR',
  TM: 'TKM', UG: 'UGA', UA: 'UKR', AE: 'ARE', GB: 'GBR', UK: 'GBR', US: 'USA', UY: 'URY', UZ: 'UZB',
  VE: 'VEN', VN: 'VNM', YE: 'YEM', ZM: 'ZMB', ZW: 'ZWE',
};

export const WORLD_NAME_ALIASES: Record<string, string> = {
  us: 'United States of America',
  usa: 'United States of America',
  'u.s.': 'United States of America',
  'u.s.a.': 'United States of America',
  'united states': 'United States of America',
  america: 'United States of America',
  uk: 'United Kingdom',
  'u.k.': 'United Kingdom',
  britain: 'United Kingdom',
  'great britain': 'United Kingdom',
  england: 'United Kingdom',
  russia: 'Russia',
  'russian federation': 'Russia',
  'south korea': 'South Korea',
  korea: 'South Korea',
  'republic of korea': 'South Korea',
  'north korea': 'North Korea',
  vietnam: 'Vietnam',
  'viet nam': 'Vietnam',
  laos: 'Laos',
  syria: 'Syria',
  iran: 'Iran',
  tanzania: 'Tanzania',
  venezuela: 'Venezuela',
  bolivia: 'Bolivia',
  moldova: 'Moldova',
  czechia: 'Czechia',
  'czech republic': 'Czechia',
  turkey: 'Turkey',
  turkiye: 'Turkey',
  türkiye: 'Turkey',
  uae: 'United Arab Emirates',
  'ivory coast': "Côte d'Ivoire",
  'cote divoire': "Côte d'Ivoire",
  'timor leste': 'Timor-Leste',
  'east timor': 'Timor-Leste',
  ri: 'Indonesia',
};

/**
 * Resolves a raw user data cell against the canonical set of feature keys in a map pack,
 * checking exact match -> trimmed case-insensitive match -> alias / ISO-A2->A3 lookup.
 */
export function resolveRegionMatchKey(
  rawValue: string,
  canonicalKeys: string[],
  packId: string,
  matchProperty: string
): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  const lowerMap = new Map<string, string>();
  for (const k of canonicalKeys) {
    if (!lowerMap.has(k.toLowerCase())) lowerMap.set(k.toLowerCase(), k);
  }

  // 1. Exact match
  if (canonicalKeys.includes(trimmed)) return trimmed;

  // 2. Case-insensitive normalized match
  const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const direct = lowerMap.get(lower);
  if (direct) return direct;

  // 3. Built-in alias maps
  if (packId === 'indonesia_38_prov' && matchProperty === 'PROVINSI') {
    const clean = lower.replace(/^provinsi\s+|^prov\.?\s+/, '');
    const mapped = INDONESIA_PROVINCE_ALIASES[clean] ?? INDONESIA_PROVINCE_ALIASES[lower];
    if (mapped && lowerMap.has(mapped.toLowerCase())) return lowerMap.get(mapped.toLowerCase())!;
  }

  if (packId === 'world_110m') {
    if (matchProperty === 'a3') {
      const upper = trimmed.toUpperCase();
      const fromA2 = ISO_A2_TO_A3[upper];
      if (fromA2 && lowerMap.has(fromA2.toLowerCase())) return lowerMap.get(fromA2.toLowerCase())!;
    } else if (matchProperty === 'name') {
      const mapped = WORLD_NAME_ALIASES[lower];
      if (mapped && lowerMap.has(mapped.toLowerCase())) return lowerMap.get(mapped.toLowerCase())!;
      // Also allow ISO-A2 or ISO-A3 values to resolve when possible via caller's secondary index if provided
    } else if (matchProperty === 'id') {
      // Zero-pad numeric ISO-3166-1 strings like "360" or 360 -> "360", "4" -> "004"
      if (/^\d{1,3}$/.test(trimmed)) {
        const padded = trimmed.padStart(3, '0');
        const hit = lowerMap.get(padded);
        if (hit) return hit;
      }
    }
  }

  return null;
}
