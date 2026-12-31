import type { CellValue } from '@/types/schema';

export type MlTaskType = 'regression' | 'classification';

export type MlRegressionAlgo =
  | 'linear'
  | 'decision_tree'
  | 'random_forest'
  | 'gradient_boosting'
  | 'adaboost'
  | 'xgboost';

export type MlClassificationAlgo =
  | 'logistic'
  | 'decision_tree'
  | 'random_forest'
  | 'gradient_boosting'
  | 'adaboost'
  | 'xgboost';

export type MlAlgorithmId = MlRegressionAlgo | MlClassificationAlgo;

export interface MlHealthResponse {
  ok: boolean;
  python: string;
  sklearn: string;
  xgboost: string;
  savedModelCount: number;
}

export interface MlHyperparameters {
  maxDepth?: number | null;
  nEstimators?: number;
  learningRate?: number;
  alpha?: number;
  balanceClasses?: boolean;
}

export interface MlTrainRequest {
  datasetName: string;
  rows: Record<string, CellValue>[];
  task: MlTaskType;
  targetColumn: string;
  featureColumns: string[];
  featureLabels?: Record<string, string>;
  algorithms: MlAlgorithmId[];
  testSize?: number;
  randomState?: number;
  hyperparameters?: MlHyperparameters;
  saveBestModel?: boolean;
  modelName?: string;
}

export interface MlFeatureImportance {
  feature: string;
  label?: string;
  importance: number;
  normalizedPct?: number;
  direction: 'positive' | 'negative' | 'neutral';
  rawValue?: number | null;
}

export interface MlRegressionMetrics {
  trainR2: number | null;
  testR2: number | null;
  rmse: number | null;
  mae: number | null;
}

export interface MlClassificationMetrics {
  trainAccuracy: number | null;
  testAccuracy: number | null;
  f1: number | null;
  precision: number | null;
  recall: number | null;
  rocAuc: number | null;
}

export interface MlModelResult {
  algorithm: MlAlgorithmId;
  label: string;
  task: MlTaskType;
  trainMs: number;
  primaryMetricName: string;
  primaryScore: number;
  overfitting: boolean;
  metrics: MlRegressionMetrics | MlClassificationMetrics;
  featureImportance: MlFeatureImportance[];
  // Regression fields
  actualVsPredicted?: Array<{ actual: number | null; predicted: number | null }>;
  residualHistogram?: Array<{ label: string; min: number; max: number; count: number }>;
  residuals?: Array<number | null>;
  // Classification fields
  classLabels?: string[];
  confusionMatrix?: { labels: string[]; matrix: number[][] };
  rocCurve?: Array<{ fpr: number; tpr: number }>;
  confidences?: Array<number | null>;
  // Common full-row outputs aligned to input dataset indices
  predictions: Array<number | string | null>;
  splits: Array<'train' | 'test' | null>;
  savedModelId?: string;
}

export interface SavedMlModelMeta {
  id: string;
  name: string;
  source: 'trained' | 'imported';
  datasetName?: string;
  task: MlTaskType;
  algorithm: string;
  algorithmLabel: string;
  targetColumn?: string;
  featureColumns?: string[];
  classLabels?: string[] | null;
  primaryMetricName?: string;
  primaryScore?: number;
  metrics?: Record<string, number | null>;
  rowCount?: number;
  format: string;
  fileName: string;
  sizeBytes?: number;
  createdAt: number;
}

export interface MlTrainResponse {
  task: MlTaskType;
  datasetName: string;
  targetColumn: string;
  featureColumns: string[];
  numericColumns: string[];
  categoricalColumns: string[];
  totalRows: number;
  validRows: number;
  trainRows: number;
  testRows: number;
  droppedTargetRows: number;
  imputedNulls: number;
  warnings: string[];
  bestAlgorithm: MlAlgorithmId;
  results: MlModelResult[];
  savedModel?: SavedMlModelMeta | null;
}

async function parseErrorDetail(resp: Response): Promise<string> {
  try {
    const json = (await resp.json()) as { detail?: string };
    if (json?.detail) return json.detail;
  } catch {
    // ignore json parse failure
  }
  return `Request failed (${resp.status})`;
}

const ML_API_BASE = (
  (import.meta.env.VITE_ML_API_URL as string | undefined) ?? ''
)
  .trim()
  .replace(/\/+$/, '');

function mlUrl(path: string): string {
  return `${ML_API_BASE}${path}`;
}

export async function checkMlHealth(): Promise<MlHealthResponse> {
  const resp = await fetch(mlUrl('/api/ml/health'), { cache: 'no-store' });
  if (!resp.ok) throw new Error(await parseErrorDetail(resp));
  return (await resp.json()) as MlHealthResponse;
}

export async function trainSupervisedModels(req: MlTrainRequest): Promise<MlTrainResponse> {
  const resp = await fetch(mlUrl('/api/ml/train'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  });
  if (!resp.ok) throw new Error(await parseErrorDetail(resp));
  return (await resp.json()) as MlTrainResponse;
}

export async function listSavedMlModels(): Promise<SavedMlModelMeta[]> {
  const resp = await fetch(mlUrl('/api/ml/models'), { cache: 'no-store' });
  if (!resp.ok) throw new Error(await parseErrorDetail(resp));
  const data = (await resp.json()) as { models: SavedMlModelMeta[] };
  return data.models ?? [];
}

export async function deleteSavedMlModel(modelId: string): Promise<void> {
  const resp = await fetch(mlUrl(`/api/ml/models/${encodeURIComponent(modelId)}`), {
    method: 'DELETE',
  });
  if (!resp.ok) throw new Error(await parseErrorDetail(resp));
}

export function getModelDownloadUrl(modelId: string): string {
  return mlUrl(`/api/ml/models/${encodeURIComponent(modelId)}/download`);
}
