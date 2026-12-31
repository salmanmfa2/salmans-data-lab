# Salman's Data Lab — Local-First No-Code Dashboard Studio

A browser-based, local-first Business Intelligence & dashboarding studio built with React, TypeScript, Vite, Tailwind CSS, Apache ECharts, React Flow, and a Web Worker columnar query engine.

## Highlights

- **Smart Data Ingestion & Profiling**: Drag and drop CSV, Excel (`.xlsx` / `.xls`), or JSON files. Columns are profiled off the main thread for semantic types (`currency`, `percentage`, `date`, `number`, `category`, `boolean`, `id`, `text`), null ratios, uniqueness, and ranges.
- **One-Click Auto-Dashboard**: Instantly generates KPI cards with sparklines, time-series trends, category breakdowns, interactive tables, and global filters from detected schemas.
- **Power BI–Style Visual Relationship Model**: Drag between column handles in **Model View** to connect multiple datasets with automatic cardinality detection, match-rate health checks, cycle protection, and configurable single/bidirectional filter flow.
- **Cross-Dataset Charts & Filter Propagation**: Filter by `Customers.Region` and watch `Orders` KPIs, charts, and tables update live — or plot `Orders.Revenue` directly by `Customers.Segment` or `Products.Category` via Worker-side hash joins.
- **Calculated Fields**: Safe AST formula builder (`jsep`, zero `eval`) with clickable column chips and live 5-row preview (`[Revenue] - [Cost]`, `SAFE_DIV`, `IF`, `ROUND`, `YEAR`, `MONTH`, etc.).
- **Local-First Persistence**: Automatically saves workspaces and columnar datasets to IndexedDB (`Dexie.js`), with Undo/Redo (`Ctrl+Z` / `Ctrl+Y`), Light/Dark theme, Present Mode, chart PNG download, and full `.json` workspace export/import (backwards-compatible with legacy `.prism.json` files).

## Getting Started

```bash
npm install
npm run dev
```

## Scripts

- `npm run dev` — Start local Vite dev server
- `npm test` — Run unit tests (Vitest) for ingestion, profiling, formulas, relationships, and queries
- `npm run build` — Type-check (`tsc -b`) and create a production build in `dist/`
