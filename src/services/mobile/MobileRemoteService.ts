/**
 * MobileRemoteService.ts (ZAGO15 #15)
 * Authentication, RBAC (4 roles: admin | manager | sales | viewer), brute-force lockout,
 * session revocation (`token_version`), and audit logging for the LAN/Loopback-only Mobile Remote Management App.
 */
import * as crypto from 'crypto';
import bcrypt from 'bcryptjs';
import DatabaseService from '../database/DatabaseService';

export type MobileRole = 'admin' | 'manager' | 'sales' | 'viewer';

export type MobilePermission =
  | 'dashboard:read'
  | 'leads:read'
  | 'leads:write'
  | 'alerts:read'
  | 'qa:read'
  | 'revenue:read'
  | 'accounts:control'
  | 'campaigns:control'
  | 'users:manage'
  | 'audit:read';

export const MOBILE_ROLE_PERMISSIONS: Record<MobileRole, readonly MobilePermission[]> = {
  admin: [
    'dashboard:read', 'leads:read', 'leads:write', 'alerts:read',
    'qa:read', 'revenue:read', 'accounts:control', 'campaigns:control',
    'users:manage', 'audit:read',
  ],
  manager: [
    'dashboard:read', 'leads:read', 'leads:write', 'alerts:read',
    'qa:read', 'revenue:read', 'accounts:control', 'campaigns:control', 'audit:read',
  ],
  sales: [
    'dashboard:read', 'leads:read', 'leads:write', 'alerts:read',
  ],
  viewer: [
    'dashboard:read', 'alerts:read',
  ],
};

export interface MobileUserPublic {
  id: number;
  username: string;
  display_name: string;
  role: MobileRole;
  is_active: number;
  token_version: number;
  created_at: number;
  updated_at: number;
}

const SECRET_SETTING_KEY = 'mobile_remote_jwt_secret_v1';
const ENABLED_SETTING_KEY = 'mobile_remote_enabled_v1';

class MobileRemoteService {
  private static instance: MobileRemoteService;
  private failedLogins = new Map<string, { count: number; lockUntil: number }>();

  public static getInstance(): MobileRemoteService {
    if (!MobileRemoteService.instance) {
      MobileRemoteService.instance = new MobileRemoteService();
    }
    return MobileRemoteService.instance;
  }

  public isEnabled(): boolean {
    try {
      return DatabaseService.getInstance().getSetting(ENABLED_SETTING_KEY) === '1';
    } catch {
      return false;
    }
  }

  public setEnabled(enabled: boolean): boolean {
    const db = DatabaseService.getInstance();
    db.setSetting(ENABLED_SETTING_KEY, enabled ? '1' : '0');
    db.save();
    return enabled;
  }

  private getSecret(): string {
    const db = DatabaseService.getInstance();
    let secret = db.getSetting(SECRET_SETTING_KEY);
    if (!secret || secret.length < 32) {
      secret = crypto.randomBytes(32).toString('hex');
      db.setSetting(SECRET_SETTING_KEY, secret);
      db.save();
    }
    return secret;
  }

  public hasPermission(role: MobileRole, perm: MobilePermission): boolean {
    return (MOBILE_ROLE_PERMISSIONS[role] || []).includes(perm);
  }

  public createUser(params: { username: string; password: string; displayName?: string; role?: MobileRole }): { success: boolean; user?: MobileUserPublic; error?: string } {
    const username = String(params.username || '').trim().toLowerCase();
    const password = String(params.password || '');
    const role: MobileRole = (['admin', 'manager', 'sales', 'viewer'].includes(String(params.role))) ? (params.role as MobileRole) : 'viewer';
    if (!username || username.length < 3) return { success: false, error: 'Tên đăng nhập tối thiểu 3 ký tự' };
    if (password.length < 6) return { success: false, error: 'Mật khẩu tối thiểu 6 ký tự' };

    const db = DatabaseService.getInstance();
    const exists = db.queryOne(`SELECT id FROM mobile_users WHERE username = ? LIMIT 1`, [username]);
    if (exists) return { success: false, error: 'Tên đăng nhập đã tồn tại' };

    const hash = bcrypt.hashSync(password, 10);
    const now = Date.now();
    const insertedId = db.runInsert(
      `INSERT INTO mobile_users (username, password_hash, display_name, role, is_active, token_version, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, 1, ?, ?)`,
      [username, hash, String(params.displayName || username), role, now, now],
    );
    db.save();
    const user = insertedId ? this.getUserById(insertedId) : null;
    return { success: Boolean(user), user: user || undefined };
  }

  public listUsers(): MobileUserPublic[] {
    return DatabaseService.getInstance().query<MobileUserPublic>(
      `SELECT id, username, display_name, role, is_active, token_version, created_at, updated_at FROM mobile_users ORDER BY id ASC`,
    ) || [];
  }

  public getUserById(id: number): MobileUserPublic | null {
    return DatabaseService.getInstance().queryOne<MobileUserPublic>(
      `SELECT id, username, display_name, role, is_active, token_version, created_at, updated_at FROM mobile_users WHERE id = ? LIMIT 1`,
      [id],
    ) || null;
  }

  public updateUser(id: number, patch: { displayName?: string; role?: MobileRole; isActive?: boolean; password?: string }): { success: boolean; user?: MobileUserPublic } {
    const db = DatabaseService.getInstance();
    const sets: string[] = ['updated_at = ?'];
    const args: any[] = [Date.now()];
    if (patch.displayName !== undefined) { sets.push('display_name = ?'); args.push(String(patch.displayName)); }
    if (patch.role && ['admin', 'manager', 'sales', 'viewer'].includes(patch.role)) {
      sets.push('role = ?');
      args.push(patch.role);
    }
    if (typeof patch.isActive === 'boolean') { sets.push('is_active = ?'); args.push(patch.isActive ? 1 : 0); }
    if (patch.password && patch.password.length >= 6) {
      sets.push('password_hash = ?', 'token_version = token_version + 1');
      args.push(bcrypt.hashSync(patch.password, 10));
    }
    db.run(`UPDATE mobile_users SET ${sets.join(', ')} WHERE id = ?`, [...args, id]);
    db.save();
    const user = this.getUserById(id);
    return { success: Boolean(user), user: user || undefined };
  }

  public revokeSessions(id: number): { success: boolean } {
    const db = DatabaseService.getInstance();
    db.run(`UPDATE mobile_users SET token_version = token_version + 1, updated_at = ? WHERE id = ?`, [Date.now(), id]);
    db.save();
    return { success: true };
  }

  private signToken(payload: { uid: number; username: string; role: MobileRole; tv: number; exp: number }): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = crypto.createHmac('sha256', this.getSecret()).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  public verifyToken(token: string): { valid: boolean; user?: MobileUserPublic; reason?: string } {
    const raw = String(token || '').replace(/^Bearer\s+/i, '').trim();
    const parts = raw.split('.');
    if (parts.length !== 2) return { valid: false, reason: 'invalid_format' };
    const [body, sig] = parts;
    const expected = crypto.createHmac('sha256', this.getSecret()).update(body).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false, reason: 'bad_signature' };

    let payload: any;
    try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return { valid: false, reason: 'bad_payload' }; }
    if (!payload?.exp || Date.now() > Number(payload.exp)) return { valid: false, reason: 'expired' };

    const user = this.getUserById(Number(payload.uid));
    if (!user || Number(user.is_active) !== 1) return { valid: false, reason: 'inactive' };
    if (Number(user.token_version) !== Number(payload.tv)) return { valid: false, reason: 'revoked' };
    return { valid: true, user };
  }

  public login(usernameRaw: string, password: string, ip = ''): { success: boolean; token?: string; user?: MobileUserPublic; status?: number; error?: string } {
    const username = String(usernameRaw || '').trim().toLowerCase();
    const key = `${ip}:${username}`;
    const lock = this.failedLogins.get(key);
    if (lock && lock.lockUntil > Date.now()) {
      return { success: false, status: 429, error: 'Tài khoản tạm khoá do đăng nhập sai nhiều lần. Thử lại sau.' };
    }

    const db = DatabaseService.getInstance();
    const row = db.queryOne<any>(`SELECT * FROM mobile_users WHERE username = ? LIMIT 1`, [username]);
    if (!row || Number(row.is_active) !== 1 || !bcrypt.compareSync(String(password || ''), String(row.password_hash || ''))) {
      const next = { count: (lock?.count || 0) + 1, lockUntil: 0 };
      if (next.count >= 5) next.lockUntil = Date.now() + 5 * 60_000;
      this.failedLogins.set(key, next);
      this.logAudit({ username, role: row?.role || '', action: 'login', target: 'mobile', ip, status: 'denied', detail: 'Sai thông tin đăng nhập' });
      return { success: false, status: 401, error: 'Sai tên đăng nhập hoặc mật khẩu' };
    }

    this.failedLogins.delete(key);
    const user: MobileUserPublic = {
      id: Number(row.id),
      username: String(row.username),
      display_name: String(row.display_name),
      role: row.role as MobileRole,
      is_active: Number(row.is_active),
      token_version: Number(row.token_version),
      created_at: Number(row.created_at),
      updated_at: Number(row.updated_at),
    };
    const token = this.signToken({
      uid: user.id,
      username: user.username,
      role: user.role,
      tv: user.token_version,
      exp: Date.now() + 12 * 3600_000,
    });
    this.logAudit({ userId: user.id, username: user.username, role: user.role, action: 'login', target: 'mobile', ip, status: 'ok', detail: 'Đăng nhập thành công' });
    return { success: true, token, user };
  }

  public logAudit(entry: { userId?: number; username?: string; role?: string; action: string; target?: string; ip?: string; status?: string; detail?: string }): void {
    try {
      const db = DatabaseService.getInstance();
      db.run(
        `INSERT INTO mobile_audit_logs (user_id, username, role, action, target, ip, status, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [entry.userId ?? null, String(entry.username || ''), String(entry.role || ''), entry.action, String(entry.target || ''), String(entry.ip || ''), String(entry.status || 'ok'), String(entry.detail || ''), Date.now()],
      );
      db.save();
    } catch {}
  }

  public listAuditLogs(limit = 50): any[] {
    return DatabaseService.getInstance().query<any>(
      `SELECT * FROM mobile_audit_logs ORDER BY created_at DESC LIMIT ?`,
      [Math.min(200, Math.max(5, limit))],
    ) || [];
  }
}

export default MobileRemoteService;
