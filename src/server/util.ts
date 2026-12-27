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
  let out = String(template || '');
  // {{VAR}} style (Pterodactyl template)
  out = out.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
  // ${VAR} style (shell), only when the variable is known
  out = out.replace(/\$\{\s*([A-Za-z0-9_]+)\s*\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match;
  });
  return out;
}

/**
 * Resolve a template for shell scripts (startup/install).
 *
 * Pterodactyl passes the startup command to the container as an environment
 * variable and lets the shell expand `{{VAR}}` (converted to `${VAR}`) at
 * runtime. Expanding variables eagerly here breaks shell conditionals such as
 * `[[ ! -z ${NODE_PACKAGES} ]]` when the value is empty, so we instead convert
 * `{{VAR}}` to `${VAR}` and leave `${VAR}` untouched.
 */
export function resolveShellTemplate(template: string, vars: Record<string, string>): string {
  let out = String(template || '');
  out = out.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (match, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? `\${${key}}` : match;
  });
  return out;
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
