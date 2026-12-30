/**
 * TeamRoutingService.ts
 * Multi-Device / Multi-Staff Round-Robin Routing & Anti-Drop SLA Escalation:
 *  - Automatically assigns incoming customer DMs round-robin to active employees (`conversation_assignments`).
 *  - Watches SLA timeout (e.g. 5 min): if assigned staff A has not replied, automatically reassigns
 *    to next available staff B, records an audit row in `team_sla_events`, emits `ops:slaEscalation`,
 *    and optionally alerts Lark Bot!
 */
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import { automationsPausedAfterRestore } from '../cloudflare/restoreGate';
import Logger from '../../utils/Logger';

export interface TeamRoutingConfig {
  enabled: boolean;
  roundRobinEnabled: boolean;
  slaEscalationEnabled: boolean;
  slaMinutes: number; // default 5 minutes
  notifyLarkOnEscalation: boolean;
  skipGroups: boolean;
  skipMutedAndOthers: boolean;
}

const ROUTING_CONFIG_KEY = 'team_routing_sla_config_v1';

const DEFAULT_ROUTING_CONFIG: TeamRoutingConfig = {
  enabled: false,
  roundRobinEnabled: true,
  slaEscalationEnabled: true,
  slaMinutes: 5,
  notifyLarkOnEscalation: false,
  skipGroups: true,
  skipMutedAndOthers: true,
};

interface ActiveSlaWatch {
  ownerId: string;
  channel: string;
  threadId: string;
  customerName: string;
  assigneeId: string;
  assigneeName: string;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
}

class TeamRoutingService {
  private static instance: TeamRoutingService;
  private started = false;
  private cachedConfig: TeamRoutingConfig | null = null;
  private rrCursor = 0;
  private activeWatches = new Map<string, ActiveSlaWatch>();

  public static getInstance(): TeamRoutingService {
    if (!TeamRoutingService.instance) {
      TeamRoutingService.instance = new TeamRoutingService();
    }
    return TeamRoutingService.instance;
  }

  public getConfig(): TeamRoutingConfig {
    if (this.cachedConfig) return this.cachedConfig;
    try {
      const raw = DatabaseService.getInstance().getSetting(ROUTING_CONFIG_KEY);
      if (raw) {
        this.cachedConfig = { ...DEFAULT_ROUTING_CONFIG, ...JSON.parse(raw) };
        return this.cachedConfig;
      }
    } catch {}
    this.cachedConfig = { ...DEFAULT_ROUTING_CONFIG };
    return this.cachedConfig;
  }

  public saveConfig(partial: Partial<TeamRoutingConfig>): TeamRoutingConfig {
    const cur = this.getConfig();
    const next: TeamRoutingConfig = {
      ...cur,
      ...partial,
      slaMinutes: Math.min(120, Math.max(1, Number(partial.slaMinutes ?? cur.slaMinutes) || 5)),
    };
    this.cachedConfig = next;
    DatabaseService.getInstance().setSetting(ROUTING_CONFIG_KEY, JSON.stringify(next));
    return next;
  }

  public listEmployees(): Array<{ id: string; name: string; role: string; active: boolean }> {
    const db = DatabaseService.getInstance();
    try {
      const rows = db.query<any>(
        `SELECT id, COALESCE(NULLIF(full_name, ''), NULLIF(username, ''), id) AS name, COALESCE(role, 'staff') AS role, COALESCE(is_active, 1) AS is_active
         FROM employees ORDER BY created_at ASC`,
      );
      return (rows || []).map((r) => ({
        id: String(r.id),
        name: String(r.name),
        role: String(r.role),
        active: Number(r.is_active) === 1,
      }));
    } catch {
      return [];
    }
  }

  public listSlaEvents(limit = 50): any[] {
    return DatabaseService.getInstance().query<any>(
      `SELECT * FROM team_sla_events ORDER BY created_at DESC LIMIT ?`,
      [Math.min(200, Math.max(10, limit))],
    );
  }

  public listAssignments(limit = 100): any[] {
    return DatabaseService.getInstance().query<any>(
      `SELECT * FROM conversation_assignments ORDER BY assigned_at DESC LIMIT ?`,
      [Math.min(300, Math.max(10, limit))],
    );
  }

  public start(): void {
    if (this.started) return;
    this.started = true;

    const handleIncoming = (params: {
      ownerId: string;
      channel: string;
      threadId: string;
      isGroup: boolean;
      isSelf: boolean;
      customerName: string;
    }) => {
      const key = `${params.ownerId}::${params.threadId}`;
      if (params.isSelf) {
        const w = this.activeWatches.get(key);
        if (w) {
          clearTimeout(w.timer);
          this.activeWatches.delete(key);
        }
        return;
      }
      if (automationsPausedAfterRestore()) return;
      const cfg = this.getConfig();
      if (!cfg.enabled) return;
      if (cfg.skipGroups && params.isGroup) return;

      const db = DatabaseService.getInstance();
      if (cfg.skipMutedAndOthers) {
        const c = db.queryOne<{ is_muted: number; mute_until: number; is_in_others: number }>(
          `SELECT COALESCE(is_muted,0) AS is_muted, COALESCE(mute_until,0) AS mute_until, COALESCE(is_in_others,0) AS is_in_others
           FROM contacts WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
          [params.ownerId, params.threadId],
        );
        if (c && (c.is_in_others === 1 || c.is_muted === 1 || c.mute_until > Date.now())) return;
      }

      const activeStaff = this.listEmployees().filter((e) => e.active);
      if (activeStaff.length === 0) return;

      let current = db.queryOne<{ assignee_id: string; assignee_name: string }>(
        `SELECT assignee_id, assignee_name FROM conversation_assignments WHERE owner_zalo_id=? AND thread_id=? LIMIT 1`,
        [params.ownerId, params.threadId],
      );

      if (!current && cfg.roundRobinEnabled) {
        const picked = activeStaff[this.rrCursor % activeStaff.length];
        this.rrCursor = (this.rrCursor + 1) % activeStaff.length;
        db.run(
          `INSERT INTO conversation_assignments (owner_zalo_id, thread_id, assignee_id, assignee_name, assigned_at, auto_assigned)
           VALUES (?,?,?,?,?,1)
           ON CONFLICT(owner_zalo_id, thread_id) DO UPDATE SET
             assignee_id=excluded.assignee_id, assignee_name=excluded.assignee_name, assigned_at=excluded.assigned_at`,
          [params.ownerId, params.threadId, picked.id, picked.name, Date.now()],
        );
        current = { assignee_id: picked.id, assignee_name: picked.name };
      }

      if (current && cfg.slaEscalationEnabled && !this.activeWatches.has(key)) {
        const timer = setTimeout(() => {
          this.activeWatches.delete(key);
          void this.escalateSla(params, current!.assignee_id, current!.assignee_name, cfg);
        }, Math.max(1, cfg.slaMinutes) * 60_000);
        (timer as any).unref?.();
        this.activeWatches.set(key, {
          ownerId: params.ownerId,
          channel: params.channel,
          threadId: params.threadId,
          customerName: params.customerName,
          assigneeId: current.assignee_id,
          assigneeName: current.assignee_name,
          startedAt: Date.now(),
          timer,
        });
      }
    };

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
        const db = DatabaseService.getInstance();
        handleIncoming({
          ownerId,
          channel: db.normalizeAIChannel(payload?.channel || msg.channel, ownerId),
          threadId,
          isGroup,
          isSelf: Boolean(msg.isSelf),
          customerName: String(msg.data?.dName || msg.senderName || threadId),
        });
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
        handleIncoming({
          ownerId,
          channel: 'facebook',
          threadId,
          isGroup,
          isSelf: Boolean(msg.isSelf || msg.is_sent || msg.is_self),
          customerName: String(msg.senderName || payload?.contactName || threadId),
        });
      } catch {}
    });
  }

  private async escalateSla(
    params: { ownerId: string; channel: string; threadId: string; customerName: string },
    fromId: string,
    fromName: string,
    cfg: TeamRoutingConfig,
  ): Promise<void> {
    const db = DatabaseService.getInstance();
    const activeStaff = this.listEmployees().filter((e) => e.active);
    const others = activeStaff.filter((e) => e.id !== fromId);
    const nextStaff = others.length > 0 ? others[this.rrCursor % others.length] : null;
    if (nextStaff) {
      this.rrCursor = (this.rrCursor + 1) % Math.max(1, others.length);
      db.run(
        `UPDATE conversation_assignments SET assignee_id=?, assignee_name=?, assigned_at=?, auto_assigned=1
         WHERE owner_zalo_id=? AND thread_id=?`,
        [nextStaff.id, nextStaff.name, Date.now(), params.ownerId, params.threadId],
      );
    }

    db.run(
      `INSERT INTO team_sla_events
       (owner_zalo_id, channel, thread_id, customer_name, from_assignee_id, from_assignee_name, to_assignee_id, to_assignee_name, wait_minutes, reason, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,'sla_timeout',?)`,
      [
        params.ownerId,
        params.channel,
        params.threadId,
        params.customerName,
        fromId,
        fromName,
        nextStaff?.id || '',
        nextStaff?.name || 'Chưa có NV dự phòng',
        cfg.slaMinutes,
        Date.now(),
      ],
    );

    EventBroadcaster.emit('ops:slaEscalation', {
      ownerId: params.ownerId,
      channel: params.channel,
      threadId: params.threadId,
      customerName: params.customerName,
      fromName,
      toName: nextStaff?.name || '',
      waitMinutes: cfg.slaMinutes,
    });

    if (cfg.notifyLarkOnEscalation) {
      try {
        const webhookUrl = String(db.getSetting('lark_webhook_url') || db.getSetting('ai_lark_webhook_url') || '').trim();
        if (webhookUrl) {
          const axios = require('axios');
          await axios.post(webhookUrl, {
            msg_type: 'text',
            content: {
              text: `[Cảnh báo SLA] Khách "${params.customerName}" (${params.channel.toUpperCase()}) chờ quá ${cfg.slaMinutes} phút (NV: ${fromName})${nextStaff ? ` → Đã tự chuyển sang ${nextStaff.name}` : ''}.`,
            },
          }, { timeout: 8000 });
        }
      } catch (err: any) {
        Logger.debug(`[TeamRouting] Lark alert skipped: ${err?.message || err}`);
      }
    }
  }
}

export default TeamRoutingService;
