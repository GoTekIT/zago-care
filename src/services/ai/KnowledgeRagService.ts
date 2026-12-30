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

    private cleanReadableMsg(raw: string): string {
        const s = String(raw || '').trim();
        if (!s) return '';
        if (s.startsWith('{') && s.endsWith('}')) {
            try {
                const obj = JSON.parse(s);
                if (!obj || typeof obj !== 'object') return '';
                if (obj.params || obj.href || obj.action) return '';
                const candidate = String(obj.title || obj.description || obj.msg || '').trim();
                if (!candidate || /tin nhắn đã bị thu hồi/i.test(candidate)) return '';
                return candidate;
            } catch {
                return '';
            }
        }
        return s;
    }

    private buildLocalThreadAnalysis(
        recentMsgs: Array<{ is_sent: number; content: string; timestamp?: number }>,
        contactName: string,
        kbOnlySources: RagRetrievedSnippet[],
        instruction?: string,
    ): {
        intent: string;
        stage: string;
        stageStep: number;
        stagePercent: number;
        progressDetail: string;
        sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent';
        sentimentLabel: string;
        summary: string;
        staffAdvice: string;
        suggestedLabel: string;
        drafts: string[];
    } {
        const cleanMsgs = recentMsgs
            .map((m) => ({ is_sent: m.is_sent, content: this.cleanReadableMsg(m.content), timestamp: m.timestamp || 0 }))
            .filter((m) => m.content.length > 0);

        const custMsgs = cleanMsgs.filter((m) => m.is_sent === 0);
        const staffMsgs = cleanMsgs.filter((m) => m.is_sent === 1);
        const lastMsg = cleanMsgs[cleanMsgs.length - 1];
        const lastCust = custMsgs[custMsgs.length - 1]?.content || '';
        const lastStaff = staffMsgs[staffMsgs.length - 1]?.content || '';
        const allText = cleanMsgs.map((m) => m.content).join(' ') + ' ' + (instruction || '');
        const foldedCust = foldSearchText(lastCust + ' ' + (instruction || ''));
        const foldedAll = foldSearchText(allText);

        const callName = contactName ? `anh/chị ${contactName}` : 'anh/chị';

        // Detect main topic discussed in THIS conversation
        const topics: string[] = [];
        if (/(website|web|landing|thuong hieu)/.test(foldedAll)) topics.push('Thiết kế Website');
        if (/(ai|tu dong hoa|chatbot|quy trinh|salemate|gotek)/.test(foldedAll)) topics.push('AI & Tự động hóa');
        if (/(bao gia|gia|chi phi|goi|phi)/.test(foldedAll)) topics.push('Báo giá / Gói dịch vụ');
        if (/(loi|bao hanh|ho tro|ky thuat|sua)/.test(foldedAll)) topics.push('Hỗ trợ kỹ thuật');
        const topicStr = topics.length ? topics.join(', ') : 'Dịch vụ / Tư vấn chung';

        let intent = 'Trao đổi / Tìm hiểu chung';
        let stageStep = 1;
        let stage = 'Bước 1/5 · Tiếp cận ban đầu';
        let sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent' = 'neutral';
        let sentimentLabel = 'Trung tính';
        let progressDetail = '';
        let staffAdvice = '';
        let suggestedLabel = 'Đang tư vấn';
        let drafts: string[] = [];

        if (cleanMsgs.length === 0) {
            stageStep = 1;
            stage = 'Bước 1/5 · Chưa có tin nhắn';
            progressDetail = `Chưa có lịch sử trao đổi với ${callName}. Sẵn sàng mở lời làm quen.`;
            staffAdvice = 'Gửi lời chào ngắn gọn, nêu rõ lợi ích thiết thực và hỏi 1 câu mở dễ trả lời.';
            drafts = [
                `Dạ em chào ${callName} ạ, không biết hiện tại bên mình đang quan tâm đến giải pháp nào để em hỗ trợ nhanh cho mình ạ?`,
                `Chào ${callName}, em xin phép kết nối để gửi thông tin ngắn gọn và hỗ trợ khi anh/chị cần nhé ạ!`,
            ];
        } else if (custMsgs.length === 0 && staffMsgs.length > 0) {
            // Outbound sent, waiting for customer's first reply (like Vita Pham!)
            stageStep = 1;
            stage = 'Bước 1/5 · Đã gửi lời chào (Chờ khách phản hồi)';
            intent = `Đã giới thiệu (${topicStr})`;
            progressDetail = `Bạn đã gửi ${staffMsgs.length} tin mở đầu về ${topicStr} cho ${callName}, khách chưa phản hồi. Hiện ở bước tiếp cận đầu tiên.`;
            staffAdvice = 'Nên gửi 1 câu hỏi mở thật ngắn (1–2 dòng) hoặc bật chuỗi AI Follow-up 1-3-7-30 ngày để chăm sóc tự động.';
            suggestedLabel = 'Chờ phản hồi';
            drafts = [
                `Dạ ${callName} ơi, không biết tin trước em gửi về ${topicStr} anh/chị đã kịp xem qua chưa ạ? Nếu tiện anh/chị nhắn em 1 dòng nhu cầu ưu tiên nhất để em gửi đúng phần cần dùng nhé!`,
                `Dạ em không làm phiền ${callName} lâu đâu ạ — bên em có sẵn demo mẫu gọn nhẹ về ${topicStr}, nếu anh/chị muốn xem thử em gửi qua ngay nhé ạ.`,
                `Dạ chào ${callName}, khi nào anh/chị rảnh cho em xin 3–5 phút trao đổi nhanh để em đề xuất phương án tối ưu nhất cho bên mình ạ.`,
            ];
        } else if (/(chot|dang ky|chuyen khoan|stk|mua|trien khai|dat hang|dong y|ok lam)/.test(foldedCust)) {
            stageStep = 5;
            stage = 'Bước 5/5 · Sẵn sàng chốt / Triển khai';
            intent = 'Khách đồng ý / Sẵn sàng chốt đơn';
            sentiment = 'positive';
            sentimentLabel = 'Tích cực';
            progressDetail = `Đã trao đổi ${cleanMsgs.length} tin về ${topicStr}. Khách vừa thể hiện tín hiệu đồng ý/chốt ở tin gần nhất.`;
            staffAdvice = 'Xác nhận ngay gói dịch vụ, gửi thông tin thanh toán / hợp đồng và chốt mốc thời gian bắt đầu.';
            suggestedLabel = 'Khách nóng - Chốt đơn';
            drafts = [
                `Dạ tuyệt vời ạ ${callName}! Em xin phép xác nhận lại hạng mục ${topicStr} và gửi thông tin triển khai chi tiết ngay cho anh/chị nhé.`,
                `Dạ em cảm ơn ${callName} đã tin tưởng ạ! Anh/chị cho em xin thông tin liên hệ/email để bên em lên lịch kickoff và gửi phiếu xác nhận ngay ạ.`,
                `Dạ vâng ạ, em tiến hành giữ suất triển khai cho ${callName} luôn nhé. Mình tiện bắt đầu vào khung giờ nào trong ngày hôm nay hoặc ngày mai ạ?`,
            ];
        } else if (/(loi|khong duoc|hong|cham|bao hanh|ho tro|gap|buc|khong vao duoc)/.test(foldedCust)) {
            stageStep = 4;
            stage = 'Hỗ trợ kỹ thuật / Xử lý vấn đề';
            intent = 'Cần hỗ trợ kỹ thuật / Xử lý gấp';
            sentiment = 'urgent';
            sentimentLabel = 'Cần ưu tiên xử lý';
            progressDetail = `Khách đang báo sự cố/cần hỗ trợ ở tin gần nhất ("${lastCust.slice(0, 70)}"). Tổng ${cleanMsgs.length} tin trong hội thoại.`;
            staffAdvice = 'Xác nhận đã tiếp nhận ngay, xin ảnh màn hình/chi tiết lỗi và báo mốc thời gian xử lý cụ thể.';
            suggestedLabel = 'Hỗ trợ kỹ thuật';
            drafts = [
                `Dạ em đã tiếp nhận ngay vấn đề của ${callName} ạ! Anh/chị gửi giúp em ảnh chụp màn hình hoặc mô tả thêm bước gặp lỗi để bên em kiểm tra xử lý gấp cho mình nhé.`,
                `Dạ em xin lỗi ${callName} vì sự bất tiện này ạ. Kỹ thuật bên em đang kiểm tra ngay và sẽ phản hồi kết quả cho anh/chị trong ít phút tới ạ.`,
            ];
        } else if (/(gia|bao gia|bao nhieu|chi phi|phi|goi|dat qua|gia cao|so sanh|suy nghi)/.test(foldedCust)) {
            stageStep = 4;
            stage = 'Bước 4/5 · Đang hỏi giá / Cân nhắc';
            intent = /(dat qua|gia cao|suy nghi)/.test(foldedCust) ? 'Đang băn khoăn về giá' : 'Hỏi báo giá / Gói dịch vụ';
            sentiment = /(dat qua|gia cao|suy nghi)/.test(foldedCust) ? 'hesitant' : 'positive';
            sentimentLabel = sentiment === 'hesitant' ? 'Đang băn khoăn' : 'Quan tâm cao';
            progressDetail = `Đã trao đổi ${cleanMsgs.length} tin (${custMsgs.length} tin khách, ${staffMsgs.length} tin bạn) về ${topicStr}. Khách đang ở bước xem giá & so sánh phương án.`;
            staffAdvice = 'Gửi báo giá rõ ràng 2–3 lựa chọn theo quy mô, nêu rõ giá trị nhận được và hỏi nhu cầu ưu tiên để chốt gói phù hợp.';
            suggestedLabel = 'Quan tâm báo giá';
            drafts = [
                `Dạ em gửi ${callName} mức chi phí tham khảo theo từng nhu cầu về ${topicStr} ạ. Anh/chị chia sẻ giúp em quy mô/mục tiêu hiện tại để em tối ưu báo giá sát nhất và tiết kiệm nhất cho mình nhé!`,
                `Dạ bên em có gói khởi đầu rất gọn nhẹ để ${callName} triển khai thử trước khi mở rộng ạ. Em gửi bảng so sánh nhanh giữa các gói để anh/chị dễ cân nhắc nhé!`,
                `Dạ nếu ${callName} muốn xem thực tế trước khi quyết định, em có thể gửi case study tương tự ngành của mình hoặc hẹn 10 phút demo nhanh ạ.`,
            ];
        } else if (custMsgs.length >= 2 && staffMsgs.length >= 1) {
            stageStep = 3;
            stage = `Bước 3/5 · Đang trao đổi nhu cầu (${cleanMsgs.length} tin)`;
            intent = `Đang tìm hiểu sâu (${topicStr})`;
            sentiment = 'positive';
            sentimentLabel = 'Tương tác tốt';
            progressDetail = `Hai bên đã trao đổi ${cleanMsgs.length} tin (${custMsgs.length} tin khách, ${staffMsgs.length} tin bạn) xoay quanh ${topicStr}. ${lastMsg?.is_sent === 0 ? 'Khách vừa nhắn thêm — đang chờ bạn phản hồi.' : 'Bạn vừa phản hồi — đang chờ khách xác nhận bước tiếp theo.'}`;
            staffAdvice = lastMsg?.is_sent === 0
                ? 'Trả lời thẳng vào ý khách vừa hỏi, sau đó chốt đề xuất bước tiếp theo (gửi báo giá hoặc hẹn demo).'
                : 'Theo sát tiến độ, nếu khách chưa trả lời sau 24h nên gửi 1 tin gợi mở ngắn hoặc bật Follow-up.';
            suggestedLabel = 'Đang tìm hiểu sâu';
            drafts = [
                `Dạ đúng như ${callName} trao đổi ạ, với nhu cầu về ${topicStr} bên em có thể thiết kế gọn theo đúng quy trình bên mình. Em gửi đề xuất phương án cụ thể để anh/chị xem qua nhé?`,
                `Dạ em nắm rõ ý của ${callName} rồi ạ! Để làm sát nhất, anh/chị cho em hỏi thêm 1 điểm nhỏ là bên mình dự kiến triển khai trong thời gian nào ạ?`,
                `Dạ em cảm ơn ${callName} đã chia sẻ rõ ạ. Em tổng hợp lại 2 phương án tối ưu nhất kèm chi phí dự kiến gửi anh/chị tham khảo ngay nhé!`,
            ];
        } else {
            stageStep = 2;
            stage = lastMsg?.is_sent === 0
                ? 'Bước 2/5 · Khách vừa phản hồi (Cần trả lời)'
                : 'Bước 2/5 · Đã trả lời khách (Chờ phản hồi tiếp)';
            intent = `Khách bắt đầu tìm hiểu (${topicStr})`;
            progressDetail = `Hội thoại có ${cleanMsgs.length} tin (${custMsgs.length} tin khách, ${staffMsgs.length} tin bạn) về ${topicStr}. ${lastMsg?.is_sent === 0 ? `Khách vừa nhắn: "${lastCust.slice(0, 75)}"` : 'Đang chờ khách phản hồi sau tin tư vấn gần nhất.'}`;
            staffAdvice = 'Khai thác thêm 1–2 thông tin nhu cầu chính để chuyển khách sang bước đề xuất giải pháp / báo giá.';
            suggestedLabel = 'Đang tìm hiểu';
            drafts = [
                `Dạ em cảm ơn ${callName} đã phản hồi ạ! Với nhu cầu này, anh/chị đang ưu tiên giải quyết phần nào trước để em tư vấn đúng trọng tâm cho mình ạ?`,
                `Dạ em đã nhận được tin của ${callName} ạ. Em xin phép gửi nhanh thông tin cốt lõi về ${topicStr} để anh/chị nắm rõ trong 1 phút nhé!`,
            ];
        }

        // If an official Company Knowledge Base doc (kb:*) matched, enrich Draft #1 cleanly (NEVER mem:* from other customers!)
        const officialKb = kbOnlySources.find((s) => s.id.startsWith('kb:') || s.id.startsWith('file:'));
        if (officialKb && officialKb.excerpt.trim()) {
            drafts.unshift(`Dạ em gửi ${callName} thông tin về ${officialKb.title} ạ:\n${officialKb.excerpt.trim()}`);
            drafts = drafts.slice(0, 3);
        }

        const summary = lastMsg
            ? (lastMsg.is_sent === 0
                ? `Khách (${contactName || 'Khách'}) vừa nhắn: "${lastMsg.content.slice(0, 120)}${lastMsg.content.length > 120 ? '...' : ''}"`
                : `Tin gần nhất là bạn gửi (${staffMsgs.length} tin gửi / ${custMsgs.length} tin khách): "${lastStaff.slice(0, 110)}${lastStaff.length > 110 ? '...' : ''}"`)
            : 'Chưa có tin nhắn văn bản trong hội thoại này.';

        return {
            intent,
            stage,
            stageStep,
            stagePercent: Math.min(100, stageStep * 20),
            progressDetail,
            sentiment,
            sentimentLabel,
            summary,
            staffAdvice,
            suggestedLabel,
            drafts: drafts.slice(0, 3),
        };
    }

    public collectAllKnowledgeDocs(
        assistantId?: string,
        channel?: string,
        opts?: { ownerZaloId?: string; threadId?: string; includeOtherThreads?: boolean },
    ): RagSourceDoc[] {
        const db = DatabaseService.getInstance();
        const docs: RagSourceDoc[] = [];
        const normalizedCh = channel && channel !== 'all' ? db.normalizeAIChannel(channel) : undefined;

        // 1. Standalone RAG knowledge base docs (official company docs, filtered by channel + shared 'all')
        for (const d of db.listAIKnowledgeDocs(true, normalizedCh)) {
            if (!d.content?.trim()) continue;
            docs.push({
                id: `kb:${d.id}`,
                title: d.title || 'Tài liệu nội bộ',
                category: d.category || 'general',
                tags: d.tags || '',
                content: d.content,
            });
        }

        // 1b. Learned memories: when querying for a SPECIFIC customer thread, ONLY include memories
        // belonging to THIS EXACT (owner_zalo_id, thread_id) so one customer's chat NEVER leaks into another's!
        try {
            const mems = opts?.threadId
                ? db.listAILearnedMemories({
                    approvedOnly: true,
                    channel: normalizedCh,
                    ownerZaloId: opts.ownerZaloId,
                    threadId: opts.threadId,
                    limit: 50,
                })
                : db.listAILearnedMemories({
                    approvedOnly: true,
                    channel: normalizedCh,
                    ownerZaloId: opts?.ownerZaloId,
                    activeOnly: true,
                    limit: 200,
                });
            for (const m of mems) {
                if (!m.question?.trim() || !m.answer?.trim()) continue;
                docs.push({
                    id: `mem:${m.id}`,
                    title: `[AI đã học · ${(m.channel || 'zalo').toUpperCase()}] ${m.topic}: ${m.question.slice(0, 65)}`,
                    category: m.topic || 'learned',
                    tags: `${m.topic} ${m.source} ${m.channel || 'zalo'} learned`,
                    content: `Câu hỏi khách: ${m.question}\nCách trả lời chuẩn: ${m.answer}`,
                });
            }
        } catch {}

        // 2. Uploaded text files from ai_assistant_files (bonus coverage)
        try {
            const rows = (db as any).query(
                assistantId
                    ? `SELECT id, file_name, content_text FROM ai_assistant_files WHERE assistant_id = ? AND LENGTH(TRIM(COALESCE(content_text, ''))) > 0 LIMIT 40`
                    : `SELECT id, file_name, content_text FROM ai_assistant_files WHERE LENGTH(TRIM(COALESCE(content_text, ''))) > 0 LIMIT 40`,
                assistantId ? [assistantId] : [],
            ) as any[];
            for (const f of rows || []) {
                docs.push({
                    id: `file:${f.id}`,
                    title: String(f.file_name || 'Tệp tri thức AI'),
                    category: 'file',
                    tags: '',
                    content: String(f.content_text || '').slice(0, 25_000),
                });
            }
        } catch {}

        return docs;
    }

    public retrieveForQuery(
        query: string,
        opts?: { topK?: number; maxChars?: number; assistantId?: string; channel?: string; ownerZaloId?: string; threadId?: string },
    ): RagRetrievedSnippet[] {
        const docs = this.collectAllKnowledgeDocs(opts?.assistantId, opts?.channel, {
            ownerZaloId: opts?.ownerZaloId,
            threadId: opts?.threadId,
        });
        return rankKnowledgeChunks(query, docs, opts?.topK ?? 3, opts?.maxChars ?? 2800);
    }

    public importTextFileToKnowledgeBase(filePath: string, category = 'imported', channel = 'all'): { id: number; title: string; chars: number } {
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
            channel,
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

        // 1. Read last 10 messages of the conversation (uses idx_messages_thread)
        let recentMsgs: Array<{ is_sent: number; content: string; sender_name: string }> = [];
        try {
            const rows = (db as any).query(
                `SELECT is_sent, content, sender_id FROM messages
                 WHERE owner_zalo_id = ? AND thread_id = ?
                 ORDER BY timestamp DESC, msg_id DESC LIMIT 15`,
                [zaloId, String(threadId)],
            ) as any[];
            recentMsgs = (rows || [])
                .filter((r) => typeof r?.content === 'string' && r.content.trim().length > 0)
                .slice(0, 10)
                .reverse()
                .map((r) => ({
                    is_sent: Number(r.is_sent) || 0,
                    content: String(r.content || '').trim(),
                    sender_name: String(r.sender_id || ''),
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

        // 3. Retrieve relevant knowledge chunks (strictly isolated to THIS thread + official company KB — zero cross-customer leaks!)
        const dbInst = DatabaseService.getInstance();
        const threadChannel = dbInst.normalizeAIChannel(undefined, zaloId);
        let contactName = '';
        try {
            const prof = dbInst.getContactById(zaloId, String(threadId));
            contactName = String(prof?.alias || prof?.display_name || '').trim();
        } catch {}
        const sources = this.retrieveForQuery(queryText, {
            topK: 3,
            maxChars: 2800,
            assistantId: assistant?.id,
            channel: threadChannel,
            ownerZaloId: zaloId,
            threadId: String(threadId),
        });
        const localFallback = this.buildLocalThreadAnalysis(recentMsgs, contactName, sources, instruction);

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
                    { feature: 'suggestions', accountId: zaloId, threadId, channel: threadChannel },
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

        // 5. Offline / Fallback: clean contextual replies tailored ONLY to THIS customer & THIS thread (never leaks other customers' chats!)
        return {
            success: true,
            drafts: localFallback.drafts,
            sources: sources.filter((s) => s.id.startsWith('kb:') || s.id.startsWith('file:')),
            usedAi: false,
            stage: localFallback.stage,
            progressDetail: localFallback.progressDetail,
        } as any;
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
                `SELECT is_sent, content, sender_id, timestamp FROM messages
                 WHERE owner_zalo_id = ? AND thread_id = ?
                 ORDER BY timestamp DESC, msg_id DESC LIMIT 20`,
                [zaloId, String(threadId)],
            ) as any[];
            recentMsgs = (rows || [])
                .filter((r) => typeof r?.content === 'string' && r.content.trim().length > 0)
                .slice(0, 15)
                .reverse()
                .map((r) => ({
                    is_sent: Number(r.is_sent) || 0,
                    content: String(r.content || '').trim(),
                    sender_name: String(r.sender_id || ''),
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

        // 3. Retrieve matching RAG Knowledge Base + THIS thread's own memories (strictly isolated per customer!)
        const dbCtx = DatabaseService.getInstance();
        const threadChannel = dbCtx.normalizeAIChannel(undefined, zaloId);
        const contactName = String(contactProfile?.alias || contactProfile?.display_name || '').trim();
        const sources = this.retrieveForQuery(queryText, {
            topK: 3,
            maxChars: 2400,
            assistantId: assistant?.id,
            channel: threadChannel,
            ownerZaloId: zaloId,
            threadId: String(threadId),
        });
        const localAnalysis = this.buildLocalThreadAnalysis(recentMsgs, contactName, sources);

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
                    { feature: 'suggestions', accountId: zaloId, threadId, channel: threadChannel },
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
                        intent: String(parsed.intent || localAnalysis.intent),
                        stage: String(parsed.stage || localAnalysis.stage),
                        stageStep: localAnalysis.stageStep,
                        stagePercent: localAnalysis.stagePercent,
                        progressDetail: localAnalysis.progressDetail,
                        sentiment,
                        sentimentLabel: String(parsed.sentimentLabel || (sentiment === 'positive' ? 'Tích cực' : sentiment === 'urgent' ? 'Gấp / Cần xử lý ngay' : sentiment === 'hesitant' ? 'Đang băn khoăn' : 'Trung tính')),
                        summary: String(parsed.summary || localAnalysis.summary),
                        staffAdvice: String(parsed.staffAdvice || localAnalysis.staffAdvice),
                        suggestedLabel: String(parsed.suggestedLabel || localAnalysis.suggestedLabel),
                        drafts: drafts.length ? drafts : localAnalysis.drafts,
                        sources: sources.filter((s) => s.id.startsWith('kb:') || s.id.startsWith('file:')),
                        customerQuestion: lastCustomerQuestion,
                        usedAi: true,
                        assistantName: assistant.name,
                    } as any;
                }
            } catch (err: any) {
                Logger.warn(`[KnowledgeRag] analyzeConversationContext AI fallback: ${err?.message || err}`);
            }
        }

        // 5. Instant local Vietnamese contextual analysis (works 100% offline / zero cross-customer leaks)
        return {
            success: true,
            intent: localAnalysis.intent,
            stage: localAnalysis.stage,
            stageStep: localAnalysis.stageStep,
            stagePercent: localAnalysis.stagePercent,
            progressDetail: localAnalysis.progressDetail,
            sentiment: localAnalysis.sentiment,
            sentimentLabel: localAnalysis.sentimentLabel,
            summary: localAnalysis.summary,
            staffAdvice: localAnalysis.staffAdvice,
            suggestedLabel: localAnalysis.suggestedLabel,
            drafts: localAnalysis.drafts,
            sources: sources.filter((s) => s.id.startsWith('kb:') || s.id.startsWith('file:')),
            customerQuestion: lastCustomerQuestion,
            usedAi: false,
        } as any;
    }
}

export default KnowledgeRagService;
