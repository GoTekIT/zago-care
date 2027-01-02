import { ipcMain } from 'electron';
import * as os from 'os';
import MobileRemoteService, { type MobileRole } from '../../../src/services/mobile/MobileRemoteService';

function getLanUrls(port = 9900): string[] {
  const urls: string[] = [`http://127.0.0.1:${port}/mobile`];
  try {
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      for (const info of ifaces || []) {
        if (info.family === 'IPv4' && !info.internal) {
          urls.push(`http://${info.address}:${port}/mobile`);
        }
      }
    }
  } catch {}
  return urls;
}

export function registerMobileRemoteIpc(): void {
  ipcMain.handle('mobile:getStatus', async () => {
    const svc = MobileRemoteService.getInstance();
    return {
      success: true,
      enabled: svc.isEnabled(),
      lanUrls: getLanUrls(9900),
      users: svc.listUsers(),
      auditLogs: svc.listAuditLogs(40),
    };
  });

  ipcMain.handle('mobile:setEnabled', async (_e, { enabled }: { enabled: boolean }) => {
    const svc = MobileRemoteService.getInstance();
    return { success: true, enabled: svc.setEnabled(Boolean(enabled)) };
  });

  ipcMain.handle('mobile:createUser', async (_e, params: { username: string; password: string; displayName?: string; role?: MobileRole }) => {
    return MobileRemoteService.getInstance().createUser(params);
  });

  ipcMain.handle('mobile:updateUser', async (_e, params: { id: number; patch: any }) => {
    return MobileRemoteService.getInstance().updateUser(Number(params.id), params.patch || {});
  });

  ipcMain.handle('mobile:revokeSessions', async (_e, { id }: { id: number }) => {
    return MobileRemoteService.getInstance().revokeSessions(Number(id));
  });
}
