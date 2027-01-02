/**
 * AccountProtectionService.ts
 *
 * Implements:
 *  - Feature #4: Account Warm-up Scheduler ("Nuôi nick & Làm ấm tài khoản") — progressive daily caps by age,
 *                working hours window, human-like jitter, and per-account daily send tracking.
 *  - Feature #5: Multi-Account Round-Robin & Auto-Failover account picker for uninterrupted campaigns.
 *  - Feature #6: Cross-Account Contact Deduplication ("Chống nhắn trùng giữa nhân sự") across all active accounts.
 */

import DatabaseService from '../database/DatabaseService';
import Logger from '../../utils/Logger';

export interface AccountWarmupConfig {
    zalo_id: string;
    display_name?: string;
    channel?: string;
    enabled: boolean;
    started_at: number;
    age_days: number;
    week_number: number;
    recommended_daily_cap: number;
    effective_daily_cap: number;
    custom_daily_cap: number;
    work_hour_start: number;
    work_hour_end: number;
    jitter_min_sec: number;
    jitter_max_sec: number;
    sent_today: number;
    sent_date: string;
    auto_pause_on_block: boolean;
    within_work_hours: boolean;
    remaining_today: number;
    updated_at: number;
}

export interface CrossAccountDedupConfig {
    enabled: boolean;
    windowDays: number;
    mode: 'skip' | 'warn';
}

export interface DuplicateContactHit {
    contact_id: string;
    phone: string;
    display_name: string;
    accounts: Array<{
        owner_zalo_id: string;
        account_name: string;
        last_sent_at: number;
        msg_count: number;
    }>;
}

export interface RoundRobinFailoverConfig {
    autoFailoverEnabled: boolean;
    defaultPoolAccountIds: string[];
}

const DEDUP_CONFIG_KEY = 'crm_cross_account_dedup_v1';
const FAILOVER_CONFIG_KEY = 'crm_round_robin_failover_v1';

function todayKey(d = new Date()): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function normalizePhoneDigits(phone?: string | null): string {
    const raw = String(phone || '').replace(/\D+/g, '');
    if (!raw) return '';
    if (raw.startsWith('84') && raw.length >= 10) return '0' + raw.slice(2);
    return raw;
}

/** Progressive safe daily send cap based on warm-up age in days. */
export function calculateWarmupDailyCap(ageDays: number): { week: number; cap: number } {
    if (ageDays <= 7) return { week: 1, cap: 20 };
    if (ageDays <= 14) return { week: 2, cap: 40 };
    if (ageDays <= 21) return { week: 3, cap: 70 };
    return { week: 4, cap: 120 };
}

class AccountProtectionService {
    private static instance: AccountProtectionService;
    private roundRobinCursor = new Map<string, number>();

    public static getInstance(): AccountProtectionService {
        if (!AccountProtectionService.instance) {
            AccountProtectionService.instance = new AccountProtectionService();
        }
        return AccountProtectionService.instance;
    }

    // ─── Feature #4: Account Warm-up Scheduler ───────────────────────────────

    public listWarmupConfigs(): AccountWarmupConfig[] {
        const db = DatabaseService.getInstance();
        const today = todayKey();
        const currentHour = new Date().getHours();

        let accounts: Array<{ zalo_id: string; display_name?: string; channel?: string }> = [];
        try {
            accounts = (db as any).query(
                `SELECT zalo_id, display_name, COALESCE(NULLIF(channel, ''), 'zalo') AS channel
                 FROM accounts WHERE is_active = 1 ORDER BY display_name ASC`,
                [],
            ) || [];
        } catch {}

        const savedRows = new Map<string, any>();
        try {
            const rows = (db as any).query(`SELECT * FROM zalo_account_warmup`, []) || [];
            for (const r of rows) savedRows.set(String(r.zalo_id), r);
        } catch {}

        return accounts.map((acc) => {
            const r = savedRows.get(acc.zalo_id);
            const now = Date.now();
            const startedAt = Number(r?.started_at) || now;
            const ageDays = Math.max(1, Math.floor((now - startedAt) / (24 * 60 * 60 * 1000)) + 1);
            const { week, cap } = calculateWarmupDailyCap(ageDays);
            const customCap = Number(r?.custom_daily_cap) || 0;
            const effectiveCap = customCap > 0 ? customCap : cap;
            const workStart = r ? Number(r.work_hour_start ?? 8) : 8;
            const workEnd = r ? Number(r.work_hour_end ?? 21) : 21;
            const sentToday = r && r.sent_date === today ? Number(r.sent_today) || 0 : 0;
            const withinWorkHours = currentHour >= workStart && currentHour < workEnd;

            return {
                zalo_id: acc.zalo_id,
                display_name: acc.display_name || acc.zalo_id,
                channel: acc.channel || 'zalo',
                enabled: Boolean(r?.enabled),
                started_at: startedAt,
                age_days: ageDays,
                week_number: week,
                recommended_daily_cap: cap,
                effective_daily_cap: effectiveCap,
                custom_daily_cap: customCap,
                work_hour_start: workStart,
                work_hour_end: workEnd,
                jitter_min_sec: Number(r?.jitter_min_sec) || 15,
                jitter_max_sec: Number(r?.jitter_max_sec) || 45,
                sent_today: sentToday,
                sent_date: today,
                auto_pause_on_block: r ? Boolean(r.auto_pause_on_block) : true,
                within_work_hours: withinWorkHours,
                remaining_today: Math.max(0, effectiveCap - sentToday),
                updated_at: Number(r?.updated_at) || 0,
            };
        });
    }

    public getWarmupConfig(zaloId: string): AccountWarmupConfig {
        const all = this.listWarmupConfigs();
        const found = all.find((a) => a.zalo_id === zaloId);
        if (found) return found;
        const now = Date.now();
        const today = todayKey();
        const h = new Date().getHours();
        return {
            zalo_id: zaloId,
            display_name: zaloId,
            channel: 'zalo',
            enabled: false,
            started_at: now,
            age_days: 1,
            week_number: 1,
            recommended_daily_cap: 20,
            effective_daily_cap: 20,
            custom_daily_cap: 0,
            work_hour_start: 8,
            work_hour_end: 21,
            jitter_min_sec: 15,
            jitter_max_sec: 45,
            sent_today: 0,
            sent_date: today,
            auto_pause_on_block: true,
            within_work_hours: h >= 8 && h < 21,
            remaining_today: 20,
            updated_at: 0,
        };
    }

    public saveWarmupConfig(params: {
        zalo_id: string;
        enabled?: boolean;
        started_at?: number;
        custom_daily_cap?: number;
        work_hour_start?: number;
        work_hour_end?: number;
        jitter_min_sec?: number;
        jitter_max_sec?: number;
        auto_pause_on_block?: boolean;
    }): AccountWarmupConfig {
        const db = DatabaseService.getInstance();
        const cur = this.getWarmupConfig(params.zalo_id);
        const now = Date.now();
        const enabled = params.enabled !== undefined ? (params.enabled ? 1 : 0) : (cur.enabled ? 1 : 0);
        const startedAt = Number(params.started_at) || cur.started_at || now;
        const customCap = params.custom_daily_cap !== undefined ? Math.max(0, Number(params.custom_daily_cap) || 0) : cur.custom_daily_cap;
        const workStart = params.work_hour_start !== undefined ? Math.max(0, Math.min(23, Number(params.work_hour_start))) : cur.work_hour_start;
        const workEnd = params.work_hour_end !== undefined ? Math.max(1, Math.min(24, Number(params.work_hour_end))) : cur.work_hour_end;
        const jitterMin = params.jitter_min_sec !== undefined ? Math.max(3, Math.min(300, Number(params.jitter_min_sec))) : cur.jitter_min_sec;
        const jitterMax = params.jitter_max_sec !== undefined ? Math.max(jitterMin, Math.min(600, Number(params.jitter_max_sec))) : Math.max(jitterMin, cur.jitter_max_sec);
        const autoPause = params.auto_pause_on_block !== undefined ? (params.auto_pause_on_block ? 1 : 0) : (cur.auto_pause_on_block ? 1 : 0);

        db.run(
            `INSERT INTO zalo_account_warmup (
                zalo_id, enabled, started_at, custom_daily_cap, work_hour_start, work_hour_end,
                jitter_min_sec, jitter_max_sec, sent_today, sent_date, auto_pause_on_block, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(zalo_id) DO UPDATE SET
                enabled = excluded.enabled,
                started_at = excluded.started_at,
                custom_daily_cap = excluded.custom_daily_cap,
                work_hour_start = excluded.work_hour_start,
                work_hour_end = excluded.work_hour_end,
                jitter_min_sec = excluded.jitter_min_sec,
                jitter_max_sec = excluded.jitter_max_sec,
                auto_pause_on_block = excluded.auto_pause_on_block,
                updated_at = excluded.updated_at`,
            [
                params.zalo_id,
                enabled,
                startedAt,
                customCap,
                workStart,
                workEnd,
                jitterMin,
                jitterMax,
                cur.sent_today,
                cur.sent_date,
                autoPause,
                now,
            ],
        );
        db.save();
        return this.getWarmupConfig(params.zalo_id);
    }

    /** Check whether this account is allowed to send right now under its Warm-up Scheduler policy. */
    public checkAccountCanSend(zaloId: string): {
        allowed: boolean;
        reason?: string;
        jitterDelayMs?: number;
        remainingToday?: number;
    } {
        const cfg = this.getWarmupConfig(zaloId);
        if (!cfg.enabled) return { allowed: true };

        if (!cfg.within_work_hours) {
            return {
                allowed: false,
                reason: `Chế độ Nuôi nick chỉ cho phép gửi trong khung giờ ${cfg.work_hour_start}:00–${cfg.work_hour_end}:00.`,
                remainingToday: cfg.remaining_today,
            };
        }

        if (cfg.sent_today >= cfg.effective_daily_cap) {
            return {
                allowed: false,
                reason: `Tài khoản đã đạt hạn mức Nuôi nick hôm nay (${cfg.sent_today}/${cfg.effective_daily_cap} tin · Tuần ${cfg.week_number}).`,
                remainingToday: 0,
            };
        }

        const minMs = cfg.jitter_min_sec * 1000;
        const maxMs = Math.max(minMs, cfg.jitter_max_sec * 1000);
        const jitterDelayMs = minMs + Math.floor(Math.random() * (maxMs - minMs + 1));

        return {
            allowed: true,
            jitterDelayMs,
            remainingToday: Math.max(0, cfg.effective_daily_cap - cfg.sent_today),
        };
    }

    public recordAccountSend(zaloId: string): void {
        try {
            const db = DatabaseService.getInstance();
            const today = todayKey();
            const existing = (db as any).queryOne(`SELECT sent_today, sent_date FROM zalo_account_warmup WHERE zalo_id = ?`, [zaloId]);
            if (!existing) return;
            const nextCount = existing.sent_date === today ? (Number(existing.sent_today) || 0) + 1 : 1;
            db.run(
                `UPDATE zalo_account_warmup SET sent_today = ?, sent_date = ?, updated_at = ? WHERE zalo_id = ?`,
                [nextCount, today, Date.now(), zaloId],
            );
        } catch {}
    }

    // ─── Feature #5: Multi-Account Round-Robin + Auto-Failover ──────────────

    public getRoundRobinConfig(): RoundRobinFailoverConfig {
        try {
            const raw = DatabaseService.getInstance().getSetting(FAILOVER_CONFIG_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    autoFailoverEnabled: p.autoFailoverEnabled !== false,
                    defaultPoolAccountIds: Array.isArray(p.defaultPoolAccountIds) ? p.defaultPoolAccountIds.map(String) : [],
                };
            }
        } catch {}
        return { autoFailoverEnabled: true, defaultPoolAccountIds: [] };
    }

    public saveRoundRobinConfig(patch: Partial<RoundRobinFailoverConfig>): RoundRobinFailoverConfig {
        const merged = { ...this.getRoundRobinConfig(), ...patch };
        const db = DatabaseService.getInstance();
        db.setSetting(FAILOVER_CONFIG_KEY, JSON.stringify(merged));
        db.save();
        return merged;
    }

    /**
     * Pick the next healthy account in a Round-Robin pool (respecting live connection + Warm-up daily cap).
     * If preferred/next account is blocked or capped, automatically fails over to the next healthy account.
     */
    public pickHealthySenderAccount(params: {
        poolKey: string;
        candidateIds: string[];
        isConnected: (id: string) => boolean;
        excludeIds?: Set<string>;
    }): { accountId: string | null; failedOver: boolean; skippedReasons: string[] } {
        const unique = Array.from(new Set(params.candidateIds.filter(Boolean)));
        if (unique.length === 0) return { accountId: null, failedOver: false, skippedReasons: [] };

        const startIdx = (this.roundRobinCursor.get(params.poolKey) || 0) % unique.length;
        const skippedReasons: string[] = [];

        for (let offset = 0; offset < unique.length; offset++) {
            const idx = (startIdx + offset) % unique.length;
            const accId = unique[idx];
            if (params.excludeIds?.has(accId)) {
                skippedReasons.push(`${accId}: tạm loại trừ`);
                continue;
            }
            if (!params.isConnected(accId)) {
                skippedReasons.push(`${accId}: mất kết nối`);
                continue;
            }
            const warmupCheck = this.checkAccountCanSend(accId);
            if (!warmupCheck.allowed) {
                skippedReasons.push(`${accId}: ${warmupCheck.reason}`);
                continue;
            }
            this.roundRobinCursor.set(params.poolKey, (idx + 1) % unique.length);
            return {
                accountId: accId,
                failedOver: offset > 0,
                skippedReasons,
            };
        }

        return { accountId: null, failedOver: false, skippedReasons };
    }

    // ─── Feature #6: Cross-Account Contact Deduplication ────────────────────

    public getDedupConfig(): CrossAccountDedupConfig {
        try {
            const raw = DatabaseService.getInstance().getSetting(DEDUP_CONFIG_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    enabled: p.enabled !== false,
                    windowDays: Math.max(1, Math.min(90, Number(p.windowDays) || 7)),
                    mode: p.mode === 'warn' ? 'warn' : 'skip',
                };
            }
        } catch {}
        return { enabled: true, windowDays: 7, mode: 'skip' };
    }

    public saveDedupConfig(patch: Partial<CrossAccountDedupConfig>): CrossAccountDedupConfig {
        const merged = { ...this.getDedupConfig(), ...patch };
        const db = DatabaseService.getInstance();
        db.setSetting(DEDUP_CONFIG_KEY, JSON.stringify(merged));
        db.save();
        return merged;
    }

    public assignPrimaryOwner(params: {
        contactId?: string;
        phone?: string;
        primaryOwnerZaloId: string;
        displayName?: string;
        note?: string;
    }): { success: boolean; normalizedKey: string } {
        const db = DatabaseService.getInstance();
        const normPhone = normalizePhoneDigits(params.phone);
        const key = normPhone.length >= 9 ? `phone:${normPhone.slice(-9)}` : `uid:${String(params.contactId || '').trim()}`;
        const keyType = normPhone.length >= 9 ? 'phone' : 'uid';
        db.run(
            `INSERT INTO crm_dedup_owners (normalized_key, key_type, primary_owner_zalo_id, contact_id, phone, display_name, note, locked_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(normalized_key) DO UPDATE SET
               primary_owner_zalo_id = excluded.primary_owner_zalo_id,
               contact_id = CASE WHEN excluded.contact_id != '' THEN excluded.contact_id ELSE crm_dedup_owners.contact_id END,
               phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_dedup_owners.phone END,
               display_name = CASE WHEN excluded.display_name != '' THEN excluded.display_name ELSE crm_dedup_owners.display_name END,
               note = excluded.note,
               locked_at = excluded.locked_at`,
            [key, keyType, params.primaryOwnerZaloId, String(params.contactId || ''), normPhone, String(params.displayName || ''), String(params.note || ''), Date.now()],
        );
        db.save();
        return { success: true, normalizedKey: key };
    }

    public releasePrimaryOwner(normalizedKey: string): { success: boolean } {
        const db = DatabaseService.getInstance();
        db.run(`DELETE FROM crm_dedup_owners WHERE normalized_key = ?`, [normalizedKey]);
        db.save();
        return { success: true };
    }

    public listPrimaryOwners(): any[] {
        const db = DatabaseService.getInstance();
        return (db as any).query(
            `SELECT o.*, COALESCE(a.full_name, o.primary_owner_zalo_id) AS owner_name
             FROM crm_dedup_owners o
             LEFT JOIN accounts a ON a.zalo_id = o.primary_owner_zalo_id
             ORDER BY o.locked_at DESC LIMIT 300`,
        ) || [];
    }

    /**
     * Check if another active account in Zago Care already messaged, locked, or is caring for this contact/phone
     * within the configured dedup window.
     */
    public checkCrossAccountDuplicate(params: {
        senderZaloId: string;
        contactId: string;
        phone?: string;
    }): {
        isDuplicate: boolean;
        otherAccountId?: string;
        otherAccountName?: string;
        lastContactedAt?: number;
        source?: 'owner_lock' | 'message' | 'phone' | 'campaign';
        reason?: string;
    } {
        const cfg = this.getDedupConfig();
        if (!cfg.enabled) return { isDuplicate: false };

        const db = DatabaseService.getInstance();
        const cutoff = Date.now() - cfg.windowDays * 24 * 60 * 60 * 1000;
        const normPhone = normalizePhoneDigits(params.phone);

        try {
            // 0. Check explicit primary-owner lock (`crm_dedup_owners`)
            const candidateKeys = [`uid:${String(params.contactId || '').trim()}`];
            if (normPhone && normPhone.length >= 9) candidateKeys.unshift(`phone:${normPhone.slice(-9)}`);
            const ph = candidateKeys.map(() => '?').join(',');
            const ownerLock = (db as any).queryOne(
                `SELECT o.primary_owner_zalo_id, o.locked_at, COALESCE(a.full_name, o.primary_owner_zalo_id) AS acc_name
                 FROM crm_dedup_owners o
                 LEFT JOIN accounts a ON a.zalo_id = o.primary_owner_zalo_id
                 WHERE o.normalized_key IN (${ph}) AND o.primary_owner_zalo_id != ?
                 LIMIT 1`,
                [...candidateKeys, params.senderZaloId],
            );
            if (ownerLock?.primary_owner_zalo_id) {
                const accLabel = ownerLock.acc_name || ownerLock.primary_owner_zalo_id;
                return {
                    isDuplicate: true,
                    otherAccountId: String(ownerLock.primary_owner_zalo_id),
                    otherAccountName: String(accLabel),
                    lastContactedAt: Number(ownerLock.locked_at) || 0,
                    source: 'owner_lock',
                    reason: `Khách đã được khoá phụ trách bởi tài khoản "${accLabel}".`,
                };
            }

            // 1. Check recent outgoing messages from OTHER accounts to same thread_id
            const msgHit = (db as any).queryOne(
                `SELECT m.owner_zalo_id, MAX(m.timestamp) AS last_ts, COALESCE(a.full_name, m.owner_zalo_id) AS acc_name
                 FROM messages m
                 LEFT JOIN accounts a ON a.zalo_id = m.owner_zalo_id
                 WHERE m.thread_id = ?
                   AND m.owner_zalo_id != ?
                   AND m.is_sent = 1
                   AND m.timestamp >= ?
                 GROUP BY m.owner_zalo_id
                 ORDER BY last_ts DESC
                 LIMIT 1`,
                [params.contactId, params.senderZaloId, cutoff],
            );
            if (msgHit?.owner_zalo_id) {
                const accLabel = msgHit.acc_name || msgHit.owner_zalo_id;
                return {
                    isDuplicate: true,
                    otherAccountId: String(msgHit.owner_zalo_id),
                    otherAccountName: String(accLabel),
                    lastContactedAt: Number(msgHit.last_ts) || 0,
                    source: 'message',
                    reason: `Trùng khách: tài khoản "${accLabel}" đã nhắn khách này trong ${cfg.windowDays} ngày qua.`,
                };
            }

            // 2. Check by phone number across contacts of OTHER accounts (fixed column contact_id + subquery filter)
            if (normPhone && normPhone.length >= 9) {
                const phoneSuffix = normPhone.slice(-9);
                const contactHit = (db as any).queryOne(
                    `SELECT c.owner_zalo_id, c.contact_id, COALESCE(a.full_name, c.owner_zalo_id) AS acc_name,
                            MAX(m.timestamp) AS last_ts
                     FROM contacts c
                     INNER JOIN messages m ON m.owner_zalo_id = c.owner_zalo_id AND m.thread_id = c.contact_id AND m.is_sent = 1 AND m.timestamp >= ?
                     LEFT JOIN accounts a ON a.zalo_id = c.owner_zalo_id
                     WHERE c.owner_zalo_id != ?
                       AND REPLACE(REPLACE(REPLACE(COALESCE(c.phone, ''), ' ', ''), '-', ''), '+', '') LIKE ?
                     GROUP BY c.owner_zalo_id, c.contact_id
                     ORDER BY last_ts DESC
                     LIMIT 1`,
                    [cutoff, params.senderZaloId, `%${phoneSuffix}`],
                );
                if (contactHit?.owner_zalo_id) {
                    const accLabel = contactHit.acc_name || contactHit.owner_zalo_id;
                    return {
                        isDuplicate: true,
                        otherAccountId: String(contactHit.owner_zalo_id),
                        otherAccountName: String(accLabel),
                        lastContactedAt: Number(contactHit.last_ts) || 0,
                        source: 'phone',
                        reason: `Trùng SĐT (${normPhone}): tài khoản "${accLabel}" đang chăm sóc khách này.`,
                    };
                }
            }

            // 3. Check in-flight or recent campaign rows on OTHER accounts
            const campHit = (db as any).queryOne(
                `SELECT cc.owner_zalo_id, cc.sent_at, COALESCE(a.full_name, cc.owner_zalo_id) AS acc_name
                 FROM crm_campaign_contacts cc
                 LEFT JOIN accounts a ON a.zalo_id = cc.owner_zalo_id
                 WHERE cc.contact_id = ?
                   AND cc.owner_zalo_id != ?
                   AND (cc.status = 'sending' OR (cc.status = 'sent' AND cc.sent_at >= ?))
                 ORDER BY cc.sent_at DESC
                 LIMIT 1`,
                [params.contactId, params.senderZaloId, cutoff],
            );
            if (campHit?.owner_zalo_id) {
                const accLabel = campHit.acc_name || campHit.owner_zalo_id;
                return {
                    isDuplicate: true,
                    otherAccountId: String(campHit.owner_zalo_id),
                    otherAccountName: String(accLabel),
                    lastContactedAt: Number(campHit.sent_at) || 0,
                    source: 'campaign',
                    reason: `Trùng chiến dịch: tài khoản "${accLabel}" đã/đang gửi chiến dịch cho khách này.`,
                };
            }
        } catch (err: any) {
            Logger.warn(`[AccountProtection] checkCrossAccountDuplicate error: ${err?.message || err}`);
        }

        return { isDuplicate: false };
    }

    /** Scan SQLite for customers currently messaged by >= 2 different staff accounts (by UID or normalized phone). */
    public scanCrossAccountDuplicates(limit = 50): DuplicateContactHit[] {
        const db = DatabaseService.getInstance();
        const cfg = this.getDedupConfig();
        const cutoff = Date.now() - Math.max(cfg.windowDays, 30) * 24 * 60 * 60 * 1000;
        const results: DuplicateContactHit[] = [];
        const seenKeys = new Set<string>();

        try {
            // 1. Duplicates by shared thread_id
            const dupThreads = (db as any).query(
                `SELECT thread_id, COUNT(DISTINCT owner_zalo_id) AS acc_count, MAX(timestamp) AS max_ts
                 FROM messages
                 WHERE is_sent = 1 AND timestamp >= ?
                 GROUP BY thread_id
                 HAVING acc_count >= 2
                 ORDER BY max_ts DESC
                 LIMIT ?`,
                [cutoff, limit],
            ) as Array<{ thread_id: string; acc_count: number; max_ts: number }>;

            for (const row of dupThreads || []) {
                const details = (db as any).query(
                    `SELECT m.owner_zalo_id, COALESCE(a.full_name, m.owner_zalo_id) AS account_name,
                            MAX(m.timestamp) AS last_sent_at, COUNT(*) AS msg_count
                     FROM messages m
                     LEFT JOIN accounts a ON a.zalo_id = m.owner_zalo_id
                     WHERE m.thread_id = ? AND m.is_sent = 1 AND m.timestamp >= ?
                     GROUP BY m.owner_zalo_id
                     ORDER BY last_sent_at DESC`,
                    [row.thread_id, cutoff],
                ) as Array<{ owner_zalo_id: string; account_name: string; last_sent_at: number; msg_count: number }>;

                let displayName = row.thread_id;
                let phone = '';
                try {
                    const c = (db as any).queryOne(
                        `SELECT display_name, alias, phone FROM contacts WHERE contact_id = ? AND display_name != '' LIMIT 1`,
                        [row.thread_id],
                    );
                    if (c) {
                        displayName = String(c.display_name || c.alias || row.thread_id);
                        phone = String(c.phone || '');
                    }
                } catch {}

                seenKeys.add(`uid:${row.thread_id}`);
                const normP = normalizePhoneDigits(phone);
                if (normP.length >= 9) seenKeys.add(`phone:${normP.slice(-9)}`);

                results.push({
                    contact_id: row.thread_id,
                    phone,
                    display_name: displayName,
                    accounts: (details || []).map((d) => ({
                        owner_zalo_id: String(d.owner_zalo_id),
                        account_name: String(d.account_name || d.owner_zalo_id),
                        last_sent_at: Number(d.last_sent_at) || 0,
                        msg_count: Number(d.msg_count) || 0,
                    })),
                });
            }

            // 2. Duplicates by normalized phone across different accounts
            if (results.length < limit) {
                const phoneRows = (db as any).query(
                    `SELECT SUBSTR(REPLACE(REPLACE(REPLACE(COALESCE(c.phone, ''), ' ', ''), '-', ''), '+', ''), -9) AS psuf,
                            COUNT(DISTINCT c.owner_zalo_id) AS acc_count,
                            MAX(c.phone) AS sample_phone,
                            MAX(c.contact_id) AS sample_cid,
                            MAX(COALESCE(NULLIF(c.alias, ''), NULLIF(c.display_name, ''), c.contact_id)) AS sample_name
                     FROM contacts c
                     WHERE LENGTH(REPLACE(REPLACE(REPLACE(COALESCE(c.phone, ''), ' ', ''), '-', ''), '+', '')) >= 9
                     GROUP BY psuf
                     HAVING acc_count >= 2
                     LIMIT ?`,
                    [limit - results.length],
                ) as Array<{ psuf: string; sample_phone: string; sample_cid: string; sample_name: string }>;

                for (const p of phoneRows || []) {
                    if (!p.psuf || seenKeys.has(`phone:${p.psuf}`)) continue;
                    const accs = (db as any).query(
                        `SELECT c.owner_zalo_id, COALESCE(a.full_name, c.owner_zalo_id) AS account_name,
                                MAX(c.last_message_time) AS last_sent_at, COUNT(*) AS msg_count
                         FROM contacts c
                         LEFT JOIN accounts a ON a.zalo_id = c.owner_zalo_id
                         WHERE SUBSTR(REPLACE(REPLACE(REPLACE(COALESCE(c.phone, ''), ' ', ''), '-', ''), '+', ''), -9) = ?
                         GROUP BY c.owner_zalo_id`,
                        [p.psuf],
                    ) as Array<{ owner_zalo_id: string; account_name: string; last_sent_at: number; msg_count: number }>;
                    if ((accs || []).length < 2) continue;
                    results.push({
                        contact_id: p.sample_cid,
                        phone: p.sample_phone,
                        display_name: p.sample_name || p.sample_phone,
                        accounts: accs.map((d) => ({
                            owner_zalo_id: String(d.owner_zalo_id),
                            account_name: String(d.account_name || d.owner_zalo_id),
                            last_sent_at: Number(d.last_sent_at) || 0,
                            msg_count: Number(d.msg_count) || 0,
                        })),
                    });
                }
            }
            return results;
        } catch (err: any) {
            Logger.warn(`[AccountProtection] scanCrossAccountDuplicates error: ${err?.message || err}`);
            return [];
        }
    }
}

export default AccountProtectionService;
