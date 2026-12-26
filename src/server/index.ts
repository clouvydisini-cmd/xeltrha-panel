import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Server as SocketServer } from 'socket.io';
import type {
  ActivityRecord,
  BackupRecord,
  Egg,
  LoginResponse,
  Overview,
  OverviewServer,
  SafeUser,
  ServerDetail,
  ServerRecord,
  ServerState,
  ServerView,
  UserRecord,
} from '../shared/types';
import {
  DEFAULT_ADMIN_PASSWORD,
  DEFAULT_ADMIN_USERNAME,
  Store,
  nowIso,
  toSafeUser,
} from './store';
import { importEgg, loadBuiltinEggs } from './eggs';
import { FileService, HttpError } from './files';
import { LocalRuntime, RUNTIME_LABELS } from './runtime';
import { safeMessage } from './util';

export const PANEL_VERSION = '2.2.6';

export interface StartServerOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  webDir?: string;
  quiet?: boolean;
}

export interface RunningServer {
  port: number;
  host: string;
  dataDir: string;
  close: () => Promise<void>;
}

interface AuthedRequest extends Request {
  authUser: UserRecord;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 10 },
});

function wrap(
  handler: (req: any, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve()
      .then(() => handler(req, res, next))
      .catch(next);
  };
}

function getIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

function parseInteger(value: unknown, label: string, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < min || num > max) {
    throw new HttpError(400, `${label} harus berupa angka bulat ${min} sampai ${max}.`);
  }
  return num;
}

function parseDecimal(value: unknown, label: string, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new HttpError(400, `${label} harus berupa angka ${min} sampai ${max}.`);
  }
  return Math.round(num * 100) / 100;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\0]/g, '-').trim() || 'backup';
}

function fixUploadName(name: string): string {
  if (!/[^\x00-\x7F]/.test(name)) return name;
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    return decoded.includes('\uFFFD') ? name : decoded;
  } catch {
    return name;
  }
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen(port, '0.0.0.0');
  });
}

async function allocatePort(used: Set<number>): Promise<number> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const candidate = 20000 + crypto.randomInt(0, 10000);
    if (used.has(candidate)) continue;
    if (await isPortFree(candidate)) return candidate;
  }
  for (let candidate = 20000; candidate < 30000; candidate += 1) {
    if (used.has(candidate)) continue;
    if (await isPortFree(candidate)) return candidate;
  }
  throw new HttpError(503, 'Tidak ada port kosong di rentang 20000-29999.');
}

function resolveWebDir(explicit?: string): string | null {
  const candidates = [
    explicit,
    process.env.XELTRHA_WEB_DIR,
    path.resolve(__dirname, '../../dist-web'),
    path.join(process.cwd(), 'dist-web'),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(path.join(candidate, 'index.html'))) return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function startServer(options: StartServerOptions = {}): Promise<RunningServer> {
  const dataDir = path.resolve(
    options.dataDir || process.env.XELTRHA_DATA_DIR || path.join(process.cwd(), 'data'),
  );
  const host = options.host || process.env.XELTRHA_HOST || '0.0.0.0';
  const port = Number(options.port ?? process.env.XELTRHA_PORT ?? process.env.PORT ?? 3001);
  const log = (message: string): void => {
    if (!options.quiet) console.log(`[xeltrha] ${message}`);
  };

  const store = new Store(dataDir);
  loadBuiltinEggs(store, (message) => log(message));
  const files = new FileService(dataDir);

  const app = express();
  app.disable('x-powered-by');
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '6mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketServer(httpServer, {
    cors: { origin: true, credentials: true },
  });
  const runtime = new LocalRuntime({ store, files, io, dataDir });
  const jwtSecret = store.data.settings.jwtSecret;
  const authRequired = process.env.XELTRHA_REQUIRE_AUTH === '1';

  const getLocalOwner = (): UserRecord => {
    const admin = store.data.users.find((u) => u.role === 'admin') || store.data.users[0];
    if (!admin) throw new Error('Akun lokal belum tersedia.');
    return admin;
  };

  // ---------------------------------------------------------------------------
  // Authentication helpers
  // ---------------------------------------------------------------------------

  const signToken = (user: UserRecord): string =>
    jwt.sign({ sub: user.id, username: user.username, role: user.role }, jwtSecret, {
      expiresIn: '7d',
    });

  const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (token) {
      try {
        const payload = jwt.verify(token, jwtSecret) as { sub?: string };
        const user = payload?.sub ? store.findUserById(String(payload.sub)) : undefined;
        if (user) {
          (req as AuthedRequest).authUser = user;
          next();
          return;
        }
      } catch {
        // Fall through to local bypass or 401 below.
      }
    }
    if (!authRequired) {
      (req as AuthedRequest).authUser = getLocalOwner();
      next();
      return;
    }
    if (!token) {
      res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan masuk.' });
      return;
    }
    res.status(401).json({ error: 'Sesi tidak valid atau sudah berakhir. Silakan masuk lagi.' });
  };

  const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
    if ((req as AuthedRequest).authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Hanya admin yang dapat melakukan aksi ini.' });
      return;
    }
    next();
  };

  io.use((socket, next) => {
    const token = String(socket.handshake.auth?.token || '');
    if (token) {
      try {
        const payload = jwt.verify(token, jwtSecret) as { sub?: string };
        const user = payload?.sub ? store.findUserById(String(payload.sub)) : undefined;
        if (user) {
          socket.data.userId = user.id;
          socket.data.role = user.role;
          return next();
        }
      } catch {
        // Fall through.
      }
    }
    if (!authRequired) {
      const owner = getLocalOwner();
      socket.data.userId = owner.id;
      socket.data.role = owner.role;
      return next();
    }
    return next(new Error('unauthorized'));
  });

  io.on('connection', (socket) => {
    socket.on('subscribe', (rawServerId: unknown) => {
      const serverId = String(rawServerId || '');
      const server = store.findServer(serverId);
      if (!server) return;
      if (socket.data.role !== 'admin' && server.ownerId !== socket.data.userId) return;
      void socket.join(`server:${serverId}`);
    });
    socket.on('unsubscribe', (rawServerId: unknown) => {
      void socket.leave(`server:${String(rawServerId || '')}`);
    });
  });

  // ---------------------------------------------------------------------------
  // Serialization helpers
  // ---------------------------------------------------------------------------

  function getAccessibleServer(req: Request, serverId: string): ServerRecord {
    const user = (req as AuthedRequest).authUser;
    const server = store.findServer(serverId);
    if (!server) throw new HttpError(404, 'Server tidak ditemukan.');
    if (user.role !== 'admin' && server.ownerId !== user.id) {
      throw new HttpError(403, 'Anda tidak memiliki akses ke server ini.');
    }
    return server;
  }

  function ownerName(server: ServerRecord): string | undefined {
    return store.findUserById(server.ownerId)?.username;
  }

  function toView(server: ServerRecord, state: ServerState, extra: Partial<ServerView> = {}): ServerView {
    const { installLogs: _installLogs, ...rest } = server;
    return { ...rest, state, ownerName: ownerName(server), ...extra };
  }

  async function buildDetail(server: ServerRecord): Promise<ServerDetail> {
    const state = await runtime.getState(server);
    const egg = store.findEgg(server.eggId) || null;
    return {
      ...toView(server, state, { diskUsedBytes: files.dirSize(server.id) }),
      egg,
      backupsCount: store.data.backups.filter((backup) => backup.serverId === server.id).length,
    };
  }

  function assertFilesWritable(server: ServerRecord): void {
    if (server.installStatus === 'installing') {
      throw new HttpError(409, 'File tidak dapat diubah selama instalasi berjalan.');
    }
  }

  function buildVariables(
    egg: Egg,
    current: Record<string, string>,
    incoming: unknown,
    isAdmin: boolean,
    strictPermissions: boolean,
  ): Record<string, string> {
    const result: Record<string, string> = { ...current };
    if (incoming !== undefined && incoming !== null) {
      if (typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new HttpError(400, 'Format variabel tidak valid.');
      }
      for (const def of egg.variables) {
        const input = incoming as Record<string, unknown>;
        if (!Object.prototype.hasOwnProperty.call(input, def.env_variable)) continue;
        const raw = input[def.env_variable];
        const value = raw === undefined || raw === null ? '' : String(raw);
        if (!isAdmin && !def.user_editable) {
          const oldValue = current[def.env_variable] ?? def.default_value;
          if (strictPermissions && value !== oldValue) {
            throw new HttpError(403, `Variabel "${def.name}" tidak dapat diubah oleh pengguna.`);
          }
          continue;
        }
        if (value.length > 4000) throw new HttpError(400, `Variabel "${def.name}" terlalu panjang.`);
        result[def.env_variable] = value;
      }
    }
    for (const def of egg.variables) {
      if (/\brequired\b/i.test(def.rules) && !String(result[def.env_variable] ?? '').trim()) {
        throw new HttpError(400, `Variabel "${def.name}" wajib diisi.`);
      }
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Health and auth
  // ---------------------------------------------------------------------------

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, name: 'Xeltrha Panel', version: PANEL_VERSION, time: nowIso() });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      panelName: store.data.settings.panelName,
      defaultAdmin: store.hasDefaultAdmin(),
      version: PANEL_VERSION,
      authRequired,
    });
  });

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!username || !password) throw new HttpError(400, 'Username dan password wajib diisi.');
      const user = store.findUserByUsername(username);
      if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
        throw new HttpError(401, 'Username atau password salah.');
      }
      user.lastLoginAt = nowIso();
      store.save();
      const token = signToken(user);
      store.addActivity(user, 'auth.login', undefined, undefined, getIp(req));
      const body: LoginResponse = { token, user: toSafeUser(user) };
      res.json(body);
    }),
  );

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: toSafeUser((req as AuthedRequest).authUser) });
  });

  app.post(
    '/api/auth/change-password',
    requireAuth,
    wrap(async (req, res) => {
      const user = (req as AuthedRequest).authUser;
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (!bcrypt.compareSync(currentPassword, user.passwordHash)) {
        throw new HttpError(400, 'Kata sandi saat ini salah.');
      }
      if (newPassword.length < 8) throw new HttpError(400, 'Kata sandi baru minimal 8 karakter.');
      if (newPassword === currentPassword) throw new HttpError(400, 'Kata sandi baru harus berbeda.');
      user.passwordHash = bcrypt.hashSync(newPassword, 10);
      user.isDefaultAdmin = false;
      store.save();
      store.addActivity(user, 'auth.password', undefined, undefined, getIp(req));
      res.json({ ok: true, user: toSafeUser(user) });
    }),
  );

  // ---------------------------------------------------------------------------
  // Settings and overview
  // ---------------------------------------------------------------------------

  app.get(
    '/api/settings',
    requireAuth,
    wrap(async (req, res) => {
      res.json({
        panelName: store.data.settings.panelName,
        version: PANEL_VERSION,
        dataDir,
        defaultAdmin: store.hasDefaultAdmin(),
        authRequired,
        runtime: await runtime.getStatus(req.query.refresh === '1'),
      });
    }),
  );

  app.post(
    '/api/runtime/install',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      const toolId = String(req.body?.toolId || '').trim();
      const rawPackages = req.body?.packages;
      const result = toolId
        ? await runtime.installTool(toolId)
        : await runtime.installPackages(
            Array.isArray(rawPackages) ? rawPackages.map(String) : String(rawPackages || '').split(/\s+/),
          );
      res.status(result.ok ? 200 : 500).json({
        ...result,
        runtime: await runtime.getStatus(true),
      });
    }),
  );

  app.get(
    '/api/overview',
    requireAuth,
    wrap(async (req, res) => {
      const user = (req as AuthedRequest).authUser;
      const isAdmin = user.role === 'admin';
      const visible = store.data.servers
        .filter((server) => isAdmin || server.ownerId === user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const servers: OverviewServer[] = await Promise.all(
        visible.map(async (server) => {
          const state = await runtime.getState(server);
          if (state === 'running') {
            const stats = await runtime.getStats(server);
            return {
              ...toView(server, state),
              cpuPercent: stats.available ? stats.cpuPercent : 0,
              memoryUsageBytes: stats.available ? stats.memoryUsageBytes : 0,
            };
          }
          return toView(server, state);
        }),
      );

      const running = servers.filter((server) => server.state === 'running');
      const installing = servers.filter((server) => server.state === 'installing');
      const failed = servers.filter((server) => server.state === 'install_failed');
      const offline = servers.filter((server) => server.state === 'offline' || server.state === 'unknown');
      const activity: ActivityRecord[] = (isAdmin
        ? store.data.activity
        : store.data.activity.filter((record) => record.userId === user.id)
      ).slice(0, 8);

      const runtimeStatus = await runtime.getStatus(req.query.refresh === '1');
      const overview: Overview = {
        servers,
        totals: {
          servers: servers.length,
          running: running.length,
          installing: installing.length,
          offline: offline.length + failed.length,
          cpuPercent: Math.round(servers.reduce((sum, item) => sum + (item.cpuPercent || 0), 0) * 10) / 10,
          memoryUsageBytes: servers.reduce((sum, item) => sum + (item.memoryUsageBytes || 0), 0),
          memoryAllocatedBytes: servers.reduce((sum, item) => sum + item.memoryMb * 1024 * 1024, 0),
        },
        counts: {
          eggs: store.data.eggs.length,
          users: isAdmin ? store.data.users.length : 0,
        },
        activity,
        runtime: runtimeStatus,
      };
      res.json(overview);
    }),
  );

  // ---------------------------------------------------------------------------
  // Eggs
  // ---------------------------------------------------------------------------

  app.get('/api/eggs', requireAuth, (_req, res) => {
    const eggs = [...store.data.eggs].sort((a, b) => {
      if (Boolean(a.builtin) !== Boolean(b.builtin)) return a.builtin ? -1 : 1;
      if (a.category !== b.category) return a.category.localeCompare(b.category);
      return a.name.localeCompare(b.name);
    });
    res.json(eggs);
  });

  app.get('/api/eggs/:eggId', requireAuth, (req, res) => {
    const egg = store.findEgg(req.params.eggId);
    if (!egg) throw new HttpError(404, 'Egg tidak ditemukan.');
    res.json(egg);
  });

  app.post(
    '/api/eggs/import',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      let raw = req.body?.egg ?? req.body;
      if (typeof raw === 'string') {
        try {
          raw = JSON.parse(raw);
        } catch {
          throw new HttpError(400, 'Teks egg bukan JSON yang valid.');
        }
      }
      let egg: Egg;
      try {
        egg = importEgg(store, raw);
      } catch (error) {
        throw new HttpError(400, safeMessage(error, 'Egg tidak valid.'));
      }
      const category = String(req.body?.category || '').trim();
      if (category) {
        egg.category = category.slice(0, 40);
        store.save();
      }
      store.addActivity(
        (req as AuthedRequest).authUser,
        'egg.import',
        egg.name,
        `ID: ${egg.id}`,
        getIp(req),
      );
      res.status(201).json(egg);
    }),
  );

  app.delete(
    '/api/eggs/:eggId',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      const egg = store.findEgg(req.params.eggId);
      if (!egg) throw new HttpError(404, 'Egg tidak ditemukan.');
      if (egg.builtin) throw new HttpError(400, 'Egg bawaan tidak dapat dihapus.');
      store.data.eggs = store.data.eggs.filter((item) => item.id !== egg.id);
      store.save();
      store.addActivity((req as AuthedRequest).authUser, 'egg.delete', egg.name, `ID: ${egg.id}`, getIp(req));
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Users
  // ---------------------------------------------------------------------------

  app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
    const users = [...store.data.users]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(toSafeUser);
    res.json(users);
  });

  app.post(
    '/api/users',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      const username = String(req.body?.username || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const role = req.body?.role === 'admin' ? 'admin' : 'user';
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
        throw new HttpError(400, 'Username harus 3-32 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung.');
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Format email tidak valid.');
      if (password.length < 8) throw new HttpError(400, 'Kata sandi minimal 8 karakter.');
      if (store.findUserByUsername(username)) throw new HttpError(409, 'Username sudah dipakai.');
      if (store.data.users.some((user) => user.email.toLowerCase() === email)) {
        throw new HttpError(409, 'Email sudah dipakai.');
      }
      const user: UserRecord = {
        id: crypto.randomUUID(),
        username,
        email,
        passwordHash: bcrypt.hashSync(password, 10),
        role,
        createdAt: nowIso(),
        isDefaultAdmin: false,
      };
      store.data.users.push(user);
      store.save();
      store.addActivity(
        (req as AuthedRequest).authUser,
        'user.create',
        username,
        `Role: ${role}`,
        getIp(req),
      );
      res.status(201).json(toSafeUser(user));
    }),
  );

  app.patch(
    '/api/users/:userId',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      const actor = (req as AuthedRequest).authUser;
      const user = store.findUserById(req.params.userId);
      if (!user) throw new HttpError(404, 'Pengguna tidak ditemukan.');
      const nextRole = req.body?.role;
      if (nextRole !== undefined) {
        if (nextRole !== 'admin' && nextRole !== 'user') throw new HttpError(400, 'Role tidak valid.');
        const adminCount = store.data.users.filter((item) => item.role === 'admin').length;
        if (user.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
          throw new HttpError(400, 'Panel harus memiliki minimal satu admin.');
        }
        user.role = nextRole;
      }
      const password = req.body?.password;
      if (password !== undefined && password !== null && String(password) !== '') {
        const nextPassword = String(password);
        if (nextPassword.length < 8) throw new HttpError(400, 'Kata sandi minimal 8 karakter.');
        user.passwordHash = bcrypt.hashSync(nextPassword, 10);
        user.isDefaultAdmin = false;
      }
      store.save();
      store.addActivity(actor, 'user.update', user.username, nextRole ? `Role: ${nextRole}` : undefined, getIp(req));
      res.json(toSafeUser(user));
    }),
  );

  app.delete(
    '/api/users/:userId',
    requireAuth,
    requireAdmin,
    wrap(async (req, res) => {
      const actor = (req as AuthedRequest).authUser;
      const user = store.findUserById(req.params.userId);
      if (!user) throw new HttpError(404, 'Pengguna tidak ditemukan.');
      if (user.id === actor.id) throw new HttpError(400, 'Anda tidak dapat menghapus akun sendiri.');
      if (user.role === 'admin' && store.data.users.filter((item) => item.role === 'admin').length <= 1) {
        throw new HttpError(400, 'Panel harus memiliki minimal satu admin.');
      }
      let moved = 0;
      for (const server of store.data.servers) {
        if (server.ownerId === user.id) {
          server.ownerId = actor.id;
          server.updatedAt = nowIso();
          moved += 1;
        }
      }
      store.data.users = store.data.users.filter((item) => item.id !== user.id);
      store.save();
      store.addActivity(
        actor,
        'user.delete',
        user.username,
        moved > 0 ? `${moved} server dialihkan ke ${actor.username}` : undefined,
        getIp(req),
      );
      res.json({ ok: true, movedServers: moved });
    }),
  );

  // ---------------------------------------------------------------------------
  // Activity
  // ---------------------------------------------------------------------------

  app.get('/api/activity', requireAuth, (req, res) => {
    const user = (req as AuthedRequest).authUser;
    const limitRaw = Number(req.query.limit ?? 200);
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.trunc(limitRaw))) : 200;
    const records = (user.role === 'admin'
      ? store.data.activity
      : store.data.activity.filter((record) => record.userId === user.id)
    ).slice(0, limit);
    res.json(records);
  });

  // ---------------------------------------------------------------------------
  // Servers
  // ---------------------------------------------------------------------------

  app.get(
    '/api/servers',
    requireAuth,
    wrap(async (req, res) => {
      const user = (req as AuthedRequest).authUser;
      const visible = store.data.servers
        .filter((server) => user.role === 'admin' || server.ownerId === user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const views = await Promise.all(
        visible.map(async (server) => toView(server, await runtime.getState(server))),
      );
      res.json(views);
    }),
  );

  app.post(
    '/api/servers',
    requireAuth,
    wrap(async (req, res) => {
      const user = (req as AuthedRequest).authUser;
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (name.length < 1 || name.length > 64) throw new HttpError(400, 'Nama server harus 1-64 karakter.');
      const description = String(body.description || '').trim().slice(0, 200);
      const egg = store.findEgg(String(body.eggId || ''));
      if (!egg) throw new HttpError(404, 'Egg tidak ditemukan.');
      const image = String(body.image || egg.dockerImages[0].image);
      const imageOption = egg.dockerImages.find((item) => item.image === image || item.label === image);
      if (!imageOption) throw new HttpError(400, 'Pilihan runtime tidak tersedia untuk egg ini.');

      const memoryMb = body.memoryMb === undefined ? 512 : parseInteger(body.memoryMb, 'Memori', 64, 65536);
      const cpuLimit = body.cpuLimit === undefined ? 1 : parseDecimal(body.cpuLimit, 'CPU', 0.1, 64);
      const diskMb = body.diskMb === undefined ? 2048 : parseInteger(body.diskMb, 'Disk', 128, 1048576);

      const defaults: Record<string, string> = {};
      for (const def of egg.variables) defaults[def.env_variable] = def.default_value;
      const variables = buildVariables(egg, defaults, body.variables, user.role === 'admin', false);

      await runtime.requireEggRuntime(egg);

      const usedPorts = new Set(store.data.servers.map((server) => server.port));
      let port: number;
      if (body.port !== undefined && body.port !== null && String(body.port).trim() !== '') {
        port = parseInteger(body.port, 'Port', 1024, 65535);
        if (usedPorts.has(port)) throw new HttpError(409, `Port ${port} sudah dipakai server lain.`);
        if (!(await isPortFree(port))) throw new HttpError(409, `Port ${port} sedang dipakai aplikasi lain di komputer ini.`);
      } else {
        port = await allocatePort(usedPorts);
      }

      const timestamp = nowIso();
      const server: ServerRecord = {
        id: crypto.randomUUID(),
        name,
        description,
        ownerId: user.id,
        eggId: egg.id,
        eggName: egg.name,
        eggIcon: egg.icon,
        eggCategory: egg.category,
        image: imageOption.image,
        imageLabel: imageOption.label,
        startup: egg.startup,
        variables,
        port,
        memoryMb,
        cpuLimit,
        diskMb,
        installStatus: 'installing',
        installLogs: [],
        installExitCode: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      store.data.servers.push(server);
      store.save();
      store.addActivity(
        user,
        'server.create',
        server.name,
        `Egg: ${egg.name} • Runtime: ${RUNTIME_LABELS[egg.runtime] || egg.runtime} • Port: ${port} • ${memoryMb} MB RAM • ${cpuLimit} CPU`,
        getIp(req),
      );
      runtime.installServer(server.id, egg);
      res.status(201).json(await buildDetail(server));
    }),
  );

  app.get(
    '/api/servers/:id',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      res.json(await buildDetail(server));
    }),
  );

  app.get('/api/servers/:id/logs', requireAuth, (req, res) => {
    const server = getAccessibleServer(req, req.params.id);
    res.json(runtime.getLogs(server.id));
  });

  app.get(
    '/api/servers/:id/stats',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      res.json(await runtime.getStats(server));
    }),
  );

  app.post(
    '/api/servers/:id/power',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      const action = String(req.body?.action || '').toLowerCase();
      if (!['start', 'stop', 'restart', 'kill'].includes(action)) {
        throw new HttpError(400, 'Aksi power tidak valid.');
      }
      if (action === 'start') await runtime.startServer(server);
      else if (action === 'restart') await runtime.restartServer(server);
      else if (action === 'stop') await runtime.stopServer(server, false);
      else await runtime.stopServer(server, true);

      store.addActivity(
        (req as AuthedRequest).authUser,
        `server.${action}`,
        server.name,
        `Port ${server.port}`,
        getIp(req),
      );
      res.json({ ok: true, state: await runtime.getState(server), server: toView(server, await runtime.getState(server)) });
    }),
  );

  app.post(
    '/api/servers/:id/command',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      const command = String(req.body?.command || '').trim();
      if (!command) throw new HttpError(400, 'Perintah tidak boleh kosong.');
      if (command.length > 4000) throw new HttpError(400, 'Perintah terlalu panjang.');
      // Jika server sedang berjalan, kirim ke stdin proses (untuk prompt interaktif).
      // Jika tidak berjalan/offline, jalankan sebagai perintah shell.
      const state = await runtime.getState(server);
      if (state === 'running') {
        try {
          await runtime.sendInput(server, command);
        } catch {
          await runtime.sendCommand(server, command);
        }
      } else {
        await runtime.sendCommand(server, command);
      }
      store.addActivity(
        (req as AuthedRequest).authUser,
        'server.command',
        server.name,
        command.slice(0, 200),
        getIp(req),
      );
      res.json({ ok: true });
    }),
  );

  app.patch(
    '/api/servers/:id',
    requireAuth,
    wrap(async (req, res) => {
      const user = (req as AuthedRequest).authUser;
      const server = getAccessibleServer(req, req.params.id);
      const body = req.body || {};
      if (server.installStatus === 'installing') {
        throw new HttpError(409, 'Konfigurasi tidak dapat diubah selama instalasi berjalan.');
      }
      const egg = store.findEgg(server.eggId);
      const next = {
        name: server.name,
        description: server.description,
        image: server.image,
        imageLabel: server.imageLabel,
        memoryMb: server.memoryMb,
        cpuLimit: server.cpuLimit,
        diskMb: server.diskMb,
        variables: { ...server.variables },
      };

      if (body.name !== undefined) {
        const name = String(body.name || '').trim();
        if (name.length < 1 || name.length > 64) throw new HttpError(400, 'Nama server harus 1-64 karakter.');
        next.name = name;
      }
      if (body.description !== undefined) {
        next.description = String(body.description || '').trim().slice(0, 200);
      }
      if (body.variables !== undefined) {
        if (!egg) {
          if (typeof body.variables !== 'object' || Array.isArray(body.variables)) {
            throw new HttpError(400, 'Format variabel tidak valid.');
          }
          for (const [key, value] of Object.entries(body.variables as Record<string, unknown>)) {
            if (!(key in server.variables)) continue;
            next.variables[key] = value === undefined || value === null ? '' : String(value);
          }
        } else {
          next.variables = buildVariables(egg, server.variables, body.variables, user.role === 'admin', true);
        }
      }

      if (body.image !== undefined) {
        if (user.role !== 'admin') throw new HttpError(403, 'Hanya admin yang dapat mengganti pilihan runtime.');
        const image = String(body.image);
        const option = egg?.dockerImages.find((item) => item.image === image || item.label === image);
        if (!option) throw new HttpError(400, 'Pilihan runtime tidak tersedia untuk egg ini.');
        next.image = option.image;
        next.imageLabel = option.label;
      }
      if (body.memoryMb !== undefined) {
        const value = parseInteger(body.memoryMb, 'Memori', 64, 65536);
        if (user.role !== 'admin' && value !== server.memoryMb) {
          throw new HttpError(403, 'Hanya admin yang dapat mengubah memori.');
        }
        next.memoryMb = value;
      }
      if (body.cpuLimit !== undefined) {
        const value = parseDecimal(body.cpuLimit, 'CPU', 0.1, 64);
        if (user.role !== 'admin' && value !== server.cpuLimit) {
          throw new HttpError(403, 'Hanya admin yang dapat mengubah CPU.');
        }
        next.cpuLimit = value;
      }
      if (body.diskMb !== undefined) {
        const value = parseInteger(body.diskMb, 'Disk', 128, 1048576);
        if (user.role !== 'admin' && value !== server.diskMb) {
          throw new HttpError(403, 'Hanya admin yang dapat mengubah kuota disk.');
        }
        next.diskMb = value;
      }

      const rebuildNeeded =
        next.image !== server.image ||
        next.memoryMb !== server.memoryMb ||
        next.cpuLimit !== server.cpuLimit ||
        JSON.stringify(next.variables) !== JSON.stringify(server.variables);

      server.name = next.name;
      server.description = next.description;
      server.image = next.image;
      server.imageLabel = next.imageLabel;
      server.memoryMb = next.memoryMb;
      server.cpuLimit = next.cpuLimit;
      server.diskMb = next.diskMb;
      server.variables = next.variables;
      server.updatedAt = nowIso();
      store.save();

      let warning: string | undefined;
      if (rebuildNeeded && server.installStatus === 'installed') {
        const wasRunning = (await runtime.getState(server)) === 'running';
        try {
          await runtime.recreateServer(server, wasRunning);
        } catch (error) {
          warning = `Konfigurasi tersimpan, tetapi proses server gagal dijalankan ulang: ${safeMessage(error)}`;
        }
      }

      store.addActivity(
        user,
        'server.update',
        server.name,
        rebuildNeeded ? 'Konfigurasi startup berubah; proses dijalankan ulang' : 'Informasi server diperbarui',
        getIp(req),
      );
      const detail = await buildDetail(server);
      res.json({ ...detail, warning });
    }),
  );

  app.post(
    '/api/servers/:id/reinstall',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      if (server.installStatus === 'installing') throw new HttpError(409, 'Server masih dalam proses instalasi.');
      const egg = store.findEgg(server.eggId);
      if (!egg) throw new HttpError(400, 'Egg untuk server ini sudah tidak tersedia. Tidak dapat menginstal ulang.');
      await runtime.reinstallServer(server.id, egg);
      store.addActivity((req as AuthedRequest).authUser, 'server.reinstall', server.name, `Egg: ${egg.name}`, getIp(req));
      res.json({ ok: true, state: 'installing' });
    }),
  );

  app.delete(
    '/api/servers/:id',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      await runtime.deleteServer(server);
      fs.rmSync(path.join(dataDir, 'backups', server.id), { recursive: true, force: true });
      store.data.backups = store.data.backups.filter((backup) => backup.serverId !== server.id);
      store.data.servers = store.data.servers.filter((item) => item.id !== server.id);
      store.save();
      store.addActivity(
        (req as AuthedRequest).authUser,
        'server.delete',
        server.name,
        `Port: ${server.port} • Egg: ${server.eggName}`,
        getIp(req),
      );
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  app.get(
    '/api/servers/:id/files',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      res.json({ path: String(req.query.path || ''), entries: files.list(server.id, req.query.path) });
    }),
  );

  app.get(
    '/api/servers/:id/files/content',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      res.json(files.readText(server.id, req.query.path));
    }),
  );

  app.put(
    '/api/servers/:id/files/content',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.writeText(server.id, req.body?.path, req.body?.content);
      store.addActivity((req as AuthedRequest).authUser, 'file.write', server.name, result.path, getIp(req));
      res.json({ ok: true, ...result });
    }),
  );

  app.post(
    '/api/servers/:id/files/mkdir',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.mkdir(server.id, req.body?.path);
      store.addActivity((req as AuthedRequest).authUser, 'file.mkdir', server.name, result.path, getIp(req));
      res.json({ ok: true, ...result });
    }),
  );

  app.post(
    '/api/servers/:id/files/rename',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.rename(server.id, req.body?.from, req.body?.to);
      store.addActivity((req as AuthedRequest).authUser, 'file.rename', server.name, `${result.from} -> ${result.to}`, getIp(req));
      res.json({ ok: true, ...result });
    }),
  );

  app.delete(
    '/api/servers/:id/files',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      files.remove(server.id, req.query.path);
      store.addActivity((req as AuthedRequest).authUser, 'file.delete', server.name, String(req.query.path || ''), getIp(req));
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/servers/:id/files/delete',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const removed = files.removeMany(server.id, req.body?.paths);
      store.addActivity(
        (req as AuthedRequest).authUser,
        'file.delete',
        server.name,
        `${removed.length} item: ${removed.slice(0, 6).join(', ')}`,
        getIp(req),
      );
      res.json({ ok: true, deleted: removed.length });
    }),
  );

  app.post(
    '/api/servers/:id/files/clear',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.clearFolder(server.id, req.query.path ?? req.body?.path ?? '');
      store.addActivity(
        (req as AuthedRequest).authUser,
        'file.delete',
        server.name,
        `hapus semua di ${result.folder || '/'} (${result.deleted} item)`,
        getIp(req),
      );
      res.json({ ok: true, deleted: result.deleted });
    }),
  );

  app.post(
    '/api/servers/:id/files/upload',
    requireAuth,
    upload.array('files', 10),
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const uploaded = (req.files as Express.Multer.File[] | undefined) || [];
      if (uploaded.length === 0) throw new HttpError(400, 'Pilih minimal satu file untuk diunggah.');
      const dir = req.query.path ?? req.body?.path ?? '';
      const saved: Array<{ path: string; size: number }> = [];
      for (const file of uploaded) {
        const name = fixUploadName(file.originalname);
        saved.push(files.saveUpload(server.id, dir, name, file.buffer));
      }
      store.addActivity(
        (req as AuthedRequest).authUser,
        'file.upload',
        server.name,
        `${saved.length} file: ${saved.map((item) => item.path).join(', ').slice(0, 180)}`,
        getIp(req),
      );
      res.json({ ok: true, files: saved });
    }),
  );

  app.get(
    '/api/servers/:id/files/download',
    requireAuth,
    wrap(async (req, res, next) => {
      const server = getAccessibleServer(req, req.params.id);
      const info = files.getDownload(server.id, req.query.path);
      res.download(info.abs, info.name, (error) => {
        if (error && !res.headersSent) next(error);
      });
    }),
  );

  app.post(
    '/api/servers/:id/files/compress',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.compress(server.id, req.body?.paths, req.body?.target);
      store.addActivity(
        (req as AuthedRequest).authUser,
        'file.compress',
        server.name,
        `${result.target} (${result.size} byte)`,
        getIp(req),
      );
      res.json({ ok: true, ...result });
    }),
  );

  app.post(
    '/api/servers/:id/files/extract',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const result = files.extract(server.id, req.body?.path, req.body?.dest);
      store.addActivity(
        (req as AuthedRequest).authUser,
        'file.extract',
        server.name,
        `${String(req.body?.path || '')} -> ${result.path || '.'} (${result.entries} file)`,
        getIp(req),
      );
      res.json({ ok: true, ...result });
    }),
  );

  // ---------------------------------------------------------------------------
  // Backups
  // ---------------------------------------------------------------------------

  function getBackup(req: Request, serverId: string, backupId: string): BackupRecord {
    const backup = store.data.backups.find(
      (item) => item.id === backupId && item.serverId === serverId,
    );
    if (!backup) throw new HttpError(404, 'Backup tidak ditemukan.');
    return backup;
  }

  function backupPath(backup: BackupRecord): string {
    return path.join(dataDir, 'backups', backup.serverId, path.basename(backup.file));
  }

  app.get('/api/servers/:id/backups', requireAuth, (req, res) => {
    const server = getAccessibleServer(req, req.params.id);
    const backups = store.data.backups
      .filter((backup) => backup.serverId === server.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json(backups);
  });

  app.post(
    '/api/servers/:id/backups',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const rawName = String(req.body?.name || '').trim();
      const name = sanitizeFileName(rawName || `Backup ${new Date().toLocaleString('id-ID')}`).slice(0, 70);
      const id = crypto.randomUUID();
      const dest = path.join(dataDir, 'backups', server.id, `${id}.zip`);
      let archive: { size: number };
      try {
        archive = files.createBackupArchive(server.id, dest);
      } catch (error) {
        fs.rmSync(dest, { force: true });
        throw new HttpError(500, `Gagal membuat backup: ${safeMessage(error)}`);
      }
      const backup: BackupRecord = {
        id,
        serverId: server.id,
        name,
        sizeBytes: archive.size,
        createdAt: nowIso(),
        file: `${id}.zip`,
      };
      store.data.backups.unshift(backup);
      store.save();
      store.addActivity(
        (req as AuthedRequest).authUser,
        'backup.create',
        server.name,
        `${name} (${archive.size} byte)`,
        getIp(req),
      );
      res.status(201).json(backup);
    }),
  );

  app.get(
    '/api/servers/:id/backups/:backupId/download',
    requireAuth,
    wrap(async (req, res, next) => {
      getAccessibleServer(req, req.params.id);
      const backup = getBackup(req, req.params.id, req.params.backupId);
      const file = backupPath(backup);
      if (!fs.existsSync(file)) throw new HttpError(404, 'File backup tidak ditemukan di disk.');
      res.download(file, `${backup.name}.zip`, (error) => {
        if (error && !res.headersSent) next(error);
      });
    }),
  );

  app.post(
    '/api/servers/:id/backups/:backupId/restore',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      assertFilesWritable(server);
      const backup = getBackup(req, server.id, req.params.backupId);
      const file = backupPath(backup);
      if (!fs.existsSync(file)) throw new HttpError(404, 'File backup tidak ditemukan di disk.');
      const wasRunning = (await runtime.getState(server)) === 'running';
      if (wasRunning) await runtime.stopServer(server, false);
      let entries = 0;
      try {
        entries = files.restoreBackupArchive(server.id, file).entries;
        if (wasRunning) await runtime.startServer(server);
      } catch (error) {
        throw new HttpError(500, `Gagal memulihkan backup: ${safeMessage(error)}`);
      }
      server.updatedAt = nowIso();
      store.save();
      store.addActivity(
        (req as AuthedRequest).authUser,
        'backup.restore',
        server.name,
        `${backup.name} (${entries} file)`,
        getIp(req),
      );
      res.json({ ok: true, entries, state: await runtime.getState(server) });
    }),
  );

  app.delete(
    '/api/servers/:id/backups/:backupId',
    requireAuth,
    wrap(async (req, res) => {
      const server = getAccessibleServer(req, req.params.id);
      const backup = getBackup(req, server.id, req.params.backupId);
      fs.rmSync(backupPath(backup), { force: true });
      store.data.backups = store.data.backups.filter((item) => item.id !== backup.id);
      store.save();
      store.addActivity((req as AuthedRequest).authUser, 'backup.delete', server.name, backup.name, getIp(req));
      res.json({ ok: true });
    }),
  );

  // ---------------------------------------------------------------------------
  // Fallbacks
  // ---------------------------------------------------------------------------

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  const webDir = resolveWebDir(options.webDir);
  if (webDir) {
    app.use(express.static(webDir, { index: false, maxAge: 0 }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(webDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .status(200)
        .type('text/plain')
        .send('Xeltrha API berjalan. Jalankan "npm run dev:web" atau build antarmuka dengan "npm run build:web".');
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof multer.MulterError) {
      res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
        error:
          error.code === 'LIMIT_FILE_SIZE'
            ? 'Ukuran file terlalu besar (maksimal 50 MB per file).'
            : `Upload gagal: ${error.message}`,
      });
      return;
    }
    if (error?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Data yang dikirim terlalu besar.' });
      return;
    }
    if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Format JSON tidak valid.' });
      return;
    }
    console.error('[xeltrha] Unhandled request error:', error);
    res.status(500).json({ error: safeMessage(error, 'Terjadi kesalahan pada server.') });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    httpServer.once('error', onError);
    httpServer.listen(port, host, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  void runtime.init().catch((error) => log(`Inisialisasi runtime lokal dilewati: ${safeMessage(error)}`));

  log(`Xeltrha Panel ${PANEL_VERSION} berjalan di http://${host === '0.0.0.0' ? 'localhost' : host}:${actualPort}`);
  log(`Data panel: ${dataDir}`);
  if (authRequired && store.hasDefaultAdmin()) {
    log(`Login pertama: ${DEFAULT_ADMIN_USERNAME} / ${DEFAULT_ADMIN_PASSWORD} (segera ubah kata sandi di Settings)`);
  } else if (!authRequired) {
    log('Mode localhost aktif: panel terbuka langsung tanpa login.');
  }

  return {
    port: actualPort,
    host,
    dataDir,
    close: async () => {
      await new Promise<void>((resolve) => {
        io.close(() => resolve());
        httpServer.close(() => resolve());
        setTimeout(resolve, 500);
      });
    },
  };
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('[xeltrha] Gagal memulai panel:', error);
    process.exitCode = 1;
  });
}
