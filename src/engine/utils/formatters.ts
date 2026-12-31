import type { DateGranularity, DateOrder, NumberFormat, SemanticType, WorkspaceLocale } from '@/types/schema';

let activeLocale: WorkspaceLocale = 'en-US';
let activeDateOrder: DateOrder = 'MDY';

export function setFormattingLocale(locale?: WorkspaceLocale, dateOrder?: DateOrder): void {
  if (locale) activeLocale = locale;
  if (dateOrder) activeDateOrder = dateOrder;
}

export function getFormattingLocale(): { locale: WorkspaceLocale; dateOrder: DateOrder } {
  return { locale: activeLocale, dateOrder: activeDateOrder };
}

export function parseNumericValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'boolean') return null;
  const str = String(raw).trim();
  if (!str) return null;

  // Handle accounting negatives like ($1,234.50)
  const isParenNeg = str.startsWith('(') && str.endsWith(')');
  let cleaned = isParenNeg ? str.slice(1, -1) : str;

  // Remove common currency prefixes/suffixes, whitespace, %
  cleaned = cleaned.replace(/^[\s$€£¥₹]|^(USD|EUR|GBP|IDR|Rp)\s*/gi, '');
  cleaned = cleaned.replace(/[%\s]+$/g, '');

  // Handle European/Indonesian formatted numbers like "1.234.567,89" or "1.250.000"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (/^\d+,\d{1,2}$/.test(cleaned) && !cleaned.includes('.')) {
    cleaned = cleaned.replace(',', '.');
  } else {
    cleaned = cleaned.replace(/,/g, '');
  }

  if (!cleaned || !/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) {
    return null;
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return null;
  return isParenNeg ? -num : num;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const SLASH_DATE_RE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/;
const MONTH_NAME_RE = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{4}$/i;

export function parseDateISO(raw: unknown, dateOrderOverride?: DateOrder): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return toISODate(raw);
  }
  if (typeof raw === 'number') {
    // Only convert Excel serial numbers when explicitly handled in XLSX parser;
    // generic numbers shouldn't become dates in CSV/JSON.
    return null;
  }
  const str = String(raw).trim();
  if (str.length < 6 || str.length > 35) return null;

  if (ISO_DATE_RE.test(str)) {
    const d = new Date(str.length === 10 ? `${str}T00:00:00Z` : str);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100) {
      return toISODate(d);
    }
    return null;
  }

  const slashMatch = SLASH_DATE_RE.exec(str);
  if (slashMatch) {
    let part1 = Number(slashMatch[1]);
    let part2 = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (year < 1900 || year > 2100) return null;
    // Respect explicit DMY (Indonesia/Europe/UK) or MDY (US) order unless unambiguous (> 12)
    const order = dateOrderOverride ?? activeDateOrder;
    let month = order === 'DMY' ? part2 : part1;
    let day = order === 'DMY' ? part1 : part2;
    if (part1 > 12 && part2 <= 12) {
      day = part1;
      month = part2;
    } else if (part2 > 12 && part1 <= 12) {
      month = part1;
      day = part2;
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() === month - 1 && d.getUTCDate() === day) {
      return toISODate(d);
    }
    return null;
  }

  if (MONTH_NAME_RE.test(str)) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 1900 && d.getUTCFullYear() <= 2100) {
      return toISODate(d);
    }
  }

  return null;
}

export function excelSerialToISO(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 80000) return null;
  // Excel epoch is 1899-12-30 (accounts for 1900 leap year bug)
  const utcDays = Math.floor(serial - 25569);
  const d = new Date(utcDays * 86400 * 1000);
  if (Number.isNaN(d.getTime())) return null;
  return toISODate(d);
}

export function toISODate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function bucketDate(isoDate: string, granularity: DateGranularity): string {
  if (!isoDate || isoDate.length < 10) return isoDate;
  const year = isoDate.slice(0, 4);
  const month = isoDate.slice(5, 7);
  switch (granularity) {
    case 'year':
      return year;
    case 'quarter': {
      const q = Math.ceil(Number(month) / 3);
      return `${year}-Q${q}`;
    }
    case 'month':
      return `${year}-${month}`;
    case 'week': {
      const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) return isoDate;
      const dayOfWeek = d.getUTCDay();
      const diffToMonday = (dayOfWeek + 6) % 7;
      d.setUTCDate(d.getUTCDate() - diffToMonday);
      return toISODate(d);
    }
    case 'day':
    default:
      return isoDate.slice(0, 10);
  }
}

export function suggestDateGranularity(minDate?: string, maxDate?: string): DateGranularity {
  if (!minDate || !maxDate) return 'month';
  const start = new Date(`${minDate}T00:00:00Z`).getTime();
  const end = new Date(`${maxDate}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return 'month';
  const spanDays = (end - start) / 86400000;
  if (spanDays <= 45) return 'day';
  if (spanDays <= 140) return 'week';
  if (spanDays <= 900) return 'month';
  return 'quarter';
}

export function formatValue(
  value: unknown,
  type: SemanticType,
  format?: NumberFormat,
  compactOverride?: boolean
): string {
  if (value === null || value === undefined || value === '') return '—';

  if (type === 'boolean') {
    return value ? 'True' : 'False';
  }

  if (type === 'date') {
    return String(value);
  }

  if (type === 'currency' || type === 'percentage' || type === 'number') {
    const num = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(num)) return String(value);

    const isCompact = compactOverride ?? format?.compact ?? false;
    const isPct = format?.percentage || type === 'percentage';
    const currency = format?.currency || (type === 'currency' ? 'USD' : undefined);
    const decimals =
      format?.decimals ??
      (isPct
        ? 1
        : currency
          ? Math.abs(num) >= 1000 || currency === 'IDR' || currency === 'JPY'
            ? 0
            : 2
          : Math.abs(num) % 1 === 0
            ? 0
            : 2);

    if (isPct) {
      const displayVal = Math.abs(num) <= 1.5 ? num * 100 : num;
      return `${displayVal.toLocaleString(activeLocale, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}%`;
    }

    if (isCompact && Math.abs(num) >= 1000) {
      const absNum = Math.abs(num);
      // Friendly Indonesian compact formatting for Rp / id-ID (rb, jt, M, T)
      if (activeLocale === 'id-ID') {
        const sign = num < 0 ? '-' : '';
        const prefix = currency ? getCurrencySymbol(currency) : '';
        let scaled = absNum;
        let suffix = '';
        if (absNum >= 1_000_000_000_000) {
          scaled = absNum / 1_000_000_000_000;
          suffix = ' T';
        } else if (absNum >= 1_000_000_000) {
          scaled = absNum / 1_000_000_000;
          suffix = ' M';
        } else if (absNum >= 1_000_000) {
          scaled = absNum / 1_000_000;
          suffix = ' jt';
        } else {
          scaled = absNum / 1_000;
          suffix = ' rb';
        }
        const numStr = scaled.toLocaleString('id-ID', {
          maximumFractionDigits: scaled < 10 ? 2 : 1,
        });
        return `${sign}${prefix}${numStr}${suffix}`;
      }

      // Use 2 decimal places when compact value is < 10 (e.g. $1.04M instead of $1M)
      const needsExtraPrecision =
        (absNum >= 1_000_000 && absNum < 10_000_000) ||
        (absNum >= 1_000_000_000 && absNum < 10_000_000_000);
      const compactStr = new Intl.NumberFormat(activeLocale, {
        notation: 'compact',
        maximumFractionDigits: needsExtraPrecision ? 2 : 1,
      }).format(num);
      if (currency) {
        const sym = getCurrencySymbol(currency);
        if (compactStr.startsWith('-')) return `-${sym}${compactStr.slice(1)}`;
        return `${sym}${compactStr}`;
      }
      return compactStr;
    }

    if (currency) {
      try {
        return new Intl.NumberFormat(activeLocale, {
          style: 'currency',
          currency,
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }).format(num);
      } catch {
        return `${getCurrencySymbol(currency)}${num.toLocaleString(activeLocale, {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        })}`;
      }
    }

    return num.toLocaleString(activeLocale, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  return String(value);
}

export function getCurrencySymbol(code: string): string {
  const map: Record<string, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    IDR: 'Rp ',
    INR: '₹',
  };
  return map[code.toUpperCase()] ?? `${code} `;
}

export function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function humanizeColumnName(name: string): string {
  return name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
