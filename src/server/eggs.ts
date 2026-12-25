import fs from 'node:fs';
import path from 'node:path';
import type { Egg, EggFile, EggImageOption, EggRuntime, EggVariable } from '../shared/types';
import { nowIso, slugify } from './util';
import type { Store } from './store';

const PTERO_INSTALLER_IMAGES: Record<string, string> = {
  alpine: 'alpine:3.20',
  nodejs: 'node:22-bookworm',
  node: 'node:22-bookworm',
  python: 'python:3.12-bookworm',
  java: 'eclipse-temurin:21-jdk',
  debian: 'debian:bookworm-slim',
  ubuntu: 'ubuntu:24.04',
  dotnet: 'mcr.microsoft.com/dotnet/sdk:8.0',
  golang: 'golang:1.22-bookworm',
  go: 'golang:1.22-bookworm',
  ruby: 'ruby:3.3-bookworm',
  rust: 'rust:1.85-bookworm',
};

function guessIcon(name: string): string {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('next')) return 'next';
  if (lower.includes('node')) return 'node';
  if (lower.includes('python')) return 'python';
  if (lower.includes('java')) return 'java';
  if (lower.includes('ubuntu')) return 'ubuntu';
  return 'box';
}

function mapInstallerImage(container: string, script: string): string {
  const key = String(container || '').toLowerCase().trim();
  if (!key) return /apk add/i.test(script) ? 'alpine:3.20' : 'debian:bookworm-slim';
  if (key.includes('/') || key.includes(':')) return key;
  if (PTERO_INSTALLER_IMAGES[key]) return PTERO_INSTALLER_IMAGES[key];
  if (/apk add/i.test(script)) return 'alpine:3.20';
  return 'debian:bookworm-slim';
}

const RUNTIMES: EggRuntime[] = ['node', 'python', 'java', 'shell'];

function inferRuntime(explicit: unknown, haystack: string): EggRuntime {
  const value = String(explicit || '').toLowerCase().trim();
  if ((RUNTIMES as string[]).includes(value)) return value as EggRuntime;
  const text = haystack.toLowerCase();
  if (/\bpython[0-9.]*\b|\bpip[0-9.]*\b|requirements\.txt/.test(text)) return 'python';
  if (/\bjava\b|\bjavac\b|temurin|openjdk|jdk|jre/.test(text)) return 'java';
  if (/\bnode(js)?\b|\bnpm\b|\bnext\b/.test(text)) return 'node';
  return 'shell';
}

function asString(value: unknown, fallback = ''): string {
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string' ? value : String(value);
}

function normalizeVariables(raw: unknown): EggVariable[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: EggVariable[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const env = asString(item?.env_variable).trim().toUpperCase();
    if (!env || seen.has(env)) continue;
    seen.add(env);
    list.push({
      name: asString(item?.name, env),
      description: asString(item?.description),
      env_variable: env,
      default_value: asString(item?.default_value),
      user_viewable: item?.user_viewable === undefined ? true : Boolean(item.user_viewable),
      user_editable: item?.user_editable === undefined ? true : Boolean(item.user_editable),
      rules: asString(item?.rules, 'string'),
    });
  }
  return list;
}

function normalizeFiles(raw: unknown): EggFile[] {
  if (!Array.isArray(raw)) return [];
  const files: EggFile[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const filePath = asString(item?.path).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!filePath) continue;
    files.push({ path: filePath, content: asString(item?.content) });
  }
  return files;
}

/**
 * Accepts the Xeltrha egg format and also raw Pterodactyl egg exports.
 * Pterodactyl nests, mounts and start configurations are ignored.
 */
export function normalizeEgg(raw: unknown): Egg {
  if (!raw || typeof raw !== 'object') throw new Error('Egg harus berupa objek JSON.');
  const input = raw as Record<string, any>;
  const name = asString(input.name || input.meta?.name).trim();
  if (!name) throw new Error('Egg tidak memiliki nama.');

  const explicitId = asString(input.id || input.meta?.slug).trim();
  const id = slugify(explicitId || name);
  if (!id) throw new Error('Egg tidak memiliki ID yang valid.');

  const dockerImages: EggImageOption[] = [];
  const rawImages = input.dockerImages || input.runtimeImages || input.images;
  if (Array.isArray(rawImages)) {
    for (const item of rawImages as Array<Record<string, unknown>>) {
      const image = asString(item?.image || item?.id || item?.label).trim();
      if (image) dockerImages.push({ label: asString(item?.label, image), image });
    }
  } else if (input.docker_images && typeof input.docker_images === 'object') {
    for (const [label, image] of Object.entries(input.docker_images as Record<string, unknown>)) {
      const value = asString(image).trim();
      if (value) dockerImages.push({ label, image: value });
    }
  }

  const variables = normalizeVariables(input.variables);
  const startup = asString(input.startup).trim();
  if (!startup) throw new Error('Egg harus memiliki perintah startup.');

  let installImage = '';
  let installScript = '';
  if (input.install && typeof input.install === 'object') {
    installImage = asString(input.install.image).trim();
    installScript = asString(input.install.script);
  } else if (input.scripts?.installation && typeof input.scripts.installation === 'object') {
    installScript = asString(input.scripts.installation.script);
    installImage = mapInstallerImage(asString(input.scripts.installation.container), installScript);
  }
  const runtime = inferRuntime(
    input.runtime || input.tool,
    [startup, dockerImages.map((item) => `${item.label} ${item.image}`).join(' '), installImage, installScript]
      .join(' '),
  );
  if (dockerImages.length === 0) {
    dockerImages.push({ label: `${runtime} lokal`, image: `native-${runtime}` });
  }
  if (!installImage) installImage = dockerImages[0].image;
  if (!installScript.trim()) installScript = "echo 'Tidak ada skrip instalasi.'";

  let files = normalizeFiles(input.files);
  if (files.length === 0 && input.config?.files && typeof input.config.files === 'object') {
    files = Object.entries(input.config.files as Record<string, unknown>).map(([filePath, content]) => ({
      path: filePath,
      content: asString(content),
    }));
  }

  const meta = input.meta && typeof input.meta === 'object' ? input.meta : {};
  return {
    id,
    name,
    category: asString(input.category || meta.category, 'Imported').trim() || 'Imported',
    description: asString(input.description, 'Egg yang diimpor ke Xeltrha Panel.'),
    icon: slugify(asString(input.icon, '')) || guessIcon(name),
    author: asString(input.author || meta.author, 'Tidak diketahui'),
    version: asString(input.version || meta.version, '1.0.0'),
    runtime,
    dockerImages,
    startup,
    variables,
    install: { image: installImage, script: installScript },
    files,
    builtin: Boolean(input.builtin),
    createdAt: asString(input.createdAt) || nowIso(),
    updatedAt: nowIso(),
  };
}

function candidateEggDirs(): string[] {
  const dirs: string[] = [];
  if (process.env.XELTRHA_EGGS_DIR) dirs.push(process.env.XELTRHA_EGGS_DIR);
  // src/server and dist-server/server are both two levels below the project root.
  dirs.push(path.resolve(__dirname, '../../eggs'));
  dirs.push(path.join(process.cwd(), 'eggs'));
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) dirs.push(path.join(resourcesPath, 'eggs'));
  return [...new Set(dirs)];
}

export function loadBuiltinEggs(store: Store, log: (message: string) => void = () => {}): void {
  const dir = candidateEggDirs().find((candidate) => {
    try {
      return fs.existsSync(candidate) && fs.statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  });
  if (!dir) {
    log('Folder eggs bawaan tidak ditemukan; memakai egg yang tersimpan di database.');
    return;
  }

  const files = fs
    .readdirSync(dir)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort();

  for (const fileName of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, fileName), 'utf8'));
      const egg = normalizeEgg(raw);
      egg.builtin = true;
      const existingIndex = store.data.eggs.findIndex((item) => item.id === egg.id);
      if (existingIndex >= 0) {
        const old = store.data.eggs[existingIndex];
        egg.createdAt = old.createdAt || egg.createdAt;
        egg.builtin = old.builtin === false ? false : true;
        store.data.eggs[existingIndex] = egg;
      } else {
        store.data.eggs.push(egg);
      }
    } catch (error) {
      log(`Egg ${fileName} dilewati: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  store.save();
}

export function importEgg(store: Store, raw: unknown): Egg {
  const egg = normalizeEgg(raw);
  egg.builtin = false;
  egg.createdAt = nowIso();
  egg.updatedAt = nowIso();

  let finalId = egg.id;
  let counter = 2;
  while (store.findEgg(finalId)) {
    finalId = `${egg.id}-${counter}`;
    counter += 1;
  }
  egg.id = finalId;
  store.data.eggs.push(egg);
  store.save();
  return egg;
}
