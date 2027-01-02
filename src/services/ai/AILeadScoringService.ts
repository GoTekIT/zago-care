/**
 * AILeadScoringService.ts
 *
 * Implements:
 *  - Feature #1: AI Realtime Lead Scoring (Hot / Warm / Cold), Auto-Tagging & Instant Lark Bot Hot-Lead Alerts
 *  - Feature #2: AI Anti-Drop Lead Watchdog (unanswered / forgotten leads) & End-of-Day KPI Summary to Lark Bot
 *  - Feature #7: Interactive Kanban Sales Pipeline (new -> consulting -> quoted -> negotiating -> won -> lost)
 */

import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import LarkAlertService from '../notifications/LarkAlertService';
import AIAssistantService from './AIAssistantService';
import AIActivityService from './AIActivityService';
import Logger from '../../utils/Logger';

export type LeadTier = 'hot' | 'warm' | 'cold';
export type PipelineStage = 'new' | 'consulting' | 'quoted' | 'negotiating' | 'won' | 'lost';
export type IntentCategory =
    | 'buying_ready'
    | 'price_inquiry'
    | 'demo_request'
    | 'callback_request'
    | 'objection'
    | 'support'
    | 'not_interested'
    | 'unknown';

export interface LeadRecord {
    id: number;
    owner_zalo_id: string;
    contact_id: string;
    channel: string;
    display_name: string;
    phone: string;
    avatar: string;
    tier: LeadTier;
    score: number;
    stage: PipelineStage;
    deal_value: number;
    tags: string[];
    intent_category: IntentCategory;
    intent_confidence: number;
    manual_tier: LeadTier | '';
    tier_locked: boolean;
    manual_override_at: number;
    intent_summary: string;
    suggested_reply: string;
    last_customer_msg: string;
    last_customer_at: number;
    last_staff_reply_at: number;
    lark_alerted_at: number;
    source: string;
    notes: string;
    created_at: number;
    updated_at: number;
}

export interface AntiDropLeadItem extends LeadRecord {
    reason: 'unanswered_sla' | 'hesitant_no_followup' | 'hot_quiet';
    reasonLabel: string;
    waitingMinutes: number;
    hasActiveFollowup: boolean;
}

export interface LeadScoringConfig {
    enabled: boolean;
    hotThreshold: number;
    warmThreshold: number;
    larkHotAlertEnabled: boolean;
    larkTargetWebhookUrl: string;
    larkTargetName: string;
    hotAlertCooldownHours: number;
    antiDropSlaMinutes: number;
    eodSummaryEnabled: boolean;
    eodSummaryHour: number;
    useAiEnrichment: boolean;
}

export const DEFAULT_LEAD_SCORING_CONFIG: LeadScoringConfig = {
    enabled: true,
    hotThreshold: 70,
    warmThreshold: 40,
    // OFF by default so staff machines never spam the owner's Lark without explicitly picking a recipient!
    larkHotAlertEnabled: false,
    larkTargetWebhookUrl: '',
    larkTargetName: '',
    hotAlertCooldownHours: 6,
    antiDropSlaMinutes: 15,
    eodSummaryEnabled: false,
    eodSummaryHour: 18,
    useAiEnrichment: true,
};

export const PIPELINE_STAGES: Array<{ id: PipelineStage; label: string; color: string; order: number }> = [
    { id: 'new',         label: 'Khách mới',       color: 'sky',     order: 0 },
    { id: 'consulting',  label: 'Đang tư vấn',     color: 'blue',    order: 1 },
    { id: 'quoted',      label: 'Đã gửi báo giá',  color: 'amber',   order: 2 },
    { id: 'negotiating', label: 'Chờ ký / Chốt',   color: 'purple',  order: 3 },
    { id: 'won',         label: 'Đã chốt đơn',     color: 'emerald', order: 4 },
    { id: 'lost',        label: 'Chưa phù hợp',    color: 'slate',   order: 5 },
];

const STAGE_ORDER: Record<PipelineStage, number> = {
    new: 0,
    consulting: 1,
    quoted: 2,
    negotiating: 3,
    won: 4,
    lost: -1,
};

const CONFIG_KEY = 'ai_lead_scoring_config_v1';
const EOD_SENT_DATE_KEY = 'ai_lead_eod_last_date_v1';

interface BuyingSignalRule {
    tag: string;
    weight: number;
    suggestStage?: PipelineStage;
    pattern: RegExp;
    replyHint: string;
}

const BUYING_SIGNAL_RULES: BuyingSignalRule[] = [
    {
        tag: 'Chốt / Chuyển khoản',
        weight: 48,
        suggestStage: 'won',
        pattern: /(đã chuyển khoản|chuyển khoản rồi|chuyển khoản|ck rồi|gửi stk|số tài khoản|ký hợp đồng|chốt đơn|chốt luôn|làm luôn|đăng ký gói|mua ngay|xuất hóa đơn|xuất hoá đơn|\bcọc\b)/i,
        replyHint: 'Dạ em cảm ơn Anh/Chị đã tin tưởng ạ! Em gửi ngay thông tin chuyển khoản/hợp đồng và kích hoạt triển khai ngay hôm nay nhé.',
    },
    {
        tag: 'Hỏi báo giá',
        weight: 34,
        suggestStage: 'quoted',
        pattern: /(báo giá|giá bao nhiêu|bao nhiêu tiền|bảng giá|chi phí|gói cước|giá sao|mấy triệu|mấy trăm|giá thế nào|phí triển khai)/i,
        replyHint: 'Dạ em gửi Anh/Chị bảng giá chi tiết theo đúng nhu cầu bên mình kèm ưu đãi triển khai tháng này ạ. Anh/Chị đang cần dùng cho bao nhiêu nhân sự để em chọn gói tối ưu nhất nhé?',
    },
    {
        tag: 'Xin demo / Dùng thử',
        weight: 30,
        suggestStage: 'consulting',
        pattern: /\b(demo|dùng thử|test thử|trải nghiệm|xem mẫu|gửi mẫu|xem thử|cài thử)\b/i,
        replyHint: 'Dạ bên em hỗ trợ cài đặt demo 1-1 và dùng thử miễn phí ạ! Anh/Chị tiện khung giờ nào hôm nay hoặc ngày mai để em gửi link cài và hướng dẫn nhanh 10 phút nhé?',
    },
    {
        tag: 'Cần gọi lại / Để lại SĐT',
        weight: 28,
        suggestStage: 'negotiating',
        pattern: /(\b0[35789]\d{8}\b|\bgọi lại\b|\bgọi cho\b|\bliên hệ số\b|\btư vấn qua điện thoại\b|\balô\b|\bgọi trực tiếp\b)/i,
        replyHint: 'Dạ em đã nhận số điện thoại của Anh/Chị ạ, em xin phép gọi trao đổi ngắn 5 phút ngay bây giờ nhé!',
    },
    {
        tag: 'Hẹn lịch gặp / Hop',
        weight: 26,
        suggestStage: 'negotiating',
        pattern: /\b(hẹn lịch|hẹn gặp|gặp trực tiếp|họp online|google meet|zoom|chiều nay|sáng mai|tuần này trao đổi)\b/i,
        replyHint: 'Dạ tuyệt vời ạ! Em đã ghi nhận lịch hẹn, em sẽ gửi lời mời họp và chuẩn bị sẵn phương án demo theo đúng ngành của Anh/Chị nhé.',
    },
    {
        tag: 'Chê giá cao / Cân nhắc',
        weight: 18,
        suggestStage: 'quoted',
        pattern: /\b(giá cao|hơi đắt|đắt quá|mắc quá|để xem lại|cân nhắc|hỏi sếp|bàn lại|ngân sách hạn chế|giảm giá|ưu đãi)\b/i,
        replyHint: 'Dạ em hiểu mình cần cân đối ngân sách ạ. Bên em có gói khởi điểm gọn nhẹ + dùng thử để kiểm chứng hiệu quả trước khi quyết định, Anh/Chị cho em biết mức ngân sách dự kiến để em đề xuất phương án phù hợp nhất nhé!',
    },
    {
        tag: 'Quan tâm dịch vụ',
        weight: 18,
        suggestStage: 'consulting',
        pattern: /\b(tư vấn|quan tâm|tìm hiểu|website|phần mềm|zalo|salemate|ai|tự động hóa|crm|app|làm web|chăm sóc khách)\b/i,
        replyHint: 'Dạ em chào Anh/Chị ạ! Anh/Chị đang muốn ưu tiên giải pháp nào trước để em gửi mẫu triển khai thực tế phù hợp nhất với bên mình nhé?',
    },
    {
        tag: 'Cần xử lý gấp',
        weight: 22,
        pattern: /\b(gấp|khẩn|nhanh giúp|ngay hôm nay|đang cần ngay|lỗi|không vào được)\b/i,
        replyHint: 'Dạ em ưu tiên hỗ trợ Anh/Chị xử lý ngay bây giờ ạ! Anh/Chị chờ em 2 phút kiểm tra nhé.',
    },
];

function localDateKey(d = new Date()): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatVnd(val: number): string {
    if (!val || val <= 0) return '0đ';
    return `${Math.round(val).toLocaleString('vi-VN')}đ`;
}

const NEGATIVE_SIGNAL_PATTERN = /(không mua|ko mua|k mua|không có nhu cầu|ko có nhu cầu|k có nhu cầu|khỏi cần|thôi em|hủy giúp|hủy đơn|đừng nhắn|nhầm số|ko cần|k cần)/i;

function classifyIntentCategory(tags: string[], text: string): { category: IntentCategory; confidence: number } {
    if (NEGATIVE_SIGNAL_PATTERN.test(text)) return { category: 'not_interested', confidence: 90 };
    if (tags.includes('Chốt / Chuyển khoản')) return { category: 'buying_ready', confidence: 92 };
    if (tags.includes('Hỏi báo giá')) return { category: 'price_inquiry', confidence: 86 };
    if (tags.includes('Xin demo / Dùng thử')) return { category: 'demo_request', confidence: 84 };
    if (tags.includes('Cần gọi lại / Để lại SĐT') || tags.includes('Hẹn lịch gặp / Họp')) return { category: 'callback_request', confidence: 82 };
    if (tags.includes('Chê giá cao / Cân nhắc')) return { category: 'objection', confidence: 76 };
    if (tags.includes('Cần xử lý gấp')) return { category: 'support', confidence: 74 };
    if (tags.length > 0) return { category: 'price_inquiry', confidence: 65 };
    return { category: 'unknown', confidence: 30 };
}

function scoreMessageHeuristic(text: string, prevScore = 0): {
    score: number;
    tier: LeadTier;
    tags: string[];
    intentCategory: IntentCategory;
    intentConfidence: number;
    suggestedStage: PipelineStage | null;
    summary: string;
    suggestedReply: string;
} {
    const clean = String(text || '').trim();
    if (!clean) {
        return {
            score: prevScore,
            tier: prevScore >= 70 ? 'hot' : prevScore >= 40 ? 'warm' : 'cold',
            tags: [],
            intentCategory: 'unknown',
            intentConfidence: 0,
            suggestedStage: null,
            summary: '',
            suggestedReply: '',
        };
    }

    if (NEGATIVE_SIGNAL_PATTERN.test(clean)) {
        const cooled = Math.max(0, Math.min(25, Math.round(prevScore * 0.25)));
        return {
            score: cooled,
            tier: 'cold',
            tags: ['Không có nhu cầu'],
            intentCategory: 'not_interested',
            intentConfidence: 90,
            suggestedStage: null,
            summary: `Khách có dấu hiệu từ chối / giảm nhu cầu: "${clean.slice(0, 90)}"`,
            suggestedReply: 'Dạ em cảm ơn Anh/Chị đã phản hồi ạ. Khi nào mình cần hỗ trợ thêm cứ nhắn em nhé!',
        };
    }

    let delta = 10; // baseline engagement for replying
    const matchedTags: string[] = [];
    let bestStage: PipelineStage | null = null;
    let bestReply = '';

    for (const rule of BUYING_SIGNAL_RULES) {
        if (rule.pattern.test(clean)) {
            delta += rule.weight;
            matchedTags.push(rule.tag);
            if (!bestReply) bestReply = rule.replyHint;
            if (rule.suggestStage && (!bestStage || STAGE_ORDER[rule.suggestStage] > STAGE_ORDER[bestStage])) {
                bestStage = rule.suggestStage;
            }
        }
    }

    // Bonus for longer substantive messages or direct questions
    if (clean.length >= 60) delta += 8;
    if (clean.includes('?')) delta += 6;

    // Combine smoothly with previous score (keep peak buying momentum)
    const score = Math.max(0, Math.min(100, Math.max(delta, Math.round(prevScore * 0.65 + delta * 0.75))));
    const tier: LeadTier = score >= 70 ? 'hot' : score >= 40 ? 'warm' : 'cold';
    const intent = classifyIntentCategory(matchedTags, clean);
    const summary = matchedTags.length > 0
        ? `Khách thể hiện tín hiệu: ${matchedTags.join(', ')} ("${clean.slice(0, 90)}")`
        : `Khách nhắn: "${clean.slice(0, 100)}"`;

    return {
        score,
        tier,
        tags: matchedTags,
        intentCategory: intent.category,
        intentConfidence: intent.confidence,
        suggestedStage: bestStage,
        summary,
        suggestedReply: bestReply || 'Dạ em cảm ơn Anh/Chị đã nhắn tin ạ! Em xin phép hỗ trợ chi tiết ngay cho mình nhé.',
    };
}

class AILeadScoringService {
    private static instance: AILeadScoringService;
    private started = false;
    private cachedConfig: LeadScoringConfig | null = null;
    private watchdogTimer: ReturnType<typeof setInterval> | null = null;
    private aiEnrichLastAt = new Map<string, number>();
    private aiEnrichInFlight = 0;
    private aiEnrichGlobalLastAt = 0;
    private static readonly AI_ENRICH_CONTACT_COOLDOWN_MS = 15 * 60 * 1000;
    private static readonly AI_ENRICH_GLOBAL_GAP_MS = 20_000;
    private static readonly AI_ENRICH_MAX_MAP_SIZE = 2048;

    public static getInstance(): AILeadScoringService {
        if (!AILeadScoringService.instance) {
            AILeadScoringService.instance = new AILeadScoringService();
        }
        return AILeadScoringService.instance;
    }

    public getConfig(): LeadScoringConfig {
        if (this.cachedConfig) return this.cachedConfig;
        try {
            const raw = DatabaseService.getInstance().getSetting(CONFIG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                this.cachedConfig = {
                    ...DEFAULT_LEAD_SCORING_CONFIG,
                    ...parsed,
                    hotThreshold: Math.max(40, Math.min(95, Number(parsed.hotThreshold) || 70)),
                    warmThreshold: Math.max(15, Math.min(70, Number(parsed.warmThreshold) || 40)),
                    hotAlertCooldownHours: Math.max(1, Math.min(48, Number(parsed.hotAlertCooldownHours) || 6)),
                    antiDropSlaMinutes: Math.max(5, Math.min(240, Number(parsed.antiDropSlaMinutes) || 15)),
                    eodSummaryHour: Math.max(0, Math.min(23, Number(parsed.eodSummaryHour ?? 18))),
                };
                return this.cachedConfig;
            }
        } catch {}
        this.cachedConfig = { ...DEFAULT_LEAD_SCORING_CONFIG };
        return this.cachedConfig;
    }

    public saveConfig(patch: Partial<LeadScoringConfig>): LeadScoringConfig {
        const merged: LeadScoringConfig = { ...this.getConfig(), ...patch };
        this.cachedConfig = merged;
        const db = DatabaseService.getInstance();
        db.setSetting(CONFIG_KEY, JSON.stringify(merged));
        db.save();
        return merged;
    }

    public start(): void {
        if (this.started) return;
        this.started = true;

        // 1. Realtime Zalo & Telegram message hook
        EventBroadcaster.onBeforeSend('event:message', (payload: any) => {
            try {
                if (
                    payload?.silent ||
                    payload?.isCatchUp ||
                    payload?.suppressNotification ||
                    payload?.isHistory
                ) {
                    return;
                }
                const msg = payload?.message;
                // Skip group chats (type === 1) and bots immediately before touching config/DB
                if (!msg || Number(msg.type) === 1 || Number(msg.is_cov_bot) === 1) return;
                if (!this.getConfig().enabled) return;
                const ownerZaloId = String(payload?.zaloId || '');
                if (!ownerZaloId) return;
                const threadId = String(msg.threadId || msg.data?.uidFrom || msg.data?.idTo || '');
                if (!threadId) return;
                const content = typeof msg.data?.content === 'string'
                    ? msg.data.content
                    : (typeof msg.content === 'string' ? msg.content : '');
                const senderName = String(msg.data?.dName || msg.senderName || '').trim();
                const channel = DatabaseService.getInstance().normalizeAIChannel(payload?.channel, ownerZaloId);

                if (msg.isSelf) {
                    this.recordStaffReply(ownerZaloId, threadId);
                } else if (content.trim().length >= 2) {
                    void this.scoreIncomingMessage({
                        ownerZaloId,
                        contactId: threadId,
                        channel,
                        displayName: senderName,
                        content: content.trim(),
                    });
                }
            } catch {}
        });

        // 2. Realtime Facebook message hook
        EventBroadcaster.onBeforeSend('fb:onMessage', (payload: any) => {
            try {
                if (!this.getConfig().enabled) return;
                const ownerId = String(payload?.fbAccountId || payload?.accountId || payload?.zaloId || '');
                const msg = payload?.message || payload;
                if (!ownerId || !msg) return;
                const threadId = String(msg.threadId || msg.thread_id || '');
                if (!threadId) return;
                const content = String(msg.content || msg.body || msg.text || '').trim();
                const isSelf = Boolean(msg.isSelf || msg.is_sent);
                if (isSelf) {
                    this.recordStaffReply(ownerId, threadId);
                } else if (content.length >= 2) {
                    void this.scoreIncomingMessage({
                        ownerZaloId: ownerId,
                        contactId: threadId,
                        channel: 'facebook',
                        displayName: String(msg.senderName || msg.authorName || '').trim(),
                        content,
                    });
                }
            } catch {}
        });

        // 3. Periodic Anti-Drop + EOD Summary watchdog (every 5 minutes)
        this.watchdogTimer = setInterval(() => {
            void this.runScheduledWatchdog();
        }, 5 * 60 * 1000);
        (this.watchdogTimer as any)?.unref?.();

        Logger.log('[AILeadScoring] Started realtime lead scoring, Kanban sync & Anti-Drop watchdog');
    }

    public stop(): void {
        if (this.watchdogTimer) {
            clearInterval(this.watchdogTimer);
            this.watchdogTimer = null;
        }
    }

    private rowToLead(r: any): LeadRecord {
        let tags: string[] = [];
        try {
            const parsed = JSON.parse(r.tags_json || '[]');
            if (Array.isArray(parsed)) tags = parsed.map(String);
        } catch {}
        return {
            id: Number(r.id),
            owner_zalo_id: String(r.owner_zalo_id || ''),
            contact_id: String(r.contact_id || ''),
            channel: String(r.channel || 'zalo'),
            display_name: String(r.display_name || r.contact_id || ''),
            phone: String(r.phone || ''),
            avatar: String(r.avatar || ''),
            tier: (r.tier || 'cold') as LeadTier,
            score: Number(r.score) || 0,
            stage: (r.stage || 'new') as PipelineStage,
            deal_value: Number(r.deal_value) || 0,
            tags,
            intent_category: (r.intent_category || 'unknown') as IntentCategory,
            intent_confidence: Number(r.intent_confidence) || 0,
            manual_tier: (r.manual_tier || '') as LeadTier | '',
            tier_locked: Number(r.tier_locked) === 1,
            manual_override_at: Number(r.manual_override_at) || 0,
            intent_summary: String(r.intent_summary || ''),
            suggested_reply: String(r.suggested_reply || ''),
            last_customer_msg: String(r.last_customer_msg || ''),
            last_customer_at: Number(r.last_customer_at) || 0,
            last_staff_reply_at: Number(r.last_staff_reply_at) || 0,
            lark_alerted_at: Number(r.lark_alerted_at) || 0,
            source: String(r.source || 'chat'),
            notes: String(r.notes || ''),
            created_at: Number(r.created_at) || 0,
            updated_at: Number(r.updated_at) || 0,
        };
    }

    private recordStaffReply(ownerZaloId: string, contactId: string): void {
        try {
            const db = DatabaseService.getInstance();
            const now = Date.now();
            db.run(
                `UPDATE crm_lead_scores
                 SET last_staff_reply_at = ?, updated_at = ?,
                     stage = CASE WHEN stage = 'new' THEN 'consulting' ELSE stage END
                 WHERE owner_zalo_id = ? AND contact_id = ?`,
                [now, now, ownerZaloId, contactId],
            );
        } catch {}
    }

    public async scoreIncomingMessage(params: {
        ownerZaloId: string;
        contactId: string;
        channel?: string;
        displayName?: string;
        phone?: string;
        avatar?: string;
        content: string;
        source?: string;
        forceScore?: number;
        forceStage?: PipelineStage;
        extraTags?: string[];
    }): Promise<LeadRecord | null> {
        const db = DatabaseService.getInstance();
        const cfg = this.getConfig();
        const now = Date.now();
        const channel = params.channel || db.normalizeAIChannel(undefined, params.ownerZaloId);

        const existingRow = (db as any).queryOne(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ?`,
            [params.ownerZaloId, params.contactId],
        );
        const existing = existingRow ? this.rowToLead(existingRow) : null;

        // Resolve display name / phone / avatar from contacts or conversations if missing
        let displayName = params.displayName || existing?.display_name || '';
        let phone = params.phone || existing?.phone || '';
        let avatar = params.avatar || existing?.avatar || '';
        if (!displayName || !phone) {
            try {
                const c = db.getContactById(params.ownerZaloId, params.contactId) as any;
                if (c) {
                    if (!displayName) displayName = String(c.display_name || c.alias || '').trim();
                    if (!phone) phone = String(c.phone || '').trim();
                    if (!avatar) avatar = String(c.avatar || '').trim();
                }
            } catch {}
        }
        // Extract Vietnamese phone number from message if mentioned
        if (!phone) {
            const mPhone = params.content.match(/\b(0[35789]\d{8})\b/);
            if (mPhone) phone = mPhone[1];
        }

        const evalRes = scoreMessageHeuristic(params.content, existing?.score || 0);
        const finalScore = typeof params.forceScore === 'number'
            ? Math.max(evalRes.score, params.forceScore)
            : evalRes.score;
        const autoTier: LeadTier =
            finalScore >= cfg.hotThreshold ? 'hot'
                : finalScore >= cfg.warmThreshold ? 'warm'
                    : 'cold';
        // Respect manual Hot/Warm/Cold override locked by Sales/Manager
        const finalTier: LeadTier =
            existing?.tier_locked && existing?.manual_tier
                ? existing.manual_tier
                : autoTier;
        const finalIntentCategory = evalRes.intentCategory;
        const finalIntentConfidence = evalRes.intentConfidence;

        const mergedTags = Array.from(new Set([...(existing?.tags || []), ...evalRes.tags, ...(params.extraTags || [])])).slice(0, 8);

        // Advance stage automatically (never downgrade a won/negotiating stage)
        let finalStage: PipelineStage = existing?.stage || 'new';
        if (params.forceStage) {
            finalStage = params.forceStage;
        } else if (evalRes.suggestedStage && finalStage !== 'won' && finalStage !== 'lost') {
            if (STAGE_ORDER[evalRes.suggestedStage] > STAGE_ORDER[finalStage]) {
                finalStage = evalRes.suggestedStage;
            }
        }

        let intentSummary = evalRes.summary || existing?.intent_summary || '';
        let suggestedReply = evalRes.suggestedReply || existing?.suggested_reply || '';

        // Optional fast AI enrichment for warm & hot leads using recent context
        if (cfg.useAiEnrichment && (finalTier === 'hot' || finalTier === 'warm') && params.content.length >= 15) {
            const enrichKey = `${params.ownerZaloId}:${params.contactId}`;
            const lastForContact = this.aiEnrichLastAt.get(enrichKey) || 0;
            const canEnrichNow =
                this.aiEnrichInFlight < 1 &&
                now - this.aiEnrichGlobalLastAt >= AILeadScoringService.AI_ENRICH_GLOBAL_GAP_MS &&
                now - lastForContact >= AILeadScoringService.AI_ENRICH_CONTACT_COOLDOWN_MS;
            if (canEnrichNow) {
                let isQuietChat = false;
                try {
                    const quietRow = db.queryOne<{ is_muted?: number; is_in_others?: number; telegram_archived?: number }>(
                        `SELECT is_muted, is_in_others, telegram_archived FROM contacts WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
                        [params.ownerZaloId, params.contactId],
                    );
                    isQuietChat = Boolean(
                        quietRow &&
                        (Number(quietRow.is_muted) === 1 ||
                            Number(quietRow.is_in_others) === 1 ||
                            Number(quietRow.telegram_archived) === 1),
                    );
                } catch {}
                if (!isQuietChat) {
                    const aiSvc = AIAssistantService.getInstance();
                    const primary = aiSvc.getDefaultAssistant();
                    if (primary && primary.enabled && !String(primary.platform || '').startsWith('web_')) {
                        this.aiEnrichInFlight++;
                        this.aiEnrichGlobalLastAt = now;
                        this.aiEnrichLastAt.set(enrichKey, now);
                        if (this.aiEnrichLastAt.size > AILeadScoringService.AI_ENRICH_MAX_MAP_SIZE) {
                            const oldest = this.aiEnrichLastAt.keys().next().value;
                            if (oldest) this.aiEnrichLastAt.delete(oldest);
                        }
                        try {
                            const resp = await Promise.race([
                                aiSvc.chatRaw(
                                    primary.id,
                                    [
                                        {
                                            role: 'system',
                                            content:
                                                'Bạn là chuyên gia chốt sale B2B/CSKH tiếng Việt. Trả về JSON duy nhất: {"summary":"tóm tắt nhu cầu 1 câu ngắn","reply":"1 câu gợi ý trả lời chốt sale tự nhiên, lịch sự"}',
                                        },
                                        {
                                            role: 'user',
                                            content: `Khách "${displayName || params.contactId}" (${channel}) vừa nhắn: "${params.content.slice(0, 400)}"`,
                                        },
                                    ],
                                    { maxTokens: 260, temperature: 0.4 },
                                    { feature: 'chat', channel },
                                ),
                                new Promise<null>((r) => setTimeout(() => r(null), 9000)),
                            ]);
                            if (resp?.result) {
                                const raw = String(resp.result);
                                const s = raw.indexOf('{');
                                const e = raw.lastIndexOf('}');
                                if (s !== -1 && e > s) {
                                    const parsed = JSON.parse(raw.slice(s, e + 1));
                                    if (parsed.summary) intentSummary = String(parsed.summary).slice(0, 240);
                                    if (parsed.reply) suggestedReply = String(parsed.reply).slice(0, 420);
                                }
                            }
                        } catch {} finally {
                            this.aiEnrichInFlight = Math.max(0, this.aiEnrichInFlight - 1);
                        }
                    }
                }
            }
        }

        let larkAlertedAt = existing?.lark_alerted_at || 0;
        const cooldownMs = cfg.hotAlertCooldownHours * 60 * 60 * 1000;
        const targetLarkUrl = String(cfg.larkTargetWebhookUrl || '').trim();
        const shouldAlertLark =
            cfg.larkHotAlertEnabled &&
            Boolean(targetLarkUrl) &&
            finalTier === 'hot' &&
            now - larkAlertedAt >= cooldownMs;

        if (shouldAlertLark) {
            larkAlertedAt = now;
        }

        db.run(
            `INSERT INTO crm_lead_scores (
                owner_zalo_id, contact_id, channel, display_name, phone, avatar,
                tier, score, stage, deal_value, tags_json, intent_category, intent_confidence, intent_summary, suggested_reply,
                last_customer_msg, last_customer_at, last_staff_reply_at, lark_alerted_at,
                source, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
                channel = excluded.channel,
                display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE crm_lead_scores.display_name END,
                phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
                avatar = CASE WHEN excluded.avatar != '' THEN excluded.avatar ELSE crm_lead_scores.avatar END,
                tier = CASE WHEN crm_lead_scores.tier_locked = 1 AND crm_lead_scores.manual_tier != '' THEN crm_lead_scores.manual_tier ELSE excluded.tier END,
                score = excluded.score,
                stage = excluded.stage,
                tags_json = excluded.tags_json,
                intent_category = excluded.intent_category,
                intent_confidence = excluded.intent_confidence,
                intent_summary = excluded.intent_summary,
                suggested_reply = excluded.suggested_reply,
                last_customer_msg = excluded.last_customer_msg,
                last_customer_at = excluded.last_customer_at,
                lark_alerted_at = excluded.lark_alerted_at,
                updated_at = excluded.updated_at`,
            [
                params.ownerZaloId,
                params.contactId,
                channel,
                displayName || params.contactId,
                phone,
                avatar,
                finalTier,
                finalScore,
                finalStage,
                existing?.deal_value || 0,
                JSON.stringify(mergedTags),
                finalIntentCategory,
                finalIntentConfidence,
                intentSummary,
                suggestedReply,
                params.content.slice(0, 500),
                now,
                existing?.last_staff_reply_at || 0,
                larkAlertedAt,
                params.source || existing?.source || 'chat',
                existing?.notes || '',
                existing?.created_at || now,
                now,
            ],
        );

        const updatedRow = (db as any).queryOne(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ?`,
            [params.ownerZaloId, params.contactId],
        );
        const lead = updatedRow ? this.rowToLead(updatedRow) : null;

        if (lead) {
            EventBroadcaster.emit('crm:leadScored', { lead });
            if (finalTier === 'hot') {
                AIActivityService.getInstance().record({
                    kind: 'system',
                    status: 'success',
                    title: `Phát hiện Khách NÓNG (${finalScore}/100): ${lead.display_name}`,
                    detail: `${mergedTags.join(', ') || 'Quan tâm cao'} · "${params.content.slice(0, 80)}"`,
                    channel,
                });
            }
            if (shouldAlertLark && targetLarkUrl) {
                void LarkAlertService.getInstance().sendCustomCard({
                    webhookUrl: targetLarkUrl,
                    title: `🔥 Khách hàng NÓNG (${finalScore}/100) — ${lead.display_name}`,
                    template: 'orange',
                    body:
                        (cfg.larkTargetName ? `• **Người/Nhóm nhận:** ${cfg.larkTargetName}\n` : '') +
                        `• **Khách hàng:** ${lead.display_name}${lead.phone ? ` (\`${lead.phone}\`)` : ''}\n` +
                        `• **Kênh:** ${channel.toUpperCase()} · **Giai đoạn:** ${PIPELINE_STAGES.find((s) => s.id === lead.stage)?.label || lead.stage}\n` +
                        `• **Tín hiệu AI phát hiện:** ${mergedTags.length ? mergedTags.join(' · ') : 'Mức độ quan tâm rất cao'}\n` +
                        `• **Tin nhắn khách vừa gửi:** "${params.content.slice(0, 220)}"\n` +
                        `• **Tóm tắt AI:** ${intentSummary}\n` +
                        `• **Gợi ý câu chốt sale:** _"${suggestedReply}"_`,
                });
            }
        }
        return lead;
    }

    /** Upsert a lead directly (e.g. from GoTek Website form or manual creation). */
    public upsertLeadDirect(params: {
        ownerZaloId: string;
        contactId: string;
        channel?: string;
        displayName: string;
        phone?: string;
        tier?: LeadTier;
        score?: number;
        stage?: PipelineStage;
        dealValue?: number;
        tags?: string[];
        intentSummary?: string;
        suggestedReply?: string;
        source?: string;
        notes?: string;
    }): LeadRecord | null {
        const db = DatabaseService.getInstance();
        const now = Date.now();
        db.run(
            `INSERT INTO crm_lead_scores (
                owner_zalo_id, contact_id, channel, display_name, phone, avatar,
                tier, score, stage, deal_value, tags_json, intent_summary, suggested_reply,
                last_customer_msg, last_customer_at, last_staff_reply_at, lark_alerted_at,
                source, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, '', ?, 0, 0, ?, ?, ?, ?)
            ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
                display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE crm_lead_scores.display_name END,
                phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
                tier = excluded.tier,
                score = MAX(crm_lead_scores.score, excluded.score),
                tags_json = excluded.tags_json,
                intent_summary = CASE WHEN excluded.intent_summary != '' THEN excluded.intent_summary ELSE crm_lead_scores.intent_summary END,
                updated_at = excluded.updated_at`,
            [
                params.ownerZaloId,
                params.contactId,
                params.channel || 'zalo',
                params.displayName,
                params.phone || '',
                params.tier || 'hot',
                params.score ?? 85,
                params.stage || 'new',
                params.dealValue ?? 0,
                JSON.stringify(params.tags || ['Website gotek.asia']),
                params.intentSummary || '',
                params.suggestedReply || '',
                now,
                params.source || 'gotek_web',
                params.notes || '',
                now,
                now,
            ],
        );
        db.save();
        const row = (db as any).queryOne(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ?`,
            [params.ownerZaloId, params.contactId],
        );
        const lead = row ? this.rowToLead(row) : null;
        if (lead) EventBroadcaster.emit('crm:leadScored', { lead });
        return lead;
    }

    /** List all pipeline leads with optional filters. */
    public listPipelineLeads(opts?: {
        ownerZaloId?: string;
        tier?: LeadTier | 'all';
        stage?: PipelineStage | 'all';
        search?: string;
        limit?: number;
    }): {
        leads: LeadRecord[];
        summary: {
            total: number;
            hot: number;
            warm: number;
            cold: number;
            totalDealValue: number;
            wonValue: number;
            byStage: Record<PipelineStage, { count: number; value: number }>;
        };
    } {
        const db = DatabaseService.getInstance();
        const clauses: string[] = [];
        const args: any[] = [];
        if (opts?.ownerZaloId) {
            clauses.push('owner_zalo_id = ?');
            args.push(opts.ownerZaloId);
        }
        if (opts?.tier && opts.tier !== 'all') {
            clauses.push('tier = ?');
            args.push(opts.tier);
        }
        if (opts?.stage && opts.stage !== 'all') {
            clauses.push('stage = ?');
            args.push(opts.stage);
        }
        if (opts?.search?.trim()) {
            const q = `%${opts.search.trim()}%`;
            clauses.push('(display_name LIKE ? OR phone LIKE ? OR intent_summary LIKE ? OR tags_json LIKE ?)');
            args.push(q, q, q, q);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const limit = Math.max(1, Math.min(500, Number(opts?.limit) || 250));
        const rows = (db as any).query(
            `SELECT * FROM crm_lead_scores ${where} ORDER BY score DESC, updated_at DESC LIMIT ?`,
            [...args, limit],
        ) as any[];
        const leads = (rows || []).map((r) => this.rowToLead(r));

        const byStage: Record<PipelineStage, { count: number; value: number }> = {
            new: { count: 0, value: 0 },
            consulting: { count: 0, value: 0 },
            quoted: { count: 0, value: 0 },
            negotiating: { count: 0, value: 0 },
            won: { count: 0, value: 0 },
            lost: { count: 0, value: 0 },
        };
        let hot = 0;
        let warm = 0;
        let cold = 0;
        let totalDealValue = 0;
        let wonValue = 0;

        for (const l of leads) {
            if (l.tier === 'hot') hot++;
            else if (l.tier === 'warm') warm++;
            else cold++;
            totalDealValue += l.deal_value;
            if (l.stage === 'won') wonValue += l.deal_value;
            if (byStage[l.stage]) {
                byStage[l.stage].count++;
                byStage[l.stage].value += l.deal_value;
            }
        }

        return {
            leads,
            summary: { total: leads.length, hot, warm, cold, totalDealValue, wonValue, byStage },
        };
    }

    public updateLead(params: {
        ownerZaloId: string;
        contactId: string;
        stage?: PipelineStage;
        dealValue?: number;
        tier?: LeadTier;
        notes?: string;
        tags?: string[];
    }): { success: boolean; lead?: LeadRecord } {
        const db = DatabaseService.getInstance();
        const sets: string[] = ['updated_at = ?'];
        const args: any[] = [Date.now()];
        if (params.stage) { sets.push('stage = ?'); args.push(params.stage); }
        if (typeof params.dealValue === 'number' && !Number.isNaN(params.dealValue)) {
            sets.push('deal_value = ?');
            args.push(Math.max(0, params.dealValue));
        }
        if (params.tier) {
            sets.push('tier = ?', 'manual_tier = ?', 'tier_locked = 1', 'manual_override_at = ?');
            args.push(params.tier, params.tier, Date.now());
        }
        if (typeof params.notes === 'string') { sets.push('notes = ?'); args.push(params.notes); }
        if (Array.isArray(params.tags)) { sets.push('tags_json = ?'); args.push(JSON.stringify(params.tags)); }

        db.run(
            `UPDATE crm_lead_scores SET ${sets.join(', ')} WHERE owner_zalo_id = ? AND contact_id = ?`,
            [...args, params.ownerZaloId, params.contactId],
        );
        db.save();
        const row = (db as any).queryOne(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ?`,
            [params.ownerZaloId, params.contactId],
        );
        const lead = row ? this.rowToLead(row) : undefined;
        if (lead) EventBroadcaster.emit('crm:leadScored', { lead });
        return { success: Boolean(lead), lead };
    }

    public getLeadByContact(ownerZaloId: string, contactId: string): LeadRecord | null {
        const db = DatabaseService.getInstance();
        const row = (db as any).queryOne(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
            [ownerZaloId, contactId],
        );
        return row ? this.rowToLead(row) : null;
    }

    public getLeadsMapByOwner(ownerZaloId: string): Record<string, LeadRecord> {
        const db = DatabaseService.getInstance();
        const rows = (db as any).query(
            `SELECT * FROM crm_lead_scores WHERE owner_zalo_id = ? ORDER BY updated_at DESC LIMIT 1000`,
            [ownerZaloId],
        ) as any[];
        const map: Record<string, LeadRecord> = {};
        for (const r of rows || []) {
            const lead = this.rowToLead(r);
            map[lead.contact_id] = lead;
        }
        return map;
    }

    public setManualTier(params: { ownerZaloId: string; contactId: string; tier: LeadTier | null; displayName?: string; channel?: string }): { success: boolean; lead?: LeadRecord } {
        const db = DatabaseService.getInstance();
        const now = Date.now();
        const existing = this.getLeadByContact(params.ownerZaloId, params.contactId);
        if (!existing && params.tier) {
            const score = params.tier === 'hot' ? 85 : params.tier === 'warm' ? 55 : 20;
            db.run(
                `INSERT INTO crm_lead_scores (
                    owner_zalo_id, contact_id, channel, display_name, tier, manual_tier, tier_locked, manual_override_at,
                    score, stage, source, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 'new', 'manual', ?, ?)`,
                [params.ownerZaloId, params.contactId, params.channel || 'zalo', params.displayName || params.contactId, params.tier, params.tier, now, score, now, now],
            );
        } else if (existing) {
            if (params.tier) {
                db.run(
                    `UPDATE crm_lead_scores SET tier = ?, manual_tier = ?, tier_locked = 1, manual_override_at = ?, updated_at = ? WHERE owner_zalo_id = ? AND contact_id = ?`,
                    [params.tier, params.tier, now, now, params.ownerZaloId, params.contactId],
                );
            } else {
                const cfg = this.getConfig();
                const autoTier: LeadTier = existing.score >= cfg.hotThreshold ? 'hot' : existing.score >= cfg.warmThreshold ? 'warm' : 'cold';
                db.run(
                    `UPDATE crm_lead_scores SET tier = ?, manual_tier = '', tier_locked = 0, manual_override_at = 0, updated_at = ? WHERE owner_zalo_id = ? AND contact_id = ?`,
                    [autoTier, now, params.ownerZaloId, params.contactId],
                );
            }
        }
        db.save();
        const lead = this.getLeadByContact(params.ownerZaloId, params.contactId) || undefined;
        if (lead) EventBroadcaster.emit('crm:leadScored', { lead });
        return { success: Boolean(lead), lead };
    }

    public deleteLead(ownerZaloId: string, contactId: string): { success: boolean } {
        const db = DatabaseService.getInstance();
        db.run(`DELETE FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ?`, [ownerZaloId, contactId]);
        db.save();
        return { success: true };
    }

    /** Bulk scan recent 1:1 conversations in SQLite to populate the AI Lead Scoring & Kanban Pipeline immediately. */
    public async rescanRecentConversations(ownerZaloId?: string, limit = 80): Promise<{ scanned: number; hot: number; warm: number }> {
        const db = DatabaseService.getInstance();
        const cfg = this.getConfig();
        const safeLimit = Math.min(200, Math.max(10, Number(limit) || 80));

        // Query `contacts` (indexed by last_message_time) instead of full-scanning millions of `messages` rows!
        const recentThreads = (ownerZaloId
            ? (db as any).query(
                `SELECT owner_zalo_id, contact_id AS thread_id, last_message_time AS last_ts
                 FROM contacts
                 WHERE owner_zalo_id = ? AND last_message_time > 0 AND COALESCE(is_in_others, 0) = 0
                 ORDER BY last_message_time DESC LIMIT ?`,
                [ownerZaloId, safeLimit],
            )
            : (db as any).query(
                `SELECT owner_zalo_id, contact_id AS thread_id, last_message_time AS last_ts
                 FROM contacts
                 WHERE last_message_time > 0 AND COALESCE(is_in_others, 0) = 0
                 ORDER BY last_message_time DESC LIMIT ?`,
                [safeLimit],
            )) as Array<{ owner_zalo_id: string; thread_id: string; last_ts: number }>;

        let scanned = 0;
        let hot = 0;
        let warm = 0;
        let idx = 0;

        for (const t of recentThreads || []) {
            idx++;
            if (idx % 6 === 0) await new Promise((r) => setImmediate(r));
            const msgs = (db as any).query(
                `SELECT is_sent, content, timestamp, sender_name FROM messages
                 WHERE owner_zalo_id = ? AND thread_id = ?
                 ORDER BY timestamp DESC, msg_id DESC LIMIT 10`,
                [t.owner_zalo_id, t.thread_id],
            ) as Array<{ is_sent: number; content: string; timestamp: number; sender_name: string }>;
            const customerMsgs = (msgs || []).filter((m) => m.is_sent === 0 && m.content?.trim());
            if (!customerMsgs.length) continue;

            const combined = customerMsgs.slice(0, 4).map((m) => m.content.trim()).reverse().join(' | ');
            const lastCust = customerMsgs[0];
            const lastStaff = (msgs || []).find((m) => m.is_sent === 1);
            const ev = scoreMessageHeuristic(combined, 0);
            const tier: LeadTier = ev.score >= cfg.hotThreshold ? 'hot' : ev.score >= cfg.warmThreshold ? 'warm' : 'cold';
            const channel = db.normalizeAIChannel(undefined, t.owner_zalo_id);

            let displayName = String(lastCust.sender_name || '').trim();
            let phone = '';
            let avatar = '';
            try {
                const c = db.getContactById(t.owner_zalo_id, t.thread_id) as any;
                if (c) {
                    displayName = String(c.display_name || c.alias || displayName).trim();
                    phone = String(c.phone || '').trim();
                    avatar = String(c.avatar || '').trim();
                }
            } catch {}
            if (!phone) {
                const mPhone = combined.match(/\b(0[35789]\d{8})\b/);
                if (mPhone) phone = mPhone[1];
            }

            const now = Date.now();
            const stage: PipelineStage = ev.suggestedStage || (lastStaff ? 'consulting' : 'new');
            db.run(
                `INSERT INTO crm_lead_scores (
                    owner_zalo_id, contact_id, channel, display_name, phone, avatar,
                    tier, score, stage, deal_value, tags_json, intent_summary, suggested_reply,
                    last_customer_msg, last_customer_at, last_staff_reply_at, lark_alerted_at,
                    source, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, 0, 'chat', '', ?, ?)
                ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
                    display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE crm_lead_scores.display_name END,
                    phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
                    tier = CASE WHEN crm_lead_scores.tier_locked = 1 AND crm_lead_scores.manual_tier != '' THEN crm_lead_scores.manual_tier ELSE excluded.tier END,
                    score = MAX(crm_lead_scores.score, excluded.score),
                    tags_json = excluded.tags_json,
                    intent_summary = excluded.intent_summary,
                    suggested_reply = excluded.suggested_reply,
                    last_customer_msg = excluded.last_customer_msg,
                    last_customer_at = excluded.last_customer_at,
                    last_staff_reply_at = MAX(crm_lead_scores.last_staff_reply_at, excluded.last_staff_reply_at),
                    updated_at = excluded.updated_at`,
                [
                    t.owner_zalo_id,
                    t.thread_id,
                    channel,
                    displayName || t.thread_id,
                    phone,
                    avatar,
                    tier,
                    ev.score,
                    stage,
                    JSON.stringify(ev.tags),
                    ev.summary,
                    ev.suggestedReply,
                    lastCust.content.slice(0, 500),
                    Number(lastCust.timestamp) || now,
                    Number(lastStaff?.timestamp) || 0,
                    now,
                    now,
                ],
            );
            scanned++;
            if (tier === 'hot') hot++;
            else if (tier === 'warm') warm++;
        }
        db.save();
        return { scanned, hot, warm };
    }

    /** Feature #2: Detect forgotten / unanswered / hesitant leads that risk dropping off. */
    public getAntiDropLeads(opts?: { ownerZaloId?: string; slaMinutes?: number; limit?: number }): AntiDropLeadItem[] {
        const db = DatabaseService.getInstance();
        const cfg = this.getConfig();
        const slaMs = (opts?.slaMinutes || cfg.antiDropSlaMinutes) * 60 * 1000;
        const now = Date.now();
        const limit = Math.max(1, Math.min(100, Number(opts?.limit) || 40));

        const whereOwner = opts?.ownerZaloId ? 'AND owner_zalo_id = ?' : '';
        const args: any[] = opts?.ownerZaloId ? [opts.ownerZaloId, limit * 2] : [limit * 2];

        const rows = (db as any).query(
            `SELECT * FROM crm_lead_scores
             WHERE stage NOT IN ('won', 'lost')
               ${whereOwner}
             ORDER BY score DESC, last_customer_at DESC
             LIMIT ?`,
            args,
        ) as any[];

        // Check active follow-up sequences
        const activeFollowupKeys = new Set<string>();
        try {
            const fuRows = (db as any).query(
                `SELECT DISTINCT owner_zalo_id, contact_id FROM ai_followup_sequences WHERE status = 'pending'`,
                [],
            ) as Array<{ owner_zalo_id: string; contact_id: string }>;
            for (const f of fuRows || []) {
                activeFollowupKeys.add(`${f.owner_zalo_id}::${f.contact_id}`);
            }
        } catch {}

        const out: AntiDropLeadItem[] = [];
        for (const r of rows || []) {
            const lead = this.rowToLead(r);
            const hasActiveFollowup = activeFollowupKeys.has(`${lead.owner_zalo_id}::${lead.contact_id}`);
            const customerIsLast = lead.last_customer_at > 0 && lead.last_customer_at > lead.last_staff_reply_at;
            const waitMs = lead.last_customer_at > 0 ? Math.max(0, now - lead.last_customer_at) : 0;
            const waitingMinutes = Math.round(waitMs / 60000);

            if (customerIsLast && waitMs >= slaMs) {
                out.push({
                    ...lead,
                    reason: 'unanswered_sla',
                    reasonLabel: `Chưa trả lời ${waitingMinutes >= 60 ? `${Math.floor(waitingMinutes / 60)}g ${waitingMinutes % 60}p` : `${waitingMinutes} phút`}`,
                    waitingMinutes,
                    hasActiveFollowup,
                });
            } else if (!hasActiveFollowup && lead.tags.includes('Chê giá cao / Cân nhắc') && waitMs >= 4 * 60 * 60 * 1000) {
                out.push({
                    ...lead,
                    reason: 'hesitant_no_followup',
                    reasonLabel: 'Khách đang cân nhắc / chê giá — chưa lên lịch Follow-up',
                    waitingMinutes,
                    hasActiveFollowup,
                });
            } else if (!hasActiveFollowup && lead.tier === 'hot' && waitMs >= 12 * 60 * 60 * 1000) {
                out.push({
                    ...lead,
                    reason: 'hot_quiet',
                    reasonLabel: 'Khách NÓNG im lặng >12h — cần chăm sóc lại ngay',
                    waitingMinutes,
                    hasActiveFollowup,
                });
            }
            if (out.length >= limit) break;
        }
        return out;
    }

    /** Feature #2: Send executive End-of-Day KPI + Pipeline + Anti-Drop Forgotten Leads summary to a chosen Lark recipient. */
    public async sendEndOfDaySummaryToLark(
        manual = false,
        target?: { webhookUrl?: string; recipientName?: string },
    ): Promise<{ success: boolean; error?: string; stats: any }> {
        const cfg = this.getConfig();
        const targetWebhookUrl = String(target?.webhookUrl || cfg.larkTargetWebhookUrl || '').trim();
        const recipientName = String(target?.recipientName || cfg.larkTargetName || '').trim();
        if (!targetWebhookUrl) {
            return {
                success: false,
                error: 'Chưa chọn tài khoản/nhóm Lark nhận. Vui lòng chọn người nhận trước khi gửi!',
                stats: null,
            };
        }

        const kpi = await LarkAlertService.getInstance().collectDailyKpiSnapshot();
        const pipeline = this.listPipelineLeads({ limit: 300 });
        const antiDrop = this.getAntiDropLeads({ limit: 8 });

        const antiDropLines = antiDrop.length > 0
            ? antiDrop
                .map(
                    (item, idx) =>
                        `${idx + 1}. **${item.display_name}** (${item.tier === 'hot' ? '🔥 Nóng' : '🌤 Ấm'} · ${item.score}đ) — ${item.reasonLabel}`,
                )
                .join('\n')
            : '✅ Tuyệt vời! Không có khách hàng nào bị bỏ quên hôm nay.';

        const body =
            (recipientName ? `**👤 Người / Nhóm nhận:** ${recipientName}\n\n` : '') +
            `**📈 Hoạt động tin nhắn hôm nay (${kpi.dateLabel}):**\n` +
            `• Tin khách đến: **${kpi.incomingMessages}** · Nhân sự trả lời: **${kpi.outgoingMessages}**\n` +
            `• Chiến dịch CRM: **${kpi.campaignSent}** thành công / ${kpi.campaignFailed} lỗi\n\n` +
            `**🎯 Pipeline & AI Lead Scoring:**\n` +
            `• Tổng khách theo dõi: **${pipeline.summary.total}** (🔥 Nóng: **${pipeline.summary.hot}** · 🌤 Ấm: **${pipeline.summary.warm}**)\n` +
            `• Tổng giá trị Pipeline: **${formatVnd(pipeline.summary.totalDealValue)}** · Đã chốt: **${formatVnd(pipeline.summary.wonValue)}**\n\n` +
            `**⏰ Khách có nguy cơ bị bỏ quên (Anti-Drop · ${antiDrop.length} khách):**\n` +
            antiDropLines;

        const res = await LarkAlertService.getInstance().sendCustomCard({
            webhookUrl: targetWebhookUrl,
            title: `📋 Tổng kết Kanban & KPI — ${kpi.dateLabel}${recipientName ? ` (${recipientName})` : ''}${manual ? ' · Gửi ngay' : ''}`,
            template: antiDrop.length > 0 ? 'orange' : 'green',
            body,
        });

        return {
            success: res.success,
            error: res.error,
            stats: { kpi, pipeline: pipeline.summary, antiDropCount: antiDrop.length },
        };
    }

    private async runScheduledWatchdog(): Promise<void> {
        try {
            const cfg = this.getConfig();
            if (!cfg.enabled || !cfg.eodSummaryEnabled || !String(cfg.larkTargetWebhookUrl || '').trim()) return;
            const now = new Date();
            if (now.getHours() < cfg.eodSummaryHour) return;
            const today = localDateKey(now);
            const db = DatabaseService.getInstance();
            if (db.getSetting(EOD_SENT_DATE_KEY) === today) return;

            const res = await this.sendEndOfDaySummaryToLark(false);
            if (res.success) {
                db.setSetting(EOD_SENT_DATE_KEY, today);
                db.save();
                Logger.log(`[AILeadScoring] Sent scheduled EOD KPI & Anti-Drop summary to Lark (${today})`);
            }
        } catch (err: any) {
            Logger.warn(`[AILeadScoring] runScheduledWatchdog: ${err?.message || err}`);
        }
    }
}

export default AILeadScoringService;
