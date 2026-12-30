/**
 * FanpageAutoCommentService.ts
 * Auto-detects customer comments with phone numbers or purchase keywords ("giá", "inbox", "tư vấn"...)
 * on connected Facebook Fanpages -> hides public comment (anti-poaching), sends automatic Messenger DM,
 * and pushes the customer straight into the Hot Lead Sales Pipeline!
 */
import axios from 'axios';
import DatabaseService from '../database/DatabaseService';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';
import { secureGet } from '../secure/SecureSettingsService';
import { buildPostConfig, fbHeadersFromCookie, parseFBResponse } from './fanpageCommentHelpers';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

export interface FanpageCommentRule {
  id: number;
  page_account_id: string;
  page_name: string;
  post_id: string;
  keywords: string;
  detect_phone: number;
  auto_hide_comment: number;
  auto_inbox_enabled: number;
  inbox_template: string;
  push_hot_pipeline: number;
  enabled: number;
  last_checked_at: number;
  created_at: number;
  updated_at: number;
}

export interface FanpageCommentLog {
  id: number;
  rule_id: number;
  page_account_id: string;
  post_id: string;
  comment_id: string;
  commenter_id: string;
  commenter_name: string;
  comment_text: string;
  detected_phone: string;
  matched_keyword: string;
  hidden_ok: number;
  inbox_ok: number;
  pipeline_ok: number;
  status: string;
  error: string;
  created_at: number;
}

const VN_PHONE_RE = /(?:\+?84|0)(?:3|5|7|8|9)[\s.\-]?\d{3}[\s.\-]?\d{3}[\s.\-]?\d{2}\b/;

export function extractVietnamesePhone(text: string): string {
  const m = String(text || '').match(VN_PHONE_RE);
  if (!m) return '';
  const digits = m[0].replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length >= 10) return '0' + digits.slice(2);
  return digits;
}

export function matchCommentRule(
  text: string,
  keywordsCsv: string,
  detectPhone: boolean,
): { matched: boolean; phone: string; keyword: string } {
  const clean = String(text || '').trim();
  if (!clean) return { matched: false, phone: '', keyword: '' };
  const phone = detectPhone ? extractVietnamesePhone(clean) : '';
  const lower = clean.toLowerCase();
  const keywords = String(keywordsCsv || '')
    .split(/[,;\n]/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  const keyword = keywords.find((k) => lower.includes(k)) || '';
  return { matched: Boolean(phone || keyword), phone, keyword };
}

class FanpageAutoCommentService {
  private static instance: FanpageAutoCommentService;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  public static getInstance(): FanpageAutoCommentService {
    if (!FanpageAutoCommentService.instance) {
      FanpageAutoCommentService.instance = new FanpageAutoCommentService();
    }
    return FanpageAutoCommentService.instance;
  }

  public start(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollAllEnabledRules();
    }, 90_000);
    (this.pollTimer as any).unref?.();
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public listRules(): FanpageCommentRule[] {
    const db = DatabaseService.getInstance();
    return db.query<FanpageCommentRule>(
      `SELECT * FROM fb_fanpage_comment_rules ORDER BY updated_at DESC, id DESC`,
    );
  }

  public saveRule(input: Partial<FanpageCommentRule> & { page_account_id: string }): FanpageCommentRule | null {
    const db = DatabaseService.getInstance();
    const now = Date.now();
    const pageAcc = db.getFBAccountByFacebookId(input.page_account_id) || db.getFBAccount(input.page_account_id);
    const pageName = input.page_name || pageAcc?.name || input.page_account_id;
    const keywords = String(input.keywords ?? 'giá,inbox,ib,tư vấn,đặt hàng,báo giá').trim();
    const inboxTemplate = String(
      input.inbox_template ??
        'Chào {name}, shop đã nhận được bình luận của bạn và gửi thông tin tư vấn chi tiết ngay tại đây ạ!',
    ).trim();

    if (input.id) {
      db.run(
        `UPDATE fb_fanpage_comment_rules
         SET page_account_id=?, page_name=?, post_id=?, keywords=?, detect_phone=?,
             auto_hide_comment=?, auto_inbox_enabled=?, inbox_template=?, push_hot_pipeline=?, enabled=?, updated_at=?
         WHERE id=?`,
        [
          input.page_account_id,
          pageName,
          String(input.post_id || '').trim(),
          keywords,
          input.detect_phone === 0 ? 0 : 1,
          input.auto_hide_comment === 0 ? 0 : 1,
          input.auto_inbox_enabled === 0 ? 0 : 1,
          inboxTemplate,
          input.push_hot_pipeline === 0 ? 0 : 1,
          input.enabled === 0 ? 0 : 1,
          now,
          input.id,
        ],
      );
      return db.queryOne<FanpageCommentRule>(`SELECT * FROM fb_fanpage_comment_rules WHERE id=?`, [input.id]) || null;
    }

    const res: any = db.run(
      `INSERT INTO fb_fanpage_comment_rules
       (page_account_id, page_name, post_id, keywords, detect_phone, auto_hide_comment, auto_inbox_enabled, inbox_template, push_hot_pipeline, enabled, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        input.page_account_id,
        pageName,
        String(input.post_id || '').trim(),
        keywords,
        input.detect_phone === 0 ? 0 : 1,
        input.auto_hide_comment === 0 ? 0 : 1,
        input.auto_inbox_enabled === 0 ? 0 : 1,
        inboxTemplate,
        input.push_hot_pipeline === 0 ? 0 : 1,
        input.enabled === 0 ? 0 : 1,
        now,
        now,
      ],
    );
    const id = Number(res?.lastInsertRowid || 0);
    return id ? (db.queryOne<FanpageCommentRule>(`SELECT * FROM fb_fanpage_comment_rules WHERE id=?`, [id]) || null) : null;
  }

  public deleteRule(id: number): boolean {
    const db = DatabaseService.getInstance();
    db.run(`DELETE FROM fb_fanpage_comment_rules WHERE id=?`, [id]);
    return true;
  }

  public listLogs(limit = 60): FanpageCommentLog[] {
    const db = DatabaseService.getInstance();
    return db.query<FanpageCommentLog>(
      `SELECT * FROM fb_fanpage_comment_logs ORDER BY created_at DESC LIMIT ?`,
      [Math.min(200, Math.max(10, limit))],
    );
  }

  /**
   * Process a single comment (from poller or manual test/webhook):
   * 1) Match phone/keyword
   * 2) Hide public comment on Facebook (anti-poaching)
   * 3) Send Messenger DM via connected FacebookService
   * 4) Push to Hot Pipeline (`crm_lead_scores`)
   */
  public async processComment(params: {
    rule: FanpageCommentRule;
    commentId: string;
    postId: string;
    commenterId: string;
    commenterName: string;
    commentText: string;
  }): Promise<{ processed: boolean; hiddenOk: boolean; inboxOk: boolean; pipelineOk: boolean; error?: string }> {
    const db = DatabaseService.getInstance();
    const { rule, commentId, postId, commenterId, commenterName, commentText } = params;
    const match = matchCommentRule(commentText, rule.keywords, rule.detect_phone === 1);
    if (!match.matched) return { processed: false, hiddenOk: false, inboxOk: false, pipelineOk: false };

    // Skip already processed comment_id
    if (commentId) {
      const dup = db.queryOne<any>(
        `SELECT id FROM fb_fanpage_comment_logs WHERE page_account_id=? AND comment_id=? LIMIT 1`,
        [rule.page_account_id, commentId],
      );
      if (dup) return { processed: false, hiddenOk: false, inboxOk: false, pipelineOk: false };
    }

    let hiddenOk = false;
    let inboxOk = false;
    let pipelineOk = false;
    const errors: string[] = [];

    const fbAcc = db.getFBAccountByFacebookId(rule.page_account_id) || db.getFBAccount(rule.page_account_id);
    const internalId = fbAcc?.id || rule.page_account_id;
    const publicId = fbAcc?.facebook_id || rule.page_account_id;

    // Step 1: Hide public comment to prevent competitor poaching
    if (rule.auto_hide_comment === 1 && commentId) {
      try {
        hiddenOk = await this.hideFacebookComment(internalId, commentId);
      } catch (err: any) {
        errors.push(`hide:${err?.message || err}`);
      }
    }

    // Step 2: Send automatic Messenger inbox reply
    if (rule.auto_inbox_enabled === 1 && commenterId) {
      try {
        const svc = FacebookConnectionManager.get(internalId) || FacebookConnectionManager.get(publicId);
        if (svc) {
          const msgText = rule.inbox_template
            .replace(/\{name\}/gi, commenterName || 'anh/chị')
            .replace(/\{phone\}/gi, match.phone || '')
            .replace(/\{keyword\}/gi, match.keyword || '');
          const sendRes = await (svc as any).sendMessage(commenterId, msgText);
          inboxOk = Boolean(sendRes?.success !== false);
        } else {
          errors.push('inbox:Fanpage chưa online');
        }
      } catch (err: any) {
        errors.push(`inbox:${err?.message || err}`);
      }
    }

    // Step 3: Push directly into Hot Sales Pipeline
    if (rule.push_hot_pipeline === 1 && commenterId) {
      try {
        const now = Date.now();
        const score = match.phone ? 92 : 78;
        const intent = match.phone
          ? `Khách để lại SĐT (${match.phone}) dưới bài viết Fanpage`
          : `Khách bình luận từ khóa "${match.keyword}" trên Fanpage`;
        db.run(
          `INSERT INTO crm_lead_scores
           (owner_zalo_id, contact_id, channel, display_name, phone, tier, score, stage, intent_summary, last_customer_msg, last_customer_at, source, created_at, updated_at)
           VALUES (?, ?, 'facebook', ?, ?, 'hot', ?, 'new', ?, ?, ?, 'fanpage_comment', ?, ?)
           ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
             tier='hot',
             score=MAX(crm_lead_scores.score, excluded.score),
             phone=CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
             intent_summary=excluded.intent_summary,
             last_customer_msg=excluded.last_customer_msg,
             last_customer_at=excluded.last_customer_at,
             updated_at=excluded.updated_at`,
          [publicId, commenterId, commenterName || commenterId, match.phone, score, intent, commentText.slice(0, 500), now, now, now],
        );
        pipelineOk = true;
      } catch (err: any) {
        errors.push(`pipeline:${err?.message || err}`);
      }
    }

    db.run(
      `INSERT OR IGNORE INTO fb_fanpage_comment_logs
       (rule_id, page_account_id, post_id, comment_id, commenter_id, commenter_name, comment_text, detected_phone, matched_keyword, hidden_ok, inbox_ok, pipeline_ok, status, error, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        rule.id,
        publicId,
        postId,
        commentId,
        commenterId,
        commenterName,
        commentText.slice(0, 1000),
        match.phone,
        match.keyword,
        hiddenOk ? 1 : 0,
        inboxOk ? 1 : 0,
        pipelineOk ? 1 : 0,
        errors.length === 0 ? 'success' : (inboxOk || pipelineOk || hiddenOk ? 'partial' : 'error'),
        errors.join(' | ').slice(0, 500),
        Date.now(),
      ],
    );
    EventBroadcaster.emit('ops:fanpageCommentProcessed', { pageAccountId: publicId, commenterName, phone: match.phone });
    return { processed: true, hiddenOk, inboxOk, pipelineOk, error: errors.join(' | ') || undefined };
  }

  private async hideFacebookComment(internalAccountId: string, commentId: string): Promise<boolean> {
    const db = DatabaseService.getInstance();
    const fbAcc = db.getFBAccount(internalAccountId);
    const cookie = secureGet(`fb_cookie_${internalAccountId}`);
    if (!cookie || !fbAcc?.session_data) return false;
    let sess: any = {};
    try { sess = JSON.parse(fbAcc.session_data); } catch {}
    if (!sess?.fb_dtsg || !sess?.FacebookID) return false;
    const form: Record<string, string> = {
      fb_dtsg: sess.fb_dtsg,
      jazoest: sess.jazoest || '25000',
      __user: sess.FacebookID,
      av: sess.FacebookID,
      __a: '1',
      fb_api_caller_class: 'RelayModern',
      fb_api_req_friendly_name: 'CommentModerationHideMutation',
      variables: JSON.stringify({ input: { comment_id: commentId, actor_id: sess.FacebookID, client_mutation_id: String(Date.now()) } }),
      doc_id: '5328290240560918',
    };
    const res = await axios(buildPostConfig('https://www.facebook.com/api/graphql/', form, cookie));
    const parsed = parseFBResponse(String(res.data || '{}'));
    return !parsed?.errors?.length;
  }

  public async pollAllEnabledRules(): Promise<{ checkedRules: number; processedComments: number }> {
    if (this.polling) return { checkedRules: 0, processedComments: 0 };
    this.polling = true;
    let checkedRules = 0;
    let processedComments = 0;
    try {
      const db = DatabaseService.getInstance();
      const rules = this.listRules().filter((r) => r.enabled === 1 && r.post_id);
      for (const rule of rules) {
        checkedRules++;
        try {
          const fbAcc = db.getFBAccountByFacebookId(rule.page_account_id) || db.getFBAccount(rule.page_account_id);
          if (!fbAcc) continue;
          const cookie = secureGet(`fb_cookie_${fbAcc.id}`);
          if (!cookie) continue;
          const comments = await this.fetchRecentPostComments(cookie, rule.post_id);
          for (const c of comments) {
            const res = await this.processComment({
              rule,
              commentId: c.commentId,
              postId: rule.post_id,
              commenterId: c.commenterId,
              commenterName: c.commenterName,
              commentText: c.text,
            });
            if (res.processed) processedComments++;
          }
          db.run(`UPDATE fb_fanpage_comment_rules SET last_checked_at=? WHERE id=?`, [Date.now(), rule.id]);
        } catch (err: any) {
          Logger.debug(`[FanpageAutoComment] rule #${rule.id} poll warning: ${err?.message || err}`);
        }
      }
    } finally {
      this.polling = false;
    }
    return { checkedRules, processedComments };
  }

  private async fetchRecentPostComments(
    cookie: string,
    postIdOrUrl: string,
  ): Promise<Array<{ commentId: string; commenterId: string; commenterName: string; text: string }>> {
    const url = /^https?:\/\//i.test(postIdOrUrl)
      ? postIdOrUrl
      : `https://www.facebook.com/${postIdOrUrl}`;
    const res = await axios.get(url, { headers: fbHeadersFromCookie(cookie), timeout: 25_000 });
    const html = String(res.data || '');
    const out: Array<{ commentId: string; commenterId: string; commenterName: string; text: string }> = [];
    const seen = new Set<string>();
    const re = /"legacy_fbid":"(\d{6,25})"[^\{\}]{0,300}?"author":\{[^\}]{0,200}?"id":"(\d{6,25})"[^\}]{0,180}?"name":"([^"]{1,120})"[^\{\}]{0,400}?"body":\{"text":"([^"]{1,500})"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      const commentId = m[1];
      if (seen.has(commentId)) continue;
      seen.add(commentId);
      let text = m[4];
      let name = m[3];
      try { text = JSON.parse(`"${text}"`); } catch {}
      try { name = JSON.parse(`"${name}"`); } catch {}
      out.push({ commentId, commenterId: m[2], commenterName: name, text });
    }
    return out;
  }
}

export default FanpageAutoCommentService;
