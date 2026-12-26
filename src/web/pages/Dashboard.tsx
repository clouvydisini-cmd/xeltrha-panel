import { useCallback, useContext, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  Cpu,
  Loader2,
  MemoryStick,
  Package,
  Plus,
  RefreshCw,
  Server as ServerIcon,
  Sparkles,
} from 'lucide-react';
import type { Overview } from '../../shared/types';
import { api, errorMessage } from '../api';
import { SocketContext } from '../socket';
import { EggIcon } from '../components/EggIcon';
import { StatusBadge } from '../components/StatusBadge';
import {
  activityLabel,
  activityTone,
  formatBytes,
  timeAgo,
} from '../lib';

export default function Dashboard() {
  const socket = useContext(SocketContext);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async (force = false): Promise<void> => {
    try {
      const response = await api<Overview>(`/api/overview${force ? '?refresh=1' : ''}`);
      setOverview(response);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal memuat ringkasan.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (!socket) return;
    const onChange = (): void => {
      void load();
    };
    socket.on('servers:changed', onChange);
    return () => {
      socket.off('servers:changed', onChange);
    };
  }, [socket, load]);

  if (loading && !overview) {
    return (
      <div className="page-loader">
        <Loader2 size={26} className="spin" />
        <span>Memuat ringkasan...</span>
      </div>
    );
  }

  const refreshRuntime = (): void => {
    setRefreshing(true);
    void load(true);
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Ringkasan</h1>
          <p>Pantau server yang berjalan langsung di perangkat Anda dalam satu layar.</p>
        </div>
        <Link to="/servers?new=1" className="btn btn-primary">
          <Plus size={17} />
          Buat Server
        </Link>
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

      {overview && !overview.runtime.available && (
        <div className="docker-banner">
          <div className="docker-banner-icon">
            <AlertTriangle size={22} />
          </div>
          <div className="docker-banner-body">
            <strong>Runtime lokal belum siap</strong>
            <p>
              {overview.runtime.error || 'Shell untuk menjalankan server tidak ditemukan.'}{' '}
              Buka menu <em>Pengaturan</em> lalu bagian <em>Runtime Lokal</em> untuk memasang komponen yang
              kurang, lalu klik <em>Cek Lagi</em>.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={refreshRuntime}
            disabled={refreshing}
          >
            <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
            Cek Lagi
          </button>
        </div>
      )}

      {overview && (
        <>
          <div className="stat-grid">
            <div className="stat-card stat-teal">
              <div className="stat-icon">
                <ServerIcon size={20} />
              </div>
              <div className="stat-body">
                <span className="stat-label">Total Server</span>
                <strong className="stat-value">{overview.totals.servers}</strong>
                <span className="stat-sub">
                  {overview.totals.running} berjalan · {overview.totals.installing} instalasi ·{' '}
                  {overview.totals.offline} offline
                </span>
              </div>
            </div>
            <div className="stat-card stat-violet">
              <div className="stat-icon">
                <Cpu size={20} />
              </div>
              <div className="stat-body">
                <span className="stat-label">CPU Terpakai</span>
                <strong className="stat-value">{overview.totals.cpuPercent.toFixed(1)}%</strong>
                <span className="stat-sub">Total seluruh server aktif</span>
              </div>
            </div>
            <div className="stat-card stat-blue">
              <div className="stat-icon">
                <MemoryStick size={20} />
              </div>
              <div className="stat-body">
                <span className="stat-label">Memori Terpakai</span>
                <strong className="stat-value">{formatBytes(overview.totals.memoryUsageBytes)}</strong>
                <span className="stat-sub">
                  dari {formatBytes(overview.totals.memoryAllocatedBytes)} dialokasikan
                </span>
              </div>
            </div>
            <div className="stat-card stat-amber">
              <div className="stat-icon">
                <Package size={20} />
              </div>
              <div className="stat-body">
                <span className="stat-label">Egg Tersedia</span>
                <strong className="stat-value">{overview.counts.eggs}</strong>
                <span className="stat-sub">
                  {overview.counts.users > 0
                    ? `${overview.counts.users} pengguna terdaftar`
                    : 'Runtime siap dipasang'}
                </span>
              </div>
            </div>
          </div>

          <div className="dashboard-grid">
            <section className="card">
              <div className="card-head-row">
                <div>
                  <h2 className="card-title">Server Anda</h2>
                  <p className="card-sub">Daftar server terbaru dan statusnya saat ini.</p>
                </div>
                {overview.servers.length > 0 && (
                  <Link to="/servers" className="link-arrow">
                    Lihat semua <ArrowRight size={15} />
                  </Link>
                )}
              </div>

              {overview.servers.length === 0 ? (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Sparkles size={28} />
                  </div>
                  <h3>Belum ada server</h3>
                  <p>
                    Impor egg dari katalog di menu Egg &amp; Runtime, lalu buat server pertama Anda.
                    Panel akan menulis file awal, menjalankan instalasi, lalu menyalakan server di
                    perangkat ini.
                  </p>
                  <Link to="/servers?new=1" className="btn btn-primary">
                    <Plus size={17} />
                    Buat Server Pertama
                  </Link>
                </div>
              ) : (
                <div className="dash-server-list">
                  {overview.servers.slice(0, 5).map((server) => (
                    <Link to={`/servers/${server.id}`} className="dash-server" key={server.id}>
                      <EggIcon icon={server.eggIcon} size="sm" />
                      <div className="dash-server-info">
                        <strong>{server.name}</strong>
                        <span>
                          {server.eggName} · Port {server.port}
                        </span>
                      </div>
                      <div className="dash-server-usage">
                        {server.state === 'running' ? (
                          <>
                            <span>CPU {Math.round(server.cpuPercent || 0)}%</span>
                            <span>RAM {formatBytes(server.memoryUsageBytes || 0)}</span>
                          </>
                        ) : (
                          <span>{server.memoryMb} MB · {server.cpuLimit} CPU</span>
                        )}
                      </div>
                      <StatusBadge state={server.state} />
                      <ArrowRight size={16} className="dash-server-arrow" />
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <div className="stack-md">
              <section className="card">
                <div className="card-head-row">
                  <div>
                    <h2 className="card-title">Runtime Lokal</h2>
                    <p className="card-sub">Server berjalan langsung di perangkat ini, tanpa Docker.</p>
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={refreshRuntime}
                    disabled={refreshing}
                    title="Periksa ulang runtime"
                  >
                    <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
                  </button>
                </div>
                <div className={`docker-status ${overview.runtime.available ? 'ok' : 'down'}`}>
                  <div className="docker-status-icon">
                    <Boxes size={24} />
                  </div>
                  <div>
                    <strong>{overview.runtime.available ? 'Siap di perangkat ini' : 'Tidak tersedia'}</strong>
                    <span>
                      {overview.runtime.available
                        ? `Shell ${overview.runtime.shell} · ${overview.runtime.platform}/${overview.runtime.arch}`
                        : overview.runtime.error || 'Shell untuk menjalankan server tidak ditemukan.'}
                    </span>
                  </div>
                </div>
                <div className="tool-list">
                  {overview.runtime.tools
                    .filter((tool) => ['node', 'python', 'java', 'shell'].includes(tool.id))
                    .map((tool) => (
                      <span
                        key={tool.id}
                        className={`tool-chip ${tool.available ? 'ok' : 'missing'}`}
                        title={tool.available ? tool.version || 'Terpasang' : `Belum ada. Jalankan: ${tool.hint}`}
                      >
                        <span className="tool-dot" />
                        {tool.label}
                        {tool.available ? '' : ' · belum ada'}
                      </span>
                    ))}
                </div>
                {!overview.runtime.available && (
                  <ol className="docker-steps">
                    <li>Buka menu <strong>Pengaturan</strong> lalu bagian <strong>Runtime Lokal</strong>.</li>
                    <li>Pasang komponen yang belum ada, misalnya Node.js atau Python.</li>
                    <li>Klik tombol Cek Lagi di samping.</li>
                  </ol>
                )}
              </section>

              <section className="card">
                <div className="card-head-row">
                  <div>
                    <h2 className="card-title">Aktivitas Terbaru</h2>
                    <p className="card-sub">Aksi terakhir di panel ini.</p>
                  </div>
                  <Link to="/activity" className="link-arrow">
                    Semua
                  </Link>
                </div>
                {overview.activity.length === 0 ? (
                  <p className="muted">Belum ada aktivitas.</p>
                ) : (
                  <div className="activity-mini-list">
                    {overview.activity.slice(0, 6).map((item) => (
                      <div className="activity-mini" key={item.id}>
                        <span className={`activity-dot tone-${activityTone(item.action)}`} />
                        <div className="activity-mini-info">
                          <strong>{activityLabel(item.action)}</strong>
                          <span>
                            {item.username}
                            {item.target ? ` · ${item.target}` : ''}
                          </span>
                        </div>
                        <time title={item.createdAt}>{timeAgo(item.createdAt)}</time>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
