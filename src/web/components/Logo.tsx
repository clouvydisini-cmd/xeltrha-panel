import { useId } from 'react';

export function LogoMark({ size = 36 }: { size?: number }) {
  const gradientId = `xeltrha-x-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="logo-mark"
    >
      <defs>
        <linearGradient id={gradientId} x1="10" y1="8" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--violet)" />
        </linearGradient>
      </defs>
      <rect x="1.5" y="1.5" width="61" height="61" rx="17" fill="var(--panel-3)" stroke="var(--border-strong)" strokeWidth="3" />
      <path
        d="M19 18.5L45 45.5"
        stroke={`url(#${gradientId})`}
        strokeWidth="8"
        strokeLinecap="round"
      />
      <path d="M45 18.5L32 31.5" stroke="var(--text-bright)" strokeWidth="8" strokeLinecap="round" />
      <path d="M19 45.5L27 37.5" stroke="var(--text-bright)" strokeWidth="8" strokeLinecap="round" />
    </svg>
  );
}

export function LogoWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="logo-wordmark">
      <span className="logo-wordmark-main">Xeltrha</span>
      {!compact && <span className="logo-wordmark-sub">Panel</span>}
    </div>
  );
}
