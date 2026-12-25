import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Loader2,
  Pencil,
  Plus,
  Shield,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { SafeUser } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { useToast } from '../components/Toast';
import { formatDate, roleLabel, timeAgo } from '../lib';

interface UserForm {
  username: string;
  email: string;
  password: string;
  role: 'admin' | 'user';
}

const EMPTY_FORM: UserForm = { username: '', email: '', password: '', role: 'user' };

export default function Users() {
  const { user: currentUser } = useAuth();
  const toast = useToast();
  const [users, setUsers] = useState<SafeUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editing, setEditing] = useState<SafeUser | null>(null);
  const [form, setForm] = useState<UserForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SafeUser | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await api<SafeUser[]>('/api/users');
      setUsers(list);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal memuat pengguna.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = (): void => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setModalMode('create');
  };

  const openEdit = (target: SafeUser): void => {
    setEditing(target);
    setForm({ username: target.username, email: target.email, password: '', role: target.role });
    setFormError('');
    setModalMode('edit');
  };

  const closeModal = (): void => {
    if (!saving) setModalMode(null);
  };

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (saving) return;
    setFormError('');
    if (modalMode === 'create') {
      if (!form.username.trim() || !form.email.trim() || !form.password) {
        setFormError('Username, email, dan password wajib diisi.');
        return;
      }
      if (form.password.length < 8) {
        setFormError('Password minimal 8 karakter.');
        return;
      }
    }
    setSaving(true);
    try {
      if (modalMode === 'create') {
        const created = await api<SafeUser>('/api/users', {
          method: 'POST',
          body: {
            username: form.username.trim(),
            email: form.email.trim(),
            password: form.password,
            role: form.role,
          },
        });
        toast.push(`Pengguna "${created.username}" dibuat.`, 'success');
      } else if (editing) {
        await api<SafeUser>(`/api/users/${editing.id}`, {
          method: 'PATCH',
          body: {
            role: form.role,
            ...(form.password ? { password: form.password } : {}),
          },
        });
        toast.push(`Pengguna "${editing.username}" diperbarui.`, 'success');
      }
      setModalMode(null);
      await load();
    } catch (caught) {
      setFormError(errorMessage(caught, 'Gagal menyimpan pengguna.'));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async (): Promise<void> => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const result = await api<{ ok: boolean; movedServers: number }>(`/api/users/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      toast.push(
        result.movedServers > 0
          ? `Pengguna dihapus. ${result.movedServers} server dialihkan ke akun Anda.`
          : 'Pengguna dihapus.',
        'success',
      );
      setDeleteTarget(null);
      await load();
    } catch (caught) {
      toast.push(errorMessage(caught, 'Gagal menghapus pengguna.'), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Pengguna</h1>
          <p>Kelola akun yang dapat masuk ke panel dan mengelola server mereka sendiri.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreate}>
          <Plus size={17} />
          Tambah Pengguna
        </button>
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

      <div className="card card-flush">
        {loading ? (
          <div className="page-loader">
            <Loader2 size={24} className="spin" />
            <span>Memuat pengguna...</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Pengguna</th>
                  <th>Role</th>
                  <th>Dibuat</th>
                  <th>Terakhir masuk</th>
                  <th className="th-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {users.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="user-cell">
                        <div className={`avatar avatar-sm ${item.role === 'admin' ? 'avatar-admin' : ''}`}>
                          {item.username.slice(0, 1).toUpperCase()}
                        </div>
                        <div>
                          <strong>
                            {item.username}
                            {item.id === currentUser.id && <span className="you-tag">Anda</span>}
                          </strong>
                          <span>{item.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${item.role === 'admin' ? 'pill-teal' : 'pill-muted'}`}>
                        {item.role === 'admin' ? <Shield size={12} /> : <UserRound size={12} />}
                        {roleLabel(item.role)}
                      </span>
                    </td>
                    <td>{formatDate(item.createdAt, false)}</td>
                    <td title={item.lastLoginAt ? formatDate(item.lastLoginAt) : undefined}>
                      {item.lastLoginAt ? timeAgo(item.lastLoginAt) : <span className="muted">Belum pernah</span>}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          onClick={() => openEdit(item)}
                          title="Edit pengguna"
                          aria-label={`Edit ${item.username}`}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          onClick={() => setDeleteTarget(item)}
                          disabled={item.id === currentUser.id}
                          title={
                            item.id === currentUser.id
                              ? 'Tidak dapat menghapus akun sendiri'
                              : 'Hapus pengguna'
                          }
                          aria-label={`Hapus ${item.username}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={modalMode !== null}
        title={modalMode === 'create' ? 'Tambah Pengguna' : `Edit ${editing?.username || 'Pengguna'}`}
        subtitle={
          modalMode === 'create'
            ? 'Pengguna dapat membuat dan mengelola server miliknya sendiri.'
            : 'Ubah role atau atur ulang kata sandi pengguna.'
        }
        onClose={closeModal}
        size="md"
        closeDisabled={saving}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={closeModal} disabled={saving}>
              Batal
            </button>
            <button type="submit" form="user-form" className="btn btn-primary" disabled={saving}>
              {saving && <Loader2 size={16} className="spin" />}
              {saving ? 'Menyimpan...' : modalMode === 'create' ? 'Buat Pengguna' : 'Simpan Perubahan'}
            </button>
          </>
        }
      >
        <form id="user-form" className="stack-md" onSubmit={submit}>
          {formError && (
            <div className="alert alert-danger" role="alert">
              <AlertTriangle size={17} />
              <span>{formError}</span>
            </div>
          )}
          <label className="field">
            <span className="field-label">Username</span>
            <input
              type="text"
              className="input"
              value={form.username}
              onChange={(event) => setForm((previous) => ({ ...previous, username: event.target.value }))}
              placeholder="contoh: budi"
              disabled={modalMode === 'edit'}
              autoComplete="off"
              autoFocus={modalMode === 'create'}
            />
            {modalMode === 'create' && (
              <span className="field-help">3-32 karakter: huruf, angka, titik, garis bawah, atau tanda hubung.</span>
            )}
          </label>
          <label className="field">
            <span className="field-label">Email</span>
            <input
              type="email"
              className="input"
              value={form.email}
              onChange={(event) => setForm((previous) => ({ ...previous, email: event.target.value }))}
              placeholder="nama@contoh.com"
              disabled={modalMode === 'edit'}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span className="field-label">{modalMode === 'create' ? 'Password' : 'Password baru (opsional)'}</span>
            <input
              type="password"
              className="input"
              value={form.password}
              onChange={(event) => setForm((previous) => ({ ...previous, password: event.target.value }))}
              placeholder={modalMode === 'create' ? 'Minimal 8 karakter' : 'Kosongkan jika tidak diubah'}
              autoComplete="new-password"
            />
          </label>
          <label className="field">
            <span className="field-label">Role</span>
            <select
              className="input"
              value={form.role}
              onChange={(event) =>
                setForm((previous) => ({ ...previous, role: event.target.value as 'admin' | 'user' }))
              }
            >
              <option value="user">Pengguna — kelola server sendiri</option>
              <option value="admin">Administrator — kelola semua server, egg, dan pengguna</option>
            </select>
          </label>
          {modalMode === 'edit' && editing?.id === currentUser.id && form.role !== 'admin' && (
            <div className="alert alert-warning">
              <AlertTriangle size={17} />
              <span>Anda sedang menurunkan role akun sendiri. Pastikan masih ada admin lain.</span>
            </div>
          )}
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus pengguna?"
        message={`Akun "${deleteTarget?.username || ''}" akan dihapus. Server milik pengguna ini akan dialihkan ke akun Anda agar tidak hilang.`}
        confirmLabel="Hapus Pengguna"
        tone="danger"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}
