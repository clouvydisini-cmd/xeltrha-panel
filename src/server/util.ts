import { nowIso } from './store';

export function slugify(value: string): string {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Replace {{VARIABLE}} placeholders with server variable values. */
export function resolveTemplate(template: string, vars: Record<string, string>): string {
  return String(template || '').replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
}

export function shellForImage(image: string): string {
  return /alpine/i.test(image) ? '/bin/sh' : '/bin/bash';
}

export function isAlpine(image: string): boolean {
  return /alpine/i.test(image);
}

export function safeMessage(error: unknown, fallback = 'Terjadi kesalahan.'): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return fallback;
}

export { nowIso };
