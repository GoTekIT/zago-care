/**
 * routes/mobile.ts (ZAGO15 #15)
 * Dedicated LAN/Loopback-only HTTP handler for:
 *  - GET /mobile
 *  - GET /mobile/manifest.webmanifest
 *  - /api/v1/mobile/* (auth JWT + 4-role RBAC + audit log)
 *
 * Strictly rejects any non-RFC1918/non-loopback IP or any tunnel/proxy forwarding header.
 */
import type { IncomingMessage, ServerResponse } from 'http';
import { isDirectLanRequest, normalizeIp } from '../http/ip';
import MobileRemoteService, { type MobilePermission } from '../../mobile/MobileRemoteService';
import { MOBILE_WEB_MANIFEST, renderMobileWebAppHtml } from '../../mobile/mobileWebApp';
import LiveDashboardService from '../../operations/LiveDashboardService';
import AILeadScoringService from '../../ai/AILeadScoringService';
import AIStaffQAService from '../../ai/AIStaffQAService';
import CampaignRevenueService from '../../crm/CampaignRevenueService';
import DatabaseService from '../../database/DatabaseService';

function sendJson(res: ServerResponse, status: number, payload: any): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req: IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) req.destroy();
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

/**
 * Returns `true` if this handler served the request, `false` if the URL does not belong to `/mobile` or `/api/v1/mobile`.
 */
export async function handleMobileRemoteRequest(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const isWeb = pathname === '/mobile' || pathname === '/mobile/' || pathname === '/mobile/manifest.webmanifest';
  const isApi = pathname.startsWith('/api/v1/mobile/');
  if (!isWeb && !isApi) return false;

  const ip = normalizeIp(req.socket?.remoteAddress || '');

  // STRICT security gate: loopback / private RFC1918 LAN ONLY, zero proxy/tunnel headers
  if (!isDirectLanRequest(req)) {
    MobileRemoteService.getInstance().logAudit({
      action: 'blocked_public',
      target: pathname,
      ip,
      status: 'denied',
      detail: 'Rejected non-LAN or tunneled request',
    });
    sendJson(res, 403, { error: 'Mobile Remote App chỉ cho phép truy cập trực tiếp trong mạng nội bộ LAN (không qua mạng công khai / tunnel).' });
    return true;
  }

  const svc = MobileRemoteService.getInstance();
  if (!svc.isEnabled()) {
    sendJson(res, 403, { error: 'Chế độ quản lý từ xa qua điện thoại đang tắt. Bật trong Cài đặt → Mobile Remote (LAN).' });
    return true;
  }

  if (pathname === '/mobile/manifest.webmanifest') {
    res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
    res.end(MOBILE_WEB_MANIFEST);
    return true;
  }
  if (pathname === '/mobile' || pathname === '/mobile/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderMobileWebAppHtml());
    return true;
  }

  // POST /api/v1/mobile/login (unauthenticated)
  if (pathname === '/api/v1/mobile/login' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const result = svc.login(body?.username, body?.password, ip);
    if (!result.success) {
      sendJson(res, result.status || 401, { error: result.error });
      return true;
    }
    sendJson(res, 200, { success: true, token: result.token, user: result.user });
    return true;
  }

  // All remaining routes require valid Bearer JWT
  const authHeader = String(req.headers.authorization || '');
  const verified = svc.verifyToken(authHeader);
  if (!verified.valid || !verified.user) {
    sendJson(res, 401, { error: 'Chưa đăng nhập hoặc phiên đã hết hạn', reason: verified.reason });
    return true;
  }
  const user = verified.user;

  const requirePerm = (perm: MobilePermission): boolean => {
    if (!svc.hasPermission(user.role, perm)) {
      svc.logAudit({ userId: user.id, username: user.username, role: user.role, action: perm, target: pathname, ip, status: 'denied', detail: 'RBAC forbidden' });
      sendJson(res, 403, { error: `Vai trò "${user.role}" không có quyền "${perm}"` });
      return false;
    }
    return true;
  };

  if (pathname === '/api/v1/mobile/me' && req.method === 'GET') {
    sendJson(res, 200, { success: true, user });
    return true;
  }

  if (pathname === '/api/v1/mobile/dashboard' && req.method === 'GET') {
    if (!requirePerm('dashboard:read')) return true;
    sendJson(res, 200, { success: true, ...LiveDashboardService.getInstance().getSnapshot() });
    return true;
  }

  if (pathname === '/api/v1/mobile/leads' && req.method === 'GET') {
    if (!requirePerm('leads:read')) return true;
    const data = AILeadScoringService.getInstance().listPipelineLeads({ tier: 'hot', limit: 50 });
    sendJson(res, 200, { success: true, ...data });
    return true;
  }

  if (pathname === '/api/v1/mobile/alerts' && req.method === 'GET') {
    if (!requirePerm('alerts:read')) return true;
    const alerts = DatabaseService.getInstance().query<any>(
      `SELECT id, owner_zalo_id, channel, limit_type, message, hit_at, reset_at, resolved FROM platform_rate_limits WHERE resolved = 0 ORDER BY hit_at DESC LIMIT 40`,
    ) || [];
    sendJson(res, 200, { success: true, alerts });
    return true;
  }

  if (pathname === '/api/v1/mobile/qa' && req.method === 'GET') {
    if (!requirePerm('qa:read')) return true;
    sendJson(res, 200, { success: true, reports: AIStaffQAService.getInstance().listReports(20) });
    return true;
  }

  if (pathname === '/api/v1/mobile/revenue' && req.method === 'GET') {
    if (!requirePerm('revenue:read')) return true;
    sendJson(res, 200, { success: true, campaigns: CampaignRevenueService.getInstance().getAllCampaignsRevenueSummary() });
    return true;
  }

  if (pathname === '/api/v1/mobile/audit' && req.method === 'GET') {
    if (!requirePerm('audit:read')) return true;
    sendJson(res, 200, { success: true, logs: svc.listAuditLogs(50) });
    return true;
  }

  if (pathname === '/api/v1/mobile/campaigns/pause' && req.method === 'POST') {
    if (!requirePerm('campaigns:control')) return true;
    const body = await readJsonBody(req);
    const campaignId = Number(body?.campaignId || 0);
    if (!campaignId) {
      sendJson(res, 400, { error: 'Thiếu campaignId' });
      return true;
    }
    DatabaseService.getInstance().updateCRMCampaignStatus(campaignId, 'paused');
    DatabaseService.getInstance().save();
    svc.logAudit({ userId: user.id, username: user.username, role: user.role, action: 'campaigns:control', target: `campaign:${campaignId}`, ip, status: 'ok', detail: 'paused' });
    sendJson(res, 200, { success: true, campaignId, status: 'paused' });
    return true;
  }

  sendJson(res, 404, { error: 'Không tìm thấy endpoint mobile' });
  return true;
}
