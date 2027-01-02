/**
 * AccountHealthService.ts
 * Unified Account Health Radar across ALL connected & saved accounts:
 *  - Zalo Personal / Business
 *  - Facebook Personal (E2EE) & Facebook Fanpage (E2EE)
 *  - Telegram Personal & Telegram Bot
 * Aggregates live connection status, listener liveness, E2EE bridge state, cookie freshness warning,
 * active platform rate limits, warm-up daily quota, hourly queue tokens, proxy status, and calculates
 * a 0-100 health score per account with proactive background monitoring (`ops:healthUpdated`).
 */
import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

export interface AccountHealthItem {
  accountId: string;
  name: string;
  avatarUrl: string;
  channel: string;
  subType: 'zalo' | 'fb_personal' | 'fb_fanpage' | 'telegram_user' | 'telegram_bot';
  isActive: boolean;
  connected: boolean;
  listenerActive: boolean;
  e2eeStatus?: string;
  proxyName: string;
  activeRateLimits: number;
  lastLimitMessage: string;
  cookieAgeDays: number;
  warmupDailySent: number;
  warmupDailyCap: number;
  warmupUsagePct: number;
  hourlyTokensRemaining: number;
  hourlyTokensMax: number;
  healthScore: number;
  statusLevel: 'healthy' | 'warning' | 'critical' | 'offline';
  warnings: string[];
}

class AccountHealthService {
  private static instance: AccountHealthService;
  private monitorTimer: ReturnType<typeof setInterval> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private hooksAttached = false;

  public static getInstance(): AccountHealthService {
    if (!AccountHealthService.instance) {
      AccountHealthService.instance = new AccountHealthService();
    }
    return AccountHealthService.instance;
  }

  public startHealthMonitor(intervalMs = 60_000): void {
    if (this.monitorTimer) return;
    const emitDebounced = () => {
      if (this.debounceTimer) return;
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        try {
          EventBroadcaster.emit('ops:healthUpdated', this.getHealthSnapshot());
        } catch {}
      }, 1_500);
    };
    if (!this.hooksAttached) {
      this.hooksAttached = true;
      for (const ev of ['event:connected', 'event:disconnected', 'event:listenerDead', 'crm:rateLimitHit']) {
        try { EventBroadcaster.onBeforeSend(ev, emitDebounced); } catch {}
      }
    }
    this.monitorTimer = setInterval(() => {
      try {
        EventBroadcaster.emit('ops:healthUpdated', this.getHealthSnapshot());
      } catch (err: any) {
        Logger.warn(`[AccountHealth] monitor tick error: ${err?.message || err}`);
      }
    }, intervalMs);
    Logger.log(`[AccountHealth] Started proactive health monitor (${Math.round(intervalMs / 1000)}s interval)`);
  }

  public stopHealthMonitor(): void {
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  public getHealthSnapshot(): {
    summary: { total: number; online: number; warning: number; critical: number; offline: number; rateLimited: number };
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

    let CRMQueueRef: any = null;
    let ProtectionRef: any = null;
    try { CRMQueueRef = require('../crm/CRMQueueService').default?.getInstance?.(); } catch {}
    try { ProtectionRef = require('../crm/AccountProtectionService').default?.getInstance?.(); } catch {}

    const now = Date.now();
    const items: AccountHealthItem[] = [];

    for (const acc of rawAccounts) {
      const id = String(acc.zalo_id);
      const ch = String(acc.channel || 'zalo');
      const isActive = Number(acc.is_active) === 1;
      const warnings: string[] = [];
      let connected = false;
      let listenerActive = false;
      let e2eeStatus: string | undefined;
      let subType: AccountHealthItem['subType'] = 'zalo';
      let cookieAgeDays = 0;

      if (ch === 'facebook') {
        const fbRec = fbByPublicId.get(id);
        subType = fbRec?.account_type === 'fanpage' || Number((acc as any).is_business) === 1 ? 'fb_fanpage' : 'fb_personal';
        const svc = FacebookConnectionManager.get(fbRec?.id || id) || FacebookConnectionManager.get(id);
        connected = Boolean(svc && (svc as any).getStatus?.() === 'connected');
        listenerActive = connected;
        e2eeStatus = svc ? String((svc as any).getE2EEStatus?.() || 'disconnected') : 'disconnected';
        if (connected && e2eeStatus !== 'connected') {
          warnings.push('Cầu nối mã hoá E2EE chưa kết nối (tin nhắn riêng tư E2EE có thể bị trễ)');
        }
        const updatedAt = Number(fbRec?.updated_at || fbRec?.last_cookie_check || 0);
        if (updatedAt > 0) cookieAgeDays = Math.floor((now - updatedAt) / 86400_000);
        if (cookieAgeDays >= 25) warnings.push(`Cookie Facebook đã dùng ${cookieAgeDays} ngày — nên làm mới để tránh ngắt phiên`);
      } else if (ch === 'telegram_bot') {
        subType = 'telegram_bot';
        try {
          const tgBot = require('../telegram/bot/TelegramBotChannelService');
          connected = Boolean(tgBot.isBotActive?.(id) ?? isActive);
        } catch {
          connected = isActive;
        }
        listenerActive = connected;
      } else if (ch === 'telegram_user' || ch === 'telegram') {
        subType = 'telegram_user';
        try {
          const tg = require('../telegram/TelegramUserListener');
          connected = Boolean(tg.isAccountConnected?.(id) ?? false);
        } catch {
          connected = isActive;
        }
        listenerActive = connected;
      } else {
        subType = 'zalo';
        const conn = ConnectionManager.getConnection(id);
        connected = Boolean(conn?.connected);
        listenerActive = Boolean((conn as any)?.listenerActive ?? conn?.connected);
        const lastLoginMs = Number((acc as any).updated_at || acc.created_at || 0);
        if (lastLoginMs > 0) cookieAgeDays = Math.floor((now - lastLoginMs) / 86400_000);
        if (connected && !listenerActive) {
          warnings.push('Listener thời gian thực đang ngắt — có thể bỏ sót tin nhắn đến');
        }
        if (cookieAgeDays >= 45) {
          warnings.push(`Phiên Zalo đã đăng nhập ${cookieAgeDays} ngày — cân nhắc làm mới nếu hay rớt`);
        }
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

      // Warm-up daily quota & hourly queue token bucket
      let warmupDailySent = 0;
      let warmupDailyCap = 0;
      let warmupUsagePct = 0;
      if (ProtectionRef && ch === 'zalo') {
        try {
          const w = ProtectionRef.getAccountWarmupStatus?.(id);
          if (w && w.enabled) {
            warmupDailySent = Number(w.sentToday) || 0;
            warmupDailyCap = Number(w.effectiveDailyCap) || 0;
            if (warmupDailyCap > 0) {
              warmupUsagePct = Math.min(100, Math.round((warmupDailySent / warmupDailyCap) * 100));
              if (warmupUsagePct >= 100) warnings.push(`Đã chạm hạn mức Warm-up ngày (${warmupDailySent}/${warmupDailyCap})`);
              else if (warmupUsagePct >= 80) warnings.push(`Sắp chạm hạn mức Warm-up ngày (${warmupDailySent}/${warmupDailyCap} · ${warmupUsagePct}%)`);
            }
          }
        } catch {}
      }

      let hourlyTokensRemaining = 60;
      let hourlyTokensMax = 60;
      if (CRMQueueRef?.getStatus) {
        try {
          const qs = CRMQueueRef.getStatus(id);
          if (qs && typeof qs.tokens === 'number') {
            hourlyTokensRemaining = qs.tokens;
            hourlyTokensMax = Number(qs.maxTokens) || 60;
            if (hourlyTokensRemaining <= 5) {
              warnings.push(`Sắp hết lượt gửi giờ (${hourlyTokensRemaining}/${hourlyTokensMax} token)`);
            }
          }
        } catch {}
      }

      if (isActive && !connected) {
        warnings.unshift('Tài khoản đang mất kết nối — bấm Kết nối lại để khôi phục');
      }

      let healthScore = 100;
      if (!isActive) healthScore = 0;
      else {
        if (!connected) healthScore -= 55;
        else if (!listenerActive) healthScore -= 25;
        if (activeRateLimits > 0) healthScore -= Math.min(35, activeRateLimits * 15);
        if (warmupUsagePct >= 100) healthScore -= 15;
        else if (warmupUsagePct >= 80) healthScore -= 5;
        if (ch === 'facebook' && connected && e2eeStatus !== 'connected') healthScore -= 15;
        if ((ch === 'facebook' && cookieAgeDays >= 25) || (ch === 'zalo' && cookieAgeDays >= 45)) healthScore -= 10;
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
        listenerActive,
        e2eeStatus,
        proxyName: (acc as any).proxy_id ? (proxyMap.get(Number((acc as any).proxy_id)) || `Proxy #${(acc as any).proxy_id}`) : 'Trực tiếp (Không proxy)',
        activeRateLimits,
        lastLimitMessage,
        cookieAgeDays,
        warmupDailySent,
        warmupDailyCap,
        warmupUsagePct,
        hourlyTokensRemaining,
        hourlyTokensMax,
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
      rateLimited: items.filter((i) => i.activeRateLimits > 0).length,
    };

    return { summary, accounts: items, checkedAt: now };
  }
}

export default AccountHealthService;
