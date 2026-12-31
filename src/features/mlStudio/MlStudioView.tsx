import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns3,
  Download,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  ServerOff,
  Table2,
  Trash2,
  Trophy,
} from 'lucide-react';
import type { CellValue, SemanticType } from '@/types/schema';
import { getEffectiveType } from '@/types/schema';
import { useWorkspaceStore } from '@/store/useWorkspaceStore';
import {
  checkMlHealth,
  deleteSavedMlModel,
  getModelDownloadUrl,
  listSavedMlModels,
  trainSupervisedModels,
  type MlAlgorithmId,
  type MlClassificationMetrics,
  type MlHealthResponse,
  type MlModelResult,
  type MlRegressionMetrics,
  type MlTaskType,
  type MlTrainResponse,
  type SavedMlModelMeta,
} from '@/services/mlClient';
import {
  ActualVsPredictedChart,
  ConfusionMatrixView,
  FeatureImportanceChart,
  ResidualHistogramChart,
  RocCurveChart,
} from '@/features/mlStudio/MlEvalCharts';

const REGRESSION_ALGO_LIST: Array<{ id: MlAlgorithmId; label: string; desc: string }> = [
  { id: 'linear', label: 'Linear / Ridge', desc: 'Fast explainable baseline' },
  { id: 'decision_tree', label: 'Decision Tree', desc: 'Simple nonlinear rules' },
  { id: 'random_forest', label: 'Random Forest', desc: 'Strong bagged ensemble' },
  { id: 'gradient_boosting', label: 'Gradient Boosting', desc: 'Sequential sklearn trees' },
  { id: 'adaboost', label: 'AdaBoost', desc: 'Adaptive boosted trees' },
  { id: 'xgboost', label: 'XGBoost', desc: 'High-accuracy gradient boosting' },
];

const CLASSIFICATION_ALGO_LIST: Array<{ id: MlAlgorithmId; label: string; desc: string }> = [
  { id: 'logistic', label: 'Logistic Regression', desc: 'Fast linear probabilities' },
  { id: 'decision_tree', label: 'Decision Tree', desc: 'Readable decision splits' },
  { id: 'random_forest', label: 'Random Forest', desc: 'Strong bagged ensemble' },
  { id: 'gradient_boosting', label: 'Gradient Boosting', desc: 'Sequential sklearn trees' },
  { id: 'adaboost', label: 'AdaBoost', desc: 'Adaptive boosted classifier' },
  { id: 'xgboost', label: 'XGBoost', desc: 'High-accuracy gradient boosting' },
];

function fmtScore(val: number | null | undefined, pct = false): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return pct ? `${(val * 100).toFixed(1)}%` : val.toFixed(3);
}

function fmtSampleValue(val: CellValue): string {
  if (val === null || val === undefined || val === '') return '—';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Number.isInteger(val)
      ? val.toLocaleString()
      : val.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  return String(val);
}

export function MlStudioView() {
  const {
    activeProject,
    selectedDatasetId,
    theme,
    getDatasetRowsForMl,
    createDatasetFromMlResult,
    appendColumnsToDataset,
    showToast,
  } = useWorkspaceStore();

  const datasets = activeProject?.datasets ?? [];
  const [subTab, setSubTab] = useState<'train' | 'models'>('train');
  const [health, setHealth] = useState<MlHealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(true);

  const [datasetId, setDatasetId] = useState<string>(
    () => selectedDatasetId ?? datasets[0]?.id ?? ''
  );
  const activeDataset = datasets.find((d) => d.id === datasetId) ?? datasets[0] ?? null;

  const [task, setTask] = useState<MlTaskType>('regression');
  const [targetColId, setTargetColId] = useState<string>('');
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [selectedAlgos, setSelectedAlgos] = useState<MlAlgorithmId[]>([
    'linear',
    'random_forest',
    'xgboost',
  ]);
  const [testSizePct, setTestSizePct] = useState<number>(20);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [maxDepth, setMaxDepth] = useState<string>('');
  const [nEstimators, setNEstimators] = useState<number>(100);
  const [learningRate, setLearningRate] = useState<number>(0.1);
  const [balanceClasses, setBalanceClasses] = useState<boolean>(false);

  const [training, setTraining] = useState(false);
  const [trainResponse, setTrainResponse] = useState<MlTrainResponse | null>(null);
  const [activeAlgoId, setActiveAlgoId] = useState<MlAlgorithmId | null>(null);
  const [savedModels, setSavedModels] = useState<SavedMlModelMeta[]>([]);

  // New table materialization options
  const [newTableName, setNewTableName] = useState<string>('');
  const [autoLinkNewTable, setAutoLinkNewTable] = useState<boolean>(true);
  const [includeSourceCols, setIncludeSourceCols] = useState<boolean>(true);

  const refreshHealthAndModels = async () => {
    setCheckingHealth(true);
    try {
      const h = await checkMlHealth();
      setHealth(h);
      setHealthError(null);
      const list = await listSavedMlModels().catch(() => []);
      setSavedModels(list);
    } catch (err) {
      setHealth(null);
      setHealthError(err instanceof Error ? err.message : 'Python ML sidecar unreachable.');
    } finally {
      setCheckingHealth(false);
    }
  };

  useEffect(() => {
    refreshHealthAndModels();
  }, []);

  // Auto-select smart target & hygiene-filtered features when dataset changes
  useEffect(() => {
    if (!activeDataset) return;
    if (activeDataset.id !== datasetId) {
      setDatasetId(activeDataset.id);
    }
    const measures = activeDataset.columns.filter((c) => {
      const t = getEffectiveType(c);
      return t === 'currency' || t === 'number' || t === 'percentage';
    });
    const cats = activeDataset.columns.filter((c) => {
      const t = getEffectiveType(c);
      return (t === 'category' || t === 'boolean') && c.stats.uniqueCount >= 2 && c.stats.uniqueCount <= 15;
    });
    const preferredTarget =
      measures.find((c) => /profit|revenue|sales|salary|gaji/i.test(c.name)) ??
      measures[0] ??
      cats[0];
    if (preferredTarget) {
      const t = getEffectiveType(preferredTarget);
      const nextTask: MlTaskType =
        t === 'currency' || t === 'number' || t === 'percentage' ? 'regression' : 'classification';
      setTask(nextTask);
      setTargetColId(preferredTarget.id);
      setSelectedAlgos(
        nextTask === 'regression'
          ? ['linear', 'random_forest', 'xgboost']
          : ['logistic', 'random_forest', 'xgboost']
      );
      const autoFeatures = activeDataset.columns
        .filter((c) => {
          if (c.id === preferredTarget.id) return false;
          const et = getEffectiveType(c);
          if (et === 'id' || et === 'date' || et === 'text') return false;
          if (et === 'category' && c.stats.uniqueCount > 30) return false;
          return true;
        })
        .map((c) => c.id);
      setSelectedFeatures(autoFeatures);
    }
    setTrainResponse(null);
    setActiveAlgoId(null);
  }, [activeDataset?.id]);

  const algoList = task === 'regression' ? REGRESSION_ALGO_LIST : CLASSIFICATION_ALGO_LIST;

  const validTargets = useMemo(() => {
    if (!activeDataset) return [];
    return activeDataset.columns.filter((c) => {
      const t = getEffectiveType(c);
      if (task === 'regression') return t === 'number' || t === 'currency' || t === 'percentage';
      return (t === 'category' || t === 'boolean') && c.stats.uniqueCount >= 2 && c.stats.uniqueCount <= 25;
    });
  }, [activeDataset, task]);

  const handleTaskSwitch = (nextTask: MlTaskType) => {
    if (nextTask === task) return;
    setTask(nextTask);
    setSelectedAlgos(
      nextTask === 'regression'
        ? ['linear', 'random_forest', 'xgboost']
        : ['logistic', 'random_forest', 'xgboost']
    );
    if (!activeDataset) return;
    const pool = activeDataset.columns.filter((c) => {
      const t = getEffectiveType(c);
      if (nextTask === 'regression') return t === 'number' || t === 'currency' || t === 'percentage';
      return (t === 'category' || t === 'boolean') && c.stats.uniqueCount >= 2 && c.stats.uniqueCount <= 25;
    });
    const nextTarget =
      (nextTask === 'classification'
        ? pool.find((c) => c.stats.categorySubtype === 'status')
        : pool.find((c) => /profit|revenue|sales/i.test(c.name))) ?? pool[0];
    if (nextTarget) {
      setTargetColId(nextTarget.id);
      setSelectedFeatures((prev) => prev.filter((id) => id !== nextTarget.id));
    } else {
      setTargetColId('');
    }
    setTrainResponse(null);
    setActiveAlgoId(null);
  };

  const toggleFeature = (colId: string) => {
    setSelectedFeatures((prev) =>
      prev.includes(colId) ? prev.filter((id) => id !== colId) : [...prev, colId]
    );
  };

  const toggleAlgo = (id: MlAlgorithmId) => {
    setSelectedAlgos((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  };

  const handleTrain = async () => {
    if (!activeDataset || !targetColId || selectedFeatures.length === 0 || selectedAlgos.length === 0) {
      showToast('Select a dataset, target column, features, and at least one algorithm.', 'error');
      return;
    }
    const payloadData = getDatasetRowsForMl(activeDataset.id);
    if (!payloadData) {
      showToast('Dataset rows are not loaded in memory yet.', 'error');
      return;
    }

    setTraining(true);
    try {
      const featureLabels: Record<string, string> = {};
      for (const col of activeDataset.columns) featureLabels[col.id] = col.label;

      const res = await trainSupervisedModels({
        datasetName: activeDataset.name,
        rows: payloadData.rows,
        task,
        targetColumn: targetColId,
        featureColumns: selectedFeatures.filter((id) => id !== targetColId),
        featureLabels,
        algorithms: selectedAlgos,
        testSize: testSizePct / 100,
        hyperparameters: {
          maxDepth: maxDepth.trim() ? Number(maxDepth) : null,
          nEstimators,
          learningRate,
          balanceClasses,
        },
        saveBestModel: true,
      });
      setTrainResponse(res);
      setActiveAlgoId(res.bestAlgorithm);
      const targetLbl =
        activeDataset.columns.find((c) => c.id === targetColId)?.label ?? targetColId;
      setNewTableName(`${activeDataset.name} — ${targetLbl} ML`);
      if (res.savedModel) {
        const list = await listSavedMlModels().catch(() => []);
        setSavedModels(list);
      }
      showToast(
        `Trained ${res.results.length} model${res.results.length > 1 ? 's' : ''}! Best: ${res.results[0].label}.`,
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Training failed.', 'error');
    } finally {
      setTraining(false);
    }
  };

  const selectedModel: MlModelResult | null = useMemo(() => {
    if (!trainResponse) return null;
    return (
      trainResponse.results.find((r) => r.algorithm === activeAlgoId) ??
      trainResponse.results[0] ??
      null
    );
  }, [trainResponse, activeAlgoId]);

  const buildOutputColumns = (model: MlModelResult) => {
    const cols: Array<{
      name: string;
      label: string;
      values: CellValue[];
      overrideType?: SemanticType;
    }> = [
      {
        name: 'ml_prediction',
        label: 'ML Prediction',
        values: model.predictions.map((v) => (v === undefined ? null : v)),
        overrideType: model.task === 'classification' ? 'category' : 'number',
      },
    ];
    if (model.task === 'regression' && model.residuals) {
      cols.push({
        name: 'ml_residual',
        label: 'ML Residual',
        values: model.residuals.map((v) => (v === undefined ? null : v)),
        overrideType: 'number',
      });
    }
    if (model.task === 'classification' && model.confidences) {
      cols.push({
        name: 'ml_confidence',
        label: 'ML Confidence',
        values: model.confidences.map((v) => (v === undefined ? null : v)),
        overrideType: 'percentage',
      });
    }
    cols.push({
      name: 'ml_split',
      label: 'ML Split',
      values: model.splits.map((v) => (v === undefined ? null : v)),
      overrideType: 'category',
    });
    return cols;
  };

  const handleCreateNewTable = async (navigateTo: 'data' | 'dashboard') => {
    if (!activeDataset || !selectedModel) return;
    await createDatasetFromMlResult({
      name: newTableName.trim() || `${activeDataset.name} — ML Predictions`,
      sourceDatasetId: activeDataset.id,
      extraColumns: buildOutputColumns(selectedModel),
      includeSourceColumns: includeSourceCols,
      autoLink: autoLinkNewTable,
      navigateTo,
    });
  };

  const handleAppendColumns = async () => {
    if (!activeDataset || !selectedModel) return;
    await appendColumnsToDataset(activeDataset.id, buildOutputColumns(selectedModel));
  };

  const handleDeleteModel = async (id: string) => {
    try {
      await deleteSavedMlModel(id);
      setSavedModels((prev) => prev.filter((m) => m.id !== id));
      showToast('Deleted saved model.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete model.', 'error');
    }
  };

  const targetColSchema = activeDataset?.columns.find((c) => c.id === targetColId);
  const srcPreviewRows = useMemo(() => {
    if (!activeDataset || !selectedModel) return [];
    const data = getDatasetRowsForMl(activeDataset.id);
    if (!data) return [];
    return data.rows.slice(0, 12).map((row, idx) => ({
      idx,
      actual: row[targetColId] ?? null,
      predicted: selectedModel.predictions[idx] ?? null,
      extra:
        selectedModel.task === 'regression'
          ? selectedModel.residuals?.[idx] ?? null
          : selectedModel.confidences?.[idx] ?? null,
      split: selectedModel.splits[idx] ?? null,
    }));
  }, [activeDataset, selectedModel, targetColId, getDatasetRowsForMl]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-slate-50/70 dark:bg-[#0b0f17]">
      {/* ML Studio Top Bar */}
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shadow-sm">
            <FlaskConical className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">ML Studio</h2>
              {checkingHealth ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[10px] text-slate-500">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" /> Checking Python...
                </span>
              ) : health ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold">
                  <CheckCircle2 className="w-3 h-3" />
                  Python {health.python} · sklearn {health.sklearn} · XGBoost {health.xgboost}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-semibold">
                  <ServerOff className="w-3 h-3" /> Python Backend Offline
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Train, compare, save &amp; materialize scikit-learn and XGBoost models into Salman&apos;s Data Lab tables
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setSubTab('train')}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                subTab === 'train'
                  ? 'bg-white dark:bg-[#192232] text-indigo-600 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Train &amp; Compare
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('models');
                refreshHealthAndModels();
              }}
              className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors ${
                subTab === 'models'
                  ? 'bg-white dark:bg-[#192232] text-indigo-600 dark:text-indigo-300 shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              Saved Models ({savedModels.length})
            </button>
          </div>
          <button
            type="button"
            onClick={refreshHealthAndModels}
            title="Check Python ML sidecar connection"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-indigo-600 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingHealth ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Offline Banner */}
      {!checkingHealth && !health && (
        <div className="mx-5 mt-4 p-4 rounded-xl border border-amber-500/35 bg-amber-500/10 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <ServerOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Local Python ML sidecar is not running on port 8000</div>
              <div className="mt-1 text-[11px] opacity-90">
                Start it in a terminal with{' '}
                <code className="px-1.5 py-0.5 rounded bg-amber-500/20 font-mono">npm run dev:ml</code>{' '}
                (or start both frontend + ML backend with{' '}
                <code className="px-1.5 py-0.5 rounded bg-amber-500/20 font-mono">npm run dev:full</code>
                ). Dashboard, Data &amp; Model tabs still work normally offline.
                {healthError && <span className="block mt-1 opacity-75">Detail: {healthError}</span>}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={refreshHealthAndModels}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400"
          >
            Retry Connection
          </button>
        </div>
      )}

      {/* Body */}
      {subTab === 'models' ? (
        <div className="flex-1 overflow-y-auto p-5">
          {savedModels.length === 0 ? (
            <div className="max-w-lg mx-auto mt-12 p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111722] text-center">
              <FlaskConical className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">No Saved Models Yet</h3>
              <p className="text-xs text-slate-500 mt-1">
                Train a model on the <strong>Train &amp; Compare</strong> tab — the winning pipeline is automatically persisted in <code className="font-mono">ml-backend/saved_models/</code> as a downloadable <code className="font-mono">.joblib</code> file.
              </p>
            </div>
          ) : (
            <div className="max-w-5xl mx-auto space-y-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                External model import (<code className="font-mono">.joblib</code> / <code className="font-mono">.pkl</code> / <code className="font-mono">.json</code>) &amp; inference column mapping arrive in Phase ML-2.
              </div>
              <div className="grid gap-3">
                {savedModels.map((m) => (
                  <div
                    key={m.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] flex flex-wrap items-center justify-between gap-4 shadow-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {m.name}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                          {m.task}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          {m.algorithmLabel}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-3 flex-wrap">
                        <span>Target: <strong>{m.targetColumn}</strong></span>
                        <span>Features: {m.featureColumns?.length ?? 0}</span>
                        <span>Rows: {m.rowCount?.toLocaleString() ?? '—'}</span>
                        <span>
                          {m.primaryMetricName}:{' '}
                          <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                            {fmtScore(m.primaryScore, m.task === 'classification')}
                          </strong>
                        </span>
                        <span>{new Date(m.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <a
                        href={getModelDownloadUrl(m.id)}
                        download={m.fileName}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>.{m.format}</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDeleteModel(m.id)}
                        title="Delete saved model"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left Config Sidebar */}
          <aside className="w-80 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-col overflow-y-auto p-4 space-y-4">
            {/* Dataset */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Dataset
              </label>
              <select
                value={activeDataset?.id ?? ''}
                onChange={(e) => setDatasetId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {datasets.map((ds) => (
                  <option key={ds.id} value={ds.id}>
                    {ds.name} ({ds.rowCount.toLocaleString()} rows)
                  </option>
                ))}
              </select>
            </div>

            {/* Task Toggle */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                ML Task
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'regression', label: 'Regression', sub: 'Predict Number' },
                    { id: 'classification', label: 'Classification', sub: 'Predict Category' },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleTaskSwitch(t.id)}
                    className={`p-2 rounded-xl border text-left transition-all ${
                      task === t.id
                        ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="text-xs font-semibold">{t.label}</div>
                    <div className="text-[10px] opacity-75">{t.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Target */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Target Column (Predict This)
              </label>
              <select
                value={targetColId}
                onChange={(e) => {
                  const next = e.target.value;
                  setTargetColId(next);
                  setSelectedFeatures((prev) => prev.filter((id) => id !== next));
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                {validTargets.length === 0 && (
                  <option value="">No valid {task} target columns</option>
                )}
                {validTargets.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.label} ({getEffectiveType(col)})
                  </option>
                ))}
              </select>
            </div>

            {/* Features */}
            {activeDataset && (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Features ({selectedFeatures.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedFeatures(
                        activeDataset.columns
                          .filter((c) => {
                            if (c.id === targetColId) return false;
                            const t = getEffectiveType(c);
                            return t !== 'id' && t !== 'date' && t !== 'text';
                          })
                          .map((c) => c.id)
                      )
                    }
                    className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    Auto-Select
                  </button>
                </div>
                <div className="max-h-40 overflow-y-auto p-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 space-y-1">
                  {activeDataset.columns
                    .filter((c) => c.id !== targetColId)
                    .map((col) => {
                      const checked = selectedFeatures.includes(col.id);
                      const effType = getEffectiveType(col);
                      return (
                        <label
                          key={col.id}
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded hover:bg-white dark:hover:bg-slate-800 cursor-pointer text-xs"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleFeature(col.id)}
                              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span className="truncate">{col.label}</span>
                          </span>
                          <span className="text-[9px] uppercase font-mono text-slate-400 shrink-0">
                            {effType.slice(0, 4)}
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Algorithms */}
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                Compare Algorithms ({selectedAlgos.length})
              </label>
              <div className="space-y-1">
                {algoList.map((algo) => {
                  const active = selectedAlgos.includes(algo.id);
                  return (
                    <label
                      key={algo.id}
                      className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer transition-colors ${
                        active
                          ? 'border-indigo-400 bg-indigo-50/70 dark:bg-indigo-500/10'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() => toggleAlgo(algo.id)}
                        className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {algo.label}
                        </div>
                        <div className="text-[10px] text-slate-400">{algo.desc}</div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Hyperparameters */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60"
              >
                <span>Split &amp; Hyperparameters</span>
                {showAdvanced ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {showAdvanced && (
                <div className="p-3 space-y-2.5 text-xs">
                  <div>
                    <label className="flex justify-between text-[10px] text-slate-500 mb-1">
                      <span>Test Split</span>
                      <span className="font-mono font-semibold">{testSizePct}%</span>
                    </label>
                    <input
                      type="range"
                      min={10}
                      max={40}
                      step={5}
                      value={testSizePct}
                      onChange={(e) => setTestSizePct(Number(e.target.value))}
                      className="w-full accent-indigo-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Depth</label>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        placeholder="Auto"
                        value={maxDepth}
                        onChange={(e) => setMaxDepth(e.target.value)}
                        className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Estimators</label>
                      <input
                        type="number"
                        min={10}
                        max={400}
                        step={10}
                        value={nEstimators}
                        onChange={(e) => setNEstimators(Math.max(10, Number(e.target.value) || 100))}
                        className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Learning Rate</label>
                    <input
                      type="number"
                      min={0.01}
                      max={1}
                      step={0.05}
                      value={learningRate}
                      onChange={(e) => setLearningRate(Number(e.target.value) || 0.1)}
                      className="w-full px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                    />
                  </div>
                  {task === 'classification' && (
                    <label className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={balanceClasses}
                        onChange={(e) => setBalanceClasses(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Balance class weights</span>
                    </label>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={training || !health || !activeDataset || !targetColId || selectedFeatures.length === 0 || selectedAlgos.length === 0}
              onClick={handleTrain}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-500 disabled:opacity-45 disabled:cursor-not-allowed shadow-sm transition-colors"
            >
              {training ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Training {selectedAlgos.length} models...</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Train &amp; Compare Models</span>
                </>
              )}
            </button>
          </aside>

          {/* Right Results Workspace */}
          <main className="flex-1 min-w-0 overflow-y-auto p-5 space-y-5">
            {!trainResponse ? (
              <div className="max-w-xl mx-auto mt-16 p-8 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#111722] text-center space-y-2">
                <FlaskConical className="w-10 h-10 text-indigo-500 mx-auto" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Train &amp; Compare Models Side-by-Side
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Pick a dataset, target column, features, and one or more algorithms on the left. Salman&apos;s Data Lab automatically runs a full <code className="font-mono">scikit-learn</code> preprocessing pipeline (imputation, scaling, one-hot encoding), ranks models on a holdout test split, and lets you materialize predictions straight into a <strong>new Salman&apos;s Data Lab table</strong>.
                </p>
              </div>
            ) : (
              <>
                {/* Warnings */}
                {trainResponse.warnings.length > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
                    {trainResponse.warnings.map((w, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Leaderboard */}
                <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] overflow-hidden shadow-sm">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-amber-500" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Model Leaderboard — {trainResponse.task === 'regression' ? 'Regression' : 'Classification'}
                      </h3>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      Train: {trainResponse.trainRows.toLocaleString()} · Test: {trainResponse.testRows.toLocaleString()} rows · Click a row to inspect
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead className="bg-slate-50 dark:bg-[#0e131d] border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-2 text-left">Algorithm</th>
                          {trainResponse.task === 'regression' ? (
                            <>
                              <th className="px-3 py-2 text-right">Test R²</th>
                              <th className="px-3 py-2 text-right">Train R²</th>
                              <th className="px-3 py-2 text-right">RMSE</th>
                              <th className="px-3 py-2 text-right">MAE</th>
                            </>
                          ) : (
                            <>
                              <th className="px-3 py-2 text-right">Test F1</th>
                              <th className="px-3 py-2 text-right">Accuracy</th>
                              <th className="px-3 py-2 text-right">Precision</th>
                              <th className="px-3 py-2 text-right">Recall</th>
                              <th className="px-3 py-2 text-right">ROC-AUC</th>
                            </>
                          )}
                          <th className="px-3 py-2 text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                        {trainResponse.results.map((r, idx) => {
                          const isSelected = selectedModel?.algorithm === r.algorithm;
                          return (
                            <tr
                              key={r.algorithm}
                              onClick={() => setActiveAlgoId(r.algorithm)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-indigo-50/80 dark:bg-indigo-500/15'
                                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="px-4 py-2.5 font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                                <span>{r.label}</span>
                                {idx === 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold uppercase">
                                    Best
                                  </span>
                                )}
                                {r.overfitting && (
                                  <span
                                    title="Large gap between train and test scores — consider reducing Max Depth"
                                    className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9px] font-semibold"
                                  >
                                    Overfit?
                                  </span>
                                )}
                              </td>
                              {r.task === 'regression' ? (() => {
                                const m = r.metrics as MlRegressionMetrics;
                                return (
                                  <>
                                    <td className="px-3 py-2.5 text-right font-mono font-bold text-indigo-600 dark:text-indigo-300">
                                      {fmtScore(m.testR2)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono text-slate-500">
                                      {fmtScore(m.trainR2)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.rmse)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.mae)}
                                    </td>
                                  </>
                                );
                              })() : (() => {
                                const m = r.metrics as MlClassificationMetrics;
                                return (
                                  <>
                                    <td className="px-3 py-2.5 text-right font-mono font-bold text-indigo-600 dark:text-indigo-300">
                                      {fmtScore(m.f1, true)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.testAccuracy, true)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.precision, true)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.recall, true)}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono">
                                      {fmtScore(m.rocAuc)}
                                    </td>
                                  </>
                                );
                              })()}
                              <td className="px-3 py-2.5 text-right font-mono text-slate-400 whitespace-nowrap">
                                {r.trainMs} ms
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* Materialize ML Results Bar */}
                {selectedModel && (
                  <section className="rounded-2xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 p-4 flex flex-wrap items-end justify-between gap-3">
                    <div className="space-y-2 flex-1 min-w-[240px]">
                      <div className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                        Materialize &ldquo;{selectedModel.label}&rdquo; Predictions Into Salman&apos;s Data Lab
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        <input
                          type="text"
                          value={newTableName}
                          onChange={(e) => setNewTableName(e.target.value)}
                          placeholder="New table name..."
                          className="px-3 py-1.5 text-xs rounded-lg border border-indigo-300/70 dark:border-indigo-500/40 bg-white dark:bg-slate-900 w-64"
                        />
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={includeSourceCols}
                            onChange={(e) => setIncludeSourceCols(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Include source columns</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={autoLinkNewTable}
                            onChange={(e) => setAutoLinkNewTable(e.target.checked)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Auto-link via ID</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleAppendColumns}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:border-indigo-400"
                      >
                        <Columns3 className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Append Columns</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCreateNewTable('data')}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm"
                      >
                        <Table2 className="w-3.5 h-3.5" />
                        <span>Create New Table</span>
                      </button>
                      {selectedModel.savedModelId && (
                        <a
                          href={getModelDownloadUrl(selectedModel.savedModelId)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-emerald-400/70 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>.joblib</span>
                        </a>
                      )}
                    </div>
                  </section>
                )}

                {/* Evaluation Charts */}
                {selectedModel && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] shadow-sm">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
                        Feature Importance / Key Drivers
                      </h4>
                      <FeatureImportanceChart items={selectedModel.featureImportance} theme={theme} />
                    </div>

                    {selectedModel.task === 'regression' ? (
                      <>
                        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] shadow-sm">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
                            Actual vs. Predicted (Test Set)
                          </h4>
                          <ActualVsPredictedChart
                            points={selectedModel.actualVsPredicted ?? []}
                            theme={theme}
                          />
                        </div>
                        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] shadow-sm lg:col-span-2">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
                            Residual Error Distribution (Test Set)
                          </h4>
                          <ResidualHistogramChart
                            bins={selectedModel.residualHistogram ?? []}
                            theme={theme}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] shadow-sm">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
                            Confusion Matrix (Test Set)
                          </h4>
                          {selectedModel.confusionMatrix && (
                            <ConfusionMatrixView
                              labels={selectedModel.confusionMatrix.labels}
                              matrix={selectedModel.confusionMatrix.matrix}
                            />
                          )}
                        </div>
                        {selectedModel.rocCurve && selectedModel.rocCurve.length > 0 && (
                          <div className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] shadow-sm lg:col-span-2">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-2">
                              ROC Curve (AUC:{' '}
                              {fmtScore((selectedModel.metrics as MlClassificationMetrics).rocAuc)})
                            </h4>
                            <RocCurveChart
                              curve={selectedModel.rocCurve}
                              auc={(selectedModel.metrics as MlClassificationMetrics).rocAuc}
                              theme={theme}
                            />
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}

                {/* Sample Predictions Table */}
                {selectedModel && srcPreviewRows.length > 0 && (
                  <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924] overflow-hidden shadow-sm">
                    <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Predictions Sample (First 12 Rows)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead className="bg-slate-50 dark:bg-[#0e131d] text-[10px] uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="px-4 py-2 text-right w-12">#</th>
                            <th className="px-3 py-2 text-left">
                              Actual ({targetColSchema?.label ?? targetColId})
                            </th>
                            <th className="px-3 py-2 text-left">ML Prediction</th>
                            <th className="px-3 py-2 text-right">
                              {selectedModel.task === 'regression' ? 'Residual' : 'Confidence'}
                            </th>
                            <th className="px-3 py-2 text-center">Split</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {srcPreviewRows.map((r) => (
                            <tr key={r.idx}>
                              <td className="px-4 py-2 text-right font-mono text-slate-400">
                                {r.idx + 1}
                              </td>
                              <td className="px-3 py-2 font-mono">{fmtSampleValue(r.actual)}</td>
                              <td className="px-3 py-2 font-mono font-semibold text-indigo-600 dark:text-indigo-300">
                                {fmtSampleValue(r.predicted)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {r.extra === null
                                  ? '—'
                                  : selectedModel.task === 'regression'
                                    ? Number(r.extra).toFixed(2)
                                    : `${(Number(r.extra) * 100).toFixed(1)}%`}
                              </td>
                              <td className="px-3 py-2 text-center">
                                {r.split && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase ${
                                      r.split === 'test'
                                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500'
                                    }`}
                                  >
                                    {r.split}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}
              </>
            )}
          </main>
        </div>
      )}
    </div>
  );
}
