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

  public listThreadReviews(params?: { reportDate?: string; staffId?: string; limit?: number }): any[] {
    const db = DatabaseService.getInstance();
    const clauses: string[] = [];
    const args: any[] = [];
    if (params?.reportDate) { clauses.push('report_date = ?'); args.push(params.reportDate); }
    if (params?.staffId) { clauses.push('staff_id = ?'); args.push(params.staffId); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return db.query<any>(
      `SELECT * FROM ai_staff_qa_thread_reviews ${where} ORDER BY score_total ASC, created_at DESC LIMIT ?`,
      [...args, Math.min(200, Math.max(5, Number(params?.limit) || 50))],
    ) || [];
  }

  public async runDailyAudit(opts?: { days?: number; sendToLark?: boolean }): Promise<{
    success: boolean;
    reports: StaffQAReportItem[];
    threadReviewsCount?: number;
    larkSent: boolean;
  }> {
    const db = DatabaseService.getInstance();
    const days = Math.min(7, Math.max(1, Number(opts?.days) || 1));
    const sinceTs = Date.now() - days * 86400_000;
    const todayStr = new Date().toISOString().slice(0, 10);

    // Group by active accounts (and enrich with employee assignments + Facebook fb_threads)
    const accounts = db.getAccounts().filter((a: any) => a.is_active === 1);
    const createdReports: StaffQAReportItem[] = [];
    let threadReviewsCount = 0;

    for (const acc of accounts) {
      const ownerId = String(acc.zalo_id);
      const staffName = String(acc.full_name || ownerId);
      const ch = String(acc.channel || 'zalo');

      const threads = ch === 'facebook'
        ? (db.query<{ contact_id: string; display_name: string }>(
            `SELECT id AS contact_id, COALESCE(NULLIF(name,''), id) AS display_name FROM fb_threads
             WHERE (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
               AND COALESCE(type, 'user') != 'group'
               AND COALESCE(last_message_at, 0) >= ?
             ORDER BY last_message_at DESC LIMIT 60`,
            [ownerId, ownerId, sinceTs],
          ) || [])
        : (db.query<{ contact_id: string; display_name: string }>(
            `SELECT contact_id, display_name FROM contacts
             WHERE owner_zalo_id = ?
               AND (contact_type IS NULL OR contact_type != 'group')
               AND COALESCE(is_in_others, 0) = 0
               AND last_message_time >= ?
             ORDER BY last_message_time DESC LIMIT 80`,
            [ownerId, sinceTs],
          ) || []);

      let threadsAudited = 0;
      let unrepliedCount = 0;
      let politeHits = 0;
      let replySamples: number[] = [];

      let threadIdx = 0;
      for (const t of threads) {
        threadIdx++;
        if (threadIdx % 5 === 0) await new Promise((r) => setImmediate(r));
        const msgs = ch === 'facebook'
          ? (db.query<{ is_sent: number; content: string; timestamp: number }>(
              `SELECT CASE WHEN is_self = 1 THEN 1 ELSE 0 END AS is_sent, body AS content, timestamp FROM fb_messages
               WHERE (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
                 AND thread_id = ? AND timestamp >= ?
               ORDER BY timestamp DESC LIMIT 30`,
              [ownerId, ownerId, t.contact_id, sinceTs],
            ) || [])
          : (db.query<{ is_sent: number; content: string; timestamp: number }>(
              `SELECT is_sent, content, timestamp FROM messages
               WHERE owner_zalo_id = ? AND thread_id = ? AND timestamp >= ?
               ORDER BY timestamp DESC, msg_id DESC LIMIT 30`,
              [ownerId, t.contact_id, sinceTs],
            ) || []);
        if (!msgs || msgs.length === 0) continue;
        msgs.reverse();
        threadsAudited++;

        let lastCustomerTs = 0;
        let lastIsCustomer = false;
        let hasGreeting = false;
        let hasDiscovery = false;
        let hasAccuracy = false;
        let hasClosing = false;
        let flaggedQuote = '';
        for (const m of msgs) {
          if (m.is_sent === 0) {
            if (!lastIsCustomer) lastCustomerTs = Number(m.timestamp) || 0;
            lastIsCustomer = true;
          } else {
            const txt = String(m.content || '').toLowerCase();
            if (/(dạ|vâng|ạ|chào|anh\/chị|em chào|cảm ơn|xin lỗi)/.test(txt)) { politeHits++; hasGreeting = true; }
            if (/(nhu cầu|quan tâm|mình đang|anh\/chị cần|hỏi thăm|\?)/.test(txt)) hasDiscovery = true;
            if (/(giá|gói|bảo hành|miễn phí|hỗ trợ|chi tiết|link|địa chỉ|sản phẩm)/.test(txt)) hasAccuracy = true;
            if (/(liên hệ|để lại sđt|chốt|đặt|nhắn em|hẹn|báo lại)/.test(txt)) hasClosing = true;
            if (/(tự tìm|không biết|kệ|mua chỗ khác)/.test(txt) && !flaggedQuote) flaggedQuote = String(m.content || '').slice(0, 140);
            if (lastIsCustomer && lastCustomerTs > 0) {
              const deltaSec = Math.max(1, Math.round(((Number(m.timestamp) || 0) - lastCustomerTs) / 1000));
              if (deltaSec <= 12 * 3600) replySamples.push(deltaSec);
            }
            lastIsCustomer = false;
          }
        }
        if (lastIsCustomer) unrepliedCount++;

        // Persist per-thread 4-dimension QA rubric review
        const sGreet = hasGreeting ? 25 : 10;
        const sDisc = hasDiscovery ? 25 : 12;
        const sAcc = hasAccuracy ? 25 : 12;
        const sClose = hasClosing && !lastIsCustomer ? 25 : lastIsCustomer ? 8 : 14;
        const sTotal = Math.max(20, Math.min(100, sGreet + sDisc + sAcc + sClose - (flaggedQuote ? 15 : 0)));
        const tip = lastIsCustomer
          ? 'Khách đang chờ phản hồi — ưu tiên trả lời ngay.'
          : !hasClosing
            ? 'Bổ sung câu kêu gọi hành động / chốt bước tiếp theo (CTA).'
            : !hasDiscovery
              ? 'Đặt thêm 1 câu hỏi khai thác nhu cầu cụ thể.'
              : 'Tư vấn tốt, giữ vững nhịp độ phản hồi.';
        try {
          db.run(
            `INSERT INTO ai_staff_qa_thread_reviews
             (report_date, staff_id, staff_name, owner_zalo_id, channel, thread_id, thread_name,
              score_total, score_greeting, score_discovery, score_accuracy, score_closing,
              used_llm, coaching_tip, flagged_quote, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
            [todayStr, ownerId, staffName, ownerId, ch, t.contact_id, t.display_name || t.contact_id, sTotal, sGreet, sDisc, sAcc, sClose, tip, flaggedQuote, Date.now()],
          );
          threadReviewsCount++;
        } catch {}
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
      const insertedId = db.runInsert(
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
      const inserted = insertedId ? db.queryOne<StaffQAReportItem>(`SELECT * FROM ai_staff_qa_reports WHERE id=?`, [insertedId]) : null;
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

    return { success: true, reports: createdReports, threadReviewsCount, larkSent };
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
