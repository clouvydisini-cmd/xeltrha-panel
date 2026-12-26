import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Download,
  HardDrive,
  Loader2,
  MemoryStick,
  Network,
  RotateCcw,
  SendHorizonal,
  Terminal,
  TriangleAlert,
  Wifi,
} from 'lucide-react';
import type { LogPayload, ServerDetail, ServerStats } from '../../../shared/types';
import { api, errorMessage } from '../../api';
import { useToast } from '../../components/Toast';
import { formatBytes, formatUptime, stripAnsi } from '../../lib';

interface ConsoleTabProps {
  server: ServerDetail;
  logs: LogPayload;
  stats: ServerStats | null;
  onReinstall: () => void;
}

function meterClass(percent: number): string {
  if (percent >= 90) return 'danger';
  if (percent >= 70) return 'warn';
  return '';
}

function lineClass(line: string): string {
  if (line.startsWith('$ ')) return 'console-cmd';
  if (/\b(error|fatal|exception|traceback|failed|gagal)\b/i.test(line)) return 'console-err';
  if (/\bwarn(ing)?\b/i.test(line)) return 'console-warn';
  if (/^(\s*)(✓|✔|ready|listening|berjalan|instalasi selesai|server siap)/i.test(line)) return 'console-ok';
  return '';
}

export default function ConsoleTab({ server, logs, stats, onReinstall }: ConsoleTabProps) {
  const toast = useToast();
  const [command, setCommand] = useState('');
  const [copied, setCopied] = useState(false);
  const terminalRef = useRef<HTMLDivElement>(null);

  const installing = server.installStatus === 'installing';
  const failed = server.installStatus === 'failed';
  const running = server.state === 'running';
  const showInstall = installing || failed;
  const sourceLines = showInstall ? logs.install : logs.console.map((item) => item.line);
  const visibleLines = sourceLines.slice(-600);

  useEffect(() => {
    const element = terminalRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [sourceLines.length, installing, failed]);

  const memoryUsage = stats?.available ? stats.memoryUsageBytes : 0;
  const memoryLimit = server.memoryMb * 1024 * 1024;
  const memoryPercent = memoryLimit > 0 ? (memoryUsage / memoryLimit) * 100 : 0;
  const cpuPercent = stats?.available ? stats.cpuPercent : 0;
  const cpuPercentOfLimit = server.cpuLimit > 0 ? (cpuPercent / (server.cpuLimit * 100)) * 100 : 0;
  const diskUsage = server.diskUsedBytes || 0;
  const diskLimit = server.diskMb * 1024 * 1024;
  const diskPercent = diskLimit > 0 ? (diskUsage / diskLimit) * 100 : 0;

  const copyLogs = async (): Promise<void> => {
    const text = visibleLines.map((line) => stripAnsi(line)).join('\n');
    if (!text.trim()) {
      toast.push('Belum ada log untuk disalin.', 'info');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast.push('Log disalin ke papan klip.', 'success');
    } catch {
      toast.push('Gagal menyalin log. Pilih teks di console lalu salin manual.', 'error');
    }
  };

  const statusTone = installing || failed ? 'warn' : running ? 'ok' : 'off';
  const statusLabel = installing
    ? 'Instalasi berjalan...'
    : failed
      ? 'Instalasi gagal'
      : running
        ? `Uptime ${formatUptime(stats?.uptimeSeconds)}`
        : 'Server offline';

  const sendCommand = (event: FormEvent): void => {
    event.preventDefault();
    const value = command.trim();
    if (!value || !running) return;
    setCommand('');
    void api(`/api/servers/${server.id}/command`, {
      method: 'POST',
      body: { command: value },
    }).catch((caught) => {
      toast.push(errorMessage(caught, 'Perintah gagal dijalankan.'), 'error');
    });
  };

  return (
    <div className="stack-md">
      {installing && (
        <div className="alert alert-info alert-pulse">
          <Loader2 size={18} className="spin" />
          <span>
            Server sedang diinstal. Skrip instalasi egg berjalan langsung di perangkat ini. Log
            muncul langsung di bawah.
          </span>
        </div>
      )}
      {failed && (
        <div className="alert alert-danger">
          <TriangleAlert size={18} />
          <span>
            Instalasi gagal (kode keluar {server.installExitCode ?? '-'}). Periksa log di bawah,
            perbaiki penyebabnya, lalu instal ulang server.
          </span>
          <button type="button" className="alert-action" onClick={onReinstall}>
            <RotateCcw size={14} />
            Instal Ulang
          </button>
        </div>
      )}

      {!showInstall && (
        <div className="resource-grid">
          <div className="resource-card">
            <div className="resource-head">
              <span>
                <Cpu size={15} /> CPU
              </span>
              <strong>{cpuPercent.toFixed(1)}%</strong>
            </div>
            <div className="meter">
              <div className={`meter-fill ${meterClass(cpuPercentOfLimit)}`} style={{ width: `${Math.min(100, cpuPercentOfLimit)}%` }} />
            </div>
            <span className="resource-sub">Batas {server.cpuLimit} core</span>
          </div>
          <div className="resource-card">
            <div className="resource-head">
              <span>
                <MemoryStick size={15} /> Memori
              </span>
              <strong>{formatBytes(memoryUsage)}</strong>
            </div>
            <div className="meter">
              <div className={`meter-fill ${meterClass(memoryPercent)}`} style={{ width: `${Math.min(100, memoryPercent)}%` }} />
            </div>
            <span className="resource-sub">dari {formatMBValue(memoryLimit)}</span>
          </div>
          <div className="resource-card">
            <div className="resource-head">
              <span>
                <HardDrive size={15} /> Disk
              </span>
              <strong>{formatBytes(diskUsage)}</strong>
            </div>
            <div className="meter">
              <div className={`meter-fill ${meterClass(diskPercent)}`} style={{ width: `${Math.min(100, diskPercent)}%` }} />
            </div>
            <span className="resource-sub">kuota {formatBytes(diskLimit)}</span>
          </div>
          <div className="resource-card">
            <div className="resource-head">
              <span>
                {running ? <Network size={15} /> : <Wifi size={15} />} Jaringan
              </span>
              <strong>{running ? 'Aktif' : 'Mati'}</strong>
            </div>
            <div className="network-values">
              <span>
                <Download size={13} /> {formatBytes(stats?.networkRxBytes || 0)}
              </span>
              <span>
                <SendHorizonal size={13} /> {formatBytes(stats?.networkTxBytes || 0)}
              </span>
            </div>
            <span className="resource-sub">Mode lokal, trafik tidak dihitung</span>
          </div>
        </div>
      )}

      <div className="terminal-shell">
        <div className="terminal-head">
          <div className="terminal-dots">
            <span />
            <span />
            <span />
          </div>
          <div className="terminal-title">
            <Terminal size={14} />
            {showInstall ? 'Install Log' : 'Console'} — {server.name}
          </div>
          <div className="terminal-head-actions">
            <button
              type="button"
              className="terminal-copy"
              onClick={() => void copyLogs()}
              disabled={visibleLines.length === 0}
              title="Salin semua log"
              aria-label="Salin semua log"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? 'Tersalin' : 'Salin log'}
            </button>
            <div className={`terminal-status status-${statusTone}`}>
              <span className="terminal-status-dot" />
              {statusLabel}
            </div>
          </div>
        </div>
        <div className="terminal-body" ref={terminalRef} aria-live="polite">
          {visibleLines.length === 0 ? (
            <div className="terminal-empty">
              {installing
                ? 'Menunggu log instalasi...'
                : failed
                  ? 'Tidak ada log instalasi.'
                  : running
                    ? 'Belum ada output dari server.'
                    : 'Jalankan server untuk melihat log di sini.'}
            </div>
          ) : (
            visibleLines.map((line, index) => {
              const clean = stripAnsi(line);
              const className = showInstall
                ? /error|gagal|failed/i.test(clean)
                  ? 'console-err'
                  : ''
                : lineClass(clean);
              return (
                <div className={`console-line ${className}`} key={`${index}-${clean.slice(0, 16)}`}>
                  {clean || '\u00A0'}
                </div>
              );
            })
          )}
        </div>
        {!showInstall && (
          <form className="terminal-input" onSubmit={sendCommand}>
            <span className="terminal-prompt">container@{(server.name || 'server').toLowerCase().replace(/[^a-z0-9-]+/g, '-')}:~$</span>
            <input
              type="text"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder={running ? 'Ketik perintah untuk server (contoh: ls -la)' : 'Jalankan server untuk mengirim perintah'}
              disabled={!running}
              aria-label="Perintah console"
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="btn btn-primary btn-sm" disabled={!running || !command.trim()}>
              <SendHorizonal size={15} />
              Kirim
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function formatMBValue(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

