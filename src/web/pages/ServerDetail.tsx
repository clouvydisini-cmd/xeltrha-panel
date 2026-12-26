import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  FolderOpen,
  Loader2,
  OctagonX,
  Play,
  RotateCcw,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Square,
  Terminal,
} from 'lucide-react';
import type {
  LogPayload,
  ServerDetail as ServerDetailType,
  ServerState,
  ServerStats,
} from '../../shared/types';
import { api, errorMessage } from '../api';
import { SocketContext } from '../socket';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EggIcon } from '../components/EggIcon';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import ConsoleTab from './server/ConsoleTab';
import FilesTab from './server/FilesTab';
import StartupTab from './server/StartupTab';
import BackupsTab from './server/BackupsTab';
import SettingsTab from './server/SettingsTab';

type TabKey = 'console' | 'files' | 'startup' | 'backups' | 'settings';
type PowerAction = 'start' | 'restart' | 'stop' | 'kill';

const TABS: Array<{ key: TabKey; label: string; icon: typeof Terminal }> = [
  { key: 'console', label: 'Console', icon: Terminal },
  { key: 'files', label: 'Files', icon: FolderOpen },
  { key: 'startup', label: 'Startup & Variabel', icon: SlidersHorizontal },
  { key: 'backups', label: 'Backup', icon: Archive },
  { key: 'settings', label: 'Pengaturan', icon: SettingsIcon },
];

const POWER_TOAST: Record<PowerAction, string> = {
  start: 'Server dijalankan.',
  restart: 'Server di-restart.',
  stop: 'Server dihentikan.',
  kill: 'Server dihentikan paksa.',
};

export default function ServerDetail() {
  const { id } = useParams<{ id: string }>();
  const serverId = id || '';
  const navigate = useNavigate();
  const socket = useContext(SocketContext);
  const toast = useToast();

  const [server, setServer] = useState<ServerDetailType | null>(null);
  const [logs, setLogs] = useState<LogPayload>({ console: [], install: [] });
  const [stats, setStats] = useState<ServerStats | null>(null);
  const [tab, setTab] = useState<TabKey>('console');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [powerBusy, setPowerBusy] = useState<PowerAction | ''>('');
  const [confirm, setConfirm] = useState<'reinstall' | 'delete' | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fetchDetail = useCallback(async (): Promise<void> => {
    if (!serverId) return;
    try {
      const detail = await api<ServerDetailType>(`/api/servers/${serverId}`);
      setServer(detail);
      setLoadError('');
    } catch (caught) {
      setLoadError(errorMessage(caught, 'Gagal memuat server.'));
    } finally {
      setLoading(false);
    }
  }, [serverId]);

  const fetchLogs = useCallback(async (): Promise<void> => {
    if (!serverId) return;
    try {
      const payload = await api<LogPayload>(`/api/servers/${serverId}/logs`);
      setLogs(payload);
    } catch {
      // Logs are best-effort; the socket keeps streaming when connected.
    }
  }, [serverId]);

  useEffect(() => {
    if (!serverId) return;
    setLoading(true);
    setServer(null);
    setLogs({ console: [], install: [] });
    setStats(null);
    setLoadError('');
    setTab('console');
    void fetchDetail();
    void fetchLogs();
  }, [serverId, fetchDetail, fetchLogs]);

  useEffect(() => {
    if (!serverId) return;
    const timer = window.setInterval(() => void fetchDetail(), 5000);
    return () => window.clearInterval(timer);
  }, [serverId, fetchDetail]);

  // Poll logs as a fallback in case the live socket misses an event.
  useEffect(() => {
    if (!serverId) return;
    const timer = window.setInterval(() => void fetchLogs(), 2500);
    return () => window.clearInterval(timer);
  }, [serverId, fetchLogs]);

  // Live console, installation log, and state events for this server.
  useEffect(() => {
    if (!socket || !serverId) return;
    const subscribe = (): void => {
      socket.emit('subscribe', serverId);
    };
    subscribe();
    // Join the room again after a reconnect.
    socket.on('connect', subscribe);

    const onConsole = (payload: { serverId: string; line: string; ts: string }): void => {
      if (payload.serverId !== serverId) return;
      setLogs((previous) => ({
        ...previous,
        console: [...previous.console.slice(-1199), { line: payload.line, ts: payload.ts }],
      }));
    };
    const onInstall = (payload: { serverId: string; line: string }): void => {
      if (payload.serverId !== serverId) return;
      setLogs((previous) => ({
        ...previous,
        install: [...previous.install.slice(-899), payload.line],
      }));
    };
    const onState = (payload: { serverId: string; state: ServerState }): void => {
      if (payload.serverId !== serverId) return;
      setServer((previous) => (previous ? { ...previous, state: payload.state } : previous));
      if (payload.state === 'install_failed') {
        void fetchDetail();
      }
    };
    const onInstalled = (payload: { serverId: string }): void => {
      if (payload.serverId !== serverId) return;
      void fetchDetail();
      void fetchLogs();
    };

    socket.on('console', onConsole);
    socket.on('install', onInstall);
    socket.on('state', onState);
    socket.on('installed', onInstalled);
    return () => {
      socket.off('connect', subscribe);
      socket.emit('unsubscribe', serverId);
      socket.off('console', onConsole);
      socket.off('install', onInstall);
      socket.off('state', onState);
      socket.off('installed', onInstalled);
    };
  }, [socket, serverId, fetchDetail, fetchLogs]);

  // If the installation finishes while the socket was disconnected, poll notices it first.
  const previousInstallStatus = useRef<ServerDetailType['installStatus'] | undefined>(undefined);
  useEffect(() => {
    const previous = previousInstallStatus.current;
    previousInstallStatus.current = server?.installStatus;
    if (previous === 'installing' && server?.installStatus === 'installed') {
      void fetchLogs();
    }
  }, [server?.installStatus, fetchLogs]);

  // Resource statistics every 3 seconds while the server process runs.
  useEffect(() => {
    if (!server || server.state !== 'running') {
      setStats(null);
      return;
    }
    let cancelled = false;
    const run = async (): Promise<void> => {
      try {
        const response = await api<ServerStats>(`/api/servers/${serverId}/stats`);
        if (!cancelled) setStats(response);
      } catch {
        // Keep the previous numbers if one poll fails.
      }
    };
    void run();
    const timer = window.setInterval(() => void run(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // Only restart polling when the power state changes, not on every detail poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server?.state, serverId]);

  const runPower = async (action: PowerAction): Promise<void> => {
    if (!server || powerBusy) return;
    setPowerBusy(action);
    try {
      const response = await api<{ ok: boolean; state: ServerState }>(
        `/api/servers/${server.id}/power`,
        { method: 'POST', body: { action } },
      );
      setServer((previous) => (previous ? { ...previous, state: response.state } : previous));
      toast.push(POWER_TOAST[action], 'success');
      if (action === 'start' || action === 'restart') {
        window.setTimeout(() => void fetchLogs(), 600);
      }
    } catch (caught) {
      toast.push(errorMessage(caught, 'Aksi power gagal.'), 'error');
    } finally {
      setPowerBusy('');
    }
  };

  const runConfirm = async (): Promise<void> => {
    if (!server || !confirm || confirmBusy) return;
    setConfirmBusy(true);
    try {
      if (confirm === 'reinstall') {
        await api(`/api/servers/${server.id}/reinstall`, { method: 'POST' });
        setConfirm(null);
        setTab('console');
        setLogs({ console: [], install: [] });
        setStats(null);
        setServer((previous) =>
          previous
            ? { ...previous, state: 'installing', installStatus: 'installing', installExitCode: null }
            : previous,
        );
        toast.push('Instalasi ulang dimulai. Pantau log di tab Console.', 'success');
        void fetchDetail();
      } else {
        await api(`/api/servers/${server.id}`, { method: 'DELETE' });
        setConfirm(null);
        toast.push(`Server "${server.name}" dihapus.`, 'success');
        navigate('/servers');
      }
    } catch (caught) {
      toast.push(errorMessage(caught, 'Aksi gagal dijalankan.'), 'error');
    } finally {
      setConfirmBusy(false);
    }
  };

  if (loading && !server) {
    return (
      <div className="page-loader">
        <Loader2 size={26} className="spin" />
        <span>Memuat server...</span>
      </div>
    );
  }

  if (!server) {
    return (
      <div className="card empty-state empty-state-lg">
        <div className="empty-icon">
          <AlertTriangle size={28} />
        </div>
        <h3>Server tidak dapat dibuka</h3>
        <p>{loadError || 'Server ini tidak ditemukan atau Anda tidak memiliki akses.'}</p>
        <Link to="/servers" className="btn btn-primary">
          <ArrowLeft size={16} />
          Kembali ke Daftar Server
        </Link>
      </div>
    );
  }

  const installed = server.installStatus === 'installed';
  const running = server.state === 'running';
  const offline = server.state === 'offline' || server.state === 'unknown';
  const canStart = installed && offline;
  const canRestart = installed && (running || offline);
  const canStop = running;
  const canKill = running;
  const busy = Boolean(powerBusy);

  return (
    <div className="stack-md">
      {loadError && (
        <div className="alert alert-warning">
          <AlertTriangle size={17} />
          <span>{loadError} Menampilkan data terakhir yang diketahui.</span>
        </div>
      )}

      <div className="server-head">
        <div className="server-title-block">
          <Link to="/servers" className="icon-btn back-btn" title="Kembali ke daftar server" aria-label="Kembali">
            <ArrowLeft size={18} />
          </Link>
          <EggIcon icon={server.eggIcon} size="lg" />
          <div className="server-title-text">
            <span className="eyebrow">
              {server.eggName} · localhost:{server.port}
            </span>
            <h1>{server.name}</h1>
          </div>
          <StatusBadge state={server.state} />
        </div>

        <div className="power-bar" role="group" aria-label="Kontrol daya server">
          <button
            type="button"
            className="btn btn-success"
            onClick={() => void runPower('start')}
            disabled={!canStart || busy}
            title={canStart ? 'Jalankan server' : 'Server harus offline dan sudah terinstal'}
          >
            {powerBusy === 'start' ? <Loader2 size={16} className="spin" /> : <Play size={16} />}
            Start
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void runPower('restart')}
            disabled={!canRestart || busy}
            title="Restart server"
          >
            {powerBusy === 'restart' ? <Loader2 size={16} className="spin" /> : <RotateCcw size={16} />}
            Restart
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void runPower('stop')}
            disabled={!canStop || busy}
            title="Hentikan server dengan sopan"
          >
            {powerBusy === 'stop' ? <Loader2 size={16} className="spin" /> : <Square size={16} />}
            Stop
          </button>
          <button
            type="button"
            className="btn btn-danger-soft"
            onClick={() => void runPower('kill')}
            disabled={!canKill || busy}
            title="Hentikan paksa proses server"
          >
            {powerBusy === 'kill' ? <Loader2 size={16} className="spin" /> : <OctagonX size={16} />}
            Kill
          </button>
        </div>
      </div>

      {server.description && <p className="server-desc">{server.description}</p>}

      <div className="detail-tabs" role="tablist" aria-label="Menu server">
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              aria-selected={tab === item.key}
              className={`detail-tab ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <Icon size={16} />
              {item.label}
              {item.key === 'backups' && (server.backupsCount || 0) > 0 && (
                <span className="tab-count">{server.backupsCount}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="detail-content">
        {tab === 'console' && (
          <ConsoleTab
            server={server}
            logs={logs}
            stats={stats}
            onReinstall={() => setConfirm('reinstall')}
          />
        )}
        {tab === 'files' && <FilesTab server={server} />}
        {tab === 'startup' && (
          <StartupTab
            server={server}
            onUpdated={(detail) => {
              setServer(detail);
            }}
          />
        )}
        {tab === 'backups' && (
          <BackupsTab
            server={server}
            onServerChanged={async () => {
              await fetchDetail();
            }}
          />
        )}
        {tab === 'settings' && (
          <SettingsTab
            server={server}
            onReinstall={() => setConfirm('reinstall')}
            onDelete={() => setConfirm('delete')}
          />
        )}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'delete' ? 'Hapus server?' : 'Instal ulang server?'}
        message={
          confirm === 'delete'
            ? `Server "${server.name}" akan dihentikan, proses dan seluruh file servernya dihapus permanen, termasuk backup. Tindakan ini tidak dapat dibatalkan.`
            : `Server "${server.name}" akan dikosongkan dan diinstal ulang dari egg ${server.eggName}.`
        }
        confirmLabel={confirm === 'delete' ? 'Hapus Server' : 'Instal Ulang'}
        tone={confirm === 'delete' ? 'danger' : 'warning'}
        loading={confirmBusy}
        onConfirm={() => void runConfirm()}
        onClose={() => {
          if (!confirmBusy) setConfirm(null);
        }}
      >
        {confirm === 'reinstall' && (
          <ul className="confirm-list">
            <li>Semua file di folder server dihapus.</li>
            <li>Proses lama dihentikan, lalu file awal egg disiapkan ulang.</li>
            <li>Skrip instalasi egg dijalankan dari awal.</li>
            <li>Jika proses gagal, log instalasi tetap bisa dibaca dan Anda dapat mencoba lagi.</li>
          </ul>
        )}
      </ConfirmDialog>
    </div>
  );
}
