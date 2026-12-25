import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, History, Loader2, RefreshCw, Search } from 'lucide-react';
import type { ActivityRecord } from '../../shared/types';
import { api, errorMessage } from '../api';
import { useAuth } from '../App';
import { activityLabel, activityTone, formatDate, timeAgo } from '../lib';

export default function Activity() {
  const { user } = useAuth();
  const [records, setRecords] = useState<ActivityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await api<ActivityRecord[]>('/api/activity?limit=300');
      setRecords(list);
      setError('');
    } catch (caught) {
      setError(errorMessage(caught, 'Gagal memuat aktivitas.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return records;
    return records.filter((record) => {
      const haystack = [
        record.username,
        activityLabel(record.action),
        record.action,
        record.target || '',
        record.meta || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [records, search]);

  return (
    <div className="stack-lg">
      <div className="page-head">
        <div>
          <h1>Aktivitas</h1>
          <p>
            {user.role === 'admin'
              ? 'Catatan aksi semua pengguna di panel ini.'
              : 'Catatan aksi yang Anda lakukan di panel ini.'}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setRefreshing(true);
            void load();
          }}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? 'spin' : ''} />
          Muat Ulang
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

      <div className="toolbar">
        <div className="search-box">
          <Search size={17} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cari pengguna, aksi, server, atau detail..."
            aria-label="Cari aktivitas"
          />
        </div>
        <span className="muted small">{filtered.length} catatan</span>
      </div>

      <div className="card card-flush">
        {loading ? (
          <div className="page-loader">
            <Loader2 size={24} className="spin" />
            <span>Memuat aktivitas...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <History size={26} />
            </div>
            <h3>Tidak ada aktivitas</h3>
            <p>{search ? 'Tidak ada catatan yang cocok dengan pencarian.' : 'Aksi Anda akan muncul di sini.'}</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Pengguna</th>
                  <th>Aksi</th>
                  <th>Target</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((record) => (
                  <tr key={record.id}>
                    <td className="nowrap" title={formatDate(record.createdAt)}>
                      {timeAgo(record.createdAt)}
                    </td>
                    <td>{record.username}</td>
                    <td>
                      <span className={`activity-badge tone-${activityTone(record.action)}`}>
                        {activityLabel(record.action)}
                      </span>
                    </td>
                    <td>{record.target || <span className="muted">-</span>}</td>
                    <td className="td-wrap">
                      {record.meta || <span className="muted">-</span>}
                      {record.ip && <span className="ip-tag">{record.ip}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
