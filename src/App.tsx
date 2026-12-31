import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Database,
  Download,
  Eye,
  FileCode2,
  FlaskConical,
  FolderPlus,
  GitBranch,
  Globe,
  Layers,
  LayoutDashboard,
  Moon,
  Pencil,
  Printer,
  Redo2,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { DateOrder, WorkspaceLocale } from '@/types/schema';
import {
  getProjectPages,
  getWidgetPageId,
  useWorkspaceStore,
  type AppView,
} from '@/store/useWorkspaceStore';
import { engineClient } from '@/engine/worker/engineClient';
import { buildStandaloneHtmlReport } from '@/utils/exportHtmlReport';
import { DashboardView } from '@/features/dashboard/DashboardView';
import { DataSetupWizardModal } from '@/features/dataView/DataSetupWizardModal';

const DataView = lazy(() =>
  import('@/features/dataView/DataView').then((m) => ({ default: m.DataView }))
);
const ModelView = lazy(() =>
  import('@/features/modelView/ModelView').then((m) => ({ default: m.ModelView }))
);
const MlStudioView = lazy(() =>
  import('@/features/mlStudio/MlStudioView').then((m) => ({ default: m.MlStudioView }))
);

export function App() {
  const {
    initialized,
    loading,
    busyMessage,
    theme,
    activeView,
    presentMode,
    projects,
    activeProject,
    activePageId,
    pendingSetup,
    relationshipSuggestions,
    past,
    future,
    toast,
    showToast,
    bootstrap,
    toggleTheme,
    setActiveView,
    setPresentMode,
    switchProject,
    createEmptyProject,
    createSampleProject,
    renameProject,
    setWorkspaceLocale,
    deleteProject,
    exportActiveWorkspace,
    importWorkspaceFile,
    undo,
    redo,
    clearToast,
  } = useWorkspaceStore();

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [localeMenuOpen, setLocaleMenuOpen] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const localeRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!initialized) bootstrap();
  }, [initialized, bootstrap]);

  // Global keyboard shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Y, Escape to exit present mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape' && presentMode) {
        setPresentMode(false);
        return;
      }

      if (inInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo, presentMode, setPresentMode]);

  useEffect(() => {
    if (!projectMenuOpen && !localeMenuOpen) return;
    const handler = (e: MouseEvent) => {
      if (projectMenuOpen && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
      }
      if (localeMenuOpen && localeRef.current && !localeRef.current.contains(e.target as Node)) {
        setLocaleMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [projectMenuOpen, localeMenuOpen]);

  const handleExportHtml = async () => {
    if (!activeProject) return;
    const pages = getProjectPages(activeProject);
    const page = pages.find((p) => p.id === activePageId) ?? pages[0];
    const pageWidgets = activeProject.widgets.filter((w) => getWidgetPageId(w, pages) === page.id);
    try {
      const [insights, results] = await Promise.all([
        engineClient.request({
          type: 'GENERATE_INSIGHTS',
          relationships: activeProject.relationships,
          filters: activeProject.filters,
        }),
        Promise.all(
          pageWidgets.map((widget) =>
            engineClient.request({
              type: 'RUN_WIDGET_QUERY',
              widget,
              relationships: activeProject.relationships,
              filters: activeProject.filters,
            })
          )
        ),
      ]);
      const html = buildStandaloneHtmlReport({
        project: activeProject,
        pageName: page.name,
        insights,
        widgets: pageWidgets.map((widget, i) => ({ widget, result: results[i] })),
      });
      const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safe = `${activeProject.name}-${page.name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      a.href = url;
      a.download = `${safe || 'salmans-data-lab-report'}.html`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported standalone offline HTML report!', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'HTML export failed.', 'error');
    }
  };

  const navItems: Array<{
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    alert?: boolean;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      badge: activeProject?.widgets.length,
    },
    {
      id: 'data',
      label: 'Data',
      icon: Database,
      badge: activeProject?.datasets.length,
    },
    {
      id: 'model',
      label: 'Model',
      icon: GitBranch,
      badge: activeProject?.relationships.length,
      alert: relationshipSuggestions.length > 0,
    },
    {
      id: 'ml',
      label: 'ML Studio',
      icon: FlaskConical,
    },
  ];

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 dark:bg-[#0b0f17] text-slate-900 dark:text-slate-100">
      <input
        ref={importInputRef}
        type="file"
        accept=".json,.prism.json"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) await importWorkspaceFile(f);
        }}
      />

      {/* Top Application Bar */}
      <header className="no-print relative z-40 h-[52px] px-3.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#10151f] flex items-center justify-between gap-3 shrink-0">
        {/* Left: Brand + Workspace Switcher */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-600 text-white flex items-center justify-center shadow-sm">
              <Layers className="w-4 h-4" />
            </div>
            <span className="font-bold text-sm tracking-tight whitespace-nowrap hidden sm:inline">
              Salman&apos;s <span className="text-indigo-500">Data Lab</span>
            </span>
          </div>

          <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>

          {/* Workspace Switcher & Inline Title */}
          <div ref={menuRef} className="relative min-w-0">
            {editingTitle ? (
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  renameProject(titleDraft);
                  setEditingTitle(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    renameProject(titleDraft);
                    setEditingTitle(false);
                  } else if (e.key === 'Escape') {
                    setEditingTitle(false);
                  }
                }}
                className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-indigo-400 bg-white dark:bg-slate-900 focus:outline-none w-52"
                autoFocus
              />
            ) : (
              <div className="flex items-center gap-1 min-w-0">
                <button
                  onClick={() => setProjectMenuOpen((o) => !o)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors max-w-[190px] min-w-0"
                >
                  <span className="truncate">{activeProject?.name ?? 'Loading...'}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </button>
                {activeProject && !presentMode && (
                  <button
                    onClick={() => {
                      setTitleDraft(activeProject.name);
                      setEditingTitle(true);
                    }}
                    title="Rename workspace"
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            {projectMenuOpen && (
              <div className="absolute left-0 top-full mt-1.5 z-50 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141b27] shadow-xl p-2 space-y-1">
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Saved Local Workspaces ({projects.length})
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                  {projects.map((p) => {
                    const isCurrent = p.id === activeProject?.id;
                    return (
                      <div
                        key={p.id}
                        className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs cursor-pointer ${
                          isCurrent
                            ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                        onClick={() => {
                          setProjectMenuOpen(false);
                          if (!isCurrent) switchProject(p.id);
                        }}
                      >
                        <div className="min-w-0">
                          <div className="truncate">{p.name}</div>
                          <div className="text-[10px] text-slate-400 font-normal">
                            {p.datasets.length} datasets · {p.widgets.length} widgets
                          </div>
                        </div>
                        {projects.length > 1 && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteProject(p.id);
                            }}
                            title="Delete workspace"
                            className="opacity-0 group-hover:opacity-100 p-1 rounded text-slate-400 hover:text-rose-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="pt-1.5 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <button
                    onClick={() => {
                      setProjectMenuOpen(false);
                      createEmptyProject();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-indigo-500" />
                    <span>New Blank Workspace</span>
                  </button>
                  <button
                    onClick={() => {
                      setProjectMenuOpen(false);
                      createSampleProject();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                    <span>New Sample Commerce Workspace</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Center: View Switcher Pills */}
        {!presentMode && (
          <nav className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shrink-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveView(item.id)}
                  className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-all ${
                    active
                      ? 'bg-white dark:bg-[#192232] text-indigo-600 dark:text-indigo-300 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        active
                          ? 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                          : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                  {item.alert && (
                    <span className="w-2 h-2 rounded-full bg-amber-500 absolute -top-0.5 -right-0.5" />
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {/* Right: Undo/Redo, Present, Export/Import, Theme */}
        <div className="flex items-center justify-end gap-1.5 shrink-0">
          {!presentMode && (
            <div className="hidden md:flex items-center gap-0.5 mr-1">
              <button
                onClick={undo}
                disabled={past.length === 0}
                title="Undo (Ctrl+Z)"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                onClick={redo}
                disabled={future.length === 0}
                title="Redo (Ctrl+Y)"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeView === 'dashboard' && (
            <>
              <button
                onClick={handleExportHtml}
                title="Export self-contained offline HTML report"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">HTML</span>
              </button>
              <button
                onClick={() => window.print()}
                title="Print dashboard or save as PDF report"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Print / PDF</span>
              </button>
              <button
                onClick={() => setPresentMode(!presentMode)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  presentMode
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-500'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{presentMode ? 'Exit Present' : 'Present'}</span>
              </button>
            </>
          )}

          {!presentMode && (
            <>
              <div ref={localeRef} className="relative">
                <button
                  onClick={() => setLocaleMenuOpen((o) => !o)}
                  title="Regional number & date format (e.g. USD / IDR Rp / DMY)"
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline font-mono text-[10px]">
                    {(activeProject?.locale ?? 'en-US') === 'id-ID' ? 'ID' : (activeProject?.locale ?? 'en-US').slice(0, 2).toUpperCase()}
                  </span>
                </button>

                {localeMenuOpen && (
                  <div className="absolute right-0 top-full mt-1.5 z-50 w-60 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#141b27] shadow-2xl p-2 space-y-1">
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Number & Date Locale
                    </div>
                    {(
                      [
                        { locale: 'en-US', dateOrder: 'MDY', label: 'English (US)', sample: '$1.04M · MM/DD/YYYY' },
                        { locale: 'id-ID', dateOrder: 'DMY', label: 'Indonesia (IDR)', sample: 'Rp 1,2 jt · DD/MM/YYYY' },
                        { locale: 'en-GB', dateOrder: 'DMY', label: 'English (UK)', sample: '£1.04M · DD/MM/YYYY' },
                        { locale: 'de-DE', dateOrder: 'DMY', label: 'Europe (DE)', sample: '1.234,56 · DD/MM/YYYY' },
                      ] as Array<{
                        locale: WorkspaceLocale;
                        dateOrder: DateOrder;
                        label: string;
                        sample: string;
                      }>
                    ).map((opt) => {
                      const active = (activeProject?.locale ?? 'en-US') === opt.locale;
                      return (
                        <button
                          key={opt.locale}
                          type="button"
                          onClick={async () => {
                            setLocaleMenuOpen(false);
                            await setWorkspaceLocale(opt.locale, opt.dateOrder);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors ${
                            active
                              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold'
                              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div>{opt.label}</div>
                          <div className="text-[10px] font-mono text-slate-400 font-normal">
                            {opt.sample}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <button
                onClick={() => importInputRef.current?.click()}
                title="Import workspace (.json)"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Upload className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={exportActiveWorkspace}
                title="Export workspace as JSON"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            onClick={toggleTheme}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </header>

      {/* Active Workspace View */}
      <div className="flex-1 min-h-0 overflow-hidden relative">
        {loading && !activeProject ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-500">
            <div className="w-8 h-8 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
            <div className="text-xs font-medium">{busyMessage ?? "Starting Salman's Data Lab..."}</div>
          </div>
        ) : activeView === 'dashboard' ? (
          <DashboardView />
        ) : (
          <Suspense
            fallback={
              <div className="h-full flex items-center justify-center">
                <div className="w-6 h-6 rounded-full border-2 border-indigo-500/30 border-t-indigo-500 animate-spin" />
              </div>
            }
          >
            {activeView === 'data' ? (
              <DataView />
            ) : activeView === 'model' ? (
              <ModelView />
            ) : (
              <MlStudioView />
            )}
          </Suspense>
        )}

        {/* Busy Banner */}
        {busyMessage && activeProject && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-lg flex items-center gap-2 text-xs font-medium">
            <div className="w-3.5 h-3.5 rounded-full border-2 border-current border-t-transparent animate-spin" />
            <span>{busyMessage}</span>
          </div>
        )}

        {/* Toast Notification */}
        {toast && (
          <div
            className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-xl flex items-start gap-2.5 text-xs font-medium transition-all ${
              toast.tone === 'error'
                ? 'bg-rose-600 text-white border-rose-500'
                : toast.tone === 'success'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-800 dark:border-slate-200'
                  : 'bg-white dark:bg-[#171f2e] text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span className="flex-1 leading-relaxed">{toast.message}</span>
            <button onClick={clearToast} className="opacity-70 hover:opacity-100 shrink-0 mt-0.5">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* Global Data Setup Wizard Modal (runs after upload/paste before auto-building dashboards) */}
        {pendingSetup && <DataSetupWizardModal />}
      </div>
    </div>
  );
}

export default App;
