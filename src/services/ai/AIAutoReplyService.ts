/**
 * AIAutoReplyService.ts
 * 3-Mode Intelligent AI Auto-Reply Engine across Zalo, Telegram, and Facebook (Personal E2EE + Fanpage):
 *  - Mode 1 (In Work Hours): Copilot mode — AI only drafts suggestions for 1-click staff approval.
 *  - Mode 2 (Anti-Drop SLA Fallback): If staff does not reply within `slaMinutes` (default 3 min), AI sends a polite holding/care reply.
 *  - Mode 3 (After Hours, e.g. 21:00 - 08:00): AI autonomously answers customer 1:1 DMs using RAG + learned memories per channel.
 * Strictly skips group chats, muted chats, "Khác" folder chats, and enforces per-thread cooldown.
 */
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';
import { automationsPausedAfterRestore } from '../cloudflare/restoreGate';
import Logger from '../../utils/Logger';

export interface AIAutoReplyConfig {
  enabled: boolean;
  workStartHour: number; // default 8 (08:00)
  workEndHour: number;   // default 21 (21:00)
  copilotDuringWorkHours: boolean;
  slaFallbackEnabled: boolean;
  slaMinutes: number; // default 3 minutes
  slaFallbackMessage: string;
  afterHoursEnabled: boolean;
  afterHoursFallbackMessage: string;
  cooldownMinutes: number; // min gap between two AI auto-replies to same customer
  channels: { zalo: boolean; facebook: boolean; telegram: boolean };
  skipGroups: boolean;
  skipMutedAndOthers: boolean;
}

const CONFIG_KEY = 'ai_auto_reply_config_v1';

const DEFAULT_CONFIG: AIAutoReplyConfig = {
  enabled: false,
  workStartHour: 8,
  workEndHour: 21,
  copilotDuringWorkHours: true,
  slaFallbackEnabled: true,
  slaMinutes: 3,
  slaFallbackMessage: 'Dạ em đã nhận được tin nhắn của anh/chị ạ! Nhân viên tư vấn bên em đang kiểm tra thông tin và sẽ phản hồi ngay trong ít phút nữa nhé.',
  afterHoursEnabled: true,
  afterHoursFallbackMessage: 'Dạ hiện đang ngoài giờ hành chính, em đã ghi nhận yêu cầu của anh/chị và sẽ gửi thông tin chi tiết cũng như báo chuyên viên hỗ trợ sớm nhất sáng mai ạ!',
  cooldownMinutes: 15,
  channels: { zalo: true, facebook: true, telegram: true },
  skipGroups: true,
  skipMutedAndOthers: true,
};

interface PendingSlaJob {
  ownerId: string;
  channel: 'zalo' | 'facebook' | 'telegram';
  threadId: string;
  customerName: string;
  customerMessage: string;
  receivedAt: number;
  timer: ReturnType<typeof setTimeout>;
}

class AIAutoReplyService {
  private static instance: AIAutoReplyService;
  private started = false;
  private cachedConfig: AIAutoReplyConfig | null = null;
  private pendingSla = new Map<string, PendingSlaJob>();
  private lastRepliedAt = new Map<string, number>();

  public static getInstance(): AIAutoReplyService {
    if (!AIAutoReplyService.instance) {
      AIAutoReplyService.instance = new AIAutoReplyService();
    }
    return AIAutoReplyService.instance;
  }

  public getConfig(): AIAutoReplyConfig {
    if (this.cachedConfig) return this.cachedConfig;
    try {
      const raw = DatabaseService.getInstance().getSetting(CONFIG_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        this.cachedConfig = {
          ...DEFAULT_CONFIG,
          ...p,
          channels: { ...DEFAULT_CONFIG.channels, ...(p.channels || {}) },
        };
        return this.cachedConfig;
      }
    } catch {}
    this.cachedConfig = { ...DEFAULT_CONFIG, channels: { ...DEFAULT_CONFIG.channels } };
    return this.cachedConfig;
  }

  public saveConfig(partial: Partial<AIAutoReplyConfig>): AIAutoReplyConfig {
    const cur = this.getConfig();
    const next: AIAutoReplyConfig = {
      ...cur,
      ...partial,
      workStartHour: Math.min(23, Math.max(0, Number(partial.workStartHour ?? cur.workStartHour) || 8)),
      workEndHour: Math.min(23, Math.max(0, Number(partial.workEndHour ?? cur.workEndHour) || 21)),
      slaMinutes: Math.min(60, Math.max(1, Number(partial.slaMinutes ?? cur.slaMinutes) || 3)),
      cooldownMinutes: Math.min(240, Math.max(2, Number(partial.cooldownMinutes ?? cur.cooldownMinutes) || 15)),
      channels: { ...cur.channels, ...(partial.channels || {}) },
    };
    this.cachedConfig = next;
    DatabaseService.getInstance().setSetting(CONFIG_KEY, JSON.stringify(next));
    return next;
  }

  public isWithinWorkHours(cfg: AIAutoReplyConfig, date = new Date()): boolean {
    const h = date.getHours();
    if (cfg.workStartHour <= cfg.workEndHour) {
      return h >= cfg.workStartHour && h < cfg.workEndHour;
    }
    return h >= cfg.workStartHour || h < cfg.workEndHour;
  }

  public listLogs(limit = 50): any[] {
    return DatabaseService.getInstance().query<any>(
      `SELECT * FROM ai_auto_reply_logs ORDER BY created_at DESC LIMIT ?`,
      [Math.min(200, Math.max(10, limit))],
    );
  }

  public start(): void {
    if (this.started) return;
    this.started = true;

    EventBroadcaster.onBeforeSend('event:message', (payload: any) => {
      try {
        const cfg = this.getConfig();
        if (!cfg.enabled) return;
        const ownerId = String(payload?.zaloId || '');
        const msg = payload?.message;
        if (!ownerId || !msg) return;
        const isGroup = Number(msg.type) === 1;
        if (cfg.skipGroups && isGroup) return;
        const threadId = String(msg.threadId || msg.data?.idTo || msg.data?.uidFrom || '');
        if (!threadId) return;
        const isSelf = Boolean(msg.isSelf);
        const key = `${ownerId}::${threadId}`;
        if (isSelf) {
          this.cancelPendingSla(key);
          return;
        }
        const text = typeof msg.data?.content === 'string'
          ? msg.data.content
          : (typeof msg.content === 'string' ? msg.content : '');
        if (!text || text.trim().length < 2) return;
        const db = DatabaseService.getInstance();
        const ch = db.normalizeAIChannel(payload?.channel || msg.channel, ownerId);
        const customerName = String(msg.data?.dName || msg.senderName || threadId);
        this.onCustomerMessage({ ownerId, channel: ch, threadId, isGroup, customerName, text });
      } catch {}
    });

    EventBroadcaster.onBeforeSend('fb:onMessage', (payload: any) => {
      try {
        const cfg = this.getConfig();
        if (!cfg.enabled) return;
        const ownerId = String(payload?.fbAccountId || payload?.facebookId || payload?.accountId || '');
        const msg = payload?.message || payload;
        if (!ownerId || !msg) return;
        const isGroup = msg.type === 'group' || msg.isGroup === true;
        if (cfg.skipGroups && isGroup) return;
        const threadId = String(msg.threadId || msg.thread_id || '');
        if (!threadId) return;
        const isSelf = Boolean(msg.isSelf || msg.is_sent || msg.is_self);
        const key = `${ownerId}::${threadId}`;
        if (isSelf) {
          this.cancelPendingSla(key);
          return;
        }
        const text = String(msg.content || msg.body || msg.text || '').trim();
        if (text.length < 2) return;
        const customerName = String(msg.senderName || payload?.contactName || threadId);
        this.onCustomerMessage({ ownerId, channel: 'facebook', threadId, isGroup, customerName, text });
      } catch {}
    });
  }

  private cancelPendingSla(key: string): void {
    const job = this.pendingSla.get(key);
    if (job) {
      clearTimeout(job.timer);
      this.pendingSla.delete(key);
    }
  }

  private onCustomerMessage(params: {
    ownerId: string;
    channel: 'zalo' | 'facebook' | 'telegram';
    threadId: string;
    isGroup: boolean;
    customerName: string;
    text: string;
  }): void {
    if (automationsPausedAfterRestore()) return;
    const cfg = this.getConfig();
    if (!cfg.enabled) return;
    if (!cfg.channels[params.channel]) return;
    if (cfg.skipGroups && params.isGroup) return;
    if (!params.text || params.text.trim().length < 2) return;

    const db = DatabaseService.getInstance();
    if (cfg.skipMutedAndOthers) {
      const c = db.queryOne<{ is_muted: number; mute_until: number; is_in_others: number }>(
        `SELECT COALESCE(is_muted,0) AS is_muted, COALESCE(mute_until,0) AS mute_until, COALESCE(is_in_others,0) AS is_in_others
         FROM contacts WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
        [params.ownerId, params.threadId],
      );
      if (c && (c.is_in_others === 1 || c.is_muted === 1 || c.mute_until > Date.now())) return;
    }

    const key = `${params.ownerId}::${params.threadId}`;
    const last = this.lastRepliedAt.get(key) || 0;
    if (Date.now() - last < cfg.cooldownMinutes * 60_000) return;

    const inWorkHours = this.isWithinWorkHours(cfg);
    if (!inWorkHours && cfg.afterHoursEnabled) {
      // Mode 3: After-hours autonomous reply (short natural 4s delay)
      this.cancelPendingSla(key);
      const timer = setTimeout(() => {
        this.pendingSla.delete(key);
        void this.executeAutoReply(params, 'after_hours', cfg);
      }, 4_000);
      (timer as any).unref?.();
      this.pendingSla.set(key, { ...params, customerMessage: params.text, receivedAt: Date.now(), timer });
    } else if (inWorkHours && cfg.slaFallbackEnabled) {
      // Mode 2: Anti-drop SLA fallback during work hours
      this.cancelPendingSla(key);
      const delayMs = Math.max(1, cfg.slaMinutes) * 60_000;
      const timer = setTimeout(() => {
        this.pendingSla.delete(key);
        void this.executeAutoReply(params, 'sla_fallback', cfg);
      }, delayMs);
      (timer as any).unref?.();
      this.pendingSla.set(key, { ...params, customerMessage: params.text, receivedAt: Date.now(), timer });
    }
  }

  private async executeAutoReply(
    params: { ownerId: string; channel: 'zalo' | 'facebook' | 'telegram'; threadId: string; customerName: string; text: string },
    mode: 'after_hours' | 'sla_fallback',
    cfg: AIAutoReplyConfig,
  ): Promise<void> {
    const key = `${params.ownerId}::${params.threadId}`;
    const db = DatabaseService.getInstance();
    let replyText = mode === 'sla_fallback' ? cfg.slaFallbackMessage : cfg.afterHoursFallbackMessage;

    // Generate contextual reply using AI + RAG knowledge base for after_hours mode
    if (mode === 'after_hours') {
      try {
        const AIAssistantService = require('./AIAssistantService').default;
        const KnowledgeRagService = require('./KnowledgeRagService').default;
        const rag = KnowledgeRagService.getInstance().buildContextBlock(params.text, {
          channel: params.channel,
          ownerZaloId: params.ownerId,
          threadId: params.threadId,
        });
        const aiSvc = AIAssistantService.getInstance();
        const prompt =
          `Bạn đang trực ca CSKH ngoài giờ hành chính trên kênh ${params.channel.toUpperCase()}.\n` +
          `Hãy trả lời khách hàng "${params.customerName}" một cách lịch sự, tự nhiên, ngắn gọn (2-4 câu) dựa trên tri thức nội bộ dưới đây (không bịa giá nếu không có trong tri thức).\n` +
          (rag?.contextText ? `\nTri thức nội bộ:\n${rag.contextText}\n` : '') +
          `\nTin nhắn khách hàng: "${params.text.slice(0, 600)}"`;
        const assistant = aiSvc.getDefaultAssistant() || aiSvc.listAssistants().find((a: any) => a.enabled);
        if (assistant?.enabled) {
          const res = await aiSvc.chat(
            assistant.id,
            [{ role: 'user', content: prompt }],
            false,
            600,
            { channel: params.channel, accountId: params.ownerId, feature: 'auto_reply' },
          );
          if (res?.result && String(res.result).trim().length >= 8) {
            replyText = String(res.result).trim().slice(0, 1200);
          }
        }
      } catch (err: any) {
        Logger.debug(`[AIAutoReply] LLM fallback to template: ${err?.message || err}`);
      }
    }

    let status = 'sent';
    let errorMsg = '';
    try {
      await this.sendChannelText(params.channel, params.ownerId, params.threadId, replyText);
      this.lastRepliedAt.set(key, Date.now());
    } catch (err: any) {
      status = 'failed';
      errorMsg = String(err?.message || err);
    }

    db.run(
      `INSERT INTO ai_auto_reply_logs (owner_zalo_id, channel, thread_id, customer_name, mode, customer_message, reply_text, status, error, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [params.ownerId, params.channel, params.threadId, params.customerName, mode, params.text.slice(0, 500), replyText, status, errorMsg, Date.now()],
    );
    EventBroadcaster.emit('ops:aiAutoReplySent', { channel: params.channel, threadId: params.threadId, mode, status });
  }

  private async sendChannelText(channel: 'zalo' | 'facebook' | 'telegram', ownerId: string, threadId: string, text: string): Promise<void> {
    if (channel === 'zalo') {
      const conn = ConnectionManager.getConnection(ownerId);
      if (!conn?.api) throw new Error('Tài khoản Zalo chưa online');
      await conn.api.sendMessage({ msg: text }, threadId, 0);
      return;
    }
    if (channel === 'facebook') {
      const db = DatabaseService.getInstance();
      const fbAcc = db.getFBAccountByFacebookId(ownerId) || db.getFBAccount(ownerId);
      const svc = FacebookConnectionManager.get(fbAcc?.id || ownerId) || FacebookConnectionManager.get(ownerId);
      if (!svc) throw new Error('Tài khoản Facebook chưa online');
      await (svc as any).sendMessage(threadId, text);
      return;
    }
    if (channel === 'telegram') {
      const tg = require('../telegram/TelegramUserListener');
      if (typeof tg.sendMessage === 'function') {
        await tg.sendMessage(ownerId, threadId, text);
        return;
      }
      throw new Error('Telegram listener chưa sẵn sàng');
    }
  }
}

export default AIAutoReplyService;
