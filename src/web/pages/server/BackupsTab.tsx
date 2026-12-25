import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  Download,
  Info,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { BackupRecord, ServerDetail } from '../../../shared/types';
import { api, downloadFile, errorMessage } from '../../api';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { useToast } from '../../components/Toast';
import { formatBytes, formatDate } from '../../lib';

interface BackupsTabProps {
  server: ServerDetail;
  onServerChanged: () => Promise<void> | void;
}

export default function BackupsTab({ server, onServerChanged }: BackupsTabProps) {
  const toast = useToast();
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<BackupRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<BackupRecord | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const readOnly = server.installStatus === 'installing';

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await api<BackupRecord[]>(`/api/servers/${server.id}/backups`);
      setBackups(list);
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal memuat backup.'), 'error');
    } finally {
      setLoading(false);
    }
  }, [server.id, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const createBackup = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (creating || readOnly) return;
    setCreating(true);
    try {
      const backup = await api<BackupRecord>(`/api/servers/${server.id}/backups`, {
        method: 'POST',
        body: { name: name.trim() || undefined },
      });
      setName('');
      toast.push(`Backup "${backup.name}" dibuat.`, 'success');
      await load();
      await onServerChanged();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal membuat backup.'), 'error');
    } finally {
      setCreating(false);
    }
  };

  const downloadBackup = async (backup: BackupRecord): Promise<void> => {
    if (busyId) return;
    setBusyId(backup.id);
    try {
      await downloadFile(
        `/api/servers/${server.id}/backups/${backup.id}/download`,
        `${backup.name}.zip`,
      );
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal mengunduh backup.'), 'error');
    } finally {
      setBusyId('');
    }
  };

  const restoreBackup = async (): Promise<void> => {
    if (!restoreTarget || restoring) return;
    setRestoring(true);
    try {
      const result = await api<{ ok: boolean; entries: number }>(
        `/api/servers/${server.id}/backups/${restoreTarget.id}/restore`,
        { method: 'POST' },
      );
      toast.push(`Backup dipulihkan (${result.entries} file).`, 'success');
      setRestoreTarget(null);
      await onServerChanged();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal memulihkan backup.'), 'error');
    } finally {
      setRestoring(false);
    }
  };

  const deleteBackup = async (): Promise<void> => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await api(`/api/servers/${server.id}/backups/${deleteTarget.id}`, { method: 'DELETE' });
      toast.push('Backup dihapus.', 'success');
      setDeleteTarget(null);
      await load();
      await onServerChanged();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal menghapus backup.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="stack-md">
      <div className="alert alert-info">
        <Info size={17} />
        <span>
          Backup berisi seluruh file server (tanpa folder internal panel) dalam satu arsip ZIP. Saat
          restore, file server diganti dengan isi backup. Server yang sedang berjalan dihentikan
          sementara lalu dinyalakan kembali.
        </span>
      </div>

      <section className="card">
        <h2 className="card-title">Buat Backup</h2>
        <p className="card-sub">Beri nama agar mudah dikenali. Biarkan kosong untuk nama otomatis.</p>
        <form className="backup-form" onSubmit={createBackup}>
          <input
            type="text"
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Contoh: sebelum update bot"
            maxLength={70}
            disabled={creating || readOnly}
          />
          <button type="submit" className="btn btn-primary" disabled={creating || readOnly}>
            {creating ? <Loader2 size={16} className="spin" /> : <Plus size={16} />}
            {creating ? 'Membuat backup...' : 'Buat Backup'}
          </button>
        </form>
        {readOnly && <p className="muted small">Backup dapat dibuat setelah instalasi selesai.</p>}
      </section>

      <section className="card">
        <div className="card-head-row">
          <div>
            <h2 className="card-title">Daftar Backup</h2>
            <p className="card-sub">{backups.length} backup tersimpan di perangkat ini.</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            title="Muat ulang backup"
            aria-label="Muat ulang backup"
          >
            <RefreshCw size={16} />
          </button>
        </div>

        {loading ? (
          <div className="page-loader">
            <Loader2 size={22} className="spin" />
            <span>Memuat backup...</span>
          </div>
        ) : backups.length === 0 ? (
          <div className="empty-state empty-state-sm">
            <div className="empty-icon">
              <Archive size={26} />
            </div>
            <h3>Belum ada backup</h3>
            <p>Buat backup pertama sebelum melakukan perubahan besar pada server.</p>
          </div>
        ) : (
          <div className="backup-list">
            {backups.map((backup) => (
              <div className="backup-item" key={backup.id}>
                <div className="backup-icon">
                  <Archive size={19} />
                </div>
                <div className="backup-info">
                  <strong>{backup.name}</strong>
                  <span>
                    {formatBytes(backup.sizeBytes)} · {formatDate(backup.createdAt)}
                  </span>
                </div>
                <div className="backup-actions">
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void downloadBackup(backup)}
                    disabled={busyId === backup.id}
                    title="Unduh backup"
                    aria-label={`Unduh backup ${backup.name}`}
                  >
                    {busyId === backup.id ? <Loader2 size={15} className="spin" /> : <Download size={15} />}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setRestoreTarget(backup)}
                    disabled={readOnly}
                    title={readOnly ? 'Tunggu instalasi selesai' : 'Pulihkan backup'}
                  >
                    <ArchiveRestore size={15} />
                    Pulihkan
                  </button>
                  <button
                    type="button"
                    className="icon-btn icon-btn-danger"
                    onClick={() => setDeleteTarget(backup)}
                    title="Hapus backup"
                    aria-label={`Hapus backup ${backup.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Pulihkan backup?"
        message={`File server akan diganti dengan isi backup "${restoreTarget?.name || ''}". File yang dibuat setelah backup akan hilang. Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel="Pulihkan Backup"
        tone="warning"
        loading={restoring}
        onConfirm={() => void restoreBackup()}
        onClose={() => {
          if (!restoring) setRestoreTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus backup?"
        message={`Backup "${deleteTarget?.name || ''}" akan dihapus dari disk dan tidak dapat dikembalikan.`}
        confirmLabel="Hapus Backup"
        tone="danger"
        loading={deleting}
        onConfirm={() => void deleteBackup()}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
