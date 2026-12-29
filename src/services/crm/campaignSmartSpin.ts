/**
 * campaignSmartSpin.ts
 *
 * Feature #3: AI Smart Spin per Recipient in CRM Campaigns.
 * Personalizes and naturally spins campaign text per recipient (respecting Anh/Chị salutation,
 * name, and recent chat history) to avoid Zalo spam/identical-text detection while strictly
 * preserving URLs, phone numbers, and prices. Falls back instantaneously to rich deterministic
 * Vietnamese phrasing variations if AI is offline or slow (>7s).
 */

import DatabaseService from '../database/DatabaseService';
import AIAssistantService from '../ai/AIAssistantService';
import Logger from '../../utils/Logger';

export interface SmartSpinConfig {
    enabled: boolean;
    useAiModel: boolean;
    includeChatHistory: boolean;
}

const SMART_SPIN_CONFIG_KEY = 'crm_ai_smart_spin_v1';

export function getSmartSpinConfig(): SmartSpinConfig {
    try {
        const raw = DatabaseService.getInstance().getSetting(SMART_SPIN_CONFIG_KEY);
        if (raw) {
            const p = JSON.parse(raw);
            return {
                enabled: Boolean(p.enabled),
                useAiModel: p.useAiModel !== false,
                includeChatHistory: p.includeChatHistory !== false,
            };
        }
    } catch {}
    return { enabled: false, useAiModel: true, includeChatHistory: true };
}

export function saveSmartSpinConfig(patch: Partial<SmartSpinConfig>): SmartSpinConfig {
    const merged: SmartSpinConfig = { ...getSmartSpinConfig(), ...patch };
    const db = DatabaseService.getInstance();
    db.setSetting(SMART_SPIN_CONFIG_KEY, JSON.stringify(merged));
    db.save();
    return merged;
}

const GREETING_VARIANTS = ['Chào', 'Em chào', 'Xin chào', 'Dạ em chào'];
const CLOSING_VARIANTS = [
    'Nếu tiện mình nhắn em hỗ trợ thêm nhé ạ!',
    'Mình cần thêm thông tin cứ phản hồi lại cho em nhé!',
    'Rất mong có dịp hỗ trợ mình trong thời gian tới ạ!',
    'Cần em gửi thêm thông tin chi tiết cứ nhắn em nhé ạ!',
];

/** Deterministic fast Vietnamese natural phrasing spin (never fails, <1ms). */
function deterministicSpinVi(text: string, seedIndex: number): string {
    let out = text;

    // 1. Expand any user-authored spintax {option1|option2|option3}
    out = out.replace(/\{([^{}|]+\|[^{}]+)\}/g, (_match, group: string) => {
        const parts = group.split('|').map((s) => s.trim()).filter(Boolean);
        if (!parts.length) return '';
        return parts[Math.abs(seedIndex) % parts.length];
    });

    // 2. Subtle natural greeting synonym variation at the very start
    if (/^(Chào|Xin chào|Em chào)\s+/i.test(out)) {
        const pick = GREETING_VARIANTS[Math.abs(seedIndex) % GREETING_VARIANTS.length];
        out = out.replace(/^(Chào|Xin chào|Em chào)\s+/i, `${pick} `);
    }

    // 3. Subtle natural connector variations (preserves meaning, numbers, URLs, phones 100%)
    const swaps: Array<[RegExp, string[]]> = [
        [/\bMIỄN PHÍ\b/g, ['MIỄN PHÍ', 'miễn phí 100%', 'không tốn phí']],
        [/\bnhanh chóng\b/gi, ['nhanh chóng', 'gọn nhẹ', 'nhanh gọn']],
        [/\bhỗ trợ\b/gi, ['hỗ trợ', 'đồng hành hỗ trợ', 'tư vấn hỗ trợ']],
        [/\btư vấn\b/gi, ['tư vấn', 'trao đổi tư vấn', 'chia sẻ']],
    ];
    let swapApplied = 0;
    for (const [re, choices] of swaps) {
        if (swapApplied >= 2) break;
        if (re.test(out)) {
            const replacement = choices[(Math.abs(seedIndex) + swapApplied) % choices.length];
            out = out.replace(re, replacement);
            swapApplied++;
        }
    }

    // 4. Add subtle polite closing if short message without question mark
    if (out.length < 180 && !out.includes('?') && Math.abs(seedIndex) % 3 === 1) {
        out = `${out.trim()}\n${CLOSING_VARIANTS[Math.abs(seedIndex) % CLOSING_VARIANTS.length]}`;
    }

    return out;
}

/**
 * Spin & personalize one campaign message for a specific recipient.
 * Never throws: always returns a clean, ready-to-send string.
 */
export async function smartSpinCampaignMessage(params: {
    baseText: string;
    ownerZaloId: string;
    contactId: string;
    displayName: string;
    salutation?: string;
    channel?: string;
    forceEnable?: boolean;
}): Promise<{ text: string; usedAi: boolean }> {
    const clean = String(params.baseText || '').trim();
    if (!clean) return { text: clean, usedAi: false };

    const cfg = getSmartSpinConfig();
    if (!cfg.enabled && !params.forceEnable) {
        return { text: clean, usedAi: false };
    }

    // Seed index from contactId hash for varied phrasing per recipient
    let hash = 0;
    for (let i = 0; i < params.contactId.length; i++) {
        hash = (hash * 31 + params.contactId.charCodeAt(i)) | 0;
    }

    if (!cfg.useAiModel) {
        return { text: deterministicSpinVi(clean, hash), usedAi: false };
    }

    try {
        const aiSvc = AIAssistantService.getInstance();
        const primary = aiSvc.getDefaultAssistant();
        if (!primary || !primary.enabled || String(primary.platform || '').startsWith('web_')) {
            return { text: deterministicSpinVi(clean, hash), usedAi: false };
        }

        let recentSnippet = '';
        if (cfg.includeChatHistory) {
            try {
                const db = DatabaseService.getInstance();
                const rows = (db as any).query(
                    `SELECT is_sent, content FROM messages
                     WHERE owner_zalo_id = ? AND thread_id = ? AND content IS NOT NULL AND LENGTH(TRIM(content)) > 2
                     ORDER BY timestamp DESC LIMIT 4`,
                    [params.ownerZaloId, params.contactId],
                ) as Array<{ is_sent: number; content: string }>;
                if (rows?.length) {
                    recentSnippet = rows
                        .reverse()
                        .map((r) => `${r.is_sent ? 'NV' : 'Khách'}: ${String(r.content).trim().slice(0, 80)}`)
                        .join(' | ');
                }
            } catch {}
        }

        const prompt =
            `Viết lại tin nhắn sau theo cách tự nhiên, thân thiện, khác câu chữ so với bản gốc để tránh bị đánh spam khi gửi Zalo hàng loạt.\n` +
            `QUY TẮC BẮT BUỘC:\n` +
            `1. Giữ nguyên 100% mọi số điện thoại, đường link (URL), tên thương hiệu, giá tiền và tên khách "${params.displayName}".\n` +
            `2. Xưng hô đúng "${params.salutation || 'Anh/Chị'}".\n` +
            `3. Độ dài tương đương bản gốc, CHỈ trả về đúng nội dung tin nhắn đã viết lại (không giải thích, không ngoặc kép).\n` +
            (recentSnippet ? `Ngữ cảnh chat gần đây với khách này: ${recentSnippet}\n` : '') +
            `\nTin nhắn gốc:\n${clean}`;

        const resp = await Promise.race([
            aiSvc.chatRaw(
                primary.id,
                [
                    { role: 'system', content: 'Bạn là chuyên gia cá nhân hoá tin nhắn Zalo CRM chống spam. Chỉ trả về đúng văn bản tin nhắn.' },
                    { role: 'user', content: prompt },
                ],
                { maxTokens: 520, temperature: 0.75 },
                { feature: 'chat', channel: params.channel || 'zalo' },
            ),
            new Promise<null>((r) => setTimeout(() => r(null), 7000)),
        ]);

        const spun = String(resp?.result || '').trim().replace(/^["'“]|["'”]$/g, '').trim();
        if (spun.length >= Math.max(15, Math.floor(clean.length * 0.45))) {
            return { text: spun, usedAi: true };
        }
    } catch (err: any) {
        Logger.warn(`[SmartSpin] AI fallback to deterministic spin: ${err?.message || err}`);
    }

    return { text: deterministicSpinVi(clean, hash), usedAi: false };
}
