export type Role = 'admin' | 'user';

export type EggRuntime = 'node' | 'python' | 'java' | 'shell';

export type RuntimeToolId =
  | 'node'
  | 'npm'
  | 'python'
  | 'java'
  | 'javac'
  | 'git'
  | 'curl'
  | 'build'
  | 'shell';

export interface RuntimeTool {
  id: RuntimeToolId;
  label: string;
  available: boolean;
  version?: string;
  hint: string;
  installable?: boolean;
  packages?: string[];
}

export interface RuntimeStatus {
  available: boolean;
  platform: string;
  arch: string;
  shell: string;
  environment?: string;
  packageManager?: 'apk' | 'apt' | 'pkg' | 'none';
  tools: RuntimeTool[];
  error?: string;
}

export interface UserRecord {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  role: Role;
  createdAt: string;
  lastLoginAt?: string;
  isDefaultAdmin?: boolean;
}

export interface SafeUser {
  id: string;
  username: string;
  email: string;
  role: Role;
  createdAt: string;
  lastLoginAt?: string;
  isDefaultAdmin?: boolean;
}

export interface EggVariable {
  name: string;
  description: string;
  env_variable: string;
  default_value: string;
  user_viewable: boolean;
  user_editable: boolean;
  rules: string;
}

export interface EggImageOption {
  label: string;
  image: string;
}

export interface EggInstall {
  image: string;
  script: string;
}

export interface EggFile {
  path: string;
  content: string;
}

export interface Egg {
  id: string;
  name: string;
  category: string;
  description: string;
  icon: string;
  author: string;
  version: string;
  runtime: EggRuntime;
  dockerImages: EggImageOption[];
  startup: string;
  variables: EggVariable[];
  install: EggInstall;
  files: EggFile[];
  builtin?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type InstallStatus = 'installing' | 'installed' | 'failed';
export type ServerState =
  | 'installing'
  | 'install_failed'
  | 'running'
  | 'offline'
  | 'starting'
  | 'stopping'
  | 'restarting'
  | 'unknown';

export interface ServerRecord {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  eggId: string;
  eggName: string;
  eggIcon: string;
  eggCategory: string;
  image: string;
  imageLabel: string;
  startup: string;
  variables: Record<string, string>;
  port: number;
  memoryMb: number;
  cpuLimit: number;
  diskMb: number;
  installStatus: InstallStatus;
  pid?: number;
  installLogs: string[];
  installExitCode?: number | null;
  createdAt: string;
  updatedAt: string;
  lastStartedAt?: string;
}

export interface ServerView extends Omit<ServerRecord, 'installLogs'> {
  state: ServerState;
  ownerName?: string;
  diskUsedBytes?: number;
}

export interface ServerStats {
  available: boolean;
  cpuPercent: number;
  memoryUsageBytes: number;
  memoryLimitBytes: number;
  networkRxBytes: number;
  networkTxBytes: number;
  pids: number;
  uptimeSeconds: number;
  startedAt?: string;
}

export interface BackupRecord {
  id: string;
  serverId: string;
  name: string;
  sizeBytes: number;
  createdAt: string;
  file: string;
}

export interface ActivityRecord {
  id: string;
  userId?: string;
  username: string;
  action: string;
  target?: string;
  meta?: string;
  ip?: string;
  createdAt: string;
}

export interface OverviewServer extends ServerView {
  cpuPercent?: number;
  memoryUsageBytes?: number;
}

export interface Overview {
  servers: OverviewServer[];
  totals: {
    servers: number;
    running: number;
    installing: number;
    offline: number;
    cpuPercent: number;
    memoryUsageBytes: number;
    memoryAllocatedBytes: number;
  };
  counts: {
    eggs: number;
    users: number;
  };
  activity: ActivityRecord[];
  runtime: RuntimeStatus;
}

export interface ServerDetail extends ServerView {
  egg?: Egg | null;
  backupsCount?: number;
}

export interface LogPayload {
  console: { line: string; ts: string }[];
  install: string[];
}

export interface FileEntry {
  name: string;
  path: string;
  type: 'file' | 'directory';
  size: number;
  modifiedAt: string;
}

export interface AuthStatus {
  panelName: string;
  defaultAdmin: boolean;
  version: string;
  authRequired?: boolean;
}

export interface LoginResponse {
  token: string;
  user: SafeUser;
}

export interface ApiErrorBody {
  error: string;
}
