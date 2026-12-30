/**
 * AIStaffQAService.ts
 * Automated Daily Staff CSKH Quality Audit (Auto QA):
 * Evaluates recent staff conversations across Zalo / Facebook / Telegram:
 *  - Average first-reply / response speed
 *  - Unreplied / dropped customer conversations
 *  - Politeness & closing quality score (0-100)
 *  - Saves daily reports to `ai_staff_qa_reports` and supports 1-click Lark Bot dispatch!
 */
import DatabaseService from '../database/DatabaseService';
import Logger from '../../utils/Logger';

export interface StaffQAReportItem {
  id: number;
  report_date: string;
  staff_id: string;
  staff_name: string;
  channels: string;
  threads_audited: number;
  avg_reply_sec: number;
  unreplied_count: number;
  qa_score: number;
  strengths: string;
  improvements: string;
  summary: string;
  sent_to_lark: number;
  created_at: number;
}

class AIStaffQAService {
  private static instance: AIStaffQAService;

  public static getInstance(): AIStaffQAService {
    if (!AIStaffQAService.instance) {
      AIStaffQAService.instance = new AIStaffQAService();
    }
    return AIStaffQAService.instance;
  }

  public listReports(limit = 30): StaffQAReportItem[] {
    return DatabaseService.getInstance().query<StaffQAReportItem>(
      `SELECT * FROM ai_staff_qa_reports ORDER BY created_at DESC LIMIT ?`,
      [Math.min(100, Math.max(5, limit))],
    );
  }

  public async runDailyAudit(opts?: { days?: number; sendToLark?: boolean }): Promise<{
    success: boolean;
    reports: StaffQAReportItem[];
    larkSent: boolean;
  }> {
    const db = DatabaseService.getInstance();
    const days = Math.min(7, Math.max(1, Number(opts?.days) || 1));
    const sinceTs = Date.now() - days * 86400_000;
    const todayStr = new Date().toISOString().slice(0, 10);

    // Group by active accounts (and employees if employee_message_log exists)
    const accounts = db.getAccounts().filter((a: any) => a.is_active === 1);
    const createdReports: StaffQAReportItem[] = [];

    for (const acc of accounts) {
      const ownerId = String(acc.zalo_id);
      const staffName = String(acc.full_name || ownerId);
      const ch = String(acc.channel || 'zalo');

      // Inspect up to 150 recent 1:1 conversations (excluding Khác/muted)
      const threads = db.query<{ contact_id: string; display_name: string }>(
        `SELECT contact_id, display_name FROM contacts
         WHERE owner_zalo_id = ?
           AND (contact_type IS NULL OR contact_type != 'group')
           AND COALESCE(is_in_others, 0) = 0
           AND last_message_time >= ?
         ORDER BY last_message_time DESC LIMIT 80`,
        [ownerId, sinceTs],
      );

      let threadsAudited = 0;
      let unrepliedCount = 0;
      let politeHits = 0;
      let replySamples: number[] = [];

      let threadIdx = 0;
      for (const t of threads) {
        threadIdx++;
        if (threadIdx % 5 === 0) {
          await new Promise((r) => setImmediate(r));
        }
        const msgs = db.query<{ is_sent: number; content: string; timestamp: number }>(
          `SELECT is_sent, content, timestamp FROM messages
           WHERE owner_zalo_id = ? AND thread_id = ? AND timestamp >= ?
           ORDER BY timestamp DESC, msg_id DESC LIMIT 30`,
          [ownerId, t.contact_id, sinceTs],
        );
        if (!msgs || msgs.length === 0) continue;
        msgs.reverse();
        threadsAudited++;

        let lastCustomerTs = 0;
        let lastIsCustomer = false;
        for (const m of msgs) {
          if (m.is_sent === 0) {
            if (!lastIsCustomer) lastCustomerTs = Number(m.timestamp) || 0;
            lastIsCustomer = true;
          } else {
            const txt = String(m.content || '').toLowerCase();
            if (/(dạ|vâng|ạ|anh\/chị|cảm ơn|xin lỗi|hỗ trợ|gửi anh|gửi chị)/.test(txt)) {
              politeHits++;
            }
            if (lastIsCustomer && lastCustomerTs > 0) {
              const deltaSec = Math.max(1, Math.round(((Number(m.timestamp) || 0) - lastCustomerTs) / 1000));
              if (deltaSec <= 12 * 3600) replySamples.push(deltaSec);
            }
            lastIsCustomer = false;
          }
        }
        if (lastIsCustomer) unrepliedCount++;
      }

      const avgReplySec = replySamples.length > 0
        ? Math.round(replySamples.reduce((a, b) => a + b, 0) / replySamples.length)
        : 0;

      // Deterministic QA scoring (0 - 100)
      let score = 88;
      if (threadsAudited === 0) {
        score = 100;
      } else {
        const unrepliedRatio = unrepliedCount / threadsAudited;
        score -= Math.round(unrepliedRatio * 35);
        if (avgReplySec > 900) score -= 18;
        else if (avgReplySec > 300) score -= 10;
        else if (avgReplySec > 120) score -= 4;
        if (politeHits >= Math.max(1, Math.floor(threadsAudited * 0.4))) score += 8;
        score = Math.min(100, Math.max(30, score));
      }

      const strengths: string[] = [];
      const improvements: string[] = [];
      if (avgReplySec > 0 && avgReplySec <= 180) strengths.push(`Phản hồi nhanh (TB ${avgReplySec}s)`);
      if (politeHits > 0) strengths.push(`Văn phong lịch sự (${politeHits} lượt dùng xưng hô chuẩn)`);
      if (unrepliedCount === 0 && threadsAudited > 0) strengths.push('Không bỏ sót hội thoại nào');
      if (unrepliedCount > 0) improvements.push(`Còn ${unrepliedCount} khách chưa phản hồi cần xử lý ngay`);
      if (avgReplySec > 300) improvements.push(`Tốc độ phản hồi hơi chậm (TB ${Math.round(avgReplySec / 60)} phút)`);
      if (strengths.length === 0) strengths.push('Duy trì trực kênh ổn định');
      if (improvements.length === 0) improvements.push('Tiếp tục duy trì tốc độ chăm sóc tốt');

      const summary = `${staffName} (${ch.toUpperCase()}): Điểm QA ${score}/100 · ${threadsAudited} hội thoại · Chưa rep: ${unrepliedCount} · Tốc độ TB: ${avgReplySec > 0 ? `${avgReplySec}s` : '—'}`;
      const now = Date.now();
      const res: any = db.run(
        `INSERT INTO ai_staff_qa_reports
         (report_date, staff_id, staff_name, channels, threads_audited, avg_reply_sec, unreplied_count, qa_score, strengths, improvements, summary, sent_to_lark, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          todayStr,
          ownerId,
          staffName,
          ch,
          threadsAudited,
          avgReplySec,
          unrepliedCount,
          score,
          strengths.join('; '),
          improvements.join('; '),
          summary,
          0,
          now,
        ],
      );
      const inserted = db.queryOne<StaffQAReportItem>(`SELECT * FROM ai_staff_qa_reports WHERE id=?`, [Number(res?.lastInsertRowid || 0)]);
      if (inserted) createdReports.push(inserted);
    }

    let larkSent = false;
    if (opts?.sendToLark && createdReports.length > 0) {
      larkSent = await this.dispatchToLark(createdReports);
      if (larkSent) {
        for (const r of createdReports) {
          db.run(`UPDATE ai_staff_qa_reports SET sent_to_lark=1 WHERE id=?`, [r.id]);
          r.sent_to_lark = 1;
        }
      }
    }

    return { success: true, reports: createdReports, larkSent };
  }

  private async dispatchToLark(reports: StaffQAReportItem[]): Promise<boolean> {
    try {
      const db = DatabaseService.getInstance();
      const webhookUrl = String(db.getSetting('lark_webhook_url') || db.getSetting('ai_lark_webhook_url') || '').trim();
      if (!webhookUrl) return false;
      const axios = require('axios');
      const lines = reports.map(
        (r) => `• ${r.staff_name} (${r.channels.toUpperCase()}): ${r.qa_score}/100 | ${r.threads_audited} hội thoại | Chưa rep: ${r.unreplied_count} | TB: ${r.avg_reply_sec}s\n  ↳ ${r.improvements}`,
      );
      await axios.post(webhookUrl, {
        msg_type: 'text',
        content: {
          text: `Báo cáo AI QA CSKH (${new Date().toLocaleDateString('vi-VN')}):\n${lines.join('\n')}`,
        },
      }, { timeout: 10_000 });
      return true;
    } catch (err: any) {
      Logger.warn(`[AIStaffQA] Lark dispatch warning: ${err?.message || err}`);
      return false;
    }
  }
}

export default AIStaffQAService;
