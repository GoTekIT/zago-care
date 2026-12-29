/**
 * Backend Service: calls the GoTek server (https://gotek.asia) for Zalo group CRM
 * (hidden group member scan, shared group library).
 *
 * API:
 *   POST https://gotek.asia/api/scan/group             → scans group members (with local Zalo fallback if endpoint is not yet deployed)
 *   POST https://gotek.asia/api/shared-groups/submit   → shares a group into the shared library
 *   GET  https://gotek.asia/api/shared-groups/list     → fetches the shared group library
 */

import { hasHiddenScanConsent } from './hiddenScanConsent';
import ipc from '../ipc';
import { tr } from '../../../shared/i18n';

const BACKEND_URL = 'https://gotek.asia';
const HIDDEN_SCAN_FALLBACK_URL = 'https://deplaoapp.com';
const SECRET_KEY = 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb';

interface ScanGroupResult {
  success: boolean;
  groupId: string;
  /** CONSENT_REQUIRED: the user has not agreed to send the Zalo login session to the server → nothing is sent. */
  code?: 'CONSENT_REQUIRED' | 'NO_SESSION';
  totalMembers: number;
  members: Array<{
    userId: string;
    displayName: string;
    zaloName: string;
    avatar: string;
    accountStatus: number;
    type: number;
    lastUpdateTime: number;
    globalId: string;
    id: string;
  }>;
  error?: string;
}

/**
 * "Mã hoá" (Encrypts) the body with AES-128-CBC before sending it to the backend (public key, see the top of the file: it is only obfuscation, HTTPS is
 * the protection layer). Uses the Node.js crypto module (available in the Electron main / preload).
 */
async function encryptBody(body: object): Promise<string> {
  try {
    // In the Electron renderer, crypto may not be available through a dynamic import
    // Fallback: send plain text (the backend handles both formats during development)
    const crypto = window.require ? window.require('crypto') : await import('crypto');
    // SECRET_KEY is a hex string → converted to a Buffer (16 bytes for AES-128)
    const key = Buffer.from(SECRET_KEY, 'hex').slice(0, 16);
    const iv = Buffer.alloc(16, 0);
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv);
    let encrypted = cipher.update(JSON.stringify(body), 'utf8', 'base64');
    encrypted += cipher.final('base64');
    return encrypted;
  } catch (err) {
    console.warn('[backendService] encryptBody failed, sending plain text:', err);
    // Fallback: send plain base64 text
    return btoa(JSON.stringify(body));
  }
}

/**
 * Calls the backend API.
 */
async function callBackend<T>(endpoint: string, body: object, baseUrl = BACKEND_URL): Promise<T> {
  const url = `${baseUrl}${endpoint}`;
  // Do not log the body: it contains the Zalo cookie
  console.log(`[backendService] calling ${url}`);

  let encryptedBody: string;
  try {
    encryptedBody = await encryptBody(body);
  } catch (err) {
    console.error('[backendService] encryptBody error:', err);
    throw err;
  }

  const payload = {
    page_id: (body as any).page_id || '',
    body: encryptedBody,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': SECRET_KEY,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const text = await res.text();
  const data = JSON.parse(text);
  // Do not log the returned data: the member list is personal data
  console.log(`[backendService] ${endpoint} (${baseUrl}) → HTTP ${res.status}`);
  return data as T;
}

/** Local Electron fallback when https://gotek.asia/api/scan/group is not yet deployed. */
async function scanGroupLocallyFallback(pageId: string, groupId: string): Promise<ScanGroupResult | null> {
  try {
    const infoRes: any = await ipc.zalo?.getGroupInfo?.({ zaloId: pageId, groupIds: [groupId] });
    const gMap = infoRes?.data?.gridInfoMap || infoRes?.gridInfoMap || {};
    const gInfo = gMap[groupId] || Object.values(gMap)[0];
    const memIds: string[] = Array.isArray(gInfo?.memberIds)
      ? gInfo.memberIds.map(String)
      : (Array.isArray(gInfo?.memVerList) ? gInfo.memVerList.map((s: string) => String(s).split('_')[0]) : []);
    if (!memIds.length) return null;

    const members: ScanGroupResult['members'] = [];
    const CHUNK = 50;
    for (let i = 0; i < memIds.length; i += CHUNK) {
      const batch = memIds.slice(i, i + CHUNK);
      const memRes: any = await ipc.zalo?.getGroupMembersInfo?.({ zaloId: pageId, memberIds: batch });
      const profiles = memRes?.data?.profiles || memRes?.profiles || {};
      for (const uid of batch) {
        const p = profiles[uid] || {};
        members.push({
          userId: uid,
          displayName: String(p.displayName || p.zaloName || uid),
          zaloName: String(p.zaloName || p.displayName || ''),
          avatar: String(p.avatar || ''),
          accountStatus: Number(p.accountStatus || 0),
          type: Number(p.type || 0),
          lastUpdateTime: Number(p.lastUpdateTime || 0),
          globalId: String(p.globalId || ''),
          id: uid,
        });
      }
    }
    return {
      success: true,
      groupId,
      totalMembers: members.length,
      members,
    };
  } catch {
    return null;
  }
}

// ─── API Methods ────────────────────────────────────────────────────────────

/**
 * Scans group members through GoTek backend (https://gotek.asia/api/scan/group).
 * Automatically falls back to local Electron Zalo API if the GoTek scan endpoint is not deployed yet.
 */
export async function scanGroupViaBackend(params: {
  pageId: string;
  cookie: string;
  imei: string;
  groupId: string;
}): Promise<ScanGroupResult> {
  // Last line of defence: without consent the cookie is not sent, even if the caller forgot to ask
  if (!hasHiddenScanConsent()) {
    return {
      success: false, code: 'CONSENT_REQUIRED', groupId: params.groupId, totalMembers: 0, members: [],
      error: tr('Chưa đồng ý quét qua máy chủ Zago Care (CRM → Nhóm → Quét thành viên)'),
    };
  }
  if (!params.cookie || !params.imei) {
    return {
      success: false, code: 'NO_SESSION', groupId: params.groupId, totalMembers: 0, members: [],
      error: tr('Máy này không có phiên đăng nhập Zalo của tài khoản (máy nhân viên không quét được nhóm ẩn)'),
    };
  }
  const scanPayload = {
    page_id: params.pageId,
    cookie: params.cookie,
    imei: params.imei,
    groupId: params.groupId,
  };

  // 1. Try GoTek primary backend (https://gotek.asia/api/scan/group) first
  try {
    const res = await callBackend<ScanGroupResult>('/api/scan/group', scanPayload, BACKEND_URL);
    if (res?.success && Array.isArray(res.members) && res.members.length > 0) {
      return res;
    }
  } catch (err: any) {
    console.warn('[backendService] gotek.asia scan not configured yet, trying hidden-scan fallback:', err?.message || err);
  }

  // 2. Fallback to dedicated hidden-group scan server (only runs because hasHiddenScanConsent() passed above)
  try {
    const fallbackRes = await callBackend<ScanGroupResult>('/api/scan/group', scanPayload, HIDDEN_SCAN_FALLBACK_URL);
    if (fallbackRes?.success && Array.isArray(fallbackRes.members) && fallbackRes.members.length > 0) {
      return fallbackRes;
    }
    const localRes = await scanGroupLocallyFallback(params.pageId, params.groupId);
    if (localRes) return localRes;
    return fallbackRes;
  } catch (err: any) {
    console.warn('[backendService] hidden-scan fallback failed, trying local Zalo session:', err?.message || err);
    const localRes = await scanGroupLocallyFallback(params.pageId, params.groupId);
    if (localRes) return localRes;
    return { success: false, groupId: params.groupId, totalMembers: 0, members: [], error: err?.message || tr('Lỗi kết nối máy chủ quét nhóm') };
  }
}

// ─── Shared Groups Types ────────────────────────────────────────────────────

export interface SharedGroupCategory {
  id: number;
  name: string;
  icon: string;
  count?: number;
}

export const DEFAULT_CATEGORIES: SharedGroupCategory[] = [
  { id: 1, name: 'Kinh doanh', icon: '💼' },
  { id: 2, name: tr('Bất động sản'), icon: '🏠' },
  { id: 3, name: tr('Giáo dục'), icon: '📚' },
  { id: 4, name: tr('Công nghệ'), icon: '💻' },
  { id: 5, name: tr('Sức khỏe'), icon: '🏥' },
  { id: 6, name: tr('Du lịch'), icon: '✈️' },
  { id: 7, name: tr('Ẩm thực'), icon: '🍜' },
  { id: 8, name: tr('Thời trang'), icon: '👗' },
  { id: 9, name: tr('Mỹ phẩm'), icon: '💄' },
  { id: 10, name: tr('Thực phẩm chức năng'), icon: '💊' },
  { id: 11, name: tr('Mẹ và bé'), icon: '👶' },
  { id: 12, name: tr('Nội thất'), icon: '🛋️' },
  { id: 13, name: tr('Ô tô - Xe máy'), icon: '🚗' },
  { id: 14, name: tr('Điện tử'), icon: '📱' },
  { id: 15, name: tr('Thể thao'), icon: '⚽' },
  { id: 16, name: tr('Thú cưng'), icon: '🐾' },
  { id: 17, name: tr('Nhà hàng - Khách sạn'), icon: '🏨' },
  { id: 99, name: tr('Khác'), icon: '📁' },
];

export interface SharedGroupItem {
  shareId: string;
  groupId: string;
  groupName: string;
  groupAvatar: string;
  groupLink: string;           // Zalo group link (https://zalo.me/g/...)
  memberCount: number;
  category: SharedGroupCategory;
  note?: string;               // Note when sharing
  submittedBy: string;         // Display name
  submittedByUid?: string;     // UID Zalo
  submittedByAvatar?: string;  // Avatar
  approvedAt?: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface SharedGroupsListResponse {
  success: boolean;
  items: SharedGroupItem[];
  pagination: { page: number; limit: number; total: number };
  categories: SharedGroupCategory[];
}

// ─── Shared Groups API ──────────────────────────────────────────────────────

/**
 * Shares a group to the system (waits for admin approval).
 */
export async function submitSharedGroup(params: {
  pageId: string;
  groupId: string;
  groupName: string;
  groupAvatar: string;
  groupLink: string;
  memberCount: number;
  categoryId: number;
  note?: string;
}): Promise<{ success: boolean; shareId: string; status: string; message: string }> {
  const url = `${BACKEND_URL}/api/shared-groups/submit`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': SECRET_KEY,
    },
    body: JSON.stringify({
      page_id: params.pageId,
      group_id: params.groupId,
      group_name: params.groupName,
      group_avatar: params.groupAvatar,
      group_link: params.groupLink,
      member_count: params.memberCount,
      category_id: params.categoryId,
      note: params.note || '',
    }),
  });
  const data = await res.json();
  return {
    success: data.success,
    shareId: data.share_id,
    status: data.status,
    message: data.message,
  };
}

/**
 * Gets the shared group list (already approved by an admin).
 */
export async function getSharedGroups(params: {
  pageId: string;
  categoryId?: number;
  page?: number;
  limit?: number;
}): Promise<SharedGroupsListResponse> {
  const query = new URLSearchParams({
    page_id: params.pageId,
    ...(params.categoryId ? { category_id: String(params.categoryId) } : {}),
    ...(params.page ? { page: String(params.page) } : {}),
    ...(params.limit ? { limit: String(params.limit) } : {}),
  }).toString();
  const res = await fetch(`${BACKEND_URL}/api/shared-groups/list?${query}`, {
    headers: { 'x-api-key': SECRET_KEY },
  });
  const data = await res.json();

  // Map BE response (snake_case) → FE (camelCase)
  return {
    success: data.success,
    items: (data.items || []).map((item: any) => ({
      shareId: item.share_id,
      groupId: item.group_id,
      groupName: item.group_name,
      groupAvatar: item.group_avatar,
      groupLink: item.group_link || `https://zalo.me/g/${item.group_id}`,
      memberCount: item.member_count,
      category: item.category,
      note: item.note,
      submittedBy: item.submitted_by,
      submittedByUid: item.submitted_by_uid,
      submittedByAvatar: item.submitted_by_avatar,
      approvedAt: item.approved_at,
      status: item.status,
    })),
    pagination: data.pagination,
    categories: data.categories,
  } as SharedGroupsListResponse;
}
