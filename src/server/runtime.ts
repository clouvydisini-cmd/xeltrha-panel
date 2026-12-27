import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import type { Server as SocketServer } from 'socket.io';
import type {
  Egg,
  EggRuntime,
  LogPayload,
  RuntimeStatus,
  RuntimeTool,
  RuntimeToolId,
  ServerRecord,
  ServerState,
  ServerStats,
} from '../shared/types';
import { Store, nowIso } from './store';
import { FileService, HttpError } from './files';
import { resolveShellTemplate, resolveTemplate, safeMessage } from './util';

export const RUNTIME_REQUIREMENTS: Record<EggRuntime, RuntimeToolId[]> = {
  node: ['node', 'npm'],
  python: ['python'],
  java: ['java', 'javac'],
  shell: [],
};

export const RUNTIME_LABELS: Record<EggRuntime, string> = {
  node: 'Node.js',
  python: 'Python',
  java: 'Java',
  shell: 'Shell',
};

interface Tailer {
  timer: NodeJS.Timeout;
  offset: number;
  partial: string;
}

interface ToolSpec {
  id: Exclude<RuntimeToolId, 'shell'>;
  label: string;
  hint: string;
  candidates: Array<{ cmd: string; args: string[] }>;
}

const TOOL_SPECS: ToolSpec[] = [
  {
    id: 'node',
    label: 'Node.js',
    hint: 'apk add nodejs npm',
    candidates: [{ cmd: 'node', args: ['--version'] }],
  },
  {
    id: 'npm',
    label: 'npm',
    hint: 'apk add nodejs npm',
    candidates: [{ cmd: 'npm', args: ['--version'] }],
  },
  {
    id: 'python',
    label: 'Python 3',
    hint: 'apk add python3 py3-pip',
    candidates: [
      { cmd: 'python3', args: ['--version'] },
      { cmd: 'python', args: ['--version'] },
    ],
  },
  {
    id: 'java',
    label: 'Java',
    hint: 'apk add openjdk21-jdk',
    candidates: [{ cmd: 'java', args: ['-version'] }],
  },
  {
    id: 'javac',
    label: 'javac',
    hint: 'apk add openjdk21-jdk',
    candidates: [{ cmd: 'javac', args: ['-version'] }],
  },
  {
    id: 'git',
    label: 'Git',
    hint: 'apk add git',
    candidates: [{ cmd: 'git', args: ['--version'] }],
  },
  {
    id: 'curl',
    label: 'cURL',
    hint: 'apk add curl',
    candidates: [{ cmd: 'curl', args: ['--version'] }],
  },
  {
    id: 'build',
    label: 'Build Tools (gcc/make)',
    hint: 'apk add build-base python3',
    candidates: [{ cmd: 'make', args: ['--version'] }],
  },
];

const TOOL_PACKAGES: Record<Exclude<RuntimeToolId, 'shell'>, string[]> = {
  node: ['nodejs', 'npm'],
  npm: ['nodejs', 'npm'],
  python: ['python3', 'py3-pip'],
  java: ['openjdk21-jdk'],
  javac: ['openjdk21-jdk'],
  git: ['git'],
  curl: ['curl', 'ca-certificates'],
  build: ['build-base', 'python3'],
};

const DEBIAN_TO_ALPINE: Record<string, string[]> = {
  'build-essential': ['build-base'],
  'python3-pip': ['py3-pip'],
  'python3-venv': ['python3'],
  'python3-dev': ['python3-dev'],
  python: ['python3'],
  'python-is-python3': ['python3'],
  'ca-certificates': ['ca-certificates'],
  'openssh-client': ['openssh-client'],
  'libssl-dev': ['openssl-dev'],
  'libffi-dev': ['libffi-dev'],
  'sqlite3': ['sqlite'],
  'libsqlite3-dev': ['sqlite-dev'],
  'lsb-release': [],
  'software-properties-common': [],
  'apt-transport-https': [],
  'gnupg': ['gnupg'],
  'gnupg2': ['gnupg'],
  'iproute2': ['iproute2'],
  'dnsutils': ['bind-tools'],
  'net-tools': ['net-tools'],
  'procps': ['procps'],
  'file': ['file'],
  'tar': ['tar'],
  'gzip': ['gzip'],
  'bzip2': ['bzip2'],
  'xz-utils': ['xz'],
  'p7zip-full': ['7zip'],
  'unzip': ['unzip'],
  'zip': ['zip'],
  'git': ['git'],
  'curl': ['curl'],
  'wget': ['wget'],
  'jq': ['jq'],
  'bash': ['bash'],
  'ffmpeg': ['ffmpeg'],
  'nodejs': ['nodejs', 'npm'],
  'npm': ['npm'],
  'make': ['make'],
  'g++': ['g++'],
  'gcc': ['gcc'],
  'cmake': ['cmake'],
  'pkg-config': ['pkgconfig'],
  'tzdata': ['tzdata'],
};

function detectPackageManager(): 'apk' | 'apt' | 'pkg' | 'none' {
  if (fs.existsSync('/sbin/apk') || probe('apk', ['--version'])) return 'apk';
  if (process.env.PREFIX?.includes('com.termux') || probe('pkg', ['--help'])) return 'pkg';
  if (probe('apt-get', ['--version'])) return 'apt';
  return 'none';
}

function detectEnvironment(pm: 'apk' | 'apt' | 'pkg' | 'none'): string {
  if (process.env.XELTRHA_ENV === 'android-alpine') return 'Xeltrha Android (Alpine PRoot)';
  if (fs.existsSync('/etc/alpine-release')) {
    try {
      const ver = fs.readFileSync('/etc/alpine-release', 'utf8').trim();
      return `Alpine Linux ${ver}`;
    } catch {
      return 'Alpine Linux';
    }
  }
  if (pm === 'pkg') return 'Termux (Android)';
  return `${process.platform}/${process.arch}`;
}

const PROC_TICKS_PER_SECOND = 100;
const PROC_PAGE_SIZE = 4096;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function probe(cmd: string, args: string[]): string | null {
  try {
    const result = spawnSync(cmd, args, {
      encoding: 'utf8',
      timeout: 3500,
      windowsHide: true,
    });
    if (result.error) return null;
    const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
    if (result.status !== 0 && !output) return null;
    if (result.status !== 0) return null;
    const first = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    return first || 'terpasang';
  } catch {
    return null;
  }
}

function resolveShell(): string {
  const candidates: string[] = [];
  if (process.env.XELTRHA_SHELL) candidates.push(process.env.XELTRHA_SHELL);
  if (process.env.SHELL) candidates.push(process.env.SHELL);
  if (process.env.PREFIX) {
    candidates.push(path.join(process.env.PREFIX, 'bin', 'bash'));
    candidates.push(path.join(process.env.PREFIX, 'bin', 'sh'));
  }
  if (process.platform === 'win32') {
    candidates.push('C:\\Program Files\\Git\\bin\\bash.exe');
    candidates.push('C:\\Program Files\\Git\\usr\\bin\\bash.exe');
    candidates.push(process.env.ComSpec || 'cmd.exe');
  } else {
    candidates.push('/data/data/com.termux/files/usr/bin/bash');
    candidates.push('/bin/bash');
    candidates.push('/usr/bin/bash');
    candidates.push('/bin/sh');
    candidates.push('/usr/bin/sh');
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!candidate.includes(path.sep) && !candidate.includes('/')) return candidate;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // try next candidate
    }
  }
  return process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'sh';
}

function parseProcStat(pid: number): { ppid: number; ticks: number; rssPages: number } | null {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const close = raw.lastIndexOf(')');
    if (close < 0) return null;
    const fields = raw.slice(close + 2).trim().split(/\s+/);
    const ppid = Number(fields[1]);
    const utime = Number(fields[11]);
    const stime = Number(fields[12]);
    const rssPages = Number(fields[21]);
    if (![ppid, utime, stime, rssPages].every((value) => Number.isFinite(value))) return null;
    return { ppid, ticks: utime + stime, rssPages };
  } catch {
    return null;
  }
}

function readProcTree(rootPid: number): { pids: number; memoryBytes: number; cpuTicks: number } | null {
  let entries: string[];
  try {
    entries = fs.readdirSync('/proc');
  } catch {
    return null;
  }
  const table = new Map<number, { ppid: number; ticks: number; rssPages: number }>();
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const stat = parseProcStat(pid);
    if (stat) table.set(pid, stat);
  }
  if (!table.has(rootPid)) return { pids: 0, memoryBytes: 0, cpuTicks: 0 };
  const children = new Map<number, number[]>();
  for (const [pid, stat] of table) {
    const list = children.get(stat.ppid) || [];
    list.push(pid);
    children.set(stat.ppid, list);
  }
  const collected = new Set<number>();
  const stack = [rootPid];
  while (stack.length > 0) {
    const pid = stack.pop() as number;
    if (collected.has(pid)) continue;
    collected.add(pid);
    for (const child of children.get(pid) || []) stack.push(child);
  }
  let memoryBytes = 0;
  let cpuTicks = 0;
  for (const pid of collected) {
    const stat = table.get(pid);
    if (!stat) continue;
    memoryBytes += Math.max(0, stat.rssPages) * PROC_PAGE_SIZE;
    cpuTicks += stat.ticks;
  }
  return { pids: collected.size, memoryBytes, cpuTicks };
}

export class LocalRuntime {
  private readonly store: Store;
  private readonly files: FileService;
  private readonly io: SocketServer;
  private readonly dataDir: string;
  private readonly shellPath: string;
  private tailers = new Map<string, Tailer>();
  private stdins = new Map<string, NodeJS.WritableStream & { destroyed?: boolean }>();
  private consoleBuffers = new Map<string, { line: string; ts: string }[]>();
  private installTokens = new Map<string, number>();
  private cpuSamples = new Map<string, { ticks: number; at: number }>();
  private statusCache: { at: number; value: RuntimeStatus } | null = null;

  constructor(deps: { store: Store; files: FileService; io: SocketServer; dataDir: string }) {
    this.store = deps.store;
    this.files = deps.files;
    this.io = deps.io;
    this.dataDir = deps.dataDir;
    this.shellPath = resolveShell();
  }

  // ---------------------------------------------------------------------------
  // Runtime status
  // ---------------------------------------------------------------------------

  async getStatus(force = false): Promise<RuntimeStatus> {
    if (!force && this.statusCache && Date.now() - this.statusCache.at < 8000) {
      return this.statusCache.value;
    }
    const packageManager = detectPackageManager();
    const environment = detectEnvironment(packageManager);
    const tools: RuntimeTool[] = TOOL_SPECS.map((spec) => {
      let version: string | null = null;
      for (const candidate of spec.candidates) {
        version = probe(candidate.cmd, candidate.args);
        if (version) break;
      }
      return {
        id: spec.id,
        label: spec.label,
        available: Boolean(version),
        version: version || undefined,
        hint: spec.hint,
        installable: packageManager === 'apk',
        packages: TOOL_PACKAGES[spec.id],
      };
    });

    const shellProbe = this.shellCommand('echo ok');
    const shellVersion = probe(shellProbe.cmd, shellProbe.args);
    tools.push({
      id: 'shell',
      label: 'Shell',
      available: Boolean(shellVersion),
      version: path.basename(this.shellPath),
      hint: 'apk add bash',
      installable: packageManager === 'apk',
      packages: ['bash'],
    });

    const shellReady = Boolean(shellVersion);
    const value: RuntimeStatus = {
      available: shellReady,
      platform: process.platform,
      arch: process.arch,
      shell: this.shellPath,
      environment,
      packageManager,
      tools,
      error: shellReady ? undefined : `Shell tidak dapat dijalankan (${this.shellPath}).`,
    };
    this.statusCache = { at: Date.now(), value };
    return value;
  }

  async installPackages(
    rawPackages: string[],
    onLine: (line: string) => void = () => {},
  ): Promise<{ ok: boolean; code: number; packages: string[]; logs: string[] }> {
    const pm = detectPackageManager();
    if (pm !== 'apk') {
      throw new HttpError(400, 'Instalasi paket otomatis hanya tersedia di lingkungan Alpine Linux bawaan.');
    }
    const clean = [
      ...new Set(
        rawPackages
          .flatMap((item) => String(item || '').trim().split(/\s+/))
          .map((item) => item.trim())
          .filter((item) => /^[a-zA-Z0-9._+-]+$/.test(item)),
      ),
    ];
    if (clean.length === 0) {
      throw new HttpError(400, 'Nama paket tidak valid.');
    }
    const logs: string[] = [];
    const emit = (line: string): void => {
      logs.push(line);
      onLine(line);
    };
    emit(`Memasang paket: ${clean.join(', ')}...`);
    const code = await new Promise<number>((resolve) => {
      let child: ChildProcess;
      try {
        child = spawn('apk', ['add', '--no-cache', ...clean], {
          env: { ...process.env, PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (error) {
        emit(`ERROR: ${safeMessage(error)}`);
        resolve(1);
        return;
      }
      const feed = (buf: Buffer): void => {
        for (const line of buf.toString('utf8').split(/\r?\n/)) {
          if (line.trim()) emit(line);
        }
      };
      child.stdout?.on('data', feed);
      child.stderr?.on('data', feed);
      child.on('error', (error) => {
        emit(`ERROR: ${safeMessage(error)}`);
        resolve(1);
      });
      child.on('close', (exitCode) => resolve(typeof exitCode === 'number' ? exitCode : 1));
    });
    this.statusCache = null;
    if (code === 0) emit(`Paket selesai dipasang (${clean.join(', ')}).`);
    else emit(`Gagal memasang paket (kode keluar ${code}).`);
    return { ok: code === 0, code, packages: clean, logs };
  }

  async installTool(
    toolId: string,
    onLine: (line: string) => void = () => {},
  ): Promise<{ ok: boolean; code: number; packages: string[]; logs: string[] }> {
    const id = toolId as RuntimeToolId;
    if (id === 'shell') return this.installPackages(['bash'], onLine);
    const pkgs = TOOL_PACKAGES[id];
    if (!pkgs) throw new HttpError(400, `Runtime "${toolId}" tidak dikenal.`);
    return this.installPackages(pkgs, onLine);
  }

  async missingRequirements(egg: Egg): Promise<RuntimeTool[]> {
    const required = RUNTIME_REQUIREMENTS[egg.runtime] || [];
    if (required.length === 0) return [];
    const status = await this.getStatus(true);
    return status.tools.filter((tool) => required.includes(tool.id) && !tool.available);
  }

  async requireEggRuntime(egg: Egg): Promise<void> {
    const missing = await this.missingRequirements(egg);
    if (missing.length === 0) return;
    const pm = detectPackageManager();
    // Inside our bundled Alpine environment we can auto-install during runInstall(), so don't block creation!
    if (pm === 'apk') return;
    const detail = missing.map((tool) => `${tool.label} (${tool.hint})`).join(', ');
    throw new HttpError(
      503,
      `Runtime ${RUNTIME_LABELS[egg.runtime] || egg.runtime} belum lengkap: ${detail}. Pasang di menu Pengaturan > Runtime Lokal.`,
    );
  }

  // ---------------------------------------------------------------------------
  // Paths, environment and shell helpers
  // ---------------------------------------------------------------------------

  private logFile(serverId: string): string {
    return path.join(this.dataDir, 'logs', `${serverId}.log`);
  }

  private ensureCacheDirs(): void {
    const cacheRoot = path.join(this.dataDir, '.cache');
    for (const dir of ['npm', 'pip', 'xdg']) {
      fs.mkdirSync(path.join(cacheRoot, dir), { recursive: true });
    }
    // npmrc global agar install script dependensi tidak diblokir walaupun env var tidak terbaca.
    try {
      fs.writeFileSync(
        path.join(cacheRoot, 'npmrc'),
        'dangerously-allow-all-scripts=true\nallow-git=all\nallow-remote=all\n',
        'utf8',
      );
    } catch {
      // ignore
    }
  }

  private templateVars(server: ServerRecord): Record<string, string> {
    const vars: Record<string, string> = {};
    for (const [key, value] of Object.entries(server.variables || {})) {
      vars[key] = value === undefined || value === null ? '' : String(value);
    }
    vars.SERVER_PORT = String(server.port);
    vars.PORT = String(server.port);
    vars.SERVER_IP = '0.0.0.0';
    vars.SERVER_MEMORY = String(server.memoryMb);
    return vars;
  }

  private buildEnv(server: ServerRecord): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value !== undefined) env[key] = value;
    }
    const cacheRoot = path.join(this.dataDir, '.cache');
    env.npm_config_cache = path.join(cacheRoot, 'npm');
    env.NPM_CONFIG_USERCONFIG = path.join(cacheRoot, 'npmrc');
    // npm 12 memblokir dependensi dari git/URL secara default; egg seperti Baileys membutuhkannya.
    env.npm_config_allow_git = 'all';
    env.npm_config_allow_remote = 'all';
    // npm 11+ memblokir/memperingatkan install script dependensi secara default;
    // egg seperti Baileys/protobufjs membutuhkannya, jadi izinkan semuanya.
    env.npm_config_dangerously_allow_all_scripts = 'true';
    env.PIP_CACHE_DIR = path.join(cacheRoot, 'pip');
    env.XDG_CACHE_HOME = path.join(cacheRoot, 'xdg');
    env.PIP_BREAK_SYSTEM_PACKAGES = '1';
    env.PYTHONUNBUFFERED = '1';
    env.NEXT_TELEMETRY_DISABLED = '1';
    env.NO_COLOR = '1';
    env.TERM = 'xterm-256color';
    env.PATH = env.PATH || '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
    for (const [key, value] of Object.entries(server.variables || {})) {
      env[key] = value === undefined || value === null ? '' : String(value);
    }
    env.PORT = String(server.port);
    env.SERVER_PORT = String(server.port);
    env.SERVER_IP = '0.0.0.0';
    env.SERVER_MEMORY = String(server.memoryMb);
    env.XELTRHA_SERVER_ID = server.id;
    // Fallback agar egg Node generic tetap bisa jalan walau variabel MAIN_FILE tidak dideklarasikan.
    if (!env.MAIN_FILE) env.MAIN_FILE = 'index.js';
    if (env.NODE_ARGS === undefined) env.NODE_ARGS = '';
    return env;
  }

  /**
   * Egg Pterodactyl memakai sintaks bash (mis. `[[ ... ]]`). Di Alpine `/bin/sh`
   * adalah busybox ash yang tidak mendukungnya, jadi pilih bash saat skrip
   * membutuhkannya. bash bisa baru dipasang setelah panel berjalan, maka dicek
   * ulang setiap kali (bukan hanya di constructor).
   */
  private pickShell(script: string): string {
    if (process.platform === 'win32') return this.shellPath;
    if (!/\[\[|\]\]|\(\(|\bdeclare\b|\bfunction\s+[A-Za-z_][A-Za-z0-9_]*\s*\(|\bsource\s+/.test(script)) {
      return this.shellPath;
    }
    if (path.basename(this.shellPath) === 'bash') return this.shellPath;
    const candidates: string[] = [];
    if (process.env.XELTRHA_BASH) candidates.push(process.env.XELTRHA_BASH);
    if (process.env.PREFIX) candidates.push(path.join(process.env.PREFIX, 'bin', 'bash'));
    candidates.push(
      '/data/data/com.termux/files/usr/bin/bash',
      '/bin/bash',
      '/usr/bin/bash',
      '/usr/local/bin/bash',
    );
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {
        // try next candidate
      }
    }
    if (probe('bash', ['--version'])) return 'bash';
    return this.shellPath;
  }

  private shellCommand(script: string): { cmd: string; args: string[] } {
    const isWindowsCmd = process.platform === 'win32' && /cmd\.exe$/i.test(this.shellPath);
    if (isWindowsCmd) return { cmd: this.shellPath, args: ['/d', '/s', '/c', script] };
    return { cmd: this.pickShell(script), args: ['-lc', script] };
  }

  private buildAptCompatPreamble(): string {
    const mappingLines = Object.entries(DEBIAN_TO_ALPINE)
      .map(([deb, alpineList]) => `      "${deb}") pkgs="$pkgs ${alpineList.join(' ')}" ;;`)
      .join('\n');
    return `
__xeltrha_apt() {
  cmd="$1"; shift
  case "$cmd" in
    update|clean|autoremove|autoclean|list) return 0 ;;
    install|upgrade)
      pkgs=""
      for arg in "$@"; do
        case "$arg" in
          -*) continue ;;
          *=*) arg="\${arg%%=*}" ;;
        esac
        case "$arg" in
${mappingLines}
          *) pkgs="$pkgs $arg" ;;
        esac
      done
      if [ -n "$(echo "$pkgs" | tr -d ' ')" ]; then
        echo "[xeltrha] Menjalankan apk add --no-cache$pkgs (pengganti apt-get)"
        apk add --no-cache $pkgs || echo "[xeltrha] Peringatan: sebagian paket opsional gagal dipasang, melanjutkan..."
      fi
      return 0
      ;;
    *) return 0 ;;
  esac
}
if ! command -v apt-get >/dev/null 2>&1; then
  apt-get() { __xeltrha_apt "$@"; }
fi
if ! command -v apt >/dev/null 2>&1; then
  apt() { __xeltrha_apt "$@"; }
fi
`;
  }

  /**
   * Egg Pterodactyl ditulis untuk image Docker (node/python/java di /usr/local/bin atau /opt/java).
   * Di Alpine/PRoot/termux binari ada di PATH, jadi path tersebut diarahkan ke nama perintahnya.
   */
  private normalizeContainerPaths(input: string, volumeDir?: string): string {
    let out = String(input || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (volumeDir) {
      const target = volumeDir.replace(/\\/g, '/');
      out = out.replace(/\/mnt\/server/g, target).replace(/\/home\/container/g, target);
    }
    out = out.replace(/\/usr\/local\/bin\/([A-Za-z0-9._+-]+)/g, '$1');
    out = out.replace(/\/usr\/local\/openjdk-[A-Za-z0-9._-]+\/bin\/([A-Za-z0-9._+-]+)/g, '$1');
    out = out.replace(/\/opt\/java\/openjdk\/bin\/([A-Za-z0-9._+-]+)/g, '$1');
    return out;
  }

  private normalizeStartup(startup: string, volumeDir?: string): string {
    let out = this.normalizeContainerPaths(startup, volumeDir).trim();
    // Egg generic Node.js bawaan Pterodactyl membandingkan "${MAIN_FILE}" == "*.js" (glob terkutip
    // tidak pernah cocok, sehingga salah masuk ke cabang ts-node). Perbaiki agar memakai node.
    out = out.replace(/("?\$\{MAIN_FILE\}"?\s*==\s*)"\*(\.[A-Za-z0-9]+)"/g, '$1*$2');
    // Jika ${MAIN_FILE} sudah terganti literal (mis. "index.js"), tetap buka kutip glob.
    out = out.replace(/(==\s*)"\*(\.[A-Za-z0-9]+)"/g, '$1*$2');
    // Bungkus npm agar install script dependensi tidak diblokir.
    out = `${this.buildNpmCompatPreamble()}\n${out}`;
    return out;
  }

  private buildNpmCompatPreamble(): string {
    return `
__xeltrha_npm() {
  case "$1" in
    install|ci|i|add|update|up)
      command npm "$@" --dangerously-allow-all-scripts --allow-git=all --allow-remote=all
      ;;
    *)
      command npm "$@"
      ;;
  esac
}
if command -v npm >/dev/null 2>&1; then
  npm() { __xeltrha_npm "$@"; }
fi
`;
  }

  private normalizeScript(script: string, volumeDir?: string, forInstall = false): string {
    let cleaned = this.normalizeContainerPaths(script, volumeDir);
    // Strip leading bash shebang because we invoke with our resolved shell directly.
    cleaned = cleaned.replace(/^#![^\n]*\n/, '');
    const preambles: string[] = [];
    if (detectPackageManager() === 'apk') {
      if (forInstall && /\bapt(-get)?\s+/.test(cleaned)) preambles.push(this.buildAptCompatPreamble());
      preambles.push(this.buildNpmCompatPreamble());
    } else {
      // Tetap bungkus npm agar flag disuntikkan meski bukan Alpine.
      preambles.push(this.buildNpmCompatPreamble());
    }
    if (preambles.length > 0) cleaned = `${preambles.join('\n')}\n${cleaned}`;
    return cleaned;
  }

  private async ensureScriptTools(script: string, log: (line: string) => void): Promise<void> {
    if (detectPackageManager() !== 'apk') return;
    const checks: Array<{ pattern: RegExp; cmd: string; pkgs: string[] }> = [
      { pattern: /\bgit\b/, cmd: 'git', pkgs: ['git'] },
      { pattern: /\bcurl\b/, cmd: 'curl', pkgs: ['curl', 'ca-certificates'] },
      { pattern: /\bwget\b/, cmd: 'wget', pkgs: ['wget', 'ca-certificates'] },
      { pattern: /\bbash\b/, cmd: 'bash', pkgs: ['bash'] },
      { pattern: /\bunzip\b/, cmd: 'unzip', pkgs: ['unzip'] },
      { pattern: /\bzip\b/, cmd: 'zip', pkgs: ['zip'] },
      { pattern: /\bjq\b/, cmd: 'jq', pkgs: ['jq'] },
    ];
    const needed = new Set<string>();
    for (const check of checks) {
      if (check.pattern.test(script) && !probe(check.cmd, ['--version']) && !probe('which', [check.cmd])) {
        for (const pkg of check.pkgs) needed.add(pkg);
      }
    }
    // Egg generik Pterodactyl memakai sintaks bash (if/[[ ... ]]). Pastikan bash tersedia.
    if (/\[\[|\bif\b/.test(script) && !probe('bash', ['--version']) && !probe('which', ['bash'])) {
      needed.add('bash');
    }
    if (needed.size > 0) {
      log(`Menyiapkan dependensi installer: ${[...needed].join(', ')}...`);
      await this.installPackages([...needed], log);
    }
  }

  // ---------------------------------------------------------------------------
  // Logs and socket events
  // ---------------------------------------------------------------------------

  private room(serverId: string): string {
    return `server:${serverId}`;
  }

  private emitState(serverId: string, state: ServerState): void {
    this.io.to(this.room(serverId)).emit('state', { serverId, state });
    this.io.emit('servers:changed', { serverId, state });
  }

  getLogs(serverId: string): LogPayload {
    const server = this.store.findServer(serverId);
    // Ambil baris baru dari file log sebelum menjawab, agar console web selalu terbaru.
    this.pollTail(serverId);
    return {
      console: this.consoleBuffers.get(serverId) || [],
      install: server?.installLogs || [],
    };
  }

  appendConsole(serverId: string, line: string): void {
    if (line === undefined || line === null) return;
    const clean = String(line).replace(/\r/g, '');
    const ts = nowIso();
    const buffer = this.consoleBuffers.get(serverId) || [];
    buffer.push({ line: clean, ts });
    if (buffer.length > 1200) buffer.splice(0, buffer.length - 1200);
    this.consoleBuffers.set(serverId, buffer);
    this.io.to(this.room(serverId)).emit('console', { serverId, line: clean, ts });
  }

  private startTailer(serverId: string, replay: boolean): void {
    this.stopTailer(serverId);
    const file = this.logFile(serverId);
    const state: Tailer = { timer: setInterval(() => this.pollTail(serverId), 200), offset: 0, partial: '' };
    if (replay) {
      try {
        const stat = fs.statSync(file);
        const start = Math.max(0, stat.size - 200 * 1024);
        const length = stat.size - start;
        if (length > 0) {
          const buffer = Buffer.alloc(length);
          const fd = fs.openSync(file, 'r');
          try {
            fs.readSync(fd, buffer, 0, length, start);
          } finally {
            fs.closeSync(fd);
          }
          let text = buffer.toString('utf8');
          if (start > 0) {
            const firstBreak = text.indexOf('\n');
            if (firstBreak >= 0) text = text.slice(firstBreak + 1);
          }
          const parts = text.split(/\r\n|\r|\n/);
          if (!/[\r\n]$/.test(text)) state.partial = parts.pop() ?? '';
          for (const line of parts) this.appendConsole(serverId, line);
        }
        state.offset = stat.size;
      } catch {
        state.offset = 0;
      }
    }
    this.tailers.set(serverId, state);
  }

  private stopTailer(serverId: string): void {
    const state = this.tailers.get(serverId);
    if (!state) return;
    clearInterval(state.timer);
    this.tailers.delete(serverId);
  }

  private pollTail(serverId: string): void {
    const state = this.tailers.get(serverId);
    if (!state) return;
    const file = this.logFile(serverId);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(file);
    } catch {
      return;
    }
    if (stat.size < state.offset) {
      state.offset = 0;
      state.partial = '';
    }
    if (stat.size === state.offset) return;
    const length = stat.size - state.offset;
    const buffer = Buffer.alloc(length);
    let fd: number | undefined;
    try {
      fd = fs.openSync(file, 'r');
      fs.readSync(fd, buffer, 0, length, state.offset);
    } catch {
      return;
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
    state.offset = stat.size;
    const text = state.partial + buffer.toString('utf8');
    const parts = text.split(/\r\n|\r|\n/);
    state.partial = parts.pop() ?? '';
    for (const raw of parts) this.appendConsole(serverId, raw);
  }

  private isCurrent(serverId: string, token: number): boolean {
    return this.installTokens.get(serverId) === token && Boolean(this.store.findServer(serverId));
  }

  private appendInstall(serverId: string, token: number, line: string): void {
    if (!this.isCurrent(serverId, token)) return;
    const server = this.store.findServer(serverId);
    if (!server) return;
    const clean = String(line ?? '').replace(/\r/g, '');
    server.installLogs.push(clean);
    if (server.installLogs.length > 900) server.installLogs.splice(0, server.installLogs.length - 900);
    this.io.to(this.room(serverId)).emit('install', { serverId, line: clean });
  }

  private cancelInstall(serverId: string): void {
    this.installTokens.set(serverId, (this.installTokens.get(serverId) || 0) + 1);
  }

  // ---------------------------------------------------------------------------
  // Process helpers
  // ---------------------------------------------------------------------------

  private pidAlive(pid?: number): boolean {
    if (!pid || pid <= 0) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error: any) {
      return error?.code === 'EPERM';
    }
  }

  private signalProcess(pid: number, signal: NodeJS.Signals): void {
    if (process.platform === 'win32') {
      try {
        const args = ['/pid', String(pid), '/T'];
        if (signal === 'SIGKILL') args.push('/F');
        spawnSync('taskkill', args, { stdio: 'ignore', windowsHide: true });
      } catch {
        // process may already be gone
      }
      return;
    }
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // process group may not exist; fall back to the main pid
    }
    try {
      process.kill(pid, signal);
    } catch {
      // process already exited
    }
  }

  private async waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!this.pidAlive(pid)) return true;
      await delay(100);
    }
    return !this.pidAlive(pid);
  }

  private runScript(server: ServerRecord, script: string, onLine: (line: string) => void): Promise<number> {
    return new Promise<number>((resolve) => {
      const { cmd, args } = this.shellCommand(script);
      let child: ChildProcess;
      try {
        child = spawn(cmd, args, {
          cwd: this.files.ensureVolume(server.id),
          env: this.buildEnv(server),
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (error) {
        onLine(`ERROR: ${safeMessage(error)}`);
        resolve(1);
        return;
      }
      let outPending = '';
      let errPending = '';
      const feed = (chunk: Buffer | string, isErr: boolean): void => {
        const combined = (isErr ? errPending : outPending) + chunk.toString();
        const parts = combined.split(/\r?\n/);
        const rest = parts.pop() ?? '';
        if (isErr) errPending = rest;
        else outPending = rest;
        for (const line of parts) onLine(line.replace(/\r$/, ''));
      };
      child.stdout?.on('data', (chunk: Buffer) => feed(chunk, false));
      child.stderr?.on('data', (chunk: Buffer) => feed(chunk, true));
      let settled = false;
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        onLine(`ERROR: ${safeMessage(error)}`);
        resolve(1);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        if (outPending) onLine(outPending);
        if (errPending) onLine(errPending);
        resolve(typeof code === 'number' ? code : 1);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Installation
  // ---------------------------------------------------------------------------

  installServer(serverId: string, egg: Egg): void {
    const token = (this.installTokens.get(serverId) || 0) + 1;
    this.installTokens.set(serverId, token);
    void this.runInstall(serverId, egg, token);
  }

  private async runInstall(serverId: string, egg: Egg, token: number): Promise<void> {
    const log = (line: string): void => this.appendInstall(serverId, token, line);
    try {
      log(`Memulai instalasi egg "${egg.name}"...`);
      if (!this.isCurrent(serverId, token)) return;
      const server = this.store.findServer(serverId);
      if (!server) return;

      const missing = await this.missingRequirements(egg);
      if (!this.isCurrent(serverId, token)) return;
      if (missing.length > 0) {
        if (detectPackageManager() === 'apk') {
          const pkgs = [...new Set(missing.flatMap((tool) => tool.packages || []))];
          log(`Memasang runtime yang dibutuhkan egg "${egg.name}": ${pkgs.join(', ')}...`);
          const res = await this.installPackages(pkgs, log);
          if (!res.ok) {
            throw new Error(`Gagal memasang runtime otomatis (${pkgs.join(', ')}).`);
          }
        } else {
          const detail = missing.map((tool) => `${tool.label} (${tool.hint})`).join(', ');
          throw new Error(`Runtime belum terpasang: ${detail}`);
        }
      }

      this.ensureCacheDirs();
      const volumeDir = this.files.ensureVolume(server.id);
      const vars = this.templateVars(server);

      if (egg.files.length > 0) {
        log(`Menyiapkan ${egg.files.length} file awal...`);
        for (const file of egg.files) {
          this.files.writeInitialFile(server.id, file.path, resolveTemplate(file.content, vars));
          log(`  + ${file.path}`);
        }
      }

      const rawScript = resolveShellTemplate(egg.install.script, vars);
      await this.ensureScriptTools(rawScript, log);
      if (!this.isCurrent(serverId, token)) return;

      const script = this.normalizeScript(rawScript, volumeDir, true);
      log(`Menjalankan instalasi langsung di perangkat ini (${RUNTIME_LABELS[egg.runtime] || egg.runtime})...`);
      const code = await this.runScript(server, script, log);
      if (!this.isCurrent(serverId, token)) return;
      log(`Installer selesai dengan kode keluar ${code}.`);
      if (code !== 0) {
        throw new Error(`Instalasi gagal (kode keluar ${code}). Periksa log instalasi di atas.`);
      }

      const fresh = this.store.findServer(serverId);
      if (!fresh) return;
      fresh.installStatus = 'installed';
      fresh.installExitCode = 0;
      fresh.updatedAt = nowIso();
      this.store.save();
      log('Instalasi selesai. Server siap dijalankan.');
      this.emitState(serverId, 'offline');
      this.io.to(this.room(serverId)).emit('installed', { serverId });
    } catch (error) {
      if (!this.isCurrent(serverId, token)) return;
      const server = this.store.findServer(serverId);
      if (!server) return;
      const message = safeMessage(error, 'Instalasi gagal.');
      log(`ERROR: ${message}`);
      server.installStatus = 'failed';
      server.installExitCode = -1;
      server.updatedAt = nowIso();
      this.store.save();
      this.emitState(serverId, 'install_failed');
    }
  }

  async reinstallServer(serverId: string, egg: Egg): Promise<void> {
    const server = this.store.findServer(serverId);
    if (!server) throw new HttpError(404, 'Server tidak ditemukan.');
    if (this.pidAlive(server.pid)) await this.stopServer(server, true);
    this.cancelInstall(serverId);
    this.detachProcess(serverId, false);
    this.consoleBuffers.delete(serverId);
    this.files.deleteVolume(serverId);
    this.files.ensureVolume(serverId);
    fs.rmSync(this.logFile(serverId), { force: true });

    server.pid = undefined;
    server.installStatus = 'installing';
    server.installLogs = [];
    server.installExitCode = null;
    server.updatedAt = nowIso();
    this.store.save();
    this.emitState(serverId, 'installing');
    this.installServer(serverId, egg);
  }

  private detachProcess(serverId: string, flush = true): void {
    if (flush) this.pollTail(serverId);
    this.stopTailer(serverId);
    const stdin = this.stdins.get(serverId);
    if (stdin && !stdin.destroyed) { try { stdin.end(); } catch { /* ignore */ } }
    this.stdins.delete(serverId);
    this.cpuSamples.delete(serverId);
  }

  // ---------------------------------------------------------------------------
  // Runtime state, statistics and power actions
  // ---------------------------------------------------------------------------

  async getState(server: ServerRecord): Promise<ServerState> {
    if (server.installStatus === 'installing') return 'installing';
    if (server.installStatus === 'failed') return 'install_failed';
    if (!server.pid) return 'offline';
    if (this.pidAlive(server.pid)) return 'running';
    server.pid = undefined;
    server.updatedAt = nowIso();
    this.store.save();
    this.detachProcess(server.id, true);
    return 'offline';
  }

  private emptyStats(server?: ServerRecord): ServerStats {
    return {
      available: false,
      cpuPercent: 0,
      memoryUsageBytes: 0,
      memoryLimitBytes: server ? server.memoryMb * 1024 * 1024 : 0,
      networkRxBytes: 0,
      networkTxBytes: 0,
      pids: 0,
      uptimeSeconds: 0,
    };
  }

  async getStats(server: ServerRecord): Promise<ServerStats> {
    const empty = this.emptyStats(server);
    if (server.installStatus !== 'installed' || !server.pid || !this.pidAlive(server.pid)) return empty;

    const tree = readProcTree(server.pid);
    const now = Date.now();
    let cpuPercent = 0;
    if (tree) {
      const previous = this.cpuSamples.get(server.id);
      if (previous) {
        const seconds = (now - previous.at) / 1000;
        const deltaTicks = Math.max(0, tree.cpuTicks - previous.ticks);
        if (seconds > 0) cpuPercent = (deltaTicks / PROC_TICKS_PER_SECOND / seconds) * 100;
      }
      this.cpuSamples.set(server.id, { ticks: tree.cpuTicks, at: now });
    }

    const startedAt = server.lastStartedAt;
    const startedMs = startedAt ? Date.parse(startedAt) : NaN;
    const uptimeSeconds = Number.isFinite(startedMs) ? Math.max(0, Math.floor((now - startedMs) / 1000)) : 0;

    return {
      available: true,
      cpuPercent: Math.round(Math.min(cpuPercent, 100 * 64) * 10) / 10,
      memoryUsageBytes: tree?.memoryBytes || 0,
      memoryLimitBytes: server.memoryMb * 1024 * 1024,
      networkRxBytes: 0,
      networkTxBytes: 0,
      pids: tree?.pids || 0,
      uptimeSeconds,
      startedAt,
    };
  }

  private async assertReady(server: ServerRecord): Promise<void> {
    if (server.installStatus === 'installing') throw new HttpError(409, 'Server masih dalam proses instalasi.');
    if (server.installStatus === 'failed') {
      throw new HttpError(409, 'Instalasi server gagal. Instal ulang server terlebih dahulu.');
    }
  }

  async startServer(server: ServerRecord): Promise<void> {
    await this.assertReady(server);
    if (this.pidAlive(server.pid)) {
      this.emitState(server.id, 'running');
      return;
    }

    const volume = this.files.ensureVolume(server.id);
    this.ensureCacheDirs();
    const logDir = path.join(this.dataDir, 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = this.logFile(server.id);
    fs.writeFileSync(logFile, '');
    this.consoleBuffers.delete(server.id);
    this.detachProcess(server.id, false);
    this.cpuSamples.delete(server.id);

    const vars = this.templateVars(server);
    const rawStartup = resolveShellTemplate(server.startup, vars).trim() || 'sleep infinity';
    const startup = this.normalizeStartup(rawStartup, volume);
    await this.ensureScriptTools(startup, (line) => this.appendConsole(server.id, line));
    const { cmd, args } = this.shellCommand(startup);
    const env = this.buildEnv(server);

    let outFd: number;
    try {
      outFd = fs.openSync(logFile, 'a');
    } catch (error) {
      throw new HttpError(500, `Gagal membuka file log server: ${safeMessage(error)}`);
    }

    let child: ChildProcess;
    try {
      child = spawn(cmd, args, {
        cwd: volume,
        env,
        stdio: ['pipe', outFd, outFd],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      fs.closeSync(outFd);
      throw new HttpError(500, `Gagal menjalankan server: ${safeMessage(error)}`);
    } finally {
      try {
        fs.closeSync(outFd);
      } catch {
        // already closed
      }
    }

    const pid = child.pid;
    if (!pid) {
      throw new HttpError(500, 'Proses server gagal dimulai. Pastikan shell tersedia.');
    }

    server.pid = pid;
    server.lastStartedAt = nowIso();
    server.updatedAt = nowIso();
    this.store.save();
    this.startTailer(server.id, false);
    if (child.stdin) this.stdins.set(server.id, child.stdin);
    this.appendConsole(server.id, `[server dijalankan: ${startup}]`);

    const serverId = server.id;
    let finalized = false;
    const finalize = (code: number | null, signal: NodeJS.Signals | null, errorMessage?: string): void => {
      if (finalized) return;
      finalized = true;
      setTimeout(() => {
        const current = this.store.findServer(serverId);
        if (!current || current.pid !== pid) return;
        this.pollTail(serverId);
        this.stopTailer(serverId);
        this.stdins.delete(serverId);
        this.cpuSamples.delete(serverId);
        if (errorMessage) this.appendConsole(serverId, `ERROR: ${errorMessage}`);
        const suffix = [
          code !== null && code !== undefined ? `kode ${code}` : '',
          signal ? `sinyal ${signal}` : '',
        ]
          .filter(Boolean)
          .join(', ');
        this.appendConsole(serverId, `[proses berhenti${suffix ? `: ${suffix}` : ''}]`);
        const latest = this.store.findServer(serverId);
        if (!latest || latest.pid !== pid) return;
        latest.pid = undefined;
        latest.updatedAt = nowIso();
        this.store.save();
        this.emitState(serverId, 'offline');
      }, 120);
    };
    child.on('exit', (code, signal) => finalize(code, signal));
    child.on('error', (error) => finalize(null, null, safeMessage(error)));
    child.unref();

    this.emitState(server.id, 'running');
  }

  async stopServer(server: ServerRecord, force = false): Promise<void> {
    if (server.installStatus !== 'installed' || !server.pid || !this.pidAlive(server.pid)) {
      if (server.pid && !this.pidAlive(server.pid)) {
        server.pid = undefined;
        server.updatedAt = nowIso();
        this.store.save();
      }
      this.detachProcess(server.id, true);
      this.emitState(server.id, 'offline');
      return;
    }

    const pid = server.pid;
    this.signalProcess(pid, force ? 'SIGKILL' : 'SIGTERM');
    let dead = await this.waitForExit(pid, force ? 1500 : 8000);
    if (!dead && !force) {
      this.signalProcess(pid, 'SIGKILL');
      dead = await this.waitForExit(pid, 1500);
    }
    await delay(150);
    this.pollTail(server.id);
    this.stopTailer(server.id);
    this.cpuSamples.delete(server.id);
    if (dead) {
      this.appendConsole(server.id, `[proses ${force ? 'dihentikan paksa' : 'dihentikan'}]`);
    }
    const latest = this.store.findServer(server.id);
    if (latest && latest.pid === pid) {
      latest.pid = undefined;
      latest.updatedAt = nowIso();
      this.store.save();
    }
    this.emitState(server.id, 'offline');
  }

  async restartServer(server: ServerRecord): Promise<void> {
    await this.assertReady(server);
    if (this.pidAlive(server.pid)) {
      await this.stopServer(server, false);
    }
    await this.startServer(server);
  }

  async sendInput(server: ServerRecord, input: string): Promise<void> {
    const stdin = this.stdins.get(server.id);
    if (!stdin || stdin.destroyed) {
      throw new HttpError(409, 'Server tidak menerima input (stdin tertutup).');
    }
    if (!this.pidAlive(server.pid)) throw new HttpError(409, 'Server sedang tidak berjalan.');
    const payload = input.endsWith('\n') ? input : `${input}\n`;
    await new Promise<void>((resolve, reject) => {
      stdin.write(payload, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    this.appendConsole(server.id, `$ ${input}`);
  }

  async sendCommand(server: ServerRecord, command: string): Promise<void> {
    await this.assertReady(server);
    if (!this.pidAlive(server.pid)) throw new HttpError(409, 'Server sedang tidak berjalan.');

    this.appendConsole(server.id, `$ ${command}`);
    const volume = this.files.ensureVolume(server.id);
    const normalized = this.normalizeStartup(command, volume);
    await new Promise<void>((resolve) => {
      const { cmd, args } = this.shellCommand(normalized);
      let child: ChildProcess;
      try {
        child = spawn(cmd, args, {
          cwd: volume,
          env: this.buildEnv(server),
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      } catch (error) {
        this.appendConsole(server.id, `ERROR: ${safeMessage(error)}`);
        resolve();
        return;
      }
      const feed = (chunk: Buffer | string, pendingRef: { value: string }): void => {
        const combined = pendingRef.value + chunk.toString();
        const parts = combined.split(/\r?\n/);
        pendingRef.value = parts.pop() ?? '';
        for (const line of parts) this.appendConsole(server.id, line.replace(/\r$/, ''));
      };
      const outPending = { value: '' };
      const errPending = { value: '' };
      child.stdout?.on('data', (chunk: Buffer) => feed(chunk, outPending));
      child.stderr?.on('data', (chunk: Buffer) => feed(chunk, errPending));
      let settled = false;
      const finish = (code?: number | null): void => {
        if (settled) return;
        settled = true;
        if (outPending.value) this.appendConsole(server.id, outPending.value);
        if (errPending.value) this.appendConsole(server.id, errPending.value);
        if (code) this.appendConsole(server.id, `[kode keluar ${code}]`);
        resolve();
      };
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        this.appendConsole(server.id, `ERROR: ${safeMessage(error)}`);
        resolve();
      });
      child.on('close', (code) => finish(code));
    });
  }

  /** Apply new environment or resources: restart the process if it was running. */
  async recreateServer(server: ServerRecord, autoStart: boolean): Promise<void> {
    if (this.pidAlive(server.pid)) {
      await this.stopServer(server, false);
    }
    if (autoStart) await this.startServer(server);
    else this.emitState(server.id, 'offline');
  }

  async deleteServer(server: ServerRecord): Promise<void> {
    this.cancelInstall(server.id);
    if (this.pidAlive(server.pid)) {
      try {
        const pid = server.pid as number;
        this.signalProcess(pid, 'SIGKILL');
        await this.waitForExit(pid, 1500);
      } catch {
        // process may already be gone
      }
    }
    this.detachProcess(server.id, false);
    this.consoleBuffers.delete(server.id);
    this.cpuSamples.delete(server.id);
    server.pid = undefined;
    fs.rmSync(this.logFile(server.id), { force: true });
    this.files.deleteVolume(server.id);
  }

  /** Called once when the panel starts. Reattach to processes that are still alive. */
  async init(): Promise<void> {
    let changed = false;
    for (const server of this.store.data.servers) {
      if (server.installStatus === 'installing') {
        server.installStatus = 'failed';
        server.installExitCode = -1;
        server.installLogs.push(
          'ERROR: Instalasi terputus karena panel ditutup atau dimulai ulang. Silakan instal ulang.',
        );
        server.updatedAt = nowIso();
        changed = true;
      }
    }
    if (changed) this.store.save();

    for (const server of this.store.data.servers) {
      if (server.installStatus !== 'installed') continue;
      if (server.pid && this.pidAlive(server.pid)) {
        this.startTailer(server.id, true);
      } else if (server.pid) {
        server.pid = undefined;
        server.updatedAt = nowIso();
        this.store.save();
      }
    }
  }
}
