import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  Download,
  FileCode2,
  Info,
  Loader2,
  Package,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { Egg } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EggIcon } from '../components/EggIcon';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { nativeEggCatalogAvailable, openNativeEggCatalog, runtimeLabel } from '../lib';

export default function Eggs() {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'admin';
  const nativeCatalog = nativeEggCatalogAvailable();
  const [eggs, setEggs] = useState<Egg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Egg | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Egg | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await api<Egg[]>('/api/eggs');
      setEggs(list);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal memuat egg.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onChange = (): void => {
      void load();
    };
    window.addEventListener('xeltrha:eggs-changed', onChange);
    return () => window.removeEventListener('xeltrha:eggs-changed', onChange);
  }, [load]);

  const groups = useMemo(() => {
    const map = new Map<string, Egg[]>();
    for (const egg of eggs) {
      const key = egg.category || 'Lainnya';
      map.set(key, [...(map.get(key) || []), egg]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [eggs]);

  const openImport = (): void => {
    setImportText('');
    setImportError('');
    setImporting(false);
    setImportOpen(true);
  };

  const readFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    try {
      const text = await file.text();
      setImportText(text);
      setImportError('');
    } catch {
      setImportError('File tidak dapat dibaca.');
    }
  };

  const submitImport = async (): Promise<void> => {
    if (importing) return;
    setImportError('');
    if (!importText.trim()) {
      setImportError('Tempel JSON egg atau pilih file terlebih dahulu.');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(importText);
    } catch {
      setImportError('Teks bukan JSON yang valid. Periksa tanda kurung dan koma.');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setImportError('Egg harus berupa satu objek JSON.');
      return;
    }
    setImporting(true);
    try {
      const egg = await api<Egg>('/api/eggs/import', { method: 'POST', body: { egg: parsed } });
      toast.push(`Egg "${egg.name}" diimpor dengan ID "${egg.id}".`, 'success');
      setImportOpen(false);
      await load();
      setSelected(egg);
    } catch (caught) {
      setImportError(errorMessage(caught, 'Gagal mengimpor egg.'));
    } finally {
      setImporting(false);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api(`/api/eggs/${deleteTarget.id}`, { method: 'DELETE' });
      toast.push(`Egg "${deleteTarget.name}" dihapus.`, 'success');
      setDeleteTarget(null);
      await load();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal menghapus egg.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Egg & Runtime</h1>
          <p>
            Template runtime yang menentukan file awal, perintah startup, dan skrip instalasi server.
            Ambil egg dari katalog Game, Aplikasi, Generic, dan Pelican.
          </p>
        </div>
        <div className="head-actions">
          {nativeCatalog && (
            <button type="button" className="btn btn-primary" onClick={() => openNativeEggCatalog()}>
              <Download size={17} />
              Instal dari Katalog
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              className={nativeCatalog ? 'btn btn-secondary' : 'btn btn-primary'}
              onClick={openImport}
            >
              <Plus size={17} />
              Impor JSON
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button type="button" className="alert-action" onClick={() => void load()}>
            Coba lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="page-loader">
          <Loader2 size={24} className="spin" />
          <span>Memuat egg...</span>
        </div>
      ) : eggs.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon">
            <Package size={24} />
          </div>
          <h3>Belum ada egg</h3>
          <p>
            {nativeCatalog
              ? 'Ambil egg dari katalog Game, Aplikasi, Generic, dan Pelican, lalu pasang ke panel.'
              : 'Egg bawaan sudah dihapus. Impor egg Pterodactyl (JSON), atau pasang dari katalog di aplikasi Android.'}
          </p>
          {nativeCatalog ? (
            <button type="button" className="btn btn-primary" onClick={() => openNativeEggCatalog()}>
              <Download size={16} />
              Buka Katalog Egg
            </button>
          ) : (
            isAdmin && (
              <button type="button" className="btn btn-primary" onClick={openImport}>
                <Plus size={16} />
                Impor Egg
              </button>
            )
          )}
        </div>
      ) : (
        groups.map(([category, items]) => (
          <section className="egg-group" key={category}>
            <div className="group-head">
              <h2>{category}</h2>
              <span>{items.length} egg</span>
            </div>
            <div className="egg-grid">
              {items.map((egg) => (
                <article className="egg-card" key={egg.id}>
                  <div className="egg-card-top">
                    <EggIcon icon={egg.icon} size="md" />
                    <div className="egg-card-title">
                      <h3>{egg.name}</h3>
                      <span>
                        {egg.author} · v{egg.version}
                      </span>
                    </div>
                    <span className={`pill ${egg.builtin ? 'pill-teal' : 'pill-violet'}`}>
                      {egg.builtin ? 'Bawaan' : 'Impor'}
                    </span>
                  </div>
                  <p className="egg-card-desc">{egg.description}</p>
                  <div className="chip-row">
                    <span className="chip">
                      <Package size={13} />
                      Runtime {runtimeLabel(egg.runtime)}
                    </span>
                    <span className="chip">
                      <Code2 size={13} />
                      {egg.variables.length} variabel
                    </span>
                    <span className="chip">
                      <FileCode2 size={13} />
                      {egg.files.length} file
                    </span>
                  </div>
                  <div className="egg-card-foot">
                    <span className="code-chip">{runtimeLabel(egg.runtime)} lokal</span>
                    <div className="egg-card-actions">
                      {isAdmin && !egg.builtin && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          onClick={() => setDeleteTarget(egg)}
                          title="Hapus egg"
                          aria-label={`Hapus egg ${egg.name}`}
                        >
                          <Trash2 size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setSelected(egg)}
                      >
                        Detail
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))
      )}

      <Modal
        open={Boolean(selected)}
        title={selected?.name || 'Detail Egg'}
        subtitle={selected ? `${selected.category} · ${selected.author} · v${selected.version}` : undefined}
        onClose={() => setSelected(null)}
        size="lg"
        footer={
          <button type="button" className="btn btn-secondary" onClick={() => setSelected(null)}>
            Tutup
          </button>
        }
      >
        {selected && (
          <div className="egg-detail">
            <div className="egg-preview-head">
              <EggIcon icon={selected.icon} size="lg" />
              <div>
                <p>{selected.description}</p>
                <div className="chip-row">
                  <span className="code-chip">ID: {selected.id}</span>
                  {selected.builtin ? (
                    <span className="pill pill-teal">Egg bawaan</span>
                  ) : (
                    <span className="pill pill-violet">Egg impor</span>
                  )}
                </div>
              </div>
            </div>

            <div className="detail-block">
              <h4>Runtime</h4>
              <ul className="plain-list">
                {selected.dockerImages.map((item) => (
                  <li key={item.image}>
                    <strong>{item.label}</strong>
                    <code className="code-chip">{item.image}</code>
                  </li>
                ))}
              </ul>
            </div>

            <div className="detail-block">
              <h4>Perintah Startup</h4>
              <pre className="code-block">{selected.startup}</pre>
            </div>

            <div className="detail-block">
              <h4>Variabel ({selected.variables.length})</h4>
              {selected.variables.length === 0 ? (
                <p className="muted">Egg ini tidak memiliki variabel startup.</p>
              ) : (
                <div className="table-scroll">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Nama</th>
                        <th>Env</th>
                        <th>Default</th>
                        <th>Editable</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selected.variables.map((variable) => (
                        <tr key={variable.env_variable}>
                          <td>{variable.name}</td>
                          <td>
                            <code className="code-chip">{variable.env_variable}</code>
                          </td>
                          <td>{variable.default_value || <span className="muted">kosong</span>}</td>
                          <td>{variable.user_editable ? 'Ya' : 'Tidak'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="detail-block">
              <h4>Skrip Instalasi</h4>
              <p className="muted small">
                Installer dijalankan dengan: <code className="code-chip">{runtimeLabel(selected.runtime)}</code>
              </p>
              <pre className="code-block code-block-scroll">{selected.install.script}</pre>
            </div>

            <div className="detail-block">
              <h4>File Awal ({selected.files.length})</h4>
              {selected.files.length === 0 ? (
                <p className="muted">Tidak ada file awal.</p>
              ) : (
                <div className="chip-row">
                  {selected.files.map((file) => (
                    <span className="code-chip" key={file.path}>
                      {file.path}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={importOpen}
        title="Impor Egg"
        subtitle="Tempel egg format Xeltrha, atau ekspor egg Pterodactyl (JSON)."
        onClose={() => {
          if (!importing) setImportOpen(false);
        }}
        size="lg"
        closeDisabled={importing}
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setImportOpen(false)}
              disabled={importing}
            >
              Batal
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void submitImport()} disabled={importing}>
              {importing ? <Loader2 size={16} className="spin" /> : <Upload size={16} />}
              {importing ? 'Mengimpor...' : 'Impor Egg'}
            </button>
          </>
        }
      >
        <div className="stack-md">
          <div className="alert alert-info">
            <Info size={17} />
            <span>
              Egg Pterodactyl (PTDL v1/v2) untuk Node.js, Python, Java, dan lainnya didukung penuh:
              startup, variabel, file awal, dan skrip instalasi dipetakan otomatis ke lingkungan
              Alpine Linux bawaan. Perintah <code>apt-get</code> dan <code>apk add</code> di skrip
              instalasi otomatis diterjemahkan.
            </span>
          </div>
          {importError && (
            <div className="alert alert-danger" role="alert">
              <AlertTriangle size={17} />
              <span>{importError}</span>
            </div>
          )}
          <div className="import-toolbar">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="visually-hidden"
              onChange={(event) => {
                void readFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={15} />
              Pilih file JSON
            </button>
            <span className="muted small">atau tempel isi egg di bawah ini.</span>
          </div>
          <textarea
            className="input textarea mono import-textarea"
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder={'{\n  "id": "my-egg",\n  "name": "My Runtime",\n  "runtime": "node",\n  "dockerImages": [{ "label": "Node.js lokal", "image": "node" }],\n  "startup": "node index.js",\n  ...\n}'}
            spellCheck={false}
            rows={15}
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus egg?"
        message={`Egg "${deleteTarget?.name || ''}" akan dihapus dari daftar. Server yang sudah memakai egg ini tetap dapat dijalankan, tetapi tidak dapat diinstal ulang tanpa egg tersebut.`}
        confirmLabel="Hapus Egg"
        tone="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
