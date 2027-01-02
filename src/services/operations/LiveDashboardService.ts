/**
 * LiveDashboardService.ts (ZAGO15 #12)
 * Real-time unified command-center snapshot across ALL accounts (Zalo, Facebook, Telegram):
 *  - online / offline / listener / E2EE / healthScore / rate limits / warm-up / hourly tokens
 *  - unread conversations
 *  - msgs/hr (rolling 60 min inbound & outbound)
 *  - hot leads count
 *  - active campaigns count
 *  - today's attributed revenue (`crm_orders`)
 *  - ring-buffer live event feed pushed via `ops:liveDashboardEvent`
 */
import DatabaseService from '../database/DatabaseService';
import AccountHealthService from '../health/AccountHealthService';
import EventBroadcaster from '../event/EventBroadcaster';

export interface LiveDashboardEvent {
  id: string;
  ts: number;
  kind: 'message' | 'hot_lead' | 'rate_limit' | 'disconnect' | 'connected' | 'sla' | 'campaign' | 'order';
  channel: string;
  accountId: string;
  title: string;
  detail: string;
}

const MAX_EVENTS = 60;

class LiveDashboardService {
  private static instance: LiveDashboardService;
  private events: LiveDashboardEvent[] = [];
  private hooksInstalled = false;

  public static getInstance(): LiveDashboardService {
    if (!LiveDashboardService.instance) {
      LiveDashboardService.instance = new LiveDashboardService();
    }
    return LiveDashboardService.instance;
  }

  public pushEvent(evt: Omit<LiveDashboardEvent, 'id' | 'ts'>): LiveDashboardEvent {
    const full: LiveDashboardEvent = {
      ...evt,
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
    };
    this.events.unshift(full);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    try { EventBroadcaster.emit('ops:liveDashboardEvent', full); } catch {}
    return full;
  }

  public start(): void {
    if (this.hooksInstalled) return;
    this.hooksInstalled = true;
    try {
      EventBroadcaster.onBeforeSend('crm:leadScored', (p: any) => {
        if (p?.lead?.tier === 'hot') {
          this.pushEvent({
            kind: 'hot_lead',
            channel: p.lead.channel || 'zalo',
            accountId: p.lead.owner_zalo_id || '',
            title: `Khách NÓNG: ${p.lead.display_name}`,
            detail: `Điểm ${p.lead.score}/100 · ${p.lead.intent_summary || ''}`.slice(0, 120),
          });
        }
      });
      EventBroadcaster.onBeforeSend('crm:rateLimitHit', (p: any) => {
        if (p?.resolved) return;
        this.pushEvent({
          kind: 'rate_limit',
          channel: p?.record?.channel || 'zalo',
          accountId: p?.zaloId || '',
          title: 'Cảnh báo giới hạn tốc độ',
          detail: String(p?.record?.message || 'Chạm giới hạn gửi').slice(0, 120),
        });
      });
      EventBroadcaster.onBeforeSend('event:disconnected', (p: any) => {
        this.pushEvent({
          kind: 'disconnect',
          channel: 'zalo',
          accountId: String(p?.zaloId || ''),
          title: 'Tài khoản mất kết nối',
          detail: String(p?.reason || 'disconnected'),
        });
      });
      EventBroadcaster.onBeforeSend('ops:slaEscalation', (p: any) => {
        this.pushEvent({
          kind: 'sla',
          channel: p?.channel || 'zalo',
          accountId: String(p?.ownerZaloId || ''),
          title: 'Chuyển ca SLA quá hạn',
          detail: `Hội thoại ${p?.threadId || ''} → ${p?.newAssigneeName || ''}`,
        });
      });
    } catch {}
  }

  public getSnapshot() {
    const db = DatabaseService.getInstance();
    const health = AccountHealthService.getInstance().getHealthSnapshot();
    const now = Date.now();
    const hourAgo = now - 3600_000;
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);

    let msgsLastHourIn = 0;
    let msgsLastHourOut = 0;
    let hotLeadsCount = 0;
    let activeCampaignsCount = 0;
    let todayRevenueVnd = 0;
    let todayOrdersCount = 0;
    let overdueSlaCount = 0;
    const perAccountMetrics: Record<string, { unread: number; msgsIn1h: number; msgsOut1h: number; hotLeads: number }> = {};

    for (const acc of health.accounts) {
      perAccountMetrics[acc.accountId] = { unread: 0, msgsIn1h: 0, msgsOut1h: 0, hotLeads: 0 };
    }

    try {
      const msgRows = (db as any).query(
        `SELECT owner_zalo_id,
                SUM(CASE WHEN is_sent = 0 THEN 1 ELSE 0 END) AS msg_in,
                SUM(CASE WHEN is_sent = 1 THEN 1 ELSE 0 END) AS msg_out
         FROM messages
         WHERE timestamp >= ?
         GROUP BY owner_zalo_id`,
        [hourAgo],
      ) as Array<{ owner_zalo_id: string; msg_in: number; msg_out: number }>;
      for (const r of msgRows || []) {
        const id = String(r.owner_zalo_id);
        const mIn = Number(r.msg_in) || 0;
        const mOut = Number(r.msg_out) || 0;
        msgsLastHourIn += mIn;
        msgsLastHourOut += mOut;
        if (perAccountMetrics[id]) {
          perAccountMetrics[id].msgsIn1h = mIn;
          perAccountMetrics[id].msgsOut1h = mOut;
        }
      }
    } catch {}

    try {
      const unreadRows = (db as any).query(
        `SELECT owner_zalo_id, COUNT(*) AS cnt FROM contacts WHERE unread_count > 0 GROUP BY owner_zalo_id`,
      ) as Array<{ owner_zalo_id: string; cnt: number }>;
      for (const r of unreadRows || []) {
        const id = String(r.owner_zalo_id);
        if (perAccountMetrics[id]) perAccountMetrics[id].unread = Number(r.cnt) || 0;
      }
    } catch {}

    try {
      const leadRows = (db as any).query(
        `SELECT owner_zalo_id, COUNT(*) AS cnt FROM crm_lead_scores WHERE tier = 'hot' GROUP BY owner_zalo_id`,
      ) as Array<{ owner_zalo_id: string; cnt: number }>;
      for (const r of leadRows || []) {
        const id = String(r.owner_zalo_id);
        const c = Number(r.cnt) || 0;
        hotLeadsCount += c;
        if (perAccountMetrics[id]) perAccountMetrics[id].hotLeads = c;
      }
    } catch {}

    try {
      const camp = (db as any).queryOne(`SELECT COUNT(*) AS cnt FROM crm_campaigns WHERE status = 'active'`);
      activeCampaignsCount = Number(camp?.cnt) || 0;
    } catch {}

    try {
      const ord = (db as any).queryOne(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_vnd), 0) AS rev FROM crm_orders WHERE status = 'paid' AND ordered_at >= ?`,
        [dayStart.getTime()],
      );
      todayOrdersCount = Number(ord?.cnt) || 0;
      todayRevenueVnd = Number(ord?.rev) || 0;
    } catch {}

    try {
      const sla = (db as any).queryOne(
        `SELECT COUNT(*) AS cnt FROM conversation_assignments WHERE sla_due_at > 0 AND sla_due_at < ?`,
        [now],
      );
      overdueSlaCount = Number(sla?.cnt) || 0;
    } catch {}

    return {
      ts: now,
      summary: {
        ...health.summary,
        msgsLastHourIn,
        msgsLastHourOut,
        msgsLastHourTotal: msgsLastHourIn + msgsLastHourOut,
        totalUnread: Object.values(perAccountMetrics).reduce((a, b) => a + b.unread, 0),
        hotLeadsCount,
        activeCampaignsCount,
        todayOrdersCount,
        todayRevenueVnd,
        overdueSlaCount,
      },
      accounts: health.accounts.map((a) => ({
        ...a,
        ...(perAccountMetrics[a.accountId] || { unread: 0, msgsIn1h: 0, msgsOut1h: 0, hotLeads: 0 }),
      })),
      recentEvents: this.events.slice(0, 30),
    };
  }
}

export default LiveDashboardService;
