import type {
  AggregationFn,
  CellValue,
  ColumnSchema,
  ColumnarTable,
  DatasetKind,
  DatasetMeta,
  DatasetRelationship,
  DateOrder,
  DateSubtype,
  FilterColumnMeta,
  GlobalFilter,
  InsightItem,
  NumberFormat,
  RelationshipSuggestion,
  SemanticType,
  WidgetConfig,
  WidgetQueryResult,
  WorkspaceLocale,
  WrangleOperation,
  WranglePreviewResult,
} from '@/types/schema';

export interface DatasetColumnSetupChange {
  columnId: string;
  label?: string;
  overrideType?: SemanticType;
  overrideDateSubtype?: DateSubtype;
  defaultAggregation?: AggregationFn;
  format?: NumberFormat;
  excludeFromAutoDashboard?: boolean;
}
import type { FormulaValidationResult } from '@/engine/formulas/formulaEngine';
import type { RelationshipMatchAnalysis } from '@/engine/relationships/relationshipEngine';
import type { TableQueryParams } from '@/engine/query/queryExecutor';
import type { AutoDashboardPlan } from '@/engine/autoDashboard/autoDashboard';

export type WorkerRequest =
  | {
      type: 'SET_LOCALE';
      locale: WorkspaceLocale;
      dateOrder: DateOrder;
    }
  | {
      type: 'SYNC_STATE';
      datasets: DatasetMeta[];
      tables?: ColumnarTable[];
    }
  | {
      type: 'INGEST_FILE';
      fileName: string;
      buffer: ArrayBuffer;
      datasetId?: string;
    }
  | {
      type: 'INGEST_PASTED';
      name: string;
      text: string;
      datasetId?: string;
    }
  | {
      type: 'REPLACE_DATASET_FILE';
      datasetId: string;
      fileName: string;
      buffer: ArrayBuffer;
    }
  | {
      type: 'APPEND_DATASET_FILE';
      datasetId: string;
      fileName: string;
      buffer: ArrayBuffer;
    }
  | {
      type: 'DEDUPLICATE_DATASET';
      datasetId: string;
    }
  | {
      type: 'FILL_NULLS';
      datasetId: string;
      columnId: string;
      fillValue: string;
    }
  | {
      type: 'CLEAN_COLUMN';
      datasetId: string;
      columnId: string;
    }
  | {
      type: 'EXPORT_CSV';
      datasetId: string;
      relationships: DatasetRelationship[];
      filters: GlobalFilter[];
      localFilters?: WidgetConfig['query']['localFilters'];
      columnIds?: string[];
      search?: string;
    }
  | {
      type: 'REMOVE_DATASET';
      datasetId: string;
    }
  | {
      type: 'REPROFILE_COLUMN';
      datasetId: string;
      columnId: string;
      overrideType: SemanticType;
    }
  | {
      type: 'REPROFILE_DATASET';
      datasetId: string;
    }
  | {
      type: 'APPLY_DATASET_SETUP';
      datasetId: string;
      changes: DatasetColumnSetupChange[];
      overrideDatasetKind?: DatasetKind;
    }
  | {
      type: 'SET_DATASET_KIND';
      datasetId: string;
      datasetKind: DatasetKind;
    }
  | {
      type: 'PREVIEW_WRANGLE';
      datasetId: string;
      operation: WrangleOperation;
    }
  | {
      type: 'APPLY_WRANGLE';
      datasetId: string;
      operation: WrangleOperation;
    }
  | {
      type: 'PREVIEW_FORMULA';
      datasetId: string;
      formula: string;
    }
  | {
      type: 'CREATE_CALCULATED_COLUMN';
      datasetId: string;
      columnId: string;
      label: string;
      formula: string;
      overrideType?: SemanticType;
    }
  | {
      type: 'ANALYZE_RELATIONSHIP';
      fromDatasetId: string;
      fromColumnId: string;
      toDatasetId: string;
      toColumnId: string;
    }
  | {
      type: 'SUGGEST_RELATIONSHIPS';
      existingRelationships: DatasetRelationship[];
    }
  | {
      type: 'RUN_WIDGET_QUERY';
      widget: WidgetConfig;
      relationships: DatasetRelationship[];
      filters: GlobalFilter[];
      tableParams?: TableQueryParams;
    }
  | {
      type: 'GET_FILTER_META';
      datasetId: string;
      columnId: string;
      relationships?: DatasetRelationship[];
      activeFilters?: GlobalFilter[];
      excludeFilterId?: string;
    }
  | {
      type: 'GET_TABLE_PREVIEW';
      datasetId: string;
      search?: string;
      offset?: number;
      limit?: number;
    }
  | {
      type: 'GENERATE_AUTO_DASHBOARD';
      relationships: DatasetRelationship[];
      primaryDatasetId?: string;
    }
  | {
      type: 'GENERATE_INSIGHTS';
      relationships: DatasetRelationship[];
      filters: GlobalFilter[];
      primaryDatasetId?: string;
    };

export type WorkerResponseMap = {
  SET_LOCALE: { ok: true };
  SYNC_STATE: { ok: true };
  INGEST_FILE: { items: Array<{ meta: DatasetMeta; table: ColumnarTable }> };
  INGEST_PASTED: { meta: DatasetMeta; table: ColumnarTable };
  REPLACE_DATASET_FILE: { meta: DatasetMeta; table: ColumnarTable };
  APPEND_DATASET_FILE: { meta: DatasetMeta; table: ColumnarTable; addedRows: number };
  DEDUPLICATE_DATASET: { meta: DatasetMeta; table: ColumnarTable; removedCount: number };
  FILL_NULLS: { schema: ColumnSchema; normalized: CellValue[]; filledCount: number };
  CLEAN_COLUMN: { schema: ColumnSchema; normalized: CellValue[]; fixedCount: number };
  EXPORT_CSV: { csv: string; rowCount: number };
  REMOVE_DATASET: { ok: true };
  REPROFILE_COLUMN: { schema: ColumnSchema; normalized: CellValue[] };
  REPROFILE_DATASET: { columns: ColumnSchema[] };
  APPLY_DATASET_SETUP: { meta: DatasetMeta; table: ColumnarTable };
  SET_DATASET_KIND: { meta: DatasetMeta };
  PREVIEW_WRANGLE: WranglePreviewResult;
  APPLY_WRANGLE: { meta: DatasetMeta; table: ColumnarTable; affectedCount: number; summary: string };
  PREVIEW_FORMULA: FormulaValidationResult;
  CREATE_CALCULATED_COLUMN: { schema: ColumnSchema; values: CellValue[] };
  ANALYZE_RELATIONSHIP: RelationshipMatchAnalysis;
  SUGGEST_RELATIONSHIPS: RelationshipSuggestion[];
  RUN_WIDGET_QUERY: WidgetQueryResult;
  GET_FILTER_META: FilterColumnMeta;
  GET_TABLE_PREVIEW: { rows: Record<string, CellValue>[]; totalMatched: number };
  GENERATE_AUTO_DASHBOARD: AutoDashboardPlan;
  GENERATE_INSIGHTS: InsightItem[];
};

export interface WorkerEnvelopeRequest {
  id: number;
  payload: WorkerRequest;
}

export interface WorkerEnvelopeResponse {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}
