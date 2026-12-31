/**
 * Resilient streaming runner for Zalo Sync v2 (WS cmd 590, same protocol as zca-js `syncMessages`).
 *
 * Why this exists alongside zca-js `api.syncMessages`:
 *   1. zca-js `syncMessages` requests 30 conversations per batch, buffers ALL conversations and ALL
 *      messages in RAM until the entire sync finishes, and only calls `decryptGlobalID` at the end
 *      without retries. On accounts with tens/hundreds of thousands of messages, a single phone
 *      hiccup, 60s pause, CDN glitch, or decryptGlobalID hiccup aborts the entire run and loses 100%
 *      of already-downloaded messages.
 *   2. This runner reuses zca-js's own internal sync/proto/zproto modules, but:
 *      - Uses smaller batches (12 conversations per request) and a generous batchTimeout (3 min).
 *      - Retries transient batch failures and adaptively splits stubborn batches in half (12 → 6 → 3 → 1)
 *        so one huge/corrupt conversation never kills the rest of the sync.
 *      - Resolves noised IDs per batch with cross-batch caching, exponential-backoff retries, and
 *        sub-chunk fallback (50 → 10) instead of failing the whole sync on one bad chunk.
 *      - Streams each completed batch directly to `onBatch` so messages are saved to SQLite
 *        incrementally and freed from RAM immediately. Even if the phone disconnects or the user
 *        cancels midway, every synced batch is already durably saved.
 */
import * as path from 'path';
import type { SyncedConversation, SyncProgress } from 'zca-js';
import Logger from '../../../utils/Logger';
import { V2_DEVICE } from './syncV2Converter';
import { loadZProtoCompat, patchZcaZProtoLoader } from './zprotoCompat';

const UNLIMITED = 2147483647;
const DEFAULT_BATCH_QUERIES = 12;
const GID_DECRYPT_CHUNK = 100;
const GID_DECRYPT_CONCURRENCY = 6;
const GID_DECRYPT_FALLBACK_CHUNK = 20;
const MAX_INFLIGHT_PIPELINE = 2;
const MENTION_ALL_UID = '-1';

interface ZcaSyncInternals {
    runSyncSession: (ctx: any, listener: any, zproto: any, identityKey: any, settings: any) => Promise<{
        chunks: Uint8Array[];
        errors: Array<{ partition: string; code: number }>;
    }>;
    SyncTaskPriority: { High: number; Low: number };
    decodeConversationChunk: (chunk: Uint8Array) => { conversations: any[] };
    decodeMessageChunk: (chunk: Uint8Array) => { partitions: any[] };
    SyncConversationType: { Group: number };
    loadZProto: (ctx: any) => Promise<any>;
}

let cachedInternals: ZcaSyncInternals | null | undefined;

function loadZcaSyncInternals(): ZcaSyncInternals | null {
    if (cachedInternals !== undefined) return cachedInternals;
    try {
        // Ensure zca-js's own zproto loader is also patched with __wbindgen_error_new support
        patchZcaZProtoLoader();
        const zcaEntry = require.resolve('zca-js');
        const cjsDir = path.dirname(zcaEntry);
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const sessionMod = require(path.join(cjsDir, 'sync', 'session.cjs'));
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const protoMod = require(path.join(cjsDir, 'sync', 'proto.cjs'));
        if (
            typeof sessionMod?.runSyncSession === 'function'
            && typeof protoMod?.decodeConversationChunk === 'function'
            && typeof protoMod?.decodeMessageChunk === 'function'
        ) {
            cachedInternals = {
                runSyncSession: sessionMod.runSyncSession,
                SyncTaskPriority: sessionMod.SyncTaskPriority,
                decodeConversationChunk: protoMod.decodeConversationChunk,
                decodeMessageChunk: protoMod.decodeMessageChunk,
                SyncConversationType: protoMod.SyncConversationType,
                loadZProto: loadZProtoCompat,
            };
            return cachedInternals;
        }
    } catch (err: any) {
        Logger.warn(`[MobileSync] Không tải được sync internals của zca-js (${err?.message || err}) — dùng syncMessages mặc định`);
    }
    cachedInternals = null;
    return null;
}

export function isStreamingSyncV2Supported(api: any): boolean {
    return !!loadZcaSyncInternals()
        && typeof api?.getContext === 'function'
        && typeof api?.decryptGlobalID === 'function'
        && !!api?.listener;
}

function isListenerDisconnectedError(err: any): boolean {
    const text = String(err?.message || err || '');
    return /Listener is not connected|not started|WebSocket is not open|socket closed|ECONNRESET/i.test(text);
}

function isTransientNetworkError(err: any): boolean {
    const text = String(err?.message || err || '');
    return /Failed to download sync data|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|fetch failed|network|timeout/i.test(text);
}

function isFatalSyncError(err: any): boolean {
    const code = Number(err?.code);
    const text = String(err?.message || err || '');
    if (
        code === V2_DEVICE.UserReject
        || code === V2_DEVICE.UserCancel
        || code === V2_DEVICE.LowStorage
        || code === V2_DEVICE.Logout
    ) {
        return true;
    }
    return /rejected on the phone|cancelled on the phone|enough storage|logged out|libzproto|zstd|not compatible|sync worker/i.test(text);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface StreamingSyncV2Options {
    from: number;
    deviceName: string;
    confirmTimeout: number;
    batchTimeout: number;
    batchQueries?: number;
    watermarks?: Map<string, { fromTs: number; toTs: number }>;
    onConversationSynced?: (threadId: string, syncedFromTs: number, syncedToTs: number) => void;
    getLatestApi?: () => any;
    onReconnecting?: (message: string) => void;
    onStatusText?: (stage: 'downloading' | 'decrypting' | 'importing', message: string) => void;
    shouldAbort: () => boolean;
    onProgress?: (progress: SyncProgress) => void;
    onBatch: (
        conversations: SyncedConversation[],
        errors: Array<{ partition: string; code: number }>,
        onConversationDone?: () => void,
    ) => Promise<void>;
    log?: (message: string) => void;
}

export interface StreamingSyncV2Summary {
    totalConversations: number;
    completedConversations: number;
    failedPartitions: Array<{ partition: string; code: number }>;
    aborted: boolean;
}

export async function runStreamingSyncV2(api: any, opts: StreamingSyncV2Options): Promise<StreamingSyncV2Summary> {
    const internals = loadZcaSyncInternals();
    if (!internals) throw new Error('Streaming sync v2 is not available');

    const {
        runSyncSession,
        SyncTaskPriority,
        decodeConversationChunk,
        decodeMessageChunk,
        SyncConversationType,
        loadZProto,
    } = internals;

    let currentApi = api;
    let ctx = currentApi.getContext();
    const zproto = await loadZProto(ctx);
    const identityKey = zproto.generateKeyPair();
    let sessionIndex = 0;

    const waitForReadyApi = async (maxWaitMs = 45_000): Promise<any> => {
        const deadline = Date.now() + maxWaitMs;
        while (Date.now() < deadline) {
            if (opts.shouldAbort()) return null;
            const latest = opts.getLatestApi?.() || currentApi;
            const listener = latest?.listener;
            // zca-js listener sets ws = null when disconnected, so ws MUST exist and be OPEN (readyState === 1).
            const ws = listener?.ws || listener?._ws;
            const isReady = Boolean(listener && ws && ws.readyState === 1);
            if (isReady && typeof latest?.getContext === 'function') {
                currentApi = latest;
                ctx = currentApi.getContext();
                return currentApi;
            }
            await sleep(1000);
        }
        return null;
    };

    const runSession = async (request: { type: 'conversation' | 'message'; priority: number; queries: any[] }) => {
        let lastErr: any = null;
        for (let reconnectTry = 0; reconnectTry < 5; reconnectTry++) {
            if (opts.shouldAbort()) throw new Error('Sync aborted');
            const latest = opts.getLatestApi?.();
            if (latest && latest !== currentApi && latest.listener) {
                currentApi = latest;
                ctx = currentApi.getContext();
            }
            try {
                return await runSyncSession(ctx, currentApi.listener, zproto, identityKey, {
                    ...request,
                    index: sessionIndex++,
                    deviceName: opts.deviceName,
                    confirmTimeout: opts.confirmTimeout,
                    batchTimeout: opts.batchTimeout,
                    onDeviceStatus: (status: number) => opts.onProgress?.({ type: 'device_status', status }),
                });
            } catch (err: any) {
                lastErr = err;
                const isDisconnect = isListenerDisconnectedError(err);
                const isTransientNet = isTransientNetworkError(err);
                if (opts.shouldAbort() || isFatalSyncError(err) || (!isDisconnect && !isTransientNet) || reconnectTry >= 4) {
                    throw err;
                }
                if (isDisconnect) {
                    opts.log?.(`Kết nối Zalo tạm gián đoạn (${err?.message || err}) — đang tự chờ kết nối lại để tiếp tục đồng bộ (${reconnectTry + 1}/4)...`);
                    opts.onReconnecting?.('Kết nối Zalo tạm gián đoạn — đang tự động chờ kết nối lại để tiếp tục đồng bộ...');
                    const recovered = await waitForReadyApi(45_000);
                    if (!recovered) throw err;
                    await sleep(1500);
                } else {
                    const waitMs = Math.min(6000, 2000 * (reconnectTry + 1));
                    opts.log?.(`Lỗi mạng tạm thời (${err?.message || err}) — thử lại sau ${waitMs}ms (${reconnectTry + 1}/4)...`);
                    await sleep(waitMs);
                }
            }
        }
        throw lastErr;
    };

    const partitionOf = (conversation: any) =>
        `${conversation.convType == SyncConversationType.Group ? 'group' : 'oneone'}/${conversation.convId}`;

    // Cross-batch cache of noisedId → real thread/user ID
    const idCache = new Map<string, string>();

    const decryptChunkWithRetry = async (chunk: string[], maxAttempts = 4): Promise<boolean> => {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (opts.shouldAbort()) return false;
            try {
                const res = await currentApi.decryptGlobalID(chunk);
                const ids = res?.data ?? {};
                for (const [noisedId, realId] of Object.entries(ids)) {
                    if (realId) idCache.set(noisedId, String(realId));
                }
                return true;
            } catch (err: any) {
                const waitMs = Math.min(8000, 1000 * Math.pow(2, attempt));
                opts.log?.(`decryptGlobalID lỗi (${chunk.length} ID, lần ${attempt + 1}/${maxAttempts}): ${err?.message || err}`);
                if (attempt < maxAttempts - 1) await sleep(waitMs);
            }
        }
        return false;
    };

    const resolveIds = async (noisedIds: Iterable<string>): Promise<void> => {
        const missing: string[] = [];
        for (const id of noisedIds) {
            if (id && id !== MENTION_ALL_UID && !idCache.has(id)) missing.push(id);
        }
        if (missing.length === 0) return;

        const chunks: string[][] = [];
        for (let i = 0; i < missing.length; i += GID_DECRYPT_CHUNK) {
            chunks.push(missing.slice(i, i + GID_DECRYPT_CHUNK));
        }

        // Run up to GID_DECRYPT_CONCURRENCY decryptGlobalID calls in parallel (4x faster on busy groups)
        let cursor = 0;
        const worker = async () => {
            while (cursor < chunks.length) {
                if (opts.shouldAbort()) return;
                const chunk = chunks[cursor++];
                const ok = await decryptChunkWithRetry(chunk, 4);
                if (!ok && chunk.length > GID_DECRYPT_FALLBACK_CHUNK) {
                    for (let j = 0; j < chunk.length; j += GID_DECRYPT_FALLBACK_CHUNK) {
                        if (opts.shouldAbort()) return;
                        await decryptChunkWithRetry(chunk.slice(j, j + GID_DECRYPT_FALLBACK_CHUNK), 2);
                    }
                }
            }
        };
        const workers = Array.from({ length: Math.min(GID_DECRYPT_CONCURRENCY, chunks.length) }, () => worker());
        await Promise.all(workers);
    };

    const resolveMeta = (meta: any) => {
        if (!meta) return meta;
        return {
            ...meta,
            mentions: Array.isArray(meta.mentions)
                ? meta.mentions.map((m: any) => ({ ...m, uid: idCache.get(m.uid) ?? m.uid }))
                : [],
            quote: meta.quote
                ? { ...meta.quote, ownerId: idCache.get(meta.quote.ownerId) ?? meta.quote.ownerId }
                : meta.quote,
        };
    };

    // ─── Step 1: Fetch conversation list (retry transient errors up to 3 attempts) ──
    const failedPartitions: Array<{ partition: string; code: number }> = [];
    let conversationResult: { chunks: Uint8Array[]; errors: Array<{ partition: string; code: number }> } | null = null;
    let convLastErr: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (opts.shouldAbort()) {
            return { totalConversations: 0, completedConversations: 0, failedPartitions, aborted: true };
        }
        try {
            conversationResult = await runSession({
                type: 'conversation',
                priority: SyncTaskPriority.High,
                queries: [{ partition: '', from: opts.from, to: Number.MAX_SAFE_INTEGER, limit: UNLIMITED }],
            });
            break;
        } catch (err: any) {
            convLastErr = err;
            if (opts.shouldAbort() || isFatalSyncError(err) || attempt === 2) throw err;
            const waitMs = attempt === 0 ? 3000 : 5000;
            opts.log?.(`Lấy danh sách hội thoại lỗi (lần ${attempt + 1}/3): ${err?.message || err} — thử lại sau ${waitMs}ms`);
            await sleep(waitMs);
        }
    }
    if (!conversationResult) throw convLastErr || new Error('Không lấy được danh sách hội thoại đồng bộ');
    if (opts.shouldAbort()) {
        return { totalConversations: 0, completedConversations: 0, failedPartitions, aborted: true };
    }
    failedPartitions.push(...(conversationResult.errors || []));

    const protoConversations = new Map<string, any>();
    for (const chunk of conversationResult.chunks || []) {
        for (const conversation of decodeConversationChunk(chunk).conversations || []) {
            if (opts.from > 0 && Number(conversation.lastTs || 0) > 0 && Number(conversation.lastTs) < opts.from) {
                continue;
            }
            protoConversations.set(partitionOf(conversation), conversation);
        }
    }

    // Newest conversations first so recent chats populate immediately
    const orderedEntries = [...protoConversations.entries()].sort((a, b) => Number(b[1].lastTs || 0) - Number(a[1].lastTs || 0));
    const totalConversations = orderedEntries.length;
    opts.onProgress?.({ type: 'conversations', total: totalConversations });

    if (totalConversations === 0) {
        return { totalConversations: 0, completedConversations: 0, failedPartitions, aborted: false };
    }

    // ─── Step 2: Apply lossless per-conversation watermarks & stream with AIMD adaptive batches ──
    const effectiveFrom = opts.from || 0;
    let completedConversations = 0;
    let totalMessagesDownloaded = 0;
    const narrowedFromByPartition = new Map<string, number>();
    let entriesToFetch: Array<[string, any]> = orderedEntries;

    if (opts.watermarks && opts.watermarks.size > 0) {
        opts.onStatusText?.('decrypting', `Đang đối chiếu tiến độ đã đồng bộ (${totalConversations} hội thoại)...`);
        await resolveIds(orderedEntries.map(([, c]) => c.convId).filter(Boolean));
        if (opts.shouldAbort()) {
            return { totalConversations, completedConversations: 0, failedPartitions, aborted: true };
        }
        const filtered: Array<[string, any]> = [];
        let skippedUpToDate = 0;
        let narrowedCount = 0;
        for (const entry of orderedEntries) {
            const [partition, conv] = entry;
            const realId = idCache.get(conv.convId);
            const wm = realId ? opts.watermarks.get(realId) : undefined;
            const convLastTs = Number(conv.lastTs || 0);
            if (wm && wm.fromTs <= effectiveFrom && convLastTs > 0 && wm.toTs >= convLastTs) {
                skippedUpToDate++;
                continue;
            }
            if (wm && wm.fromTs <= effectiveFrom && wm.toTs > effectiveFrom && wm.toTs < convLastTs) {
                narrowedFromByPartition.set(partition, Math.max(effectiveFrom, wm.toTs - 60_000));
                narrowedCount++;
            }
            filtered.push(entry);
        }
        entriesToFetch = filtered;
        completedConversations += skippedUpToDate;
        if (skippedUpToDate > 0 || narrowedCount > 0) {
            opts.log?.(`Tăng tốc watermark: bỏ qua ${skippedUpToDate} hội thoại đã đủ tin, tải bổ sung phần mới cho ${narrowedCount} hội thoại`);
            opts.onProgress?.({
                type: 'messages',
                conversations: completedConversations,
                totalConversations,
                messages: 0,
            });
        }
        if (entriesToFetch.length === 0) {
            return { totalConversations, completedConversations, failedPartitions, aborted: false };
        }
    }

    // Bounded FIFO pipeline so the phone keeps streaming batch N+1 while PC runs decryptGlobalID + SQLite writes for batch N
    let persistTail: Promise<void> = Promise.resolve();
    const inflightQueue: Array<Promise<void>> = [];
    let pipelineError: any = null;

    const enqueueDecodeAndPersist = (
        entries: Array<[string, any]>,
        chunks: Uint8Array[],
        batchErrors: Array<{ partition: string; code: number }>,
    ): Promise<void> => {
        const job = (async () => {
            if (opts.shouldAbort() || pipelineError) return;
            const protoMessages = new Map<string, Map<string, any>>();
            for (const chunk of chunks) {
                for (const partition of decodeMessageChunk(chunk).partitions || []) {
                    let messages = protoMessages.get(partition.id);
                    if (!messages) protoMessages.set(partition.id, (messages = new Map()));
                    for (const message of partition.messages || []) {
                        const key = message.globalId != '0' ? message.globalId : `c${message.clientId}`;
                        if (!messages.has(key)) totalMessagesDownloaded++;
                        messages.set(key, message);
                    }
                }
            }

            // Collect noised IDs for this batch only and resolve them concurrently while phone sends the next batch
            const neededIds = new Set<string>();
            for (const [, conversation] of entries) {
                if (conversation.convId) neededIds.add(conversation.convId);
            }
            for (const messages of protoMessages.values()) {
                for (const message of messages.values()) {
                    if (message.senderId) neededIds.add(message.senderId);
                    if (message.meta?.quote?.ownerId) neededIds.add(message.meta.quote.ownerId);
                    for (const mention of message.meta?.mentions ?? []) {
                        if (mention?.uid && mention.uid !== MENTION_ALL_UID) neededIds.add(mention.uid);
                    }
                }
            }
            if (neededIds.size > 0) {
                opts.onStatusText?.('decrypting', `Đang giải mã & đối chiếu ID (${neededIds.size} ID trong lô hiện tại)...`);
            }
            await resolveIds(neededIds);
            if (opts.shouldAbort() || pipelineError) return;

            const batchConversations: SyncedConversation[] = entries.map(([partition, conversation]) => ({
                threadId: idCache.get(conversation.convId) ?? null,
                type: (conversation.convType == SyncConversationType.Group ? 1 : 0) as any,
                lastTs: conversation.lastTs,
                lastMsgId: conversation.lastGlobalId,
                lastCliMsgId: conversation.lastClientId,
                respondedByMe: conversation.respondedByMe,
                partition,
                messages: [...(protoMessages.get(partition)?.values() ?? [])]
                    .sort((a, b) => a.timestamp - b.timestamp)
                    .map((message) => ({
                        msgId: message.globalId,
                        cliMsgId: message.clientId,
                        uidFrom: idCache.get(message.senderId) ?? null,
                        ts: message.timestamp,
                        msgType: message.msgType,
                        status: message.msgStatus,
                        content: message.content,
                        meta: resolveMeta(message.meta),
                    })),
            }));

            // Serialize only the SQLite chunked write step while allowing decryptGlobalID + phone fetch to overlap
            const prev = persistTail;
            const writePromise = prev.then(async () => {
                if (opts.shouldAbort() || pipelineError) return;
                let countedInBatch = 0;
                const tickConversation = () => {
                    countedInBatch++;
                    completedConversations++;
                    opts.onProgress?.({
                        type: 'messages',
                        conversations: Math.min(completedConversations, totalConversations),
                        totalConversations,
                        messages: totalMessagesDownloaded,
                    });
                };
                await opts.onBatch(batchConversations, batchErrors, tickConversation);
                if (opts.onConversationSynced) {
                    const failedInBatch = new Set((batchErrors || []).map((e) => e.partition));
                    for (const conv of batchConversations) {
                        if (conv.threadId && !failedInBatch.has(conv.partition)) {
                            opts.onConversationSynced(conv.threadId, effectiveFrom, Number(conv.lastTs || 0));
                        }
                    }
                }
                const remaining = entries.length - countedInBatch;
                if (remaining > 0) {
                    completedConversations += remaining;
                }
                opts.onProgress?.({
                    type: 'messages',
                    conversations: Math.min(completedConversations, totalConversations),
                    totalConversations,
                    messages: totalMessagesDownloaded,
                });
            });
            persistTail = writePromise.catch((err) => {
                if (!pipelineError) pipelineError = err;
            });
            await writePromise;
        })().catch((err) => {
            if (!pipelineError) pipelineError = err;
        });

        inflightQueue.push(job);
        if (inflightQueue.length >= MAX_INFLIGHT_PIPELINE) {
            const oldest = inflightQueue.shift()!;
            return oldest;
        }
        return Promise.resolve();
    };

    const processBatchEntries = async (entries: Array<[string, any]>): Promise<boolean> => {
        if (entries.length === 0 || opts.shouldAbort() || pipelineError) return true;

        const queries = entries.map(([partition, conversation]) => ({
            partition,
            from: narrowedFromByPartition.get(partition) ?? effectiveFrom,
            to: conversation.lastTs,
            limit: UNLIMITED,
        }));

        let messageResult: { chunks: Uint8Array[]; errors: Array<{ partition: string; code: number }> } | null = null;
        let lastErr: any = null;
        let clean = true;
        const maxAttempts = 3;

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            if (opts.shouldAbort() || pipelineError) return false;
            try {
                messageResult = await runSession({
                    type: 'message',
                    priority: SyncTaskPriority.Low,
                    queries,
                });
                break;
            } catch (err: any) {
                clean = false;
                lastErr = err;
                if (opts.shouldAbort()) return false;
                if (isFatalSyncError(err)) throw err;
                const isBusy = Number(err?.code) === V2_DEVICE.Busy || /busy syncing/i.test(String(err?.message || ''));
                const waitMs = isBusy ? 5000 : 3000;
                opts.log?.(`lô ${entries.length} hội thoại lỗi (lần ${attempt + 1}/${maxAttempts}): ${err?.message || err} — chờ ${waitMs}ms`);
                if (attempt < maxAttempts - 1) await sleep(waitMs);
            }
        }

        // If batch failed even after retry: adaptively split in half so heavy/broken conversations are isolated
        if (!messageResult) {
            if (entries.length > 1) {
                const mid = Math.ceil(entries.length / 2);
                opts.log?.(`tách nhỏ lô ${entries.length} hội thoại → ${mid} + ${entries.length - mid} để đồng bộ ổn định hơn`);
                await processBatchEntries(entries.slice(0, mid));
                await processBatchEntries(entries.slice(mid));
                return false;
            }
            const [failedPartition] = entries[0];
            opts.log?.(`bỏ qua hội thoại lỗi ${failedPartition}: ${lastErr?.message || lastErr}`);
            failedPartitions.push({ partition: failedPartition, code: Number(lastErr?.code) || -1 });
            completedConversations += 1;
            opts.onProgress?.({
                type: 'messages',
                conversations: completedConversations,
                totalConversations,
                messages: totalMessagesDownloaded,
            });
            return false;
        }

        const batchErrors = messageResult.errors || [];
        if (batchErrors.length > 0) clean = false;
        failedPartitions.push(...batchErrors);

        // Hand off decode + decryptGlobalID + SQLite write to bounded async pipeline so phone fetch starts batch N+1 immediately
        await enqueueDecodeAndPersist(entries, messageResult.chunks || [], batchErrors);
        return clean;
    };

    // AIMD adaptive batch sizing: fast first batch (4) for instant UI feedback, then 12 → 18 → 24 → 28 on clean runs,
    // halving back down cleanly if the phone pauses or throws transient errors.
    const maxBatchSize = Math.max(4, Math.min(28, opts.batchQueries ?? 28));
    const minBatchSize = Math.min(6, maxBatchSize);
    let currentBatchSize = Math.min(DEFAULT_BATCH_QUERIES, maxBatchSize);
    let idx = 0;
    let batchNumber = 0;
    let scheduledConversations = completedConversations;

    while (idx < entriesToFetch.length && !opts.shouldAbort() && !pipelineError) {
        const size = batchNumber === 0
            ? Math.min(4, maxBatchSize, entriesToFetch.length - idx)
            : Math.min(currentBatchSize, entriesToFetch.length - idx);
        const batch = entriesToFetch.slice(idx, idx + size);
        idx += batch.length;
        batchNumber++;
        scheduledConversations += batch.length;
        opts.onStatusText?.(
            'downloading',
            `Đang tải từ điện thoại (lô ${batchNumber} · ${batch.length} hội thoại/lượt · ${Math.min(scheduledConversations, totalConversations)}/${totalConversations})...`,
        );
        const clean = await processBatchEntries(batch);
        if (batchNumber > 1) {
            if (clean) {
                currentBatchSize = Math.min(maxBatchSize, currentBatchSize + 6);
            } else {
                currentBatchSize = Math.max(minBatchSize, Math.floor(currentBatchSize / 2));
            }
        }
    }
    await Promise.all(inflightQueue);
    await persistTail;
    if (pipelineError) throw pipelineError;

    return {
        totalConversations,
        completedConversations,
        failedPartitions,
        aborted: opts.shouldAbort(),
    };
}
