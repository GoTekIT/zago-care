import * as fs from 'fs';
import * as path from 'path';
import DatabaseService from '../database/DatabaseService';
import { foldSearchText } from '../../shared/chat/searchFold';
import Logger from '../../utils/Logger';

export interface RagSourceDoc {
    id: string;
    title: string;
    category: string;
    tags: string;
    content: string;
}

export interface RagRetrievedSnippet {
    id: string;
    title: string;
    category: string;
    score: number;
    excerpt: string;
}

const VI_STOPWORDS = new Set([
    'la', 'va', 'cua', 'cho', 'voi', 'cac', 'nhung', 'mot', 'nay', 'kia', 'day', 'do',
    'thi', 'ma', 'de', 'duoc', 'khong', 'co', 'da', 'dang', 'se', 'rat', 'nhieu',
    'em', 'anh', 'chi', 'ban', 'shop', 'ben', 'minh', 'toi', 'a', 'nha', 'nhe', 'oi',
    'the', 'is', 'are', 'to', 'of', 'in', 'and', 'for', 'on', 'it', 'be',
]);

export function tokenizeVi(text: string): string[] {
    const folded = foldSearchText(text || '');
    if (!folded) return [];
    return folded
        .split(/[^a-z0-9]+/i)
        .filter((t) => t.length >= 2 && !VI_STOPWORDS.has(t));
}

function splitIntoChunks(text: string, maxLen = 650): string[] {
    const clean = String(text || '').trim();
    if (!clean) return [];
    if (clean.length <= maxLen) return [clean];

    const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
    const chunks: string[] = [];
    let current = '';

    for (const para of paragraphs) {
        if (current && current.length + para.length + 2 > maxLen) {
            chunks.push(current);
            current = '';
        }
        if (para.length > maxLen) {
            if (current) {
                chunks.push(current);
                current = '';
            }
            for (let i = 0; i < para.length; i += maxLen - 80) {
                chunks.push(para.slice(i, i + maxLen));
            }
        } else {
            current = current ? `${current}\n\n${para}` : para;
        }
    }
    if (current) chunks.push(current);
    return chunks;
}

/**
 * Pure BM25 + Vietnamese accent-insensitive chunk ranker (testable without DB/LLM).
 */
export function rankKnowledgeChunks(
    query: string,
    docs: RagSourceDoc[],
    topK = 3,
    maxTotalChars = 2800,
): RagRetrievedSnippet[] {
    const qTokens = tokenizeVi(query);
    if (!docs.length) return [];

    // Expand docs into chunks
    const chunks: Array<{
        doc: RagSourceDoc;
        excerpt: string;
        bodyTokens: string[];
        metaTokens: string[];
    }> = [];

    for (const doc of docs) {
        const metaTokens = tokenizeVi(`${doc.title} ${doc.category} ${doc.tags}`);
        for (const piece of splitIntoChunks(doc.content)) {
            chunks.push({
                doc,
                excerpt: piece,
                bodyTokens: tokenizeVi(piece),
                metaTokens,
            });
        }
    }
    if (!chunks.length) return [];

    // If query has no meaningful tokens, return most recently updated docs (topK)
    if (qTokens.length === 0) {
        return chunks.slice(0, topK).map((c) => ({
            id: c.doc.id,
            title: c.doc.title,
            category: c.doc.category,
            score: 0.1,
            excerpt: c.excerpt.slice(0, 600),
        }));
    }

    const N = chunks.length;
    const avgLen = chunks.reduce((sum, c) => sum + c.bodyTokens.length, 0) / Math.max(1, N);
    const df = new Map<string, number>();

    for (const c of chunks) {
        const uniq = new Set([...c.bodyTokens, ...c.metaTokens]);
        for (const tok of uniq) {
            df.set(tok, (df.get(tok) || 0) + 1);
        }
    }

    const k1 = 1.5;
    const b = 0.75;
    const foldedQuery = foldSearchText(query);

    const scored = chunks.map((c) => {
        const tfBody = new Map<string, number>();
        for (const tok of c.bodyTokens) tfBody.set(tok, (tfBody.get(tok) || 0) + 1);
        const tfMeta = new Map<string, number>();
        for (const tok of c.metaTokens) tfMeta.set(tok, (tfMeta.get(tok) || 0) + 1);

        let score = 0;
        const dl = Math.max(1, c.bodyTokens.length);
        for (const qt of qTokens) {
            const docFreq = df.get(qt) || 0;
            if (docFreq === 0) continue;
            const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
            const bodyCount = tfBody.get(qt) || 0;
            const metaCount = tfMeta.get(qt) || 0;
            if (bodyCount > 0) {
                score += idf * ((bodyCount * (k1 + 1)) / (bodyCount + k1 * (1 - b + b * (dl / Math.max(1, avgLen)))));
            }
            if (metaCount > 0) {
                score += idf * 1.8 * Math.min(2, metaCount);
            }
        }

        // Exact phrase bonus
        if (foldedQuery.length >= 4 && foldSearchText(`${c.doc.title} ${c.excerpt}`).includes(foldedQuery)) {
            score += 3.5;
        }

        return {
            id: c.doc.id,
            title: c.doc.title,
            category: c.doc.category,
            score: Math.round(score * 100) / 100,
            excerpt: c.excerpt,
        };
    });

    scored.sort((a, b2) => b2.score - a.score);

    const picked: RagRetrievedSnippet[] = [];
    let totalChars = 0;
    const seenDocCounts = new Map<string, number>();

    for (const item of scored) {
        if (item.score <= 0) break;
        if (picked.length >= topK) break;
        // At most 2 chunks from the same document to keep diversity
        const used = seenDocCounts.get(item.id) || 0;
        if (used >= 2) continue;
        if (totalChars + item.excerpt.length > maxTotalChars && picked.length > 0) continue;

        picked.push(item);
        seenDocCounts.set(item.id, used + 1);
        totalChars += item.excerpt.length;
    }

    return picked;
}

function parseDraftsFromLlm(raw: string): string[] {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return [];
    // Try JSON array extraction
    const start = trimmed.indexOf('[');
    const end = trimmed.lastIndexOf(']');
    if (start !== -1 && end > start) {
        try {
            const parsed = JSON.parse(trimmed.slice(start, end + 1));
            if (Array.isArray(parsed)) {
                const list = parsed.map((s) => String(s || '').trim()).filter(Boolean);
                if (list.length > 0) return list.slice(0, 3);
            }
        } catch {}
    }
    // Fallback: split numbered lines
    const lines = trimmed
        .split(/\n+/)
        .map((l) => l.replace(/^\s*(?:\d+[.)]|[-•*])\s*/, '').replace(/^["']|["']$/g, '').trim())
        .filter((l) => l.length >= 6);
    if (lines.length > 0) return lines.slice(0, 3);
    return [trimmed];
}

class KnowledgeRagService {
    private static instance: KnowledgeRagService;

    public static getInstance(): KnowledgeRagService {
        if (!KnowledgeRagService.instance) {
            KnowledgeRagService.instance = new KnowledgeRagService();
        }
        return KnowledgeRagService.instance;
    }

    public collectAllKnowledgeDocs(assistantId?: string): RagSourceDoc[] {
        const db = DatabaseService.getInstance();
        const docs: RagSourceDoc[] = [];

        // 1. Standalone RAG knowledge base docs
        for (const d of db.listAIKnowledgeDocs(true)) {
            if (!d.content?.trim()) continue;
            docs.push({
                id: `kb:${d.id}`,
                title: d.title || 'Tài liệu nội bộ',
                category: d.category || 'general',
                tags: d.tags || '',
                content: d.content,
            });
        }

        // 1b. Continuously learned operational memories (auto-learned from staff replies & feedback)
        try {
            for (const m of db.listAILearnedMemories({ approvedOnly: true, limit: 200 })) {
                if (!m.question?.trim() || !m.answer?.trim()) continue;
                docs.push({
                    id: `mem:${m.id}`,
                    title: `[AI đã học] ${m.topic}: ${m.question.slice(0, 65)}`,
                    category: m.topic || 'learned',
                    tags: `${m.topic} ${m.source} learned`,
                    content: `Câu hỏi khách: ${m.question}\nCách trả lời chuẩn: ${m.answer}`,
                });
            }
        } catch {}

        // 2. Uploaded text files from ai_assistant_files (bonus coverage)
        try {
            const rows = (db as any).query(
                assistantId
                    ? `SELECT id, filename, content_text FROM ai_assistant_files WHERE assistant_id = ? AND LENGTH(TRIM(COALESCE(content_text, ''))) > 0 LIMIT 40`
                    : `SELECT id, filename, content_text FROM ai_assistant_files WHERE LENGTH(TRIM(COALESCE(content_text, ''))) > 0 LIMIT 40`,
                assistantId ? [assistantId] : [],
            ) as any[];
            for (const f of rows || []) {
                docs.push({
                    id: `file:${f.id}`,
                    title: String(f.filename || 'Tệp tri thức AI'),
                    category: 'file',
                    tags: '',
                    content: String(f.content_text || '').slice(0, 25_000),
                });
            }
        } catch {}

        return docs;
    }

    public retrieveForQuery(query: string, opts?: { topK?: number; maxChars?: number; assistantId?: string }): RagRetrievedSnippet[] {
        const docs = this.collectAllKnowledgeDocs(opts?.assistantId);
        return rankKnowledgeChunks(query, docs, opts?.topK ?? 3, opts?.maxChars ?? 2800);
    }

    public importTextFileToKnowledgeBase(filePath: string, category = 'imported'): { id: number; title: string; chars: number } {
        const abs = path.resolve(filePath);
        if (!fs.existsSync(abs)) throw new Error('Không tìm thấy tệp đã chọn');
        const stat = fs.statSync(abs);
        if (stat.size > 5 * 1024 * 1024) throw new Error('Tệp vượt quá giới hạn 5 MB');
        const ext = path.extname(abs).toLowerCase();
        if (!['.txt', '.md', '.csv', '.json', '.tsv'].includes(ext)) {
            throw new Error('Chỉ hỗ trợ nhập tệp văn bản (.txt, .md, .csv, .json)');
        }
        const content = fs.readFileSync(abs, 'utf8').trim();
        if (!content) throw new Error('Tệp rỗng, không có nội dung');
        const title = path.basename(abs, ext);
        const db = DatabaseService.getInstance();
        const id = db.saveAIKnowledgeDoc({
            title,
            category,
            content: content.slice(0, 120_000),
            tags: ext.replace('.', ''),
            enabled: 1,
        });
        db.save();
        return { id, title, chars: content.length };
    }

    public async suggestCopilotReply(params: {
        zaloId: string;
        threadId: string;
        assistantId?: string;
        instruction?: string;
    }): Promise<{
        success: boolean;
        drafts: string[];
        sources: RagRetrievedSnippet[];
        usedAi: boolean;
        assistantName?: string;
        error?: string;
    }> {
        const { zaloId, threadId, assistantId, instruction } = params;
        const db = DatabaseService.getInstance();

        // 1. Read last 10 messages of the conversation
        let recentMsgs: Array<{ is_sent: number; content: string; sender_name: string }> = [];
        try {
            const rows = (db as any).query(
                `SELECT is_sent, content, sender_name FROM messages
                 WHERE owner_zalo_id = ? AND CAST(thread_id AS TEXT) = ?
                   AND LENGTH(TRIM(COALESCE(content, ''))) > 0
                 ORDER BY timestamp DESC, id DESC LIMIT 10`,
                [zaloId, String(threadId)],
            ) as any[];
            recentMsgs = (rows || []).reverse().map((r) => ({
                is_sent: Number(r.is_sent) || 0,
                content: String(r.content || '').trim(),
                sender_name: String(r.sender_name || ''),
            }));
        } catch (err: any) {
            Logger.warn(`[KnowledgeRag] Failed reading messages: ${err?.message || err}`);
        }

        const customerMsgs = recentMsgs.filter((m) => m.is_sent === 0).slice(-3).map((m) => m.content);
        const queryText = [
            ...(customerMsgs.length ? customerMsgs : recentMsgs.slice(-3).map((m) => m.content)),
            instruction || '',
        ]
            .filter(Boolean)
            .join(' ');

        // 2. Resolve enabled AI assistant if available
        let assistant: any = null;
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            if (assistantId) {
                const found = aiSvc.getAssistant(assistantId);
                if (found?.enabled) assistant = found;
            }
            if (!assistant && zaloId) {
                const mappedId = aiSvc.getAccountAssistant(zaloId);
                if (mappedId) {
                    const found = aiSvc.getAssistant(mappedId);
                    if (found?.enabled) assistant = found;
                }
            }
            if (!assistant) {
                const def = aiSvc.getDefaultAssistant();
                if (def?.enabled) assistant = def;
            }
            if (!assistant) {
                const all = aiSvc.listAssistants();
                assistant = all.find((a: any) => a.enabled) || null;
            }
        } catch {}

        // 3. Retrieve relevant knowledge chunks
        const sources = this.retrieveForQuery(queryText, { topK: 3, maxChars: 2800, assistantId: assistant?.id });

        // 4. Generate AI reply drafts if an assistant is configured
        if (assistant) {
            try {
                const AIAssistantService = require('./AIAssistantService').default;
                const aiSvc = AIAssistantService.getInstance();

                const kbSection = sources.length > 0
                    ? `KHO TRI THỨC NỘI BỘ LIÊN QUAN (ưu tiên bám sát số liệu/giá/chính sách từ đây, KHÔNG bịa đặt):\n` +
                      sources.map((s, idx) => `[${idx + 1}] ${s.title} (${s.category}):\n${s.excerpt}`).join('\n\n')
                    : `Hiện chưa có tài liệu kho tri thức khớp trực tiếp — hãy gợi ý câu trả lời CSKH lịch sự, tự nhiên bằng tiếng Việt.`;

                const systemPrompt =
                    `Bạn là trợ lý CSKH/Sale nội bộ của doanh nghiệp. Hãy đọc lịch sử chat gần nhất và KHO TRI THỨC NỘI BỘ để đề xuất đúng 3 câu trả lời gợi ý cho nhân viên chọn gửi (ngắn gọn, lịch sự, xưng hô tự nhiên Anh/Chị - em).\n` +
                    (instruction?.trim() ? `Yêu cầu thêm từ nhân viên: ${instruction.trim()}\n` : '') +
                    `\n${kbSection}\n\n` +
                    `CHỈ trả về một mảng JSON gồm đúng 3 chuỗi câu trả lời, ví dụ: ["Câu 1", "Câu 2", "Câu 3"]. Không thêm giải thích hay markdown.`;

                const chatMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
                    { role: 'system', content: systemPrompt },
                    ...recentMsgs.map((m) => ({
                        role: (m.is_sent === 1 ? 'assistant' : 'user') as 'user' | 'assistant',
                        content: m.content.slice(0, 800),
                    })),
                ];
                if (chatMessages.length === 1) {
                    chatMessages.push({
                        role: 'user',
                        content: instruction?.trim() || 'Hãy gợi ý lời chào và giới thiệu ngắn gọn theo kho tri thức.',
                    });
                }

                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    chatMessages,
                    { maxTokens: 900, temperature: 0.4 },
                    { feature: 'suggestions', accountId: zaloId, threadId },
                );
                const drafts = parseDraftsFromLlm(resp?.result || '');
                if (drafts.length > 0) {
                    return {
                        success: true,
                        drafts,
                        sources,
                        usedAi: true,
                        assistantName: assistant.name,
                    };
                }
            } catch (err: any) {
                Logger.warn(`[KnowledgeRag] AI draft failed, falling back to local KB snippets: ${err?.message || err}`);
            }
        }

        // 5. Offline / No-API-Key fallback: return clean editable drafts from retrieved KB snippets
        if (sources.length > 0) {
            const drafts = sources.map((s) =>
                `Dạ em gửi anh/chị thông tin về ${s.title} ạ:\n${s.excerpt.trim()}`,
            );
            return {
                success: true,
                drafts,
                sources,
                usedAi: false,
            };
        }

        return {
            success: true,
            drafts: [],
            sources: [],
            usedAi: false,
            error: 'Chưa có tài liệu khớp trong Kho tri thức và chưa cấu hình Trợ lý AI. Hãy thêm tài liệu vào Kho tri thức hoặc bật Trợ lý AI trong Cài đặt.',
        };
    }

    /**
     * Automatic Conversation Context Analyzer & Staff Coach:
     * Reads last 15 messages + customer profile + CRM notes + labels + recent campaign sends + RAG/learned memories,
     * then analyzes customer intent, buying stage, sentiment, staff coaching advice, suggested label, and 3 contextual replies.
     */
    public async analyzeConversationContext(params: {
        zaloId: string;
        threadId: string;
        assistantId?: string;
        allowWebAi?: boolean;
    }): Promise<{
        success: boolean;
        intent: string;
        stage: string;
        sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent';
        sentimentLabel: string;
        summary: string;
        staffAdvice: string;
        suggestedLabel: string;
        drafts: string[];
        sources: RagRetrievedSnippet[];
        customerQuestion: string;
        usedAi: boolean;
        assistantName?: string;
        error?: string;
    }> {
        const { zaloId, threadId, assistantId, allowWebAi = true } = params;
        const db = DatabaseService.getInstance();

        // 1. Gather full context from SQLite (messages, contact profile, notes, labels, campaign history)
        let recentMsgs: Array<{ is_sent: number; content: string; sender_name: string; timestamp: number }> = [];
        try {
            const rows = (db as any).query(
                `SELECT is_sent, content, sender_name, timestamp FROM messages
                 WHERE owner_zalo_id = ? AND CAST(thread_id AS TEXT) = ?
                   AND LENGTH(TRIM(COALESCE(content, ''))) > 0
                 ORDER BY timestamp DESC, id DESC LIMIT 15`,
                [zaloId, String(threadId)],
            ) as any[];
            recentMsgs = (rows || []).reverse().map((r) => ({
                is_sent: Number(r.is_sent) || 0,
                content: String(r.content || '').trim(),
                sender_name: String(r.sender_name || ''),
                timestamp: Number(r.timestamp) || 0,
            }));
        } catch {}

        let contactProfile: any = null;
        let crmNotes: string[] = [];
        let localLabels: string[] = [];
        let recentCampaigns: string[] = [];

        try { contactProfile = db.getContactById(zaloId, String(threadId)); } catch {}
        try {
            const notes = db.getCRMNotes(zaloId, String(threadId)) || [];
            crmNotes = notes.slice(0, 4).map((n: any) => String(n.content || '').trim()).filter(Boolean);
        } catch {}
        try {
            const lblRows = (db as any).query(
                `SELECT l.name FROM local_label_threads lt
                 JOIN local_labels l ON l.id = lt.label_id
                 WHERE lt.owner_zalo_id = ? AND CAST(lt.thread_id AS TEXT) = ?`,
                [zaloId, String(threadId)],
            ) as any[];
            localLabels = (lblRows || []).map((r) => String(r.name || '')).filter(Boolean);
        } catch {}
        try {
            const campRows = (db as any).query(
                `SELECT message, sent_at FROM crm_send_log
                 WHERE owner_zalo_id = ? AND contact_id = ? AND status = 'sent'
                 ORDER BY sent_at DESC LIMIT 2`,
                [zaloId, String(threadId)],
            ) as any[];
            recentCampaigns = (campRows || []).map((r) => String(r.message || '').slice(0, 140)).filter(Boolean);
        } catch {}

        const customerMsgs = recentMsgs.filter((m) => m.is_sent === 0).map((m) => m.content);
        const lastCustomerQuestion = customerMsgs[customerMsgs.length - 1] || recentMsgs[recentMsgs.length - 1]?.content || '';
        const queryText = customerMsgs.slice(-3).join(' ') || lastCustomerQuestion;

        // 2. Resolve active AI assistant (Web Login Claude/Gemini/Codex/ChatGPT OR API Model)
        let assistant: any = null;
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            if (assistantId) {
                const f = aiSvc.getAssistant(assistantId);
                if (f?.enabled) assistant = f;
            }
            if (!assistant && zaloId) {
                const mapped = aiSvc.getAccountAssistant(zaloId);
                if (mapped) {
                    const f = aiSvc.getAssistant(mapped);
                    if (f?.enabled) assistant = f;
                }
            }
            if (!assistant) {
                const def = aiSvc.getDefaultAssistant();
                if (def?.enabled) assistant = def;
            }
            if (!assistant) {
                assistant = aiSvc.listAssistants().find((a: any) => a.enabled) || null;
            }
        } catch {}

        // 3. Retrieve matching RAG Knowledge Base + Learned Operational Memories
        const sources = this.retrieveForQuery(queryText, { topK: 3, maxChars: 2400, assistantId: assistant?.id });

        // 4. Deep AI context analysis when an assistant is enabled
        // Skip spawning hidden Chromium web-AI windows during silent automatic chat switching (prevents OOM/RAM spikes);
        // API assistants run immediately, and Web-AI assistants run when user clicks "Phân tích" (allowWebAi = true).
        const isWebAssistant = Boolean(assistant?.platform && String(assistant.platform).startsWith('web_'));
        if (assistant && recentMsgs.length > 0 && (!isWebAssistant || allowWebAi)) {
            try {
                const AIAssistantService = require('./AIAssistantService').default;
                const aiSvc = AIAssistantService.getInstance();

                const profileLines = [
                    contactProfile?.alias || contactProfile?.display_name ? `Khách hàng: ${contactProfile.alias || contactProfile.display_name}` : '',
                    contactProfile?.phone ? `SĐT: ${contactProfile.phone}` : '',
                    localLabels.length ? `Nhãn hiện tại: ${localLabels.join(', ')}` : '',
                    crmNotes.length ? `Ghi chú CRM: ${crmNotes.join(' | ')}` : '',
                    recentCampaigns.length ? `Chiến dịch vừa gửi khách: ${recentCampaigns.join(' | ')}` : '',
                ].filter(Boolean).join('\n');

                const kbBlock = sources.length > 0
                    ? `\nKHO TRI THỨC & TRÍ NHỚ ĐÃ HỌC (bám sát số liệu/chính sách tại đây):\n` +
                      sources.map((s, idx) => `[${idx + 1}] ${s.title}: ${s.excerpt}`).join('\n')
                    : '';

                const transcript = recentMsgs
                    .map((m) => `${m.is_sent ? 'Nhân viên' : 'Khách'}: ${m.content.slice(0, 350)}`)
                    .join('\n');

                const systemPrompt =
                    `Bạn là Trợ lý AI Phân tích Ngữ cảnh & Huấn luyện Nhân sự CSKH/Sale của Zago Care.\n` +
                    `Hãy đọc toàn bộ hồ sơ khách + hội thoại + Kho tri thức rồi trả về DUY NHẤT một JSON hợp lệ (không markdown) với cấu trúc:\n` +
                    `{\n` +
                    `  "intent": "Ý định ngắn gọn (VD: Hỏi báo giá / Cần tư vấn gói / Chê giá cao / Chốt đơn / Hỗ trợ lỗi)",\n` +
                    `  "stage": "Mới tiếp cận | Đang tìm hiểu | Cân nhắc / So sánh | Sẵn sàng chốt | Khách cũ / Bảo hành",\n` +
                    `  "sentiment": "positive | neutral | hesitant | urgent",\n` +
                    `  "sentimentLabel": "Tích cực | Trung tính | Đang băn khoăn | Gấp / Không hài lòng",\n` +
                    `  "summary": "Tóm tắt 1-2 câu về nhu cầu hiện tại của khách",\n` +
                    `  "staffAdvice": "Hướng dẫn thực chiến 1-2 câu cho nhân sự: nên nói gì tiếp theo, cần xin thông tin gì để chốt",\n` +
                    `  "suggestedLabel": "Gợi ý 1 nhãn nên gắn (VD: Khách nóng - Báo giá)",\n` +
                    `  "drafts": ["Câu trả lời gợi ý 1", "Câu trả lời gợi ý 2", "Câu trả lời gợi ý 3"]\n` +
                    `}`;

                const userContent = `${profileLines ? `[HỒ SƠ CRM]\n${profileLines}\n\n` : ''}[HỘI THOẠI GẦN NHẤT]\n${transcript}${kbBlock}`;
                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: userContent },
                    ],
                    { maxTokens: 1100, temperature: 0.3 },
                    { feature: 'suggestions', accountId: zaloId, threadId },
                );
                const raw = String(resp?.result || '').trim();
                const sIdx = raw.indexOf('{');
                const eIdx = raw.lastIndexOf('}');
                if (sIdx !== -1 && eIdx > sIdx) {
                    const parsed = JSON.parse(raw.slice(sIdx, eIdx + 1));
                    const drafts = Array.isArray(parsed.drafts)
                        ? parsed.drafts.map((d: any) => String(d || '').trim()).filter(Boolean).slice(0, 3)
                        : [];
                    const rawSent = String(parsed.sentiment || 'neutral');
                    const sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent' =
                        rawSent === 'positive' || rawSent === 'hesitant' || rawSent === 'urgent' ? rawSent : 'neutral';
                    return {
                        success: true,
                        intent: String(parsed.intent || 'Tư vấn khách hàng'),
                        stage: String(parsed.stage || 'Đang tìm hiểu'),
                        sentiment,
                        sentimentLabel: String(parsed.sentimentLabel || (sentiment === 'positive' ? 'Tích cực' : sentiment === 'urgent' ? 'Gấp / Cần xử lý ngay' : sentiment === 'hesitant' ? 'Đang băn khoăn' : 'Trung tính')),
                        summary: String(parsed.summary || ''),
                        staffAdvice: String(parsed.staffAdvice || ''),
                        suggestedLabel: String(parsed.suggestedLabel || ''),
                        drafts,
                        sources,
                        customerQuestion: lastCustomerQuestion,
                        usedAi: true,
                        assistantName: assistant.name,
                    };
                }
            } catch (err: any) {
                Logger.warn(`[KnowledgeRag] analyzeConversationContext AI fallback: ${err?.message || err}`);
            }
        }

        // 5. Instant local Vietnamese contextual heuristic (works 100% offline / zero latency when no AI connected)
        const folded = foldSearchText(queryText);
        let intent = 'Trao đổi / Tìm hiểu chung';
        let stage = 'Đang tìm hiểu';
        let sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent' = 'neutral';
        let sentimentLabel = 'Trung tính';
        let staffAdvice = 'Hỏi ngắn nhu cầu cụ thể của khách và gửi thông tin trọng tâm kèm câu hỏi mở để dẫn dắt chốt.';
        let suggestedLabel = 'Đang tư vấn';

        if (/(gia|bao gia|bao nhieu|chi phi|phi|goi)/.test(folded)) {
            intent = 'Hỏi báo giá / Gói dịch vụ';
            stage = 'Cân nhắc / So sánh';
            staffAdvice = 'Gửi báo giá rõ ràng kèm 2–3 quyền lợi nổi bật, sau đó hỏi quy mô/nhu cầu để đề xuất gói sát nhất.';
            suggestedLabel = 'Quan tâm báo giá';
        } else if (/(chot|dang ky|chuyen khoan|stk|mua|trien khai|dat hang)/.test(folded)) {
            intent = 'Sẵn sàng chốt đơn / Đăng ký';
            stage = 'Sẵn sàng chốt';
            sentiment = 'positive';
            sentimentLabel = 'Tích cực';
            staffAdvice = 'Gửi ngay thông tin thanh toán / bước khởi tạo và xác nhận thời gian bàn giao để chốt nhanh!';
            suggestedLabel = 'Khách nóng - Chốt đơn';
        } else if (/(dat qua|gia cao|suy nghi|de xem|chua can|ban)/.test(folded)) {
            intent = 'Đang băn khoăn / So sánh giá';
            stage = 'Cân nhắc / So sánh';
            sentiment = 'hesitant';
            sentimentLabel = 'Đang băn khoăn';
            staffAdvice = 'Đồng cảm, nhấn mạnh ROI/ưu đãi hiện có hoặc đề xuất dùng thử / gói nhỏ để hạ rào cản.';
            suggestedLabel = 'Cần Follow-up';
        } else if (/(loi|khong duoc|hong|cham|bao hanh|ho tro|gap|buc)/.test(folded)) {
            intent = 'Cần hỗ trợ kỹ thuật / Xử lý gấp';
            stage = 'Khách cũ / Bảo hành';
            sentiment = 'urgent';
            sentimentLabel = 'Cần ưu tiên xử lý';
            staffAdvice = 'Xác nhận đã tiếp nhận ngay, xin ảnh chụp/mã lỗi cụ thể và hẹn mốc thời gian xử lý rõ ràng.';
            suggestedLabel = 'Hỗ trợ kỹ thuật';
        }

        const drafts = sources.length > 0
            ? sources.map((s) => `Dạ em gửi anh/chị thông tin về ${s.title} ạ:\n${s.excerpt.trim()}`)
            : lastCustomerQuestion
                ? [
                    'Dạ em đã nhận được tin nhắn của anh/chị ạ. Em xin phép tư vấn chi tiết ngay để anh/chị dễ lựa chọn nhé!',
                    'Dạ anh/chị cho em hỏi thêm nhu cầu cụ thể để bên em gửi đúng phương án & ưu đãi tốt nhất ạ?',
                ]
                : [];

        return {
            success: true,
            intent,
            stage,
            sentiment,
            sentimentLabel,
            summary: lastCustomerQuestion
                ? `Khách vừa nhắn: "${lastCustomerQuestion.slice(0, 120)}${lastCustomerQuestion.length > 120 ? '...' : ''}"`
                : 'Chưa có tin nhắn gần đây từ khách hàng.',
            staffAdvice,
            suggestedLabel,
            drafts,
            sources,
            customerQuestion: lastCustomerQuestion,
            usedAi: false,
        };
    }
}

export default KnowledgeRagService;
