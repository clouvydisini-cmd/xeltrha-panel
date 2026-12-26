import type { EggRuntime, RuntimeStatus, RuntimeTool, RuntimeToolId, ServerState } from '../shared/types';

export const RUNTIME_TOOL_REQUIREMENTS: Record<EggRuntime, RuntimeToolId[]> = {
  node: ['node', 'npm'],
  python: ['python'],
  java: ['java', 'javac'],
  shell: [],
};

export const RUNTIME_LABELS: Record<EggRuntime, string> = {
  node: 'Node.js',
  python: 'Python',
  java: 'Java',
  shell: 'Shell',
};

export function runtimeLabel(runtime?: string): string {
  return RUNTIME_LABELS[runtime as EggRuntime] || 'Shell';
}

export function missingRuntimeTools(runtime: string | undefined, status: RuntimeStatus | null): RuntimeTool[] {
  if (!status) return [];
  const required = RUNTIME_TOOL_REQUIREMENTS[runtime as EggRuntime] || [];
  if (required.length === 0) return [];
  return status.tools.filter((tool) => required.includes(tool.id) && !tool.available);
}

export function formatBytes(bytes: number | undefined | null, decimals = 1): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  const digits = index === 0 ? 0 : value >= 100 ? 0 : decimals;
  return `${value.toFixed(digits)} ${units[index]}`;
}

export function formatMB(mb: number): string {
  return formatBytes(mb * 1024 * 1024, 1);
}

export function formatDate(iso: string | undefined | null, withTime = true): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function timeAgo(iso: string | undefined | null): string {
  if (!iso) return '-';
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '-';
  const diff = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (diff < 45) return 'baru saja';
  if (diff < 3600) return `${Math.floor(diff / 60)} menit lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} jam lalu`;
  if (diff < 604800) return `${Math.floor(diff / 86400)} hari lalu`;
  return formatDate(iso, false);
}

export function formatUptime(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return '0 dtk';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (days > 0) return `${days}h ${hours}j ${minutes}m`;
  if (hours > 0) return `${hours}j ${minutes}m ${secs}d`;
  if (minutes > 0) return `${minutes}m ${secs}d`;
  return `${secs} dtk`;
}

export function stripAnsi(value: string): string {
  const csi = new RegExp('\\u001B\\[[0-?]*[ -/]*[@-~]', 'g');
  return value.replace(csi, '').replace(/\u001B[@-_]/g, '');
}

export function joinPath(...parts: string[]): string {
  return parts
    .flatMap((part) => String(part || '').split('/'))
    .filter((part) => part && part !== '.')
    .join('/');
}

export function dirnameOf(path: string): string {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function basenameOf(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] || '';
}

export interface StateMeta {
  label: string;
  className: string;
}

export const STATE_META: Record<ServerState, StateMeta> = {
  running: { label: 'Berjalan', className: 'state-running' },
  offline: { label: 'Offline', className: 'state-offline' },
  installing: { label: 'Instalasi', className: 'state-installing' },
  install_failed: { label: 'Instalasi gagal', className: 'state-failed' },
  starting: { label: 'Memulai', className: 'state-installing' },
  stopping: { label: 'Menghentikan', className: 'state-installing' },
  restarting: { label: 'Restart', className: 'state-installing' },
  unknown: { label: 'Tidak diketahui', className: 'state-offline' },
};

export const ACTIVITY_LABELS: Record<string, string> = {
  'auth.login': 'Masuk ke panel',
  'auth.password': 'Mengubah kata sandi',
  'server.create': 'Membuat server',
  'server.start': 'Menjalankan server',
  'server.stop': 'Menghentikan server',
  'server.restart': 'Me-restart server',
  'server.kill': 'Menghentikan paksa server',
  'server.command': 'Menjalankan perintah',
  'server.update': 'Memperbarui server',
  'server.reinstall': 'Menginstal ulang server',
  'server.delete': 'Menghapus server',
  'file.write': 'Mengubah file',
  'file.mkdir': 'Membuat folder',
  'file.rename': 'Mengganti nama',
  'file.delete': 'Menghapus file',
  'file.upload': 'Mengunggah file',
  'file.compress': 'Mengompres file',
  'file.extract': 'Mengekstrak arsip',
  'backup.create': 'Membuat backup',
  'backup.restore': 'Memulihkan backup',
  'backup.delete': 'Menghapus backup',
  'user.create': 'Membuat pengguna',
  'user.update': 'Memperbarui pengguna',
  'user.delete': 'Menghapus pengguna',
  'egg.import': 'Mengimpor egg',
  'egg.delete': 'Menghapus egg',
};

export function activityLabel(action: string): string {
  return ACTIVITY_LABELS[action] || action;
}

export type Tone = 'green' | 'red' | 'blue' | 'amber' | 'muted';

export function activityTone(action: string): Tone {
  if (action === 'auth.login') return 'blue';
  if (action.includes('create') || action === 'server.start' || action === 'server.restart' || action === 'backup.restore') {
    return 'green';
  }
  if (action.includes('delete') || action.includes('kill') || action === 'server.stop' || action.includes('reinstall')) {
    return 'red';
  }
  if (action.includes('update') || action.includes('command') || action.includes('write') || action.includes('rename')) {
    return 'amber';
  }
  return 'muted';
}

export function roleLabel(role: string): string {
  return role === 'admin' ? 'Administrator' : 'Pengguna';
}

interface NativeEggBridge {
  openEggCatalog?: () => void;
}

function nativeEggBridge(): NativeEggBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as Window & { XeltrhaNative?: NativeEggBridge }).XeltrhaNative || null;
}

/** True saat panel dibuka di dalam aplikasi Android (ada jembatan native). */
export function nativeEggCatalogAvailable(): boolean {
  const bridge = nativeEggBridge();
  return Boolean(bridge && typeof bridge.openEggCatalog === 'function');
}

/** Buka layar native Katalog Egg di aplikasi Android. */
export function openNativeEggCatalog(): boolean {
  const bridge = nativeEggBridge();
  if (!bridge || typeof bridge.openEggCatalog !== 'function') return false;
  bridge.openEggCatalog();
  return true;
}
