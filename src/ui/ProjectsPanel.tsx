import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Copy,
  Edit3,
  FolderOpen,
  Plus,
  Search,
  Trash2,
  Upload,
  Users,
  X,
  ArrowRight,
  Save,
} from 'lucide-react';
import { studioController } from '../core/studioController';
import type { ProjectCategory } from '../core/types';
import {
  PROJECT_CATEGORIES,
  useProjectsStore,
  type ProjectListItem,
} from '../store/useProjectsStore';
import { useStudioStore } from '../store/useStudioStore';

function formatRelativeTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

export const ProjectsPanel: React.FC = () => {
  const {
    projects,
    panelOpen,
    activeProjectId,
    filterCategory,
    searchQuery,
    sortBy,
    setPanelOpen,
    setFilterCategory,
    setSearchQuery,
    setSortBy,
    duplicateProject,
    deleteProject,
    renameProject,
  } = useProjectsStore();

  const characterCount = useStudioStore((s) => s.characters.length);
  const importRef = useRef<HTMLInputElement>(null);

  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [newName, setNewName] = useState('Untitled Scene');
  const [newCategory, setNewCategory] = useState<ProjectCategory>('Studies');

  const [editingItem, setEditingItem] = useState<ProjectListItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<ProjectCategory>('Studies');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { All: projects.length };
    for (const c of PROJECT_CATEGORIES) counts[c] = 0;
    for (const p of projects) {
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    return counts;
  }, [projects]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects
      .filter((p) => (filterCategory === 'All' ? true : p.category === filterCategory))
      .filter((p) => (!q ? true : p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)))
      .sort((a, b) =>
        sortBy === 'name' ? a.name.localeCompare(b.name) : b.updatedAt - a.updatedAt
      );
  }, [projects, filterCategory, searchQuery, sortBy]);

  if (!panelOpen) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewDialogOpen(false);
    await studioController.createNewProject(newName, newCategory);
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    await renameProject(editingItem.id, editName, editCategory);
    setEditingItem(null);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await studioController.importSceneProjectJSONFile(file);
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-[70] bg-[#0e1015]/95 backdrop-blur-xl flex flex-col text-[#e6e8ee]">
      {/* Header */}
      <div className="h-14 px-4 sm:px-6 border-b border-white/10 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold border border-white/15 shrink-0"
            style={{
              backgroundColor: 'rgba(var(--ui-accent-rgb), 0.16)',
              color: 'var(--ui-accent)',
            }}
          >
            FS
          </div>
          <div className="min-w-0">
            <h1 className="text-[15px] font-semibold text-white leading-tight truncate">
              Projects
            </h1>
            <p className="text-[10.5px] text-[#8d919c] hidden sm:block">
              Saved scenes store poses, cameras, lights &amp; props
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="h-8 px-2.5 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[11.5px] font-medium text-[#d8dce6] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Import JSON</span>
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleImportFile}
          />

          <button
            type="button"
            onClick={() => {
              setNewName('Untitled Scene');
              setNewCategory(filterCategory === 'All' ? 'Studies' : filterCategory);
              setNewDialogOpen(true);
            }}
            className="h-8 px-3 rounded-md text-[11.5px] font-semibold text-[#141416] flex items-center gap-1.5 transition-transform active:scale-[0.98] cursor-pointer"
            style={{ backgroundColor: 'var(--ui-accent)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>

          {characterCount > 0 && (
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              title="Continue editing current scene"
              className="h-8 px-2.5 rounded-md bg-white/6 hover:bg-white/12 border border-white/10 text-[11.5px] text-[#cfd4e0] flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span className="hidden md:inline">Studio</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Category & Filter Strip */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-white/8 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 sm:pb-0">
          {(['All', ...PROJECT_CATEGORIES] as Array<'All' | ProjectCategory>).map((cat) => {
            const active = filterCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setFilterCategory(cat)}
                className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  active
                    ? 'text-[#141416] border-transparent font-semibold'
                    : 'bg-white/4 hover:bg-white/10 border-white/8 text-[#b9bfcd]'
                }`}
                style={active ? { backgroundColor: 'var(--ui-accent)' } : undefined}
              >
                <span>{cat}</span>
                <span
                  className={`text-[10px] font-mono-num ${
                    active ? 'text-[#141416]/75' : 'text-[#7c8291]'
                  }`}
                >
                  {categoryCounts[cat] ?? 0}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 ml-auto">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7c8291] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects..."
              className="h-7 pl-7 pr-2.5 w-44 sm:w-52 rounded-md bg-white/5 border border-white/10 text-[11.5px] text-white placeholder:text-[#6f7584] focus:outline-none focus:border-white/25"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortBy(sortBy === 'recent' ? 'name' : 'recent')}
            className="h-7 px-2 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-[#c7cbd6] cursor-pointer whitespace-nowrap"
          >
            {sortBy === 'recent' ? 'Sort: Recent' : 'Sort: Name'}
          </button>
        </div>
      </div>

      {/* Grid Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        {filtered.length === 0 ? (
          <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-[#7f8594]">
              <FolderOpen className="w-6 h-6" />
            </div>
            <div>
              <p className="text-[14px] font-medium text-white">
                {projects.length === 0 ? 'No saved projects yet' : 'No projects match this filter'}
              </p>
              <p className="text-[12px] text-[#8d919c] mt-0.5 max-w-sm">
                Create a new scene to start posing, or save from the top bar anytime. Missing custom
                models automatically apply saved poses to the default rig.
              </p>
            </div>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={() => {
                  setNewName('Untitled Scene');
                  setNewCategory(filterCategory === 'All' ? 'Studies' : filterCategory);
                  setNewDialogOpen(true);
                }}
                className="h-8 px-3.5 rounded-md text-[12px] font-semibold text-[#141416] flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--ui-accent)' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Project
              </button>
              {characterCount > 0 && (
                <button
                  type="button"
                  onClick={() => setPanelOpen(false)}
                  className="h-8 px-3 rounded-md bg-white/8 hover:bg-white/14 border border-white/10 text-[12px] text-[#e6e8ee] cursor-pointer"
                >
                  Open Current Canvas
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 max-w-[1400px] mx-auto">
            {filtered.map((item) => {
              const isCurrent = item.id === activeProjectId;
              const isConfirmingDel = confirmDeleteId === item.id;
              return (
                <div
                  key={item.id}
                  className={`group rounded-xl overflow-hidden border transition-all flex flex-col bg-[#161920] ${
                    isCurrent
                      ? 'border-[var(--ui-accent)] shadow-[0_0_0_1px_rgba(var(--ui-accent-rgb),0.3)]'
                      : 'border-white/10 hover:border-white/22'
                  }`}
                >
                  {/* Thumbnail */}
                  <button
                    type="button"
                    onClick={() => void studioController.openSavedProject(item.id)}
                    className="relative aspect-[16/10] w-full bg-[#0f1117] overflow-hidden text-left cursor-pointer"
                  >
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.name}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#4e5361]">
                        <Camera className="w-7 h-7" />
                      </div>
                    )}

                    {/* Top subtle badges */}
                    <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
                      <span className="px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-sm border border-white/10 text-[10px] font-medium text-[#e6e8ee]">
                        {item.category}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-sm border border-white/10 text-[9.5px] font-mono-num text-[#cbd2e0] uppercase">
                        {item.cameraMode === 'render' ? 'Render Cam' : 'Work Cam'}
                      </span>
                    </div>

                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/22 transition-colors flex items-center justify-center">
                      <span className="opacity-0 group-hover:opacity-100 transition-opacity px-3 py-1.5 rounded-md bg-black/75 backdrop-blur-sm border border-white/18 text-[11.5px] font-medium text-white">
                        Open Scene
                      </span>
                    </div>
                  </button>

                  {/* Meta & Actions */}
                  <div className="p-3 flex flex-col gap-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-[13px] font-semibold text-white truncate">
                          {item.name}
                        </h3>
                        <div className="flex items-center gap-2 text-[10.5px] text-[#8d919c] mt-0.5">
                          <span className="flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {item.characterCount}
                          </span>
                          <span>·</span>
                          <span>{formatRelativeTime(item.updatedAt)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-1 pt-1 border-t border-white/6">
                      <button
                        type="button"
                        title="Rename & Recategorize"
                        onClick={() => {
                          setEditingItem(item);
                          setEditName(item.name);
                          setEditCategory(item.category);
                        }}
                        className="h-6 px-1.5 rounded hover:bg-white/10 text-[#9aa0ac] hover:text-white flex items-center cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Duplicate"
                        onClick={() => void duplicateProject(item.id)}
                        className="h-6 px-1.5 rounded hover:bg-white/10 text-[#9aa0ac] hover:text-white flex items-center cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      {isConfirmingDel ? (
                        <button
                          type="button"
                          onClick={() => {
                            void deleteProject(item.id);
                            setConfirmDeleteId(null);
                          }}
                          className="h-6 px-2 rounded bg-red-500/20 border border-red-400/50 text-[10.5px] font-medium text-red-200 hover:bg-red-500/35 cursor-pointer"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          title="Delete project"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="h-6 px-1.5 rounded hover:bg-red-500/18 text-[#9aa0ac] hover:text-red-300 flex items-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create New Project Modal */}
      {newDialogOpen && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-sm rounded-xl bg-[#1a1d24] border border-white/14 p-5 flex flex-col gap-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-white">New Project</h2>
              <button
                type="button"
                onClick={() => setNewDialogOpen(false)}
                className="text-[#8d919c] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#b9bfcd]">Scene Name</label>
              <input
                type="text"
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="h-8 px-2.5 rounded-md bg-black/30 border border-white/14 text-[12.5px] text-white focus:outline-none focus:border-[var(--ui-accent)]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#b9bfcd]">Category</label>
              <div className="grid grid-cols-3 gap-1.5">
                {PROJECT_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setNewCategory(cat)}
                    className={`h-7 rounded-md text-[11px] font-medium border cursor-pointer ${
                      newCategory === cat
                        ? 'text-[#141416] border-transparent font-semibold'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-[#cbd2e0]'
                    }`}
                    style={
                      newCategory === cat ? { backgroundColor: 'var(--ui-accent)' } : undefined
                    }
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setNewDialogOpen(false)}
                className="h-8 px-3 rounded-md bg-white/6 hover:bg-white/12 text-[11.5px] text-[#cfd4e0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-8 px-3.5 rounded-md text-[11.5px] font-semibold text-[#141416] cursor-pointer"
                style={{ backgroundColor: 'var(--ui-accent)' }}
              >
                Create &amp; Open
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename / Recategorize Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleRenameSubmit}
            className="w-full max-w-sm rounded-xl bg-[#1a1d24] border border-white/14 p-5 flex flex-col gap-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-white">Edit Project Details</h2>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="text-[#8d919c] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#b9bfcd]">Name</label>
              <input
                type="text"
                autoFocus
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="h-8 px-2.5 rounded-md bg-black/30 border border-white/14 text-[12.5px] text-white focus:outline-none focus:border-[var(--ui-accent)]"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-[#b9bfcd]">Category</label>
              <div className="grid grid-cols-3 gap-1.5">
                {PROJECT_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEditCategory(cat)}
                    className={`h-7 rounded-md text-[11px] font-medium border cursor-pointer ${
                      editCategory === cat
                        ? 'text-[#141416] border-transparent font-semibold'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-[#cbd2e0]'
                    }`}
                    style={
                      editCategory === cat ? { backgroundColor: 'var(--ui-accent)' } : undefined
                    }
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="h-8 px-3 rounded-md bg-white/6 hover:bg-white/12 text-[11.5px] text-[#cfd4e0] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-8 px-3.5 rounded-md text-[11.5px] font-semibold text-[#141416] cursor-pointer"
                style={{ backgroundColor: 'var(--ui-accent)' }}
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const SaveProjectModal: React.FC = () => {
  const {
    saveModalOpen,
    saveModalMode,
    activeProjectId,
    activeProjectName,
    activeProjectCategory,
    closeSaveModal,
  } = useProjectsStore();

  const useRenderCam = useStudioStore((s) => s.camera.useRenderCamera);
  const [name, setName] = useState(activeProjectName);
  const [category, setCategory] = useState<ProjectCategory>(activeProjectCategory);
  const [saveAsCopy, setSaveAsCopy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!saveModalOpen) return;
    setName(saveModalMode === 'saveAs' ? `${activeProjectName} Copy` : activeProjectName);
    setCategory(activeProjectCategory);
    setSaveAsCopy(saveModalMode === 'saveAs');

    let objectUrl: string | null = null;
    void studioController.sceneManager?.renderActiveCameraThumbnail(480, 300).then((blob) => {
      if (!blob) return;
      objectUrl = URL.createObjectURL(blob);
      setPreviewUrl(objectUrl);
    });

    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setPreviewUrl(null);
    };
  }, [saveModalOpen, saveModalMode, activeProjectName, activeProjectCategory]);

  if (!saveModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await studioController.saveCurrentProject(name, category, saveAsCopy);
      closeSaveModal();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[85] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-[420px] rounded-xl bg-[#1a1d24] border border-white/14 p-5 flex flex-col gap-3.5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Save className="w-4 h-4" style={{ color: 'var(--ui-accent)' }} />
            <h2 className="text-[14px] font-semibold text-white">
              {saveAsCopy || !activeProjectId ? 'Save Project' : 'Update Saved Project'}
            </h2>
          </div>
          <button
            type="button"
            onClick={closeSaveModal}
            className="text-[#8d919c] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live active camera thumbnail preview */}
        <div className="relative aspect-[16/10] w-full rounded-lg overflow-hidden bg-[#0e1015] border border-white/10">
          {previewUrl ? (
            <img src={previewUrl} alt="Active camera preview" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[11px] text-[#7c8291]">
              Capturing active camera...
            </div>
          )}
          <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/70 border border-white/10 text-[9.5px] font-mono-num text-[#d8dce6] uppercase">
            {useRenderCam ? 'Render Cam' : 'Work Cam'}
          </span>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-medium text-[#b9bfcd]">Project Name</label>
          <input
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-8 px-2.5 rounded-md bg-black/30 border border-white/14 text-[12.5px] text-white focus:outline-none focus:border-[var(--ui-accent)]"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-[11px] font-medium text-[#b9bfcd]">Category</label>
          <div className="grid grid-cols-3 gap-1.5">
            {PROJECT_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`h-7 rounded-md text-[11px] font-medium border cursor-pointer ${
                  category === cat
                    ? 'text-[#141416] border-transparent font-semibold'
                    : 'bg-white/5 hover:bg-white/10 border-white/10 text-[#cbd2e0]'
                }`}
                style={category === cat ? { backgroundColor: 'var(--ui-accent)' } : undefined}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {activeProjectId && saveModalMode === 'save' && (
          <label className="flex items-center gap-2 text-[11px] text-[#b9bfcd] cursor-pointer">
            <input
              type="checkbox"
              checked={saveAsCopy}
              onChange={(e) => setSaveAsCopy(e.target.checked)}
              className="accent-[var(--ui-accent)]"
            />
            Save as a new project copy
          </label>
        )}

        <p className="text-[10.5px] text-[#7f8594] leading-relaxed">
          Only character poses, placements, camera, lights &amp; props are stored (no heavy model
          files). If a custom model isn&apos;t found later, the pose loads onto the default figure.
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={closeSaveModal}
            className="h-8 px-3 rounded-md bg-white/6 hover:bg-white/12 text-[11.5px] text-[#cfd4e0] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-8 px-4 rounded-md text-[11.5px] font-semibold text-[#141416] cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--ui-accent)' }}
          >
            {saving ? 'Saving...' : saveAsCopy || !activeProjectId ? 'Save Project' : 'Overwrite'}
          </button>
        </div>
      </form>
    </div>
  );
};
