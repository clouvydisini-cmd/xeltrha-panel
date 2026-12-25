import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Info,
  Loader2,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import type { EggVariable, ServerDetail } from '../../../shared/types';
import { api, errorMessage } from '../../api';
import { useAuth } from '../../App';
import { useToast } from '../../components/Toast';

interface StartupTabProps {
  server: ServerDetail;
  onUpdated: (detail: ServerDetail) => void;
}

export default function StartupTab({ server, onUpdated }: StartupTabProps) {
  const { user } = useAuth();
  const toast = useToast();
  const isAdmin = user.role === 'admin';

  const [name, setName] = useState(server.name);
  const [description, setDescription] = useState(server.description);
  const [image, setImage] = useState(server.image);
  const [memoryMb, setMemoryMb] = useState(String(server.memoryMb));
  const [cpuLimit, setCpuLimit] = useState(String(server.cpuLimit));
  const [diskMb, setDiskMb] = useState(String(server.diskMb));
  const [values, setValues] = useState<Record<string, string>>({ ...server.variables });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const definitions: EggVariable[] = server.egg
    ? server.egg.variables
    : Object.keys(server.variables).map((key) => ({
        name: key,
        description: 'Definisi egg asli tidak ditemukan. Nilai tetap dipakai saat server berjalan.',
        env_variable: key,
        default_value: '',
        user_viewable: true,
        user_editable: true,
        rules: 'string',
      }));

  const visibleDefinitions = definitions.filter((item) => isAdmin || item.user_viewable);

  useEffect(() => {
    setName(server.name);
    setDescription(server.description);
    setImage(server.image);
    setMemoryMb(String(server.memoryMb));
    setCpuLimit(String(server.cpuLimit));
    setDiskMb(String(server.diskMb));
    setValues({ ...server.variables });
    setError('');
    // Only reset when a different server or a saved revision arrives, not on status polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server.id, server.updatedAt]);

  const imageOptions = server.egg?.dockerImages || [{ label: server.imageLabel, image: server.image }];

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving) return;
    setError('');
    if (!name.trim()) {
      setError('Nama server wajib diisi.');
      return;
    }
    const memory = Number(memoryMb);
    const cpu = Number(cpuLimit);
    const disk = Number(diskMb);
    if (isAdmin) {
      if (!Number.isFinite(memory) || memory < 64 || memory > 65536) {
        setError('Memori harus 64 sampai 65536 MB.');
        return;
      }
      if (!Number.isFinite(cpu) || cpu < 0.1 || cpu > 64) {
        setError('CPU harus 0.1 sampai 64 core.');
        return;
      }
      if (!Number.isFinite(disk) || disk < 128 || disk > 1048576) {
        setError('Disk harus 128 sampai 1048576 MB.');
        return;
      }
    }

    const payloadVariables: Record<string, string> = {};
    for (const definition of visibleDefinitions) {
      if (isAdmin || definition.user_editable) {
        payloadVariables[definition.env_variable] = values[definition.env_variable] ?? '';
      }
    }

    const body: Record<string, unknown> = {
      name: name.trim(),
      description: description.trim(),
      variables: payloadVariables,
    };
    if (isAdmin) {
      body.image = image;
      body.memoryMb = memory;
      body.cpuLimit = cpu;
      body.diskMb = disk;
    }

    setSaving(true);
    try {
      const response = await api<ServerDetail & { warning?: string }>(`/api/servers/${server.id}`, {
        method: 'PATCH',
        body,
      });
      onUpdated(response);
      if (response.warning) {
        toast.push(response.warning, 'warning');
      } else {
        toast.push('Konfigurasi server disimpan.', 'success');
      }
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal menyimpan konfigurasi.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="stack-md" onSubmit={submit}>
      {server.installStatus === 'installing' && (
        <div className="alert alert-info">
          <Info size={17} />
          <span>Konfigurasi dapat diubah setelah proses instalasi selesai.</span>
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
        </div>
      )}

      <section className="card">
        <h2 className="card-title">Identitas Server</h2>
        <p className="card-sub">Nama dan deskripsi hanya mengubah tampilan di panel.</p>
        <div className="form-grid-2">
          <label className="field">
            <span className="field-label">Nama server</span>
            <input
              type="text"
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={64}
              disabled={saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Deskripsi</span>
            <input
              type="text"
              className="input"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={200}
              placeholder="Opsional"
              disabled={saving}
            />
          </label>
        </div>
      </section>

      <section className="card">
        <div className="card-head-row">
          <div>
            <h2 className="card-title">Runtime & Resource</h2>
            <p className="card-sub">
              Mengubah runtime, CPU, atau memori akan menjalankan ulang proses server. Server
              yang sedang berjalan dinyalakan kembali otomatis.
            </p>
          </div>
          {!isAdmin && (
            <span className="pill pill-muted">
              <SlidersHorizontal size={13} />
              Lihat saja
            </span>
          )}
        </div>
        {!isAdmin && (
          <div className="alert alert-info">
            <Info size={17} />
            <span>Hanya admin yang dapat mengubah runtime, memori, CPU, dan kuota disk.</span>
          </div>
        )}
        <div className="form-grid-3">
          <label className="field">
            <span className="field-label">Memori (MB)</span>
            <input
              type="number"
              className="input"
              value={memoryMb}
              onChange={(event) => setMemoryMb(event.target.value)}
              min={64}
              max={65536}
              disabled={!isAdmin || saving}
            />
          </label>
          <label className="field">
            <span className="field-label">CPU (core)</span>
            <input
              type="number"
              className="input"
              value={cpuLimit}
              onChange={(event) => setCpuLimit(event.target.value)}
              min={0.1}
              max={64}
              step={0.1}
              disabled={!isAdmin || saving}
            />
          </label>
          <label className="field">
            <span className="field-label">Kuota disk (MB)</span>
            <input
              type="number"
              className="input"
              value={diskMb}
              onChange={(event) => setDiskMb(event.target.value)}
              min={128}
              max={1048576}
              disabled={!isAdmin || saving}
            />
          </label>
        </div>
        <label className="field">
          <span className="field-label">Runtime</span>
          <select
            className="input"
            value={image}
            onChange={(event) => setImage(event.target.value)}
            disabled={!isAdmin || saving}
          >
            {imageOptions.map((option) => (
              <option key={option.image} value={option.image}>
                {option.label} — {option.image}
              </option>
            ))}
          </select>
          <span className="field-help">
            Kuota disk hanya tampilan dan peringatan. Proses lokal belum membatasi ukuran folder
            server secara paksa.
          </span>
        </label>
      </section>

      <section className="card">
        <h2 className="card-title">Variabel Startup</h2>
        <p className="card-sub">
          Nilai dikirim sebagai environment variable ke proses server dan menggantikan placeholder{' '}
          <code className="code-chip">{'{{NAMA_VARIABEL}}'}</code> pada perintah startup.
        </p>
        {visibleDefinitions.length === 0 ? (
          <p className="muted">Egg ini tidak memiliki variabel startup.</p>
        ) : (
          <div className="stack-md">
            {visibleDefinitions.map((definition) => {
              const editable = isAdmin || definition.user_editable;
              return (
                <label className="field" key={definition.env_variable}>
                  <span className="field-label">
                    {definition.name}
                    <code className="env-chip">{definition.env_variable}</code>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={values[definition.env_variable] ?? ''}
                    onChange={(event) =>
                      setValues((previous) => ({
                        ...previous,
                        [definition.env_variable]: event.target.value,
                      }))
                    }
                    disabled={!editable || saving}
                  />
                  <span className="field-help">
                    {definition.description}
                    {definition.rules ? ` · Aturan: ${definition.rules}` : ''}
                    {!editable && ' · Hanya admin yang dapat mengubah'}
                  </span>
                </label>
              );
            })}
          </div>
        )}
        <div className="detail-block" style={{ marginTop: 18, marginBottom: 0 }}>
          <h4>Perintah Startup</h4>
          <pre className="code-block">{server.startup}</pre>
        </div>
      </section>

      <div className="save-row">
        <span className="muted small">Perubahan berlaku setelah disimpan.</span>
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
          {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
        </button>
      </div>
    </form>
  );
}
