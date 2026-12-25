import {
  AlertTriangle,
  RefreshCcw,
  ServerCog,
  Trash2,
} from 'lucide-react';
import type { ServerDetail } from '../../../shared/types';
import { formatDate, formatMB } from '../../lib';

interface SettingsTabProps {
  server: ServerDetail;
  onReinstall: () => void;
  onDelete: () => void;
}

export default function SettingsTab({ server, onReinstall, onDelete }: SettingsTabProps) {
  const installing = server.installStatus === 'installing';
  return (
    <div className="stack-md">
      <section className="card">
        <div className="card-head-row">
          <div>
            <h2 className="card-title">Informasi Server</h2>
            <p className="card-sub">Detail teknis server ini di panel dan perangkat.</p>
          </div>
          <ServerCog size={20} className="muted-icon" />
        </div>
        <dl className="info-list info-list-2">
          <div>
            <dt>ID server</dt>
            <dd>
              <code className="code-chip">{server.id}</code>
            </dd>
          </div>
          <div>
            <dt>PID proses</dt>
            <dd>
              <code className="code-chip">{server.pid ? String(server.pid) : 'tidak berjalan'}</code>
            </dd>
          </div>
          <div>
            <dt>Egg</dt>
            <dd>
              {server.eggName} <span className="muted">({server.eggCategory})</span>
            </dd>
          </div>
          <div>
            <dt>Runtime</dt>
            <dd className="dd-break">
              <code className="code-chip">{server.image}</code>
            </dd>
          </div>
          <div>
            <dt>Pemilik</dt>
            <dd>{server.ownerName || '-'}</dd>
          </div>
          <div>
            <dt>Port host</dt>
            <dd>{server.port}</dd>
          </div>
          <div>
            <dt>Alokasi resource</dt>
            <dd>
              {server.memoryMb} MB RAM · {server.cpuLimit} CPU · {formatMB(server.diskMb)} disk
            </dd>
          </div>
          <div>
            <dt>Dibuat</dt>
            <dd>{formatDate(server.createdAt)}</dd>
          </div>
          <div>
            <dt>Terakhir diubah</dt>
            <dd>{formatDate(server.updatedAt)}</dd>
          </div>
          <div>
            <dt>Terakhir dijalankan</dt>
            <dd>{server.lastStartedAt ? formatDate(server.lastStartedAt) : 'Belum pernah'}</dd>
          </div>
        </dl>
      </section>

      <section className="card danger-zone">
        <div className="danger-head">
          <AlertTriangle size={19} />
          <div>
            <h2 className="card-title">Zona Berbahaya</h2>
            <p className="card-sub">Aksi di bawah memengaruhi data server. Baca dengan teliti.</p>
          </div>
        </div>

        <div className="danger-row">
          <div>
            <strong>Instal Ulang Server</strong>
            <p>
              Menghentikan proses, menghapus seluruh file di folder server, lalu menjalankan ulang
              skrip instalasi egg dari awal. Backup terlebih dahulu jika perlu.
            </p>
          </div>
          <button type="button" className="btn btn-warning" onClick={onReinstall} disabled={installing}>
            <RefreshCcw size={16} />
            Instal Ulang
          </button>
        </div>

        <div className="danger-row danger-row-last">
          <div>
            <strong>Hapus Server</strong>
            <p>
              Menghentikan proses, lalu menghapus seluruh file server, backup, dan data panel server
              ini. Tindakan ini tidak dapat dibatalkan.
            </p>
          </div>
          <button type="button" className="btn btn-danger" onClick={onDelete}>
            <Trash2 size={16} />
            Hapus Server
          </button>
        </div>
      </section>
    </div>
  );
}
