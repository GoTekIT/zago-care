import { ipcMain } from 'electron';
import * as os from 'os';
import TeamCollaborationService from '../../../src/services/collaboration/TeamCollaborationService';
import LarkAlertService from '../../../src/services/notifications/LarkAlertService';
import WorkspaceManager from '../../../src/utils/app/WorkspaceManager';
import { proxyToBossWithResult } from '../network/proxyHelper';

function isEmployeeMode(): boolean {
    try {
        const activeWs = WorkspaceManager.getInstance().getActiveWorkspace();
        if (activeWs?.type === 'remote') return true;
    } catch {}
    return false;
}

function resolveLocalActor(): { agentId: string; agentName: string } {
    try {
        const ws = WorkspaceManager.getInstance().getActiveWorkspace() as any;
        if (ws?.type === 'remote') {
            const id = String(ws.employeeId || ws.id || os.hostname());
            const name = String(ws.employeeName || ws.name || os.hostname());
            return { agentId: id, agentName: name };
        }
    } catch {}
    return { agentId: 'boss', agentName: `Quản lý (${os.hostname()})` };
}

export function registerCollaborationIpc(): void {
    const collab = TeamCollaborationService.getInstance();
    const lark = LarkAlertService.getInstance();

    // ─── Agent Live Presence & Thread Assignment ─────────────────────────────
    ipcMain.handle('collab:setPresence', async (_e, params: {
        zaloId: string;
        threadId: string;
        state: 'viewing' | 'typing' | 'leave';
        agentId?: string;
        agentName?: string;
    }) => {
        try {
            const actor = resolveLocalActor();
            const payload = {
                zaloId: params.zaloId,
                threadId: params.threadId,
                state: params.state,
                agentId: params.agentId || actor.agentId,
                agentName: params.agentName || actor.agentName,
            };
            if (isEmployeeMode()) return await proxyToBossWithResult('collab:setPresence', payload);
            const agents = collab.setPresence(payload);
            return { success: true, agents };
        } catch (e: any) {
            return { success: false, error: e.message, agents: [] };
        }
    });

    ipcMain.handle('collab:getPresence', async (_e, params: { zaloId: string; threadId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('collab:getPresence', params);
            return { success: true, agents: collab.getPresence(params.zaloId, params.threadId) };
        } catch (e: any) {
            return { success: false, error: e.message, agents: [] };
        }
    });

    ipcMain.handle('collab:getAssignment', async (_e, params: { zaloId: string; threadId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('collab:getAssignment', params);
            return { success: true, assignment: collab.getAssignment(params.zaloId, params.threadId) };
        } catch (e: any) {
            return { success: false, error: e.message, assignment: null };
        }
    });

    ipcMain.handle('collab:assignThread', async (_e, params: {
        zaloId: string;
        threadId: string;
        assigneeId: string;
        assigneeName: string;
    }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('collab:assignThread', params);
            const assignment = collab.assignThread({ ...params, autoAssigned: false });
            return { success: true, assignment };
        } catch (e: any) {
            return { success: false, error: e.message, assignment: null };
        }
    });

    ipcMain.handle('collab:listOnlineAgents', async (_e, params: { zaloId: string }) => {
        try {
            if (isEmployeeMode()) return await proxyToBossWithResult('collab:listOnlineAgents', params);
            const agents = collab.listOnlineAgents(params.zaloId);
            return { success: true, agents };
        } catch (e: any) {
            return { success: false, error: e.message, agents: [] };
        }
    });

    ipcMain.handle('collab:getAutoAssignConfig', async () => {
        try {
            return { success: true, config: collab.getAutoAssignConfig() };
        } catch (e: any) {
            return { success: false, error: e.message, config: { enabled: false, includeBoss: true } };
        }
    });

    ipcMain.handle('collab:setAutoAssignConfig', async (_e, cfg: { enabled?: boolean; includeBoss?: boolean }) => {
        try {
            return { success: true, config: collab.setAutoAssignConfig(cfg || {}) };
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('collab:getLocalActor', async () => {
        return { success: true, actor: resolveLocalActor() };
    });

    // ─── Lark SLA & Daily KPI Alerts ─────────────────────────────────────────
    ipcMain.handle('lark:getConfig', async () => {
        try {
            return { success: true, config: lark.getConfig() };
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('lark:saveConfig', async (_e, partial: any) => {
        try {
            return { success: true, config: lark.saveConfig(partial || {}) };
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('lark:testAlert', async (_e, params?: { webhookUrl?: string }) => {
        try {
            return await lark.sendTestAlert(params?.webhookUrl);
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('lark:sendDailyReportNow', async () => {
        try {
            return await lark.sendDailyKpiReport(true);
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('lark:getKpiSnapshot', async () => {
        try {
            return { success: true, snapshot: lark.collectDailyKpiSnapshot() };
        } catch (e: any) {
            return { success: false, error: e.message };
        }
    });
}
