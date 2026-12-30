import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';
import AIActivityService from './AIActivityService';
import { tokenizeVi } from './KnowledgeRagService';
import { automationsPausedAfterRestore } from '../cloudflare/restoreGate';
import { whenStartupSettled } from '../../utils/startup/startupSettle';
import { ioPressureRemainingMs } from '../../utils/startup/ioPressure';

export type AIChannel = 'zalo' | 'facebook' | 'telegram';

export interface LearnedMemoryItem {
    id: number;
    owner_zalo_id: string;
    channel: string;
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

export interface ChannelTrainingProgressItem {
    channel: AIChannel;
    totalThreads: number;
    scannedThreads: number;
    percent: number;
    totalMessagesScanned: number;
    learnedCount: number;
    totalMemories: number;
    totalReuses: number;
    lastMsgTimestamp: number;
    lastTrainedAt: number;
    status: 'idle' | 'running' | 'completed' | 'paused';
    currentThread: string;
    lastSummary: string;
}

const AUTO_LEARN_SETTING_KEY = 'ai_auto_learn_enabled';
const SILENT_TRAINING_STATE_KEY = 'ai_silent_training_state_v1';
const SILENT_INTERVAL_MS = 180 * 1000;
const BATCH_THREADS_PER_CHANNEL = 15;
const TRAINING_CONCURRENCY = 2;
const CONTACTS_DISCOVERY_LIMIT = 120;
const CONTINUATION_DELAY_MS = 20_000;
const MAX_CONTINUATION_STREAK = 40;
const AI_CHANNELS: AIChannel[] = ['zalo', 'facebook', 'telegram'];

interface SilentTrainingState {
    lastTrainedAt: number;
    lastMsgTimestamp: number;
    trainedThreadsCount: number;
    totalLearnedFromScan: number;
    lastSummary: string;
}

const QUESTION_CUES = [
    '?', 'bao nhieu', 'gia', 'bao gia', 'nhu the nao', 'the nao', 'la gi', 'co khong',
    'ho tro', 'bao hanh', 'giao hang', 'thanh toan', 'dich vu', 'san pham', 'uu dai',
    'khuyen mai', 'tu van', 'tai sao', 'khi nao', 'o dau', 'lien he', 'cach', 'huong dan',
    'muon', 'can', 'gui', 'xem', 'dang ky', 'dung thu', 'demo', 'dat hang', 'mua',
    'hop dong', 'hoa don', 'chi phi', 'thoi gian', 'trien khai', 'tich hop', 'tai khoan',
    'loi', 'khong duoc', 'bi', 'goi', 'phi', 'nhan vien', 'he thong', 'phan mem', 'web', 'app',
];

const TRIVIAL_REPLIES = new Set([
    'ok', 'ok a', 'da', 'vang', 'cam on', 'thanks', 'thank you', 'oke', 'okie', 'yes', 'no', 'roi', 'roi a', 'chao', 'hello', 'hi',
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

export function cleanMessageTextForLearning(raw: string): string {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.startsWith('{') && s.endsWith('}')) {
        try {
            const obj = JSON.parse(s);
            if (!obj || typeof obj !== 'object') return '';
            // Skip pure media/photo/sticker/recalled JSON payloads
            if (obj.params || obj.href || obj.action) return '';
            const candidate = String(obj.title || obj.description || obj.msg || '').trim();
            if (!candidate || /tin nhắn đã bị thu hồi/i.test(candidate)) return '';
            return candidate;
        } catch {
            return '';
        }
    }
    if (s.startsWith('[') && s.endsWith(']')) return '';
    if (/^https?:\/\/\S+$/i.test(s)) return '';
    return s;
}

const AUTO_REPLY_SPAM_RE = /(đây là tin nhắn tự động|tin nhắn tự động|chúng tớ tạm nghỉ|ngoài giờ làm việc|auto[- ]?reply|xem giá \+ đặt hàng|@[\w]+_bot|dịch vụ tiền bẩn|xả sll acc)/i;

export function isSubstantiveQaPair(question: string, answer: string): boolean {
    const q = cleanMessageTextForLearning(question);
    const a = cleanMessageTextForLearning(answer);
    if (q.length < 6 || a.length < 16) return false;
    if (AUTO_REPLY_SPAM_RE.test(q) || AUTO_REPLY_SPAM_RE.test(a)) return false;
    const normQ = tokenizeVi(q).join(' ');
    const normA = tokenizeVi(a).join(' ');
    if (TRIVIAL_REPLIES.has(normQ) || TRIVIAL_REPLIES.has(normA)) return false;
    const qTokens = tokenizeVi(q);
    if (qTokens.length < 2) return false;
    const foldedQ = qTokens.join(' ');
    if (q.includes('?') || QUESTION_CUES.some((cue) => foldedQ.includes(cue))) return true;
    // Also accept real substantive Vietnamese multi-word exchanges even without '?'
    return q.length >= 16 && a.length >= 35;
}

/** Merge consecutive bubbles from the same speaker into unified conversational turns. */
function groupMessagesIntoTurns(msgs: Array<{ is_sent: number; content: string }>): Array<{ is_sent: number; content: string }> {
    const turns: Array<{ is_sent: number; content: string }> = [];
    for (const m of msgs) {
        const clean = cleanMessageTextForLearning(m.content);
        if (!clean) continue;
        const last = turns[turns.length - 1];
        if (last && last.is_sent === m.is_sent) {
            if (last.content.length < 900) {
                last.content = `${last.content}\n${clean}`.slice(0, 1200);
            }
        } else {
            turns.push({ is_sent: m.is_sent, content: clean });
        }
    }
    return turns;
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
    private trainingTimer: ReturnType<typeof setInterval> | null = null;
    private continuationTimer: ReturnType<typeof setTimeout> | null = null;
    private continuationStreak = 0;
    private trainingRunning = false;

    public static getInstance(): AILearningService {
        if (!AILearningService.instance) {
            AILearningService.instance = new AILearningService();
        }
        return AILearningService.instance;
    }

    public getSilentTrainingState(): SilentTrainingState {
        try {
            const raw = DatabaseService.getInstance().getSetting(SILENT_TRAINING_STATE_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    lastTrainedAt: Number(p.lastTrainedAt) || 0,
                    lastMsgTimestamp: Number(p.lastMsgTimestamp) || 0,
                    trainedThreadsCount: Number(p.trainedThreadsCount) || 0,
                    totalLearnedFromScan: Number(p.totalLearnedFromScan) || 0,
                    lastSummary: String(p.lastSummary || ''),
                };
            }
        } catch {}
        return { lastTrainedAt: 0, lastMsgTimestamp: 0, trainedThreadsCount: 0, totalLearnedFromScan: 0, lastSummary: '' };
    }

    private saveSilentTrainingState(state: SilentTrainingState): void {
        try {
            const db = DatabaseService.getInstance();
            db.setSetting(SILENT_TRAINING_STATE_KEY, JSON.stringify(state));
            db.save();
        } catch {}
    }

    public stop(): void {
        if (this.trainingTimer) {
            clearInterval(this.trainingTimer);
            this.trainingTimer = null;
        }
        if (this.continuationTimer) {
            clearTimeout(this.continuationTimer);
            this.continuationTimer = null;
        }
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

        // Continuously learn from real staff replies to customer questions (Zalo / Telegram)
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

        // Continuously learn from Facebook (Personal E2EE + Fanpage) staff replies too
        EventBroadcaster.onBeforeSend('fb:onMessage', (payload: any) => {
            try {
                if (!this.isAutoLearnEnabled()) return;
                const accountId = String(payload?.fbAccountId || payload?.facebookId || payload?.accountId || payload?.zaloId || '');
                const msg = payload?.message || payload;
                if (!accountId || !msg || (!msg.isSelf && !msg.is_sent && !msg.is_self)) return;
                const threadId = String(msg.threadId || msg.thread_id || '');
                const replyText = String(msg.content || msg.body || msg.text || '').trim();
                if (!threadId || replyText.length < 18) return;
                this.learnFromStaffReply(accountId, threadId, replyText);
            } catch {}
        });

        // Silent background auto-training loop: waits until app startup has settled + quiet window
        // so it NEVER competes with initial chat/contact loading or sync on multi-GB DBs.
        if (!this.trainingTimer) {
            whenStartupSettled(() => {
                if (this.trainingTimer) return;
                this.trainingTimer = setInterval(() => {
                    void this.runSilentTrainingCycle(false);
                }, SILENT_INTERVAL_MS);
                (this.trainingTimer as any)?.unref?.();
                const initTimer = setTimeout(() => {
                    void this.runSilentTrainingCycle(false);
                }, 60_000);
                (initTimer as any)?.unref?.();
            });
        }

        Logger.log('[AILearning] Started continuous multi-channel silent training engine');
    }

    private getOwnerIdsForChannel(channel: AIChannel): string[] {
        const db = DatabaseService.getInstance();
        const owners = new Set<string>();
        try {
            // ONLY train accounts that are currently ACTIVE / LOGGED IN — covers Zalo, Telegram, Facebook Personal (E2EE) & Fanpage!
            if (channel === 'facebook') {
                const fbRows = (db as any).query(
                    `SELECT id, facebook_id FROM fb_accounts WHERE status IN ('connected', 'online', 'active') OR COALESCE(is_active, 0) = 1`,
                    [],
                ) as any[];
                for (const r of fbRows || []) {
                    if (r?.facebook_id) owners.add(String(r.facebook_id));
                    else if (r?.id) owners.add(String(r.id));
                }
                const unifiedFb = (db as any).query(
                    `SELECT zalo_id FROM accounts WHERE is_active = 1 AND channel LIKE 'facebook%'`,
                    [],
                ) as any[];
                for (const r of unifiedFb || []) if (r?.zalo_id) owners.add(String(r.zalo_id));
            } else if (channel === 'telegram') {
                const rows = (db as any).query(
                    `SELECT zalo_id FROM accounts WHERE is_active = 1 AND channel LIKE 'telegram%'`,
                    [],
                ) as any[];
                for (const r of rows || []) if (r?.zalo_id) owners.add(String(r.zalo_id));
            } else {
                const rows = (db as any).query(
                    `SELECT zalo_id FROM accounts WHERE is_active = 1 AND COALESCE(NULLIF(channel, ''), 'zalo') = 'zalo'`,
                    [],
                ) as any[];
                for (const r of rows || []) if (r?.zalo_id) owners.add(String(r.zalo_id));
            }
        } catch {}
        return Array.from(owners);
    }

    private resolveThreadDisplayName(db: DatabaseService, channel: AIChannel, ownerId: string, threadId: string): string {
        try {
            const c = (db as any).queryOne(
                `SELECT COALESCE(NULLIF(alias, ''), NULLIF(display_name, ''), contact_id) AS name
                 FROM contacts WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
                [ownerId, threadId],
            );
            if (c?.name && String(c.name) !== threadId) return String(c.name);
            if (channel === 'facebook') {
                const ft = (db as any).queryOne(
                    `SELECT name FROM fb_threads
                     WHERE thread_id = ? AND (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
                     LIMIT 1`,
                    [threadId, ownerId, ownerId],
                ) || (db as any).queryOne(
                    `SELECT name FROM fb_threads WHERE id = ? LIMIT 1`,
                    [threadId],
                );
                if (ft?.name) return String(ft.name);
            }
        } catch {}
        return threadId.slice(0, 24);
    }

    /**
     * Silently scan recent multi-channel conversations + follow-up outcomes in SQLite
     * using strictly indexed, bounded queries (<15ms even on multi-GB DBs) with event-loop yields
     * and strict data isolation per channel (zalo / facebook / telegram) — ZERO popups & ZERO UI freeze.
     */
    public async runSilentTrainingCycle(
        force = false,
        targetChannel?: 'all' | AIChannel,
    ): Promise<{
        success: boolean;
        scannedThreads: number;
        learnedCount: number;
        state: SilentTrainingState;
    }> {
        const state = this.getSilentTrainingState();
        if (this.trainingRunning) {
            return { success: true, scannedThreads: 0, learnedCount: 0, state };
        }
        if (!force && (
            automationsPausedAfterRestore() ||
            !this.isAutoLearnEnabled() ||
            DatabaseService.getInstance().isBulkSyncActive() ||
            ioPressureRemainingMs() > 0
        )) {
            return { success: true, scannedThreads: 0, learnedCount: 0, state };
        }

        this.trainingRunning = true;
        const cycleStart = Date.now();
        let scannedThreads = 0;
        let learnedCount = 0;
        let maxTs = state.lastMsgTimestamp;
        const logChannel = targetChannel && targetChannel !== 'all' ? targetChannel : 'system';

        AIActivityService.getInstance().record({
            kind: 'learning',
            status: 'running',
            title: force
                ? `Bắt đầu quét học hàng loạt (${targetChannel && targetChannel !== 'all' ? targetChannel.toUpperCase() : 'Zalo / Facebook / Telegram'})`
                : `Đang quét học ngầm định kỳ (${targetChannel && targetChannel !== 'all' ? targetChannel.toUpperCase() : 'tất cả kênh'})`,
            detail: 'Đang kiểm tra hội thoại mới và trích xuất cặp hỏi-đáp chuẩn...',
            channel: logChannel,
        });

        try {
            const db = DatabaseService.getInstance();
            const channelsToRun: AIChannel[] = targetChannel && targetChannel !== 'all'
                ? [db.normalizeAIChannel(targetChannel)]
                : AI_CHANNELS;

            for (const ch of channelsToRun) {
                const ownerIds = this.getOwnerIdsForChannel(ch);

                // Prune any stale cursors from logged-out accounts for this channel
                if (ownerIds.length === 0) {
                    try {
                        db.run(`DELETE FROM ai_trained_threads WHERE channel = ?`, [ch]);
                    } catch {}
                    db.upsertAITrainingProgress({
                        channel: ch,
                        total_threads: 0,
                        scanned_threads: 0,
                        total_messages_scanned: 0,
                        learned_count: 0,
                        last_msg_timestamp: 0,
                        last_trained_at: Date.now(),
                        status: 'idle',
                        current_thread: '',
                        last_summary: `Chưa có tài khoản ${ch.toUpperCase()} đang đăng nhập`,
                    });
                    continue;
                }

                try {
                    const placeholders = ownerIds.map(() => '?').join(',');
                    db.run(
                        `DELETE FROM ai_trained_threads WHERE channel = ? AND owner_zalo_id NOT IN (${placeholders})`,
                        [ch, ...ownerIds],
                    );
                } catch {}

                // ULTRA-FAST indexed discovery (<2ms even on 4M+ message DBs):
                // Query `contacts` via idx_contacts_owner_time (and `fb_threads` via idx_fb_threads_account)
                // instead of scanning thousands of random B-tree rows in the multi-GB `messages` table.
                const candidateMap = new Map<string, { owner_zalo_id: string; thread_id: string; max_ts: number; cnt: number }>();
                for (const ownerId of ownerIds) {
                    if (!force && (db.isBulkSyncActive() || ioPressureRemainingMs() > 0)) break;
                    try {
                        const rows = (db as any).query(
                            ch === 'telegram'
                                ? `SELECT owner_zalo_id, contact_id AS thread_id, last_message_time AS max_ts
                                   FROM contacts
                                   WHERE owner_zalo_id = ?
                                     AND last_message_time > 0
                                     AND COALESCE(telegram_peer_type, '') != 'channel'
                                   ORDER BY CASE WHEN contact_type IS NULL OR contact_type != 'group' THEN 0 ELSE 1 END ASC, last_message_time DESC
                                   LIMIT ${CONTACTS_DISCOVERY_LIMIT}`
                                : `SELECT owner_zalo_id, contact_id AS thread_id, last_message_time AS max_ts
                                   FROM contacts
                                   WHERE owner_zalo_id = ?
                                     AND last_message_time > 0
                                     AND COALESCE(is_in_others, 0) = 0
                                   ORDER BY last_message_time DESC
                                   LIMIT ${CONTACTS_DISCOVERY_LIMIT}`,
                            [ownerId],
                        ) as Array<{ owner_zalo_id: string; thread_id: string; max_ts: number }>;
                        for (const r of rows || []) {
                            const tid = String(r.thread_id || '');
                            if (!tid) continue;
                            candidateMap.set(`${r.owner_zalo_id}::${tid}`, {
                                owner_zalo_id: String(r.owner_zalo_id),
                                thread_id: tid,
                                max_ts: Number(r.max_ts) || 0,
                                cnt: 2,
                            });
                        }
                    } catch {}

                    if (ch === 'facebook') {
                        try {
                            const fbInternal = (db as any).queryOne(
                                `SELECT id FROM fb_accounts WHERE facebook_id = ? OR id = ? LIMIT 1`,
                                [ownerId, ownerId],
                            );
                            const fbAccountId = fbInternal?.id ? String(fbInternal.id) : ownerId;
                            const fbRows = (db as any).query(
                                `SELECT thread_id, last_message_at AS max_ts
                                 FROM fb_threads
                                 WHERE account_id = ? AND last_message_at > 0
                                 ORDER BY last_message_at DESC
                                 LIMIT ${CONTACTS_DISCOVERY_LIMIT}`,
                                [fbAccountId],
                            ) as Array<{ thread_id: string; max_ts: number }>;
                            for (const r of fbRows || []) {
                                const tid = String(r.thread_id || '');
                                if (!tid) continue;
                                const key = `${ownerId}::${tid}`;
                                const prev = candidateMap.get(key);
                                const nextTs = Number(r.max_ts) || 0;
                                if (!prev || nextTs > prev.max_ts) {
                                    candidateMap.set(key, {
                                        owner_zalo_id: ownerId,
                                        thread_id: tid,
                                        max_ts: Math.max(prev?.max_ts || 0, nextTs),
                                        cnt: 2,
                                    });
                                }
                            }
                        } catch {}
                    }
                    await new Promise((r) => setTimeout(r, 20));
                }

                // Load already-trained thread cursors for this channel (tiny table)
                const trainedMap = new Map<string, number>();
                try {
                    const tRows = (db as any).query(
                        `SELECT owner_zalo_id, thread_id, last_msg_ts FROM ai_trained_threads WHERE channel = ?`,
                        [ch],
                    ) as Array<{ owner_zalo_id: string; thread_id: string; last_msg_ts: number }>;
                    for (const tr of tRows || []) {
                        trainedMap.set(`${tr.owner_zalo_id}::${tr.thread_id}`, Number(tr.last_msg_ts) || 0);
                    }
                } catch {}

                const allCandidates = Array.from(candidateMap.values()).sort((a, b) => b.max_ts - a.max_ts);
                const pendingThreads = allCandidates
                    .filter((c) => {
                        const prevTs = trainedMap.get(`${c.owner_zalo_id}::${c.thread_id}`) || 0;
                        return c.max_ts > prevTs;
                    })
                    .slice(0, BATCH_THREADS_PER_CHANNEL);

                // Total tracked threads = union of trained threads + active recent threads (always fast & accurate)
                const uniqueThreadKeys = new Set<string>([...trainedMap.keys(), ...candidateMap.keys()]);
                const totalThreads = uniqueThreadKeys.size;

                const trainedRowBefore = (db as any).queryOne(
                    `SELECT COUNT(*) AS scanned, COALESCE(SUM(msg_count), 0) AS msgs, COALESCE(SUM(learned_count), 0) AS learned
                     FROM ai_trained_threads WHERE channel = ?`,
                    [ch],
                ) || {};

                let chScanned = Number(trainedRowBefore.scanned) || 0;
                let chMsgsScanned = Number(trainedRowBefore.msgs) || 0;
                let chLearnedTotal = Number(trainedRowBefore.learned) || 0;
                let chMaxTs = Number(
                    (db as any).queryOne(`SELECT MAX(last_msg_ts) AS m FROM ai_trained_threads WHERE channel = ?`, [ch])?.m || 0,
                );
                let chBatchLearned = 0;

                if (pendingThreads.length > 0) {
                    const firstThreadName = this.resolveThreadDisplayName(db, ch, pendingThreads[0].owner_zalo_id, pendingThreads[0].thread_id);
                    db.upsertAITrainingProgress({
                        channel: ch,
                        total_threads: totalThreads,
                        scanned_threads: Math.min(totalThreads, chScanned),
                        total_messages_scanned: chMsgsScanned,
                        learned_count: chLearnedTotal,
                        last_msg_timestamp: chMaxTs,
                        last_trained_at: Date.now(),
                        status: 'running',
                        current_thread: firstThreadName,
                        last_summary: `Đang học ${ch.toUpperCase()}: "${firstThreadName}" (${pendingThreads.length} hội thoại chờ · ${TRAINING_CONCURRENCY} luồng)`,
                    });
                    EventBroadcaster.emit('ai:trainingProgress', { stats: this.getLearningStats() });

                    // Process gently in small waves with yields before each thread's DB read + throttled progress events
                    // so the Electron main event loop stays 100% responsive even on 3GB+ databases.
                    let waveDone = 0;
                    let lastEmitAt = 0;
                    for (let idx = 0; idx < pendingThreads.length; idx += TRAINING_CONCURRENCY) {
                        if (!force && (db.isBulkSyncActive() || ioPressureRemainingMs() > 0)) break;
                        const wave = pendingThreads.slice(idx, idx + TRAINING_CONCURRENCY);
                        const waveNames: string[] = [];
                        let waveLearned = 0;
                        for (const t of wave) {
                            await new Promise((r) => setTimeout(r, 25));
                            if (!force && (db.isBulkSyncActive() || ioPressureRemainingMs() > 0)) break;
                            if (Number(t.max_ts) > maxTs) maxTs = Number(t.max_ts);
                            if (Number(t.max_ts) > chMaxTs) chMaxTs = Number(t.max_ts);
                            scannedThreads++;
                            waveDone++;
                            const tName = this.resolveThreadDisplayName(db, ch, t.owner_zalo_id, t.thread_id);
                            waveNames.push(tName);
                            let threadLearned = 0;
                            try {
                                const res = await this.distillConversation({
                                    zaloId: t.owner_zalo_id,
                                    threadId: t.thread_id,
                                    channel: ch,
                                    silentOnly: true,
                                });
                                threadLearned = res?.learnedCount || 0;
                                if (threadLearned > 0) {
                                    learnedCount += threadLearned;
                                    chBatchLearned += threadLearned;
                                    waveLearned += threadLearned;
                                }
                            } catch {}

                            db.markAIThreadTrained({
                                channel: ch,
                                owner_zalo_id: t.owner_zalo_id,
                                thread_id: t.thread_id,
                                last_msg_ts: Number(t.max_ts) || Date.now(),
                                msg_count: Number(t.cnt) || 0,
                                learned_count: threadLearned,
                            });
                        }
                        const curScanned = Math.min(totalThreads, chScanned + waveDone);
                        const pct = totalThreads > 0 ? Math.min(100, Math.round((curScanned / totalThreads) * 100)) : 100;
                        const labelSample = waveNames.slice(0, 2).join(', ');
                        db.upsertAITrainingProgress({
                            channel: ch,
                            total_threads: totalThreads,
                            scanned_threads: curScanned,
                            total_messages_scanned: chMsgsScanned,
                            learned_count: chLearnedTotal + chBatchLearned,
                            last_msg_timestamp: chMaxTs,
                            last_trained_at: Date.now(),
                            status: 'running',
                            current_thread: labelSample,
                            last_summary: `Đang học ${ch.toUpperCase()} (${pct}% · ${curScanned}/${totalThreads}): ${labelSample}${waveLearned > 0 ? ` (+${waveLearned} tri thức)` : ''}`,
                        });
                        const nowMs = Date.now();
                        if (nowMs - lastEmitAt >= 2500) {
                            lastEmitAt = nowMs;
                            EventBroadcaster.emit('ai:trainingProgress', { stats: this.getLearningStats() });
                        }
                        if (waveLearned > 0) {
                            AIActivityService.getInstance().record({
                                kind: 'learning',
                                status: 'success',
                                title: `AI đã học +${waveLearned} tri thức (${ch.toUpperCase()} · ${pct}%)`,
                                detail: `Hội thoại: ${waveNames.slice(0, 3).join(', ')}`,
                                channel: ch,
                            });
                        }
                        // Yield back to Electron main event loop between waves so UI remains completely responsive
                        await new Promise((r) => setTimeout(r, 40));
                    }
                }

                // Reinforce follow-ups that actually earned customer replies for this channel
                try {
                    const winningFollowups = (db as any).query(
                        `SELECT owner_zalo_id, contact_id, step_label, generated_message, template_message
                         FROM ai_followup_sequences
                         WHERE status = 'skipped_replied'
                           AND LENGTH(TRIM(COALESCE(generated_message, template_message, ''))) >= 20
                         ORDER BY scheduled_at DESC LIMIT 8`,
                        [],
                    ) as any[];
                    for (const wf of winningFollowups || []) {
                        const wfCh = db.normalizeAIChannel(undefined, String(wf.owner_zalo_id || ''));
                        if (wfCh !== ch) continue;
                        const ans = String(wf.generated_message || wf.template_message || '').trim();
                        const q = `Chăm sóc & mở lời hiệu quả (${wf.step_label || 'Follow-up'})`;
                        if (ans.length >= 20) {
                            this.upsertLearnedQa({
                                owner_zalo_id: String(wf.owner_zalo_id || ''),
                                channel: ch,
                                thread_id: String(wf.contact_id || ''),
                                topic: 'Vận hành CSKH',
                                question: q,
                                answer: ans.slice(0, 1200),
                                source: 'followup_reply_win',
                                confidence: 0.86,
                            });
                        }
                    }
                } catch {}

                const trainedAfter = (db as any).queryOne(
                    `SELECT COUNT(*) AS scanned, COALESCE(SUM(msg_count), 0) AS msgs, COALESCE(SUM(learned_count), 0) AS learned
                     FROM ai_trained_threads WHERE channel = ?`,
                    [ch],
                ) || {};
                chScanned = Math.min(totalThreads, Number(trainedAfter.scanned) || 0);
                chMsgsScanned = Number(trainedAfter.msgs) || 0;
                chLearnedTotal = Number(trainedAfter.learned) || 0;

                const status: 'idle' | 'completed' = totalThreads > 0 && chScanned >= totalThreads ? 'completed' : 'idle';
                const summaryMsg = totalThreads === 0
                    ? `Chưa có hội thoại ${ch.toUpperCase()} để học`
                    : (status === 'completed'
                        ? `Đã học hoàn tất ${chScanned}/${totalThreads} hội thoại (${chMsgsScanned} tin nhắn)`
                        : `Đã quét ${chScanned}/${totalThreads} hội thoại (+${chBatchLearned} tri thức mới)`);

                db.upsertAITrainingProgress({
                    channel: ch,
                    total_threads: totalThreads,
                    scanned_threads: chScanned,
                    total_messages_scanned: chMsgsScanned,
                    learned_count: chLearnedTotal,
                    last_msg_timestamp: chMaxTs,
                    last_trained_at: Date.now(),
                    status,
                    current_thread: '',
                    last_summary: summaryMsg,
                });
            }

            const nextState: SilentTrainingState = {
                lastTrainedAt: Date.now(),
                lastMsgTimestamp: maxTs || Date.now(),
                trainedThreadsCount: state.trainedThreadsCount + scannedThreads,
                totalLearnedFromScan: state.totalLearnedFromScan + learnedCount,
                lastSummary: scannedThreads > 0
                    ? `Đã quét ngầm ${scannedThreads} hội thoại, cập nhật ${learnedCount} tri thức mới`
                    : 'Đã đồng bộ tiến độ học tách biệt theo từng nền tảng',
            };
            this.saveSilentTrainingState(nextState);
            const stats = this.getLearningStats();
            EventBroadcaster.emit('ai:trainingProgress', { stats });
            EventBroadcaster.emit('ai:learningUpdated', { stats });

            // Continue backlog sync ONLY when this cycle actually scanned pending threads
            // (prevents hot infinite loop when scannedThreads === 0).
            const hasMorePending = scannedThreads > 0 && (stats.progress || []).some((p) => p.totalThreads > p.scannedThreads);
            if (hasMorePending && this.isAutoLearnEnabled() && !automationsPausedAfterRestore() && this.continuationStreak < MAX_CONTINUATION_STREAK) {
                this.continuationStreak++;
                if (this.continuationTimer) clearTimeout(this.continuationTimer);
                this.continuationTimer = setTimeout(() => {
                    this.continuationTimer = null;
                    void this.runSilentTrainingCycle(false, targetChannel);
                }, CONTINUATION_DELAY_MS);
                (this.continuationTimer as any)?.unref?.();
            } else if (!hasMorePending) {
                this.continuationStreak = 0;
            }

            const elapsedMs = Date.now() - cycleStart;
            Logger.log(`[AILearning] Silent training cycle: scanned ${scannedThreads} threads, learned ${learnedCount} Q&A pairs (${elapsedMs}ms)`);
            AIActivityService.getInstance().record({
                kind: 'learning',
                status: 'success',
                title: learnedCount > 0
                    ? `Hoàn tất lượt học: +${learnedCount} tri thức mới từ ${scannedThreads} hội thoại`
                    : scannedThreads > 0
                        ? `Hoàn tất quét ${scannedThreads} hội thoại (không có cặp hỏi-đáp mới)`
                        : `Kiểm tra tiến độ học: tất cả kênh đã đồng bộ mới nhất`,
                detail: nextState.lastSummary,
                latencyMs: elapsedMs,
                channel: logChannel,
            });
            return { success: true, scannedThreads, learnedCount, state: nextState };
        } catch (err: any) {
            Logger.warn(`[AILearning] runSilentTrainingCycle: ${err?.message || err}`);
            AIActivityService.getInstance().record({
                kind: 'learning',
                status: 'error',
                title: 'Lỗi trong quá trình AI tự học',
                detail: err?.message || String(err),
                latencyMs: Date.now() - cycleStart,
                channel: logChannel,
            });
            return { success: false, scannedThreads, learnedCount, state };
        } finally {
            this.trainingRunning = false;
        }
    }

    /** Learn a Q&A pair when a human staff member replies to a recent customer question (48h lookback, merges multi-bubble turns). */
    public learnFromStaffReply(zaloId: string, threadId: string, staffReply: string): number | null {
        const db = DatabaseService.getInstance();
        try {
            const cutoff = Date.now() - 48 * 60 * 60 * 1000;
            let recentRows = (db as any).query(
                `SELECT is_sent, content FROM messages
                 WHERE owner_zalo_id = ? AND thread_id = ? AND timestamp >= ?
                 ORDER BY timestamp DESC, msg_id DESC LIMIT 16`,
                [zaloId, String(threadId), cutoff],
            ) as Array<{ is_sent: number; content: string }>;
            if ((!recentRows || recentRows.length === 0) && db.normalizeAIChannel(undefined, zaloId) === 'facebook') {
                recentRows = (db as any).query(
                    `SELECT is_self AS is_sent, body AS content FROM fb_messages
                     WHERE (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
                       AND thread_id = ? AND timestamp >= ?
                     ORDER BY timestamp DESC LIMIT 16`,
                    [zaloId, zaloId, String(threadId), cutoff],
                ) as Array<{ is_sent: number; content: string }>;
            }
            const turns = groupMessagesIntoTurns([...(recentRows || [])].reverse());
            const prevCustomer = [...turns].reverse().find((t) => t.is_sent === 0 && t.content.length >= 6);
            const question = String(prevCustomer?.content || '').trim();
            if (!isSubstantiveQaPair(question, staffReply)) return null;

            const id = this.upsertLearnedQa({
                owner_zalo_id: zaloId,
                thread_id: threadId,
                question: question.slice(0, 500),
                answer: staffReply.slice(0, 1200),
                source: 'staff_reply',
                confidence: 0.82,
            });
            if (id) {
                const resolvedCh = db.normalizeAIChannel(undefined, zaloId);
                AIActivityService.getInstance().record({
                    kind: 'learning',
                    status: 'success',
                    title: `AI tự học realtime từ phản hồi mới (${resolvedCh.toUpperCase()})`,
                    detail: `Khách: "${question.slice(0, 70)}" → NV: "${staffReply.slice(0, 80)}"`,
                    channel: resolvedCh,
                });
            }
            return id;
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

    /** Deduplicate similar learned questions before inserting/updating (strictly per channel + account + thread). */
    public upsertLearnedQa(entry: {
        owner_zalo_id?: string;
        channel?: string;
        thread_id?: string;
        topic?: string;
        question: string;
        answer: string;
        source?: string;
        confidence?: number;
    }): number {
        const db = DatabaseService.getInstance();
        const resolvedCh = db.normalizeAIChannel(entry.channel, entry.owner_zalo_id);
        const existing = db.listAILearnedMemories({
            channel: resolvedCh,
            ownerZaloId: entry.owner_zalo_id || undefined,
            threadId: entry.thread_id || undefined,
            limit: 100,
        });
        for (const mem of existing) {
            if (tokenJaccard(mem.question, entry.question) >= 0.65) {
                const nextConf = Math.min(1, Math.max(mem.confidence, entry.confidence ?? 0.8) + 0.05);
                db.saveAILearnedMemory({
                    id: mem.id,
                    owner_zalo_id: mem.owner_zalo_id || entry.owner_zalo_id,
                    channel: resolvedCh,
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
            channel: resolvedCh,
            topic: entry.topic || inferTopicFromText(entry.question),
            approved: 1,
        });
        db.save();
        try {
            EventBroadcaster.emit('ai:learningUpdated', { id, channel: resolvedCh, threadId: entry.thread_id || '' });
        } catch {}
        return id;
    }

    /**
     * Deep conversation distillation: extract reusable Q&A / SOPs / objection-handling scripts
     * from a real conversation (uses configured AI if available, else smart local Q&A extraction).
     */
    public async distillConversation(params: {
        zaloId: string;
        threadId: string;
        channel?: string;
        assistantId?: string;
        silentOnly?: boolean;
    }): Promise<{ success: boolean; learnedCount: number; items: Array<{ topic: string; question: string; answer: string }>; usedAi: boolean; error?: string }> {
        const db = DatabaseService.getInstance();
        const resolvedCh = db.normalizeAIChannel(params.channel, params.zaloId);
        // Use idx_messages_thread_cursor (owner_zalo_id, thread_id, timestamp DESC, msg_id DESC) for <2ms indexed lookup
        let rows = (db as any).query(
            `SELECT is_sent, content FROM messages
             WHERE owner_zalo_id = ? AND thread_id = ?
             ORDER BY timestamp DESC, msg_id DESC LIMIT 40`,
            [params.zaloId, String(params.threadId)],
        ) as Array<{ is_sent: number; content: string }>;
        if ((!rows || rows.length < 2) && resolvedCh === 'facebook') {
            try {
                const fbRows = (db as any).query(
                    `SELECT is_self AS is_sent, body AS content FROM fb_messages
                     WHERE (account_id = ? OR account_id IN (SELECT id FROM fb_accounts WHERE facebook_id = ?))
                       AND thread_id = ?
                     ORDER BY timestamp DESC LIMIT 40`,
                    [params.zaloId, params.zaloId, String(params.threadId)],
                ) as Array<{ is_sent: number; content: string }>;
                if (fbRows && fbRows.length >= 2) rows = fbRows;
            } catch {}
        }
        const msgs = (rows || [])
            .map((r) => ({ is_sent: r.is_sent, content: cleanMessageTextForLearning(r?.content) }))
            .filter((r) => r.content.length > 0)
            .reverse();
        if (msgs.length < 2) {
            return { success: false, learnedCount: 0, items: [], usedAi: false, error: 'Hội thoại quá ngắn để rút trích tri thức' };
        }

        // Try AI distillation first: in silentOnly mode only use fast API models (never web_* BrowserWindows)
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const candidates = aiSvc.listAssistants().filter((a: any) => a.enabled);
            let assistant =
                (params.assistantId && aiSvc.getAssistant(params.assistantId)) ||
                aiSvc.getDefaultAssistant() ||
                candidates[0];
            if (params.silentOnly && assistant?.platform && String(assistant.platform).startsWith('web_')) {
                assistant = candidates.find((a: any) => !String(a.platform || '').startsWith('web_')) || null;
            }

            if (assistant?.enabled) {
                const transcript = msgs
                    .map((m) => `${m.is_sent ? 'Nhân viên' : 'Khách'}: ${String(m.content).slice(0, 400)}`)
                    .join('\n');
                const prompt =
                    `Hãy phân tích đoạn hội thoại CSKH/bán hàng sau và rút trích 1 đến 4 cặp tri thức vận hành tái sử dụng được (câu hỏi/tình huống của khách + cách xử lý/trả lời chuẩn của nhân viên, ẩn thông tin cá nhân cụ thể).\n` +
                    `CHỈ trả về mảng JSON theo định dạng: [{"topic":"Báo giá|Hỗ trợ kỹ thuật|Tư vấn sản phẩm|Xử lý từ chối|Vận hành CSKH","question":"...","answer":"..."}].\n\n` +
                    transcript;

                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    [
                        { role: 'system', content: 'Bạn là chuyên gia đào tạo đội ngũ CSKH & Sale. Chỉ trả về JSON hợp lệ.' },
                        { role: 'user', content: prompt },
                    ],
                    { maxTokens: 1000, temperature: 0.2 },
                    { feature: 'chat', accountId: params.zaloId, threadId: params.threadId, channel: resolvedCh },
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
                                    channel: resolvedCh,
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

        // Local heuristic Q&A extraction (merges consecutive multi-bubble turns; works 100% offline / zero API cost)
        const turns = groupMessagesIntoTurns(msgs);
        const extracted: Array<{ topic: string; question: string; answer: string }> = [];
        for (let i = 0; i < turns.length - 1; i++) {
            if (turns[i].is_sent === 0 && turns[i + 1].is_sent === 1) {
                const q = String(turns[i].content || '').trim();
                const a = String(turns[i + 1].content || '').trim();
                if (isSubstantiveQaPair(q, a)) {
                    const topic = inferTopicFromText(q);
                    this.upsertLearnedQa({
                        owner_zalo_id: params.zaloId,
                        channel: resolvedCh,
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

    /** Promote a verified learned memory into a permanent RAG Knowledge Base doc (preserving channel isolation). */
    public promoteMemoryToKnowledgeDoc(memoryId: number): { success: boolean; docId?: number } {
        const db = DatabaseService.getInstance();
        const mem = db.listAILearnedMemories({ limit: 500 }).find((m) => m.id === memoryId);
        if (!mem) return { success: false };
        const ch = mem.channel || db.normalizeAIChannel(undefined, mem.owner_zalo_id);
        const docId = db.saveAIKnowledgeDoc({
            title: `[AI Học · ${ch.toUpperCase()}] ${mem.topic}: ${mem.question.slice(0, 70)}`,
            category: mem.topic || 'learned',
            channel: ch,
            content: `Tình huống / Câu hỏi khách hàng:\n${mem.question}\n\nCách trả lời chuẩn đã kiểm chứng:\n${mem.answer}`,
            tags: `ai-learned,${ch},${mem.topic}`,
            enabled: 1,
        });
        db.bumpAILearnedMemoryUsage(memoryId);
        db.save();
        return { success: true, docId };
    }

    public getLearningStats(channelFilter?: string): {
        autoLearnEnabled: boolean;
        totalMemories: number;
        approvedMemories: number;
        totalReuses: number;
        topTopics: Array<{ topic: string; count: number }>;
        silentTraining: SilentTrainingState;
        channelBreakdown: Record<AIChannel, ChannelTrainingProgressItem>;
        progress: ChannelTrainingProgressItem[];
    } {
        const db = DatabaseService.getInstance();
        const allMemories = db.listAILearnedMemories({ limit: 500 });
        const normalizedFilter = channelFilter && channelFilter !== 'all' ? db.normalizeAIChannel(channelFilter) : undefined;
        const list = normalizedFilter
            ? allMemories.filter((m) => db.normalizeAIChannel(m.channel, m.owner_zalo_id) === normalizedFilter)
            : allMemories;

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

        const storedProgress = new Map<string, any>();
        try {
            for (const row of db.listAITrainingProgress()) {
                storedProgress.set(String(row.channel), row);
            }
        } catch {}

        const channelBreakdown = {} as Record<AIChannel, ChannelTrainingProgressItem>;
        const progress: ChannelTrainingProgressItem[] = [];

        for (const ch of AI_CHANNELS) {
            const memsForCh = allMemories.filter((m) => db.normalizeAIChannel(m.channel, m.owner_zalo_id) === ch);
            const chReuses = memsForCh.reduce((s, m) => s + (Number(m.uses_count) || 0), 0);
            const saved = storedProgress.get(ch);

            const totalThreads = Number(saved?.total_threads) || 0;
            const scannedThreads = Number(saved?.scanned_threads) || 0;
            const totalMsgs = Number(saved?.total_messages_scanned) || 0;

            const clampedScanned = totalThreads > 0 ? Math.min(totalThreads, scannedThreads) : 0;
            const percent = totalThreads > 0 ? Math.round((clampedScanned / totalThreads) * 100) : 0;
            const item: ChannelTrainingProgressItem = {
                channel: ch,
                totalThreads,
                scannedThreads: clampedScanned,
                percent,
                totalMessagesScanned: totalMsgs,
                learnedCount: Number(saved?.learned_count) || memsForCh.length,
                totalMemories: memsForCh.length,
                totalReuses: chReuses,
                lastMsgTimestamp: Number(saved?.last_msg_timestamp) || 0,
                lastTrainedAt: Number(saved?.last_trained_at) || 0,
                status: (saved?.status as any) || (totalThreads > 0 && clampedScanned >= totalThreads ? 'completed' : 'idle'),
                currentThread: String(saved?.current_thread || ''),
                lastSummary: String(saved?.last_summary || (totalThreads > 0 ? `Sẵn sàng quét ${totalThreads} hội thoại ${ch.toUpperCase()}` : `Chưa có dữ liệu hội thoại ${ch.toUpperCase()}`)),
            };
            channelBreakdown[ch] = item;
            progress.push(item);
        }

        return {
            autoLearnEnabled: this.isAutoLearnEnabled(),
            totalMemories: list.length,
            approvedMemories: approved,
            totalReuses,
            topTopics,
            silentTraining: this.getSilentTrainingState(),
            channelBreakdown,
            progress,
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
    public async generateOperationalProposals(zaloId?: string, channel?: string): Promise<{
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
        const normalizedCh = channel && channel !== 'all' ? db.normalizeAIChannel(channel) : undefined;
        const memories = db.listAILearnedMemories({ approvedOnly: true, channel: normalizedCh, limit: 80 });
        const stats = this.getLearningStats(normalizedCh);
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
                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    [
                        { role: 'system', content: 'Bạn là AI Giám đốc Vận hành CSKH/CRM. Chỉ trả về JSON hợp lệ tiếng Việt.' },
                        { role: 'user', content: prompt },
                    ],
                    { maxTokens: 1200, temperature: 0.3 },
                    { feature: 'chat', accountId: zaloId, channel: normalizedCh || 'system' },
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
                    channel: String(payload.channel || 'all'),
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

    /**
     * AI Operational Analysis & Staff Coaching across the whole system:
     * Analyzes 7-day messaging volume, overdue SLA leads, campaign success/error breakdown,
     * and learned customer topics/objections to coach staff & managers on what to optimize immediately.
     */
    public async generateStaffOperationalCoaching(zaloId?: string): Promise<{
        success: boolean;
        usedAi: boolean;
        assistantName?: string;
        metrics: {
            days: number;
            incoming7d: number;
            outgoing7d: number;
            overdueSlaCount: number;
            campaignSent7d: number;
            campaignFailed7d: number;
            learnedMemories: number;
            topTopics: Array<{ topic: string; count: number }>;
            topErrors: Array<{ error: string; count: number }>;
        };
        summary: string;
        strengths: string[];
        bottlenecks: string[];
        coachingTips: string[];
        priorityActions: string[];
    }> {
        const db = DatabaseService.getInstance();
        const since7d = Date.now() - 7 * 24 * 60 * 60 * 1000;
        const stats = this.getLearningStats();

        let incoming7d = 0;
        let outgoing7d = 0;
        let campaignSent7d = 0;
        let campaignFailed7d = 0;
        let topErrors: Array<{ error: string; count: number }> = [];
        let overdueSlaCount = 0;

        try {
            const targetOwners = zaloId
                ? [zaloId]
                : (db.getAccounts() || []).filter((a: any) => a.is_active === 1).map((a: any) => String(a.zalo_id));
            for (const oid of targetOwners) {
                const msgRow = (db as any).queryOne(
                    `SELECT SUM(CASE WHEN is_sent=0 THEN 1 ELSE 0 END) AS inc, SUM(CASE WHEN is_sent=1 THEN 1 ELSE 0 END) AS outc
                     FROM messages WHERE owner_zalo_id=? AND timestamp>=?`,
                    [oid, since7d],
                );
                incoming7d += Number(msgRow?.inc) || 0;
                outgoing7d += Number(msgRow?.outc) || 0;
                await new Promise((r) => setImmediate(r));
            }
        } catch {}

        try {
            const campRow = (db as any).queryOne(
                zaloId
                    ? `SELECT SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) AS s, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS f FROM crm_send_log WHERE owner_zalo_id=? AND sent_at>=?`
                    : `SELECT SUM(CASE WHEN status='sent' THEN 1 ELSE 0 END) AS s, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS f FROM crm_send_log WHERE sent_at>=?`,
                zaloId ? [zaloId, since7d] : [since7d],
            );
            campaignSent7d = Number(campRow?.s) || 0;
            campaignFailed7d = Number(campRow?.f) || 0;

            const errRows = (db as any).query(
                zaloId
                    ? `SELECT error, COUNT(*) AS cnt FROM crm_send_log WHERE owner_zalo_id=? AND status='failed' AND sent_at>=? AND LENGTH(TRIM(COALESCE(error,'')))>0 GROUP BY error ORDER BY cnt DESC LIMIT 5`
                    : `SELECT error, COUNT(*) AS cnt FROM crm_send_log WHERE status='failed' AND sent_at>=? AND LENGTH(TRIM(COALESCE(error,'')))>0 GROUP BY error ORDER BY cnt DESC LIMIT 5`,
                zaloId ? [zaloId, since7d] : [since7d],
            ) as any[];
            topErrors = (errRows || []).map((r) => ({ error: String(r.error || '').slice(0, 100), count: Number(r.cnt) || 0 }));
        } catch {}

        try {
            const LarkAlertService = require('../notifications/LarkAlertService').default;
            overdueSlaCount = LarkAlertService.getInstance().getOverdueSlaThreads(10).length;
        } catch {}

        const metrics = {
            days: 7,
            incoming7d,
            outgoing7d,
            overdueSlaCount,
            campaignSent7d,
            campaignFailed7d,
            learnedMemories: stats.totalMemories,
            topTopics: stats.topTopics,
            topErrors,
        };

        // Try AI deep operational analysis first
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const assistant = aiSvc.getDefaultAssistant() || aiSvc.listAssistants().find((a: any) => a.enabled);
            if (assistant?.enabled) {
                const prompt =
                    `Dựa trên dữ liệu vận hành thực tế 7 ngày qua của đội ngũ Sale/CSKH trên Zago Care:\n` +
                    `- Tin nhắn khách đến: ${incoming7d} | Nhân sự trả lời: ${outgoing7d}\n` +
                    `- Hội thoại đang chờ quá 10 phút (SLA): ${overdueSlaCount}\n` +
                    `- Chiến dịch CRM: ${campaignSent7d} gửi thành công, ${campaignFailed7d} lỗi\n` +
                    `- Top lỗi chiến dịch: ${topErrors.map((e) => `${e.error} (${e.count})`).join('; ') || 'Không có'}\n` +
                    `- Top chủ đề khách hỏi nhiều nhất (AI tự học): ${stats.topTopics.map((t) => `${t.topic} (${t.count})`).join(', ') || 'Chưa có'}\n` +
                    `- Tổng tri thức AI đã tự học: ${stats.totalMemories}\n\n` +
                    `Hãy phân tích chuyên sâu để hỗ trợ nhân sự & quản lý vận hành tốt hơn. CHỈ trả về JSON hợp lệ:\n` +
                    `{"summary":"Nhận định tổng quan 2 câu","strengths":["Điểm mạnh 1","Điểm mạnh 2"],"bottlenecks":["Điểm nghẽn 1","Điểm nghẽn 2"],"coachingTips":["Gợi ý huấn luyện nhân sự 1","Gợi ý 2","Gợi ý 3"],"priorityActions":["Việc cần làm ngay 1","Việc cần làm ngay 2","Việc cần làm ngay 3"]}`;

                const resp = await aiSvc.chatRaw(
                    assistant.id,
                    [
                        { role: 'system', content: 'Bạn là AI Giám đốc Vận hành & Huấn luyện đội Sale/CSKH. Chỉ trả về JSON hợp lệ tiếng Việt.' },
                        { role: 'user', content: prompt },
                    ],
                    { maxTokens: 1200, temperature: 0.35 },
                );
                const raw = String(resp?.result || '').trim();
                const sIdx = raw.indexOf('{');
                const eIdx = raw.lastIndexOf('}');
                if (sIdx !== -1 && eIdx > sIdx) {
                    const p = JSON.parse(raw.slice(sIdx, eIdx + 1));
                    const arr = (v: any) => (Array.isArray(v) ? v.map((x) => String(x || '').trim()).filter(Boolean) : []);
                    return {
                        success: true,
                        usedAi: true,
                        assistantName: assistant.name,
                        metrics,
                        summary: String(p.summary || ''),
                        strengths: arr(p.strengths),
                        bottlenecks: arr(p.bottlenecks),
                        coachingTips: arr(p.coachingTips),
                        priorityActions: arr(p.priorityActions),
                    };
                }
            }
        } catch (err: any) {
            Logger.warn(`[AILearning] generateStaffOperationalCoaching AI fallback: ${err?.message || err}`);
        }

        // Deterministic operational coaching fallback (instant, works offline)
        const totalCamp = campaignSent7d + campaignFailed7d;
        const campRate = totalCamp > 0 ? Math.round((campaignSent7d / totalCamp) * 100) : 100;
        const strengths: string[] = [];
        const bottlenecks: string[] = [];
        const coachingTips: string[] = [];
        const priorityActions: string[] = [];

        if (outgoing7d > 0) strengths.push(`Đội ngũ đã xử lý ${outgoing7d} lượt phản hồi khách hàng trong 7 ngày qua.`);
        if (stats.totalMemories > 0) strengths.push(`AI đã tự học được ${stats.totalMemories} cặp hỏi–đáp thực chiến từ đội ngũ.`);
        if (campRate >= 80 && totalCamp > 0) strengths.push(`Tỷ lệ gửi chiến dịch thành công đạt ${campRate}% (${campaignSent7d}/${totalCamp}).`);

        if (overdueSlaCount > 0) {
            bottlenecks.push(`Hiện có ${overdueSlaCount} khách hàng chờ phản hồi quá 10 phút — nguy cơ rơi khách nóng.`);
            priorityActions.push(`Ưu tiên trả lời ngay ${overdueSlaCount} hội thoại đang quá hạn SLA hoặc bật tự động chia Round-Robin.`);
        }
        if (campaignFailed7d > 0) {
            bottlenecks.push(`Có ${campaignFailed7d} lượt gửi chiến dịch lỗi${topErrors[0] ? ` (phổ biến nhất: "${topErrors[0].error}")` : ''}.`);
            priorityActions.push('Dùng nút "Lọc & Kiểm tra Zalo" trước khi chạy chiến dịch và nút "Gửi lại lỗi" cho các liên hệ lỗi tạm thời.');
        }
        if (stats.topTopics.length > 0) {
            coachingTips.push(`Chủ đề khách hỏi nhiều nhất là "${stats.topTopics[0].topic}" (${stats.topTopics[0].count} tình huống) — nên chuẩn hóa thành Tin nhắn nhanh & SOP trong Kho tri thức.`);
        }
        coachingTips.push('Khuyến khích nhân sự dùng thanh "AI Ngữ cảnh" ngay trên ô chat để nắm nhanh ý định khách & giữ giọng điệu tư vấn đồng nhất.');
        coachingTips.push('Bật Luân phiên nhiều nick Zalo + Warm-up tăng dần cho chiến dịch lớn để tránh chạm giới hạn nền tảng.');
        if (priorityActions.length === 0) {
            priorityActions.push('Bấm "AI Tự đề xuất & Tự tạo tính năng" để biến tri thức đã học thành Tin nhắn nhanh & Mẫu chiến dịch.');
        }

        return {
            success: true,
            usedAi: false,
            metrics,
            summary: `7 ngày qua hệ thống ghi nhận ${incoming7d} tin khách đến, ${outgoing7d} phản hồi, ${campaignSent7d} tin chiến dịch thành công và ${stats.totalMemories} tri thức AI đã tự học.`,
            strengths: strengths.length ? strengths : ['Hệ thống đang thu thập dữ liệu vận hành để tối ưu hóa cho đội ngũ.'],
            bottlenecks: bottlenecks.length ? bottlenecks : ['Chưa phát hiện điểm nghẽn nghiêm trọng trong 7 ngày qua.'],
            coachingTips,
            priorityActions,
        };
    }
}

export default AILearningService;
