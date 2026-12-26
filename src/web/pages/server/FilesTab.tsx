import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArchiveRestore,
  CheckSquare,
  ChevronRight,
  Download,
  Eraser,
  FileArchive,
  FileCode2,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Info,
  Loader2,
  Pencil,
  RefreshCw,
  Search,
  Server,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { FileEntry, ServerDetail } from '../../../shared/types';
import { api, downloadFile, errorMessage } from '../../api';
import { CodeEditor } from '../../components/CodeEditor';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { useToast } from '../../components/Toast';
import { basenameOf, dirnameOf, formatBytes, formatDate, joinPath } from '../../lib';

interface FilesTabProps {
  server: ServerDetail;
}

type PromptMode = 'file' | 'folder' | 'rename' | 'compress';

interface PromptState {
  mode: PromptMode;
  title: string;
  subtitle: string;
  label: string;
  placeholder: string;
  value: string;
  confirmLabel: string;
  target?: string;
}

interface EditorState {
  path: string;
  content: string;
  original: string;
}

interface DeleteState {
  paths: string[];
  mode: 'items' | 'all';
  names: string[];
}

const CODE_EXTENSIONS = [
  'js', 'cjs', 'mjs', 'jsx', 'ts', 'tsx', 'json', 'py', 'java', 'kt', 'go', 'rs', 'rb', 'php',
  'css', 'scss', 'html', 'htm', 'md', 'txt', 'yml', 'yaml', 'toml', 'xml', 'sh', 'env', 'gitignore',
];

function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index > 0 ? name.slice(index + 1).toLowerCase() : '';
}

function EntryIcon({ entry }: { entry: FileEntry }) {
  if (entry.type === 'directory') return <Folder size={17} className="file-icon-dir" />;
  const ext = fileExtension(entry.name);
  if (ext === 'zip') return <FileArchive size={17} className="file-icon-zip" />;
  if (CODE_EXTENSIONS.includes(ext)) return <FileCode2 size={17} className="file-icon-code" />;
  return <FileText size={17} className="file-icon-plain" />;
}

export default function FilesTab({ server }: FilesTabProps) {
  const toast = useToast();
  const serverId = server.id;
  const readOnly = server.installStatus === 'installing';

  const [cwd, setCwd] = useState('');
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [uploading, setUploading] = useState(false);
  const [busyPath, setBusyPath] = useState('');
  const uploadRef = useRef<HTMLInputElement>(null);

  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorLoading, setEditorLoading] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const [editorError, setEditorError] = useState('');
  const [closeEditorAsk, setCloseEditorAsk] = useState(false);

  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptBusy, setPromptBusy] = useState(false);

  const [deleteState, setDeleteState] = useState<DeleteState | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(
    async (targetPath: string): Promise<void> => {
      setLoading(true);
      setError('');
      try {
        const response = await api<{ path: string; entries: FileEntry[] }>(
          `/api/servers/${serverId}/files?path=${encodeURIComponent(targetPath)}`,
        );
        setCwd(response.path || '');
        setEntries(response.entries);
        setSelected(new Set());
        setSearch('');
      } catch (caught) {
        setError(errorMessage(caught, 'Gagal memuat file.'));
      } finally {
        setLoading(false);
      }
    },
    [serverId],
  );

  useEffect(() => {
    void load('');
  }, [load]);

  const guardWritable = (): boolean => {
    if (readOnly) {
      toast.push('Tunggu instalasi selesai sebelum mengubah file.', 'info');
      return false;
    }
    return true;
  };

  const crumbs = useMemo(() => {
    const parts = cwd ? cwd.split('/').filter(Boolean) : [];
    let accumulated = '';
    return parts.map((part) => {
      accumulated = joinPath(accumulated, part);
      return { name: part, path: accumulated };
    });
  }, [cwd]);

  const visibleEntries = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(needle));
  }, [entries, search]);

  const allSelected = visibleEntries.length > 0 && visibleEntries.every((entry) => selected.has(entry.path));

  const toggleSelected = (path: string): void => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleSelectAll = (): void => {
    setSelected((previous) => {
      if (allSelected) return new Set();
      const next = new Set(previous);
      for (const entry of visibleEntries) next.add(entry.path);
      return next;
    });
  };

  const openPrompt = (config: PromptState): void => {
    if (!guardWritable()) return;
    setPrompt(config);
    setPromptValue(config.value);
  };

  const closePrompt = (): void => {
    if (!promptBusy) setPrompt(null);
  };

  // -------------------------------------------------------------------------
  // Editor kode
  // -------------------------------------------------------------------------

  const openEditor = async (path: string): Promise<void> => {
    setEditor({ path, content: '', original: '' });
    setEditorError('');
    setEditorLoading(true);
    try {
      const response = await api<{ path: string; content: string }>(
        `/api/servers/${serverId}/files/content?path=${encodeURIComponent(path)}`,
      );
      setEditor({ path: response.path, content: response.content, original: response.content });
    } catch (caught) {
      setEditor(null);
      toast.push(errorMessage(caught, 'File tidak dapat dibuka.'), 'error');
    } finally {
      setEditorLoading(false);
    }
  };

  const editorDirty = Boolean(editor && editor.content !== editor.original);

  const requestCloseEditor = (): void => {
    if (editorSaving) return;
    if (editorDirty) {
      setCloseEditorAsk(true);
      return;
    }
    setEditor(null);
  };

  const saveEditor = async (closeAfter = false): Promise<void> => {
    if (!editor || editorSaving || readOnly || !editor.content && !editorDirty) return;
    setEditorSaving(true);
    setEditorError('');
    try {
      await api(`/api/servers/${serverId}/files/content`, {
        method: 'PUT',
        body: { path: editor.path, content: editor.content },
      });
      toast.push(`File "${basenameOf(editor.path)}" disimpan.`, 'success');
      setEditor((previous) => (previous ? { ...previous, original: previous.content } : previous));
      if (closeAfter) setEditor(null);
      await load(cwd);
    } catch (caught) {
      setEditorError(errorMessage(caught, 'Gagal menyimpan file.'));
    } finally {
      setEditorSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Prompt actions: new file, new folder, rename, compress
  // -------------------------------------------------------------------------

  const submitPrompt = async (): Promise<void> => {
    if (!prompt || promptBusy) return;
    const value = promptValue.trim();
    if (!value) {
      toast.push('Nama tidak boleh kosong.', 'error');
      return;
    }
    if (/[\\/]/.test(value)) {
      toast.push('Nama tidak boleh mengandung garis miring (/ atau \\).', 'error');
      return;
    }
    if (value === '.' || value === '..') {
      toast.push('Nama tidak valid.', 'error');
      return;
    }
    setPromptBusy(true);
    try {
      if (prompt.mode === 'file') {
        const path = joinPath(cwd, value);
        await api(`/api/servers/${serverId}/files/content`, {
          method: 'PUT',
          body: { path, content: '' },
        });
        toast.push(`File "${value}" dibuat.`, 'success');
        setPrompt(null);
        await load(cwd);
        await openEditor(path);
      } else if (prompt.mode === 'folder') {
        const path = joinPath(cwd, value);
        await api(`/api/servers/${serverId}/files/mkdir`, {
          method: 'POST',
          body: { path },
        });
        toast.push(`Folder "${value}" dibuat.`, 'success');
        setPrompt(null);
        await load(cwd);
      } else if (prompt.mode === 'rename') {
        if (!prompt.target) return;
        const to = joinPath(dirnameOf(prompt.target), value);
        await api(`/api/servers/${serverId}/files/rename`, {
          method: 'POST',
          body: { from: prompt.target, to },
        });
        toast.push(`"${basenameOf(prompt.target)}" diganti menjadi "${value}".`, 'success');
        setPrompt(null);
        await load(cwd);
      } else if (prompt.mode === 'compress') {
        const target = joinPath(cwd, value.toLowerCase().endsWith('.zip') ? value : `${value}.zip`);
        const result = await api<{ target: string; size: number }>(
          `/api/servers/${serverId}/files/compress`,
          { method: 'POST', body: { paths: [...selected], target } },
        );
        toast.push(`Arsip "${basenameOf(result.target)}" dibuat (${formatBytes(result.size)}).`, 'success');
        setPrompt(null);
        await load(cwd);
      }
    } catch (caught) {
      toast.push(errorMessage(caught, 'Aksi file gagal.'), 'error');
    } finally {
      setPromptBusy(false);
    }
  };

  const onPromptKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submitPrompt();
    }
  };

  // -------------------------------------------------------------------------
  // Upload, download, extract, delete
  // -------------------------------------------------------------------------

  const uploadFiles = async (fileList: FileList | null): Promise<void> => {
    const list = Array.from(fileList || []);
    if (list.length === 0 || !guardWritable()) return;
    setUploading(true);
    try {
      const formData = new FormData();
      for (const file of list) formData.append('files', file);
      await api(`/api/servers/${serverId}/files/upload?path=${encodeURIComponent(cwd)}`, {
        method: 'POST',
        body: formData,
      });
      toast.push(`${list.length} file diunggah ke ${cwd || 'folder utama'}.`, 'success');
      await load(cwd);
    } catch (caught) {
      toast.push(errorMessage(caught, 'Upload gagal.'), 'error');
    } finally {
      setUploading(false);
    }
  };

  const downloadEntry = async (entry: FileEntry): Promise<void> => {
    if (busyPath) return;
    setBusyPath(entry.path);
    try {
      await downloadFile(
        `/api/servers/${serverId}/files/download?path=${encodeURIComponent(entry.path)}`,
        entry.name,
      );
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal mengunduh file.'), 'error');
    } finally {
      setBusyPath('');
    }
  };

  const extractEntry = async (entry: FileEntry): Promise<void> => {
    if (busyPath || !guardWritable()) return;
    setBusyPath(entry.path);
    try {
      const result = await api<{ entries: number; path: string }>(
        `/api/servers/${serverId}/files/extract`,
        { method: 'POST', body: { path: entry.path } },
      );
      toast.push(`${result.entries} file diekstrak ke ${result.path || 'folder ini'}.`, 'success');
      await load(cwd);
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal mengekstrak arsip.'), 'error');
    } finally {
      setBusyPath('');
    }
  };

  const askDeleteSelected = (): void => {
    if (!guardWritable() || selected.size === 0) return;
    const names = visibleEntries.filter((entry) => selected.has(entry.path)).map((entry) => entry.name);
    setDeleteState({ paths: [...selected], names, mode: 'items' });
  };

  const askDeleteAll = (): void => {
    if (!guardWritable() || entries.length === 0) return;
    setDeleteState({
      paths: entries.map((entry) => entry.path),
      names: entries.map((entry) => entry.name),
      mode: 'all',
    });
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteState || deleteBusy) return;
    setDeleteBusy(true);
    try {
      if (deleteState.mode === 'all') {
        const result = await api<{ deleted: number }>(
          `/api/servers/${serverId}/files/clear?path=${encodeURIComponent(cwd)}`,
          { method: 'POST', body: { path: cwd } },
        );
        toast.push(`${result.deleted} item dihapus dari folder ini.`, 'success');
      } else {
        const result = await api<{ deleted: number }>(`/api/servers/${serverId}/files/delete`, {
          method: 'POST',
          body: { paths: deleteState.paths },
        });
        toast.push(`${result.deleted} item dihapus.`, 'success');
      }
      setDeleteState(null);
      await load(cwd);
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal menghapus.'), 'error');
    } finally {
      setDeleteBusy(false);
    }
  };

  const selectedZip =
    selected.size === 1
      ? entries.find((entry) => selected.has(entry.path) && entry.name.toLowerCase().endsWith('.zip'))
      : undefined;

  return (
    <div className="stack-md">
      {readOnly && (
        <div className="alert alert-info">
          <Info size={17} />
          <span>File dapat dilihat, tetapi belum dapat diubah selama instalasi berjalan.</span>
        </div>
      )}

      <section className="card card-flush files-card">
        <div className="files-pathbar">
          <div className="breadcrumbs" aria-label="Lokasi folder">
            <button
              type="button"
              className={`crumb ${cwd === '' ? 'current' : ''}`}
              onClick={() => void load('')}
            >
              <Server size={14} />
              Folder Server
            </button>
            {crumbs.map((crumb) => (
              <span className="crumb-group" key={crumb.path}>
                <ChevronRight size={14} className="crumb-sep" />
                <button
                  type="button"
                  className={`crumb ${crumb.path === cwd ? 'current' : ''}`}
                  onClick={() => void load(crumb.path)}
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load(cwd)}
            title="Muat ulang folder"
            aria-label="Muat ulang folder"
          >
            <RefreshCw size={16} className={loading ? 'spin' : ''} />
          </button>
        </div>

        <div className="files-toolbar">
          <div className="files-toolbar-group">
            <input
              ref={uploadRef}
              type="file"
              multiple
              className="visually-hidden"
              onChange={(event) => {
                void uploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => uploadRef.current?.click()}
              disabled={uploading || readOnly}
            >
              {uploading ? <Loader2 size={15} className="spin" /> : <Upload size={15} />}
              {uploading ? 'Mengunggah...' : 'Upload'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                openPrompt({
                  mode: 'file',
                  title: 'File Baru',
                  subtitle: `Dibuat di ${cwd || 'folder utama server'} lalu langsung dibuka di editor.`,
                  label: 'Nama file',
                  placeholder: 'contoh: config.json',
                  value: '',
                  confirmLabel: 'Buat File',
                })
              }
              disabled={readOnly}
            >
              <FilePlus2 size={15} />
              File Baru
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                openPrompt({
                  mode: 'folder',
                  title: 'Folder Baru',
                  subtitle: `Dibuat di ${cwd || 'folder utama server'}.`,
                  label: 'Nama folder',
                  placeholder: 'contoh: src',
                  value: '',
                  confirmLabel: 'Buat Folder',
                })
              }
              disabled={readOnly}
            >
              <FolderPlus size={15} />
              Folder Baru
            </button>
          </div>
          <label className="files-search">
            <Search size={14} />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nama file..."
              aria-label="Cari file"
              spellCheck={false}
            />
            {search && (
              <button type="button" className="files-search-clear" onClick={() => setSearch('')} aria-label="Hapus pencarian">
                <X size={13} />
              </button>
            )}
          </label>
        </div>

        <div className={`files-massbar ${selected.size > 0 ? 'has-selection' : ''}`}>
          <span className="files-mass-count">
            {selected.size > 0 ? (
              <>
                <CheckSquare size={14} /> {selected.size} dipilih
              </>
            ) : (
              `${visibleEntries.length} item${search ? ` dari ${entries.length}` : ''}`
            )}
          </span>
          <div className="files-mass-actions">
            {selected.size > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    openPrompt({
                      mode: 'compress',
                      title: 'Kompres ke ZIP',
                      subtitle: `${selected.size} item terpilih akan dikompres menjadi satu arsip.`,
                      label: 'Nama arsip',
                      placeholder: 'arsip.zip',
                      value: 'arsip.zip',
                      confirmLabel: 'Kompres',
                    })
                  }
                  disabled={readOnly}
                >
                  <FileArchive size={15} />
                  Kompres
                </button>
                {selectedZip && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void extractEntry(selectedZip)}
                    disabled={readOnly || Boolean(busyPath)}
                  >
                    <ArchiveRestore size={15} />
                    Ekstrak
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger-soft btn-sm"
                  onClick={askDeleteSelected}
                  disabled={readOnly}
                >
                  <Trash2 size={15} />
                  Hapus Terpilih ({selected.size})
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
                  Batal Pilih
                </button>
              </>
            )}
            {entries.length > 0 && (
              <button
                type="button"
                className="btn btn-danger-soft btn-sm"
                onClick={askDeleteAll}
                disabled={readOnly}
                title="Hapus semua file dan folder di lokasi ini"
              >
                <Eraser size={15} />
                Hapus Semua
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="files-error">
            <div className="alert alert-danger" role="alert">
              <span>{error}</span>
              <button type="button" className="alert-action" onClick={() => void load(cwd)}>
                Coba lagi
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="page-loader">
            <Loader2 size={22} className="spin" />
            <span>Memuat file...</span>
          </div>
        ) : visibleEntries.length === 0 && !error ? (
          <div className="empty-state empty-state-sm">
            <div className="empty-icon">
              {search ? <Search size={26} /> : <FolderPlus size={26} />}
            </div>
            <h3>{search ? 'Tidak ada yang cocok' : 'Folder ini kosong'}</h3>
            <p>
              {search
                ? `Tidak ada nama file yang mengandung "${search}".`
                : 'Unggah file, buat file baru, atau buat folder untuk mulai mengisi server.'}
            </p>
            {search ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSearch('')}>
                Hapus Pencarian
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => uploadRef.current?.click()}
                disabled={uploading || readOnly}
              >
                <Upload size={15} />
                Upload File
              </button>
            )}
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table file-table">
              <thead>
                <tr>
                  <th className="th-check">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      aria-label="Pilih semua"
                    />
                  </th>
                  <th>Nama</th>
                  <th className="col-size">Ukuran</th>
                  <th className="col-date">Diubah</th>
                  <th className="th-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map((entry) => {
                  const isZip = entry.type === 'file' && entry.name.toLowerCase().endsWith('.zip');
                  return (
                    <tr key={entry.path} className={selected.has(entry.path) ? 'row-selected' : ''}>
                      <td className="td-check">
                        <input
                          type="checkbox"
                          checked={selected.has(entry.path)}
                          onChange={() => toggleSelected(entry.path)}
                          aria-label={`Pilih ${entry.name}`}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="file-name-btn"
                          onClick={() =>
                            entry.type === 'directory' ? void load(entry.path) : void openEditor(entry.path)
                          }
                          title={entry.type === 'directory' ? 'Buka folder' : 'Buka di editor kode'}
                        >
                          <EntryIcon entry={entry} />
                          <span>{entry.name}</span>
                          {entry.type === 'directory' && <ChevronRight size={14} className="file-name-arrow" />}
                        </button>
                      </td>
                      <td className="nowrap col-size">{entry.type === 'directory' ? '—' : formatBytes(entry.size)}</td>
                      <td className="nowrap col-date">{formatDate(entry.modifiedAt)}</td>
                      <td>
                        <div className="row-actions">
                          {entry.type === 'file' && (
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => void openEditor(entry.path)}
                              title="Edit / baca kode"
                              aria-label={`Edit ${entry.name}`}
                            >
                              <FileCode2 size={15} />
                            </button>
                          )}
                          {isZip && (
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => void extractEntry(entry)}
                              disabled={readOnly || busyPath === entry.path}
                              title="Ekstrak di folder ini"
                              aria-label={`Ekstrak ${entry.name}`}
                            >
                              {busyPath === entry.path ? (
                                <Loader2 size={15} className="spin" />
                              ) : (
                                <ArchiveRestore size={15} />
                              )}
                            </button>
                          )}
                          {entry.type === 'file' && (
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => void downloadEntry(entry)}
                              disabled={busyPath === entry.path}
                              title="Unduh file"
                              aria-label={`Unduh ${entry.name}`}
                            >
                              {busyPath === entry.path ? (
                                <Loader2 size={15} className="spin" />
                              ) : (
                                <Download size={15} />
                              )}
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() =>
                              openPrompt({
                                mode: 'rename',
                                title: 'Ganti Nama',
                                subtitle: `Item: ${entry.path}`,
                                label: 'Nama baru',
                                placeholder: entry.name,
                                value: entry.name,
                                confirmLabel: 'Ganti Nama',
                                target: entry.path,
                              })
                            }
                            disabled={readOnly}
                            title="Ganti nama"
                            aria-label={`Ganti nama ${entry.name}`}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn icon-btn-danger"
                            onClick={() => {
                              if (guardWritable()) {
                                setDeleteState({ paths: [entry.path], names: [entry.name], mode: 'items' });
                              }
                            }}
                            disabled={readOnly}
                            title="Hapus"
                            aria-label={`Hapus ${entry.name}`}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="files-footnote">
          <Info size={14} />
          Klik nama folder untuk masuk. Klik file untuk membuka editor kode (nomor baris, warna
          sintaks, Ctrl+S). Centang beberapa item untuk hapus massal atau kompres.
        </div>
      </section>

      {editor && (
        <div className="code-editor-layer">
          {editorLoading ? (
            <div className="code-editor code-editor-loading">
              <Loader2 size={26} className="spin" />
              <span>Membuka file...</span>
            </div>
          ) : (
            <CodeEditor
              path={editor.path}
              content={editor.content}
              original={editor.original}
              saving={editorSaving}
              readOnly={readOnly}
              error={editorError}
              onChange={(value) =>
                setEditor((previous) => (previous ? { ...previous, content: value } : previous))
              }
              onSave={() => void saveEditor()}
              onClose={requestCloseEditor}
            />
          )}
        </div>
      )}

      {/* Name prompt: new file, new folder, rename, compress */}
      <Modal
        open={Boolean(prompt)}
        title={prompt?.title || ''}
        subtitle={prompt?.subtitle}
        onClose={closePrompt}
        size="sm"
        closeDisabled={promptBusy}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closePrompt} disabled={promptBusy}>
              Batal
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void submitPrompt()}
              disabled={promptBusy}
            >
              {promptBusy && <Loader2 size={16} className="spin" />}
              {prompt?.confirmLabel || 'Lanjut'}
            </button>
          </>
        }
      >
        <label className="field">
          <span className="field-label">{prompt?.label}</span>
          <input
            type="text"
            className="input"
            value={promptValue}
            onChange={(event) => setPromptValue(event.target.value)}
            onKeyDown={onPromptKeyDown}
            placeholder={prompt?.placeholder}
            autoFocus
            spellCheck={false}
            disabled={promptBusy}
          />
        </label>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteState)}
        title={deleteState?.mode === 'all' ? 'Hapus semua isi folder?' : 'Hapus item?'}
        message={
          deleteState?.mode === 'all'
            ? `Semua ${deleteState.names.length} file dan folder di "${cwd || 'folder utama server'}" akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`
            : deleteState && deleteState.paths.length === 1
              ? deleteState.names[0] && entries.find((entry) => entry.path === deleteState.paths[0])?.type === 'directory'
                ? `Folder "${deleteState.names[0]}" beserta seluruh isinya akan dihapus permanen.`
                : `File "${deleteState.names[0] || basenameOf(deleteState.paths[0])}" akan dihapus permanen.`
              : `${deleteState?.paths.length || 0} item terpilih akan dihapus permanen.`
        }
        confirmLabel={
          deleteState?.mode === 'all' ? 'Hapus Semua' : deleteState && deleteState.paths.length > 1 ? 'Hapus Terpilih' : 'Hapus'
        }
        tone="danger"
        loading={deleteBusy}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleteBusy) setDeleteState(null);
        }}
      >
        {deleteState && deleteState.mode === 'items' && deleteState.paths.length > 1 && (
          <ul className="confirm-list">
            {deleteState.names.slice(0, 8).map((name) => (
              <li key={name}>{name}</li>
            ))}
            {deleteState.names.length > 8 && <li>... dan {deleteState.names.length - 8} item lain</li>}
          </ul>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={closeEditorAsk}
        title="Tutup editor?"
        message="Perubahan pada file ini belum disimpan. Kalau ditutup sekarang, perubahan akan hilang."
        confirmLabel="Tutup Tanpa Simpan"
        cancelLabel="Kembali"
        tone="warning"
        onConfirm={() => {
          setCloseEditorAsk(false);
          setEditor(null);
        }}
        onClose={() => setCloseEditorAsk(false)}
      />
    </div>
  );
}
