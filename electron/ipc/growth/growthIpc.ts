/**
 * growthIpc.ts
 *
 * Registers IPC handlers for the Zago Care Growth & Automation Suite (Features #1–#8):
 *  - AI Realtime Lead Scoring, Anti-Drop Watchdog, EOD Lark Summary & Kanban Pipeline
 *  - Account Warm-up Scheduler, Cross-Account Deduplication, Round-Robin Failover & AI Smart Spin
 *  - GoTek (gotek.asia) Website Form -> 30s Auto-Zalo Greeting & Dual-Route Server Health/Sync
 */

import { ipcMain } from 'electron';
import AILeadScoringService from '../../../src/services/ai/AILeadScoringService';
import LarkAlertService from '../../../src/services/notifications/LarkAlertService';
import AccountProtectionService from '../../../src/services/crm/AccountProtectionService';
import { getSmartSpinConfig, saveSmartSpinConfig } from '../../../src/services/crm/campaignSmartSpin';
import GotekLeadWebhookService from '../../../src/services/crm/GotekLeadWebhookService';
import ExternalCRMSyncService, { type ExternalCRMProvider, type SyncDirection } from '../../../src/services/crm/ExternalCRMSyncService';
import WorkspaceManager from '../../../src/utils/app/WorkspaceManager';
import { proxyToBossWithResult } from '../network/proxyHelper';

function isEmployeeMode(): boolean {
    try {
        return WorkspaceManager.getInstance().getActiveWorkspace()?.type === 'remote';
    } catch {
        return false;
    }
}

export function registerGrowthIpc(): void {
    // ─── Features #1, #2, #7: AI Lead Scoring, Anti-Drop & Kanban Pipeline ───
    ipcMain.handle('growth:leads:list', async (_e, opts?: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:list', opts || {});
            return { success: true, ...AILeadScoringService.getInstance().listPipelineLeads(opts) };
        } catch (e: any) {
            return { success: false, leads: [], error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:get', async (_e, params: { ownerZaloId: string; contactId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:get', params || {});
            return { success: true, lead: AILeadScoringService.getInstance().getLeadByContact(params.ownerZaloId, params.contactId) };
        } catch (e: any) {
            return { success: false, lead: null, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:map', async (_e, params: { ownerZaloId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:map', params || {});
            return { success: true, map: AILeadScoringService.getInstance().getLeadsMapByOwner(params.ownerZaloId) };
        } catch (e: any) {
            return { success: false, map: {}, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:setTier', async (_e, params: { ownerZaloId: string; contactId: string; tier: 'hot' | 'warm' | 'cold' | null; displayName?: string; channel?: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:setTier', params || {});
            return AILeadScoringService.getInstance().setManualTier(params);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:checkDuplicate', async (_e, params: { senderZaloId: string; contactId: string; phone?: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:checkDuplicate', params || {});
            return { success: true, ...AccountProtectionService.getInstance().checkCrossAccountDuplicate(params) };
        } catch (e: any) {
            return { success: false, isDuplicate: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:assignOwner', async (_e, params: { contactId?: string; phone?: string; primaryOwnerZaloId: string; displayName?: string; note?: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:assignOwner', params || {});
            return AccountProtectionService.getInstance().assignPrimaryOwner(params);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:releaseOwner', async (_e, params: { normalizedKey: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:releaseOwner', params || {});
            return AccountProtectionService.getInstance().releasePrimaryOwner(params.normalizedKey);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:listOwners', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:listOwners', {});
            return { success: true, items: AccountProtectionService.getInstance().listPrimaryOwners() };
        } catch (e: any) {
            return { success: false, items: [], error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:update', async (_e, params: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:update', params || {});
            return AILeadScoringService.getInstance().updateLead(params);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:delete', async (_e, params: { ownerZaloId: string; contactId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:delete', params);
            return AILeadScoringService.getInstance().deleteLead(params.ownerZaloId, params.contactId);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:rescan', async (_e, params?: { ownerZaloId?: string; limit?: number }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:rescan', params || {}, { timeoutMs: 45_000 });
            const res = await AILeadScoringService.getInstance().rescanRecentConversations(params?.ownerZaloId, params?.limit || 80);
            return { success: true, ...res };
        } catch (e: any) {
            return { success: false, scanned: 0, hot: 0, warm: 0, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:getConfig', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:getConfig', {});
            return { success: true, config: AILeadScoringService.getInstance().getConfig() };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:saveConfig', async (_e, patch: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:saveConfig', patch || {});
            return { success: true, config: AILeadScoringService.getInstance().saveConfig(patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:antiDrop', async (_e, opts?: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:antiDrop', opts || {});
            return { success: true, items: AILeadScoringService.getInstance().getAntiDropLeads(opts) };
        } catch (e: any) {
            return { success: false, items: [], error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:leads:sendEodLark', async (_e, opts?: { webhookUrl?: string; recipientName?: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:leads:sendEodLark', opts || {});
            return await AILeadScoringService.getInstance().sendEndOfDaySummaryToLark(true, opts);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:lark:recipientsList', async () => {
        try {
            return { success: true, recipients: LarkAlertService.getInstance().listRecipients() };
        } catch (e: any) {
            return { success: false, recipients: [], error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:lark:recipientSave', async (_e, input: { id?: string; name: string; role?: string; webhookUrl: string }) => {
        try {
            const recipient = LarkAlertService.getInstance().saveRecipient(input);
            return { success: true, recipient, recipients: LarkAlertService.getInstance().listRecipients() };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:lark:recipientDelete', async (_e, { id }: { id: string }) => {
        try {
            const recipients = LarkAlertService.getInstance().deleteRecipient(id);
            return { success: true, recipients };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    // ─── Features #3, #4, #5, #6: Warm-up, Round-Robin, Dedup & Smart Spin ──
    ipcMain.handle('growth:protection:getAll', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:getAll', {});
            const p = AccountProtectionService.getInstance();
            return {
                success: true,
                warmups: p.listWarmupConfigs(),
                dedup: p.getDedupConfig(),
                roundRobin: p.getRoundRobinConfig(),
                smartSpin: getSmartSpinConfig(),
            };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:saveWarmup', async (_e, params: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:saveWarmup', params);
            return { success: true, warmup: AccountProtectionService.getInstance().saveWarmupConfig(params) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:saveDedup', async (_e, patch: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:saveDedup', patch);
            return { success: true, dedup: AccountProtectionService.getInstance().saveDedupConfig(patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:scanDuplicates', async (_e, opts?: { limit?: number }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:scanDuplicates', opts || {});
            return { success: true, items: AccountProtectionService.getInstance().scanCrossAccountDuplicates(opts?.limit || 50) };
        } catch (e: any) {
            return { success: false, items: [], error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:saveRoundRobin', async (_e, patch: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:saveRoundRobin', patch);
            return { success: true, roundRobin: AccountProtectionService.getInstance().saveRoundRobinConfig(patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:protection:saveSmartSpin', async (_e, patch: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:protection:saveSmartSpin', patch);
            return { success: true, smartSpin: saveSmartSpinConfig(patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    // ─── Feature #8: GoTek Website Form -> 30s Zalo Auto-Greeting & Sync ────
    ipcMain.handle('growth:gotek:getConfig', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:getConfig', {});
            const svc = GotekLeadWebhookService.getInstance();
            return {
                success: true,
                config: svc.getConfig(),
                serverStatus: svc.getServerStatus(),
                recentLeads: svc.listRecentLeads(40),
            };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:gotek:saveConfig', async (_e, patch: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:saveConfig', patch || {});
            return { success: true, config: GotekLeadWebhookService.getInstance().saveConfig(patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:gotek:ping', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:ping', {});
            return await GotekLeadWebhookService.getInstance().pingGotekServer();
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:gotek:pollNow', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:pollNow', {});
            const res = await GotekLeadWebhookService.getInstance().pollPendingLeadsFromGotek();
            return { success: true, ...res, recentLeads: GotekLeadWebhookService.getInstance().listRecentLeads(40) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:gotek:testLead', async (_e, lead: any) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:testLead', lead || {});
            return await GotekLeadWebhookService.getInstance().handleIncomingLead(lead || {});
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('growth:gotek:syncPipeline', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('growth:gotek:syncPipeline', {});
            return await GotekLeadWebhookService.getInstance().syncPipelineToGotek();
        } catch (e: any) {
            return { success: false, synced: 0, error: e?.message || String(e) };
        }
    });

    // ─── ZAGO15 #7: Bidirectional Customer Sync (SaleMate CRM & GoTek CRM) ──
    ipcMain.handle('crm:externalSync:getConfigs', async () => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('crm:externalSync:getConfigs', {});
            const svc = ExternalCRMSyncService.getInstance();
            return { success: true, configs: svc.getConfigs(), logs: svc.listLogs(undefined, 30), retries: svc.listRetries() };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('crm:externalSync:saveConfig', async (_e, params: { provider: ExternalCRMProvider; patch: any }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('crm:externalSync:saveConfig', params);
            return { success: true, config: ExternalCRMSyncService.getInstance().saveConfig(params.provider, params.patch || {}) };
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('crm:externalSync:testConnection', async (_e, params: { provider: ExternalCRMProvider }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('crm:externalSync:testConnection', params);
            return await ExternalCRMSyncService.getInstance().testConnection(params.provider);
        } catch (e: any) {
            return { success: false, mockMode: true, latencyMs: 0, message: e?.message || String(e) };
        }
    });

    ipcMain.handle('crm:externalSync:runSync', async (_e, params: { provider: ExternalCRMProvider; direction?: SyncDirection; dryRun?: boolean; limit?: number }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('crm:externalSync:runSync', params, { timeoutMs: 45_000 });
            return await ExternalCRMSyncService.getInstance().runSync(params);
        } catch (e: any) {
            return { success: false, error: e?.message || String(e) };
        }
    });

    ipcMain.handle('crm:externalSync:retryFailed', async (_e, params: { provider: ExternalCRMProvider }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('crm:externalSync:retryFailed', params);
            return { success: true, ...(await ExternalCRMSyncService.getInstance().retryPending(params.provider)) };
        } catch (e: any) {
            return { success: false, retried: 0, succeeded: 0, failed: 0, error: e?.message || String(e) };
        }
    });
}
