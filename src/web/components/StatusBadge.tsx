import { Loader2, TriangleAlert } from 'lucide-react';
import type { ServerState } from '../../shared/types';
import { STATE_META } from '../lib';

export function StatusBadge({ state }: { state: ServerState }) {
  const meta = STATE_META[state] || STATE_META.unknown;
  return (
    <span className={`status-badge ${meta.className}`}>
      {state === 'installing' ? (
        <Loader2 size={12} className="spin" />
      ) : state === 'install_failed' ? (
        <TriangleAlert size={12} />
      ) : (
        <span className="status-dot" />
      )}
      {meta.label}
    </span>
  );
}
