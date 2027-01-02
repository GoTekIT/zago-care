import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import KnowledgeRagService from './KnowledgeRagService';
import AIActivityService from './AIActivityService';
import Logger from '../../utils/Logger';
import { sendCampaignBlock } from '../crm/campaignBlockSender';
import { DEFAULT_CAMPAIGN_SEND_OPTIONS } from '../../shared/crm/campaignSendPlan';
import { automationsPausedAfterRestore } from '../cloudflare/restoreGate';

export type FollowupCareGoal = 'customer_care' | 'post_purchase' | 'lead_nurture' | 'reactivation';

export interface FollowupStageMeta {
    day: number;
    label: string;
    objective: string;
    defaultTemplate: string;
}

export const DEFAULT_FOLLOWUP_DAYS = [1, 3, 7, 30] as const;

export const CARE_GOAL_META: Record<FollowupCareGoal, { label: string; description: string; defaultStopOnReply: boolean }> = {
    customer_care: {
        label: 'Chăm sóc & Tư vấn (1-3-7-30 ngày)',
        description: 'Ưu tiên hỏi thăm, giải đáp thắc mắc, trao giá trị và đồng hành tự nhiên theo ngữ cảnh cuộc trò chuyện.',
        defaultStopOnReply: true,
    },
    post_purchase: {
        label: 'Chăm sóc sau mua / Khách cũ (1-3-7-30 ngày)',
        description: 'Hỏi thăm trải nghiệm sử dụng, hướng dẫn tối ưu công việc và giữ kết nối định kỳ kể cả khi khách đã từng trả lời.',
        defaultStopOnReply: false,
    },
    lead_nurture: {
        label: 'Nuôi dưỡng khách đang cân nhắc (1-3-7-30 ngày)',
        description: 'Gỡ băn khoăn, chia sẻ case study / giải pháp tối ưu phù hợp nhu cầu và mời hỗ trợ 1-1 nhẹ nhàng.',
        defaultStopOnReply: true,
    },
    reactivation: {
        label: 'Tái kết nối khách lâu ngày (1-3-7-30 ngày)',
        description: 'Hỏi thăm công việc, cập nhật tiện ích mới và đề xuất hỗ trợ nhanh gọn, không làm phiền.',
        defaultStopOnReply: true,
    },
};

export function getStageMeta(day: number, careGoal: FollowupCareGoal = 'customer_care'): FollowupStageMeta {
    if (day <= 1) {
        return {
            day,
            label: `Ngày ${day} — Hỏi thăm & hỗ trợ ngay`,
            objective: careGoal === 'post_purchase'
                ? 'Xác nhận khách đã bắt đầu sử dụng thuận lợi chưa, sẵn sàng hỗ trợ cài đặt/thao tác ngay nếu gặp vướng mắc.'
                : 'Hỏi thăm nhẹ nhàng xem khách đã kịp xem thông tin vừa trao đổi chưa và có điểm nào cần làm rõ thêm.',
            defaultTemplate: careGoal === 'post_purchase'
                ? 'Dạ em chào anh/chị {name} ạ, không biết hôm nay anh/chị bắt đầu sử dụng có chỗ nào cần em hướng dẫn nhanh thêm không ạ? Em luôn sẵn sàng hỗ trợ mình ngay nhé!'
                : 'Dạ em chào anh/chị {name} ạ, không biết anh/chị đã kịp xem thông tin bên em gửi chưa ạ? Nếu có phần nào cần làm rõ thêm để phù hợp công việc mình, anh/chị cứ nhắn em hỗ trợ ngay nhé!',
        };
    }
    if (day <= 3) {
        return {
            day,
            label: `Ngày ${day} — Trao giá trị & gỡ băn khoăn`,
            objective: careGoal === 'post_purchase'
                ? 'Chia sẻ 1 mẹo sử dụng hiệu quả nhất để tối ưu công việc hằng ngày, hỏi thăm cảm nhận sau 3 ngày.'
                : 'Dựa vào nội dung khách từng quan tâm, chia sẻ thêm gợi ý thực tế hoặc giải đáp nhẹ nhàng điểm khách hay băn khoăn.',
            defaultTemplate: careGoal === 'post_purchase'
                ? 'Dạ anh/chị {name} ơi, sau vài ngày trải nghiệm anh/chị thấy quy trình hiện tại đã tiện hơn chưa ạ? Nếu muốn tối ưu thêm bước nào cho tiết kiệm thời gian, em hỗ trợ tinh chỉnh giúp mình nhé!'
                : 'Dạ em chào anh/chị {name}, em gửi thêm chút lưu ý nhỏ để anh/chị dễ cân nhắc giải pháp tiết kiệm thời gian và chi phí nhất cho bên mình ạ. Anh/chị cần em gửi bảng so sánh gọn trong 1 phút không ạ?',
        };
    }
    if (day <= 7) {
        return {
            day,
            label: `Ngày ${day} — Đề xuất phương án tối ưu`,
            objective: careGoal === 'post_purchase'
                ? 'Kiểm tra kết quả sau 1 tuần sử dụng, lắng nghe góp ý cải thiện và đề xuất tính năng hỗ trợ công việc tốt hơn.'
                : 'Hỏi thăm tiến độ công việc tuần này, đề xuất 1 phương án gọn nhất phù hợp đúng nhu cầu/ngân sách khách từng nêu.',
            defaultTemplate: careGoal === 'post_purchase'
                ? 'Dạ đã tròn 1 tuần đồng hành, em hỏi thăm anh/chị {name} xem mọi thứ vận hành ổn định hết chưa ạ? Có điểm nào cần bên em nâng cấp hoặc hỗ trợ đội ngũ thêm anh/chị cứ nhắn em nhé!'
                : 'Dạ em chào anh/chị {name}, tuần này công việc bên mình thuận lợi chứ ạ? Nếu anh/chị vẫn đang tìm phương án tối ưu hơn, em xin phép gợi ý nhanh 1 gói gọn nhẹ dễ triển khai để anh/chị tham khảo nhé!',
        };
    }
    return {
        day,
        label: `Ngày ${day} — Chăm sóc dài hạn & tái kết nối`,
        objective: 'Giữ quan hệ ấm áp sau 1 tháng, hỏi thăm tình hình công việc gần đây, chia sẻ cập nhật hữu ích hoặc ưu đãi tri ân mà không gây áp lực.',
        defaultTemplate: careGoal === 'post_purchase'
            ? 'Dạ em chào anh/chị {name} ạ! Sau 1 tháng sử dụng, bên em gửi lời hỏi thăm sức khỏe & công việc của anh/chị. Nếu cần bảo trì, nâng cấp hay hỗ trợ thêm cho nhân sự mới, anh/chị cứ nhắn em bất cứ lúc nào nhé!'
            : 'Dạ em chào anh/chị {name}, lâu rồi em chưa hỏi thăm công việc bên mình ạ. Gần đây bên em có thêm một số cập nhật tối ưu hơn nhiều cho khách hàng — khi nào anh/chị cần hỗ trợ hay trao đổi thêm cứ nhắn em nhé, chúc anh/chị tháng mới thật nhiều thuận lợi!',
    };
}

export function parseScheduleDays(input?: string | number[]): number[] {
    if (Array.isArray(input)) {
        const nums = input.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 1 && n <= 365);
        return Array.from(new Set(nums)).sort((a, b) => a - b);
    }
    const raw = String(input || '').trim();
    if (!raw) return [];
    const nums = raw
        .split(/[\s,;/]+/)
        .map((s) => Math.round(Number(s)))
        .filter((n) => Number.isFinite(n) && n >= 1 && n <= 365);
    return Array.from(new Set(nums)).sort((a, b) => a - b);
}

const OPT_OUT_PATTERNS = [
    /không\s+(?:có\s+)?nhu\s+cầu/i,
    /khong\s+(?:co\s+)?nhu\s+cau/i,
    /đừng\s+nhắn/i,
    /dung\s+nhan/i,
    /ngừng\s+nhắn/i,
    /không\s+cần\s+nữa/i,
    /khong\s+can\s+nua/i,
    /không\s+quan\s+tâm/i,
    /khong\s+quan\s+tam/i,
    /không\s+có\s+nhu\s+cầu/i,
    /khong\s+co\s+nhu\s+cau/i,
    /\b(?:ko\s+cần|k\s+cần|thôi\s+em|đã\s+mua|da\s+mua|đừng\s+gọi|dung\s+goi|nhầm\s+số|nham\s+so|chặn|block|stop|unsubscribe|spam|hủy\s+nhận\s+tin|huỷ\s+nhận\s+tin|hủy\s+đăng\s+ký|huỷ\s+đăng\s+ký)\b/i,
];

function isCustomerOptOut(text: string): boolean {
    const s = String(text || '').trim();
    if (!s) return false;
    return OPT_OUT_PATTERNS.some((re) => re.test(s));
}

function applyNameVars(tpl: string, displayName: string): string {
    const safeName = (displayName || '').trim() || 'bạn';
    return tpl
        .replace(/\{name\}|\{ten\}|\{\{name\}\}/gi, safeName)
        .replace(/\s+\n/g, '\n')
        .trim();
}

function isNumericOnly(value?: string | null): boolean {
    const clean = String(value ?? '').trim();
    return !clean || /^\d{6,}$/.test(clean);
}

function channelDisplayName(channel?: string): string {
    const c = String(channel || 'zalo').toLowerCase();
    if (c === 'facebook') return 'Facebook Messenger';
    if (c.startsWith('telegram')) return 'Telegram';
    return 'Zalo';
}

export interface EnrollFollowupParams {
    ownerZaloId: string;
    contactId: string;
    displayName?: string;
    channel?: string;
    campaignId?: number;
    days?: number[];
    careGoal?: FollowupCareGoal;
    useAiContext?: boolean;
    stopOnReply?: boolean;
    customTemplates?: Record<number, string>;
    triggerSentAt?: number;
}

class AIFollowupService {
    private static instance: AIFollowupService;
    private timer: ReturnType<typeof setInterval> | null = null;
    private running = false;
    private pendingKeys: Set<string> | null = null;

    public static getInstance(): AIFollowupService {
        if (!AIFollowupService.instance) {
            AIFollowupService.instance = new AIFollowupService();
        }
        return AIFollowupService.instance;
    }

    private ensurePendingKeys(): Set<string> {
        if (this.pendingKeys) return this.pendingKeys;
        const set = new Set<string>();
        try {
            const rows = (DatabaseService.getInstance() as any).query(
                `SELECT DISTINCT owner_zalo_id, contact_id FROM ai_followup_sequences WHERE status = 'pending' AND stop_on_reply = 1`,
                [],
            ) as Array<{ owner_zalo_id: string; contact_id: string }>;
            for (const r of rows || []) {
                if (r?.owner_zalo_id && r?.contact_id) set.add(`${r.owner_zalo_id}::${r.contact_id}`);
            }
        } catch {}
        this.pendingKeys = set;
        return set;
    }

    private started = false;

    public start(): void {
        if (this.started) return;
        this.started = true;
        if (!this.timer) {
            this.timer = setInterval(() => {
                void this.processDueSteps();
            }, 30_000);
            (this.timer as any)?.unref?.();
            const init = setTimeout(() => { void this.processDueSteps(); }, 15_000);
            (init as any)?.unref?.();
        }

        // Real-time incoming message sync: immediately stop pending follow-ups when customer replies
        // Uses O(1) in-memory Set check so high-volume multi-account / supergroup traffic does ZERO SQLite queries!
        const handleIncomingReply = (ownerId: string, threadId: string, messageText: string, isSelf: boolean, isGroup = false) => {
            if (!ownerId || !threadId || isSelf || isGroup) return;
            const db = DatabaseService.getInstance();
            const isOptOut = isCustomerOptOut(messageText);
            if (isOptOut) {
                try {
                    db.addFollowupDnc({ ownerZaloId: ownerId, contactId: threadId, reason: `Khách từ chối: "${messageText.slice(0, 80)}"` });
                    db.run(
                        `UPDATE ai_followup_sequences SET status = 'cancelled', context_snapshot = ?, error = 'Khách từ chối nhận tin', updated_at = ? WHERE owner_zalo_id = ? AND contact_id = ? AND status = 'pending'`,
                        [`Opt-out realtime: "${messageText.slice(0, 80)}"`, Date.now(), ownerId, threadId],
                    );
                    db.save();
                    EventBroadcaster.emit('ai:followupUpdated', { ownerZaloId: ownerId, contactId: threadId, reason: 'customer_opt_out' });
                } catch {}
            }
            const key = `${ownerId}::${threadId}`;
            const pendingSet = this.ensurePendingKeys();
            if (!pendingSet.has(key)) return;
            try {
                const pending = db.listAIFollowupSteps({ ownerZaloId: ownerId, contactId: threadId, status: 'pending', limit: 20 });
                let changed = false;
                for (const step of pending) {
                    if (isOptOut || step.stop_on_reply) {
                        db.updateAIFollowupStepStatus(step.id, isOptOut ? 'cancelled' : 'skipped_replied', {
                            contextSnapshot: isOptOut
                                ? `Khách từ chối nhận tin: "${messageText.slice(0, 80)}"`
                                : 'Khách vừa phản hồi realtime — tự động dừng chuỗi Follow-up',
                        });
                        changed = true;
                    }
                }
                pendingSet.delete(key);
                if (changed) {
                    db.save();
                    EventBroadcaster.emit('ai:followupUpdated', {
                        ownerZaloId: ownerId,
                        contactId: threadId,
                        reason: isOptOut ? 'customer_opt_out' : 'customer_replied_realtime',
                    });
                    AIActivityService.getInstance().record({
                        kind: 'followup',
                        status: 'success',
                        title: isOptOut ? 'Tự dừng Follow-up & đưa vào DNC (khách từ chối)' : 'Tự dừng Follow-up vì khách vừa phản hồi realtime',
                        detail: `Hội thoại ${threadId} đã tự dừng chuỗi chăm sóc theo lịch`,
                        channel: db.normalizeAIChannel(undefined, ownerId),
                    });
                }
            } catch {}
        };

        EventBroadcaster.onBeforeSend('event:message', (payload: any) => {
            const msg = payload?.message;
            if (!msg || msg.isSelf || Number(msg.type) === 1) return;
            const ownerId = String(payload?.zaloId || '');
            const threadId = String(msg?.threadId || msg?.data?.uidFrom || msg?.data?.idTo || '');
            const text = String(msg?.data?.content || msg?.content || msg?.text || '');
            handleIncomingReply(ownerId, threadId, text, false, false);
        });

        EventBroadcaster.onBeforeSend('fb:onMessage', (payload: any) => {
            const msg = payload?.message || payload;
            if (!msg || msg.isSelf || msg.is_sent || msg.isGroup === true || msg.type === 'group') return;
            const rawOwner = String(payload?.fbAccountId || payload?.accountId || payload?.zaloId || '');
            const db = DatabaseService.getInstance();
            let ownerId = rawOwner;
            try {
                const fb = db.queryOne<{ id: string; facebook_id: string }>(
                    `SELECT id, facebook_id FROM fb_accounts WHERE id = ? OR facebook_id = ? LIMIT 1`,
                    [rawOwner, rawOwner],
                );
                if (fb?.facebook_id) ownerId = String(fb.facebook_id);
            } catch {}
            const threadId = String(msg?.threadId || msg?.thread_id || '');
            const text = String(msg?.body || msg?.text || msg?.content || '');
            handleIncomingReply(ownerId, threadId, text, false, false);
        });

        Logger.log('[AIFollowup] Started realtime contextual 1-3-7-30 day AI follow-up engine (30s scheduler + live reply sync)');
    }

    public stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    /** Enroll a customer into a multi-day (default 1, 3, 7, 30 days) contextual AI care sequence (with DNC & duplicate guards). */
    public enrollSequence(params: EnrollFollowupParams): { success: boolean; sequenceKey: string; scheduledCount: number; steps: any[]; skippedReason?: string } {
        const db = DatabaseService.getInstance();
        const cid = String(params.contactId);
        if (db.isFollowupDnc(params.ownerZaloId, cid)) {
            return { success: false, sequenceKey: '', scheduledCount: 0, steps: [], skippedReason: 'dnc' };
        }
        const campaignId = Number(params.campaignId) || 0;
        const existingPending = db.listAIFollowupSteps({ ownerZaloId: params.ownerZaloId, contactId: cid, status: 'pending', limit: 10 });
        if (existingPending.length > 0 && campaignId === 0) {
            return {
                success: false,
                sequenceKey: String(existingPending[0].sequence_key || ''),
                scheduledCount: 0,
                steps: existingPending,
                skippedReason: 'duplicate_active_sequence',
            };
        }
        const days = parseScheduleDays(params.days?.length ? params.days : [...DEFAULT_FOLLOWUP_DAYS]);
        const finalDays = days.length > 0 ? days : [...DEFAULT_FOLLOWUP_DAYS];
        const careGoal: FollowupCareGoal = params.careGoal && CARE_GOAL_META[params.careGoal] ? params.careGoal : 'customer_care';
        const stopOnReply = params.stopOnReply !== undefined
            ? Boolean(params.stopOnReply)
            : CARE_GOAL_META[careGoal].defaultStopOnReply;
        const useAiContext = params.useAiContext !== false;
        const now = Date.now();
        const triggerSentAt = params.triggerSentAt || now;
        const sequenceKey = campaignId > 0
            ? `camp_${campaignId}`
            : `care_${careGoal}`;

        const contact = db.getContactById(params.ownerZaloId, String(params.contactId));
        const displayName = (params.displayName || contact?.alias || contact?.display_name || '').trim();
        const channel = params.channel || 'zalo';

        const createdSteps: any[] = [];
        for (let i = 0; i < finalDays.length; i++) {
            const day = finalDays[i];
            const meta = getStageMeta(day, careGoal);
            const customTpl = params.customTemplates?.[day]?.trim();
            const templateMessage = applyNameVars(customTpl || meta.defaultTemplate, displayName);
            const scheduledAt = triggerSentAt + day * 24 * 60 * 60 * 1000;
            const id = db.upsertAIFollowupStep({
                owner_zalo_id: params.ownerZaloId,
                contact_id: String(params.contactId),
                display_name: displayName,
                channel,
                campaign_id: campaignId,
                sequence_key: sequenceKey,
                step_index: i + 1,
                step_day: day,
                step_label: meta.label,
                care_goal: careGoal,
                use_ai_context: useAiContext ? 1 : 0,
                stop_on_reply: stopOnReply ? 1 : 0,
                template_message: templateMessage,
                trigger_sent_at: triggerSentAt,
                scheduled_at: scheduledAt,
            });
            createdSteps.push({
                id,
                step_index: i + 1,
                step_day: day,
                step_label: meta.label,
                scheduled_at: scheduledAt,
                template_message: templateMessage,
            });
        }
        db.save();
        if (stopOnReply && params.ownerZaloId && params.contactId) {
            this.ensurePendingKeys().add(`${params.ownerZaloId}::${String(params.contactId)}`);
        }
        EventBroadcaster.emit('ai:followupUpdated', {
            ownerZaloId: params.ownerZaloId,
            contactId: String(params.contactId),
            sequenceKey,
        });
        return { success: true, sequenceKey, scheduledCount: createdSteps.length, steps: createdSteps };
    }

    /** Generate a contextual care message for a specific day milestone (used for both live preview and scheduled dispatch). */
    public async draftContextualMessage(params: {
        ownerZaloId: string;
        contactId: string;
        displayName?: string;
        stepDay: number;
        careGoal?: FollowupCareGoal;
        templateMessage?: string;
        useAiContext?: boolean;
        allowWebAi?: boolean;
    }): Promise<{
        message: string;
        contextSnapshot: string;
        usedAi: boolean;
        assistantName?: string;
        shouldCancelOptOut?: boolean;
    }> {
        const db = DatabaseService.getInstance();
        const careGoal: FollowupCareGoal = params.careGoal && CARE_GOAL_META[params.careGoal] ? params.careGoal : 'customer_care';
        const stage = getStageMeta(params.stepDay, careGoal);
        const contact = db.getContactById(params.ownerZaloId, String(params.contactId));
        const threadChannel = db.normalizeAIChannel(undefined, params.ownerZaloId);
        let displayName = [params.displayName, contact?.alias, contact?.display_name]
            .map((x) => String(x || '').trim())
            .find((x) => x && !isNumericOnly(x)) || '';
        if (!displayName && threadChannel === 'zalo') {
            try {
                const mbr = (db as any).queryOne?.(
                    `SELECT display_name FROM page_group_member WHERE owner_zalo_id = ? AND member_id = ? AND display_name IS NOT NULL AND TRIM(display_name) != '' LIMIT 1`,
                    [params.ownerZaloId, String(params.contactId)],
                );
                if (mbr?.display_name && !isNumericOnly(mbr.display_name)) {
                    displayName = String(mbr.display_name).trim();
                }
            } catch {}
        }

        // Read recent 12 messages across Zalo, Telegram, AND Facebook (`fb_messages`)
        let recentMsgs: Array<{ is_sent: number; content: string; timestamp: number }> = [];
        try {
            if (threadChannel === 'facebook') {
                const fbAcc = (db as any).queryOne?.(
                    `SELECT id FROM fb_accounts WHERE facebook_id = ? OR id = ? LIMIT 1`,
                    [params.ownerZaloId, params.ownerZaloId],
                );
                const fbAccId = fbAcc?.id ? String(fbAcc.id) : params.ownerZaloId;
                const fbRows = (db as any).query(
                    `SELECT is_self AS is_sent, body AS content, timestamp FROM fb_messages
                     WHERE account_id IN (?, ?) AND thread_id = ?
                     ORDER BY timestamp DESC LIMIT 18`,
                    [params.ownerZaloId, fbAccId, String(params.contactId)],
                ) as any[];
                recentMsgs = (fbRows || [])
                    .filter((r) => typeof r?.content === 'string' && r.content.trim().length > 0)
                    .slice(0, 12)
                    .reverse()
                    .map((r) => ({
                        is_sent: Number(r.is_sent) || 0,
                        content: String(r.content || '').trim(),
                        timestamp: Number(r.timestamp) || 0,
                    }));
            } else {
                const rows = (db as any).query(
                    `SELECT is_sent, content, timestamp FROM messages
                     WHERE owner_zalo_id = ? AND thread_id = ?
                     ORDER BY timestamp DESC, msg_id DESC LIMIT 18`,
                    [params.ownerZaloId, String(params.contactId)],
                ) as any[];
                recentMsgs = (rows || [])
                    .filter((r) => typeof r?.content === 'string' && r.content.trim().length > 0)
                    .slice(0, 12)
                    .reverse()
                    .map((r) => ({
                        is_sent: Number(r.is_sent) || 0,
                        content: String(r.content || '').trim(),
                        timestamp: Number(r.timestamp) || 0,
                    }));
            }
        } catch {}

        // Safety check: did the customer opt out?
        const lastCustomerMsgs = recentMsgs.filter((m) => m.is_sent === 0).slice(-3);
        if (lastCustomerMsgs.some((m) => isCustomerOptOut(m.content))) {
            return {
                message: '',
                contextSnapshot: 'Khách hàng đã báo không có nhu cầu / từ chối nhận tin — tự động dừng chuỗi để giữ uy tín tài khoản.',
                usedAi: false,
                shouldCancelOptOut: true,
            };
        }

        let crmNotes: string[] = [];
        let localLabels: string[] = [];
        let leadSummary = '';
        let leadStage = '';
        try {
            crmNotes = (db.getCRMNotes(params.ownerZaloId, String(params.contactId)) || [])
                .slice(0, 3)
                .map((n: any) => String(n.content || '').trim())
                .filter(Boolean);
        } catch {}
        try {
            const lblRows = (db as any).query(
                `SELECT l.name FROM local_label_threads lt
                 JOIN local_labels l ON l.id = lt.label_id
                 WHERE lt.owner_zalo_id = ? AND CAST(lt.thread_id AS TEXT) = ?`,
                [params.ownerZaloId, String(params.contactId)],
            ) as any[];
            localLabels = (lblRows || []).map((r) => String(r.name || '')).filter(Boolean);
        } catch {}
        try {
            const lead = (db as any).queryOne?.(
                `SELECT stage, intent_summary FROM crm_lead_scores WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
                [params.ownerZaloId, String(params.contactId)],
            );
            if (lead?.stage) leadStage = String(lead.stage);
            if (lead?.intent_summary) leadSummary = String(lead.intent_summary).trim();
        } catch {}

        const queryText = lastCustomerMsgs.map((m) => m.content).join(' ') || recentMsgs.slice(-3).map((m) => m.content).join(' ');
        const kbSnippets = queryText
            ? KnowledgeRagService.getInstance().retrieveForQuery(queryText, { topK: 2, maxChars: 1400, channel: threadChannel })
            : [];

        const fallbackMsg = applyNameVars(params.templateMessage || stage.defaultTemplate, displayName);
        const contextSummaryShort = [
            `Mốc Ngày ${params.stepDay} (${CARE_GOAL_META[careGoal].label})`,
            leadStage ? `Pipeline: ${leadStage}` : '',
            localLabels.length ? `Nhãn: ${localLabels.join(', ')}` : '',
            lastCustomerMsgs.length ? `Tin khách gần nhất: "${lastCustomerMsgs[lastCustomerMsgs.length - 1].content.slice(0, 90)}"` : 'Chưa có phản hồi mới từ khách',
        ].filter(Boolean).join(' · ');

        if (params.useAiContext === false) {
            return { message: fallbackMsg, contextSnapshot: contextSummaryShort, usedAi: false };
        }

        // Try active AI assistant (API Model always; Web-AI when allowWebAi !== false)
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const mappedId = aiSvc.getAccountAssistant(params.ownerZaloId);
            let assistant = (mappedId ? aiSvc.getAssistant(mappedId) : null) || aiSvc.getDefaultAssistant();
            if (!assistant?.enabled) {
                assistant = aiSvc.listAssistants().find((a: any) => a.enabled) || null;
            }
            const isWeb = Boolean(assistant?.platform && String(assistant.platform).startsWith('web_'));
            if (assistant?.enabled && (!isWeb || params.allowWebAi !== false)) {
                const transcript = recentMsgs
                    .map((m) => `${m.is_sent ? 'Nhân viên' : 'Khách'}: ${m.content.slice(0, 280)}`)
                    .join('\n') || '(Chưa có lịch sử chat chi tiết)';
                const kbBlock = kbSnippets.length > 0
                    ? `\nKHO TRI THỨC NỘI BỘ (chỉ dùng thông tin có thật tại đây, không bịa đặt):\n` +
                      kbSnippets.map((s, idx) => `[${idx + 1}] ${s.title}: ${s.excerpt}`).join('\n')
                    : '';

                const chLabel = channelDisplayName(threadChannel);
                const systemPrompt =
                    `Bạn là chuyên viên Chăm sóc Khách hàng tận tâm của doanh nghiệp trên ${chLabel}.\n` +
                    `Hãy viết DUY NHẤT 1 tin nhắn Follow-up chăm sóc khách hàng cho mốc **Ngày ${params.stepDay}** (${stage.label}).\n` +
                    `Mục tiêu chăm sóc: ${stage.objective}\n` +
                    `Nguyên tắc bắt buộc:\n` +
                    `- Ưu tiên chăm sóc khách hàng, tối ưu công việc của khách, thái độ ấm áp chân thành, KHÔNG ép mua, KHÔNG văn mẫu cứng nhắc.\n` +
                    `- Dựa sát vào lịch sử chat / nhu cầu khách đang tìm hiểu / ghi chú CRM / nhãn để cá nhân hoá tự nhiên.\n` +
                    `- Độ dài 2–4 câu ngắn gọn (khoảng 180–420 ký tự), xưng "em" - "anh/chị ${displayName || ''}".\n` +
                    `- Chỉ trả về nội dung tin nhắn thuần để gửi ngay (không thêm tiêu đề, dấu ngoặc kép hay giải thích).`;

                const userContent =
                    `Khách hàng: ${displayName || 'Anh/Chị'}\n` +
                    (leadSummary ? `Tóm tắt nhu cầu khách: ${leadSummary}\n` : '') +
                    (localLabels.length ? `Nhãn hiện tại: ${localLabels.join(', ')}\n` : '') +
                    (crmNotes.length ? `Ghi chú CRM: ${crmNotes.join(' | ')}\n` : '') +
                    (params.templateMessage ? `Gợi ý khung nội dung: ${params.templateMessage}\n` : '') +
                    `\n[LỊCH SỬ HỘI THOẠI GẦN NHẤT]\n${transcript}${kbBlock}`;

                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userContent },
                    ],
                    { maxTokens: 450, temperature: 0.55 },
                    { feature: 'suggestions', accountId: params.ownerZaloId, threadId: String(params.contactId), channel: threadChannel },
                );
                const text = String(resp?.result || '').trim().replace(/^["']|["']$/g, '').trim();
                if (text.length >= 12) {
                    return {
                        message: text,
                        contextSnapshot: `${contextSummaryShort} · AI: ${assistant.name}`,
                        usedAi: true,
                        assistantName: assistant.name,
                    };
                }
            }
        } catch (err: any) {
            Logger.warn(`[AIFollowup] AI contextual drafting fallback: ${err?.message || err}`);
        }

        return {
            message: fallbackMsg,
            contextSnapshot: `${contextSummaryShort} · Mẫu chăm sóc theo mốc`,
            usedAi: false,
        };
    }

    /** Process due 1-3-7-30 day AI follow-up steps cleanly on background timer. */
    public async processDueSteps(): Promise<void> {
        if (this.running || automationsPausedAfterRestore()) return;
        this.running = true;
        try {
            const db = DatabaseService.getInstance();
            const due = db.getDueAIFollowupSteps(Date.now(), 15);
            if (!due.length) return;

            for (const step of due) {
                try {
                    await this.executeStep(step, false);
                } catch (err: any) {
                    Logger.warn(`[AIFollowup] Step #${step.id} error: ${err?.message || err}`);
                    db.updateAIFollowupStepStatus(step.id, 'failed', { error: err?.message || String(err) });
                }
            }
            db.save();
        } catch (err: any) {
            Logger.warn(`[AIFollowup] processDueSteps error: ${err?.message || err}`);
        } finally {
            this.running = false;
        }
    }

    /**
     * Scan recent 1:1 non-muted, non-"Khác" conversations across Zalo, Telegram & Facebook
     * that have gone quiet and enroll them into contextual 1-3-7-30 day AI Follow-up sequences.
     */
    public async scanAndEnrollRecentThreads(opts: {
        ownerZaloId?: string;
        daysInactiveMinHours?: number;
        maxDaysOld?: number;
        limit?: number;
        careGoal?: FollowupCareGoal;
    } = {}): Promise<{
        success: boolean;
        enrolled: number;
        scanned: number;
        items: Array<{ ownerZaloId: string; contactId: string; displayName: string; channel: string; lastMsg: string }>;
    }> {
        const db = DatabaseService.getInstance();
        const now = Date.now();
        const minQuietMs = Math.max(1, Number(opts.daysInactiveMinHours) || 6) * 3_600_000;
        const maxAgeMs = Math.max(1, Number(opts.maxDaysOld) || 14) * 86_400_000;
        const limit = Math.max(1, Math.min(50, Number(opts.limit) || 20));
        const cutoffMaxTs = now - minQuietMs;
        const cutoffMinTs = now - maxAgeMs;
        const careGoal: FollowupCareGoal = opts.careGoal && CARE_GOAL_META[opts.careGoal] ? opts.careGoal : 'customer_care';

        const pendingSet = new Set<string>();
        try {
            const pRows = await db.queryAsync<{ owner_zalo_id: string; contact_id: string }>(
                `SELECT DISTINCT owner_zalo_id, contact_id FROM ai_followup_sequences WHERE status = 'pending'`,
                [],
            );
            for (const r of pRows || []) pendingSet.add(`${r.owner_zalo_id}::${r.contact_id}`);
        } catch {}

        const candidates: Array<{ ownerZaloId: string; contactId: string; displayName: string; channel: string; lastMsg: string; lastMsgTs: number }> = [];

        // 1. Zalo & Telegram 1:1 chats from contacts table (async worker read)
        try {
            const params: any[] = [cutoffMinTs, cutoffMaxTs];
            const ownerClause = opts.ownerZaloId ? 'AND owner_zalo_id = ?' : '';
            if (opts.ownerZaloId) params.push(opts.ownerZaloId);
            params.push(limit * 3);
            const rows = await db.queryAsync<any>(
                `SELECT owner_zalo_id, contact_id, COALESCE(NULLIF(TRIM(alias), ''), NULLIF(TRIM(display_name), '')) AS name,
                        channel, last_message, last_message_time
                 FROM contacts
                 WHERE COALESCE(contact_type, 'user') != 'group'
                   AND COALESCE(is_in_others, 0) = 0
                   AND COALESCE(is_muted, 0) = 0
                   AND COALESCE(telegram_archived, 0) = 0
                   AND COALESCE(telegram_peer_type, '') NOT IN ('channel', 'bot')
                   AND last_message_time >= ? AND last_message_time <= ?
                   ${ownerClause}
                 ORDER BY last_message_time DESC
                 LIMIT ?`,
                params,
            );
            for (const r of rows || []) {
                const lastMsg = String(r.last_message || '').trim();
                if (!lastMsg || isCustomerOptOut(lastMsg)) continue;
                const owner = String(r.owner_zalo_id || '');
                const cid = String(r.contact_id || '');
                if (!owner || !cid || pendingSet.has(`${owner}::${cid}`)) continue;
                candidates.push({
                    ownerZaloId: owner,
                    contactId: cid,
                    displayName: !isNumericOnly(r.name) ? String(r.name).trim() : '',
                    channel: db.normalizeAIChannel(r.channel, owner) === 'telegram' ? 'telegram_user' : 'zalo',
                    lastMsg,
                    lastMsgTs: Number(r.last_message_time) || now,
                });
            }
        } catch {}

        // 2. Facebook Messenger 1:1 threads from fb_threads
        try {
            const fbParams: any[] = [cutoffMinTs, cutoffMaxTs];
            let fbOwnerClause = '';
            if (opts.ownerZaloId) {
                const fbAcc = (db as any).queryOne?.(
                    `SELECT id, facebook_id FROM fb_accounts WHERE facebook_id = ? OR id = ? LIMIT 1`,
                    [opts.ownerZaloId, opts.ownerZaloId],
                );
                if (fbAcc) {
                    fbOwnerClause = 'AND account_id IN (?, ?)';
                    fbParams.push(String(fbAcc.id), String(fbAcc.facebook_id || fbAcc.id));
                } else {
                    fbOwnerClause = 'AND account_id = ?';
                    fbParams.push(opts.ownerZaloId);
                }
            }
            fbParams.push(limit * 2);
            const fbRows = await db.queryAsync<any>(
                `SELECT account_id, thread_id, name, last_message, last_message_at
                 FROM fb_threads
                 WHERE COALESCE(is_group, 0) = 0
                   AND last_message_at >= ? AND last_message_at <= ?
                   ${fbOwnerClause}
                 ORDER BY last_message_at DESC
                 LIMIT ?`,
                fbParams,
            );
            for (const r of fbRows || []) {
                const lastMsg = String(r.last_message || '').trim();
                if (!lastMsg || isCustomerOptOut(lastMsg)) continue;
                const owner = String(r.account_id || '');
                const cid = String(r.thread_id || '');
                if (!owner || !cid || pendingSet.has(`${owner}::${cid}`)) continue;
                candidates.push({
                    ownerZaloId: owner,
                    contactId: cid,
                    displayName: String(r.name || '').trim(),
                    channel: 'facebook',
                    lastMsg,
                    lastMsgTs: Number(r.last_message_at) || now,
                });
            }
        } catch {}

        const selected = candidates
            .sort((a, b) => b.lastMsgTs - a.lastMsgTs)
            .slice(0, limit);

        let enrolled = 0;
        const enrolledItems: Array<{ ownerZaloId: string; contactId: string; displayName: string; channel: string; lastMsg: string }> = [];
        for (const c of selected) {
            try {
                const res = this.enrollSequence({
                    ownerZaloId: c.ownerZaloId,
                    contactId: c.contactId,
                    displayName: c.displayName,
                    channel: c.channel,
                    days: [...DEFAULT_FOLLOWUP_DAYS],
                    careGoal,
                    useAiContext: true,
                    stopOnReply: true,
                    triggerSentAt: c.lastMsgTs,
                });
                if (res.success && res.scheduledCount > 0) {
                    enrolled++;
                    enrolledItems.push({
                        ownerZaloId: c.ownerZaloId,
                        contactId: c.contactId,
                        displayName: c.displayName || c.contactId,
                        channel: c.channel,
                        lastMsg: c.lastMsg.slice(0, 120),
                    });
                }
            } catch {}
        }

        if (enrolled > 0) {
            AIActivityService.getInstance().record({
                kind: 'followup',
                status: 'success',
                title: `Đã lên lịch AI Follow-up cho ${enrolled} khách từ lịch sử chat`,
                detail: enrolledItems.slice(0, 3).map((x) => x.displayName).join(', '),
                channel: opts.ownerZaloId ? db.normalizeAIChannel(undefined, opts.ownerZaloId) : 'system',
            });
        }

        return {
            success: true,
            enrolled,
            scanned: candidates.length,
            items: enrolledItems,
        };
    }

    /** Send a specific scheduled step immediately (manual trigger from UI or scheduler). */
    public async sendStepNow(id: number, opts?: { dryRun?: boolean }): Promise<{ success: boolean; message?: string; status?: string; error?: string }> {
        const db = DatabaseService.getInstance();
        const step = db.getAIFollowupStepById(id);
        if (!step) return { success: false, error: 'Không tìm thấy bước Follow-up này' };
        return await this.executeStep(step, true, Boolean(opts?.dryRun));
    }

    private async executeStep(step: any, forceManual: boolean, dryRun = false): Promise<{ success: boolean; message?: string; status?: string; error?: string }> {
        const db = DatabaseService.getInstance();

        // 0. Atomic anti-duplicate claim (`pending` → `sending`)
        if (!dryRun && !db.claimAIFollowupStepAtomic(Number(step.id))) {
            return { success: false, status: 'skipped_duplicate', error: 'Bước Follow-up này đang được gửi hoặc đã xử lý trước đó' };
        }
        const releaseBackToPending = (errText: string) => {
            if (!dryRun) {
                db.updateAIFollowupStepStatus(step.id, 'pending', { error: errText });
                db.save();
            }
        };

        try {
            // 0b. DNC (opt-out) check
            if (db.isFollowupDnc(step.owner_zalo_id, step.contact_id)) {
                db.cancelRemainingSequenceSteps(step.owner_zalo_id, step.contact_id, step.sequence_key, 'cancelled');
                db.updateAIFollowupStepStatus(step.id, 'cancelled', { contextSnapshot: 'Khách nằm trong danh sách DNC (từ chối nhận tin)' });
                db.save();
                return { success: false, status: 'cancelled', error: 'Khách nằm trong danh sách từ chối nhận tin (DNC)' };
            }

            // 1. Check stop-on-reply logic across ALL channels (Zalo/Telegram + Facebook)
            if (!forceManual && Number(step.stop_on_reply) === 1) {
                if (db.hasIncomingReplySince(step.owner_zalo_id, step.contact_id, Number(step.trigger_sent_at) || 0, step.channel)) {
                    db.cancelRemainingSequenceSteps(step.owner_zalo_id, step.contact_id, step.sequence_key, 'skipped_replied');
                    db.updateAIFollowupStepStatus(step.id, 'skipped_replied', { contextSnapshot: 'Khách đã phản hồi trước giờ gửi' });
                    db.save();
                    EventBroadcaster.emit('ai:followupUpdated', { ownerZaloId: step.owner_zalo_id, contactId: step.contact_id });
                    Logger.log(`[AIFollowup] Sequence ${step.sequence_key} (${step.contact_id}) skipped — customer already replied`);
                    return { success: true, status: 'skipped_replied' };
                }
            }

            // 1b. Cross-account anti-duplicate guard
            if (!forceManual && String(step.channel || 'zalo').toLowerCase() === 'zalo') {
                try {
                    const AccountProtectionService = require('../crm/AccountProtectionService').default;
                    const dup = AccountProtectionService.getInstance().checkCrossAccountDuplicate({
                        senderZaloId: step.owner_zalo_id,
                        contactId: String(step.contact_id),
                    });
                    if (dup.isDuplicate) {
                        db.updateAIFollowupStepStatus(step.id, 'cancelled', {
                            contextSnapshot: dup.reason || 'Trùng khách đa tài khoản',
                            error: dup.reason || 'Trùng khách đa tài khoản',
                        });
                        db.save();
                        return { success: false, status: 'skipped_duplicate', error: dup.reason };
                    }
                } catch {}
            }

            // 2. Draft contextual care message using AI + conversation history + Knowledge Base
            const drafted = await this.draftContextualMessage({
                ownerZaloId: step.owner_zalo_id,
                contactId: step.contact_id,
                displayName: step.display_name,
                stepDay: Number(step.step_day) || 1,
                careGoal: (step.care_goal || 'customer_care') as FollowupCareGoal,
                templateMessage: step.template_message,
                useAiContext: Number(step.use_ai_context) === 1,
                allowWebAi: forceManual && !dryRun,
            });

            if (drafted.shouldCancelOptOut) {
                db.addFollowupDnc({ ownerZaloId: step.owner_zalo_id, contactId: String(step.contact_id), reason: drafted.contextSnapshot });
                db.cancelRemainingSequenceSteps(step.owner_zalo_id, step.contact_id, step.sequence_key, 'cancelled');
                db.updateAIFollowupStepStatus(step.id, 'cancelled', {
                    contextSnapshot: drafted.contextSnapshot,
                    error: 'Khách từ chối nhận tin',
                });
                db.save();
                EventBroadcaster.emit('ai:followupUpdated', { ownerZaloId: step.owner_zalo_id, contactId: step.contact_id });
                return { success: false, status: 'cancelled', error: drafted.contextSnapshot };
            }

            const textToSend = (drafted.message || '').trim();
            if (!textToSend) {
                db.updateAIFollowupStepStatus(step.id, 'failed', { error: 'Nội dung follow-up trống' });
                db.save();
                return { success: false, error: 'Nội dung follow-up trống' };
            }

            if (dryRun) {
                return { success: true, status: 'dry_run', message: textToSend };
            }

            // 3. Send via unified multi-channel campaign block sender (Zalo / Facebook / Telegram Bot / Telegram User)
            const channel = String(step.channel || 'zalo').toLowerCase();
            let api: any = null;
            if (channel === 'zalo') {
                api = ConnectionManager.getConnection(step.owner_zalo_id)?.api;
                if (!api) {
                    const err = forceManual
                        ? 'Tài khoản Zalo đang ngoại tuyến — hãy kết nối lại rồi thử gửi.'
                        : 'Tài khoản Zalo đang ngoại tuyến';
                    releaseBackToPending(err);
                    return { success: false, error: err };
                }
            } else if (channel === 'facebook') {
                const fb = FacebookConnectionManager.get(step.owner_zalo_id);
                if (!fb?.isConnected?.()) {
                    const err = 'Tài khoản Facebook đang ngoại tuyến';
                    releaseBackToPending(err);
                    return { success: false, error: err };
                }
            }

            await sendCampaignBlock(
                { text: textToSend, images: [], videos: [], files: [] },
                textToSend,
                {
                    channel: channel as any,
                    accountId: step.owner_zalo_id,
                    threadId: String(step.contact_id),
                    threadType: 0,
                    zaloApi: api,
                    options: DEFAULT_CAMPAIGN_SEND_OPTIONS,
                },
            );

            // 4. Mark sent + log to CRM send history
            const now = Date.now();
            db.updateAIFollowupStepStatus(step.id, 'sent', {
                sentAt: now,
                generatedMessage: textToSend,
                contextSnapshot: drafted.contextSnapshot,
            });
            db.saveSendLog({
                owner_zalo_id: step.owner_zalo_id,
                channel: channel as any,
                contact_id: step.contact_id,
                display_name: step.display_name || '',
                phone: '',
                contact_type: 'user',
                campaign_id: Number(step.campaign_id) || undefined,
                message: `[AI Follow-up Ngày ${step.step_day}] ${textToSend}`,
                status: 'sent',
                error: '',
                send_type: 'ai_followup',
                sent_at: now,
            });
            db.save();

            EventBroadcaster.emit('ai:followupUpdated', {
                ownerZaloId: step.owner_zalo_id,
                contactId: step.contact_id,
                id: step.id,
                status: 'sent',
            });
            Logger.log(`[AIFollowup] Sent Day ${step.step_day} contextual care message to ${step.contact_id} (AI=${drafted.usedAi})`);
            return { success: true, status: 'sent', message: textToSend };
        } catch (err: any) {
            const errMsg = err?.message || String(err);
            db.updateAIFollowupStepStatus(step.id, 'failed', { error: errMsg });
            db.save();
            return { success: false, status: 'failed', error: errMsg };
        }
    }
}

export default AIFollowupService;
