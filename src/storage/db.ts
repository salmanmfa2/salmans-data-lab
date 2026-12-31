import Dexie, { type Table } from 'dexie';
import type { ColumnarTable, CustomMapPackMeta, ExportBundle, WorkspaceProject } from '@/types/schema';
import { makeId } from '@/engine/utils/formatters';

interface StoredTableRow {
  id: string; // `${projectId}::${datasetId}`
  projectId: string;
  datasetId: string;
  table: ColumnarTable;
}

export interface StoredCustomMapPackRow {
  id: string;
  meta: CustomMapPackMeta;
  rawJson: string;
  createdAt: number;
}

class PrismDatabase extends Dexie {
  projects!: Table<WorkspaceProject, string>;
  datasetTables!: Table<StoredTableRow, string>;
  customMapPacks!: Table<StoredCustomMapPackRow, string>;

  constructor() {
    super('PrismBI_v1');
    this.version(1).stores({
      projects: 'id, updatedAt',
      datasetTables: 'id, projectId, datasetId',
    });
    this.version(2).stores({
      projects: 'id, updatedAt',
      datasetTables: 'id, projectId, datasetId',
      customMapPacks: 'id, createdAt',
    });
  }
}

export const db = new PrismDatabase();

export async function listProjects(): Promise<WorkspaceProject[]> {
  return db.projects.orderBy('updatedAt').reverse().toArray();
}

export async function saveProject(project: WorkspaceProject): Promise<void> {
  await db.projects.put(project);
}

export async function saveProjectTable(projectId: string, table: ColumnarTable): Promise<void> {
  await db.datasetTables.put({
    id: `${projectId}::${table.datasetId}`,
    projectId,
    datasetId: table.datasetId,
    table,
  });
}

export async function saveProjectBundle(
  project: WorkspaceProject,
  tables: ColumnarTable[]
): Promise<void> {
  await db.transaction('rw', db.projects, db.datasetTables, async () => {
    await db.projects.put(project);
    for (const table of tables) {
      await db.datasetTables.put({
        id: `${project.id}::${table.datasetId}`,
        projectId: project.id,
        datasetId: table.datasetId,
        table,
      });
    }
  });
}

export async function loadProjectBundle(
  projectId: string
): Promise<{ project: WorkspaceProject; tables: ColumnarTable[] } | null> {
  const project = await db.projects.get(projectId);
  if (!project) return null;
  const rows = await db.datasetTables.where('projectId').equals(projectId).toArray();
  return {
    project,
    tables: rows.map((r) => r.table),
  };
}

export async function deleteProjectTable(projectId: string, datasetId: string): Promise<void> {
  await db.datasetTables.delete(`${projectId}::${datasetId}`);
}

export async function deleteProjectBundle(projectId: string): Promise<void> {
  await db.transaction('rw', db.projects, db.datasetTables, async () => {
    await db.projects.delete(projectId);
    await db.datasetTables.where('projectId').equals(projectId).delete();
  });
}

export async function buildExportBundle(projectId: string): Promise<ExportBundle> {
  const bundle = await loadProjectBundle(projectId);
  if (!bundle) throw new Error('Workspace not found for export.');
  return {
    version: 1,
    exportedAt: Date.now(),
    project: bundle.project,
    tables: bundle.tables,
  };
}

export async function parseAndImportBundle(
  jsonText: string
): Promise<{ project: WorkspaceProject; tables: ColumnarTable[] }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  const bundle = parsed as Partial<ExportBundle>;
  if (!bundle || bundle.version !== 1 || !bundle.project || !Array.isArray(bundle.tables)) {
    throw new Error("Unrecognized workspace format. Please select a Salman's Data Lab .json export file.");
  }

  const now = Date.now();
  const project: WorkspaceProject = {
    ...bundle.project,
    id: makeId('proj'),
    name: `${bundle.project.name} (Imported)`,
    createdAt: now,
    updatedAt: now,
  };

  await saveProjectBundle(project, bundle.tables);
  return { project, tables: bundle.tables };
}

export async function listCustomMapPacks(): Promise<CustomMapPackMeta[]> {
  const rows = await db.customMapPacks.orderBy('createdAt').reverse().toArray();
  return rows.map((r) => r.meta);
}

export async function saveCustomMapPack(meta: CustomMapPackMeta, rawJson: string): Promise<void> {
  await db.customMapPacks.put({
    id: meta.id,
    meta,
    rawJson,
    createdAt: meta.createdAt,
  });
}

export async function loadCustomMapPack(packId: string): Promise<StoredCustomMapPackRow | undefined> {
  return db.customMapPacks.get(packId);
}

export async function deleteCustomMapPack(packId: string): Promise<void> {
  await db.customMapPacks.delete(packId);
}
