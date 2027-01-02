/**
 * CampaignRevenueService.ts (ZAGO15 #8)
 * Tracks end-to-end campaign effectiveness from Sent → Delivered → Seen → Replied → Lead → Order → Revenue → ROI.
 * Attribution policy: last-touch within `attribution_window_days` (default 14 days), matched by UID or normalized phone,
 * preventing double-counting across overlapping campaigns.
 */
import DatabaseService from '../database/DatabaseService';
import Logger from '../../utils/Logger';

export interface RecordOrderInput {
  orderCode?: string;
  ownerZaloId?: string;
  contactId?: string;
  phone?: string;
  customerName?: string;
  channel?: string;
  amountVnd: number;
  items?: any[];
  source?: string;
  status?: 'paid' | 'pending' | 'cancelled' | 'refunded';
  campaignId?: number;
  orderedAt?: number;
}

function normPhoneSuffix(p?: string | null): string {
  const digits = String(p || '').replace(/\D/g, '');
  return digits.length >= 9 ? digits.slice(-9) : '';
}

class CampaignRevenueService {
  private static instance: CampaignRevenueService;

  public static getInstance(): CampaignRevenueService {
    if (!CampaignRevenueService.instance) {
      CampaignRevenueService.instance = new CampaignRevenueService();
    }
    return CampaignRevenueService.instance;
  }

  /** Find the most recent campaign that contacted this customer within the attribution window (last-touch). */
  public findLastTouchCampaign(params: { ownerZaloId?: string; contactId?: string; phone?: string; orderedAt: number }): { campaignId: number; attributionType: string } | null {
    const db = DatabaseService.getInstance();
    const psuf = normPhoneSuffix(params.phone);
    const cid = String(params.contactId || '').trim();
    if (!cid && !psuf) return null;

    try {
      const clauses: string[] = [];
      const args: any[] = [];
      if (cid) {
        clauses.push('cc.contact_id = ?');
        args.push(cid);
      }
      if (psuf) {
        clauses.push("SUBSTR(REPLACE(REPLACE(REPLACE(COALESCE(cc.phone,''),' ',''),'-',''),'+',''), -9) = ?");
        args.push(psuf);
      }
      const rows = (db as any).query(
        `SELECT cc.campaign_id, cc.sent_at, COALESCE(c.attribution_window_days, 14) AS win_days
         FROM crm_campaign_contacts cc
         INNER JOIN crm_campaigns c ON c.id = cc.campaign_id
         WHERE cc.status = 'sent'
           AND cc.sent_at > 0
           AND cc.sent_at <= ?
           AND (${clauses.join(' OR ')})
         ORDER BY cc.sent_at DESC
         LIMIT 5`,
        [params.orderedAt, ...args],
      ) as Array<{ campaign_id: number; sent_at: number; win_days: number }>;

      for (const r of rows || []) {
        const winMs = Math.max(1, Number(r.win_days) || 14) * 86_400_000;
        if (params.orderedAt - Number(r.sent_at) <= winMs) {
          return { campaignId: Number(r.campaign_id), attributionType: 'last_touch' };
        }
      }
    } catch (err: any) {
      Logger.warn(`[CampaignRevenue] findLastTouchCampaign error: ${err?.message || err}`);
    }
    return null;
  }

  public recordOrderAndAttribute(input: RecordOrderInput): { id: number; campaignId: number; attributionType: string } {
    const db = DatabaseService.getInstance();
    const now = Date.now();
    const orderedAt = Number(input.orderedAt) || now;
    const status = input.status || 'paid';
    const amount = Math.max(0, Number(input.amountVnd) || 0);

    let campaignId = Number(input.campaignId) || 0;
    let attributionType = campaignId > 0 ? 'manual' : '';

    if (campaignId === 0) {
      const hit = this.findLastTouchCampaign({
        ownerZaloId: input.ownerZaloId,
        contactId: input.contactId,
        phone: input.phone,
        orderedAt,
      });
      if (hit) {
        campaignId = hit.campaignId;
        attributionType = hit.attributionType;
      }
    }

    const id = db.runInsert(
      `INSERT INTO crm_orders (
        order_code, owner_zalo_id, contact_id, phone, customer_name, channel,
        amount_vnd, items_json, source, status, campaign_id, attribution_type, ordered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        String(input.orderCode || `ORD-${now.toString(36).toUpperCase()}`),
        String(input.ownerZaloId || ''),
        String(input.contactId || ''),
        String(input.phone || ''),
        String(input.customerName || ''),
        String(input.channel || 'zalo'),
        amount,
        JSON.stringify(Array.isArray(input.items) ? input.items : []),
        String(input.source || 'manual'),
        status,
        campaignId,
        attributionType,
        orderedAt,
        now,
      ],
    );
    if (campaignId > 0 && input.ownerZaloId && input.contactId) {
      try {
        db.run(
          `UPDATE crm_lead_scores SET campaign_id = ? WHERE owner_zalo_id = ? AND contact_id = ? AND campaign_id = 0`,
          [campaignId, input.ownerZaloId, String(input.contactId)],
        );
      } catch {}
    }
    db.save();
    return { id, campaignId, attributionType };
  }

  public updateCampaignBudget(campaignId: number, patch: { budgetVnd?: number; costVnd?: number; attributionWindowDays?: number }): void {
    const db = DatabaseService.getInstance();
    const sets: string[] = [];
    const args: any[] = [];
    if (typeof patch.budgetVnd === 'number') { sets.push('budget_vnd = ?'); args.push(Math.max(0, patch.budgetVnd)); }
    if (typeof patch.costVnd === 'number') { sets.push('cost_vnd = ?'); args.push(Math.max(0, patch.costVnd)); }
    if (typeof patch.attributionWindowDays === 'number') { sets.push('attribution_window_days = ?'); args.push(Math.max(1, Math.min(90, patch.attributionWindowDays))); }
    if (!sets.length) return;
    db.run(`UPDATE crm_campaigns SET ${sets.join(', ')} WHERE id = ?`, [...args, campaignId]);
    db.save();
  }

  public getCampaignRevenueReport(campaignId: number) {
    const db = DatabaseService.getInstance();
    const campaign = db.getCRMCampaign(campaignId) as any;
    if (!campaign) return null;

    const contactsRow = (db as any).queryOne(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent
       FROM crm_campaign_contacts WHERE campaign_id = ?`,
      [campaignId],
    ) || { total: 0, sent: 0 };

    const eng = db.getCampaignEngagement(campaignId);
    const leadsRow = (db as any).queryOne(
      `SELECT COUNT(*) AS cnt FROM crm_lead_scores WHERE campaign_id = ?`,
      [campaignId],
    ) || { cnt: 0 };

    const orders = (db as any).query(
      `SELECT * FROM crm_orders WHERE campaign_id = ? ORDER BY ordered_at DESC LIMIT 100`,
      [campaignId],
    ) as any[];
    const paidOrders = (orders || []).filter((o) => o.status === 'paid');
    const revenueVnd = paidOrders.reduce((acc, o) => acc + (Number(o.amount_vnd) || 0), 0);
    const costVnd = Number(campaign.cost_vnd) || Number(campaign.budget_vnd) || 0;
    const orderCount = paidOrders.length;
    const aovVnd = orderCount > 0 ? Math.round(revenueVnd / orderCount) : 0;
    const sentCount = Number(contactsRow.sent) || 0;
    const conversionPct = sentCount > 0 ? Number(((orderCount / sentCount) * 100).toFixed(2)) : 0;
    const roiPct = costVnd > 0 ? Number((((revenueVnd - costVnd) / costVnd) * 100).toFixed(1)) : null;

    return {
      campaignId,
      campaignName: String(campaign.name || ''),
      budgetVnd: Number(campaign.budget_vnd) || 0,
      costVnd,
      attributionWindowDays: Number(campaign.attribution_window_days) || 14,
      funnel: {
        total: Number(contactsRow.total) || 0,
        sent: sentCount,
        delivered: eng?.counts?.delivered || 0,
        seen: eng?.counts?.seen || 0,
        replied: eng?.counts?.replied || 0,
        leads: Number(leadsRow.cnt) || 0,
        orders: orderCount,
      },
      revenueVnd,
      aovVnd,
      conversionPct,
      roiPct,
      orders: orders || [],
    };
  }

  public getAllCampaignsRevenueSummary(ownerZaloId?: string) {
    const db = DatabaseService.getInstance();
    const campaigns = (ownerZaloId
      ? (db as any).query(`SELECT id, name, owner_zalo_id, budget_vnd, cost_vnd, status FROM crm_campaigns WHERE owner_zalo_id = ? ORDER BY id DESC LIMIT 50`, [ownerZaloId])
      : (db as any).query(`SELECT id, name, owner_zalo_id, budget_vnd, cost_vnd, status FROM crm_campaigns ORDER BY id DESC LIMIT 50`)) as any[];
    return (campaigns || []).map((c) => {
      const orders = (db as any).queryOne(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_vnd), 0) AS rev FROM crm_orders WHERE campaign_id = ? AND status = 'paid'`,
        [c.id],
      ) || { cnt: 0, rev: 0 };
      const cost = Number(c.cost_vnd) || Number(c.budget_vnd) || 0;
      const rev = Number(orders.rev) || 0;
      return {
        campaignId: Number(c.id),
        name: String(c.name || ''),
        ownerZaloId: String(c.owner_zalo_id || ''),
        status: String(c.status || 'draft'),
        orderCount: Number(orders.cnt) || 0,
        revenueVnd: rev,
        costVnd: cost,
        roiPct: cost > 0 ? Number((((rev - cost) / cost) * 100).toFixed(1)) : null,
      };
    });
  }
}

export default CampaignRevenueService;
