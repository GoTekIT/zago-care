import axios from 'axios';
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

// Removed hardcoded personal webhook URL so staff machines NEVER spam the owner's Lark by default.
export const DEFAULT_LARK_ALERT_WEBHOOK_URL = '';
const LEGACY_HARDCODED_WEBHOOK_SUFFIX = '9dfd9c8d-6625-4f04-90f4-d96503556a72';

export interface LarkRecipient {
    id: string;
    name: string;
    role: string;
    webhookUrl: string;
    createdAt: number;
}

const RECIPIENTS_KEY = 'lark_recipients_v1';

export interface LarkAlertsConfig {
    enabled: boolean;
    webhookUrl: string;
    slaEnabled: boolean;
    slaMinutes: number;
    disconnectAlertEnabled: boolean;
    rateLimitAlertEnabled: boolean;
    dailyReportEnabled: boolean;
    dailyReportHour: number;
}

export const DEFAULT_LARK_ALERTS_CONFIG: LarkAlertsConfig = {
    enabled: false,
    webhookUrl: DEFAULT_LARK_ALERT_WEBHOOK_URL,
    slaEnabled: true,
    slaMinutes: 10,
    disconnectAlertEnabled: true,
    rateLimitAlertEnabled: true,
    dailyReportEnabled: true,
    dailyReportHour: 18,
};

const SETTING_KEY = 'lark_alerts_config';
const DAILY_DATE_KEY = 'lark_alerts_last_daily_date';

function formatVnTime(date = new Date()): string {
    return date.toLocaleString('vi-VN', { hour12: false });
}

function localDateKey(date = new Date()): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

class LarkAlertService {
    private static instance: LarkAlertService;
    private started = false;
    private checkTimer: ReturnType<typeof setInterval> | null = null;
    private alertedSlaKeys: Set<string> = new Set();
    private lastAlertByKey: Map<string, number> = new Map();

    public static getInstance(): LarkAlertService {
        if (!LarkAlertService.instance) {
            LarkAlertService.instance = new LarkAlertService();
        }
        return LarkAlertService.instance;
    }

    public getConfig(): LarkAlertsConfig {
        try {
            const raw = DatabaseService.getInstance().getSetting(SETTING_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                const rawUrl = String(parsed.webhookUrl || '').trim();
                const safeUrl = rawUrl.includes(LEGACY_HARDCODED_WEBHOOK_SUFFIX) ? '' : rawUrl;
                return {
                    ...DEFAULT_LARK_ALERTS_CONFIG,
                    ...parsed,
                    webhookUrl: safeUrl,
                    slaMinutes: Math.max(1, Math.min(240, Number(parsed.slaMinutes) || 10)),
                    dailyReportHour: Math.max(0, Math.min(23, Number(parsed.dailyReportHour ?? 18))),
                };
            }
        } catch {}
        return { ...DEFAULT_LARK_ALERTS_CONFIG };
    }

    public saveConfig(partial: Partial<LarkAlertsConfig>): LarkAlertsConfig {
        const merged: LarkAlertsConfig = {
            ...this.getConfig(),
            ...partial,
        };
        merged.webhookUrl = String(merged.webhookUrl || '').trim();
        merged.slaMinutes = Math.max(1, Math.min(240, Number(merged.slaMinutes) || 10));
        merged.dailyReportHour = Math.max(0, Math.min(23, Number(merged.dailyReportHour ?? 18)));

        const db = DatabaseService.getInstance();
        db.setSetting(SETTING_KEY, JSON.stringify(merged));
        db.save();
        return merged;
    }

    /** List saved Lark recipients (staff accounts / team groups) for explicit recipient selection before sending. */
    public listRecipients(): LarkRecipient[] {
        try {
            const raw = DatabaseService.getInstance().getSetting(RECIPIENTS_KEY);
            if (!raw) return [];
            const arr = JSON.parse(raw);
            if (!Array.isArray(arr)) return [];
            return arr
                .filter((r: any) => r && r.webhookUrl)
                .map((r: any) => ({
                    id: String(r.id || `lark_${Date.now()}`),
                    name: String(r.name || 'Tài khoản Lark').trim(),
                    role: String(r.role || '').trim(),
                    webhookUrl: String(r.webhookUrl || '').trim(),
                    createdAt: Number(r.createdAt) || Date.now(),
                }));
        } catch {
            return [];
        }
    }

    public saveRecipient(input: { id?: string; name: string; role?: string; webhookUrl: string }): LarkRecipient {
        const name = String(input.name || '').trim();
        const webhookUrl = String(input.webhookUrl || '').trim();
        if (!name) throw new Error('Vui lòng nhập tên tài khoản / nhóm Lark nhận');
        if (!webhookUrl || !/^https?:\/\//i.test(webhookUrl)) {
            throw new Error('Lark Webhook URL không hợp lệ (phải bắt đầu bằng https://)');
        }
        const list = this.listRecipients();
        const id = String(input.id || `lark_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
        const item: LarkRecipient = {
            id,
            name,
            role: String(input.role || '').trim(),
            webhookUrl,
            createdAt: Date.now(),
        };
        const idx = list.findIndex((r) => r.id === id);
        if (idx >= 0) list[idx] = item;
        else list.unshift(item);
        const db = DatabaseService.getInstance();
        db.setSetting(RECIPIENTS_KEY, JSON.stringify(list));
        db.save();
        return item;
    }

    public deleteRecipient(id: string): LarkRecipient[] {
        const next = this.listRecipients().filter((r) => r.id !== String(id));
        const db = DatabaseService.getInstance();
        db.setSetting(RECIPIENTS_KEY, JSON.stringify(next));
        db.save();
        return next;
    }

    public start(): void {
        if (this.started) return;
        this.started = true;

        // 1. Disconnect / DuplicateConnection alerts
        EventBroadcaster.onBeforeSend('event:disconnected', (data: any) => {
            const cfg = this.getConfig();
            if (!cfg.enabled || !cfg.disconnectAlertEnabled) return;
            const zaloId = String(data?.zaloId || '');
            const reason = String(data?.reason || data?.code || 'unknown');
            if (!zaloId) return;
            // Ignore silent auto-reconnects & manual disconnects
            if (reason === 'manual_disconnect' || reason.startsWith('reconnecting')) return;
            const cooldownKey = `disconnect:${zaloId}`;
            if (!this.allowAlert(cooldownKey, 15 * 60 * 1000)) return;
            const isDup = reason.toLowerCase().includes('duplicate') || String(data?.code) === '3000';
            void this.postCard(cfg.webhookUrl, {
                title: isDup ? '⚠️ Zalo xung đột phiên đăng nhập (DuplicateConnection)' : '🔴 Tài khoản Zalo mất kết nối',
                template: isDup ? 'orange' : 'red',
                body:
                    `• **Tài khoản:** \`${zaloId}\`\n` +
                    `• **Lý do:** ${reason}\n` +
                    (isDup
                        ? `• **Gợi ý:** Đảm bảo các máy phụ dùng chế độ **Chia sẻ Cookie (10 máy realtime)** thay vì đăng nhập Zalo Web/App song song.`
                        : `• **Gợi ý:** Kiểm tra kết nối mạng hoặc kết nối lại tài khoản trên máy chủ Zago Care.`),
            });
        });

        EventBroadcaster.onBeforeSend('event:listenerDead', (data: any) => {
            const cfg = this.getConfig();
            if (!cfg.enabled || !cfg.disconnectAlertEnabled) return;
            const zaloId = String(data?.zaloId || '');
            if (!zaloId || !this.allowAlert(`dead:${zaloId}`, 15 * 60 * 1000)) return;
            void this.postCard(cfg.webhookUrl, {
                title: '🔴 Listener tài khoản đã dừng hoạt động',
                template: 'red',
                body: `• **Tài khoản:** \`${zaloId}\`\n• **Chi tiết:** ${String(data?.reason || 'Mất kết nối dài hạn')}`,
            });
        });

        // 2. Platform Rate-Limit & Campaign Auto-Stop alerts
        EventBroadcaster.onBeforeSend('crm:rateLimitHit', (data: any) => {
            const cfg = this.getConfig();
            if (!cfg.enabled || !cfg.rateLimitAlertEnabled) return;
            const rec = data?.record;
            if (!rec) return;
            // Skip routine hourly_quota / daily_limit noise; alert on platform blocks & auto_stop
            if (rec.limit_type === 'hourly_quota') return;
            const key = `ratelimit:${rec.owner_zalo_id}:${rec.limit_type}`;
            if (!this.allowAlert(key, 20 * 60 * 1000)) return;
            const resetStr = rec.reset_at > 0 ? formatVnTime(new Date(rec.reset_at)) : 'Chưa xác định';
            void this.postCard(cfg.webhookUrl, {
                title: '🚨 Cảnh báo giới hạn nền tảng / Tự dừng chiến dịch',
                template: 'orange',
                body:
                    `• **Tài khoản:** \`${rec.owner_zalo_id}\` (${rec.channel || 'zalo'})\n` +
                    `• **Loại giới hạn:** \`${rec.limit_type}\`\n` +
                    (rec.campaign_name ? `• **Chiến dịch:** ${rec.campaign_name}\n` : '') +
                    `• **Chi tiết:** ${rec.message}\n` +
                    `• **Dự kiến mở lại:** ${resetStr}`,
            });
        });

        // 3. Periodic SLA + Daily KPI check every 2 minutes
        this.checkTimer = setInterval(() => {
            void this.runPeriodicChecks();
        }, 2 * 60 * 1000);
        (this.checkTimer as any)?.unref?.();
        Logger.log('[LarkAlert] Started SLA & KPI alert monitor');
    }

    public stop(): void {
        if (this.checkTimer) {
            clearInterval(this.checkTimer);
            this.checkTimer = null;
        }
        this.started = false;
    }

    private allowAlert(key: string, cooldownMs: number): boolean {
        const now = Date.now();
        const prev = this.lastAlertByKey.get(key) || 0;
        if (now - prev < cooldownMs) return false;
        this.lastAlertByKey.set(key, now);
        return true;
    }

    private async runPeriodicChecks(): Promise<void> {
        const cfg = this.getConfig();
        if (!cfg.enabled || !cfg.webhookUrl) return;
        try {
            if (cfg.slaEnabled) {
                await this.checkSlaBreaches(cfg);
            }
            if (cfg.dailyReportEnabled) {
                const now = new Date();
                const todayKey = localDateKey(now);
                const lastSent = DatabaseService.getInstance().getSetting(DAILY_DATE_KEY) || '';
                if (now.getHours() >= cfg.dailyReportHour && lastSent !== todayKey) {
                    const res = await this.sendDailyKpiReport(false);
                    if (res.success) {
                        const db = DatabaseService.getInstance();
                        db.setSetting(DAILY_DATE_KEY, todayKey);
                        db.save();
                    }
                }
            }
        } catch (err: any) {
            Logger.warn(`[LarkAlert] periodic check error: ${err?.message || err}`);
        }
    }

    /** Find 1-on-1 conversations whose last message is from a customer and unanswered for > slaMinutes (within last 24h). */
    public async getOverdueSlaThreads(slaMinutes: number): Promise<Array<{
        owner_zalo_id: string;
        thread_id: string;
        display_name: string;
        last_msg_ts: number;
        wait_minutes: number;
        assignee_name: string;
    }>> {
        const db = DatabaseService.getInstance();
        const now = Date.now();
        const cutoffMs = now - Math.max(1, slaMinutes) * 60 * 1000;
        const floorMs = now - 24 * 60 * 60 * 1000;
        try {
            const rows = await db.queryAsync<any>(
                `SELECT c.owner_zalo_id, c.contact_id AS thread_id,
                        COALESCE(NULLIF(c.alias, ''), NULLIF(c.display_name, ''), c.contact_id) AS display_name,
                        m.timestamp AS last_msg_ts,
                        COALESCE(ca.assignee_name, '') AS assignee_name
                 FROM contacts c
                 JOIN messages m ON m.id = (
                     SELECT m2.id FROM messages m2
                     WHERE m2.owner_zalo_id = c.owner_zalo_id AND CAST(m2.thread_id AS TEXT) = CAST(c.contact_id AS TEXT)
                     ORDER BY m2.timestamp DESC, m2.id DESC LIMIT 1
                 )
                 LEFT JOIN conversation_assignments ca
                   ON ca.owner_zalo_id = c.owner_zalo_id AND ca.thread_id = CAST(c.contact_id AS TEXT)
                 WHERE COALESCE(c.contact_type, 'user') != 'group'
                   AND m.is_sent = 0
                   AND m.timestamp <= ?
                   AND m.timestamp >= ?
                 ORDER BY m.timestamp ASC
                 LIMIT 25`,
                [cutoffMs, floorMs],
            );
            return (rows || []).map((r) => ({
                owner_zalo_id: String(r.owner_zalo_id || ''),
                thread_id: String(r.thread_id || ''),
                display_name: String(r.display_name || r.thread_id || ''),
                last_msg_ts: Number(r.last_msg_ts) || 0,
                wait_minutes: Math.max(1, Math.round((now - (Number(r.last_msg_ts) || now)) / 60_000)),
                assignee_name: String(r.assignee_name || ''),
            }));
        } catch (err: any) {
            Logger.warn(`[LarkAlert] getOverdueSlaThreads: ${err?.message || err}`);
            return [];
        }
    }

    private async checkSlaBreaches(cfg: LarkAlertsConfig): Promise<void> {
        const overdue = await this.getOverdueSlaThreads(cfg.slaMinutes);
        const fresh = overdue.filter((item) => {
            const k = `${item.owner_zalo_id}:${item.thread_id}:${item.last_msg_ts}`;
            return !this.alertedSlaKeys.has(k);
        });
        if (fresh.length === 0) return;

        for (const item of fresh) {
            this.alertedSlaKeys.add(`${item.owner_zalo_id}:${item.thread_id}:${item.last_msg_ts}`);
        }
        // Keep memory bounded
        if (this.alertedSlaKeys.size > 2000) {
            this.alertedSlaKeys = new Set(Array.from(this.alertedSlaKeys).slice(-500));
        }

        const lines = fresh.slice(0, 10).map((t, idx) =>
            `${idx + 1}. **${t.display_name}** — chờ **${t.wait_minutes} phút**` +
            (t.assignee_name ? ` (Phụ trách: ${t.assignee_name})` : ' (Chưa phân công)'),
        );
        if (fresh.length > 10) lines.push(`... và ${fresh.length - 10} hội thoại khác.`);

        await this.postCard(cfg.webhookUrl, {
            title: `⏰ Cảnh báo SLA: ${fresh.length} khách chưa được trả lời (> ${cfg.slaMinutes} phút)`,
            template: 'red',
            body: lines.join('\n'),
        });
    }

    public async collectDailyKpiSnapshot(): Promise<{
        dateLabel: string;
        incomingMessages: number;
        outgoingMessages: number;
        campaignSent: number;
        campaignFailed: number;
        rateLimitHits: number;
        overdueSlaCount: number;
        activeAccounts: number;
    }> {
        const db = DatabaseService.getInstance();
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
        const cfg = this.getConfig();

        let incomingMessages = 0;
        let outgoingMessages = 0;
        let campaignSent = 0;
        let campaignFailed = 0;
        let rateLimitHits = 0;
        let activeAccounts = 0;

        try {
            const msgRow = (db as any).queryOne(
                `SELECT
                    SUM(CASE WHEN is_sent = 0 THEN 1 ELSE 0 END) AS inc,
                    SUM(CASE WHEN is_sent = 1 THEN 1 ELSE 0 END) AS outc
                 FROM messages WHERE timestamp >= ?`,
                [startOfDay],
            );
            incomingMessages = Number(msgRow?.inc) || 0;
            outgoingMessages = Number(msgRow?.outc) || 0;

            const campRow = (db as any).queryOne(
                `SELECT
                    SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent_cnt,
                    SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS fail_cnt
                 FROM crm_send_log WHERE sent_at >= ?`,
                [startOfDay],
            );
            campaignSent = Number(campRow?.sent_cnt) || 0;
            campaignFailed = Number(campRow?.fail_cnt) || 0;

            const rlRow = (db as any).queryOne(
                `SELECT COUNT(*) AS cnt FROM platform_rate_limits WHERE hit_at >= ?`,
                [startOfDay],
            );
            rateLimitHits = Number(rlRow?.cnt) || 0;

            activeAccounts = db.getAccounts().length;
        } catch (err: any) {
            Logger.warn(`[LarkAlert] collectDailyKpiSnapshot: ${err?.message || err}`);
        }

        const overdueSlaCount = (await this.getOverdueSlaThreads(cfg.slaMinutes)).length;

        return {
            dateLabel: localDateKey(now),
            incomingMessages,
            outgoingMessages,
            campaignSent,
            campaignFailed,
            rateLimitHits,
            overdueSlaCount,
            activeAccounts,
        };
    }

    public async sendDailyKpiReport(manual = false, targetWebhookUrl?: string): Promise<{ success: boolean; error?: string; snapshot?: Awaited<ReturnType<LarkAlertService['collectDailyKpiSnapshot']>> }> {
        const cfg = this.getConfig();
        const url = String(targetWebhookUrl || cfg.webhookUrl || '').trim();
        const snap = await this.collectDailyKpiSnapshot();
        if (!url) {
            return { success: false, error: 'Chưa chọn tài khoản/nhóm Lark nhận (chưa có Webhook URL).', snapshot: snap };
        }
        const totalCamp = snap.campaignSent + snap.campaignFailed;
        const successRate = totalCamp > 0 ? `${Math.round((snap.campaignSent / totalCamp) * 100)}%` : '—';

        const ok = await this.postCard(url, {
            title: `📊 Báo cáo KPI Zago Care — ${snap.dateLabel}${manual ? ' (Gửi thủ công)' : ''}`,
            template: 'blue',
            body:
                `• **Tài khoản đang quản lý:** ${snap.activeAccounts}\n` +
                `• **Tin nhắn khách đến hôm nay:** **${snap.incomingMessages}**\n` +
                `• **Tin nhắn nhân sự đã trả lời:** **${snap.outgoingMessages}**\n` +
                `• **Chiến dịch CRM đã gửi:** **${snap.campaignSent}** thành công · ${snap.campaignFailed} lỗi (Tỷ lệ: **${successRate}**)\n` +
                `• **Lần chạm giới hạn nền tảng:** ${snap.rateLimitHits}\n` +
                `• **Khách chờ quá SLA (> ${cfg.slaMinutes}p):** **${snap.overdueSlaCount}**`,
        });

        return ok.success ? { success: true, snapshot: snap } : { success: false, error: ok.error, snapshot: snap };
    }

    public async sendTestAlert(webhookUrl?: string): Promise<{ success: boolean; error?: string }> {
        const url = String(webhookUrl || this.getConfig().webhookUrl || '').trim();
        if (!url) return { success: false, error: 'Vui lòng nhập hoặc chọn Lark Webhook URL trước khi gửi thử.' };
        return this.postCard(url, {
            title: '✅ Kết nối Lark Bot SLA & KPI thành công',
            template: 'green',
            body:
                `Zago Care đã kết nối thành công với Lark Webhook.\n` +
                `Hệ thống sẽ tự động gửi cảnh báo **SLA quá hạn**, **mất kết nối Zalo**, **chạm giới hạn nền tảng**, và **báo cáo KPI cuối ngày**.`,
        });
    }

    public async sendCustomCard(opts: {
        title: string;
        template: 'blue' | 'red' | 'orange' | 'green' | 'grey';
        body: string;
        webhookUrl?: string;
    }): Promise<{ success: boolean; error?: string }> {
        const url = String(opts.webhookUrl || this.getConfig().webhookUrl || '').trim();
        if (!url) return { success: false, error: 'Chưa chọn tài khoản/nhóm Lark nhận. Vui lòng chọn người nhận trước khi gửi.' };
        return this.postCard(url, { title: opts.title, template: opts.template, body: opts.body });
    }

    private async postCard(
        webhookUrl: string,
        opts: { title: string; template: 'blue' | 'red' | 'orange' | 'green' | 'grey'; body: string },
    ): Promise<{ success: boolean; error?: string }> {
        if (!webhookUrl) return { success: false, error: 'Chưa cấu hình Lark Webhook URL' };
        try {
            const payload = {
                msg_type: 'interactive',
                card: {
                    config: { wide_screen_mode: true },
                    header: {
                        template: opts.template,
                        title: { tag: 'plain_text', content: opts.title },
                    },
                    elements: [
                        { tag: 'div', text: { tag: 'lark_md', content: opts.body } },
                        {
                            tag: 'note',
                            elements: [{ tag: 'plain_text', content: `Zago Care Realtime Monitor · ${formatVnTime()}` }],
                        },
                    ],
                },
            };
            const resp = await axios.post(webhookUrl, payload, {
                timeout: 12_000,
                headers: { 'Content-Type': 'application/json' },
            });
            const data = resp.data;
            if (data && typeof data.code === 'number' && data.code !== 0) {
                return { success: false, error: data.msg || `Lark error ${data.code}` };
            }
            return { success: true };
        } catch (err: any) {
            const msg = err?.response?.data?.msg || err?.message || String(err);
            Logger.warn(`[LarkAlert] postCard failed: ${msg}`);
            return { success: false, error: msg };
        }
    }
}

export default LarkAlertService;
