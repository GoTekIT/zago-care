import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import FacebookConnectionManager from '../../utils/connection/FacebookConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';
import { parseMarkup } from './message-markup';
import { sendCampaignBlock } from './campaignBlockSender';
import AccountProtectionService from './AccountProtectionService';
import { smartSpinCampaignMessage } from './campaignSmartSpin';
import { applyCampaignSuccessLabels } from './campaignLabels';
import {
  genderText,
  genderTextFromProfile,
  recipientPhone,
  resolveCampaignPhone,
  substituteCampaignVars,
  type CampaignVars,
} from '../../shared/crm/campaignVars';
import { DEFAULT_CAMPAIGN_SEND_OPTIONS, readCampaignSendOptions, type CampaignSendOptions } from '../../shared/crm/campaignSendPlan';
import { CAMPAIGN_MIN_CONTACT_DELAY_SECONDS, effectiveContactDelayRange } from '../../shared/crm/campaignDelay';
import { summarizeMixedOutcome, type MixedActionOutcome } from '../../shared/crm/campaignOutcome';
import { campaignAutoResumeAt, campaignAutoStopReason, campaignFlag, shouldAutoStopCampaign } from '../../shared/crm/campaignAutoStop';
import { ACCOUNT_MAX_CONCURRENT_THREADS, normalizeCampaignThreads } from '../../shared/crm/campaignThreads';
import {
  classifyPlatformRateLimit,
  computeNextDayResetAt,
  type PlatformRateLimitRecord,
  type PlatformRateLimitType,
} from '../../shared/crm/platformRateLimit';
import {
  classifyCampaignContactIssue,
  isLockedAccountName,
  isLockedAccountProfile,
} from '../../shared/crm/campaignContactHealth';
import type { CRMCampaign, CRMCampaignContact } from '../../models';
import { automationsPausedAfterRestore } from '../cloudflare/restoreGate';
import { tr } from '../../shared/i18n';

/**
 * CRMQueueService - runs in the main process
 * Multi-campaign & multi-thread concurrent dispatcher:
 * - Multiple active campaigns on the same account run in parallel (round-robin fair scheduling; one campaign never blocks another).
 * - Each campaign can also run 1..10 concurrent worker threads (`max_threads`), with atomic DB contact claiming (`pending` → `sending`)
 *   so two threads can never double-send the same contact.
 * - Token bucket per account: max 60 messages/hour, refill 1 token every 60s (reserved atomically before spawning each worker).
 * - Auto-stops after N contacts fail in a row (set per campaign, default: never stop): trackFailureStreak; "Mai gửi tiếp" (Resume tomorrow):
 *   scheduleAutoResume.
 */
class CRMQueueService {
    private static instance: CRMQueueService;
    private timers: Map<string, ReturnType<typeof setInterval>> = new Map();
    private lastSentAt: Map<string, number> = new Map();
    // Concurrent worker tracking per account and per campaign
    private inFlightByAccount: Map<string, number> = new Map();
    private inFlightByCampaign: Map<number, number> = new Map();
    private busySlotsByCampaign: Map<number, Set<number>> = new Map();
    private campaignSlotReadyAt: Map<number, number[]> = new Map();
    private activeCampaignCountByAccount: Map<string, number> = new Map();
    private dailyPausedByAccount: Map<string, boolean> = new Map();
    // Round-robin offset per account so no single campaign starves others when tokens/slots are tight
    private roundRobinCursor: Map<string, number> = new Map();
    // Token bucket: max 60/hour - refill 1 token every 60s
    private tokens: Map<string, number> = new Map();
    private lastRefillAt: Map<string, number> = new Map();
    // Daily limit tracking: campaignId → paused due to daily limit
    private dailyPausedCampaigns: Map<number, boolean> = new Map();
    // Manual override: campaignId → timestamp until which daily limit & daily start time are bypassed ("Reset giới hạn & Tiếp tục ngay")
    private dailyLimitBypassUntil: Map<number, number> = new Map();
    // Auto-stop "Mai gửi tiếp" (Resume tomorrow): one timer for the campaign that needs to run again soonest (all accounts)
    private autoResumeTimer: ReturnType<typeof setTimeout> | null = null;
    // Multi-account rotation & failover state
    private accountCooldownUntil: Map<string, number> = new Map();
    private rotationCursorByCampaign: Map<number, number> = new Map();
    private failoverAttemptsByContact: Map<number, number> = new Map();
    /** Tracks consecutive "Không thể nhận tin nhắn từ bạn." errors per (zaloId:campaignId) to detect Zalo soft-throttle early. */
    private strangerSoftBlockStreak: Map<string, number> = new Map();
    /** Tracks consecutive rate-limit / burst errors per (zaloId:campaignId) to pause cleanly before burning contacts. */
    private rateLimitStreakByCampaign: Map<string, number> = new Map();
    private campaignRatePauseUntil: Map<number, number> = new Map();
    // Auto follow-up drip scheduler
    private followupTimer: ReturnType<typeof setInterval> | null = null;
    private followupRunning = false;

    public readonly MAX_TOKENS = 60;
    private readonly REFILL_INTERVAL_MS = 60 * 1000;  // 1 minute / token → 60/hour
    private readonly CHECK_INTERVAL_MS = 2000;          // check every 2s for responsive multi-thread dispatch
    private readonly PHONE_RESOLVE_TIMEOUT_MS = 15_000; // timeout for resolving the phone → avoid hanging forever
    private readonly AUTO_RESUME_RECHECK_MS = 60 * 60 * 1000; // machine asleep / clock changed: the wake-up timer re-checks at least once an hour

    public static getInstance(): CRMQueueService {
        if (!CRMQueueService.instance) CRMQueueService.instance = new CRMQueueService();
        return CRMQueueService.instance;
    }

    /** Start (or immediately wake) the dispatcher for the account */
    public startForAccount(zaloId: string): void {
        if (this.timers.has(zaloId)) {
            // Queue is already running (e.g., another campaign is active) → immediately dispatch newly activated campaign in parallel
            void this.dispatch(zaloId);
            return;
        }
        Logger.log(`[CRMQueue] ▶ Starting multi-thread queue for ${zaloId}`);
        // Recover any contacts left stuck in 'sending' if no workers are currently running for this account
        if ((this.inFlightByAccount.get(zaloId) ?? 0) === 0) {
            try {
                const reset = DatabaseService.getInstance().resetStuckSendingContacts(zaloId);
                if (reset > 0) Logger.warn(`[CRMQueue] Recovered ${reset} stuck 'sending' contacts for ${zaloId}`);
            } catch {}
        }
        if (!this.tokens.has(zaloId)) {
            this.tokens.set(zaloId, this.MAX_TOKENS);
            this.lastRefillAt.set(zaloId, Date.now());
        } else {
            // The queue ran before → refill now based on the time elapsed
            this.refillTokens(zaloId);
        }
        const timer = setInterval(() => { void this.dispatch(zaloId); }, this.CHECK_INTERVAL_MS);
        this.timers.set(zaloId, timer);
        // Kick off immediately instead of waiting for the first interval tick
        void this.dispatch(zaloId);
    }

    /** Stop the dispatcher for the account */
    public stopForAccount(zaloId: string): void {
        const timer = this.timers.get(zaloId);
        if (timer) { clearInterval(timer); this.timers.delete(zaloId); }
        // Clean up satellite maps to prevent unbounded memory growth
        this.lastSentAt.delete(zaloId);
        this.inFlightByAccount.delete(zaloId);
        this.activeCampaignCountByAccount.delete(zaloId);
        this.dailyPausedByAccount.delete(zaloId);
        this.roundRobinCursor.delete(zaloId);
        this.tokens.delete(zaloId);
        this.lastRefillAt.delete(zaloId);
        Logger.log(`[CRMQueue] ⏹ Stopped queue for ${zaloId}`);
        // Notify renderer so the status bar disappears
        EventBroadcaster.emit('crm:queueStatus', {
            zaloId,
            type: 'stopped',
            running: false,
            tokens: this.tokens.get(zaloId) ?? this.MAX_TOKENS,
            maxTokens: this.MAX_TOKENS,
            lastSentAt: this.lastSentAt.get(zaloId) ?? 0,
            activeThreads: 0,
            activeCampaigns: 0,
        });
    }

    /** Stop if no campaign is active any more (and no in-flight threads remain) */
    public checkAndStopIfIdle(zaloId: string): void {
        if ((this.inFlightByAccount.get(zaloId) ?? 0) > 0) return;
        const hasActive = DatabaseService.getInstance().hasActiveCampaigns(zaloId);
        if (!hasActive) this.stopForAccount(zaloId);
    }

    public getStatus(zaloId: string): {
        running: boolean;
        tokens: number;
        maxTokens: number;
        lastSentAt: number;
        dailyPaused: boolean;
        activeThreads: number;
        activeCampaigns: number;
        nextTokenResetAt: number;
    } {
        return {
            running: this.timers.has(zaloId),
            tokens: this.tokens.get(zaloId) ?? this.MAX_TOKENS,
            maxTokens: this.MAX_TOKENS,
            lastSentAt: this.lastSentAt.get(zaloId) ?? 0,
            dailyPaused: this.dailyPausedByAccount.get(zaloId) ?? false,
            activeThreads: this.inFlightByAccount.get(zaloId) ?? 0,
            activeCampaigns: this.activeCampaignCountByAccount.get(zaloId) ?? 0,
            nextTokenResetAt: (this.tokens.get(zaloId) ?? this.MAX_TOKENS) <= 0
                ? (this.lastRefillAt.get(zaloId) || Date.now()) + this.REFILL_INTERVAL_MS
                : 0,
        };
    }

    /** Restart all active campaigns (after the app restarts) */
    public resumeActiveCampaigns(): void {
        // Just restored the DB from Cloudflare: wait for the user to confirm the old machine is off before running again (avoid sending twice).
        if (automationsPausedAfterRestore()) {
            Logger.warn('[CRMQueue] resumeActiveCampaigns skipped: automations paused after restore');
            return;
        }
        try {
            // Reset any contacts left in 'sending' from a previous crash/restart
            const recovered = DatabaseService.getInstance().resetStuckSendingContacts();
            if (recovered > 0) Logger.warn(`[CRMQueue] Recovered ${recovered} stuck 'sending' contacts on startup`);
            // "Mai gửi tiếp" (Resume tomorrow): an auto-stopped campaign whose re-run time passed while the app was off → run now; otherwise schedule a timer
            this.resumeDueCampaigns();
            const owners = DatabaseService.getInstance().getActiveCampaignOwners();
            for (const zaloId of owners) {
                Logger.log(`[CRMQueue] Resuming queue for ${zaloId}`);
                this.startForAccount(zaloId);
            }
        } catch (err: any) {
            Logger.warn(`[CRMQueue] resumeActiveCampaigns: ${err.message}`);
        }
    }

    /** Schedule the earliest re-run of the auto-stopped "Mai gửi tiếp" (Resume tomorrow) campaign (called after an auto-stop and when the app opens). */
    private scheduleAutoResume(): void {
        if (this.autoResumeTimer) { clearTimeout(this.autoResumeTimer); this.autoResumeTimer = null; }
        let next = 0;
        try { next = DatabaseService.getInstance().nextCampaignAutoResumeAt(); } catch { return; }
        if (!next) return;
        const wait = Math.min(Math.max(next - Date.now(), 1000), this.AUTO_RESUME_RECHECK_MS);
        this.autoResumeTimer = setTimeout(() => { this.autoResumeTimer = null; this.resumeDueCampaigns(); }, wait);
        // Do not keep the app alive on exit (like the queue timers, which are cleaned up when the app closes)
        (this.autoResumeTimer as any)?.unref?.();
    }

    /** Re-run the auto-stopped "Mai gửi tiếp" (Resume tomorrow) campaign that is due, then schedule the next one. */
    private resumeDueCampaigns(): void {
        // Just restored the DB: wait for the user to confirm (resumeAutomationsAfterRestore calls resumeActiveCampaigns again)
        if (automationsPausedAfterRestore()) return;
        try {
            const db = DatabaseService.getInstance();
            for (const campaign of db.getDueAutoResumeCampaigns(Date.now())) {
                if (!db.resumeAutoStoppedCampaign(campaign.id)) continue;
                db.save();
                Logger.log(`[CRMQueue] ▶ Campaign ${campaign.id} resumed the day after its auto-stop`);
                EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: campaign.owner_zalo_id, campaignId: campaign.id, status: 'active' });
                this.startForAccount(campaign.owner_zalo_id);
            }
        } catch (err: any) {
            Logger.warn(`[CRMQueue] resumeDueCampaigns: ${err.message}`);
        }
        this.scheduleAutoResume();
    }

    private refillTokens(zaloId: string): void {
        const now = Date.now();
        const lastRefill = this.lastRefillAt.get(zaloId) || now;
        const elapsed = now - lastRefill;
        const tokensToAdd = Math.floor(elapsed / this.REFILL_INTERVAL_MS);
        if (tokensToAdd > 0) {
            const current = this.tokens.get(zaloId) ?? 0;
            this.tokens.set(zaloId, Math.min(this.MAX_TOKENS, current + tokensToAdd));
            this.lastRefillAt.set(zaloId, lastRefill + tokensToAdd * this.REFILL_INTERVAL_MS);
        }
    }

    private ensureCampaignSlots(campaignId: number, maxThreads: number): number[] {
        let slots = this.campaignSlotReadyAt.get(campaignId);
        if (!slots) {
            slots = new Array<number>(maxThreads).fill(0);
            this.campaignSlotReadyAt.set(campaignId, slots);
            return slots;
        }
        if (slots.length < maxThreads) {
            while (slots.length < maxThreads) slots.push(0);
        } else if (slots.length > maxThreads) {
            slots.length = maxThreads;
        }
        return slots;
    }

    private getBusySlots(campaignId: number): Set<number> {
        let set = this.busySlotsByCampaign.get(campaignId);
        if (!set) {
            set = new Set<number>();
            this.busySlotsByCampaign.set(campaignId, set);
        }
        return set;
    }

    public startFollowupScheduler(): void {
        if (this.followupTimer) return;
        this.followupTimer = setInterval(() => {
            void this.processDueFollowups();
        }, 60_000);
        (this.followupTimer as any)?.unref?.();
        // Also do an initial delayed check 15s after startup
        const initTimer = setTimeout(() => { void this.processDueFollowups(); }, 15_000);
        (initTimer as any)?.unref?.();
        Logger.log('[CRMQueue] ▶ Started Auto Follow-up Drip scheduler (60s interval)');
    }

    public stopFollowupScheduler(): void {
        if (this.followupTimer) {
            clearInterval(this.followupTimer);
            this.followupTimer = null;
        }
    }

    public async processDueFollowups(): Promise<void> {
        if (this.followupRunning || automationsPausedAfterRestore()) return;
        this.followupRunning = true;
        try {
            const db = DatabaseService.getInstance();
            const dueList = db.getDueCRMFollowups(Date.now(), 20);
            if (!dueList.length) return;

            let mutated = false;
            for (const f of dueList) {
                try {
                    if (!db.claimCRMFollowupAtomic(Number(f.id))) {
                        continue;
                    }
                    if (db.isFollowupDnc(f.owner_zalo_id, f.contact_id)) {
                        db.updateCRMFollowupStatus(f.id, 'skipped_replied', 'Khách nằm trong danh sách DNC (từ chối nhận tin)');
                        mutated = true;
                        continue;
                    }
                    if (Number(f.followup_stop_on_reply ?? 1) === 1 && db.hasIncomingReplySince(f.owner_zalo_id, f.contact_id, f.trigger_sent_at, f.channel)) {
                        db.updateCRMFollowupStatus(f.id, 'skipped_replied');
                        mutated = true;
                        Logger.log(`[CRMQueue] Follow-up #${f.id} skipped (customer ${f.contact_id} already replied)`);
                        continue;
                    }

                    const ch = f.channel || 'zalo';
                    let api: any = null;
                    if (ch === 'zalo') {
                        api = ConnectionManager.getConnection(f.owner_zalo_id)?.api;
                        if (!api) {
                            db.run(`UPDATE crm_followups SET status = 'pending' WHERE id = ?`, [f.id]);
                            continue; // Account offline — retry later
                        }
                    } else if (ch === 'facebook') {
                        const fb = FacebookConnectionManager.get(f.owner_zalo_id);
                        if (!fb?.isConnected?.()) {
                            db.run(`UPDATE crm_followups SET status = 'pending' WHERE id = ?`, [f.id]);
                            continue;
                        }
                    }

                    let messageToSend = f.message;
                    if (ch === 'zalo' || ch === 'facebook' || ch.startsWith('telegram')) {
                        try {
                            const AIFollowupService = require('../ai/AIFollowupService').default;
                            const stepDay = Math.max(1, Math.round((Date.now() - (Number(f.trigger_sent_at) || Date.now())) / 86_400_000));
                            const drafted = await AIFollowupService.getInstance().draftContextualMessage({
                                ownerZaloId: f.owner_zalo_id,
                                contactId: f.contact_id,
                                displayName: f.display_name,
                                stepDay,
                                templateMessage: f.message,
                                useAiContext: true,
                                allowWebAi: false,
                            });
                            if (drafted?.shouldCancelOptOut) {
                                db.addFollowupDnc({ ownerZaloId: f.owner_zalo_id, contactId: f.contact_id, reason: drafted.contextSnapshot });
                                db.updateCRMFollowupStatus(f.id, 'skipped_replied', 'Khách từ chối nhận tin');
                                mutated = true;
                                Logger.log(`[CRMQueue] Follow-up #${f.id} cancelled (customer ${f.contact_id} opted out)`);
                                continue;
                            }
                            if (drafted?.message && drafted.message.trim().length >= 8) {
                                messageToSend = drafted.message.trim();
                            }
                        } catch {
                            // Never bypass DNC / opt-out on draft failure
                            if (db.isFollowupDnc(f.owner_zalo_id, f.contact_id)) {
                                db.updateCRMFollowupStatus(f.id, 'skipped_replied', 'Khách nằm trong danh sách DNC');
                                mutated = true;
                                continue;
                            }
                        }
                    }

                    await sendCampaignBlock(
                        { text: messageToSend, images: [], videos: [], files: [] },
                        messageToSend,
                        {
                            channel: ch,
                            accountId: f.owner_zalo_id,
                            threadId: f.contact_id,
                            threadType: 0,
                            zaloApi: api,
                            options: DEFAULT_CAMPAIGN_SEND_OPTIONS,
                        },
                    );
                    db.updateCRMFollowupStatus(f.id, 'sent');
                    db.saveSendLog({
                        owner_zalo_id: f.owner_zalo_id,
                        channel: ch as any,
                        contact_id: f.contact_id,
                        display_name: f.display_name || '',
                        phone: '',
                        contact_type: 'user',
                        campaign_id: f.campaign_id,
                        message: `[Follow-up] ${messageToSend}`,
                        status: 'sent',
                        error: '',
                        send_type: 'followup',
                        sent_at: Date.now(),
                    });
                    mutated = true;
                    Logger.log(`[CRMQueue] Follow-up #${f.id} sent → ${f.contact_id} (campaign #${f.campaign_id})`);
                    EventBroadcaster.emit('crm:campaignChanged', { action: 'followupSent', ownerZaloId: f.owner_zalo_id, campaignId: f.campaign_id });
                } catch (err: any) {
                    const errMsg = err?.message || String(err);
                    db.updateCRMFollowupStatus(f.id, 'failed', errMsg);
                    mutated = true;
                    Logger.warn(`[CRMQueue] Follow-up #${f.id} failed → ${f.contact_id}: ${errMsg}`);
                }
            }
            if (mutated) db.save();
        } catch (err: any) {
            Logger.warn(`[CRMQueue] processDueFollowups: ${err?.message || err}`);
        } finally {
            this.followupRunning = false;
        }
    }

    /** Parse deduplicated account pool for a campaign: [owner_zalo_id, ...rotation_account_ids] */
    public getRotationPool(campaign: CRMCampaign): string[] {
        const pool: string[] = [];
        if (campaign.owner_zalo_id) pool.push(String(campaign.owner_zalo_id));
        const raw = campaign.rotation_account_ids;
        if (raw) {
            try {
                const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                if (Array.isArray(parsed)) {
                    for (const id of parsed) {
                        const s = String(id || '').trim();
                        if (s && !pool.includes(s)) pool.push(s);
                    }
                }
            } catch {}
        }
        return pool;
    }

    /** Check whether a Zalo account is online and not in rate-limit cooldown */
    public isAccountHealthyForSend(accountId: string, channel: string, nowMs = Date.now()): boolean {
        const coolUntil = this.accountCooldownUntil.get(accountId) || 0;
        if (coolUntil > nowMs) return false;
        if (channel === 'zalo') {
            return Boolean(ConnectionManager.getConnection(accountId)?.api);
        }
        if (channel === 'facebook') {
            return Boolean(FacebookConnectionManager.get(accountId)?.isConnected?.());
        }
        return true;
    }

    /** Pick the next healthy account in the campaign's rotation pool via round-robin */
    private resolveSendingAccount(campaign: CRMCampaign, channel: string): string | null {
        const pool = this.getRotationPool(campaign);
        if (pool.length <= 1) {
            return this.isAccountHealthyForSend(campaign.owner_zalo_id, channel) ? campaign.owner_zalo_id : null;
        }
        const campaignId = campaign.id!;
        const startIdx = (this.rotationCursorByCampaign.get(campaignId) ?? 0) % pool.length;
        for (let i = 0; i < pool.length; i++) {
            const idx = (startIdx + i) % pool.length;
            const candidate = pool[idx];
            if (this.isAccountHealthyForSend(candidate, channel)) {
                this.rotationCursorByCampaign.set(campaignId, (idx + 1) % pool.length);
                return candidate;
            }
        }
        return null;
    }

    /** Mark an account in cooldown and check whether another healthy failover account exists */
    private markAccountCooldownAndCheckFailover(
        sendingAccountId: string,
        campaign: CRMCampaign,
        channel: string,
        resetAt: number,
    ): boolean {
        const now = Date.now();
        const cooldownMs = resetAt > now
            ? Math.min(Math.max(resetAt - now, 15 * 60 * 1000), 6 * 60 * 60 * 1000)
            : 30 * 60 * 1000;
        this.accountCooldownUntil.set(sendingAccountId, now + cooldownMs);

        const pool = this.getRotationPool(campaign);
        if (pool.length <= 1) return false;
        return pool.some((id) => id !== sendingAccountId && this.isAccountHealthyForSend(id, channel, now));
    }

    private cleanupCampaignState(campaignId: number): void {
        this.campaignSlotReadyAt.delete(campaignId);
        this.busySlotsByCampaign.delete(campaignId);
        this.inFlightByCampaign.delete(campaignId);
        this.dailyPausedCampaigns.delete(campaignId);
        this.dailyLimitBypassUntil.delete(campaignId);
        this.campaignRatePauseUntil.delete(campaignId);
        for (const key of Array.from(this.rateLimitStreakByCampaign.keys())) {
            if (key.endsWith(`:${campaignId}`)) this.rateLimitStreakByCampaign.delete(key);
        }
        this.rotationCursorByCampaign.delete(campaignId);
    }

    /**
     * Immediately reset rate limits / cooldowns / hourly tokens / daily pauses for an account (or specific campaign)
     * and resume execution right away without waiting for hourly or midnight reset.
     */
    public resetLimitsAndResume(params: {
        zaloId: string;
        limitId?: number;
        campaignId?: number;
        resumeCampaigns?: boolean;
    }): { resolvedCount: number; resumedCampaigns: number; tokens: number } {
        const { zaloId, limitId, campaignId, resumeCampaigns = true } = params;
        const db = DatabaseService.getInstance();
        const now = Date.now();

        // 1. Refill hourly token bucket to full capacity & clear account cooldown
        this.tokens.set(zaloId, this.MAX_TOKENS);
        this.lastRefillAt.set(zaloId, now);
        this.accountCooldownUntil.delete(zaloId);
        this.dailyPausedByAccount.set(zaloId, false);

        // End of local day for manual daily-limit bypass
        const endOfDay = new Date(now);
        endOfDay.setHours(23, 59, 59, 999);
        const bypassUntil = endOfDay.getTime();

        // 2. Resolve DB platform_rate_limits records
        const resolvedCount = db.resolvePlatformRateLimits(zaloId, { limitId, campaignId });

        // 3. Clear campaign cooldowns, bypass today's daily limit, and resume paused/auto-stopped campaigns if requested
        let resumedCampaigns = 0;
        const allCampaigns = db.getCRMCampaigns(zaloId) || [];
        const targetCampaigns = campaignId
            ? allCampaigns.filter((c) => c.id === campaignId)
            : allCampaigns;

        for (const c of targetCampaigns) {
            if (!c.id) continue;
            // Clear rotation pool cooldowns
            for (const accId of this.getRotationPool(c)) {
                this.accountCooldownUntil.delete(accId);
            }
            this.dailyPausedCampaigns.delete(c.id);
            this.dailyLimitBypassUntil.set(c.id, bypassUntil);
            // Zero out thread wait slots so next dispatch fires immediately
            const slots = this.campaignSlotReadyAt.get(c.id);
            if (slots) slots.fill(0);

            if (resumeCampaigns) {
                const hasPending = (Number(c.pending_count) || 0) > 0;
                const isAutoStopped = Boolean(c.auto_stop_reason) || (Number(c.auto_resume_at) || 0) > 0;
                if (c.status === 'active') {
                    db.clearCampaignAutoStop(c.id);
                } else if (hasPending && (c.status === 'paused' && (isAutoStopped || Boolean(campaignId)))) {
                    db.clearCampaignAutoStop(c.id);
                    db.updateCRMCampaignStatus(c.id, 'active');
                    resumedCampaigns++;
                    EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId: c.id, status: 'active' });
                }
            }
        }
        db.save();

        // Clear any consecutive stranger soft-throttle streak for this account
        for (const k of Array.from(this.strangerSoftBlockStreak.keys())) {
            if (k.startsWith(`${zaloId}:`)) this.strangerSoftBlockStreak.delete(k);
        }

        // 4. Wake dispatcher immediately if any active campaign exists
        const hasActive = db.hasActiveCampaigns(zaloId);
        if (hasActive) {
            this.startForAccount(zaloId);
        }
        this.broadcastStatus(zaloId, hasActive ? 'running' : 'reset');
        EventBroadcaster.emit('crm:rateLimitHit', { zaloId, resolved: true, limitId: limitId ?? null, campaignId: campaignId ?? null });
        Logger.log(`[CRMQueue] ⚡ Manual limit reset for ${zaloId} (resolved=${resolvedCount}, resumedCampaigns=${resumedCampaigns}, tokens=${this.MAX_TOKENS})`);
        return { resolvedCount, resumedCampaigns, tokens: this.MAX_TOKENS };
    }

    /**
     * Re-queue failed (or specific) contacts of a campaign back to 'pending', reset any blocking limits,
     * and optionally start/resume the campaign immediately.
     */
    public retryFailedContacts(params: {
        zaloId: string;
        campaignId: number;
        contactIds?: string[];
        autoStart?: boolean;
    }): { retried: number; started: boolean } {
        const { zaloId, campaignId, contactIds, autoStart = true } = params;
        const db = DatabaseService.getInstance();
        const campaign = db.getCRMCampaign(campaignId);
        if (!campaign) return { retried: 0, started: false };

        const retried = db.retryFailedCampaignContacts(campaignId, contactIds);
        if (retried === 0) return { retried: 0, started: false };

        db.clearCampaignAutoStop(campaignId);
        // Clear any cooldowns & bypass daily limit so retry starts immediately
        this.resetLimitsAndResume({ zaloId, campaignId, resumeCampaigns: false });

        let started = false;
        if (autoStart) {
            if (campaign.status !== 'active') {
                db.updateCRMCampaignStatus(campaignId, 'active');
                db.save();
            }
            this.startForAccount(zaloId);
            started = true;
            EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId, status: 'active' });
        } else {
            EventBroadcaster.emit('crm:campaignChanged', { action: 'contactsRetried', ownerZaloId: zaloId, campaignId });
        }

        Logger.log(`[CRMQueue] 🔁 Retried ${retried} failed contact(s) in campaign #${campaignId} (started=${started})`);
        return { retried, started };
    }

    private recordRateLimitHit(params: {
        zaloId: string;
        channel: string;
        limit_type: PlatformRateLimitType;
        scope: 'account' | 'campaign';
        campaign_id?: number | null;
        campaign_name?: string;
        error_code?: string;
        message: string;
        reset_at: number;
        reset_exact: number;
    }): PlatformRateLimitRecord | null {
        try {
            const db = DatabaseService.getInstance();
            const record = db.recordPlatformRateLimit({
                owner_zalo_id: params.zaloId,
                channel: params.channel || 'zalo',
                limit_type: params.limit_type,
                scope: params.scope,
                campaign_id: params.campaign_id ?? null,
                campaign_name: params.campaign_name || '',
                error_code: params.error_code || '',
                message: params.message,
                hit_at: Date.now(),
                reset_at: params.reset_at,
                reset_exact: params.reset_exact,
            });
            if (record) {
                db.save();
                EventBroadcaster.emit('crm:rateLimitHit', {
                    zaloId: params.zaloId,
                    record,
                });
            }
            return record;
        } catch (err: any) {
            Logger.warn(`[CRMQueue] recordRateLimitHit: ${err?.message || err}`);
            return null;
        }
    }

    /** Check whether a campaign is currently eligible to launch a contact (daily start time + daily limit). */
    private checkCampaignWindow(campaign: CRMCampaign, db: DatabaseService): 'ok' | 'waiting_for_start_time' | 'daily_limit_reached' {
        const campaignId = campaign.id!;

        // Manual override: user clicked "Reset giới hạn & Tiếp tục ngay" → bypass daily start time & daily limit for today
        const bypassUntil = this.dailyLimitBypassUntil.get(campaignId) || 0;
        if (bypassUntil > Date.now()) {
            this.dailyPausedCampaigns.delete(campaignId);
            return 'ok';
        }

        // ── Daily start time (independent per campaign) ──
        if (campaign.daily_start_time) {
            const now = new Date();
            const [hh, mm] = campaign.daily_start_time.split(':').map(Number);
            if (!isNaN(hh) && !isNaN(mm)) {
                const todayStartTime = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0);
                if (now < todayStartTime) {
                    return 'waiting_for_start_time';
                }
            }
        }

        // ── Daily send limit (supports Warm-up gradual ramp-up + regular daily limit) ──
        const effectiveDailyLimit = computeEffectiveDailyLimit(campaign);
        if (effectiveDailyLimit > 0) {
            const dailyCount = db.getDailySentCountForCampaign(campaignId);
            const inFlight = this.inFlightByCampaign.get(campaignId) ?? 0;
            if (dailyCount + inFlight >= effectiveDailyLimit) {
                if (!this.dailyPausedCampaigns.get(campaignId)) {
                    const resetAt = computeNextDayResetAt(Date.now(), campaign.daily_start_time || '00:00');
                    const isWarmup = Number(campaign.warmup_enabled) === 1;
                    this.recordRateLimitHit({
                        zaloId: campaign.owner_zalo_id,
                        channel: (campaign as any).channel || 'zalo',
                        limit_type: 'daily_limit',
                        scope: 'campaign',
                        campaign_id: campaignId,
                        campaign_name: campaign.name || '',
                        message: isWarmup
                            ? tr('Đạt giới hạn Warm-up hôm nay {{v1}}/{{v2}} liên hệ', { v1: dailyCount, v2: effectiveDailyLimit })
                            : tr('Đạt giới hạn ngày {{v1}}/{{v2}} liên hệ', { v1: dailyCount, v2: effectiveDailyLimit }),
                        reset_at: resetAt,
                        reset_exact: 1,
                    });
                }
                this.dailyPausedCampaigns.set(campaignId, true);
                return 'daily_limit_reached';
            }
            this.dailyPausedCampaigns.delete(campaignId);
        } else {
            this.dailyPausedCampaigns.delete(campaignId);
        }

        return 'ok';
    }

    /**
     * Multi-campaign, multi-thread round-robin dispatcher.
     * Scans all active campaigns for `zaloId` and launches ready thread slots in parallel
     * up to each campaign's `max_threads` and the account cap (`ACCOUNT_MAX_CONCURRENT_THREADS`).
     */
    private async dispatch(zaloId: string): Promise<void> {
        // Refill tokens
        this.refillTokens(zaloId);

        const db = DatabaseService.getInstance();
        const activeCampaigns = db.getActiveCampaignsWithPending(zaloId);
        this.activeCampaignCountByAccount.set(zaloId, activeCampaigns.length);

        if (activeCampaigns.length === 0) {
            this.dailyPausedByAccount.set(zaloId, false);
            this.checkAndStopIfIdle(zaloId);
            return;
        }

        const tokensAvailable = this.tokens.get(zaloId) ?? 0;
        if (tokensAvailable <= 0) {
            this.dailyPausedByAccount.set(zaloId, false);
            Logger.log(`[CRMQueue] ${zaloId}: No tokens left, waiting for refill`);
            const nextRefillAt = (this.lastRefillAt.get(zaloId) || Date.now()) + this.REFILL_INTERVAL_MS;
            const channel = db.getAccountChannel(zaloId) || (activeCampaigns[0] as any)?.channel || 'zalo';
            this.recordRateLimitHit({
                zaloId,
                channel,
                limit_type: 'hourly_quota',
                scope: 'account',
                message: tr('Hết hạn mức {{v1}} lượt/giờ — đang chờ hồi lượt tiếp theo', { v1: this.MAX_TOKENS }),
                reset_at: nextRefillAt,
                reset_exact: 1,
            });
            this.broadcastStatus(zaloId, 'rate_limited');
            return;
        }

        // Verify account connection (or at least one healthy rotation account) once per tick
        const conn = ConnectionManager.getConnection(zaloId);
        const account = db.getAccounts().find(a => a.zalo_id === zaloId);
        const defaultChannel = account?.channel || db.getAccountChannel(zaloId) || (activeCampaigns[0] as any)?.channel || 'zalo';
        if (defaultChannel === 'zalo' && !conn?.api) {
            const hasHealthyRotation = activeCampaigns.some((c) =>
                this.getRotationPool(c).some((id) => this.isAccountHealthyForSend(id, 'zalo')),
            );
            if (!hasHealthyRotation) {
                Logger.warn(`[CRMQueue] No connection for ${zaloId} (or rotation pool), skipping`);
                return;
            }
        }
        if (defaultChannel === 'facebook') {
            const fb = FacebookConnectionManager.get(zaloId);
            if (!fb?.isConnected?.()) {
                Logger.warn(`[CRMQueue] Facebook account ${zaloId} is not connected, skipping`);
                return;
            }
        }

        const now = Date.now();
        let waitingStartCount = 0;
        let dailyLimitCount = 0;
        const runnableCampaigns: CRMCampaign[] = [];

        for (const campaign of activeCampaigns) {
            const state = this.checkCampaignWindow(campaign, db);
            if (state === 'waiting_for_start_time') {
                waitingStartCount++;
            } else if (state === 'daily_limit_reached') {
                dailyLimitCount++;
            } else {
                runnableCampaigns.push(campaign);
            }
        }

        if (runnableCampaigns.length === 0) {
            const inFlight = this.inFlightByAccount.get(zaloId) ?? 0;
            if (inFlight === 0) {
                this.dailyPausedByAccount.set(zaloId, true);
                if (dailyLimitCount > 0) {
                    this.broadcastStatus(zaloId, 'daily_limit_reached');
                } else if (waitingStartCount > 0) {
                    this.broadcastStatus(zaloId, 'waiting_for_start_time');
                }
            }
            return;
        }

        this.dailyPausedByAccount.set(zaloId, false);

        // Round-robin dispatch across all runnable campaigns so every active campaign advances concurrently
        const startOffset = (this.roundRobinCursor.get(zaloId) ?? 0) % runnableCampaigns.length;
        const ordered = [
            ...runnableCampaigns.slice(startOffset),
            ...runnableCampaigns.slice(0, startOffset),
        ];

        let launchedThisTick = 0;
        let madeProgress = true;
        const exhaustedCampaigns = new Set<number>();

        while (madeProgress) {
            madeProgress = false;
            const currentInFlight = this.inFlightByAccount.get(zaloId) ?? 0;
            const currentTokens = this.tokens.get(zaloId) ?? 0;
            if (currentInFlight >= ACCOUNT_MAX_CONCURRENT_THREADS || currentTokens <= 0) break;

            for (const campaign of ordered) {
                const campaignId = campaign.id!;
                if (exhaustedCampaigns.has(campaignId)) continue;

                const acctInFlight = this.inFlightByAccount.get(zaloId) ?? 0;
                const availTokens = this.tokens.get(zaloId) ?? 0;
                if (acctInFlight >= ACCOUNT_MAX_CONCURRENT_THREADS || availTokens <= 0) break;

                // Re-check daily limit as we reserve slots within the same tick
                if (this.checkCampaignWindow(campaign, db) !== 'ok') {
                    exhaustedCampaigns.add(campaignId);
                    continue;
                }

                const maxThreads = normalizeCampaignThreads(campaign.max_threads);
                const slots = this.ensureCampaignSlots(campaignId, maxThreads);
                const busySlots = this.getBusySlots(campaignId);

                // Pick the first free slot whose cooldown has elapsed
                let freeSlotIdx = -1;
                for (let s = 0; s < maxThreads; s++) {
                    if (!busySlots.has(s) && now >= (slots[s] || 0)) {
                        freeSlotIdx = s;
                        break;
                    }
                }
                if (freeSlotIdx === -1) {
                    exhaustedCampaigns.add(campaignId);
                    continue;
                }

                const channel = account?.channel || db.getAccountChannel(zaloId) || (campaign as any)?.channel || 'zalo';
                const sendingAccountId = this.resolveSendingAccount(campaign, channel);
                if (!sendingAccountId) {
                    exhaustedCampaigns.add(campaignId);
                    continue;
                }

                // Atomically claim the next pending contact (pending → sending) so no two threads ever double-send
                const claimed = db.claimNextPendingCampaignContact(campaignId, zaloId);
                if (!claimed) {
                    exhaustedCampaigns.add(campaignId);
                    continue;
                }

                // Atomically reserve 1 token & slot before spawning the async worker
                this.tokens.set(zaloId, Math.max(0, availTokens - 1));
                busySlots.add(freeSlotIdx);
                this.inFlightByAccount.set(zaloId, acctInFlight + 1);
                this.inFlightByCampaign.set(campaignId, (this.inFlightByCampaign.get(campaignId) ?? 0) + 1);

                // Slight natural stagger when multiple threads launch in the same tick (avoids exact-millisecond bursts)
                const staggerMs = launchedThisTick === 0 ? 0 : Math.round(launchedThisTick * (250 + Math.random() * 350));
                launchedThisTick++;
                madeProgress = true;

                const sendingConn = channel === 'zalo' ? ConnectionManager.getConnection(sendingAccountId) : conn;
                void this.processClaimedItem(zaloId, sendingAccountId, campaign, claimed, channel, sendingConn, freeSlotIdx, staggerMs);
            }
        }

        if (launchedThisTick > 0) {
            this.roundRobinCursor.set(zaloId, (startOffset + 1) % runnableCampaigns.length);
            this.broadcastStatus(zaloId, 'running');
        }
    }

    private computeContactDelayMs(item: CRMCampaignContact, campaign: CRMCampaign): number {
        const itemAny = item as any;
        const rawMin = itemAny.delay_min_seconds ?? campaign.delay_min_seconds ?? Math.max(CAMPAIGN_MIN_CONTACT_DELAY_SECONDS, (item.delay_seconds || campaign.delay_seconds || 60) - 10);
        const rawMax = itemAny.delay_max_seconds ?? campaign.delay_max_seconds ?? Math.max(rawMin, (item.delay_seconds || campaign.delay_seconds || 60) + 10);
        const [delayMinSec, delayMaxSec] = effectiveContactDelayRange(rawMin, rawMax);
        return (delayMinSec + Math.random() * (delayMaxSec - delayMinSec)) * 1000;
    }

    private async processClaimedItem(
        zaloId: string,
        sendingZaloId: string,
        campaignData: CRMCampaign,
        item: CRMCampaignContact,
        channel: string,
        conn: any,
        slotIdx: number,
        staggerMs: number,
    ): Promise<void> {
        const db = DatabaseService.getInstance();
        const campaignId = item.campaign_id;
        let refundToken = false;
        let skipCooldown = false;

        // Declare all vars here so the catch block can access them
        let effectiveContactId = item.contact_id;
        let effectiveDisplayName = item.display_name || '';
        let campaignType: string = 'message';
        let isGroup: boolean = false;
        let friendMsg = '';
        let mixedActions: string[] = [];
        let mixedGroupIds: string[] = [];
        let blocksToSend: any[] = [];
        let sendMode: 'random' | 'all' = 'random';
        let message = '';
        let logBase: any = {};
        let describeBlock: (b: any) => string = () => '';
        let substitute: (tpl: string) => string = (t) => t;
        const templateVars: CampaignVars = { name: effectiveDisplayName || item.contact_id, userId: effectiveContactId, gender: '', phone: '' };
        let profilePhone = '';
        let profileGender = '';
        let outcomeStatus: 'sent' | 'failed' = 'sent';
        let outcomeError: string | undefined;

        const strangersOnly = channel === 'zalo' && campaignFlag(campaignData?.stop_strangers_only) === 1;
        let strangerTarget = (item as any).contact_type !== 'group' && Number((item as any).is_friend) !== 1;
        const outcome = (failed: boolean, error?: string): StreakOutcome => ({
            failed, error, strangersOnly, counted: !strangersOnly || strangerTarget,
        });

        try {
            if (staggerMs > 0) {
                await new Promise(r => setTimeout(r, staggerMs));
            }

            // Re-check campaign status after stagger in case user paused/deleted right as it started
            const latestCampaign = db.getCRMCampaign(campaignId);
            if (!latestCampaign || latestCampaign.status !== 'active') {
                db.updateCampaignContactStatus(item.id!, 'pending');
                db.save();
                refundToken = true;
                skipCooldown = true;
                return;
            }

            // Message campaigns only on Facebook: a legacy / hand-edited record must not reach the Zalo-only branches
            if (channel === 'facebook' && ((campaignData?.campaign_type || 'message') !== 'message')) {
                const reason = tr('Facebook chỉ hỗ trợ chiến dịch gửi tin nhắn trong CRM');
                db.updateCampaignContactStatus(item.id!, 'failed', reason);
                db.save();
                refundToken = true;
                skipCooldown = true;
                this.broadcastProgress(zaloId, campaignId, item.contact_id, 'failed', reason);
                this.finishContact(zaloId, campaignId, campaignData, {
                    failed: true, error: reason, strangersOnly: false, counted: true,
                });
                return;
            }

            // Only Zalo maps the phone number to an account at send time (findUser).
            if (channel !== 'zalo' && item.contact_id.startsWith('phone:')) {
                const phoneError = tr('Kênh này không tra được SĐT ra tài khoản — hãy thêm người nhận từ danh bạ');
                db.updateCampaignContactStatus(item.id!, 'failed', phoneError);
                db.save();
                refundToken = true;
                skipCooldown = true;
                this.broadcastProgress(zaloId, campaignId, item.contact_id, 'failed', phoneError);
                this.checkCampaignCompletion(campaignId, zaloId);
                return;
            }

            // ── Account Warm-up + Multi-Account Round-Robin Auto-Failover (Features #4 & #5) ──
            if (channel === 'zalo') {
                const protection = AccountProtectionService.getInstance();
                const warmupCheck = protection.checkAccountCanSend(sendingZaloId);
                if (!warmupCheck.allowed) {
                    const rrCfg = protection.getRoundRobinConfig();
                    let rotationPool: string[] = [];
                    try {
                        const parsed = JSON.parse((campaignData as any)?.rotation_account_ids || '[]');
                        if (Array.isArray(parsed)) rotationPool = parsed.map(String);
                    } catch {}
                    const candidates = Array.from(new Set([
                        ...rotationPool,
                        ...(rrCfg.autoFailoverEnabled ? rrCfg.defaultPoolAccountIds : []),
                    ])).filter((id) => id && id !== sendingZaloId);

                    const picked = candidates.length > 0
                        ? protection.pickHealthySenderAccount({
                            poolKey: `campaign:${campaignId}`,
                            candidateIds: candidates,
                            isConnected: (id) => Boolean(ConnectionManager.getConnection(id)?.api),
                        })
                        : { accountId: null, failedOver: false, skippedReasons: [] };

                    if (picked.accountId) {
                        Logger.log(`[CRMQueue] [C#${campaignId}] Warm-up/limit on ${sendingZaloId} -> Auto-Failover sang tài khoản ${picked.accountId}`);
                        sendingZaloId = picked.accountId;
                    } else {
                        const pauseReason = warmupCheck.reason || tr('Tài khoản đang trong giới hạn Nuôi nick');
                        Logger.warn(`[CRMQueue] [C#${campaignId}] ${pauseReason} -> Tạm dừng chiến dịch an toàn`);
                        db.updateCampaignContactStatus(item.id!, 'pending');
                        db.run(
                            `UPDATE crm_campaigns SET status = 'paused', auto_stop_reason = ?, auto_stopped_at = ?, updated_at = ? WHERE id = ?`,
                            [pauseReason, Date.now(), Date.now(), campaignId],
                        );
                        db.save();
                        refundToken = true;
                        skipCooldown = true;
                        this.broadcastProgress(zaloId, campaignId, item.contact_id, 'paused', pauseReason);
                        return;
                    }
                } else if (warmupCheck.jitterDelayMs && warmupCheck.jitterDelayMs > 0) {
                    // Add gentle human-like warm-up jitter (capped at 12s per slot so queue stays responsive)
                    await new Promise((r) => setTimeout(r, Math.min(12_000, warmupCheck.jitterDelayMs!)));
                }
            }

            // Always read the freshest live Zalo API of the selected sending account (supports multi-account rotation)
            const liveZaloApi = () => (channel === 'zalo' ? (ConnectionManager.getConnection(sendingZaloId)?.api || conn?.api) : conn?.api);

            // ── Phone resolution at send time ──────────────────────────────
            // Resolve BOTH explicit `phone:09...` AND raw phone numbers accidentally stored in contact_id
            // (e.g. `0906498882`, `+8490649882`, `8490649882` pasted into UID tab or CSV import).
            // Without resolving to a real Zalo UID first, Zalo rejects the phone string with "Tham số không hợp lệ".
            const phoneToResolve = channel === 'zalo' ? extractZaloPhoneToResolve(item.contact_id) : null;
            if (channel === 'zalo' && phoneToResolve) {
                Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Resolving phone ${phoneToResolve} (from contact_id=${item.contact_id}) at send time...`);
                const resolved = await this.resolvePhoneContact(phoneToResolve, liveZaloApi());
                if (resolved?.rateLimitError) {
                    throw resolved.rateLimitError;
                }
                if (!resolved?.uid) {
                    Logger.warn(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Phone ${phoneToResolve} not found on Zalo, marking failed`);
                    db.updateCampaignContactStatus(item.id!, 'failed', tr('Không tìm thấy SĐT trên Zalo'));
                    db.save();
                    this.lastSentAt.set(zaloId, Date.now());
                    this.broadcastProgress(zaloId, campaignId, item.contact_id, 'failed', tr('Không tìm thấy SĐT trên Zalo'));
                    this.finishContact(zaloId, campaignId, campaignData, outcome(true, tr('Không tìm thấy SĐT trên Zalo')));
                    return;
                }
                effectiveContactId = resolved.uid;
                effectiveDisplayName = resolved.name;
                try { strangerTarget = !db.checkIsFriend(zaloId, resolved.uid); } catch { /* keep: an unknown phone = a stranger */ }
                try { db.updateCampaignContactId(item.id!, resolved.uid, resolved.name); } catch { /* non-critical */ }
                Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Phone ${phoneToResolve} → UID ${resolved.uid} (${resolved.name})`);
            }

            // ── UID resolution at send time (DB first → getMiniProfiles → getUserInfo fallback) ──
            let profileAccountLocked = false;
            const isNumericName = (v?: string | null) => {
                const s = String(v ?? '').trim();
                return !s || /^\d{6,}$/.test(s);
            };
            if (channel === 'zalo' && isNumericName(effectiveDisplayName) && /^\d{5,}$/.test(effectiveContactId)) {
                // 1. Instant local DB lookup (contacts + page_group_member)
                try {
                    const localContact = (db as any).queryOne?.(
                        `SELECT COALESCE(NULLIF(TRIM(alias), ''), NULLIF(TRIM(display_name), '')) AS name, phone, gender FROM contacts WHERE owner_zalo_id = ? AND contact_id = ? LIMIT 1`,
                        [zaloId, effectiveContactId],
                    );
                    if (localContact?.name && !isNumericName(localContact.name)) {
                        effectiveDisplayName = String(localContact.name).trim();
                        if (!profilePhone && localContact.phone) profilePhone = String(localContact.phone).trim();
                        if (!profileGender && localContact.gender != null) profileGender = genderTextFromProfile(localContact.gender);
                    }
                    if (isNumericName(effectiveDisplayName)) {
                        const localMember = (db as any).queryOne?.(
                            `SELECT display_name FROM page_group_member WHERE owner_zalo_id = ? AND member_id = ? AND display_name IS NOT NULL AND TRIM(display_name) != '' LIMIT 1`,
                            [zaloId, effectiveContactId],
                        );
                        if (localMember?.display_name && !isNumericName(localMember.display_name)) {
                            effectiveDisplayName = String(localMember.display_name).trim();
                        }
                    }
                } catch {}

                // 2. Fast getMiniProfiles API (lightweight)
                if (isNumericName(effectiveDisplayName) && typeof (liveZaloApi() as any)?.getMiniProfiles === 'function') {
                    try {
                        const mp = await (liveZaloApi() as any).getMiniProfiles([effectiveContactId]);
                        const mapObj = mp?.data ?? mp ?? {};
                        const profile = mapObj[effectiveContactId] ?? mapObj[`${effectiveContactId}_0`];
                        if (profile && isLockedAccountProfile(profile)) profileAccountLocked = true;
                        const cand = String(profile?.displayName || profile?.zaloName || profile?.name || '').trim();
                        if (cand && !isNumericName(cand)) effectiveDisplayName = cand;
                    } catch (mpErr: any) {
                        Logger.warn(`[CRMQueue] UID ${effectiveContactId} getMiniProfiles failed: ${mpErr?.message || mpErr}`);
                    }
                }

                // 3. Fallback getUserInfo only if getMiniProfiles still didn't yield a real name
                if (isNumericName(effectiveDisplayName) && typeof (liveZaloApi() as any)?.getUserInfo === 'function') {
                    try {
                        const infoRes = await (liveZaloApi() as any).getUserInfo(effectiveContactId);
                        const profile = infoRes?.response?.changed_profiles?.[effectiveContactId]
                            ?? infoRes?.changed_profiles?.[effectiveContactId];
                        if (profile && isLockedAccountProfile(profile)) profileAccountLocked = true;
                        const cand = profile ? String(profile.displayName || profile.zaloName || profile.name || '').trim() : '';
                        if (cand && !isNumericName(cand)) effectiveDisplayName = cand;
                        if (profile) {
                            profilePhone = profilePhone || String(profile.phoneNumber ?? profile.phone ?? '').trim();
                            profileGender = profileGender || genderTextFromProfile(profile.gender);
                        }
                    } catch (uidErr: any) {
                        Logger.warn(`[CRMQueue] UID ${effectiveContactId} getUserInfo failed: ${uidErr.message}`);
                    }
                }

                if (!isNumericName(effectiveDisplayName)) {
                    try { db.updateCampaignContactId(item.id!, effectiveContactId, effectiveDisplayName); } catch { /* */ }
                    Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] UID ${effectiveContactId} → "${effectiveDisplayName}"`);
                }
            }

            // ── Auto-skip locked Zalo accounts (never waste tokens or trip failure streak) ──
            isGroup = (item as any).contact_type === 'group';
            campaignType = (item as any).campaign_type || 'message';
            if (channel === 'zalo' && !isGroup && (profileAccountLocked || isLockedAccountName(effectiveDisplayName))) {
                const lockedName = !isNumericName(effectiveDisplayName) ? effectiveDisplayName.trim() : 'Tài khoản bị khóa';
                try { db.updateCampaignContactId(item.id!, effectiveContactId, lockedName); } catch { /* */ }
                const lockedReason = tr('Tài khoản Zalo đã bị khóa — tự động bỏ qua');
                db.updateCampaignContactStatus(item.id!, 'failed', lockedReason);
                db.saveSendLog({
                    owner_zalo_id: zaloId,
                    channel,
                    contact_id: effectiveContactId,
                    display_name: lockedName,
                    phone: (item as any).phone || profilePhone || '',
                    contact_type: 'user',
                    campaign_id: campaignId,
                    sent_at: Date.now(),
                    message: tr('[Bỏ qua] Tài khoản Zalo đã bị khóa'),
                    status: 'failed',
                    error: lockedReason,
                    send_type: campaignType === 'friend_request' ? 'friend_request' : 'message',
                    data_request: JSON.stringify({ type: 'skipped_locked_account', contact_id: effectiveContactId }),
                    data_response: '',
                });
                db.save();
                refundToken = true;
                skipCooldown = true;
                Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] ⏭️ Skipped locked Zalo account ${effectiveContactId} ("${lockedName}")`);
                this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'failed', lockedReason);
                this.checkCampaignCompletion(campaignId, zaloId);
                return;
            }

            // ── Template preparation ───────────────────────────────────────
            let crmContact: { phone?: string | null; gender?: number | null } | undefined;
            try { crmContact = db.getContactById(zaloId, effectiveContactId) as any; } catch { /* CRM row is optional */ }
            // Never substitute a raw numeric UID into {name}
            const cleanRecipientName = !isNumericName(effectiveDisplayName) ? effectiveDisplayName.trim() : '';
            templateVars.name = cleanRecipientName || (!/^\d{5,}$/.test(String(item.contact_id || '').trim()) ? item.contact_id : 'bạn');
            templateVars.userId = effectiveContactId;
            templateVars.phone = resolveCampaignPhone({
                filePhone: recipientPhone(item.contact_id, (item as any).phone),
                crmPhone: crmContact?.phone,
                profilePhone,
            });
            templateVars.gender = genderText(crmContact?.gender) || profileGender;
            substitute = (tpl: string) => substituteCampaignVars(tpl || '', templateVars);

            campaignType = (item as any).campaign_type || 'message';
            isGroup = (item as any).contact_type === 'group';
            friendMsg = substitute((item as any).friend_request_message || '') || substitute(item.template_message || '') || tr('Xin chào!');

            let mixedConfig: { actions?: string[]; group_ids?: string[] } = {};
            try { mixedConfig = JSON.parse((item as any).mixed_config || '{}'); } catch {}
            mixedActions = mixedConfig.actions || [];
            mixedGroupIds = mixedConfig.group_ids || [];

            // ── Multi-block template support ───────────────────────────────
            type ContentBlock = { id: string; text: string; images: string[]; videos: string[]; files: string[]; tagAll?: boolean; tagAllText?: string };
            const stringList = (value: unknown): string[] =>
                Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string' && path.length > 0) : [];
            const parseContentBlocks = (raw: string): { blocks: ContentBlock[]; mode: 'random' | 'all'; options: CampaignSendOptions } => {
                try {
                    const p = JSON.parse(raw);
                    if (p && Array.isArray(p.blocks)) {
                        const blocks = (p.blocks as any[]).map((block) => ({
                            ...block,
                            text: typeof block?.text === 'string' ? block.text : '',
                            images: stringList(block?.images),
                            videos: stringList(block?.videos),
                            files: stringList(block?.files),
                        })).filter((b) =>
                            b.text.trim().length > 0 || b.images.length > 0 || b.videos.length > 0 || b.files.length > 0
                        ) as ContentBlock[];
                        return { blocks, mode: p.mode === 'all' ? 'all' : 'random', options: readCampaignSendOptions(p) };
                    }
                } catch {}
                return { blocks: [{ id: '', text: raw, images: [], videos: [], files: [] }], mode: 'random', options: DEFAULT_CAMPAIGN_SEND_OPTIONS };
            };

            const { blocks: allBlocks, mode: parsedMode, options: sendOptions } = parseContentBlocks(item.template_message || '');
            sendMode = parsedMode;

            if (sendMode === 'random') {
                const idx = allBlocks.length > 0 ? Math.floor(Math.random() * allBlocks.length) : 0;
                blocksToSend = allBlocks.length > 0 ? [allBlocks[idx]] : [];
            } else {
                blocksToSend = allBlocks;
            }

            // ── Cross-Account Contact Deduplication (Feature #6) ──────────
            if (channel === 'zalo' && (item as any).contact_type !== 'group') {
                const protection = AccountProtectionService.getInstance();
                const dedupCfg = protection.getDedupConfig();
                if (dedupCfg.enabled) {
                    const dupCheck = protection.checkCrossAccountDuplicate({
                        senderZaloId: sendingZaloId,
                        contactId: effectiveContactId,
                        phone: templateVars.phone,
                    });
                    if (dupCheck.isDuplicate && dedupCfg.mode === 'skip') {
                        const skipMsg = `[Trùng khách] ${dupCheck.reason || tr('Bỏ qua do tài khoản khác đang chăm sóc khách này')}`;
                        Logger.log(`[CRMQueue] [C#${campaignId}] Dedup skip ${effectiveContactId}: ${skipMsg}`);
                        db.updateCampaignContactStatus(item.id!, 'failed', skipMsg);
                        db.save();
                        refundToken = true;
                        skipCooldown = true;
                        this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'failed', skipMsg);
                        this.checkCampaignCompletion(campaignId, zaloId);
                        return;
                    }
                    if (dupCheck.isDuplicate && dedupCfg.mode === 'warn') {
                        Logger.warn(`[CRMQueue] [C#${campaignId}] Dedup WARN ${effectiveContactId}: ${dupCheck.reason}`);
                        EventBroadcaster.emit('crm:dedupWarning', {
                            zaloId: sendingZaloId,
                            campaignId,
                            contactId: effectiveContactId,
                            otherAccountId: dupCheck.otherAccountId,
                            otherAccountName: dupCheck.otherAccountName,
                            reason: dupCheck.reason,
                        });
                    }
                }
            }

            const sendBlock = async (block: ContentBlock, threadId: string, threadType: number): Promise<any[]> => {
                const rawSub = substitute(block.text || '');
                let finalMsg = rawSub;
                if (rawSub.trim() && threadType === 0) {
                    const spun = await smartSpinCampaignMessage({
                        baseText: rawSub,
                        ownerZaloId: sendingZaloId,
                        contactId: threadId,
                        displayName: templateVars.name,
                        salutation: templateVars.gender || 'Anh/Chị',
                        channel,
                    });
                    finalMsg = spun.text;
                }
                const res = await sendCampaignBlock(block, finalMsg, {
                    channel,
                    accountId: sendingZaloId,
                    threadId,
                    threadType,
                    zaloApi: liveZaloApi(),
                    options: sendOptions,
                });
                if (channel === 'zalo') {
                    AccountProtectionService.getInstance().recordAccountSend(sendingZaloId);
                }
                return res;
            };

            const firstBlock = blocksToSend[0];
            const displayText = (raw: string) => {
                const substituted = substitute(raw);
                return channel === 'zalo' ? parseMarkup(substituted).text : substituted;
            };
            const attachmentSummary = (block: ContentBlock | undefined): string => {
                if (!block) return '';
                const counts: string[] = [];
                const images = block.images?.filter(Boolean).length || 0;
                const videos = block.videos?.filter(Boolean).length || 0;
                const files = block.files?.filter(Boolean).length || 0;
                if (images > 0) counts.push(tr('{{count}} ảnh', { count: images }));
                if (videos > 0) counts.push(tr('{{count}} video', { count: videos }));
                if (files > 0) counts.push(tr('{{count}} tệp', { count: files }));
                return counts.join(', ');
            };
            const firstBlockText = firstBlock ? displayText(firstBlock.text || '') : '';
            const firstBlockAttachments = attachmentSummary(firstBlock);
            message = firstBlockText.trim()
                ? firstBlockText + (firstBlockAttachments ? ` + ${firstBlockAttachments}` : '')
                : firstBlockAttachments
                    ? `[${firstBlockAttachments}]`
                    : tr('(trống)');

            describeBlock = (block: ContentBlock): string => {
                const txt = displayText(block.text || '').trim();
                const attachments = attachmentSummary(block);
                if (txt && attachments) return `${txt} + ${attachments}`;
                if (txt) return txt;
                if (attachments) return `[${attachments}]`;
                return tr('(trống)');
            };

            logBase = {
                owner_zalo_id: zaloId,
                channel,
                contact_id: effectiveContactId,
                display_name: effectiveDisplayName || '',
                phone: (item as any).phone || templateVars.phone,
                contact_type: isGroup ? 'group' : 'user',
                campaign_id: campaignId,
                sent_at: Date.now(),
            };

            const sendBlocks = async (blocks: ContentBlock[], threadId: string, threadType: number): Promise<{ sent: number; errors: string[]; responses: any[] }> => {
                let perContactDelayMs = 1000;
                if (campaignData) {
                    const pcMin = campaignData.per_contact_delay_min_seconds || 0;
                    const pcMax = campaignData.per_contact_delay_max_seconds || 0;
                    if (pcMin > 0 && pcMax > 0) {
                        perContactDelayMs = (pcMin + Math.random() * (pcMax - pcMin)) * 1000;
                    } else if (pcMin > 0) {
                        perContactDelayMs = pcMin * 1000;
                    }
                }
                let sent = 0;
                const errors: string[] = [];
                const responses: any[] = [];
                for (let bi = 0; bi < blocks.length; bi++) {
                    if (bi > 0) await new Promise(r => setTimeout(r, perContactDelayMs));
                    try {
                        const resps = await sendBlock(blocks[bi], threadId, threadType);
                        responses.push(...resps);
                        sent++;
                    } catch (blockErr: any) {
                        const errMsg = blockErr?.message || String(blockErr);
                        errors.push(errMsg);
                        Logger.error(`[CRMQueue] Block ${bi + 1}/${blocks.length} failed for ${threadId}: ${errMsg}`);
                        const blockLimit = classifyPlatformRateLimit({
                            channel,
                            actionType: campaignType,
                            errorCode: blockErr?.errorCode ?? blockErr?.code ?? blockErr?.error_code ?? undefined,
                            message: errMsg,
                        });
                        if (blockLimit) {
                            this.recordRateLimitHit({
                                zaloId,
                                channel,
                                limit_type: blockLimit.limit_type,
                                scope: 'campaign',
                                campaign_id: campaignId,
                                campaign_name: campaignData?.name || '',
                                error_code: blockLimit.error_code,
                                message: blockLimit.message,
                                reset_at: blockLimit.reset_at,
                                reset_exact: blockLimit.reset_exact,
                            });
                        }
                    }
                }
                return { sent, errors, responses };
            };

            // ── Actual send logic ──────────────────────────────────────────
            if (isGroup) {
                const threadType = 1;
                const result = await sendBlocks(blocksToSend, effectiveContactId, threadType);
                const logMsg = sendMode === 'all'
                    ? tr('[Nhóm] {{sent}}/{{count}} nội dung: {{v1}}', { sent: result.sent, count: blocksToSend.length, v1: blocksToSend.map(describeBlock).join(' | ') })
                    : tr('[Nhóm] {{message}}', { message });
                outcomeStatus = result.errors.length > 0 ? 'failed' : 'sent';
                outcomeError = result.errors.join('; ') || undefined;
                db.updateCampaignContactStatus(item.id!, outcomeStatus, outcomeError);
                db.saveSendLog({ ...logBase, message: logMsg, status: result.errors.length > 0 ? 'failed' : 'sent',
                    error: result.errors.join('; ') || '', send_type: 'message',
                    data_request: JSON.stringify({ type: 'sendMessage', threadId: effectiveContactId, threadType, blocks: blocksToSend.length, sent: result.sent }),
                    data_response: result.responses.length > 0 ? JSON.stringify(result.responses.length === 1 ? result.responses[0] : result.responses) : '' });

            } else if (campaignType === 'mixed' && mixedActions.length > 0) {
                const outcomes: MixedActionOutcome[] = [];
                for (const action of mixedActions) {
                    try {
                        if (action === 'message') {
                            const threadType = 0;
                            const result = await sendBlocks(blocksToSend, effectiveContactId, threadType);
                            const logMsg = sendMode === 'all'
                                ? tr('[Hỗn hợp/Tin nhắn] {{sent}}/{{count}} nội dung: {{v1}}', { sent: result.sent, count: blocksToSend.length, v1: blocksToSend.map(describeBlock).join(' | ') })
                                : tr('[Hỗn hợp/Tin nhắn] {{message}}', { message });
                            db.saveSendLog({ ...logBase, message: logMsg, status: result.errors.length > 0 ? 'failed' : 'sent',
                                error: result.errors.join('; ') || '', send_type: 'message',
                                data_request: JSON.stringify({ type: 'sendMessage', threadId: effectiveContactId, threadType, blocks: blocksToSend.length, sent: result.sent }),
                                data_response: result.responses.length > 0 ? JSON.stringify(result.responses.length === 1 ? result.responses[0] : result.responses) : '' });
                            outcomes.push({ action, ok: result.errors.length === 0, error: result.errors.join('; ') || undefined });
                            Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Mixed/message ${result.errors.length > 0 ? '❌' : '✅'} → ${effectiveContactId} (${result.sent}/${blocksToSend.length} blocks)`);

                        } else if (action === 'friend_request') {
                            const req = { type: 'sendFriendRequest', msg: friendMsg, userId: effectiveContactId };
                            const resp = await (liveZaloApi() as any).sendFriendRequest(friendMsg, effectiveContactId);
                            db.saveSendLog({ ...logBase, message: tr('[Hỗn hợp/Kết bạn] {{friendMsg}}', { friendMsg }), status: 'sent', send_type: 'friend_request',
                                data_request: JSON.stringify(req), data_response: JSON.stringify(resp) });
                            outcomes.push({ action, ok: true });
                            Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Mixed/friend_request ✅ → ${effectiveContactId}`);

                        } else if (action === 'invite_to_groups' && mixedGroupIds.length > 0) {
                            const req = { type: 'inviteUserToGroups', userId: effectiveContactId, groupIds: mixedGroupIds };
                            const resp = await (liveZaloApi() as any).inviteUserToGroups(effectiveContactId, mixedGroupIds);
                            db.saveSendLog({ ...logBase,
                                message: tr('[Hỗn hợp/Mời nhóm] Mời vào {{count}} nhóm: {{v1}}', { count: mixedGroupIds.length, v1: mixedGroupIds.join(', ') }),
                                status: 'sent', send_type: 'invite_to_group',
                                data_request: JSON.stringify(req), data_response: JSON.stringify(resp) });
                            outcomes.push({ action, ok: true });
                            Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Mixed/invite_to_groups ✅ → ${effectiveContactId} into ${mixedGroupIds.length} groups`);
                        }
                    } catch (actionErr: any) {
                        const errCode = Number(actionErr?.errorCode ?? actionErr?.code ?? actionErr?.error_code ?? -1);
                        const req = { type: action, userId: effectiveContactId };
                        const errResponse = {
                            error: true,
                            message: actionErr.message,
                            errorCode: errCode !== -1 ? errCode : undefined,
                        };
                        db.saveSendLog({ ...logBase,
                            message: tr('[Hỗn hợp/{{action}}] Lỗi: {{message}}', { action, message: actionErr.message }),
                            status: 'failed', error: actionErr.message,
                            data_request: JSON.stringify(req), data_response: JSON.stringify(errResponse) });
                        const actionLimit = classifyPlatformRateLimit({
                            channel,
                            actionType: action,
                            errorCode: errCode !== -1 ? errCode : undefined,
                            message: actionErr?.message || String(actionErr),
                        });
                        if (actionLimit) {
                            this.recordRateLimitHit({
                                zaloId,
                                channel,
                                limit_type: actionLimit.limit_type,
                                scope: 'campaign',
                                campaign_id: campaignId,
                                campaign_name: campaignData?.name || '',
                                error_code: actionLimit.error_code,
                                message: actionLimit.message,
                                reset_at: actionLimit.reset_at,
                                reset_exact: actionLimit.reset_exact,
                            });
                        }
                        Logger.warn(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Mixed/${action} ❌ → ${effectiveContactId}: ${actionErr.message}`);
                        outcomes.push({ action, ok: false, error: actionErr.message });
                    }
                }
                const summary = summarizeMixedOutcome(outcomes);
                outcomeStatus = summary.status;
                outcomeError = summary.error;
                db.updateCampaignContactStatus(item.id!, outcomeStatus, outcomeError);

            } else if (campaignType === 'mixed') {
                let actionLabel = 'message';
                let mixedResp: any[] = [];
                try {
                    mixedResp = await sendBlock(blocksToSend[0] ?? { id: '', text: '', images: [], videos: [], files: [] }, effectiveContactId, 0);
                } catch (msgErr: any) {
                    if (isMixedFallbackError(msgErr)) {
                        Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Mixed fallback → sendFriendRequest for ${effectiveContactId}`);
                        const friendResp = await (liveZaloApi() as any).sendFriendRequest(friendMsg, effectiveContactId);
                        mixedResp = [friendResp];
                        actionLabel = 'friend_request_fallback';
                    } else { throw msgErr; }
                }
                db.updateCampaignContactStatus(item.id!, 'sent');
                db.saveSendLog({ ...logBase,
                    message: actionLabel === 'message' ? message : tr('[Kết bạn dự phòng] {{friendMsg}}', { friendMsg }),
                    status: 'sent',
                    send_type: actionLabel === 'message' ? 'message' : 'friend_request',
                    data_request: JSON.stringify({ type: actionLabel, contact_id: effectiveContactId }),
                    data_response: mixedResp.length > 0 ? JSON.stringify(mixedResp.length === 1 ? mixedResp[0] : mixedResp) : '' });

            } else if (campaignType === 'friend_request') {
                const req = { type: 'sendFriendRequest', msg: friendMsg, userId: effectiveContactId };
                const resp = await (liveZaloApi() as any).sendFriendRequest(friendMsg, effectiveContactId);
                db.updateCampaignContactStatus(item.id!, 'sent');
                db.saveSendLog({ ...logBase, message: tr('[Kết bạn] {{friendMsg}}', { friendMsg }), status: 'sent',
                    data_request: JSON.stringify(req), data_response: JSON.stringify(resp) });

            } else if (campaignType === 'invite_to_group') {
                const groupIds = mixedGroupIds;
                if (groupIds.length === 0) throw new Error(tr('Không có nhóm nào được chỉ định trong chiến dịch'));
                const req = { type: 'inviteUserToGroups', userId: effectiveContactId, groupIds };
                const resp = await (liveZaloApi() as any).inviteUserToGroups(effectiveContactId, groupIds);
                db.updateCampaignContactStatus(item.id!, 'sent');
                db.saveSendLog({ ...logBase,
                    message: tr('[Mời nhóm] Mời vào {{count}} nhóm: {{v1}}', { count: groupIds.length, v1: groupIds.join(', ') }),
                    status: 'sent', send_type: 'invite_to_group',
                    data_request: JSON.stringify(req), data_response: JSON.stringify(resp) });
                Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] Invite ✅ → ${effectiveContactId} into ${groupIds.length} groups`);

            } else {
                const threadType = 0;
                const result = await sendBlocks(blocksToSend, effectiveContactId, threadType);
                const logMsg = sendMode === 'all'
                    ? tr('[{{sent}}/{{count}} nội dung] {{v1}}', { sent: result.sent, count: blocksToSend.length, v1: blocksToSend.map(describeBlock).join(' | ') })
                    : message;
                outcomeStatus = result.errors.length > 0 ? 'failed' : 'sent';
                outcomeError = result.errors.join('; ') || undefined;
                db.updateCampaignContactStatus(item.id!, outcomeStatus, outcomeError);
                db.saveSendLog({ ...logBase, message: logMsg, status: outcomeStatus,
                    error: result.errors.join('; ') || '',
                    data_request: JSON.stringify({ type: 'sendMessage', threadId: effectiveContactId, threadType, blocks: blocksToSend.length, sent: result.sent }),
                    data_response: result.responses.length > 0 ? JSON.stringify(result.responses.length === 1 ? result.responses[0] : result.responses) : '' });
            }

            if (outcomeStatus === 'sent') {
                this.failoverAttemptsByContact.delete(item.id!);
                await applyCampaignSuccessLabels({
                    zaloId: sendingZaloId,
                    channel,
                    threadId: effectiveContactId,
                    threadType: isGroup ? 1 : 0,
                    api: liveZaloApi(),
                    campaign: campaignData,
                });

                // Schedule Auto Follow-up Drip if enabled on campaign (1-on-1 contacts only)
                if (!isGroup && Number(campaignData?.followup_enabled) === 1) {
                    const scheduleDaysRaw = String((campaignData as any).followup_schedule_days || '').trim();
                    const aiFollowupEnabled = Number((campaignData as any).followup_ai_enabled) === 1;
                    const careGoal = ((campaignData as any).followup_care_goal || 'customer_care') as any;
                    if (scheduleDaysRaw || aiFollowupEnabled) {
                        try {
                            const AIFollowupService = require('../ai/AIFollowupService').default;
                            const { parseScheduleDays, DEFAULT_FOLLOWUP_DAYS } = require('../ai/AIFollowupService');
                            const days = parseScheduleDays(scheduleDaysRaw);
                            const customTpl = substitute(campaignData.followup_message || '').trim();
                            AIFollowupService.getInstance().enrollSequence({
                                ownerZaloId: sendingZaloId,
                                contactId: effectiveContactId,
                                displayName: effectiveDisplayName || '',
                                channel,
                                campaignId,
                                days: days.length > 0 ? days : [...DEFAULT_FOLLOWUP_DAYS],
                                careGoal,
                                useAiContext: aiFollowupEnabled,
                                stopOnReply: Number(campaignData.followup_stop_on_reply ?? 1) === 1,
                                customTemplates: customTpl ? { [(days[0] || 1)]: customTpl } : undefined,
                                triggerSentAt: Date.now(),
                            });
                        } catch (fuErr: any) {
                            Logger.warn(`[CRMQueue] AI follow-up sequence enroll error: ${fuErr?.message || fuErr}`);
                        }
                    } else if ((campaignData?.followup_message || '').trim()) {
                        const delayHours = Math.max(0.25, Number(campaignData.followup_delay_hours) || 24);
                        const followupText = substitute(campaignData.followup_message || '').trim();
                        if (followupText) {
                            const nowMs = Date.now();
                            db.scheduleCRMFollowup({
                                campaign_id: campaignId,
                                owner_zalo_id: sendingZaloId,
                                contact_id: effectiveContactId,
                                display_name: effectiveDisplayName || '',
                                channel,
                                trigger_sent_at: nowMs,
                                scheduled_at: nowMs + Math.round(delayHours * 3600 * 1000),
                                message: followupText,
                            });
                        }
                    }
                }
            }

            this.lastSentAt.set(zaloId, Date.now());
            db.save();

            if (outcomeStatus === 'failed' && outcomeError) {
                const detected = classifyPlatformRateLimit({
                    channel,
                    actionType: campaignType,
                    message: outcomeError,
                });
                if (detected) {
                    this.recordRateLimitHit({
                        zaloId: sendingZaloId,
                        channel,
                        limit_type: detected.limit_type,
                        scope: 'campaign',
                        campaign_id: campaignId,
                        campaign_name: campaignData?.name || '',
                        error_code: detected.error_code,
                        message: detected.message,
                        reset_at: detected.reset_at,
                        reset_exact: detected.reset_exact,
                    });
                    const attempts = this.failoverAttemptsByContact.get(item.id!) ?? 0;
                    if (attempts < 2 && this.markAccountCooldownAndCheckFailover(sendingZaloId, campaignData, channel, detected.reset_at)) {
                        this.failoverAttemptsByContact.set(item.id!, attempts + 1);
                        db.updateCampaignContactStatus(item.id!, 'pending');
                        db.save();
                        refundToken = true;
                        skipCooldown = true;
                        Logger.warn(`[CRMQueue] [C#${campaignId}] Account ${sendingZaloId} hit rate limit → re-queued ${effectiveContactId} for failover rotation`);
                        this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'pending', `Đổi nick dự phòng (${sendingZaloId} chạm giới hạn)`);
                        return;
                    }
                    // Single-account or all backups cooling down → protect remaining contacts!
                    const rlKey = `${zaloId}:${campaignId}`;
                    const rlStreak = (this.rateLimitStreakByCampaign.get(rlKey) || 0) + 1;
                    this.rateLimitStreakByCampaign.set(rlKey, rlStreak);
                    db.updateCampaignContactStatus(item.id!, 'pending');
                    db.save();
                    refundToken = true;
                    const immediatePause = detected.limit_type !== 'platform_spam_block' || rlStreak >= 2;
                    if (immediatePause) {
                        this.rateLimitStreakByCampaign.delete(rlKey);
                        const resumeAt = detected.reset_at || Date.now() + 15 * 60 * 1000;
                        const reason = tr('Tài khoản tạm chạm giới hạn tốc độ ({{err}}). Đã tự tạm dừng để bảo vệ nick và giữ nguyên liên hệ chờ gửi.', { err: detected.message || outcomeError });
                        if (db.autoStopCRMCampaign(campaignId, reason, resumeAt)) {
                            db.save();
                            Logger.warn(`[CRMQueue] 🛡️ Campaign ${campaignId} auto-paused on rate limit (streak=${rlStreak}): ${reason}`);
                            EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId, status: 'paused' });
                            EventBroadcaster.emit('crm:campaignAutoStopped', {
                                zaloId, campaignId, name: campaignData?.name || '', failures: rlStreak, reason, strangersOnly: false, resumeAt,
                            });
                            this.checkAndStopIfIdle(zaloId);
                            this.scheduleAutoResume();
                        }
                        return;
                    }
                    this.campaignRatePauseUntil.set(campaignId, Date.now() + 90_000);
                    this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'pending', 'Zalo tạm giới hạn tốc độ — tự chờ 90s rồi gửi tiếp');
                    return;
                }
            }

            if (outcomeStatus === 'sent') {
                this.rateLimitStreakByCampaign.delete(`${zaloId}:${campaignId}`);
            }

            Logger.log(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] ${outcomeStatus === 'failed' ? '❌ Failed' : outcomeError ? '⚠️ Partly sent' : '✅ Sent'} to ${effectiveContactId}`);
            this.broadcastProgress(zaloId, campaignId, effectiveContactId, outcomeStatus, outcomeError);
            this.finishContact(zaloId, campaignId, campaignData, outcome(outcomeStatus === 'failed', outcomeError));

        } catch (err: any) {
            const errMsg = err?.message || String(err);
            Logger.error(`[CRMQueue] [C#${campaignId}/T${slotIdx + 1}] ❌ Failed to send to ${effectiveContactId}: ${errMsg}`);
            const fallbackLogMsg = blocksToSend.length > 0
                ? blocksToSend.map(describeBlock).join(' | ')
                : (item.template_message || '(unknown)');
            try {
                db.updateCampaignContactStatus(item.id!, 'failed', errMsg);
                const errResponse: any = {
                    error: true,
                    message: errMsg,
                    errorCode: err?.errorCode ?? err?.code ?? err?.error_code ?? undefined,
                };
                db.saveSendLog({ ...logBase,
                    message: tr('[Lỗi] {{errMsg}} - {{fallbackLogMsg}}', { errMsg, fallbackLogMsg }),
                    status: 'failed', error: errMsg,
                    send_type: campaignType === 'friend_request' ? 'friend_request' : campaignType === 'mixed' ? 'mixed' : 'message',
                    data_request: JSON.stringify({ type: campaignType, contact_id: effectiveContactId }),
                    data_response: JSON.stringify(errResponse) });
                db.save();
            } catch (logErr: any) {
                Logger.error(`[CRMQueue] ❌ Failed to save error log: ${logErr.message}`);
            }
            const detectedLimit = classifyPlatformRateLimit({
                channel,
                actionType: campaignType,
                errorCode: err?.errorCode ?? err?.code ?? err?.error_code ?? undefined,
                message: errMsg,
            });
            if (detectedLimit) {
                this.recordRateLimitHit({
                    zaloId: sendingZaloId,
                    channel,
                    limit_type: detectedLimit.limit_type,
                    scope: 'campaign',
                    campaign_id: campaignId,
                    campaign_name: campaignData?.name || '',
                    error_code: detectedLimit.error_code,
                    message: detectedLimit.message,
                    reset_at: detectedLimit.reset_at,
                    reset_exact: detectedLimit.reset_exact,
                });
                const attempts = this.failoverAttemptsByContact.get(item.id!) ?? 0;
                if (attempts < 2 && this.markAccountCooldownAndCheckFailover(sendingZaloId, campaignData, channel, detectedLimit.reset_at)) {
                    this.failoverAttemptsByContact.set(item.id!, attempts + 1);
                    db.updateCampaignContactStatus(item.id!, 'pending');
                    db.save();
                    refundToken = true;
                    skipCooldown = true;
                    Logger.warn(`[CRMQueue] [C#${campaignId}] Account ${sendingZaloId} hit rate limit → re-queued ${effectiveContactId} for failover rotation`);
                    this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'pending', `Đổi nick dự phòng (${sendingZaloId} chạm giới hạn)`);
                    return;
                }
                const rlKey = `${zaloId}:${campaignId}`;
                const rlStreak = (this.rateLimitStreakByCampaign.get(rlKey) || 0) + 1;
                this.rateLimitStreakByCampaign.set(rlKey, rlStreak);
                db.updateCampaignContactStatus(item.id!, 'pending');
                db.save();
                refundToken = true;
                const immediatePause = detectedLimit.limit_type !== 'platform_spam_block' || rlStreak >= 2;
                if (immediatePause) {
                    this.rateLimitStreakByCampaign.delete(rlKey);
                    const resumeAt = detectedLimit.reset_at || Date.now() + 15 * 60 * 1000;
                    const reason = tr('Tài khoản tạm chạm giới hạn tốc độ ({{err}}). Đã tự tạm dừng để bảo vệ nick và giữ nguyên liên hệ chờ gửi.', { err: detectedLimit.message || errMsg });
                    if (db.autoStopCRMCampaign(campaignId, reason, resumeAt)) {
                        db.save();
                        Logger.warn(`[CRMQueue] 🛡️ Campaign ${campaignId} auto-paused on rate limit (streak=${rlStreak}): ${reason}`);
                        EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId, status: 'paused' });
                        EventBroadcaster.emit('crm:campaignAutoStopped', {
                            zaloId, campaignId, name: campaignData?.name || '', failures: rlStreak, reason, strangersOnly: false, resumeAt,
                        });
                        this.checkAndStopIfIdle(zaloId);
                        this.scheduleAutoResume();
                    }
                    return;
                }
                this.campaignRatePauseUntil.set(campaignId, Date.now() + 90_000);
                this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'pending', 'Zalo tạm giới hạn tốc độ — tự chờ 90s rồi gửi tiếp');
                return;
            }
            this.lastSentAt.set(zaloId, Date.now());
            this.broadcastProgress(zaloId, campaignId, effectiveContactId, 'failed', errMsg);
            this.finishContact(zaloId, campaignId, campaignData, outcome(true, errMsg));
        } finally {
            if (refundToken) {
                const cur = this.tokens.get(zaloId) ?? 0;
                this.tokens.set(zaloId, Math.min(this.MAX_TOKENS, cur + 1));
            }

            // Release slot & schedule this thread slot's next eligible send time
            const busySlots = this.busySlotsByCampaign.get(campaignId);
            busySlots?.delete(slotIdx);

            const slots = this.campaignSlotReadyAt.get(campaignId);
            if (slots && slotIdx < slots.length) {
                const ratePauseUntil = this.campaignRatePauseUntil.get(campaignId) || 0;
                const baseNext = skipCooldown ? 0 : Date.now() + this.computeContactDelayMs(item, campaignData);
                slots[slotIdx] = Math.max(baseNext, ratePauseUntil);
            }

            const nextCampInFlight = Math.max(0, (this.inFlightByCampaign.get(campaignId) ?? 1) - 1);
            if (nextCampInFlight === 0) this.inFlightByCampaign.delete(campaignId);
            else this.inFlightByCampaign.set(campaignId, nextCampInFlight);

            const nextAcctInFlight = Math.max(0, (this.inFlightByAccount.get(zaloId) ?? 1) - 1);
            this.inFlightByAccount.set(zaloId, nextAcctInFlight);

            // Check completion and stop the account dispatcher if no active campaigns / in-flight threads remain
            this.checkCampaignCompletion(campaignId, zaloId);
            if (nextAcctInFlight === 0) {
                this.checkAndStopIfIdle(zaloId);
            }
        }
    }

    /** true = the campaign has just finished (no contacts left to send). */
    private checkCampaignCompletion(campaignId: number, zaloId: string): boolean {
        try {
            const db = DatabaseService.getInstance();
            const campaign = db.getCRMCampaign(campaignId);
            if (!campaign || campaign.status !== 'active') return false;
            const contacts = db.getCampaignContacts(campaignId);
            const hasPending = contacts.some(c => c.status === 'pending' || c.status === 'sending');
            if (!hasPending) {
                db.updateCRMCampaignStatus(campaignId, 'done');
                db.save();
                this.cleanupCampaignState(campaignId);
                Logger.log(`[CRMQueue] Campaign ${campaignId} completed`);
                EventBroadcaster.emit('crm:campaignDone', { zaloId, campaignId });
                this.checkAndStopIfIdle(zaloId);
                return true;
            }
        } catch (err: any) {
            Logger.warn(`[CRMQueue] checkCampaignCompletion: ${err.message}`);
        }
        return false;
    }

    /**
     * After each contact sent / phone lookup: no recipients left → Completed (a finished campaign is not auto-stopped); otherwise record the consecutive
     * error streak; at the threshold, auto-stop.
     */
    private finishContact(zaloId: string, campaignId: number, campaign: CRMCampaign | null, outcome: StreakOutcome): void {
        if (this.checkCampaignCompletion(campaignId, zaloId)) return;
        this.trackFailureStreak(zaloId, campaignId, campaign, outcome);
    }

    /**
     * Consecutive send-error streak of contacts (shared/crm/campaignAutoStop): error +1, a successful send resets it to 0.
     */
    private trackFailureStreak(zaloId: string, campaignId: number, campaign: CRMCampaign | null, outcome: StreakOutcome): void {
        // Locked/deleted accounts never count toward stranger soft-throttle or consecutive failure auto-stop
        if (outcome.failed && classifyCampaignContactIssue({ status: 'failed', error: outcome.error }) === 'locked_account') {
            return;
        }
        // Early protection against Zalo stranger soft-throttle ("Không thể nhận tin nhắn từ bạn." x3 in a row):
        // Prevents burning through 10+ contacts when Zalo temporarily throttles stranger messages on a single account.
        const softKey = `${zaloId}:${campaignId}`;
        if (!outcome.failed) {
            this.strangerSoftBlockStreak.delete(softKey);
        } else if (isZaloStrangerSoftThrottle(outcome.error)) {
            const nextSoft = (this.strangerSoftBlockStreak.get(softKey) || 0) + 1;
            this.strangerSoftBlockStreak.set(softKey, nextSoft);
            if (nextSoft >= 3) {
                this.strangerSoftBlockStreak.delete(softKey);
                try {
                    const db = DatabaseService.getInstance();
                    const reason = tr('Zalo đang giới hạn mềm tin nhắn tới người lạ (3 liên hệ liên tiếp báo "Không thể nhận tin nhắn từ bạn."). Đã tự tạm dừng để bảo vệ nick — hãy chờ ~30 phút, chuyển sang chế độ Hỗn hợp (Nhắn tin + Kết bạn), hoặc bật Luân phiên nhiều nick Zalo.');
                    const resumeAt = Date.now() + 30 * 60 * 1000;
                    if (db.autoStopCRMCampaign(campaignId, reason, resumeAt)) {
                        db.save();
                        Logger.warn(`[CRMQueue] 🛡️ Campaign ${campaignId} auto-paused on Zalo stranger soft-throttle (3 consecutive "Không thể nhận tin nhắn từ bạn.")`);
                        EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId, status: 'paused' });
                        EventBroadcaster.emit('crm:campaignAutoStopped', {
                            zaloId, campaignId, name: campaign?.name || '', failures: nextSoft, reason, strangersOnly: true, resumeAt,
                        });
                        this.recordRateLimitHit({
                            zaloId,
                            channel: (campaign as any)?.channel || db.getAccountChannel(zaloId) || 'zalo',
                            limit_type: 'zalo_stranger_limit',
                            scope: 'campaign',
                            campaign_id: campaignId,
                            campaign_name: campaign?.name || '',
                            message: reason,
                            reset_at: resumeAt,
                            reset_exact: 0,
                        });
                        this.checkAndStopIfIdle(zaloId);
                        this.scheduleAutoResume();
                        return;
                    }
                } catch (err: any) {
                    Logger.warn(`[CRMQueue] strangerSoftBlockStreak auto-stop error: ${err?.message || err}`);
                }
            }
        } else {
            this.strangerSoftBlockStreak.delete(softKey);
        }

        if (!outcome.counted) return;
        try {
            const db = DatabaseService.getInstance();
            const failures = db.recordCampaignOutcome(campaignId, outcome.failed);
            if (!outcome.failed || !shouldAutoStopCampaign(failures, campaign?.stop_after_failures)) return;
            const reason = campaignAutoStopReason(failures, outcome.error, { strangersOnly: outcome.strangersOnly });
            const resumeAt = campaignFlag(campaign?.stop_resume_next_day) ? campaignAutoResumeAt(Date.now(), campaign?.daily_start_time) : 0;
            if (!db.autoStopCRMCampaign(campaignId, reason, resumeAt)) return;
            db.save();
            Logger.warn(`[CRMQueue] ⏸ Campaign ${campaignId} auto-stopped: ${reason}${resumeAt ? ` (resumes ${new Date(resumeAt).toISOString()})` : ''}`);
            EventBroadcaster.emit('crm:campaignChanged', { action: 'status', ownerZaloId: zaloId, campaignId, status: 'paused' });
            EventBroadcaster.emit('crm:campaignAutoStopped', {
                zaloId, campaignId, name: campaign?.name || '', failures, reason, strangersOnly: outcome.strangersOnly, resumeAt,
            });
            this.recordRateLimitHit({
                zaloId,
                channel: (campaign as any)?.channel || db.getAccountChannel(zaloId) || 'zalo',
                limit_type: 'auto_stop',
                scope: 'campaign',
                campaign_id: campaignId,
                campaign_name: campaign?.name || '',
                message: reason,
                reset_at: resumeAt || 0,
                reset_exact: resumeAt ? 1 : 0,
            });
            this.checkAndStopIfIdle(zaloId);
            if (resumeAt) this.scheduleAutoResume();
        } catch (err: any) {
            Logger.warn(`[CRMQueue] trackFailureStreak: ${err.message}`);
        }
    }

    private broadcastProgress(zaloId: string, campaignId: number, contactId: string, status: string, error?: string): void {
        const db = DatabaseService.getInstance();
        const dailyCount = db.getDailySentCountForCampaign(campaignId);
        EventBroadcaster.emit('crm:queueUpdate', {
            zaloId, campaignId, contactId, status, error,
            tokens: this.tokens.get(zaloId) ?? 0,
            maxTokens: this.MAX_TOKENS,
            lastSentAt: this.lastSentAt.get(zaloId) ?? 0,
            dailySentCount: dailyCount,
            activeThreads: this.inFlightByAccount.get(zaloId) ?? 0,
            activeCampaigns: this.activeCampaignCountByAccount.get(zaloId) ?? 0,
        });
    }

    private broadcastStatus(zaloId: string, type: string): void {
        const isDailyPaused = type === 'daily_limit_reached' || type === 'waiting_for_start_time';
        EventBroadcaster.emit('crm:queueStatus', {
            zaloId, type,
            tokens: this.tokens.get(zaloId) ?? 0,
            maxTokens: this.MAX_TOKENS,
            lastSentAt: this.lastSentAt.get(zaloId) ?? 0,
            dailyPaused: isDailyPaused,
            activeThreads: this.inFlightByAccount.get(zaloId) ?? 0,
            activeCampaigns: this.activeCampaignCountByAccount.get(zaloId) ?? 0,
        });
    }

    /**
     * Resolve a phone number to Zalo UID via API.
     * Normalizes +84/84 → 0 and surfaces Zalo search rate-limit errors instead of masking them as "not found".
     */
    private async resolvePhoneContact(phone: string, api: any): Promise<{ uid?: string; name?: string; rateLimitError?: Error } | null> {
        const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
            Promise.race([
                promise,
                new Promise<T>((_, reject) => setTimeout(() => reject(new Error('API timeout')), ms)),
            ]);
        const normalizedPhone = normalizeVietnamesePhoneForZalo(phone);
        try {
            const res: any = await withTimeout(api.findUser(normalizedPhone), this.PHONE_RESOLVE_TIMEOUT_MS);
            const u: any = res?.response ?? res;
            if (!u?.uid) return null;
            let name = u.display_name || u.zalo_name || normalizedPhone;
            try {
                const infoRes: any = await withTimeout(api.getUserInfo(u.uid), this.PHONE_RESOLVE_TIMEOUT_MS);
                const profile: any = infoRes?.response?.changed_profiles?.[u.uid] ?? infoRes?.changed_profiles?.[u.uid];
                if (profile) {
                    name = profile.displayName || profile.zaloName || profile.name || name;
                }
            } catch { /* getUserInfo failure is non-fatal */ }
            return { uid: String(u.uid), name };
        } catch (err: any) {
            const limit = classifyPlatformRateLimit({
                channel: 'zalo',
                actionType: 'find_user',
                errorCode: err?.errorCode ?? err?.code ?? err?.error_code ?? undefined,
                message: err?.message || String(err),
            });
            if (limit) {
                const wrapped: any = new Error(err?.message || limit.message);
                wrapped.code = err?.code ?? err?.errorCode ?? limit.error_code;
                return { rateLimitError: wrapped };
            }
            return null;
        }
    }
}

/** Normalize Vietnamese phone number (+84 / 84 / formatted) → 0xxxxxxxxx for Zalo findUser. */
function normalizeVietnamesePhoneForZalo(raw: string): string {
    const cleaned = String(raw || '').trim().replace(/[\s().-]/g, '');
    if (cleaned.startsWith('+84')) return '0' + cleaned.slice(3).replace(/^0+/, '');
    if (/^84[2-9]\d{8,9}$/.test(cleaned)) return '0' + cleaned.slice(2);
    return cleaned;
}

/**
 * Detect whether a Zalo campaign `contact_id` is a phone number that must be resolved to a UID via `findUser`.
 * Handles both explicit `phone:0906498882` AND raw phone numbers like `0906498882`, `+8490649882`, `8490649882`.
 * Real Zalo UIDs are 16–20 digit numeric IDs and never start with `0` or `+`.
 */
function extractZaloPhoneToResolve(contactId: string): string | null {
    const raw = String(contactId || '').trim();
    if (!raw) return null;
    if (raw.startsWith('phone:')) {
        const p = normalizeVietnamesePhoneForZalo(raw.slice(6));
        return p || null;
    }
    const cleaned = raw.replace(/[\s().-]/g, '');
    // Vietnamese mobile / landline: 0[2-9] + 8-9 digits, or +84/84 + [2-9] + 8-9 digits
    if (/^0[2-9]\d{8,9}$/.test(cleaned) || /^\+?84[2-9]\d{8,9}$/.test(cleaned)) {
        return normalizeVietnamesePhoneForZalo(cleaned);
    }
    // International E.164 with explicit leading '+'
    if (/^\+\d{9,15}$/.test(cleaned)) {
        return cleaned;
    }
    return null;
}

/** Compute effective daily send limit for a campaign (respects Warm-up gradual ramp-up if enabled). */
export function computeEffectiveDailyLimit(campaign: Partial<CRMCampaign> | null | undefined, nowMs = Date.now()): number {
    if (!campaign) return 0;
    const baseLimit = Math.max(0, Number(campaign.daily_send_limit) || 0);
    if (Number(campaign.warmup_enabled) !== 1) return baseLimit;

    const startLimit = Math.max(1, Number(campaign.warmup_start_limit) || 15);
    const dailyStep = Math.max(0, Number(campaign.warmup_daily_step) || 10);
    const startedAt = Number(campaign.warmup_started_at) || Number(campaign.created_at) || nowMs;
    const daysElapsed = Math.max(0, Math.floor((nowMs - startedAt) / (24 * 60 * 60 * 1000)));
    const warmupLimit = startLimit + daysElapsed * dailyStep;
    return baseLimit > 0 ? Math.min(baseLimit, warmupLimit) : warmupLimit;
}

/** Result of one contact for the consecutive error streak. */
type StreakOutcome = { failed: boolean; error?: string; counted: boolean; strangersOnly: boolean };

export default CRMQueueService;

/** Detects Zalo's account-level soft throttle error for stranger messages. */
function isZaloStrangerSoftThrottle(errMsg?: string): boolean {
    const lower = String(errMsg || '').toLowerCase();
    return lower.includes('không thể nhận tin nhắn từ bạn');
}

/**
 * Check whether a message send error is because the user blocks strangers.
 * If so → the mixed mode falls back to sending a friend request.
 */
function isMixedFallbackError(err: any): boolean {
    const code = Number(err?.errorCode ?? err?.code ?? err?.error_code ?? -1);
    if ([4, 9, 214, 216, 576, 579].includes(code)) return true;
    const msg = String(err?.message || '').toLowerCase();
    return (
        msg.includes('block') ||
        msg.includes('chặn') ||
        msg.includes('bạn bè') ||
        msg.includes('không thể gửi') ||
        msg.includes('không thể nhận tin nhắn') ||
        msg.includes('không hợp lệ') ||
        msg.includes('stranger') ||
        msg.includes('not friend') ||
        msg.includes('permission')
    );
}
