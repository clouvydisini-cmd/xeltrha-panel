import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Download,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  PackagePlus,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import type { RuntimeStatus, RuntimeTool } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { useToast } from '../components/Toast';
import { formatDate, roleLabel } from '../lib';

interface SettingsInfo {
  panelName: string;
  version: string;
  dataDir: string;
  defaultAdmin: boolean;
  authRequired?: boolean;
  runtime: RuntimeStatus;
}

interface InstallResponse {
  ok: boolean;
  code: number;
  packages: string[];
  logs: string[];
  runtime: RuntimeStatus;
}

export default function Settings() {
  const { user, authRequired, refreshUser } = useAuth();
  const toast = useToast();
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [refreshingRuntime, setRefreshingRuntime] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);
  const [customPackages, setCustomPackages] = useState('');
  const [installLogs, setInstallLogs] = useState<string[]>([]);

  const load = useCallback(async (forceRuntime = false): Promise<void> => {
    try {
      const response = await api<SettingsInfo>(`/api/settings${forceRuntime ? '?refresh=1' : ''}`);
      setInfo(response);
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal memuat pengaturan.'), 'error');
    } finally {
      setRefreshingRuntime(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const installTool = async (tool: RuntimeTool): Promise<void> => {
    if (installingId) return;
    setInstallingId(tool.id);
    setInstallLogs([`Menyiapkan instalasi ${tool.label}...`]);
    try {
      const res = await api<InstallResponse>('/api/runtime/install', {
        method: 'POST',
        body: { toolId: tool.id },
      });
      setInstallLogs(res.logs || []);
      setInfo((prev) => (prev ? { ...prev, runtime: res.runtime } : prev));
      toast.push(`${tool.label} berhasil dipasang.`, 'success');
    } catch (caught) {
      const msg = errorMessage(caught, `Gagal memasang ${tool.label}.`);
      setInstallLogs((prev) => [...prev, `ERROR: ${msg}`]);
      toast.push(msg, 'error');
    } finally {
      setInstallingId(null);
    }
  };

  const installCustom = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const trimmed = customPackages.trim();
    if (!trimmed || installingId) return;
    setInstallingId('custom');
    setInstallLogs([`Menjalankan apk add --no-cache ${trimmed}...`]);
    try {
      const res = await api<InstallResponse>('/api/runtime/install', {
        method: 'POST',
        body: { packages: trimmed },
      });
      setInstallLogs(res.logs || []);
      setInfo((prev) => (prev ? { ...prev, runtime: res.runtime } : prev));
      setCustomPackages('');
      toast.push(`Paket berhasil dipasang: ${res.packages.join(', ')}`, 'success');
    } catch (caught) {
      const msg = errorMessage(caught, 'Gagal memasang paket.');
      setInstallLogs((prev) => [...prev, `ERROR: ${msg}`]);
      toast.push(msg, 'error');
    } finally {
      setInstallingId(null);
    }
  };

  const changePassword = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (savingPassword) return;
    setPasswordError('');
    if (!currentPassword || !newPassword) {
      setPasswordError('Isi kata sandi saat ini dan kata sandi baru.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Konfirmasi kata sandi baru tidak sama.');
      return;
    }
    setSavingPassword(true);
    try {
      await api('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await refreshUser();
      await load();
      toast.push('Kata sandi berhasil diubah.', 'success');
    } catch (caught) {
      setPasswordError(errorMessage(caught, 'Gagal mengubah kata sandi.'));
    } finally {
      setSavingPassword(false);
    }
  };

  const runtimeReady = Boolean(info?.runtime.available);
  const canInstallApk = info?.runtime.packageManager === 'apk';
  const showAuthSection = Boolean(authRequired);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Pengaturan</h1>
          <p>Lingkungan Linux bawaan, manajer paket, dan informasi panel lokal.</p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="stack-md">
          <section className="card">
            <div className="card-head-row">
              <div>
                <h2 className="card-title">Runtime & Paket</h2>
                <p className="card-sub">
                  Server berjalan langsung di lingkungan Linux perangkat ini, tanpa Termux atau Docker.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setRefreshingRuntime(true);
                  void load(true);
                }}
                disabled={refreshingRuntime}
              >
                <RefreshCw size={15} className={refreshingRuntime ? 'spin' : ''} />
                Cek Lagi
              </button>
            </div>
            <div className={`docker-status ${runtimeReady ? 'ok' : 'down'}`}>
              <div className="docker-status-icon">
                <Boxes size={24} />
              </div>
              <div>
                <strong>{runtimeReady ? 'Runtime lokal siap' : 'Runtime lokal tidak tersedia'}</strong>
                <span>
                  {runtimeReady
                    ? `${info?.runtime.environment || info?.runtime.platform} · ${info?.runtime.arch} · ${info?.runtime.shell}`
                    : info?.runtime.error || 'Memeriksa runtime lokal...'}
                </span>
              </div>
            </div>
            {info && (
              <div className="stack-sm runtime-tools">
                {info.runtime.tools.map((tool) => (
                  <div className={`runtime-tool ${tool.available ? 'ok' : 'missing'}`} key={tool.id}>
                    <div>
                      <strong>{tool.label}</strong>
                      <span>
                        {tool.available
                          ? tool.version || 'Terpasang'
                          : `Belum terpasang · ${tool.hint}`}
                      </span>
                    </div>
                    {!tool.available && tool.installable ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={Boolean(installingId)}
                        onClick={() => void installTool(tool)}
                      >
                        {installingId === tool.id ? (
                          <Loader2 size={14} className="spin" />
                        ) : (
                          <Download size={14} />
                        )}
                        {installingId === tool.id ? 'Memasang...' : 'Pasang'}
                      </button>
                    ) : (
                      <span className={`pill ${tool.available ? 'pill-teal' : 'pill-muted'}`}>
                        {tool.available ? 'Siap' : 'Belum ada'}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
            {info && runtimeReady ? (
              <p className="success-line">
                <CheckCircle2 size={16} />
                Panel siap membuat dan menjalankan server Node.js maupun egg Pterodactyl lainnya.
              </p>
            ) : null}

            {canInstallApk && (
              <form className="stack-sm" onSubmit={installCustom} style={{ marginTop: 16 }}>
                <label className="field">
                  <span className="field-label">Pasang paket Alpine kustom (apk add)</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="text"
                      className="input mono"
                      value={customPackages}
                      onChange={(event) => setCustomPackages(event.target.value)}
                      placeholder="contoh: ffmpeg sqlite jq unzip"
                      disabled={Boolean(installingId)}
                    />
                    <button
                      type="submit"
                      className="btn btn-secondary"
                      disabled={Boolean(installingId) || !customPackages.trim()}
                    >
                      {installingId === 'custom' ? (
                        <Loader2 size={15} className="spin" />
                      ) : (
                        <PackagePlus size={15} />
                      )}
                      Pasang
                    </button>
                  </div>
                </label>
              </form>
            )}

            {installLogs.length > 0 && (
              <pre className="code-block code-block-scroll" style={{ marginTop: 12, maxHeight: 200 }}>
                {installLogs.join('\n')}
              </pre>
            )}
          </section>
        </div>

        <div className="stack-md">
          <section className="card">
            <h2 className="card-title">Tentang Panel</h2>
            <dl className="info-list">
              <div>
                <dt>Nama panel</dt>
                <dd>{info?.panelName || 'Xeltrha Panel'}</dd>
              </div>
              <div>
                <dt>Mode akses</dt>
                <dd>
                  <span className="pill pill-teal">
                    {showAuthSection ? 'Autentikasi aktif' : 'Localhost (tanpa login)'}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Versi</dt>
                <dd>v{info?.version || '1.0.0'}</dd>
              </div>
              <div>
                <dt>Folder data</dt>
                <dd className="dd-break">
                  <FolderOpen size={14} />
                  <code className="code-chip">{info?.dataDir || '...'}</code>
                </dd>
              </div>
            </dl>
            <div className="alert alert-info">
              <Info size={17} />
              <span>
                Xeltrha Panel berjalan sebagai aplikasi mandiri dengan lingkungan Linux Alpine
                bawaan (via PRoot). Tidak perlu install Termux, VPS, atau Docker. Egg Pterodactyl
                dapat diimpor langsung dan dijalankan di folder masing-masing server.
              </span>
            </div>
          </section>

          {showAuthSection && (
            <>
              <section className="card">
                <h2 className="card-title">Profil</h2>
                <p className="card-sub">Informasi akun yang sedang masuk.</p>
                <div className="profile-row">
                  <div className={`avatar avatar-lg ${user.role === 'admin' ? 'avatar-admin' : ''}`}>
                    {user.username.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="profile-info">
                    <strong>{user.username}</strong>
                    <span>{user.email}</span>
                    <div className="chip-row">
                      <span className={`pill ${user.role === 'admin' ? 'pill-teal' : 'pill-muted'}`}>
                        {user.role === 'admin' ? <ShieldCheck size={13} /> : <UserRound size={13} />}
                        {roleLabel(user.role)}
                      </span>
                      <span className="chip">Dibuat {formatDate(user.createdAt, false)}</span>
                    </div>
                  </div>
                </div>
              </section>

              <section className="card">
                <h2 className="card-title">Ubah Kata Sandi</h2>
                {passwordError && (
                  <div className="alert alert-danger" role="alert">
                    <AlertTriangle size={17} />
                    <span>{passwordError}</span>
                  </div>
                )}
                <form className="stack-md" onSubmit={changePassword}>
                  <label className="field">
                    <span className="field-label">Kata sandi saat ini</span>
                    <input
                      type="password"
                      className="input"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                      autoComplete="current-password"
                    />
                  </label>
                  <div className="form-grid-2">
                    <label className="field">
                      <span className="field-label">Kata sandi baru</span>
                      <input
                        type="password"
                        className="input"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        autoComplete="new-password"
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Ulangi kata sandi baru</span>
                      <input
                        type="password"
                        className="input"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        autoComplete="new-password"
                      />
                    </label>
                  </div>
                  <div>
                    <button type="submit" className="btn btn-primary" disabled={savingPassword}>
                      {savingPassword ? <Loader2 size={16} className="spin" /> : <KeyRound size={16} />}
                      {savingPassword ? 'Menyimpan...' : 'Simpan Kata Sandi'}
                    </button>
                  </div>
                </form>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
