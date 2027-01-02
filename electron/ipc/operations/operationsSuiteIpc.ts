/**
 * operationsSuiteIpc.ts
 * Unified IPC registration for Zago Care v2.2.3 Operations Suite:
 *  - Customer 360° Cross-Channel Profile
 *  - AI 1-Click Long Conversation Summarizer & Order Extractor + Quick ERP Task / Hot Lead creation
 *  - Facebook Fanpage Auto-Comment -> Hide + Auto-Inbox + Hot Pipeline
 *  - AI 3-Mode Auto-Reply (Copilot / Anti-Drop SLA / After-Hours)
 *  - AI Daily Staff CSKH Quality Audit (Auto QA + Lark Bot)
 *  - Storage Optimizer (DB + WAL + Media Cache Cleanup & Optimize/VACUUM)
 *  - Team Routing & Anti-Drop SLA Escalation
 *  - Unified Account Health Radar (Zalo / Facebook Personal E2EE & Fanpage / Telegram)
 */
import { ipcMain } from 'electron';
import { v4 as uuid } from 'uuid';
import DatabaseService from '../../../src/services/database/DatabaseService';
import WorkspaceManager from '../../../src/utils/app/WorkspaceManager';
import AIAssistantService from '../../../src/services/ai/AIAssistantService';
import AIAutoReplyService from '../../../src/services/ai/AIAutoReplyService';
import AIStaffQAService from '../../../src/services/ai/AIStaffQAService';
import FanpageAutoCommentService from '../../../src/services/facebook/FanpageAutoCommentService';
import StorageOptimizerService from '../../../src/services/maintenance/StorageOptimizerService';
import TeamRoutingService from '../../../src/services/team/TeamRoutingService';
import AccountHealthService from '../../../src/services/health/AccountHealthService';
import Logger from '../../../src/utils/Logger';

export function registerOperationsSuiteIpc(): void {
  // ── 1. Customer 360° Cross-Channel Profile ─────────────────────────────
  ipcMain.handle('ops:customer360', async (_e, params: { ownerZaloId: string; contactId: string }) => {
    try {
      const data = DatabaseService.getInstance().getCustomer360(params.ownerZaloId, params.contactId);
      return { success: true, data };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 2. AI 1-Click Summarizer & Order Extractor ─────────────────────────
  ipcMain.handle('ops:summarizeOrder', async (_e, params: { zaloId: string; threadId: string; channel?: string; limit?: number }) => {
    try {
      return await AIAssistantService.getInstance().summarizeAndExtractOrder(params);
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:createOrderErpTask', async (_e, params: {
    ownerZaloId: string;
    contactId: string;
    title: string;
    description: string;
    phone?: string;
    dealValue?: number;
  }) => {
    try {
      const db = DatabaseService.getInstance();
      const now = Date.now();
      const taskId = `order_${uuid().slice(0, 12)}`;
      db.run(
        `INSERT INTO erp_tasks (id, title, description, status, priority, linked_contact_id, created_at, updated_at)
         VALUES (?, ?, ?, 'todo', 'high', ?, ?, ?)`,
        [taskId, params.title.slice(0, 200), params.description.slice(0, 2000), params.contactId, now, now],
      );
      if (params.ownerZaloId && params.contactId) {
        db.run(
          `INSERT INTO crm_lead_scores
           (owner_zalo_id, contact_id, display_name, phone, tier, score, stage, deal_value, intent_summary, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'hot', 90, 'quoted', ?, ?, 'ai_order_extract', ?, ?)
           ON CONFLICT(owner_zalo_id, contact_id) DO UPDATE SET
             tier=CASE WHEN crm_lead_scores.tier_locked = 1 THEN crm_lead_scores.manual_tier ELSE 'hot' END,
             score=MAX(crm_lead_scores.score, 90),
             phone=CASE WHEN excluded.phone != '' THEN excluded.phone ELSE crm_lead_scores.phone END,
             deal_value=CASE WHEN excluded.deal_value > 0 THEN excluded.deal_value ELSE crm_lead_scores.deal_value END,
             intent_summary=excluded.intent_summary,
             updated_at=excluded.updated_at`,
          [
            params.ownerZaloId,
            params.contactId,
            params.title.slice(0, 120),
            String(params.phone || ''),
            Number(params.dealValue) || 0,
            params.description.slice(0, 300),
            now,
            now,
          ],
        );
      }
      return { success: true, taskId };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 3. Facebook Fanpage Auto-Comment -> Hide + Auto-Inbox + Hot Lead ───
  ipcMain.handle('ops:fanpageRulesList', async () => {
    try {
      return {
        success: true,
        rules: FanpageAutoCommentService.getInstance().listRules(),
        logs: FanpageAutoCommentService.getInstance().listLogs(60),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), rules: [], logs: [] };
    }
  });

  ipcMain.handle('ops:fanpageRuleSave', async (_e, rule: any) => {
    try {
      const saved = FanpageAutoCommentService.getInstance().saveRule(rule);
      return { success: Boolean(saved), rule: saved };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:fanpageRuleDelete', async (_e, { id }: { id: number }) => {
    try {
      FanpageAutoCommentService.getInstance().deleteRule(id);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:fanpagePollNow', async () => {
    try {
      const res = await FanpageAutoCommentService.getInstance().pollAllEnabledRules();
      return { success: true, ...res };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 4. AI 3-Mode Auto-Reply (Copilot / SLA Fallback / After-Hours) ─────
  ipcMain.handle('ops:autoReplyGet', async () => {
    try {
      const svc = AIAutoReplyService.getInstance();
      const config = svc.getConfig();
      return {
        success: true,
        config,
        inWorkHours: svc.isWithinWorkHours(config),
        logs: svc.listLogs(50),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:autoReplySave', async (_e, patch: any) => {
    try {
      const config = AIAutoReplyService.getInstance().saveConfig(patch);
      return { success: true, config };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 5. AI Staff Quality Audit (Auto QA) ────────────────────────────────
  ipcMain.handle('ops:staffQaList', async () => {
    try {
      return { success: true, reports: AIStaffQAService.getInstance().listReports(30) };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), reports: [] };
    }
  });

  ipcMain.handle('ops:staffQaRun', async (_e, opts?: { days?: number; sendToLark?: boolean }) => {
    try {
      return await AIStaffQAService.getInstance().runDailyAudit(opts);
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), reports: [], larkSent: false };
    }
  });

  ipcMain.handle('ops:staffQaThreadReviews', async (_e, params?: { reportDate?: string; staffId?: string; limit?: number }) => {
    try {
      return { success: true, reviews: AIStaffQAService.getInstance().listThreadReviews(params) };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), reviews: [] };
    }
  });

  // ── 6. Storage Optimizer (DB + WAL + Media Cache) ──────────────────────
  ipcMain.handle('ops:storageAnalyze', async () => {
    try {
      return { success: true, analysis: await StorageOptimizerService.getInstance().analyzeStorage() };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:storageCleanMedia', async (_e, opts: { olderThanDays?: number; othersAndMutedOnly?: boolean }) => {
    try {
      return await StorageOptimizerService.getInstance().cleanMediaCache(opts || {});
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), deletedFiles: 0, freedBytes: 0 };
    }
  });

  ipcMain.handle('ops:storageOptimizeDb', async (_e, opts?: { vacuum?: boolean }) => {
    try {
      return StorageOptimizerService.getInstance().optimizeDatabase(opts);
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 7. Team Routing & Anti-Drop SLA ────────────────────────────────────
  ipcMain.handle('ops:routingGet', async () => {
    try {
      const svc = TeamRoutingService.getInstance();
      return {
        success: true,
        config: svc.getConfig(),
        employees: svc.listEmployees(),
        slaEvents: svc.listSlaEvents(50),
        assignments: svc.listAssignments(60),
        rules: svc.listRules(),
        workload: svc.getWorkloadSummary(),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('ops:routingRuleSave', async (_e, rule: any) => {
    try { return TeamRoutingService.getInstance().saveRule(rule); }
    catch (err: any) { return { success: false, error: err?.message || String(err) }; }
  });

  ipcMain.handle('ops:routingRuleDelete', async (_e, { id }: { id: number }) => {
    try { return TeamRoutingService.getInstance().deleteRule(Number(id)); }
    catch (err: any) { return { success: false, error: err?.message || String(err) }; }
  });

  ipcMain.handle('ops:routingReassign', async (_e, params: { ownerZaloId: string; threadId: string; assigneeId: string; assigneeName?: string }) => {
    try { return TeamRoutingService.getInstance().reassignThread(params); }
    catch (err: any) { return { success: false, error: err?.message || String(err) }; }
  });

  ipcMain.handle('ops:routingSave', async (_e, patch: any) => {
    try {
      const config = TeamRoutingService.getInstance().saveConfig(patch);
      return { success: true, config };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err) };
    }
  });

  // ── 8. Account Health Radar (with Boss proxy + proactive 1-click reconnect) ──
  ipcMain.handle('ops:healthSnapshot', async () => {
    try {
      const ws = WorkspaceManager.getInstance().getActiveWorkspace();
      if (ws?.type === 'remote') {
        const { proxyToBossWithResult } = require('../network/proxyHelper');
        return await proxyToBossWithResult('ops:healthSnapshot', {});
      }
      return { success: true, ...AccountHealthService.getInstance().getHealthSnapshot() };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), accounts: [] };
    }
  });

  // ── 9. Real-time All-Accounts Command Center (ZAGO15 #12) ──────────────
  ipcMain.handle('ops:liveDashboardSnapshot', async () => {
    try {
      const ws = WorkspaceManager.getInstance().getActiveWorkspace();
      if (ws?.type === 'remote') {
        const { proxyToBossWithResult } = require('../network/proxyHelper');
        return await proxyToBossWithResult('ops:liveDashboardSnapshot', {});
      }
      const LiveDashboardService = require('../../../src/services/operations/LiveDashboardService').default;
      return { success: true, ...LiveDashboardService.getInstance().getSnapshot() };
    } catch (err: any) {
      return { success: false, error: err?.message || String(err), accounts: [], recentEvents: [] };
    }
  });

  Logger.log('[operationsSuiteIpc] Registered Operations Suite IPC handlers');
}
