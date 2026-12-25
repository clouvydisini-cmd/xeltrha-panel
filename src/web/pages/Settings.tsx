import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import type { RuntimeStatus } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { useToast } from '../components/Toast';
import { formatDate, roleLabel } from '../lib';

interface SettingsInfo {
  panelName: string;
  version: string;
  dataDir: string;
  defaultAdmin: boolean;
  runtime: RuntimeStatus;
}

export default function Settings() {
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [refreshingRuntime, setRefreshingRuntime] = useState(false);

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

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Pengaturan</h1>
          <p>Profil akun, keamanan, dan informasi runtime lokal untuk panel ini.</p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="stack-md">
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
            <dl className="info-list">
              <div>
                <dt>Terakhir masuk</dt>
                <dd>{user.lastLoginAt ? formatDate(user.lastLoginAt) : '-'}</dd>
              </div>
              <div>
                <dt>ID pengguna</dt>
                <dd>
                  <code className="code-chip">{user.id}</code>
                </dd>
              </div>
            </dl>
          </section>

          <section className="card">
            <h2 className="card-title">Ubah Kata Sandi</h2>
            <p className="card-sub">
              Gunakan minimal 8 karakter. Jika masih memakai password bawaan, segera ganti sekarang.
            </p>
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
                  placeholder="Masukkan kata sandi saat ini"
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
                    placeholder="Minimal 8 karakter"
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
                    placeholder="Ketik ulang kata sandi baru"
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
        </div>

        <div className="stack-md">
          <section className="card">
            <div className="card-head-row">
              <div>
                <h2 className="card-title">Runtime Lokal</h2>
                <p className="card-sub">Server berjalan langsung di perangkat ini, tanpa Docker atau VPS.</p>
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
                    ? `Shell ${info?.runtime.shell} · ${info?.runtime.platform}/${info?.runtime.arch}`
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
                          : `Belum terpasang · jalankan: ${tool.hint}`}
                      </span>
                    </div>
                    <span className={`pill ${tool.available ? 'pill-teal' : 'pill-muted'}`}>
                      {tool.available ? 'Siap' : 'Belum ada'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {info && runtimeReady ? (
              <p className="success-line">
                <CheckCircle2 size={16} />
                Panel siap membuat dan menjalankan server di perangkat ini.
              </p>
            ) : null}
            <p className="muted small">
              Egg membutuhkan runtime yang sesuai. Di Termux, pasang dengan{' '}
              <code>pkg install nodejs-lts python openjdk-21 git</code> sesuai kebutuhan.
            </p>
          </section>

          <section className="card">
            <h2 className="card-title">Tentang Panel</h2>
            <dl className="info-list">
              <div>
                <dt>Nama panel</dt>
                <dd>{info?.panelName || 'Xeltrha Panel'}</dd>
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
            {info?.defaultAdmin && (
              <div className="alert alert-warning">
                <ShieldCheck size={17} />
                <span>Akun admin bawaan masih memakai password default. Ganti kata sandi di samping.</span>
              </div>
            )}
            <div className="alert alert-info">
              <Info size={17} />
              <span>
                Xeltrha Panel adalah proyek independen dan tidak berafiliasi dengan Pterodactyl. Egg
                kompatibel untuk impor, tetapi panel ini menjalankan proses langsung di perangkat
                seperti Termux, tanpa isolasi container.
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
