import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import type { FileEntry } from '../shared/types';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const INTERNAL_DIR = '.xeltrha-home';
const MAX_EDITOR_BYTES = 2 * 1024 * 1024;
const MAX_EXTRACT_ENTRIES = 5000;
const MAX_EXTRACT_BYTES = 500 * 1024 * 1024;

function toPosix(value: string): string {
  return value.replace(/\\/g, '/');
}

export function cleanRel(value: unknown): string {
  let rel = toPosix(String(value ?? '')).replace(/^\/+/, '');
  rel = rel.replace(/\/+$/g, '');
  if (rel.includes('\0')) throw new HttpError(400, 'Path tidak valid.');
  return rel;
}

/** Resolve a relative path inside root and stop it from escaping. */
export function resolveInside(root: string, rel: string): string {
  if (String(rel).includes('\0')) throw new HttpError(400, 'Path tidak valid.');
  const base = path.resolve(root);
  const abs = path.resolve(base, toPosix(String(rel ?? '')).replace(/^\/+/, ''));
  if (abs !== base && !abs.startsWith(base + path.sep)) {
    throw new HttpError(400, 'Path keluar dari folder server.');
  }
  return abs;
}

function assertNotInternal(rel: string): void {
  const first = cleanRel(rel).split('/')[0];
  if (first === INTERNAL_DIR) throw new HttpError(403, 'Folder internal panel tidak dapat diakses.');
}

function isInternalAbsolute(abs: string): boolean {
  return toPosix(abs).split('/').includes(INTERNAL_DIR);
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export class FileService {
  readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
  }

  volumeDir(serverId: string): string {
    return path.join(this.dataDir, 'volumes', serverId);
  }

  ensureVolume(serverId: string): string {
    const dir = this.volumeDir(serverId);
    fs.mkdirSync(dir, { recursive: true });
    // Pastikan npm tidak memblokir install script dependensi egg (Baileys/protobufjs, dll.).
    try {
      fs.writeFileSync(
        path.join(dir, '.npmrc'),
        'dangerously-allow-all-scripts=true\nallow-git=all\nallow-remote=all\n',
        'utf8',
      );
    } catch {
      // ignore; env var / shell wrapper tetap mencoba
    }
    return dir;
  }

  private realRoot(serverId: string): string {
    return fs.realpathSync(this.ensureVolume(serverId));
  }

  /**
   * Resolve a user supplied relative path. Existing parents are resolved with
   * realpath so a symlink cannot be used to escape the server volume.
   */
  resolve(serverId: string, relInput: unknown): { abs: string; rel: string; root: string } {
    const relClean = cleanRel(relInput);
    assertNotInternal(relClean);
    const root = this.realRoot(serverId);
    const abs = resolveInside(root, relClean);

    let probe = abs;
    const rest: string[] = [];
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe);
      if (parent === probe) break;
      rest.unshift(path.basename(probe));
      probe = parent;
    }
    const realProbe = fs.realpathSync(probe);
    if (realProbe !== root && !realProbe.startsWith(root + path.sep)) {
      throw new HttpError(400, 'Path keluar dari folder server.');
    }
    const finalAbs = path.join(realProbe, ...rest);
    const rel = toPosix(path.relative(root, finalAbs));
    return { abs: finalAbs, rel, root };
  }

  list(serverId: string, relInput: unknown): FileEntry[] {
    const target = this.resolve(serverId, relInput);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target.abs);
    } catch {
      throw new HttpError(404, 'Folder tidak ditemukan.');
    }
    if (!stat.isDirectory()) throw new HttpError(400, 'Path bukan folder.');

    const entries: FileEntry[] = [];
    for (const dirent of fs.readdirSync(target.abs, { withFileTypes: true })) {
      if (dirent.isSymbolicLink()) continue;
      const entryRel = target.rel ? `${target.rel}/${dirent.name}` : dirent.name;
      if (entryRel === INTERNAL_DIR) continue;
      let entryStat: fs.Stats;
      try {
        entryStat = fs.lstatSync(path.join(target.abs, dirent.name));
      } catch {
        continue;
      }
      const type: 'file' | 'directory' = entryStat.isDirectory() ? 'directory' : 'file';
      if (!entryStat.isDirectory() && !entryStat.isFile()) continue;
      entries.push({
        name: dirent.name,
        path: entryRel,
        type,
        size: type === 'file' ? entryStat.size : 0,
        modifiedAt: entryStat.mtime.toISOString(),
      });
    }
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      return a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
    });
    return entries;
  }

  readText(serverId: string, relInput: unknown): { path: string; content: string; size: number } {
    const target = this.resolve(serverId, relInput);
    if (!target.rel) throw new HttpError(400, 'Path file tidak valid.');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target.abs);
    } catch {
      throw new HttpError(404, 'File tidak ditemukan.');
    }
    if (!stat.isFile()) throw new HttpError(400, 'Path bukan file.');
    if (stat.size > MAX_EDITOR_BYTES) {
      throw new HttpError(413, 'File terlalu besar untuk dibuka di editor (maksimal 2 MB).');
    }
    const buffer = fs.readFileSync(target.abs);
    if (buffer.subarray(0, 8192).includes(0)) {
      throw new HttpError(415, 'File biner tidak dapat dibuka di editor teks.');
    }
    return { path: target.rel, content: buffer.toString('utf8'), size: stat.size };
  }

  writeText(serverId: string, relInput: unknown, content: unknown): { path: string; size: number } {
    const target = this.resolve(serverId, relInput);
    if (!target.rel) throw new HttpError(400, 'Path file tidak valid.');
    const text = String(content ?? '');
    if (Buffer.byteLength(text, 'utf8') > MAX_EDITOR_BYTES) {
      throw new HttpError(413, 'Isi file terlalu besar (maksimal 2 MB).');
    }
    fs.mkdirSync(path.dirname(target.abs), { recursive: true });
    fs.writeFileSync(target.abs, text, 'utf8');
    return { path: target.rel, size: Buffer.byteLength(text, 'utf8') };
  }

  writeInitialFile(serverId: string, rel: string, content: string): void {
    const root = this.realRoot(serverId);
    const abs = resolveInside(root, cleanRel(rel));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }

  mkdir(serverId: string, relInput: unknown): { path: string } {
    const target = this.resolve(serverId, relInput);
    if (!target.rel) throw new HttpError(400, 'Nama folder tidak valid.');
    if (fs.existsSync(target.abs)) throw new HttpError(409, 'Folder atau file sudah ada.');
    fs.mkdirSync(target.abs, { recursive: true });
    return { path: target.rel };
  }

  remove(serverId: string, relInput: unknown): void {
    const rel = cleanRel(relInput);
    if (!rel) throw new HttpError(400, 'Folder utama server tidak dapat dihapus.');
    const target = this.resolve(serverId, rel);
    if (!fs.existsSync(target.abs)) throw new HttpError(404, 'File atau folder tidak ditemukan.');
    fs.rmSync(target.abs, { recursive: true, force: true });
  }

  removeMany(serverId: string, relInputs: unknown): string[] {
    if (!Array.isArray(relInputs) || relInputs.length === 0) {
      throw new HttpError(400, 'Pilih minimal satu file atau folder untuk dihapus.');
    }
    const removed: string[] = [];
    for (const item of relInputs) {
      const rel = cleanRel(item);
      if (!rel) continue;
      const target = this.resolve(serverId, rel);
      if (!fs.existsSync(target.abs)) continue;
      fs.rmSync(target.abs, { recursive: true, force: true });
      removed.push(target.rel);
    }
    if (removed.length === 0) throw new HttpError(400, 'Tidak ada item yang dapat dihapus.');
    return removed;
  }

  /** Hapus semua isi sebuah folder (default: folder utama server), folder itu sendiri tetap ada. */
  clearFolder(serverId: string, relInput: unknown): { folder: string; deleted: number; items: string[] } {
    const target = this.resolve(serverId, relInput);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target.abs);
    } catch {
      throw new HttpError(404, 'Folder tidak ditemukan.');
    }
    if (!stat.isDirectory()) throw new HttpError(400, 'Path bukan folder.');
    const removed: string[] = [];
    for (const dirent of fs.readdirSync(target.abs, { withFileTypes: true })) {
      if (dirent.name === INTERNAL_DIR) continue;
      const abs = path.join(target.abs, dirent.name);
      fs.rmSync(abs, { recursive: true, force: true });
      removed.push(target.rel ? `${target.rel}/${dirent.name}` : dirent.name);
    }
    return { folder: target.rel, deleted: removed.length, items: removed };
  }

  rename(serverId: string, fromInput: unknown, toInput: unknown): { from: string; to: string } {
    const from = this.resolve(serverId, fromInput);
    if (!from.rel) throw new HttpError(400, 'Folder utama server tidak dapat dipindahkan.');
    const toRel = cleanRel(toInput);
    if (!toRel) throw new HttpError(400, 'Tujuan tidak valid.');
    const to = this.resolve(serverId, toRel);
    if (!fs.existsSync(from.abs)) throw new HttpError(404, 'File atau folder tidak ditemukan.');
    if (fs.existsSync(to.abs)) throw new HttpError(409, 'Tujuan sudah ada.');
    fs.mkdirSync(path.dirname(to.abs), { recursive: true });
    fs.renameSync(from.abs, to.abs);
    return { from: from.rel, to: to.rel };
  }

  saveUpload(serverId: string, dirInput: unknown, fileName: string, buffer: Buffer): { path: string; size: number } {
    const safeName = path.basename(toPosix(fileName)).replace(/[\0]/g, '').trim();
    if (!safeName || safeName === '.' || safeName === '..') {
      throw new HttpError(400, 'Nama file tidak valid.');
    }
    const dir = this.resolve(serverId, dirInput);
    if (dir.rel.split('/')[0] === INTERNAL_DIR) throw new HttpError(403, 'Folder internal panel tidak dapat diakses.');
    const targetRel = dir.rel ? `${dir.rel}/${safeName}` : safeName;
    const target = this.resolve(serverId, targetRel);
    fs.mkdirSync(path.dirname(target.abs), { recursive: true });
    fs.writeFileSync(target.abs, buffer);
    return { path: target.rel, size: buffer.length };
  }

  compress(serverId: string, relPathsInput: unknown, targetInput: unknown): { target: string; size: number } {
    if (!Array.isArray(relPathsInput) || relPathsInput.length === 0) {
      throw new HttpError(400, 'Pilih minimal satu file atau folder.');
    }
    const root = this.realRoot(serverId);
    let targetRel = cleanRel(targetInput).replace(/^\/+/, '');
    if (!targetRel) throw new HttpError(400, 'Nama arsip tidak valid.');
    if (!targetRel.toLowerCase().endsWith('.zip')) targetRel += '.zip';
    assertNotInternal(targetRel);
    const target = this.resolve(serverId, targetRel);

    const zip = new AdmZip();
    const dirs = new Set<string>();
    for (const item of relPathsInput) {
      const rel = cleanRel(item);
      if (!rel) throw new HttpError(400, 'Folder utama server tidak dapat dikompres.');
      assertNotInternal(rel);
      const source = this.resolve(serverId, rel);
      if (!fs.existsSync(source.abs)) throw new HttpError(404, `Path tidak ditemukan: ${rel}`);
      const stat = fs.statSync(source.abs);
      if (stat.isDirectory()) {
        if (dirs.has(source.rel)) continue;
        dirs.add(source.rel);
        zip.addLocalFolder(source.abs, source.rel, (fileName) => !isInternalAbsolute(path.relative(root, fileName)));
      } else if (stat.isFile()) {
        zip.addLocalFile(source.abs, path.posix.dirname(source.rel) === '.' ? '' : path.posix.dirname(source.rel));
      }
    }

    const tmp = path.join(os.tmpdir(), `xeltrha-${crypto.randomUUID()}.zip`);
    try {
      zip.writeZip(tmp);
      const size = fs.statSync(tmp).size;
      fs.mkdirSync(path.dirname(target.abs), { recursive: true });
      fs.copyFileSync(tmp, target.abs);
      return { target: target.rel, size };
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  private extractZip(zipFile: string, rawTargetDir: string): { entries: number; bytes: number } {
    let zip: AdmZip;
    try {
      zip = new AdmZip(zipFile);
    } catch {
      throw new HttpError(400, 'Arsip ZIP tidak valid.');
    }
    const entries = zip.getEntries();
    if (entries.length > MAX_EXTRACT_ENTRIES) throw new HttpError(400, 'Arsip memiliki terlalu banyak file.');
    const targetRoot = fs.realpathSync(fs.mkdirSync(rawTargetDir, { recursive: true }) || rawTargetDir);
    let bytes = 0;
    let count = 0;

    for (const entry of entries) {
      const rawName = toPosix(entry.entryName || '');
      if (!rawName) continue;
      const parts = rawName.split('/').filter(Boolean);
      if (rawName.startsWith('/') || rawName.includes('\0') || parts.includes('..') || parts.includes(INTERNAL_DIR)) {
        throw new HttpError(400, `Entri arsip tidak aman: ${rawName}`);
      }
      const abs = resolveInside(targetRoot, parts.join('/'));
      if (entry.isDirectory) {
        fs.mkdirSync(abs, { recursive: true });
        continue;
      }
      const data = entry.getData();
      bytes += data.length;
      if (bytes > MAX_EXTRACT_BYTES) throw new HttpError(413, 'Isi arsip terlalu besar (maksimal 500 MB).');
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, data);
      count += 1;
    }
    return { entries: count, bytes };
  }

  extract(serverId: string, zipRelInput: unknown, destRelInput?: unknown): { entries: number; path: string } {
    const zip = this.resolve(serverId, zipRelInput);
    if (!zip.rel) throw new HttpError(400, 'Pilih file ZIP.');
    if (!zip.rel.toLowerCase().endsWith('.zip')) throw new HttpError(400, 'Hanya arsip .zip yang dapat diekstrak.');
    if (!fs.existsSync(zip.abs) || !fs.statSync(zip.abs).isFile()) throw new HttpError(404, 'Arsip tidak ditemukan.');
    let destRel = destRelInput === undefined ? path.posix.dirname(zip.rel) : cleanRel(destRelInput);
    if (destRel === '.') destRel = '';
    const dest = this.resolve(serverId, destRel);
    const result = this.extractZip(zip.abs, dest.abs);
    return { entries: result.entries, path: dest.rel };
  }

  getDownload(serverId: string, relInput: unknown): { abs: string; name: string; size: number } {
    const target = this.resolve(serverId, relInput);
    if (!target.rel) throw new HttpError(400, 'Path file tidak valid.');
    let stat: fs.Stats;
    try {
      stat = fs.statSync(target.abs);
    } catch {
      throw new HttpError(404, 'File tidak ditemukan.');
    }
    if (!stat.isFile()) throw new HttpError(400, 'Hanya file yang dapat diunduh.');
    return { abs: target.abs, name: path.basename(target.abs), size: stat.size };
  }

  dirSize(serverId: string): number {
    const root = this.volumeDir(serverId);
    if (!fs.existsSync(root)) return 0;
    let total = 0;
    const walk = (dir: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(abs);
        else if (entry.isFile()) {
          try {
            total += fs.statSync(abs).size;
          } catch {
            // File may disappear while walking; ignore it.
          }
        }
      }
    };
    walk(root);
    return total;
  }

  createBackupArchive(serverId: string, destFile: string, exclude?: string[]): { size: number; file: string } {
    const root = this.realRoot(serverId);
    const excluded = new Set((exclude || []).map((name) => cleanRel(name)));
    const zip = new AdmZip();
    zip.addLocalFolder(root, '', (fileName) => {
      const rel = toPosix(path.relative(root, fileName));
      if (isInternalAbsolute(rel)) return false;
      if (excluded.has(rel)) return false;
      return true;
    });
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    zip.writeZip(destFile);
    return { size: fs.statSync(destFile).size, file: destFile };
  }

  restoreBackupArchive(serverId: string, zipFile: string): { entries: number } {
    const volume = this.ensureVolume(serverId);
    fs.rmSync(volume, { recursive: true, force: true });
    fs.mkdirSync(volume, { recursive: true });
    const result = this.extractZip(zipFile, volume);
    fs.mkdirSync(path.join(volume, INTERNAL_DIR), { recursive: true });
    return { entries: result.entries };
  }

  deleteVolume(serverId: string): void {
    fs.rmSync(this.volumeDir(serverId), { recursive: true, force: true });
  }
}

/** Small helper used by the route layer to quote shell arguments if needed. */
export { shellQuote };
