import React, { useEffect, useMemo, useState } from 'react';
import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type NodeChange,
  applyNodeChanges,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  LayoutGrid,
  Link2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  FilterDirection,
  RelationshipCardinality,
} from '@/types/schema';
import {
  getCardinalityLabel,
  useWorkspaceStore,
} from '@/store/useWorkspaceStore';
import { DatasetTableNode, type DatasetNode } from '@/features/modelView/DatasetTableNode';

const nodeTypes = { datasetTable: DatasetTableNode };

function stripHandleSide(handleId: string | null | undefined): string {
  if (!handleId) return '';
  return handleId.replace(/::(left|right)$/, '');
}

export function ModelView() {
  const {
    activeProject,
    theme,
    relationshipSuggestions,
    addRelationship,
    updateRelationship,
    removeRelationship,
    updateDatasetModelPosition,
    autoLayoutModel,
    setActiveView,
  } = useWorkspaceStore();

  const datasets = activeProject?.datasets ?? [];
  const relationships = activeProject?.relationships ?? [];

  const [selectedRelId, setSelectedRelId] = useState<string | null>(null);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualFromDs, setManualFromDs] = useState('');
  const [manualFromCol, setManualFromCol] = useState('');
  const [manualToDs, setManualToDs] = useState('');
  const [manualToCol, setManualToCol] = useState('');
  const [manualDir, setManualDir] = useState<FilterDirection>('single');

  const computedNodes = useMemo<DatasetNode[]>(() => {
    return datasets.map((ds, idx) => {
      const linkedCols = new Set<string>();
      for (const r of relationships) {
        if (r.fromDatasetId === ds.id) linkedCols.add(r.fromColumnId);
        if (r.toDatasetId === ds.id) linkedCols.add(r.toColumnId);
      }
      return {
        id: ds.id,
        type: 'datasetTable',
        position: ds.modelPosition ?? {
          x: 80 + (idx % 3) * 340,
          y: 80 + Math.floor(idx / 3) * 300,
        },
        data: {
          dataset: ds,
          linkedColumnIds: Array.from(linkedCols),
        },
      };
    });
  }, [datasets, relationships]);

  const [nodes, setNodes] = useState<DatasetNode[]>(computedNodes);

  useEffect(() => {
    setNodes(computedNodes);
  }, [computedNodes]);

  const edges = useMemo<Edge[]>(() => {
    return relationships.map((rel) => {
      const fromNode = nodes.find((n) => n.id === rel.fromDatasetId);
      const toNode = nodes.find((n) => n.id === rel.toDatasetId);
      const fromIsLeft = (fromNode?.position.x ?? 0) <= (toNode?.position.x ?? 0);

      const matchPct =
        rel.matchRate !== undefined ? ` · ${Math.round(rel.matchRate * 100)}%` : '';
      const flowGlyph =
        rel.cardinality === 'one_to_one' || rel.filterDirection === 'both'
          ? '↔'
          : rel.cardinality === 'many_to_one'
            ? '←'
            : '→';

      const isSelected = selectedRelId === rel.id;
      const stroke = isSelected ? '#4f46e5' : '#6366f1';

      const markerEnd =
        rel.cardinality === 'one_to_many' ||
        rel.cardinality === 'one_to_one' ||
        rel.filterDirection === 'both'
          ? { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 }
          : undefined;

      const markerStart =
        rel.cardinality === 'many_to_one' ||
        rel.cardinality === 'one_to_one' ||
        rel.filterDirection === 'both'
          ? { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 }
          : undefined;

      return {
        id: rel.id,
        source: rel.fromDatasetId,
        sourceHandle: `${rel.fromColumnId}::${fromIsLeft ? 'right' : 'left'}`,
        target: rel.toDatasetId,
        targetHandle: `${rel.toColumnId}::${fromIsLeft ? 'left' : 'right'}`,
        type: 'smoothstep',
        animated: isSelected,
        markerStart,
        markerEnd,
        label: `${getCardinalityLabel(rel.cardinality)} ${flowGlyph}${matchPct}`,
        labelStyle: {
          fill: theme === 'dark' ? '#e2e8f0' : '#1e293b',
          fontSize: 11,
          fontWeight: 600,
        },
        labelBgStyle: {
          fill: theme === 'dark' ? '#171f2e' : '#ffffff',
          fillOpacity: 0.95,
          stroke: isSelected ? '#6366f1' : theme === 'dark' ? '#334155' : '#cbd5e1',
          strokeWidth: 1,
        },
        labelBgPadding: [6, 4] as [number, number],
        labelBgBorderRadius: 6,
        style: {
          stroke,
          strokeWidth: isSelected ? 2.8 : 2,
        },
      };
    });
  }, [relationships, nodes, selectedRelId, theme]);

  const handleNodesChange = (changes: NodeChange<DatasetNode>[]) => {
    setNodes((nds) => applyNodeChanges(changes, nds));
  };

  const handleConnect = async (conn: Connection) => {
    if (!conn.source || !conn.target) return;
    const fromColumnId = stripHandleSide(conn.sourceHandle);
    const toColumnId = stripHandleSide(conn.targetHandle);
    if (!fromColumnId || !toColumnId) return;
    await addRelationship({
      fromDatasetId: conn.source,
      fromColumnId,
      toDatasetId: conn.target,
      toColumnId,
      filterDirection: 'single',
    });
  };

  const selectedRel = relationships.find((r) => r.id === selectedRelId) ?? null;

  const getDatasetName = (id: string) => datasets.find((d) => d.id === id)?.name ?? id;
  const getColLabel = (dsId: string, colId: string) =>
    datasets.find((d) => d.id === dsId)?.columns.find((c) => c.id === colId)?.label ?? colId;

  const openManualCreator = () => {
    if (datasets.length >= 2) {
      setManualFromDs(datasets[0].id);
      setManualFromCol(datasets[0].columns[0]?.id ?? '');
      setManualToDs(datasets[1].id);
      setManualToCol(datasets[1].columns[0]?.id ?? '');
    }
    setShowManualForm(true);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualFromDs || !manualFromCol || !manualToDs || !manualToCol) return;
    const res = await addRelationship({
      fromDatasetId: manualFromDs,
      fromColumnId: manualFromCol,
      toDatasetId: manualToDs,
      toColumnId: manualToCol,
      filterDirection: manualDir,
    });
    if (res.ok) setShowManualForm(false);
  };

  if (datasets.length === 0) {
    return (
      <div className="h-full flex items-center justify-center bg-slate-50 dark:bg-[#0b0f17] p-8">
        <div className="max-w-md text-center p-8 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131924]">
          <GitBranch className="w-10 h-10 text-indigo-500 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Relationship Model View
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
            Upload two or more datasets in Data View, then visually link matching keys here so filters and charts work seamlessly across tables.
          </p>
          <button
            onClick={() => setActiveView('data')}
            className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-500"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Datasets</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Main Interactive Relationship Graph */}
      <div className="flex-1 relative h-full bg-slate-50 dark:bg-[#0b0f17]">
        {/* Floating Instruction Pill & Auto-Layout */}
        <div className="absolute top-3.5 left-3.5 right-3.5 z-10 flex items-center justify-between gap-2 pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/90 dark:bg-[#131924]/90 backdrop-blur-sm shadow-sm text-xs text-slate-600 dark:text-slate-300">
            <Link2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>
              Drag from any column dot to another table&apos;s column to create a live relationship.
            </span>
          </div>

          <button
            type="button"
            onClick={autoLayoutModel}
            className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-[#131924]/95 backdrop-blur-sm shadow-sm text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors shrink-0"
          >
            <LayoutGrid className="w-3.5 h-3.5 text-indigo-500" />
            <span>Auto-Layout</span>
          </button>
        </div>

        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          connectionMode={ConnectionMode.Loose}
          onNodesChange={handleNodesChange}
          onNodeDragStop={(_e, node) => updateDatasetModelPosition(node.id, node.position)}
          onConnect={handleConnect}
          onEdgeClick={(_e, edge) => setSelectedRelId(edge.id)}
          onPaneClick={() => setSelectedRelId(null)}
          fitView
          fitViewOptions={{ padding: 0.3 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background
            color={theme === 'dark' ? '#1e293b' : '#cbd5e1'}
            gap={20}
            size={1.2}
          />
          <Controls />
          <MiniMap
            bgColor={theme === 'dark' ? '#131924' : '#ffffff'}
            nodeColor={theme === 'dark' ? '#475569' : '#94a3b8'}
            maskColor={theme === 'dark' ? 'rgba(11, 15, 23, 0.72)' : 'rgba(241, 245, 249, 0.72)'}
            className="!w-36 !h-24 !rounded-xl !overflow-hidden !border !border-slate-200 dark:!border-slate-700"
          />
        </ReactFlow>
      </div>

      {/* Right Sidebar: Suggestions, Relationships & Link Editor */}
      <aside className="w-80 shrink-0 border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-indigo-500" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Relationships ({relationships.length})
            </h3>
          </div>
          {datasets.length >= 2 && (
            <button
              onClick={openManualCreator}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 transition-colors"
            >
              <Plus className="w-3 h-3" />
              <span>Link</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {/* Manual Link Creator */}
          {showManualForm && datasets.length >= 2 && (
            <form
              onSubmit={handleManualSubmit}
              className="p-3 rounded-xl border border-indigo-300 dark:border-indigo-500/40 bg-indigo-50/50 dark:bg-indigo-500/10 space-y-2.5"
            >
              <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                Create Table Relationship
              </div>
              <div className="space-y-1.5">
                <label className="block text-[10px] font-semibold uppercase text-slate-500">
                  From Table & Column
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={manualFromDs}
                    onChange={(e) => {
                      const ds = datasets.find((d) => d.id === e.target.value);
                      setManualFromDs(e.target.value);
                      setManualFromCol(ds?.columns[0]?.id ?? '');
                    }}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={manualFromCol}
                    onChange={(e) => setManualFromCol(e.target.value)}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {(datasets.find((d) => d.id === manualFromDs)?.columns ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[10px] font-semibold uppercase text-slate-500">
                  To Table & Column
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={manualToDs}
                    onChange={(e) => {
                      const ds = datasets.find((d) => d.id === e.target.value);
                      setManualToDs(e.target.value);
                      setManualToCol(ds?.columns[0]?.id ?? '');
                    }}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {datasets.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={manualToCol}
                    onChange={(e) => setManualToCol(e.target.value)}
                    className="px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                  >
                    {(datasets.find((d) => d.id === manualToDs)?.columns ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                  Filter Flow
                </label>
                <select
                  value={manualDir}
                  onChange={(e) => setManualDir(e.target.value as FilterDirection)}
                  className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="single">Single (One → Many, recommended)</option>
                  <option value="both">Bidirectional (Both ways)</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setShowManualForm(false)}
                  className="px-2.5 py-1 text-xs rounded-lg border border-slate-300 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-3 py-1 text-xs font-semibold rounded-lg bg-indigo-600 text-white hover:bg-indigo-500"
                >
                  Connect
                </button>
              </div>
            </form>
          )}

          {/* Auto-detected suggestions */}
          {relationshipSuggestions.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Detected Suggestions</span>
              </div>
              {relationshipSuggestions.map((sug, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/10 space-y-2"
                >
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                    {getDatasetName(sug.fromDatasetId)}.
                    <span className="font-mono text-indigo-600 dark:text-indigo-400">
                      {getColLabel(sug.fromDatasetId, sug.fromColumnId)}
                    </span>{' '}
                    → {getDatasetName(sug.toDatasetId)}.
                    <span className="font-mono text-indigo-600 dark:text-indigo-400">
                      {getColLabel(sug.toDatasetId, sug.toColumnId)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-amber-700 dark:text-amber-300 font-medium">
                      {Math.round(sug.matchRate * 100)}% key match ({getCardinalityLabel(sug.cardinality)})
                    </span>
                    <button
                      onClick={() =>
                        addRelationship({
                          fromDatasetId: sug.fromDatasetId,
                          fromColumnId: sug.fromColumnId,
                          toDatasetId: sug.toDatasetId,
                          toColumnId: sug.toColumnId,
                          filterDirection: 'single',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 font-semibold hover:bg-amber-400"
                    >
                      Connect
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Selected Relationship Inspector */}
          {selectedRel && (
            <div className="p-3.5 rounded-xl border border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/40 dark:bg-indigo-500/10 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  Selected Link
                </span>
                <button
                  onClick={() => {
                    removeRelationship(selectedRel.id);
                    setSelectedRelId(null);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Delete</span>
                </button>
              </div>

              <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                {getDatasetName(selectedRel.fromDatasetId)}.
                {getColLabel(selectedRel.fromDatasetId, selectedRel.fromColumnId)}
                <span className="mx-1.5 text-indigo-500">↔</span>
                {getDatasetName(selectedRel.toDatasetId)}.
                {getColLabel(selectedRel.toDatasetId, selectedRel.toColumnId)}
              </div>

              {selectedRel.matchRate !== undefined && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>Key Match Health</span>
                    </span>
                    <span className="font-mono font-semibold">
                      {Math.round(selectedRel.matchRate * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.round(selectedRel.matchRate * 100)}%` }}
                    />
                  </div>
                  {selectedRel.matchedCount !== undefined && selectedRel.totalCount !== undefined && (
                    <div className="text-[10px] text-slate-500">
                      {selectedRel.matchedCount.toLocaleString()} of{' '}
                      {selectedRel.totalCount.toLocaleString()} rows matched
                    </div>
                  )}
                  {selectedRel.unmatchedSamples && selectedRel.unmatchedSamples.length > 0 && (
                    <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 space-y-1">
                      <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Unmatched Sample Keys</span>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {selectedRel.unmatchedSamples.map((k) => (
                          <span
                            key={k}
                            className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/80 border border-amber-500/20 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                          >
                            {k}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Cardinality
                </label>
                <select
                  value={selectedRel.cardinality}
                  onChange={(e) =>
                    updateRelationship(selectedRel.id, {
                      cardinality: e.target.value as RelationshipCardinality,
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
                >
                  <option value="many_to_one">Many to One (N : 1)</option>
                  <option value="one_to_many">One to Many (1 : N)</option>
                  <option value="one_to_one">One to One (1 : 1)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Cross-Filter Direction
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    onClick={() => updateRelationship(selectedRel.id, { filterDirection: 'single' })}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded-lg border ${
                      selectedRel.filterDirection === 'single'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>Single</span>
                  </button>
                  <button
                    onClick={() => updateRelationship(selectedRel.id, { filterDirection: 'both' })}
                    className={`inline-flex items-center justify-center gap-1 py-1.5 text-xs font-medium rounded-lg border ${
                      selectedRel.filterDirection === 'both'
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                    <span>Both</span>
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1.5">
                  {selectedRel.filterDirection === 'both'
                    ? 'Filters propagate in both directions between these tables.'
                    : 'Filters flow from the One-side table to the Many-side table.'}
                </p>
              </div>
            </div>
          )}

          {/* Active Relationships List */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Active Links
            </div>
            {relationships.map((rel) => {
              const active = selectedRelId === rel.id;
              return (
                <button
                  key={rel.id}
                  onClick={() => setSelectedRelId(rel.id)}
                  className={`w-full text-left p-2.5 rounded-xl border transition-all ${
                    active
                      ? 'border-indigo-400 dark:border-indigo-500/60 bg-indigo-50/70 dark:bg-indigo-500/15'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <span className="truncate">
                      {getDatasetName(rel.fromDatasetId)} → {getDatasetName(rel.toDatasetId)}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 text-[10px] font-mono shrink-0">
                      {getCardinalityLabel(rel.cardinality)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono truncate">
                      {getColLabel(rel.fromDatasetId, rel.fromColumnId)} ={' '}
                      {getColLabel(rel.toDatasetId, rel.toColumnId)}
                    </span>
                    {rel.matchRate !== undefined && (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium shrink-0 ml-1">
                        {Math.round(rel.matchRate * 100)}%
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

            {relationships.length === 0 && (
              <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-400">
                {datasets.length < 2
                  ? 'Upload another dataset to start linking tables together.'
                  : 'No relationships yet. Drag between columns on the canvas or click "+ Link".'}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
