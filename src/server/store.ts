import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type {
  ActivityRecord,
  BackupRecord,
  Egg,
  SafeUser,
  ServerRecord,
  UserRecord,
} from '../shared/types';

export const DEFAULT_ADMIN_USERNAME = 'admin';
export const DEFAULT_ADMIN_PASSWORD = 'xeltrha';

export function nowIso(): string {
  return new Date().toISOString();
}

export interface PanelSettings {
  jwtSecret: string;
  panelName: string;
  createdAt: string;
}

export interface Database {
  version: number;
  settings: PanelSettings;
  users: UserRecord[];
  eggs: Egg[];
  servers: ServerRecord[];
  backups: BackupRecord[];
  activity: ActivityRecord[];
}

export function toSafeUser(user: UserRecord): SafeUser {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    isDefaultAdmin: user.isDefaultAdmin,
  };
}

export class Store {
  readonly dataDir: string;
  readonly dbFile: string;
  data: Database;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.dbFile = path.join(this.dataDir, 'xeltrha.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.data = this.load();
  }

  private freshDatabase(): Database {
    return {
      version: 1,
      settings: {
        jwtSecret: crypto.randomBytes(48).toString('hex'),
        panelName: 'Xeltrha Panel',
        createdAt: nowIso(),
      },
      users: [],
      eggs: [],
      servers: [],
      backups: [],
      activity: [],
    };
  }

  private load(): Database {
    if (!fs.existsSync(this.dbFile)) {
      const db = this.freshDatabase();
      db.users.push(this.buildDefaultAdmin());
      this.write(db);
      return db;
    }

    let parsed: Partial<Database>;
    try {
      parsed = JSON.parse(fs.readFileSync(this.dbFile, 'utf8')) as Partial<Database>;
    } catch {
      throw new Error(`Database panel rusak atau tidak dapat dibaca: ${this.dbFile}`);
    }

    const defaults = this.freshDatabase();
    const db: Database = {
      version: 1,
      settings: { ...defaults.settings, ...(parsed.settings || {}) },
      users: Array.isArray(parsed.users) ? parsed.users : [],
      eggs: Array.isArray(parsed.eggs) ? parsed.eggs : [],
      servers: Array.isArray(parsed.servers) ? parsed.servers : [],
      backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      activity: Array.isArray(parsed.activity) ? parsed.activity : [],
    };
    if (!db.settings.jwtSecret) db.settings.jwtSecret = crypto.randomBytes(48).toString('hex');

    let changed = false;
    if (!db.users.some((user) => user.role === 'admin')) {
      const admin = this.buildDefaultAdmin();
      db.users.push(admin);
      db.settings.createdAt = db.settings.createdAt || nowIso();
      changed = true;
    }
    if (changed) this.write(db);
    return db;
  }

  private buildDefaultAdmin(): UserRecord {
    const envPassword = process.env.XELTRHA_ADMIN_PASSWORD;
    const password = envPassword || DEFAULT_ADMIN_PASSWORD;
    return {
      id: crypto.randomUUID(),
      username: DEFAULT_ADMIN_USERNAME,
      email: 'admin@xeltrha.local',
      passwordHash: bcrypt.hashSync(password, 10),
      role: 'admin',
      createdAt: nowIso(),
      isDefaultAdmin: !envPassword,
    };
  }

  private write(db: Database): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.dbFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, this.dbFile);
  }

  save(): void {
    this.write(this.data);
  }

  findUserById(id: string): UserRecord | undefined {
    return this.data.users.find((user) => user.id === id);
  }

  findUserByUsername(username: string): UserRecord | undefined {
    const needle = String(username || '').trim().toLowerCase();
    return this.data.users.find(
      (user) => user.username.toLowerCase() === needle || user.email.toLowerCase() === needle,
    );
  }

  findEgg(id: string): Egg | undefined {
    return this.data.eggs.find((egg) => egg.id === id);
  }

  findServer(id: string): ServerRecord | undefined {
    return this.data.servers.find((server) => server.id === id);
  }

  hasDefaultAdmin(): boolean {
    return this.data.users.some((user) => user.isDefaultAdmin === true);
  }

  addActivity(
    actor: { id?: string; username: string } | undefined,
    action: string,
    target?: string,
    meta?: string,
    ip?: string,
  ): ActivityRecord {
    const record: ActivityRecord = {
      id: crypto.randomUUID(),
      userId: actor?.id,
      username: actor?.username || 'Sistem',
      action,
      target,
      meta,
      ip,
      createdAt: nowIso(),
    };
    this.data.activity.unshift(record);
    if (this.data.activity.length > 1000) this.data.activity.length = 1000;
    this.save();
    return record;
  }
}
