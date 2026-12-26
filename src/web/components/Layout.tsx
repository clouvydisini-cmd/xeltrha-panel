import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { io, type Socket } from 'socket.io-client';
import {
  Activity,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Server,
  Settings as SettingsIcon,
  Users as UsersIcon,
  X,
} from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../App';
import { SocketContext } from '../socket';
import type { RuntimeStatus } from '../../shared/types';
import { LogoMark, LogoWordmark } from './Logo';
import { roleLabel } from '../lib';

const NAV_ITEMS = [
  { to: '/', label: 'Ringkasan', icon: LayoutDashboard, end: true, adminOnly: false },
  { to: '/servers', label: 'Server', icon: Server, end: false, adminOnly: false },
  { to: '/eggs', label: 'Egg & Runtime', icon: Package, end: false, adminOnly: false },
  { to: '/users', label: 'Pengguna', icon: UsersIcon, end: false, adminOnly: true },
  { to: '/activity', label: 'Aktivitas', icon: Activity, end: false, adminOnly: false },
  { to: '/settings', label: 'Pengaturan', icon: SettingsIcon, end: false, adminOnly: false },
];

function pageTitle(pathname: string): string {
  if (pathname === '/') return 'Ringkasan';
  if (pathname === '/servers') return 'Server';
  if (pathname.startsWith('/servers/')) return 'Detail Server';
  if (pathname === '/eggs') return 'Egg & Runtime';
  if (pathname === '/users') return 'Pengguna';
  if (pathname === '/activity') return 'Aktivitas';
  if (pathname === '/settings') return 'Pengaturan';
  return 'Xeltrha Panel';
}

export default function Layout() {
  const { user, token, authRequired, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [runtime, setRuntime] = useState<RuntimeStatus | null>(null);
  const [version, setVersion] = useState('');

  useEffect(() => {
    let active = true;
    api<{ version?: string }>('/api/health')
      .then((health) => {
        if (active && health?.version) setVersion(health.version);
      })
      .catch(() => {
        // Version label is optional.
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const connection = io({ auth: { token } });
    setSocket(connection);
    return () => {
      setSocket(null);
      connection.disconnect();
    };
  }, [token]);

  useEffect(() => {
    let active = true;
    const load = async (): Promise<void> => {
      try {
        const response = await api<{ runtime: RuntimeStatus }>('/api/settings');
        if (active) setRuntime(response.runtime);
      } catch {
        // The top bar indicator is optional; leave the previous value.
      }
    };
    void load();
    const timer = window.setInterval(load, 20000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const handleLogout = (): void => {
    logout();
    navigate('/');
  };

  const items = NAV_ITEMS.filter((item) => {
    if (!authRequired && item.to === '/users') return false;
    return !item.adminOnly || user.role === 'admin';
  });
  const title = pageTitle(location.pathname);

  return (
    <SocketContext.Provider value={socket}>
      <div className="app-shell">
        <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
          <div className="sidebar-brand">
            <LogoMark size={40} />
            <LogoWordmark />
            <button
              type="button"
              className="icon-btn sidebar-close"
              onClick={() => setSidebarOpen(false)}
              aria-label="Tutup menu"
            >
              <X size={18} />
            </button>
          </div>

          <div className="sidebar-section-label">Navigasi</div>
          <nav className="sidebar-nav">
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                >
                  <Icon size={18} />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="sidebar-foot">
            <div className="sidebar-user">
              <div className="avatar">{user.username.slice(0, 1).toUpperCase()}</div>
              <div className="sidebar-user-info">
                <strong>{authRequired ? user.username : 'Mode Lokal'}</strong>
                <span>{authRequired ? roleLabel(user.role) : 'Tanpa login (localhost)'}</span>
              </div>
              {authRequired && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={handleLogout}
                  title="Keluar"
                  aria-label="Keluar"
                >
                  <LogOut size={17} />
                </button>
              )}
            </div>
            <div className="sidebar-version">Xeltrha Panel v{version || '2.2.3'}</div>
          </div>
        </aside>

        {sidebarOpen && (
          <button
            type="button"
            className="sidebar-overlay"
            onClick={() => setSidebarOpen(false)}
            aria-label="Tutup menu"
          />
        )}

        <div className="main-area">
          <header className="topbar">
            <div className="topbar-left">
              <button
                type="button"
                className="icon-btn topbar-menu"
                onClick={() => setSidebarOpen(true)}
                aria-label="Buka menu"
              >
                <Menu size={20} />
              </button>
              <div>
                <span className="topbar-crumb">Xeltrha Panel</span>
                <h1>{title}</h1>
              </div>
            </div>
            <div className="topbar-right">
              <span
                className={`docker-pill ${runtime?.available ? 'ok' : 'down'}`}
                title={
                  runtime?.available
                    ? `Runtime lokal siap · ${runtime.shell}`
                    : runtime?.error || 'Memeriksa runtime lokal...'
                }
              >
                <span className="docker-pill-dot" />
                {runtime === null
                  ? 'Memeriksa runtime'
                  : runtime.available
                    ? 'Lokal siap'
                    : 'Runtime offline'}
              </span>
            </div>
          </header>
          <main className="page">
            <Outlet />
          </main>
        </div>
      </div>
    </SocketContext.Provider>
  );
}
