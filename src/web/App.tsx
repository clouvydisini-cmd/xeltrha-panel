import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import type { AuthStatus, SafeUser } from '../shared/types';
import { api, clearToken, getToken, setToken } from './api';
import Layout from './components/Layout';
import { LogoMark } from './components/Logo';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Servers from './pages/Servers';
import ServerDetail from './pages/ServerDetail';
import Eggs from './pages/Eggs';
import Users from './pages/Users';
import Activity from './pages/Activity';
import Settings from './pages/Settings';

export interface AuthContextValue {
  user: SafeUser;
  token: string;
  authRequired: boolean;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth harus dipakai di dalam AuthContext.');
  return value;
}

export default function App() {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [token, setTokenState] = useState<string>(() => getToken() || '');
  const [authRequired, setAuthRequired] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    const bootstrap = async (): Promise<void> => {
      let required = false;
      try {
        const status = await api<AuthStatus>('/api/auth/status');
        required = Boolean(status.authRequired);
      } catch {
        // Default to localhost no-login mode if status fails briefly.
      }
      if (!active) return;
      setAuthRequired(required);

      const saved = getToken();
      if (required && !saved) {
        setChecking(false);
        return;
      }

      try {
        const response = await api<{ user: SafeUser }>('/api/auth/me');
        if (!active) return;
        setUser(response.user);
        setTokenState(saved || '');
      } catch {
        if (!active) return;
        clearToken();
        setTokenState('');
        setUser(null);
      } finally {
        if (active) setChecking(false);
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = (): void => {
      clearToken();
      setTokenState('');
      setUser(null);
    };
    window.addEventListener('xeltrha:unauthorized', onUnauthorized);
    return () => window.removeEventListener('xeltrha:unauthorized', onUnauthorized);
  }, []);

  const handleLogin = useCallback((nextToken: string, nextUser: SafeUser) => {
    setToken(nextToken);
    setTokenState(nextToken);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    clearToken();
    setTokenState('');
    if (authRequired) setUser(null);
  }, [authRequired]);

  const refreshUser = useCallback(async () => {
    const response = await api<{ user: SafeUser }>('/api/auth/me');
    setUser(response.user);
  }, []);

  if (checking) {
    return (
      <div className="app-loader">
        <LogoMark size={56} />
        <Loader2 size={22} className="spin" />
        <span>Menyiapkan Xeltrha Panel...</span>
      </div>
    );
  }

  if (!user) return <Login onLogin={handleLogin} />;

  return (
    <AuthContext.Provider value={{ user, token, authRequired, logout, refreshUser }}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/servers" element={<Servers />} />
          <Route path="/servers/:id" element={<ServerDetail />} />
          <Route path="/eggs" element={<Eggs />} />
          <Route
            path="/users"
            element={user.role === 'admin' ? <Users /> : <Navigate to="/" replace />}
          />
          <Route path="/activity" element={<Activity />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AuthContext.Provider>
  );
}
