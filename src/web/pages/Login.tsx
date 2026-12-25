import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Package,
  Server,
  ShieldCheck,
  Terminal,
  User,
} from 'lucide-react';
import type { AuthStatus, LoginResponse, SafeUser } from '../../shared/types';
import { api, errorMessage } from '../api';
import { LogoMark, LogoWordmark } from '../components/Logo';
import { useToast } from '../components/Toast';

interface LoginProps {
  onLogin: (token: string, user: SafeUser) => void;
}

export default function Login({ onLogin }: LoginProps) {
  const toast = useToast();
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api<AuthStatus>('/api/auth/status')
      .then((response) => {
        if (active) setStatus(response);
      })
      .catch(() => {
        // The form still works; the hint is optional.
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    if (!username.trim() || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    setSubmitting(true);
    try {
      const response = await api<LoginResponse>('/api/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password },
      });
      toast.push(`Selamat datang, ${response.user.username}.`, 'success');
      onLogin(response.token, response.user);
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal masuk ke panel.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-art">
        <div className="login-brand">
          <LogoMark size={46} />
          <LogoWordmark />
        </div>
        <div className="login-art-copy">
          <span className="pill pill-teal">Panel lokal di HP · tanpa Docker</span>
          <h1>
            Kendalikan server aplikasi Anda dari <span>satu panel.</span>
          </h1>
          <p>
            Xeltrha Panel menjalankan server langsung di perangkat Anda, seperti Termux. Pasang
            egg, atur port, buka console, dan kelola file tanpa perlu VPS atau Docker.
          </p>
          <div className="login-features">
            <div className="login-feature">
              <div className="login-feature-icon">
                <Server size={19} />
              </div>
              <div>
                <strong>Berjalan di perangkat</strong>
                <span>Proses dan file tersimpan langsung di HP Anda.</span>
              </div>
            </div>
            <div className="login-feature">
              <div className="login-feature-icon">
                <Package size={19} />
              </div>
              <div>
                <strong>Egg siap pakai</strong>
                <span>Node.js, Next.js, Python, Java, Shell, dan impor egg Pterodactyl.</span>
              </div>
            </div>
            <div className="login-feature">
              <div className="login-feature-icon">
                <Terminal size={19} />
              </div>
              <div>
                <strong>Kontrol penuh</strong>
                <span>Console real-time, file manager, backup, dan restore.</span>
              </div>
            </div>
          </div>
        </div>
        <div className="login-art-foot">
          <ShieldCheck size={15} />
          Data panel dan file server tersimpan lokal di perangkat Anda.
        </div>
      </section>

      <section className="login-side">
        <form className="login-card" onSubmit={handleSubmit}>
          <div className="login-mobile-brand">
            <LogoMark size={38} />
            <LogoWordmark />
          </div>
          <span className="pill pill-muted">Panel lokal</span>
          <h2>Masuk ke panel</h2>
          <p className="login-card-lead">Gunakan akun administrator atau pengguna yang dibuat admin.</p>

          {status?.defaultAdmin && (
            <div className="login-hint">
              <ShieldCheck size={17} />
              <div>
                <strong>Login pertama</strong>
                <span>
                  Username <code>admin</code>, password <code>xeltrha</code>. Segera ubah kata sandi
                  di menu Pengaturan.
                </span>
              </div>
            </div>
          )}

          {error && (
            <div className="alert alert-danger" role="alert">
              <AlertCircle size={17} />
              <span>{error}</span>
            </div>
          )}

          <label className="field">
            <span className="field-label">Username atau email</span>
            <div className="input-wrap">
              <User size={17} />
              <input
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder="admin"
                autoComplete="username"
                autoFocus
                spellCheck={false}
              />
            </div>
          </label>

          <label className="field">
            <span className="field-label">Password</span>
            <div className="input-wrap">
              <Lock size={17} />
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Masukkan password"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>

          <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={submitting}>
            {submitting ? <Loader2 size={18} className="spin" /> : <Lock size={17} />}
            {submitting ? 'Memeriksa akun...' : 'Masuk ke Panel'}
          </button>

          <p className="login-card-foot">
            Xeltrha Panel v{status?.version || '1.0.0'} · Proyek independen, tidak berafiliasi dengan
            Pterodactyl.
          </p>
        </form>
      </section>
    </div>
  );
}
