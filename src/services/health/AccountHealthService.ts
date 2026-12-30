/**
 * AccountHealthService.ts
 * Unified Account Health Radar across ALL connected & saved accounts:
 *  - Zalo Personal / Business
 *  - Facebook Personal (E2EE) & Facebook Fanpage (E2EE)
 *  - Telegram Personal & Telegram Bot
 * Aggregates live connection status, E2EE bridge state, cookie freshness warning, active platform rate limits,
 * proxy status, and calculates a 0-100 health score per account with 1-click reconnect.
 */
import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';

export interface AccountHealthItem {
  accountId: string;
  name: string;
  avatarUrl: string;
  channel: string;
  subType: 'zalo' | 'fb_personal' | 'fb_fanpage' | 'telegram_user' | 'telegram_bot';
  isActive: boolean;
  connected: boolean;
  e2eeStatus?: string;
  proxyName: string;
  activeRateLimits: number;
  lastLimitMessage: string;
  cookieAgeDays: number;
  healthScore: number;
  statusLevel: 'healthy' | 'warning' | 'critical' | 'offline';
  warnings: string[];
}

class AccountHealthService {
  private static instance: AccountHealthService;

  public static getInstance(): AccountHealthService {
    if (!AccountHealthService.instance) {
      AccountHealthService.instance = new AccountHealthService();
    }
    return AccountHealthService.instance;
  }

  public getHealthSnapshot(): {
    summary: { total: number; online: number; warning: number; critical: number; offline: number };
    accounts: AccountHealthItem[];
    checkedAt: number;
  } {
    const db = DatabaseService.getInstance();
    const rawAccounts = db.getAccounts();
    const fbAccounts = db.getFBAccounts();
    const fbByPublicId = new Map<string, any>();
    for (const f of fbAccounts) {
      if (f.facebook_id) fbByPublicId.set(String(f.facebook_id), f);
      if (f.id) fbByPublicId.set(String(f.id), f);
    }

    const proxyMap = new Map<number, string>();
    try {
      const proxies = db.query<any>(`SELECT id, name, host, port FROM proxies`);
      for (const p of proxies || []) proxyMap.set(Number(p.id), p.name || `${p.host}:${p.port}`);
    } catch {}

    const now = Date.now();
    const items: AccountHealthItem[] = [];

    for (const acc of rawAccounts) {
      const id = String(acc.zalo_id);
      const ch = String(acc.channel || 'zalo');
      const isActive = Number(acc.is_active) === 1;
      const warnings: string[] = [];
      let connected = false;
      let e2eeStatus: string | undefined;
      let subType: AccountHealthItem['subType'] = 'zalo';
      let cookieAgeDays = 0;

      if (ch === 'facebook') {
        const fbRec = fbByPublicId.get(id);
        subType = fbRec?.account_type === 'fanpage' || Number((acc as any).is_business) === 1 ? 'fb_fanpage' : 'fb_personal';
        const svc = FacebookConnectionManager.get(fbRec?.id || id) || FacebookConnectionManager.get(id);
        connected = Boolean(svc && (svc as any).getStatus?.() === 'connected');
        e2eeStatus = svc ? String((svc as any).getE2EEStatus?.() || 'disconnected') : 'disconnected';
        if (connected && e2eeStatus !== 'connected') {
          warnings.push('Cầu nối mã hoá E2EE chưa kết nối (tin nhắn riêng tư E2EE có thể bị trễ)');
        }
        const updatedAt = Number(fbRec?.updated_at || fbRec?.last_cookie_check || 0);
        if (updatedAt > 0) cookieAgeDays = Math.floor((now - updatedAt) / 86400_000);
        if (cookieAgeDays >= 25) warnings.push(`Cookie đã dùng ${cookieAgeDays} ngày — nên làm mới để tránh ngắt phiên`);
      } else if (ch === 'telegram_user' || ch === 'telegram_bot' || ch === 'telegram') {
        subType = ch === 'telegram_bot' ? 'telegram_bot' : 'telegram_user';
        try {
          const tg = require('../telegram/TelegramUserListener');
          connected = Boolean(tg.isAccountConnected?.(id) ?? isActive);
        } catch {
          connected = isActive;
        }
      } else {
        subType = 'zalo';
        const conn = ConnectionManager.getConnection(id);
        connected = Boolean(conn?.connected);
        const createdMs = acc.created_at ? new Date(acc.created_at).getTime() : 0;
        if (createdMs > 0) cookieAgeDays = Math.floor((now - createdMs) / 86400_000);
      }

      // Check active unresolved rate limits within the last 24h
      let activeRateLimits = 0;
      let lastLimitMessage = '';
      try {
        const limits = db.query<any>(
          `SELECT message, reset_at FROM platform_rate_limits
           WHERE owner_zalo_id = ? AND resolved = 0 AND hit_at >= ?
           ORDER BY hit_at DESC LIMIT 5`,
          [id, now - 86400_000],
        );
        const active = (limits || []).filter((l) => !l.reset_at || Number(l.reset_at) > now);
        activeRateLimits = active.length;
        if (active[0]?.message) {
          lastLimitMessage = String(active[0].message);
          warnings.push(`Đang có ${activeRateLimits} giới hạn nền tảng: ${lastLimitMessage.slice(0, 80)}`);
        }
      } catch {}

      if (isActive && !connected) {
        warnings.unshift('Tài khoản đang mất kết nối — bấm Kết nối lại để khôi phục');
      }

      let healthScore = 100;
      if (!isActive) healthScore = 0;
      else {
        if (!connected) healthScore -= 55;
        if (activeRateLimits > 0) healthScore -= Math.min(35, activeRateLimits * 15);
        if (ch === 'facebook' && connected && e2eeStatus !== 'connected') healthScore -= 15;
        if (cookieAgeDays >= 25) healthScore -= 10;
        healthScore = Math.max(10, healthScore);
      }

      const statusLevel: AccountHealthItem['statusLevel'] =
        !isActive ? 'offline' : healthScore < 55 ? 'critical' : healthScore < 85 ? 'warning' : 'healthy';

      items.push({
        accountId: id,
        name: String(acc.full_name || id),
        avatarUrl: String(acc.avatar_url || ''),
        channel: ch,
        subType,
        isActive,
        connected,
        e2eeStatus,
        proxyName: (acc as any).proxy_id ? (proxyMap.get(Number((acc as any).proxy_id)) || `Proxy #${(acc as any).proxy_id}`) : 'Trực tiếp (Không proxy)',
        activeRateLimits,
        lastLimitMessage,
        cookieAgeDays,
        healthScore,
        statusLevel,
        warnings,
      });
    }

    const summary = {
      total: items.length,
      online: items.filter((i) => i.connected).length,
      warning: items.filter((i) => i.statusLevel === 'warning').length,
      critical: items.filter((i) => i.statusLevel === 'critical').length,
      offline: items.filter((i) => i.statusLevel === 'offline').length,
    };

    return { summary, accounts: items, checkedAt: now };
  }
}

export default AccountHealthService;
