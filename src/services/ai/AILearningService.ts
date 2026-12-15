import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';
import { tokenizeVi } from './KnowledgeRagService';

export interface LearnedMemoryItem {
    id: number;
    owner_zalo_id: string;
    thread_id: string;
    topic: string;
    question: string;
    answer: string;
    source: string;
    confidence: number;
    uses_count: number;
    approved: number;
    created_at: number;
    updated_at: number;
}

const AUTO_LEARN_SETTING_KEY = 'ai_auto_learn_enabled';

const QUESTION_CUES = [
    '?', 'bao nhieu', 'gia', 'bao gia', 'nhu the nao', 'the nao', 'la gi', 'co khong',
    'ho tro', 'bao hanh', 'giao hang', 'thanh toan', 'dich vu', 'san pham', 'uu dai',
    'khuyen mai', 'tu van', 'tai sao', 'khi nao', 'o dau', 'lien he', 'cach', 'huong dan',
];

const TRIVIAL_REPLIES = new Set([
    'ok', 'ok a', 'da', 'vang', 'cam on', 'thanks', 'thank you', 'oke', 'okie', 'yes', 'no', 'roi', 'roi a',
]);

export function tokenJaccard(a: string, b: string): number {
    const setA = new Set(tokenizeVi(a));
    const setB = new Set(tokenizeVi(b));
    if (setA.size === 0 || setB.size === 0) return 0;
    let inter = 0;
    for (const t of setA) {
        if (setB.has(t)) inter++;
    }
    return inter / (setA.size + setB.size - inter);
}

export function isSubstantiveQaPair(question: string, answer: string): boolean {
    const q = String(question || '').trim();
    const a = String(answer || '').trim();
    if (q.length < 10 || a.length < 18) return false;
    if (q.startsWith('[') && q.endsWith(']')) return false;
    const normA = tokenizeVi(a).join(' ');
    if (TRIVIAL_REPLIES.has(normA)) return false;
    const qTokens = tokenizeVi(q);
    if (qTokens.length < 2) return false;
    const foldedQ = qTokens.join(' ');
    return q.includes('?') || QUESTION_CUES.some((cue) => foldedQ.includes(cue));
}

export function inferTopicFromText(text: string): string {
    const f = tokenizeVi(text).join(' ');
    if (/(gia|phi|tien|bao gia|goi|chuyen khoan|thanh toan)/.test(f)) return 'Báo giá';
    if (/(bao hanh|loi|sua|khac phuc|ho tro|ky thuat|cai dat)/.test(f)) return 'Hỗ trợ kỹ thuật';
    if (/(giao hang|ship|van chuyen|thoi gian|nhan hang)/.test(f)) return 'Giao hàng';
    if (/(uu dai|khuyen mai|giam gia|voucher|tang)/.test(f)) return 'Khuyến mãi';
    if (/(tinh nang|san pham|dich vu|tu van|goi y)/.test(f)) return 'Tư vấn sản phẩm';
    return 'Vận hành CSKH';
}

class AILearningService {
    private static instance: AILearningService;
    private started = false;

    public static getInstance(): AILearningService {
        if (!AILearningService.instance) {
            AILearningService.instance = new AILearningService();
        }
        return AILearningService.instance;
    }

    public isAutoLearnEnabled(): boolean {
        try {
            return DatabaseService.getInstance().getSetting(AUTO_LEARN_SETTING_KEY) !== '0';
        } catch {
            return true;
        }
    }

    public setAutoLearnEnabled(enabled: boolean): boolean {
        const db = DatabaseService.getInstance();
        db.setSetting(AUTO_LEARN_SETTING_KEY, enabled ? '1' : '0');
        db.save();
        return enabled;
    }

    public start(): void {
        if (this.started) return;
        this.started = true;

        // Continuously learn from real staff replies to customer questions
        EventBroadcaster.onBeforeSend('event:message', (payload: any) => {
            try {
                if (!this.isAutoLearnEnabled()) return;
                const zaloId = String(payload?.zaloId || '');
                const msg = payload?.message;
                if (!zaloId || !msg || !msg.isSelf) return;
                const threadId = String(msg.threadId || msg.data?.idTo || '');
                const replyText = typeof msg.data?.content === 'string'
                    ? msg.data.content
                    : (typeof msg.content === 'string' ? msg.content : '');
                if (!threadId || !replyText || replyText.trim().length < 18) return;
                this.learnFromStaffReply(zaloId, threadId, replyText.trim());
            } catch {}
        });

        Logger.log('[AILearning] Started continuous operational learning engine');
    }

    /** Learn a Q&A pair when a human staff member replies to a recent customer question. */
    public learnFromStaffReply(zaloId: string, threadId: string, staffReply: string): number | null {
        const db = DatabaseService.getInstance();
        try {
            const cutoff = Date.now() - 30 * 60 * 1000;
            const prevCustomer = (db as any).queryOne(
                `SELECT content FROM messages
                 WHERE owner_zalo_id = ? AND CAST(thread_id AS TEXT) = ?
                   AND is_sent = 0 AND timestamp >= ?
                   AND LENGTH(TRIM(COALESCE(content, ''))) >= 10
                 ORDER BY timestamp DESC, id DESC LIMIT 1`,
                [zaloId, String(threadId), cutoff],
            );
            const question = String(prevCustomer?.content || '').trim();
            if (!isSubstantiveQaPair(question, staffReply)) return null;

            return this.upsertLearnedQa({
                owner_zalo_id: zaloId,
                thread_id: threadId,
                question: question.slice(0, 500),
                answer: staffReply.slice(0, 1200),
                source: 'staff_reply',
                confidence: 0.78,
            });
        } catch (err: any) {
            Logger.warn(`[AILearning] learnFromStaffReply: ${err?.message || err}`);
            return null;
        }
    }

    /** Record staff feedback when using/editing an AI Copilot draft (high confidence reinforcement). */
    public recordCopilotFeedback(params: {
        zaloId: string;
        threadId: string;
        customerQuestion: string;
        finalAnswer: string;
        edited?: boolean;
        memoryId?: number;
    }): { success: boolean; id?: number } {
        const db = DatabaseService.getInstance();
        if (params.memoryId && !params.edited) {
            db.bumpAILearnedMemoryUsage(params.memoryId);
            db.save();
            return { success: true, id: params.memoryId };
        }
        if (!params.customerQuestion?.trim() || !params.finalAnswer?.trim()) {
            return { success: false };
        }
        const id = this.upsertLearnedQa({
            owner_zalo_id: params.zaloId,
            thread_id: params.threadId,
            question: params.customerQuestion.trim().slice(0, 500),
            answer: params.finalAnswer.trim().slice(0, 1200),
            source: 'copilot_feedback',
            confidence: params.edited ? 0.95 : 0.88,
        });
        return { success: Boolean(id), id: id || undefined };
    }

    /** Deduplicate similar learned questions before inserting/updating. */
    public upsertLearnedQa(entry: {
        owner_zalo_id?: string;
        thread_id?: string;
        topic?: string;
        question: string;
        answer: string;
        source?: string;
        confidence?: number;
    }): number {
        const db = DatabaseService.getInstance();
        const existing = db.listAILearnedMemories({ limit: 300 });
        for (const mem of existing) {
            if (tokenJaccard(mem.question, entry.question) >= 0.65) {
                const nextConf = Math.min(1, Math.max(mem.confidence, entry.confidence ?? 0.8) + 0.05);
                db.saveAILearnedMemory({
                    id: mem.id,
                    topic: entry.topic || mem.topic || inferTopicFromText(entry.question),
                    question: entry.question,
                    answer: entry.answer,
                    confidence: nextConf,
                    approved: mem.approved,
                });
                db.save();
                return mem.id;
            }
        }
        const id = db.saveAILearnedMemory({
            ...entry,
            topic: entry.topic || inferTopicFromText(entry.question),
            approved: 1,
        });
        db.save();
        return id;
    }

    /**
     * Deep conversation distillation: extract reusable Q&A / SOPs / objection-handling scripts
     * from a real conversation (uses configured AI if available, else smart local Q&A extraction).
     */
    public async distillConversation(params: {
        zaloId: string;
        threadId: string;
        assistantId?: string;
    }): Promise<{ success: boolean; learnedCount: number; items: Array<{ topic: string; question: string; answer: string }>; usedAi: boolean; error?: string }> {
        const db = DatabaseService.getInstance();
        const rows = (db as any).query(
            `SELECT is_sent, content FROM messages
             WHERE owner_zalo_id = ? AND CAST(thread_id AS TEXT) = ?
               AND LENGTH(TRIM(COALESCE(content, ''))) > 0
             ORDER BY timestamp DESC, id DESC LIMIT 30`,
            [params.zaloId, String(params.threadId)],
        ) as Array<{ is_sent: number; content: string }>;
        const msgs = (rows || []).reverse();
        if (msgs.length < 2) {
            return { success: false, learnedCount: 0, items: [], usedAi: false, error: 'Hội thoại quá ngắn để rút trích tri thức' };
        }

        // Try AI distillation first if any assistant (Web Login or API) is enabled
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const assistant =
                (params.assistantId && aiSvc.getAssistant(params.assistantId)) ||
                aiSvc.getDefaultAssistant() ||
                aiSvc.listAssistants().find((a: any) => a.enabled);

            if (assistant?.enabled) {
                const transcript = msgs
                    .map((m) => `${m.is_sent ? 'Nhân viên' : 'Khách'}: ${String(m.content).slice(0, 400)}`)
                    .join('\n');
                const prompt =
                    `Hãy phân tích đoạn hội thoại CSKH/bán hàng sau và rút trích 1 đến 4 cặp tri thức vận hành tái sử dụng được (câu hỏi/tình huống của khách + cách xử lý/trả lời chuẩn của nhân viên, ẩn thông tin cá nhân cụ thể).\n` +
                    `CHỈ trả về mảng JSON theo định dạng: [{"topic":"Báo giá|Hỗ trợ kỹ thuật|Tư vấn sản phẩm|Xử lý từ chối|Vận hành CSKH","question":"...","answer":"..."}].\n\n` +
                    transcript;

                const resp = await aiSvc.chatWithMessages(
                    assistant.id,
                    [
                        { role: 'system', content: 'Bạn là chuyên gia đào tạo đội ngũ CSKH & Sale. Chỉ trả về JSON hợp lệ.' },
                        { role: 'user', content: prompt },
                    ],
                    { maxTokens: 1000, temperature: 0.2 },
                );
                const raw = String(resp?.result || '');
                const start = raw.indexOf('[');
                const end = raw.lastIndexOf(']');
                if (start !== -1 && end > start) {
                    const parsed = JSON.parse(raw.slice(start, end + 1));
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        const saved: Array<{ topic: string; question: string; answer: string }> = [];
                        for (const item of parsed.slice(0, 5)) {
                            const q = String(item?.question || '').trim();
                            const a = String(item?.answer || '').trim();
                            const topic = String(item?.topic || inferTopicFromText(q)).trim();
                            if (q.length >= 6 && a.length >= 10) {
                                this.upsertLearnedQa({
                                    owner_zalo_id: params.zaloId,
                                    thread_id: params.threadId,
                                    topic,
                                    question: q,
                                    answer: a,
                                    source: 'conversation_distill',
                                    confidence: 0.9,
                                });
                                saved.push({ topic, question: q, answer: a });
                            }
                        }
                        if (saved.length > 0) {
                            return { success: true, learnedCount: saved.length, items: saved, usedAi: true };
                        }
                    }
                }
            }
        } catch (err: any) {
            Logger.warn(`[AILearning] AI distill fallback to local heuristic: ${err?.message || err}`);
        }

        // Local heuristic Q&A extraction (works 100% offline / zero API cost)
        const extracted: Array<{ topic: string; question: string; answer: string }> = [];
        for (let i = 0; i < msgs.length - 1; i++) {
            if (msgs[i].is_sent === 0 && msgs[i + 1].is_sent === 1) {
                const q = String(msgs[i].content || '').trim();
                const a = String(msgs[i + 1].content || '').trim();
                if (isSubstantiveQaPair(q, a)) {
                    const topic = inferTopicFromText(q);
                    this.upsertLearnedQa({
                        owner_zalo_id: params.zaloId,
                        thread_id: params.threadId,
                        topic,
                        question: q.slice(0, 500),
                        answer: a.slice(0, 1200),
                        source: 'conversation_distill',
                        confidence: 0.82,
                    });
                    extracted.push({ topic, question: q, answer: a });
                }
            }
        }

        return {
            success: true,
            learnedCount: extracted.length,
            items: extracted,
            usedAi: false,
            error: extracted.length === 0 ? 'Chưa thấy cặp hỏi-đáp nổi bật trong hội thoại này' : undefined,
        };
    }

    /** Promote a verified learned memory into a permanent RAG Knowledge Base doc. */
    public promoteMemoryToKnowledgeDoc(memoryId: number): { success: boolean; docId?: number } {
        const db = DatabaseService.getInstance();
        const mem = db.listAILearnedMemories({ limit: 500 }).find((m) => m.id === memoryId);
        if (!mem) return { success: false };
        const docId = db.saveAIKnowledgeDoc({
            title: `[AI Học] ${mem.topic}: ${mem.question.slice(0, 70)}`,
            category: mem.topic || 'learned',
            content: `Tình huống / Câu hỏi khách hàng:\n${mem.question}\n\nCách trả lời chuẩn đã kiểm chứng:\n${mem.answer}`,
            tags: `ai-learned,${mem.topic}`,
            enabled: 1,
        });
        db.bumpAILearnedMemoryUsage(memoryId);
        db.save();
        return { success: true, docId };
    }

    public getLearningStats(): {
        autoLearnEnabled: boolean;
        totalMemories: number;
        approvedMemories: number;
        totalReuses: number;
        topTopics: Array<{ topic: string; count: number }>;
    } {
        const list = DatabaseService.getInstance().listAILearnedMemories({ limit: 500 });
        const topicMap = new Map<string, number>();
        let approved = 0;
        let totalReuses = 0;
        for (const m of list) {
            if (m.approved) approved++;
            totalReuses += Number(m.uses_count) || 0;
            const t = m.topic || 'Vận hành CSKH';
            topicMap.set(t, (topicMap.get(t) || 0) + 1);
        }
        const topTopics = Array.from(topicMap.entries())
            .map(([topic, count]) => ({ topic, count }))
            .sort((a, b) => b.count - a.count)
            .slice(0, 6);
        return {
            autoLearnEnabled: this.isAutoLearnEnabled(),
            totalMemories: list.length,
            approvedMemories: approved,
            totalReuses,
            topTopics,
        };
    }

    /**
     * AI Self-Proposal Engine: analyzes learned operational memories + recent messages + campaign stats
     * and proposes concrete capabilities/assets that AI can auto-create in 1 click:
     * - quick_reply: Tin nhắn nhanh cho câu hỏi lặp lại
     * - knowledge_doc: Tài liệu SOP / FAQ chuẩn hóa cho RAG Copilot
     * - campaign_template: Kịch bản chiến dịch chăm sóc / follow-up
     * - label: Nhãn phân loại khách hàng theo chủ đề nổi bật
     */
    public async generateOperationalProposals(zaloId?: string): Promise<{
        success: boolean;
        usedAi: boolean;
        proposals: Array<{
            id: string;
            kind: 'quick_reply' | 'knowledge_doc' | 'campaign_template' | 'label';
            title: string;
            reason: string;
            payload: Record<string, any>;
        }>;
    }> {
        const db = DatabaseService.getInstance();
        const memories = db.listAILearnedMemories({ approvedOnly: true, limit: 80 });
        const stats = this.getLearningStats();
        const proposals: Array<{
            id: string;
            kind: 'quick_reply' | 'knowledge_doc' | 'campaign_template' | 'label';
            title: string;
            reason: string;
            payload: Record<string, any>;
        }> = [];

        // Try AI-driven deep operational proposals first (using Web Login AI or API AI)
        let usedAi = false;
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const assistant = aiSvc.getDefaultAssistant() || aiSvc.listAssistants().find((a: any) => a.enabled);
            if (assistant?.enabled && memories.length > 0) {
                const summary = memories
                    .slice(0, 20)
                    .map((m, i) => `${i + 1}. [${m.topic}] Hỏi: "${m.question.slice(0, 120)}" → Trả lời: "${m.answer.slice(0, 180)}" (dùng ${m.uses_count} lần)`)
                    .join('\n');
                const prompt =
                    `Dựa trên dữ liệu vận hành CSKH/Sale thực tế mà Zago Care vừa tự học bên dưới, hãy đề xuất 3-4 tính năng/tài sản vận hành cụ thể để AI tự tạo ngay giúp tăng tốc đội Sale:\n` +
                    `Các loại hỗ trợ: "quick_reply" (payload: {shortcut, message}), "knowledge_doc" (payload: {title, category, content}), "campaign_template" (payload: {name, text, followup_message}), "label" (payload: {name, color, emoji}).\n` +
                    `CHỈ trả về mảng JSON: [{"kind":"...","title":"...","reason":"...","payload":{...}}].\n\n` +
                    summary;
                const resp = await aiSvc.chatWithMessages(
                    assistant.id,
                    [
                        { role: 'system', content: 'Bạn là AI Giám đốc Vận hành CSKH/CRM. Chỉ trả về JSON hợp lệ tiếng Việt.' },
                        { role: 'user', content: prompt },
                    ],
                    { maxTokens: 1200, temperature: 0.3 },
                );
                const raw = String(resp?.result || '');
                const start = raw.indexOf('[');
                const end = raw.lastIndexOf(']');
                if (start !== -1 && end > start) {
                    const parsed = JSON.parse(raw.slice(start, end + 1));
                    if (Array.isArray(parsed)) {
                        for (let i = 0; i < parsed.length && i < 6; i++) {
                            const p = parsed[i];
                            if (p && ['quick_reply', 'knowledge_doc', 'campaign_template', 'label'].includes(p.kind) && p.title && p.payload) {
                                proposals.push({
                                    id: `ai-prop-${Date.now()}-${i}`,
                                    kind: p.kind,
                                    title: String(p.title),
                                    reason: String(p.reason || 'Đề xuất từ dữ liệu vận hành thực tế'),
                                    payload: p.payload,
                                });
                            }
                        }
                        if (proposals.length > 0) usedAi = true;
                    }
                }
            }
        } catch (err: any) {
            Logger.warn(`[AILearning] generateOperationalProposals AI fallback: ${err?.message || err}`);
        }

        // Local deterministic operational proposals when AI isn't configured or returned empty
        if (proposals.length === 0) {
            const topMem = memories[0];
            if (topMem) {
                proposals.push({
                    id: `local-qr-${topMem.id}`,
                    kind: 'quick_reply',
                    title: `Tạo tin nhắn nhanh: ${topMem.topic}`,
                    reason: `Câu hỏi "${topMem.question.slice(0, 50)}..." xuất hiện trong lịch sử chăm sóc khách.`,
                    payload: {
                        shortcut: `/${topMem.topic.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 10) || 'cskh'}`,
                        message: topMem.answer,
                    },
                });
            }
            if (stats.topTopics.length > 0) {
                const topTopic = stats.topTopics[0];
                const topicMems = memories.filter((m) => m.topic === topTopic.topic).slice(0, 6);
                proposals.push({
                    id: `local-kb-${Date.now()}`,
                    kind: 'knowledge_doc',
                    title: `Chuẩn hóa SOP "${topTopic.topic}" (${topicMems.length} tình huống)`,
                    reason: `Chủ đề "${topTopic.topic}" có ${topTopic.count} tình huống đã học — nên gộp thành tài liệu RAG chuẩn.`,
                    payload: {
                        title: `SOP ${topTopic.topic} (AI tổng hợp)`,
                        category: topTopic.topic,
                        content: topicMems.map((m, i) => `${i + 1}. Khách hỏi: ${m.question}\n→ Trả lời chuẩn: ${m.answer}`).join('\n\n'),
                    },
                });
                proposals.push({
                    id: `local-lbl-${Date.now()}`,
                    kind: 'label',
                    title: `Tạo nhãn phân loại "${topTopic.topic}"`,
                    reason: `Giúp lọc & chạy chiến dịch remarketing riêng cho nhóm khách quan tâm "${topTopic.topic}".`,
                    payload: {
                        name: topTopic.topic,
                        color: '#2563eb',
                        emoji: '🏷️',
                    },
                });
            }
            proposals.push({
                id: `local-tpl-${Date.now()}`,
                kind: 'campaign_template',
                title: 'Tạo mẫu chiến dịch Follow-up khách chưa chốt (24h)',
                reason: 'Tự động chăm sóc lại khách sau 24 giờ nếu chưa phản hồi — tăng tỷ lệ phản hồi tự nhiên.',
                payload: {
                    name: 'Chăm sóc lại khách quan tâm (AI đề xuất)',
                    text: 'Dạ em chào anh/chị {name} ạ, em gửi lại thông tin chi tiết để anh/chị tiện tham khảo. Anh/chị cần em hỗ trợ thêm phần nào cứ nhắn em nhé!',
                    followup_message: 'Dạ anh/chị {name} đã kịp xem thông tin bên em gửi hôm qua chưa ạ? Nếu cần em tư vấn nhanh phương án phù hợp nhất, anh/chị nhắn lại giúp em nhé!',
                },
            });
        }

        // Attach zaloId hint for label/quick_reply application
        if (zaloId) {
            for (const p of proposals) p.payload._zaloId = zaloId;
        }
        return { success: true, usedAi, proposals };
    }

    /** 1-click apply an AI-proposed operational capability directly into Zago Care DB! */
    public applyOperationalProposal(proposal: {
        kind: 'quick_reply' | 'knowledge_doc' | 'campaign_template' | 'label';
        payload: Record<string, any>;
        zaloId?: string;
    }): { success: boolean; message: string; createdId?: number | string } {
        const db = DatabaseService.getInstance();
        const payload = proposal.payload || {};
        const targetZaloId = proposal.zaloId || payload._zaloId || db.getAccounts()[0]?.zalo_id || '';

        try {
            if (proposal.kind === 'knowledge_doc') {
                const id = db.saveAIKnowledgeDoc({
                    title: String(payload.title || 'Tài liệu SOP từ AI'),
                    category: String(payload.category || 'Vận hành CSKH'),
                    content: String(payload.content || ''),
                    tags: 'ai-auto-created',
                    enabled: 1,
                });
                db.save();
                return { success: true, message: `Đã thêm tài liệu "${payload.title}" vào Kho tri thức RAG`, createdId: id };
            }

            if (proposal.kind === 'campaign_template') {
                const text = String(payload.text || '').trim();
                const contentConfig = JSON.stringify({
                    mode: 'random',
                    blocks: [{ id: `ai-${Date.now()}`, text, images: [], videos: [], files: [] }],
                });
                const id = db.saveCampaignTemplate({
                    name: String(payload.name || 'Mẫu chiến dịch AI đề xuất'),
                    channel: 'zalo',
                    campaign_type: 'message',
                    template_message: contentConfig,
                    settings_json: JSON.stringify({
                        warmup_enabled: 1,
                        warmup_start_limit: 20,
                        warmup_daily_step: 10,
                        followup_enabled: payload.followup_message ? 1 : 0,
                        followup_delay_hours: 24,
                        followup_message: String(payload.followup_message || ''),
                        followup_stop_on_reply: 1,
                    }),
                });
                db.save();
                return { success: true, message: `Đã lưu mẫu chiến dịch "${payload.name}" (dùng ngay khi tạo chiến dịch)`, createdId: id };
            }

            if (proposal.kind === 'label') {
                const name = String(payload.name || 'Khách tiềm năng').trim();
                const color = String(payload.color || '#2563eb');
                const emoji = String(payload.emoji || '🏷️');
                const res = (db as any).upsertLocalLabel?.({ name, color, emoji, is_active: 1 });
                db.save();
                EventBroadcaster.emit('db:localLabelChanged', { action: 'upsert' });
                return { success: true, message: `Đã tạo nhãn phân loại "${emoji} ${name}"`, createdId: res?.id };
            }

            if (proposal.kind === 'quick_reply') {
                const shortcut = String(payload.shortcut || '/ai').trim();
                const message = String(payload.message || '').trim();
                if (!targetZaloId) return { success: false, message: 'Chưa có tài khoản Zalo để gắn tin nhắn nhanh' };
                const res = (db as any).upsertLocalQuickMessage?.({
                    owner_zalo_id: targetZaloId,
                    keyword: shortcut.replace(/^\//, ''),
                    message,
                    is_active: 1,
                });
                db.save();
                EventBroadcaster.emit('db:localQuickMessageChanged', { zaloId: targetZaloId });
                return { success: true, message: `Đã tạo tin nhắn nhanh "${shortcut}"`, createdId: res?.id };
            }

            return { success: false, message: 'Loại đề xuất không được hỗ trợ' };
        } catch (err: any) {
            return { success: false, message: err?.message || String(err) };
        }
    }
}

export default AILearningService;
