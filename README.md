# Salman's Data Lab — Local-First No-Code Dashboard & ML Studio

A browser-based, local-first Business Intelligence, geospatial mapping, and tabular Machine Learning studio built with **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Apache ECharts**, **React Flow**, a **Web Worker columnar query engine**, and an optional local **Python FastAPI ML sidecar** (`scikit-learn` + `XGBoost`).

Everything runs locally on your machine — zero cloud uploads required.

---

## Core Views

1. **`Dashboard`** — Drag-and-drop multi-page dashboard canvas (`react-grid-layout`), global & cascading filters, deterministic **Auto-Insights** strip, cross-filtering, drill-through row drawer, Present Mode, Print/PDF stylesheet, and self-contained offline **HTML report export**.
2. **`Data`** — Drag-and-drop ingestion (CSV, multi-sheet Excel `.xlsx`/`.xls`, JSON, or pasted TSV/CSV), **2-step Data Setup Wizard**, semantic profiling & column editor, **Data Wrangling** toolkit, **Calculated Fields** (`jsep` AST builder + formula templates), file refresh/append, deduplication, and null filling.
3. **`Model`** — Power BI–style `@xyflow/react` visual relationship graph with drag-to-link column handles, cardinality & match-rate diagnostics, unmatched key samples, cycle detection, and single/bidirectional filter propagation.
4. **`ML Studio`** — Supervised tabular ML powered by a local Python FastAPI sidecar (`ml-backend/`), featuring side-by-side model leaderboards, evaluation charts, `.joblib` model persistence/download, and 1-click materialization back into **Data** (`Create New Table` with optional auto-linking, or `Append Columns`).

---

## Key Features

### Data Ingestion, Archetypes & Wrangling
- **Multi-Format Upload & Paste**: CSV, multi-sheet Excel (`.xlsx`/`.xls`), JSON, and clipboard paste (`TSV`/`CSV`).
- **2-Step Data Setup Wizard**: Review detected semantic types (`currency`, `percentage`, `date`, `number`, `category`, `boolean`, `id`, `text`), suspicious numeric ID/leading-zero hints, and dataset archetypes before generating a dashboard.
- **Categorical & Date Subtypes**: Auto-detects 6 categorical subtypes (`status`, `ordinal`, `geo`, `binary`, `numeric_code`, `nominal`) with ordinal auto-sorting and 4 modifiable date subtypes (`event_time`, `snapshot_date`, `lifecycle_date`, `attribute_date`).
- **Dataset Archetypes**: Auto-detects and lets you override `Event / Transaction`, `Point-in-Time Roster`, and `Periodic Snapshot` modes — adapting auto-dashboard generation, KPI trend behavior, default aggregations (`AVG` for age/tenure/rating-style fields), and Key Insights.
- **Data Wrangling Modal** (with live Web Worker preview): Replace values / convert placeholders (`"-"`, `"N/A"`, `"null"`, etc.) to empty, Split Column, Filter/Remove Rows, and Standardize Text casing/whitespace — plus 1-click **Clean**, **Fill Empty Values**, **Deduplicate**, **Refresh File**, and **Append**.
- **Calculated Fields**: Safe AST formula engine (`jsep`, compiled closures, zero `eval`) with 1-click formula templates (*Difference*, *Margin %*, *High/Low Bucket*, *Extract Year/Month*, *Join Columns*).
- **Regional Formatting**: Workspace locale switcher (`en-US`, `id-ID` with `Rp`, `en-GB`, `de-DE`) with `MDY`/`DMY` date order.

### Visuals, Analytics & Interactivity
- **Rich Widget Library**:
  - **KPI / Stat Cards**: Explicit `Off (Stat)`, `Period Trend`, and `Latest Snapshot` modes with primary or linked-table date selectors, granularity, `Prev Period` / `YoY` / `vs Avg` comparisons, sparse-date coverage warnings, Goals/Targets & threshold badges, category `% of total`, and hoverable sparklines.
  - **Standard Charts**: Bar, Horizontal Bar, Line, Area, Donut/Pie, Dual-Axis **Combo**, and **Scatter** (with `Color By` 2nd-dimension breakdown, cumulative running totals, moving averages, and YoY/previous-period comparisons).
  - **Advanced Charts**: **Treemap** (1- & 2-level nested), **Box-and-Whisker Plot** (quartiles + Tukey `1.5×IQR` outlier dots), and **Waterfall Chart** (increase/decrease bridge + optional Total bar).
  - **Pivot Table & Data Table**: Cross-tab heatmap Pivot with row/col/grand totals and searchable, virtualized Explorer Table (`@tanstack/react-table` + `@tanstack/react-virtual`).
  - **Text / Markdown & Section Headers**: Safe React Markdown blocks and layout dividers.
- **Tableau-Style Analytics Controls**:
  - **Reference Lines & Target Bands** (`Average`, `Median`, `Constant Target` with optional shaded target zone).
  - **Quick Table Calculations** (`% of Total`, `% of Row`, `% of Column`, `Rank High → Low`, `Rank Low → High`).
  - **Numeric Auto-Binning / Histograms** (`Auto Bins` with nice step widths or custom `Fixed Size`).
  - **Click-to-Drill-Down Hierarchies** (multi-level drill path across primary/linked tables with interactive breadcrumbs & `Up` button).
  - **Cascading Filters ("Only relevant values")** with live row counts across linked relationships.
- **Offline Geospatial Map Widget**:
  - Bundled **Indonesia (38 Provinces)** and **World (`visionscarto-world-atlas/110m`)** TopoJSON packs with antimeridian `±180°` ring splitting, plus custom `.topo.json` / `.geojson` uploads stored in IndexedDB.
  - Supports `Regions` (Choropleth), `Bubbles`, `Points`, `Hybrid`, and `Heatmap` modes, separate or combined `lat`/`lon` pairs (`Swap Lat/Lon`), Indonesian & ISO-A2/A3 aliases, `KODE_PROV` `91`/`92` collision warnings, fixed/categorical/continuous/threshold color ramps, cross-filtering, and coordinate hygiene diagnostics.

### ML Studio (Local Python Sidecar)
- **Side-by-Side Supervised Comparison**:
  - **Regression**: `Linear / Ridge`, `Decision Tree`, `Random Forest`, `Gradient Boosting`, `AdaBoost`, `XGBoost`.
  - **Classification**: `Logistic Regression`, `Decision Tree`, `Random Forest`, `Gradient Boosting`, `AdaBoost`, `XGBoost` (with class-weight balancing & imbalance notices).
- **Automated Pipeline & Diagnostics**: `sklearn.pipeline.Pipeline` with `ColumnTransformer` (median/most-frequent imputation, scaling, one-hot encoding), auto-hygiene feature selection, overfitting flags, **Feature Importance**, **Actual vs. Predicted**, **Residual Histogram**, **Confusion Matrix**, binary **ROC Curve**, and rounded predictions preview.
- **Persistence & BI Integration**: Local saved-models registry (`ml-backend/saved_models/`, gitignored) with `.joblib` download & delete, **`Create New Table`** (with optional `Auto-link via ID` into **Model View**), and **`Append Columns`**.
- **Graceful Offline Mode**: `Dashboard`, `Data`, and `Model` views continue working 100% in the browser even when the Python ML sidecar is stopped.

### Storage, Performance & Exports
- **Local-First Architecture**: Web Worker engine with memoized mask/query LRU caching, request cancellation, per-widget Error Boundaries, and IndexedDB (`Dexie.js`) persistence.
- **Sharing & Portability**: Multi-page dashboard tabs, Undo/Redo (`Ctrl+Z` / `Ctrl+Y`), Light/Dark themes, Present Mode, CSV/PNG exports, Print/PDF stylesheet, self-contained **offline HTML report** (zero CDN/scripts), and full `.json` workspace export/import (backwards-compatible with legacy `.prism.json` files).
- **Built-In Sample Workspace**: Loads **Global Commerce Analytics** (`Orders`, `Customers`, `Products` — including `Overview`, `Geo Maps`, and `Region › Country › City` drill-down hierarchy) so you can explore immediately.

---

## Getting Started

### Frontend Only (Dashboard, Data, Model, Maps)

```bash
npm install
npm run dev
```

Open `http://localhost:5173`.

### Full Stack (Frontend + Local Python ML Studio)

Install Python dependencies once (Python 3.10+):

```bash
pip install -r ml-backend/requirements.txt
```

Then start both Vite (`:5173`) and FastAPI (`:8000`) together:

```bash
npm run dev:full
```

*(Vite proxies `/api/ml/*` to `http://127.0.0.1:8000`, so there are no CORS issues.)*

---

## Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start the Vite frontend dev server (`:5173`) |
| `npm run dev:ml` | Start only the Python FastAPI ML sidecar (`:8000`) |
| `npm run dev:full` | Start both Vite (`:5173`) and FastAPI (`:8000`) via `scripts/dev-full.mjs` |
| `npm test` | Run Vitest unit tests (17 tests covering engine, maps, wrangling, calcs, drill-down & caching) |
| `npm run build` | Type-check (`tsc -b`) and build production bundle into `dist/` |
| `npm run preview` | Preview the production build locally |
| `python -m unittest ml-backend/test_ml_backend.py -v` | Run Python ML backend tests (regression, classification, registry & health) |

---

## Project Structure

```text
├── ml-backend/                 # Optional local FastAPI ML sidecar
│   ├── main.py                 # REST endpoints (/api/ml/health, /train, /models)
│   ├── ml_engine.py            # scikit-learn & XGBoost pipelines + evaluation payloads
│   ├── model_registry.py       # Local .joblib + metadata persistence (saved_models/)
│   ├── requirements.txt
│   └── test_ml_backend.py
├── scripts/
│   └── dev-full.mjs            # Launches FastAPI (:8000) + Vite (:5173) together
├── src/
│   ├── assets/maps/            # Bundled Indonesia 38-province TopoJSON
│   ├── engine/                 # Web Worker columnar engine, profiler, formulas, wrangling, maps, insights
│   ├── features/
│   │   ├── dashboard/          # Canvas, filters, insights strip, drill-through drawer
│   │   ├── dataView/           # Upload, setup wizard, wrangle modal, calculated fields
│   │   ├── inspector/          # Widget & map configuration inspector
│   │   ├── mlStudio/           # ML Studio UI & evaluation charts
│   │   ├── modelView/          # React Flow relationship graph
│   │   └── widgets/            # KPI, Bar/Line/Area/Pie/Combo/Treemap/Waterfall, BoxPlot, Scatter, Map, Pivot, Table, Text
│   ├── lib/                    # Tree-shaken echarts/core & map registrations
│   ├── services/mlClient.ts    # Typed fetch client for /api/ml/*
│   ├── storage/db.ts           # Dexie IndexedDB persistence & custom map packs
│   ├── store/                  # Zustand workspace state & undo/redo history
│   └── utils/                  # Standalone offline HTML report generator
└── vite.config.ts              # Chunk splitting & /api/ml dev proxy
```

---

## Roadmap Snapshot

Already shipped through **Phase ML-1** (Supervised ML Studio). Upcoming phases include:
- **ML-2**: Unsupervised Clustering (`K-Means` with Auto-K Elbow/Silhouette, Hierarchical, `DBSCAN`), External Model Import (`.joblib`/`.pkl`/`.json`), and Feature Column Mapper.
- **ML-3**: What-If Single-Row Simulator, Pin ML Visuals to Dashboard, and offline linear trendline/forecast overlays.
