import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Download, Loader2, Server as ServerIcon } from 'lucide-react';
import type { Egg, RuntimeStatus, ServerDetail } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { EggIcon } from './EggIcon';
import { missingRuntimeTools, nativeEggCatalogAvailable, openNativeEggCatalog, runtimeLabel } from '../lib';
import { Modal } from './Modal';

interface CreateServerModalProps {
  open: boolean;
  onClose: () => void;
  eggs: Egg[];
  runtime: RuntimeStatus | null;
  onCreated: (server: ServerDetail) => void;
}

interface CreateForm {
  name: string;
  description: string;
  image: string;
  port: string;
  memoryMb: string;
  cpuLimit: string;
  diskMb: string;
  variables: Record<string, string>;
}

const EMPTY_FORM: CreateForm = {
  name: '',
  description: '',
  image: '',
  port: '',
  memoryMb: '512',
  cpuLimit: '1',
  diskMb: '2048',
  variables: {},
};

export function CreateServerModal({ open, onClose, eggs, runtime, onCreated }: CreateServerModalProps) {
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const hasNativeCatalog = nativeEggCatalogAvailable();
  const [step, setStep] = useState(0);
  const [selectedEggId, setSelectedEggId] = useState('');
  const [form, setForm] = useState<CreateForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setSelectedEggId('');
    setForm(EMPTY_FORM);
    setFormError('');
    setSubmitting(false);
  }, [open]);

  const selectedEgg = eggs.find((egg) => egg.id === selectedEggId) || null;
  const runtimeReady = Boolean(runtime?.available);
  const missingTools = selectedEgg ? missingRuntimeTools(selectedEgg.runtime, runtime) : [];

  const selectEgg = (egg: Egg): void => {
    setSelectedEggId(egg.id);
    setForm((previous) => ({
      ...previous,
      image: egg.dockerImages[0]?.image || '',
      variables: Object.fromEntries(egg.variables.map((item) => [item.env_variable, item.default_value])),
    }));
    setFormError('');
  };

  const update = (key: keyof CreateForm, value: string): void => {
    setForm((previous) => ({ ...previous, [key]: value }));
  };

  const setVariable = (key: string, value: string): void => {
    setForm((previous) => ({ ...previous, variables: { ...previous.variables, [key]: value } }));
  };

  const goNext = (): void => {
    if (!selectedEgg) {
      setFormError('Pilih egg terlebih dahulu.');
      return;
    }
    setFormError('');
    setStep(1);
  };

  const submit = async (): Promise<void> => {
    if (!selectedEgg || submitting) return;
    setFormError('');
    if (!form.name.trim()) {
      setFormError('Nama server wajib diisi.');
      return;
    }
    if (form.name.trim().length > 64) {
      setFormError('Nama server maksimal 64 karakter.');
      return;
    }
    const memoryMb = Number(form.memoryMb);
    const cpuLimit = Number(form.cpuLimit);
    const diskMb = Number(form.diskMb);
    if (!Number.isFinite(memoryMb) || memoryMb < 64 || memoryMb > 65536) {
      setFormError('Memori harus 64 sampai 65536 MB.');
      return;
    }
    if (!Number.isFinite(cpuLimit) || cpuLimit < 0.1 || cpuLimit > 64) {
      setFormError('CPU harus 0.1 sampai 64 core.');
      return;
    }
    if (!Number.isFinite(diskMb) || diskMb < 128 || diskMb > 1048576) {
      setFormError('Disk harus 128 sampai 1048576 MB.');
      return;
    }
    let port: number | undefined;
    if (form.port.trim() !== '') {
      port = Number(form.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        setFormError('Port harus angka bulat 1024 sampai 65535, atau kosongkan untuk otomatis.');
        return;
      }
    }
    if (!runtimeReady) {
      setFormError(runtime?.error || 'Runtime lokal belum siap. Pastikan shell tersedia lalu coba lagi.');
      return;
    }
    if (missingTools.length > 0) {
      const detail = missingTools.map((tool) => `${tool.label} (jalankan: ${tool.hint})`).join(', ');
      setFormError(`Runtime ${runtimeLabel(selectedEgg.runtime)} belum lengkap: ${detail}`);
      return;
    }

    setSubmitting(true);
    try {
      const created = await api<ServerDetail>('/api/servers', {
        method: 'POST',
        body: {
          name: form.name.trim(),
          description: form.description.trim(),
          eggId: selectedEgg.id,
          image: form.image,
          port,
          memoryMb,
          cpuLimit,
          diskMb,
          variables: form.variables,
        },
      });
      onCreated(created);
    } catch (caught) {
      setFormError(errorMessage(caught, 'Gagal membuat server.'));
    } finally {
      setSubmitting(false);
    }
  };

  const footer =
    step === 0 ? (
      <>
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Batal
        </button>
        <button type="button" className="btn btn-primary" onClick={goNext} disabled={!selectedEgg}>
          Lanjut
          <ArrowRight size={16} />
        </button>
      </>
    ) : (
      <>
        <button type="button" className="btn btn-ghost" onClick={() => setStep(0)} disabled={submitting}>
          <ArrowLeft size={16} />
          Ganti Egg
        </button>
        <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting || !runtimeReady || missingTools.length > 0}>
          {submitting ? <Loader2 size={16} className="spin" /> : <ServerIcon size={16} />}
          {submitting ? 'Membuat server...' : 'Buat Server'}
        </button>
      </>
    );

  const variables = selectedEgg
    ? selectedEgg.variables.filter((item) => isAdmin || item.user_viewable)
    : [];

  return (
    <Modal
      open={open}
      title={step === 0 ? 'Pilih Egg' : 'Konfigurasi Server'}
      subtitle={
        step === 0
          ? 'Egg menentukan runtime yang dipakai di perangkat ini, file awal, dan skrip instalasi.'
          : 'Atur nama, port, dan variabel startup. Instalasi berjalan otomatis di perangkat ini.'
      }
      onClose={onClose}
      size="xl"
      closeDisabled={submitting}
      footer={footer}
    >
      {step === 0 ? (
        <div className="egg-picker">
          {hasNativeCatalog && (
            <div className="egg-picker-toolbar">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => openNativeEggCatalog()}
              >
                <Download size={15} />
                Instal Egg dari Katalog
              </button>
            </div>
          )}
          {eggs.length === 0 && (
            <p className="muted">
              {hasNativeCatalog
                ? 'Belum ada egg. Tekan "Instal Egg dari Katalog" untuk mengambil egg dari Game, Aplikasi, Generic, atau Pelican.'
                : 'Belum ada egg. Impor egg Pterodactyl (JSON) terlebih dahulu di menu Egg.'}
            </p>
          )}
          <div className="egg-picker-grid">
            {eggs.map((egg) => {
              const active = egg.id === selectedEggId;
              return (
                <button
                  key={egg.id}
                  type="button"
                  className={`egg-option ${active ? 'active' : ''}`}
                  onClick={() => selectEgg(egg)}
                >
                  <EggIcon icon={egg.icon} size="md" />
                  <div className="egg-option-info">
                    <strong>{egg.name}</strong>
                    <span>
                      {egg.category} · {egg.version}
                    </span>
                  </div>
                  <span className="egg-option-check">{active && <Check size={14} />}</span>
                </button>
              );
            })}
          </div>

          {selectedEgg && (
            <div className="egg-preview">
              <div className="egg-preview-head">
                <EggIcon icon={selectedEgg.icon} size="lg" />
                <div>
                  <h3>{selectedEgg.name}</h3>
                  <p>{selectedEgg.description}</p>
                </div>
              </div>
              <div className="egg-preview-meta">
                <span className="code-chip">Runtime {runtimeLabel(selectedEgg.runtime)}</span>
                <span className="code-chip">{selectedEgg.variables.length} variabel</span>
                <span className="code-chip">{selectedEgg.files.length} file awal</span>
              </div>
              <div className="startup-preview">
                <span>Perintah startup</span>
                <code>{selectedEgg.startup}</code>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="create-form">
          {!runtimeReady && (
            <div className="alert alert-warning">
              <AlertTriangle size={17} />
              <span>
                {runtime?.error || 'Runtime lokal belum siap.'} Server belum bisa dibuat sebelum shell tersedia.
              </span>
            </div>
          )}
          {selectedEgg && missingTools.length > 0 && (
            <div className="alert alert-warning">
              <AlertTriangle size={17} />
              <span>
                Runtime {runtimeLabel(selectedEgg.runtime)} belum lengkap. Panel akan memasangnya
                otomatis saat instalasi, atau pasang manual di menu Pengaturan &gt; Runtime Lokal:{' '}
                {missingTools.map((tool) => tool.hint).filter((hint, index, all) => all.indexOf(hint) === index).join(' ; ')}
              </span>
            </div>
          )}
          {formError && (
            <div className="alert alert-danger" role="alert">
              <AlertTriangle size={17} />
              <span>{formError}</span>
            </div>
          )}

          <div className="create-grid">
            <div className="create-main">
              <div className="card">
                <h3 className="card-title">Identitas</h3>
                <label className="field">
                  <span className="field-label">Nama server</span>
                  <input
                    type="text"
                    className="input"
                    value={form.name}
                    onChange={(event) => update('name', event.target.value)}
                    placeholder="Contoh: Bot Discord"
                    maxLength={64}
                    autoFocus
                  />
                </label>
                <label className="field">
                  <span className="field-label">Deskripsi (opsional)</span>
                  <input
                    type="text"
                    className="input"
                    value={form.description}
                    onChange={(event) => update('description', event.target.value)}
                    placeholder="Catatan singkat tentang server ini"
                    maxLength={200}
                  />
                </label>
              </div>

              <div className="card">
                <h3 className="card-title">Runtime & Resource</h3>
                <div className="form-grid-2">
                  <label className="field">
                    <span className="field-label">Runtime</span>
                    <select
                      className="input"
                      value={form.image}
                      onChange={(event) => update('image', event.target.value)}
                    >
                      {selectedEgg?.dockerImages.map((item) => (
                        <option key={item.image} value={item.image}>
                          {item.label} — {item.image}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field-label">Port host</span>
                    <input
                      type="number"
                      className="input"
                      value={form.port}
                      onChange={(event) => update('port', event.target.value)}
                      placeholder="Otomatis (20000-29999)"
                      min={1024}
                      max={65535}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Memori (MB)</span>
                    <input
                      type="number"
                      className="input"
                      value={form.memoryMb}
                      onChange={(event) => update('memoryMb', event.target.value)}
                      min={64}
                      max={65536}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">CPU (core)</span>
                    <input
                      type="number"
                      className="input"
                      value={form.cpuLimit}
                      onChange={(event) => update('cpuLimit', event.target.value)}
                      min={0.1}
                      max={64}
                      step={0.1}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Kuota disk (MB)</span>
                    <input
                      type="number"
                      className="input"
                      value={form.diskMb}
                      onChange={(event) => update('diskMb', event.target.value)}
                      min={128}
                      max={1048576}
                    />
                  </label>
                </div>
              </div>

              <div className="card">
                <h3 className="card-title">Variabel Startup</h3>
                {variables.length === 0 ? (
                  <p className="muted">Egg ini tidak memiliki variabel startup.</p>
                ) : (
                  variables.map((variable) => {
                    const canEdit = isAdmin || variable.user_editable;
                    return (
                      <label className="field" key={variable.env_variable}>
                        <span className="field-label">
                          {variable.name}
                          <code className="env-chip">{variable.env_variable}</code>
                        </span>
                        <input
                          type="text"
                          className="input"
                          value={form.variables[variable.env_variable] ?? ''}
                          onChange={(event) => setVariable(variable.env_variable, event.target.value)}
                          disabled={!canEdit}
                        />
                        <span className="field-help">
                          {variable.description}
                          {!canEdit && ' (hanya admin yang dapat mengubah)'}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>

            <aside className="create-aside">
              <div className="summary-card">
                <div className="summary-head">
                  <EggIcon icon={selectedEgg?.icon} size="md" />
                  <div>
                    <strong>{selectedEgg?.name}</strong>
                    <span>{selectedEgg?.category}</span>
                  </div>
                </div>
                <dl className="summary-list">
                  <div>
                    <dt>Port host</dt>
                    <dd>{form.port.trim() ? form.port : 'Otomatis'}</dd>
                  </div>
                  <div>
                    <dt>Memori</dt>
                    <dd>{form.memoryMb || '0'} MB</dd>
                  </div>
                  <div>
                    <dt>CPU</dt>
                    <dd>{form.cpuLimit || '0'} core</dd>
                  </div>
                  <div>
                    <dt>Kuota disk</dt>
                    <dd>{form.diskMb || '0'} MB</dd>
                  </div>
                </dl>
                <div className="startup-preview">
                  <span>Startup</span>
                  <code>{selectedEgg?.startup}</code>
                </div>
                <p className="summary-note">
                  Setelah dibuat, panel menulis file awal, menjalankan instalasi, lalu menyalakan
                  server langsung di perangkat ini. Proses ini butuh koneksi internet saat pertama kali.
                </p>
              </div>
            </aside>
          </div>
        </div>
      )}
    </Modal>
  );
}
