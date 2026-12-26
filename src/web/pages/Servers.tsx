import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Loader2,
  Play,
  Plus,
  Search,
  Server as ServerIcon,
  Square,
  UserRound,
} from 'lucide-react';
import type { Egg, RuntimeStatus, ServerDetail, ServerView } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { SocketContext } from '../socket';
import { CreateServerModal } from '../components/CreateServerModal';
import { EggIcon } from '../components/EggIcon';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';

type FilterKey = 'all' | 'running' | 'offline' | 'installing';

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'Semua' },
  { key: 'running', label: 'Berjalan' },
  { key: 'offline', label: 'Offline' },
  { key: 'installing', label: 'Instalasi' },
];

function matchesFilter(server: ServerView, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'running') return server.state === 'running';
  if (filter === 'installing') return server.state === 'installing';
  return server.state === 'offline' || server.state === 'install_failed' || server.state === 'unknown';
}

export default function Servers() {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const socket = useContext(SocketContext);
  const [searchParams, setSearchParams] = useSearchParams();
  const [servers, setServers] = useState<ServerView[]>([]);
  const [eggs, setEggs] = useState<Egg[]>([]);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [modalOpen, setModalOpen] = useState(searchParams.get('new') === '1');
  const [powerBusy, setPowerBusy] = useState('');

  const loadServers = useCallback(async (): Promise<void> => {
    try {
      const list = await api<ServerView[]>('/api/servers');
      setServers(list);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal memuat daftar server.'));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEggs = useCallback(async (): Promise<void> => {
    try {
      setEggs(await api<Egg[]>('/api/eggs'));
    } catch {
      // Daftar egg akan dimuat ulang saat dibutuhkan.
    }
  }, []);

  useEffect(() => {
    void loadServers();
    void loadEggs();
    api<{ runtime: RuntimeStatus }>('/api/settings')
      .then((response) => setRuntime(response.runtime))
      .catch(() => {});
    const timer = window.setInterval(() => void loadServers(), 5000);
    return () => window.clearInterval(timer);
  }, [loadServers, loadEggs]);

  useEffect(() => {
    const onChange = (): void => {
      void loadEggs();
    };
    window.addEventListener('xeltrha:eggs-changed', onChange);
    return () => window.removeEventListener('xeltrha:eggs-changed', onChange);
  }, [loadEggs]);

  useEffect(() => {
    if (!socket) return;
    const onChange = (): void => {
      void loadServers();
    };
    socket.on('servers:changed', onChange);
    return () => {
      socket.off('servers:changed', onChange);
    };
  }, [socket, loadServers]);

  const closeModal = (): void => {
    setModalOpen(false);
    if (searchParams.has('new')) setSearchParams({}, { replace: true });
  };

  const handleCreated = (server: ServerDetail): void => {
    closeModal();
    toast.push(`Server "${server.name}" dibuat. Instalasi dimulai.`, 'success');
    navigate(`/servers/${server.id}`);
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return servers.filter((server) => {
      if (!matchesFilter(server, filter)) return false;
      if (!needle) return true;
      return (
        server.name.toLowerCase().includes(needle) ||
        server.eggName.toLowerCase().includes(needle) ||
        String(server.port).includes(needle) ||
        (server.ownerName || '').toLowerCase().includes(needle)
      );
    });
  }, [servers, filter, search]);

  const countFor = (key: FilterKey): number => servers.filter((server) => matchesFilter(server, key)).length;

  const quickPower = async (server: ServerView, action: 'start' | 'stop'): Promise<void> => {
    if (powerBusy) return;
    setPowerBusy(server.id);
    try {
      await api(`/api/servers/${server.id}/power`, { method: 'POST', body: { action } });
      toast.push(
        action === 'start' ? `Server "${server.name}" dijalankan.` : `Server "${server.name}" dihentikan.`,
        'success',
      );
      await loadServers();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Aksi power gagal.'), 'error');
    } finally {
      setPowerBusy('');
    }
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Server</h1>
          <p>Semua server yang berjalan langsung di perangkat Anda.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
          <Plus size={17} />
          Buat Server
        </button>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button type="button" className="alert-action" onClick={() => void loadServers()}>
            Coba lagi
          </button>
        </div>
      )}

      <div className="toolbar">
        <div className="search-box">
          <Search size={17} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari nama, egg, port, atau pemilik..."
            aria-label="Cari server"
          />
        </div>
        <div className="filter-tabs">
          {FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`filter-tab ${filter === item.key ? 'active' : ''}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
              <span>{countFor(item.key)}</span>
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="page-loader">
          <Loader2 size={24} className="spin" />
          <span>Memuat server...</span>
        </div>
      ) : servers.length === 0 ? (
        <div className="card empty-state empty-state-lg">
          <div className="empty-icon">
            <ServerIcon size={30} />
          </div>
          <h3>Belum ada server</h3>
          <p>
            Pilih egg, atur port, lalu biarkan Xeltrha Panel menyiapkan file dan menjalankan server
            langsung di perangkat ini.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => setModalOpen(true)}>
            <Plus size={17} />
            Buat Server Pertama
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon">
            <Search size={26} />
          </div>
          <h3>Tidak ada server yang cocok</h3>
          <p>Coba kata kunci lain atau pilih filter yang berbeda.</p>
        </div>
      ) : (
        <div className="server-grid">
          {filtered.map((server) => (
            <article className="server-card" key={server.id}>
              <div className="server-card-top">
                <EggIcon icon={server.eggIcon} size="md" />
                <div className="server-card-title">
                  <h3>{server.name}</h3>
                  <p>
                    {server.eggName} · {server.eggCategory}
                  </p>
                </div>
                <StatusBadge state={server.state} />
              </div>

              {server.description ? (
                <p className="server-card-desc">{server.description}</p>
              ) : (
                <p className="server-card-desc muted">Tanpa deskripsi.</p>
              )}

              <div className="server-meta-grid">
                <div>
                  <span>Port</span>
                  <strong>{server.port}</strong>
                </div>
                <div>
                  <span>CPU</span>
                  <strong>{server.cpuLimit} core</strong>
                </div>
                <div>
                  <span>RAM</span>
                  <strong>{server.memoryMb} MB</strong>
                </div>
                <div>
                  <span>Disk</span>
                  <strong>{server.diskMb} MB</strong>
                </div>
              </div>

              <div className="server-card-foot">
                {user.role === 'admin' ? (
                  <span className="owner-chip">
                    <UserRound size={13} />
                    {server.ownerName || '-'}
                  </span>
                ) : (
                  <span className="owner-chip owner-chip-muted">localhost:{server.port}</span>
                )}
                <div className="server-card-actions">
                  {server.state === 'running' && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm btn-icon"
                      onClick={() => void quickPower(server, 'stop')}
                      disabled={powerBusy === server.id}
                      title="Hentikan server"
                      aria-label={`Hentikan ${server.name}`}
                    >
                      {powerBusy === server.id ? <Loader2 size={15} className="spin" /> : <Square size={15} />}
                    </button>
                  )}
                  {server.state === 'offline' && server.installStatus === 'installed' && (
                    <button
                      type="button"
                      className="btn btn-success-soft btn-sm btn-icon"
                      onClick={() => void quickPower(server, 'start')}
                      disabled={powerBusy === server.id}
                      title="Jalankan server"
                      aria-label={`Jalankan ${server.name}`}
                    >
                      {powerBusy === server.id ? <Loader2 size={15} className="spin" /> : <Play size={15} />}
                    </button>
                  )}
                  <Link to={`/servers/${server.id}`} className="btn btn-secondary btn-sm">
                    Kelola
                    <ArrowRight size={15} />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <CreateServerModal
        open={modalOpen}
        onClose={closeModal}
        eggs={eggs}
        runtime={runtime}
        onCreated={handleCreated}
      />
    </div>
  );
}
