/**
 * GotekLeadWebhookService.ts
 *
 * Feature #8 + GoTek Server (`https://gotek.asia`) Dual-Route API Integration with Automatic Failover:
 *  - Route Priority:
 *      1) https://gotek.asia/api/<endpoint>         (Rewrite / Node.js Option 1)
 *      2) https://gotek.asia/wp-json/zago/v1/<ep>   (WordPress Plugin Option 2 — works even without permalink flush)
 *      3) Local SQLite / Direct Local Webhook       (Offline / Fallback — zero downtime)
 *  - Automatically receives leads submitted on https://gotek.asia forms (Elementor / CF7 / WPForms / JSON),
 *    resolves Zalo by phone, sends personalized greeting within 30s, adds Hot Lead to Kanban Pipeline,
 *    optionally enrolls AI Follow-up 1-3-7-30, and notifies Lark Bot.
 */

import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import LarkAlertService from '../notifications/LarkAlertService';
import AILeadScoringService from '../ai/AILeadScoringService';
import AIFollowupService from '../ai/AIFollowupService';
import AccountProtectionService, { normalizePhoneDigits } from './AccountProtectionService';
import Logger from '../../utils/Logger';

const GOTEK_PRIMARY_BASE = 'https://gotek.asia/api';
const GOTEK_WP_FALLBACK_BASE = 'https://gotek.asia/wp-json/zago/v1';
const GOTEK_API_KEY = 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb';

export interface GotekLeadConfig {
    enabled: boolean;
    serverBaseUrl: string;
    pollIntervalSeconds: number;
    assignedAccountIds: string[];
    greetingTemplate: string;
    autoEnrollFollowup: boolean;
    larkNotifyEnabled: boolean;
    remoteDedupSyncEnabled: boolean;
    pipelineCloudSyncEnabled: boolean;
    webhookSecret: string;
}

export const DEFAULT_GOTEK_LEAD_CONFIG: GotekLeadConfig = {
    enabled: true,
    serverBaseUrl: 'https://gotek.asia',
    pollIntervalSeconds: 30,
    assignedAccountIds: [],
    greetingTemplate:
        'Chào Anh/Chị {name}, cảm ơn mình đã để lại thông tin quan tâm {service} tại GoTek (gotek.asia) ạ!\n' +
        'Em xin phép kết nối Zalo để gửi ngay thông tin chi tiết & hỗ trợ tư vấn nhanh cho mình nhé ạ.',
    autoEnrollFollowup: true,
    larkNotifyEnabled: true,
    remoteDedupSyncEnabled: true,
    pipelineCloudSyncEnabled: false,
    webhookSecret: GOTEK_API_KEY,
};

export interface IncomingGotekLead {
    externalId?: string;
    name: string;
    phone: string;
    email?: string;
    service?: string;
    message?: string;
    sourceUrl?: string;
    dryRun?: boolean;
}

export interface GotekLeadRecord {
    id: number;
    external_id: string;
    name: string;
    phone: string;
    email: string;
    service: string;
    message: string;
    source_url: string;
    status: 'pending' | 'greeted' | 'not_on_zalo' | 'failed' | 'skipped_dedup';
    assigned_account_id: string;
    zalo_uid: string;
    greeting_sent: string;
    error_message: string;
    created_at: number;
    processed_at: number;
}

const CONFIG_KEY = 'gotek_lead_webhook_config_v1';

class GotekLeadWebhookService {
    private static instance: GotekLeadWebhookService;
    private started = false;
    private pollTimer: ReturnType<typeof setInterval> | null = null;
    private polling = false;
    private lastServerStatus: {
        checkedAt: number;
        routeUsed: 'primary_api' | 'wp_rest_fallback' | 'offline';
        ok: boolean;
        latencyMs: number;
        message: string;
    } = { checkedAt: 0, routeUsed: 'offline', ok: false, latencyMs: 0, message: 'Chưa kiểm tra' };

    public static getInstance(): GotekLeadWebhookService {
        if (!GotekLeadWebhookService.instance) {
            GotekLeadWebhookService.instance = new GotekLeadWebhookService();
        }
        return GotekLeadWebhookService.instance;
    }

    public getConfig(): GotekLeadConfig {
        try {
            const raw = DatabaseService.getInstance().getSetting(CONFIG_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    ...DEFAULT_GOTEK_LEAD_CONFIG,
                    ...p,
                    serverBaseUrl: String(p.serverBaseUrl || 'https://gotek.asia').replace(/\/+$/, ''),
                    pollIntervalSeconds: Math.max(15, Math.min(300, Number(p.pollIntervalSeconds) || 30)),
                    assignedAccountIds: Array.isArray(p.assignedAccountIds) ? p.assignedAccountIds.map(String) : [],
                };
            }
        } catch {}
        return { ...DEFAULT_GOTEK_LEAD_CONFIG };
    }

    public saveConfig(patch: Partial<GotekLeadConfig>): GotekLeadConfig {
        const merged: GotekLeadConfig = { ...this.getConfig(), ...patch };
        merged.serverBaseUrl = String(merged.serverBaseUrl || 'https://gotek.asia').replace(/\/+$/, '');
        merged.pollIntervalSeconds = Math.max(15, Math.min(300, Number(merged.pollIntervalSeconds) || 30));
        const db = DatabaseService.getInstance();
        db.setSetting(CONFIG_KEY, JSON.stringify(merged));
        db.save();
        this.restartPollingTimer();
        return merged;
    }

    public start(): void {
        if (this.started) return;
        this.started = true;
        this.restartPollingTimer();
        Logger.log('[GotekLeads] Started Website Form -> 30s Zalo Auto-Greeting service (dual-route gotek.asia failover)');
    }

    public stop(): void {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
    }

    private restartPollingTimer(): void {
        if (this.pollTimer) {
            clearInterval(this.pollTimer);
            this.pollTimer = null;
        }
        const cfg = this.getConfig();
        if (!cfg.enabled) return;
        this.pollTimer = setInterval(() => {
            void this.pollPendingLeadsFromGotek();
        }, cfg.pollIntervalSeconds * 1000);
        (this.pollTimer as any)?.unref?.();
    }

    /**
     * Dual-route resilient caller to https://gotek.asia:
     *  1) Tries https://gotek.asia/api/<endpoint>
     *  2) Automatically falls back to https://gotek.asia/wp-json/zago/v1/<endpoint>
     * Never throws; returns structured result with which route succeeded.
     */
    public async callGotekApi<T = any>(
        endpoint: string,
        opts: { method?: 'GET' | 'POST'; body?: any; timeoutMs?: number } = {},
    ): Promise<{ ok: boolean; data?: T; routeUsed: 'primary_api' | 'wp_rest_fallback' | 'offline'; latencyMs: number; error?: string }> {
        const cfg = this.getConfig();
        const base = cfg.serverBaseUrl.replace(/\/+$/, '') || 'https://gotek.asia';
        const cleanEp = endpoint.replace(/^\/+/, '');
        const method = opts.method || 'GET';
        const timeoutMs = opts.timeoutMs || 12_000;
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            'x-api-key': cfg.webhookSecret || GOTEK_API_KEY,
        };
        const reqInit: RequestInit = {
            method,
            headers,
            ...(method === 'POST' && opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        };

        const candidates: Array<{ url: string; route: 'primary_api' | 'wp_rest_fallback' }> = [
            { url: `${base}/api/${cleanEp}`, route: 'primary_api' },
            { url: `${base}/wp-json/zago/v1/${cleanEp}`, route: 'wp_rest_fallback' },
        ];
        if (base !== 'https://gotek.asia') {
            candidates.push({ url: `${GOTEK_PRIMARY_BASE}/${cleanEp}`, route: 'primary_api' });
            candidates.push({ url: `${GOTEK_WP_FALLBACK_BASE}/${cleanEp}`, route: 'wp_rest_fallback' });
        }

        const start = Date.now();
        let lastErr = '';
        for (const c of candidates) {
            try {
                const resp = await fetch(c.url, { ...reqInit, signal: AbortSignal.timeout(timeoutMs) });
                const text = await resp.text();
                if (resp.ok && text.trim().startsWith('{')) {
                    const parsed = JSON.parse(text);
                    const latencyMs = Date.now() - start;
                    this.lastServerStatus = {
                        checkedAt: Date.now(),
                        routeUsed: c.route,
                        ok: true,
                        latencyMs,
                        message: c.route === 'primary_api' ? 'Đang dùng /api (Chính)' : 'Đang dùng /wp-json/zago/v1 (Dự phòng WP)',
                    };
                    return { ok: true, data: parsed as T, routeUsed: c.route, latencyMs };
                }
                lastErr = `HTTP ${resp.status}`;
            } catch (err: any) {
                lastErr = err?.message || String(err);
            }
        }

        const latencyMs = Date.now() - start;
        this.lastServerStatus = {
            checkedAt: Date.now(),
            routeUsed: 'offline',
            ok: false,
            latencyMs,
            message: `Máy chủ gotek.asia chưa phản hồi (${lastErr}) — đang chạy dự phòng cục bộ`,
        };
        return { ok: false, routeUsed: 'offline', latencyMs, error: lastErr };
    }

    public getServerStatus() {
        return this.lastServerStatus;
    }

    public async pingGotekServer() {
        const res = await this.callGotekApi('health', { method: 'GET', timeoutMs: 8000 });
        if (res.ok) return { success: true, ...this.lastServerStatus, serverData: res.data };
        // Fallback ping via shared-groups/list (supported even on v1.1.0 plugin)
        const legacy = await this.callGotekApi('shared-groups/list', { method: 'GET', timeoutMs: 8000 });
        return {
            success: legacy.ok,
            ...this.lastServerStatus,
            serverData: legacy.data,
            error: legacy.ok ? undefined : res.error,
        };
    }

    /** Poll https://gotek.asia for pending website form leads (works behind office NAT/Wi-Fi). */
    public async pollPendingLeadsFromGotek(): Promise<{ fetched: number; processed: number; routeUsed: string }> {
        if (this.polling) return { fetched: 0, processed: 0, routeUsed: this.lastServerStatus.routeUsed };
        const cfg = this.getConfig();
        if (!cfg.enabled) return { fetched: 0, processed: 0, routeUsed: 'offline' };

        this.polling = true;
        try {
            const res = await this.callGotekApi<{ success?: boolean; leads?: any[] }>('leads/pending', {
                method: 'GET',
                timeoutMs: 10_000,
            });
            if (!res.ok || !Array.isArray(res.data?.leads) || res.data.leads.length === 0) {
                return { fetched: 0, processed: 0, routeUsed: res.routeUsed };
            }

            let processed = 0;
            for (const raw of res.data.leads) {
                const extId = String(raw.id || raw.externalId || '');
                if (extId && this.hasProcessedExternalId(extId)) {
                    void this.callGotekApi('leads/ack', { method: 'POST', body: { id: extId, status: 'already_processed' } });
                    continue;
                }
                const result = await this.handleIncomingLead({
                    externalId: extId,
                    name: String(raw.name || raw.full_name || 'Khách hàng'),
                    phone: String(raw.phone || raw.tel || ''),
                    email: String(raw.email || ''),
                    service: String(raw.service || raw.subject || 'dịch vụ GoTek'),
                    message: String(raw.message || raw.note || ''),
                    sourceUrl: String(raw.sourceUrl || raw.source_url || 'https://gotek.asia'),
                });
                if (extId) {
                    void this.callGotekApi('leads/ack', {
                        method: 'POST',
                        body: {
                            id: extId,
                            status: result.record?.status || (result.success ? 'greeted' : 'failed'),
                            assignedAccountId: result.record?.assigned_account_id || '',
                            zaloUid: result.record?.zalo_uid || '',
                        },
                    });
                }
                processed++;
            }
            return { fetched: res.data.leads.length, processed, routeUsed: res.routeUsed };
        } finally {
            this.polling = false;
        }
    }

    private hasProcessedExternalId(externalId: string): boolean {
        try {
            const row = (DatabaseService.getInstance() as any).queryOne(
                `SELECT id FROM gotek_inbound_leads WHERE external_id = ? LIMIT 1`,
                [externalId],
            );
            return Boolean(row);
        } catch {
            return false;
        }
    }

    /** Process one website form lead: find Zalo by phone -> greet in <30s -> Kanban Pipeline -> Follow-up -> Lark alert. */
    public async handleIncomingLead(lead: IncomingGotekLead): Promise<{
        success: boolean;
        record?: GotekLeadRecord;
        error?: string;
    }> {
        const db = DatabaseService.getInstance();
        const cfg = this.getConfig();
        const now = Date.now();
        const cleanPhone = normalizePhoneDigits(lead.phone);
        const cleanName = String(lead.name || '').trim() || cleanPhone || 'Khách hàng mới';
        const cleanService = String(lead.service || '').trim() || 'giải pháp GoTek';
        const extId = String(lead.externalId || `lead_${now}_${Math.random().toString(36).slice(2, 7)}`);

        // Pick active online Zalo sales account via Round-Robin
        const allConnectedZaloIds: string[] = [];
        try {
            const activeAccs = (db as any).query(
                `SELECT zalo_id FROM accounts WHERE is_active = 1 AND COALESCE(NULLIF(channel, ''), 'zalo') = 'zalo'`,
                [],
            ) as Array<{ zalo_id: string }>;
            for (const a of activeAccs || []) {
                if (ConnectionManager.getConnection(a.zalo_id)?.api) {
                    allConnectedZaloIds.push(a.zalo_id);
                }
            }
        } catch {}

        const pool = cfg.assignedAccountIds.length > 0
            ? cfg.assignedAccountIds.filter((id) => allConnectedZaloIds.includes(id))
            : allConnectedZaloIds;

        const protection = AccountProtectionService.getInstance();
        const picked = protection.pickHealthySenderAccount({
            poolKey: 'gotek_web_leads',
            candidateIds: pool.length > 0 ? pool : allConnectedZaloIds,
            isConnected: (id) => Boolean(ConnectionManager.getConnection(id)?.api),
        });
        const assignedAccountId = picked.accountId || allConnectedZaloIds[0] || '';

        const greetingText = (cfg.greetingTemplate || DEFAULT_GOTEK_LEAD_CONFIG.greetingTemplate)
            .replace(/\{name\}/gi, cleanName)
            .replace(/\{service\}/gi, cleanService)
            .replace(/\{phone\}/gi, cleanPhone)
            .replace(/\{email\}/gi, String(lead.email || ''));

        let status: GotekLeadRecord['status'] = 'pending';
        let zaloUid = '';
        let errorMessage = '';

        if (!cleanPhone || cleanPhone.length < 9) {
            status = 'failed';
            errorMessage = 'Số điện thoại khách hàng không hợp lệ.';
        } else if (!assignedAccountId && !lead.dryRun) {
            status = 'failed';
            errorMessage = 'Chưa có tài khoản Zalo nào đang trực tuyến để tự động chào khách.';
        } else {
            // Optional remote team dedup via gotek.asia + local dedup
            if (cfg.remoteDedupSyncEnabled && !lead.dryRun) {
                const remoteDedup = await this.callGotekApi<{ duplicate?: boolean; ownerAccount?: string }>('dedup/check', {
                    method: 'POST',
                    body: { phone: cleanPhone, accountId: assignedAccountId },
                    timeoutMs: 4000,
                });
                if (remoteDedup.ok && remoteDedup.data?.duplicate) {
                    status = 'skipped_dedup';
                    errorMessage = `Khách đã được máy/tài khoản "${remoteDedup.data.ownerAccount || 'khác'}" chăm sóc trên gotek.asia.`;
                }
            }

            if (status === 'pending' && !lead.dryRun) {
                const localDedup = protection.checkCrossAccountDuplicate({
                    senderZaloId: assignedAccountId,
                    contactId: cleanPhone,
                    phone: cleanPhone,
                });
                if (localDedup.isDuplicate && protection.getDedupConfig().mode === 'skip') {
                    status = 'skipped_dedup';
                    errorMessage = localDedup.reason || 'Khách đang được tài khoản khác chăm sóc.';
                }
            }

            if (status === 'pending') {
                if (lead.dryRun) {
                    status = 'greeted';
                    zaloUid = `demo_${cleanPhone}`;
                } else {
                    try {
                        const api = ConnectionManager.getConnection(assignedAccountId)?.api;
                        if (!api) throw new Error('Tài khoản Zalo phụ trách đang mất kết nối.');
                        const found: any = await api.findUser(cleanPhone);
                        const uid = String(found?.uid || found?.userId || found?.data?.uid || '').trim();
                        if (!uid) {
                            status = 'not_on_zalo';
                            errorMessage = `Không tìm thấy tài khoản Zalo cho SĐT ${cleanPhone}.`;
                        } else {
                            zaloUid = uid;
                            await api.sendMessage({ msg: greetingText }, uid, 0);
                            protection.recordAccountSend(assignedAccountId);
                            status = 'greeted';

                            // Register contact in remote gotek.asia dedup table (non-blocking)
                            if (cfg.remoteDedupSyncEnabled) {
                                void this.callGotekApi('dedup/register', {
                                    method: 'POST',
                                    body: { phone: cleanPhone, zaloUid: uid, accountId: assignedAccountId, name: cleanName },
                                    timeoutMs: 5000,
                                });
                            }

                            // Auto-enroll AI Follow-up 1-3-7-30
                            if (cfg.autoEnrollFollowup) {
                                try {
                                    AIFollowupService.getInstance().enrollSequence({
                                        ownerZaloId: assignedAccountId,
                                        contactId: uid,
                                        displayName: cleanName,
                                        channel: 'zalo',
                                        days: [1, 3, 7, 30],
                                        careGoal: 'lead_nurture',
                                        useAiContext: true,
                                        stopOnReply: true,
                                    });
                                } catch {}
                            }
                        }
                    } catch (err: any) {
                        status = 'failed';
                        errorMessage = err?.message || String(err);
                    }
                }
            }
        }

        const processedAt = Date.now();
        db.run(
            `INSERT INTO gotek_inbound_leads (
                external_id, name, phone, email, service, message, source_url,
                status, assigned_account_id, zalo_uid, greeting_sent, error_message, created_at, processed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                extId,
                cleanName,
                cleanPhone,
                String(lead.email || ''),
                cleanService,
                String(lead.message || ''),
                String(lead.sourceUrl || 'https://gotek.asia'),
                status,
                assignedAccountId,
                zaloUid,
                status === 'greeted' ? greetingText : '',
                errorMessage,
                now,
                processedAt,
            ],
        );
        db.save();

        // Always create Hot Lead card in Kanban Pipeline
        if (assignedAccountId || zaloUid) {
            AILeadScoringService.getInstance().upsertLeadDirect({
                ownerZaloId: assignedAccountId || 'gotek_web',
                contactId: zaloUid || `phone:${cleanPhone}`,
                channel: 'zalo',
                displayName: cleanName,
                phone: cleanPhone,
                tier: 'hot',
                score: 88,
                stage: 'new',
                tags: ['Website gotek.asia', cleanService.slice(0, 32)],
                intentSummary: `Đăng ký form trên ${lead.sourceUrl || 'gotek.asia'} — Quan tâm: ${cleanService}${lead.message ? ` ("${lead.message.slice(0, 120)}")` : ''}`,
                suggestedReply: greetingText,
                source: 'gotek_web',
                notes: lead.email ? `Email: ${lead.email}` : '',
            });
        }

        // Notify Lark Bot immediately
        if (cfg.larkNotifyEnabled) {
            const elapsedSec = Math.max(1, Math.round((processedAt - now) / 1000));
            void LarkAlertService.getInstance().sendCustomCard({
                title: status === 'greeted'
                    ? `🌐 Khách mới từ gotek.asia — Đã tự chào Zalo sau ${elapsedSec}s!`
                    : `🌐 Khách mới từ gotek.asia — Cần nhân sự gọi lại`,
                template: status === 'greeted' ? 'green' : 'orange',
                body:
                    `• **Họ tên:** ${cleanName}\n` +
                    `• **SĐT:** \`${cleanPhone || 'Không có'}\`${lead.email ? ` · **Email:** ${lead.email}` : ''}\n` +
                    `• **Dịch vụ quan tâm:** ${cleanService}\n` +
                    (lead.message ? `• **Ghi chú khách để lại:** "${lead.message.slice(0, 200)}"\n` : '') +
                    `• **Trạng thái Zalo:** ${status === 'greeted' ? `✅ Đã gửi lời chào tự động (TK \`${assignedAccountId}\`)` : `⚠️ ${errorMessage || status}`}`,
            });
        }

        const inserted = (db as any).queryOne(
            `SELECT * FROM gotek_inbound_leads WHERE external_id = ? ORDER BY id DESC LIMIT 1`,
            [extId],
        ) as GotekLeadRecord | undefined;

        EventBroadcaster.emit('gotek:leadProcessed', { record: inserted });
        return { success: status === 'greeted', record: inserted, error: errorMessage || undefined };
    }

    public listRecentLeads(limit = 50): GotekLeadRecord[] {
        try {
            return ((DatabaseService.getInstance() as any).query(
                `SELECT * FROM gotek_inbound_leads ORDER BY created_at DESC LIMIT ?`,
                [Math.max(1, Math.min(200, limit))],
            ) || []) as GotekLeadRecord[];
        } catch {
            return [];
        }
    }

    /** Optional cloud backup/sync of Kanban Pipeline leads to gotek.asia (dual-route failover). */
    public async syncPipelineToGotek(): Promise<{ success: boolean; synced: number; routeUsed: string; error?: string }> {
        const pipeline = AILeadScoringService.getInstance().listPipelineLeads({ limit: 200 });
        const payload = {
            leads: pipeline.leads.map((l) => ({
                ownerZaloId: l.owner_zalo_id,
                contactId: l.contact_id,
                channel: l.channel,
                displayName: l.display_name,
                phone: l.phone,
                tier: l.tier,
                score: l.score,
                stage: l.stage,
                dealValue: l.deal_value,
                tags: l.tags,
                intentSummary: l.intent_summary,
                updatedAt: l.updated_at,
            })),
        };
        const res = await this.callGotekApi('pipeline/sync', { method: 'POST', body: payload, timeoutMs: 12_000 });
        return {
            success: res.ok,
            synced: res.ok ? pipeline.leads.length : 0,
            routeUsed: res.routeUsed,
            error: res.error,
        };
    }
}

export default GotekLeadWebhookService;
