import type {
  BoxplotQueryResult,
  ChartQueryResult,
  DateRangeValue,
  InsightItem,
  KpiQueryResult,
  MapQueryResult,
  NumberRangeValue,
  PivotQueryResult,
  ScatterQueryResult,
  TableQueryResult,
  WidgetConfig,
  WidgetQueryResult,
  WorkspaceProject,
} from '@/types/schema';
import { formatValue } from '@/engine/utils/formatters';
import { getPalette } from '@/features/widgets/palettes';

function esc(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSvgBarChart(res: ChartQueryResult, colors: string[]): string {
  const w = 640;
  const h = 230;
  const padL = 56;
  const padB = 34;
  const padT = 18;
  const padR = 16;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const cats = res.categories.slice(0, 14);
  if (cats.length === 0 || res.series.length === 0) return '<p class="empty">No data</p>';

  const vals = cats.map((_, i) =>
    res.series.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0)
  );
  const maxV = Math.max(...vals, 1);
  const barSlot = cw / cats.length;
  const barW = Math.max(8, Math.min(38, barSlot * 0.62));
  const primary = res.series[0];

  const bars = cats
    .map((cat, idx) => {
      let yCursor = padT + ch;
      const rects = res.series
        .map((s, sIdx) => {
          const v = Math.max(0, s.values[idx] ?? 0);
          const bh = (v / maxV) * ch;
          yCursor -= bh;
          return `<rect x="${(padL + idx * barSlot + (barSlot - barW) / 2).toFixed(1)}" y="${yCursor.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${colors[sIdx % colors.length]}"><title>${esc(cat)} · ${esc(s.name)}: ${esc(formatValue(v, s.semanticType ?? 'number', s.format))}</title></rect>`;
        })
        .join('');
      const labelX = padL + idx * barSlot + barSlot / 2;
      const shortCat = cat.length > 10 ? cat.slice(0, 9) + '…' : cat;
      return `${rects}<text x="${labelX.toFixed(1)}" y="${h - 12}" text-anchor="middle" font-size="10" fill="#64748b">${esc(shortCat)}</text>`;
    })
    .join('');

  const grid = [0, 0.5, 1]
    .map((t) => {
      const y = padT + ch - t * ch;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${esc(formatValue(t * maxV, primary.semanticType ?? 'number', primary.format, true))}</text>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" class="chart-svg">${grid}${bars}</svg>`;
}

function renderSvgLineChart(res: ChartQueryResult, colors: string[], isArea: boolean): string {
  const w = 640;
  const h = 230;
  const padL = 56;
  const padB = 34;
  const padT = 18;
  const padR = 16;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const cats = res.categories;
  if (cats.length < 2 || res.series.length === 0) return renderSvgBarChart(res, colors);

  const allVals = res.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const maxV = Math.max(...allVals, 1);
  const primary = res.series[0];

  const lines = res.series
    .map((s, sIdx) => {
      const c = colors[sIdx % colors.length];
      const pts = s.values.map((v, i) => {
        const x = padL + (i / (cats.length - 1)) * cw;
        const y = padT + ch - (Math.max(0, v ?? 0) / maxV) * ch;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      });
      const path = `M ${pts.join(' L ')}`;
      const area = isArea
        ? `<path d="${path} L ${(padL + cw).toFixed(1)},${(padT + ch).toFixed(1)} L ${padL},${(padT + ch).toFixed(1)} Z" fill="${c}" fill-opacity="0.14"/>`
        : '';
      return `${area}<path d="${path}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    })
    .join('');

  const xTickIndices = [0, Math.floor((cats.length - 1) / 2), cats.length - 1];
  const xTicks = Array.from(new Set(xTickIndices))
    .map((i) => {
      const x = padL + (i / (cats.length - 1)) * cw;
      return `<text x="${x.toFixed(1)}" y="${h - 12}" text-anchor="middle" font-size="10" fill="#64748b">${esc(cats[i])}</text>`;
    })
    .join('');

  const grid = [0, 0.5, 1]
    .map((t) => {
      const y = padT + ch - t * ch;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${esc(formatValue(t * maxV, primary.semanticType ?? 'number', primary.format, true))}</text>`;
    })
    .join('');

  return `<svg viewBox="0 0 ${w} ${h}" class="chart-svg">${grid}${lines}${xTicks}</svg>`;
}

function renderHtmlTable(res: TableQueryResult): string {
  const ths = res.columns.map((c) => `<th>${esc(c.label)}</th>`).join('');
  const trs = res.rows
    .slice(0, 25)
    .map(
      (r) =>
        `<tr>${res.columns
          .map((c) => `<td>${esc(formatValue(r[c.id], c.type, c.format))}</td>`)
          .join('')}</tr>`
    )
    .join('');
  return `<div class="tbl-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div><p class="footnote">Showing ${Math.min(25, res.rows.length)} of ${res.totalFilteredRows.toLocaleString()} rows</p>`;
}

function renderHtmlPivot(res: PivotQueryResult): string {
  const ths =
    `<th>${esc(res.rowHeader)}</th>` +
    res.colKeys.map((k) => `<th class="num">${esc(k)}</th>`).join('') +
    '<th class="num">Total</th>';
  const trs = res.rows
    .map(
      (r) =>
        `<tr><td><strong>${esc(r.rowKey)}</strong></td>${r.cells
          .map(
            (v) =>
              `<td class="num">${v === null ? '—' : esc(formatValue(v, res.semanticType, res.format, true))}</td>`
          )
          .join('')}<td class="num"><strong>${r.rowTotal === null ? '—' : esc(formatValue(r.rowTotal, res.semanticType, res.format, true))}</strong></td></tr>`
    )
    .join('');
  const foot =
    `<tr><td><strong>Total</strong></td>${res.colTotals
      .map(
        (v) =>
          `<td class="num"><strong>${v === null ? '—' : esc(formatValue(v, res.semanticType, res.format, true))}</strong></td>`
      )
      .join('')}<td class="num grand"><strong>${res.grandTotal === null ? '—' : esc(formatValue(res.grandTotal, res.semanticType, res.format, true))}</strong></td></tr>`;
  return `<div class="tbl-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody><tfoot>${foot}</tfoot></table></div>`;
}

function renderKpiCard(widget: WidgetConfig, res: KpiQueryResult): string {
  const headline =
    res.hasLocalFilters && res.displayMode === 'share_only' && res.shareOfTotalPct != null
      ? `${res.shareOfTotalPct.toFixed(1)}%`
      : formatValue(res.value, res.semanticType, res.format, true);
  const sub =
    res.hasLocalFilters && res.displayMode === 'value_and_share' && res.shareOfTotalPct != null
      ? `<span class="badge">${res.shareOfTotalPct.toFixed(1)}% of total</span>`
      : '';
  const target = widget.style.kpiTarget
    ? `<div class="goal">Goal: ${esc(formatValue(widget.style.kpiTarget.value, res.semanticType, res.format, true))}</div>`
    : '';
  return `<div class="kpi-val">${esc(headline)} ${sub}</div><div class="kpi-meta">${res.rowCount.toLocaleString()} rows${widget.style.subtitle ? ` · ${esc(widget.style.subtitle)}` : ''}</div>${target}`;
}

function renderScatterSvg(res: ScatterQueryResult, colors: string[]): string {
  const w = 640;
  const h = 230;
  const pad = 44;
  const allPts = res.series.flatMap((s, idx) => s.points.map((p) => ({ ...p, c: colors[idx % colors.length] })));
  if (allPts.length === 0) return '<p class="empty">No points</p>';
  const xs = allPts.map((p) => p.x);
  const ys = allPts.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs) || 1;
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys) || 1;
  const rx = maxX - minX || 1;
  const ry = maxY - minY || 1;
  const circles = allPts
    .slice(0, 500)
    .map((p) => {
      const cx = pad + ((p.x - minX) / rx) * (w - pad * 2);
      const cy = h - pad - ((p.y - minY) / ry) * (h - pad * 2);
      return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="${p.c}" fill-opacity="0.72"/>`;
    })
    .join('');
  return `<svg viewBox="0 0 ${w} ${h}" class="chart-svg"><line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#cbd5e1"/><line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#cbd5e1"/>${circles}<text x="${w / 2}" y="${h - 10}" text-anchor="middle" font-size="10" fill="#64748b">${esc(res.xLabel)}</text></svg>`;
}

function renderHtmlBoxplot(res: BoxplotQueryResult): string {
  if (res.groups.length === 0) return '<p class="empty">No data</p>';
  const fmt = (v: number) => esc(formatValue(v, res.semanticType, res.format, true));
  const rows = res.groups
    .map(
      (g) =>
        `<tr><td><strong>${esc(g.category)}</strong></td><td class="num">${fmt(g.min)}</td><td class="num">${fmt(g.q1)}</td><td class="num"><strong>${fmt(g.median)}</strong></td><td class="num">${fmt(g.mean)}</td><td class="num">${fmt(g.q3)}</td><td class="num">${fmt(g.max)}</td><td class="num">${g.count.toLocaleString()}</td></tr>`
    )
    .join('');
  return `<div class="tbl-wrap"><table><thead><tr><th>Group</th><th class="num">Min</th><th class="num">Q1</th><th class="num">Median</th><th class="num">Mean</th><th class="num">Q3</th><th class="num">Max</th><th class="num">Count</th></tr></thead><tbody>${rows}</tbody></table></div><p class="footnote">Box plot summary · ${esc(res.metricLabel)} (Tukey 1.5×IQR whiskers)</p>`;
}

function renderHtmlMapSummary(res: MapQueryResult): string {
  const items = res.regions.length > 0 ? res.regions.slice(0, 15) : res.points.slice(0, 15);
  const badge =
    res.skippedInvalidCount + res.skippedNullCount + res.skippedNullIslandCount > 0
      ? ` · ${(res.skippedInvalidCount + res.skippedNullCount + res.skippedNullIslandCount).toLocaleString()} skipped`
      : '';
  if (items.length === 0) {
    return `<p class="note">Map snapshot (${esc(res.mode)}): no plottable coordinates or regions matched.</p>`;
  }
  const rows = [...items]
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    .map((it) => {
      const lbl = 'rawKey' in it ? it.rawKey : it.label;
      return `<tr><td>${esc(lbl)}</td><td>${esc(it.colorCategory ?? '—')}</td><td class="num">${esc(formatValue(it.value, res.semanticType, res.format))}</td><td class="num">${it.count.toLocaleString()}</td></tr>`;
    })
    .join('');
  return `<div class="tbl-wrap"><table><thead><tr><th>Location</th><th>Category</th><th class="num">${esc(res.metricLabel)}</th><th class="num">Rows</th></tr></thead><tbody>${rows}</tbody></table></div><p class="footnote">Map (${esc(res.mode)}) summary · top ${items.length} locations${badge}</p>`;
}

export function buildStandaloneHtmlReport(params: {
  project: WorkspaceProject;
  pageName: string;
  insights: InsightItem[];
  widgets: Array<{ widget: WidgetConfig; result: WidgetQueryResult }>;
}): string {
  const { project, pageName, insights, widgets } = params;

  const activeFilters = project.filters
    .map((f) => {
      if (f.type === 'category_multi') {
        const vals = (f.value as string[]) ?? [];
        return vals.length > 0 ? `${f.label}: ${vals.join(', ')}` : null;
      }
      if (f.type === 'date_range') {
        const v = f.value as DateRangeValue;
        return v?.start || v?.end ? `${f.label}: ${v.start ?? '…'} → ${v.end ?? '…'}` : null;
      }
      const v = f.value as NumberRangeValue;
      return v?.min != null || v?.max != null ? `${f.label}: ${v.min ?? '…'}–${v.max ?? '…'}` : null;
    })
    .filter((s): s is string => Boolean(s));

  const insightHtml =
    insights.length > 0
      ? `<section class="insights">${insights
          .map(
            (i) =>
              `<div class="insight-card"><strong>${esc(i.title)}</strong><span>${esc(i.detail)}</span></div>`
          )
          .join('')}</section>`
      : '';

  const sorted = [...widgets].sort((a, b) => a.widget.layout.y - b.widget.layout.y || a.widget.layout.x - b.widget.layout.x);

  const cardsHtml = sorted
    .map(({ widget, result }) => {
      const palette = getPalette(widget.style.palette).colors;
      const span = widget.type === 'kpi' ? 'span-3' : widget.layout.w >= 9 ? 'span-12' : 'span-6';
      let body = '';
      if (result.kind === 'kpi') body = renderKpiCard(widget, result);
      else if (result.kind === 'chart') {
        body =
          widget.type === 'line' || widget.type === 'area'
            ? renderSvgLineChart(result, palette, widget.type === 'area')
            : renderSvgBarChart(result, palette);
      } else if (result.kind === 'scatter') {
        body = renderScatterSvg(result, palette);
      } else if (result.kind === 'boxplot') {
        body = renderHtmlBoxplot(result);
      } else if (result.kind === 'pivot') {
        body = renderHtmlPivot(result);
      } else if (result.kind === 'map') {
        body = renderHtmlMapSummary(result);
      } else if (result.kind === 'table') {
        body = renderHtmlTable(result);
      } else {
        body = `<p class="note">${esc(widget.style.textContent ?? '')}</p>`;
      }
      return `<article class="card ${span}"><h3>${esc(widget.title)}</h3>${body}</article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${esc(project.name)} — ${esc(pageName)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;padding:32px;font-family:Inter,system-ui,-apple-system,Segoe UI,sans-serif;background:#f8fafc;color:#0f172a}
  .wrap{max-width:1280px;margin:0 auto}
  header{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;padding-bottom:18px;border-bottom:2px solid #e2e8f0;margin-bottom:22px}
  h1{margin:0;font-size:24px;letter-spacing:-0.02em}
  .meta{font-size:12px;color:#64748b;margin-top:4px}
  .filters{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .pill{padding:3px 9px;border-radius:999px;background:#eef2ff;color:#4338ca;font-size:11px;font-weight:600}
  .insights{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-bottom:18px}
  .insight-card{background:#fff;border:1px solid #e2e8f0;border-left:4px solid #6366f1;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
  .insight-card strong{font-size:12px}.insight-card span{font-size:11px;color:#64748b}
  .grid{display:grid;grid-template-columns:repeat(12,1fr);gap:14px}
  .card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:16px;box-shadow:0 1px 2px rgba(15,23,42,.04);overflow:hidden}
  .span-3{grid-column:span 3}.span-6{grid-column:span 6}.span-12{grid-column:span 12}
  .card h3{margin:0 0 10px;font-size:13px;font-weight:700;color:#1e293b}
  .kpi-val{font-size:28px;font-weight:800;letter-spacing:-0.02em;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
  .kpi-meta,.goal,.footnote{font-size:11px;color:#64748b;margin-top:6px}
  .badge{font-size:11px;font-weight:600;background:#eef2ff;color:#4338ca;padding:2px 7px;border-radius:6px}
  .chart-svg{width:100%;height:auto;display:block}
  .tbl-wrap{overflow:auto}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th,td{padding:7px 10px;border-bottom:1px solid #f1f5f9;text-align:left;white-space:nowrap}
  th{background:#f8fafc;color:#475569;font-weight:600}
  .num{text-align:right;font-family:ui-monospace,SFMono-Regular,monospace}
  .grand{color:#4338ca}
  .note{white-space:pre-wrap;font-size:12px;color:#334155;line-height:1.5;margin:0}
  footer{margin-top:24px;text-align:center;font-size:11px;color:#94a3b8}
  @media (max-width:900px){.span-3,.span-6{grid-column:span 12}}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>${esc(project.name)}</h1>
      <div class="meta">Page: <strong>${esc(pageName)}</strong> · Generated ${esc(new Date().toLocaleString())}</div>
      ${activeFilters.length > 0 ? `<div class="filters">${activeFilters.map((f) => `<span class="pill">${esc(f)}</span>`).join('')}</div>` : ''}
    </div>
    <div class="meta">Salman's Data Lab Offline Snapshot</div>
  </header>
  ${insightHtml}
  <section class="grid">
    ${cardsHtml}
  </section>
  <footer>Self-contained interactive snapshot exported from Salman's Data Lab (zero external dependencies)</footer>
</div>
</body>
</html>`;
}
