/**
 * Backend Service: calls the GoTek server (https://gotek.asia) for Zalo group CRM
 * (authorized group roster, shared group library).
 *
 * API:
 *   POST https://gotek.asia/wp-json/zago/v1/groups/members             → scans group members (with local Zalo fallback if endpoint is not yet deployed)
 *   POST https://gotek.asia/wp-json/zago/v1/shared-groups/submit   → shares a group into the shared library
 *   GET  https://gotek.asia/wp-json/zago/v1/shared-groups/list     → fetches the shared group library
 */

import { hasHiddenScanConsent } from './hiddenScanConsent';
import ipc from '../ipc';
import { readZaloRoster } from '../../../../gotek-backend/zaloRoster.mjs';
import { classifyZaloRosterStatus, type GroupRosterStatus } from '../../../shared/zalo/groupRosterStatus';
import { tr } from '../../../shared/i18n';

const BACKEND_URL = 'https://gotek.asia';
const WORDPRESS_API = `${BACKEND_URL}/wp-json/zago/v1`;
let rosterAvailability: { checkedAt: number; available: boolean } | undefined;
let availabilityRequest: Promise<boolean> | undefined;
let rosterBusyUntil = 0;

function goTekRosterAvailable(): Promise<boolean> {
  if (rosterAvailability && Date.now() - rosterAvailability.checkedAt < 60_000) return Promise.resolve(rosterAvailability.available);
  availabilityRequest ??= fetch(`${WORDPRESS_API}/health`, { redirect: 'error', signal: AbortSignal.timeout(5_000) })
    .then(async response => response.ok && (await response.json())?.rosterApiAvailable === true)
    .catch(() => false)
    .then(available => {
      rosterAvailability = { checkedAt: Date.now(), available };
      return available;
    })
    .finally(() => { availabilityRequest = undefined; });
  return availabilityRequest;
}

const SECRET_KEY = 'fb7457b7a39bdc9e742f08b657a8059a5e6a8fda6e32bfe0bfecf37eadf519eb';

interface ScanGroupResult {
  success: boolean;
  groupId: string;
  /** Explicit 4-state diagnostic: complete | partial | restricted_permission | error */
  status: GroupRosterStatus;
  /** CONSENT_REQUIRED: the user has not agreed to send the Zalo login session to the server → nothing is sent. */
  code?: string;
  retryAfterSeconds?: number;
  complete?: boolean;
  expectedCount?: number | null;
  detailedMembers?: number;
  source?: 'gotek' | 'local';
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
    role?: number;
  }>;
  error?: string;
}

type ScanParams = { pageId: string; cookie: string; imei: string; groupId: string; userAgent?: string };

const scanFailure = (groupId: string, code: string, error: string): ScanGroupResult => ({
  success: false,
  groupId,
  status: classifyZaloRosterStatus({ errorCode: code, errorMessage: error, syncedCount: 0 }),
  code,
  error,
  totalMembers: 0,
  members: [],
});

function busyScan(groupId: string, seconds: number): ScanGroupResult {
  return {
    ...scanFailure(groupId, 'BUSY', tr('Máy chủ đang đọc nhóm khác. Vui lòng thử lại sau {{seconds}} giây.', { seconds })),
    retryAfterSeconds: seconds,
  };
}

async function scanGroupLocally({ pageId, cookie, imei, groupId, userAgent }: ScanParams): Promise<ScanGroupResult> {
  const auth = { accountId: pageId, cookies: cookie, imei, userAgent: userAgent || '' };
  const inventory = await ipc.zalo?.getGroups(auth);
  if (!inventory?.success) {
    return scanFailure(groupId, 'ZALO_UNAVAILABLE', inventory?.error || tr('Không đọc được nhóm từ Zalo.'));
  }
  if (!Object.prototype.hasOwnProperty.call(inventory.response?.gridVerMap || {}, groupId)) {
    return scanFailure(groupId, 'NOT_MEMBER', tr('Tài khoản chưa tham gia nhóm này.'));
  }
  const result = await ipc.zalo?.getGroupInfo({ auth, groupId });
  const info = result?.response?.gridInfoMap?.[groupId];
  if (!result?.success || !info) {
    return scanFailure(groupId, 'GROUP_UNAVAILABLE', result?.error || tr('Zalo không trả thông tin nhóm.'));
  }
  const roster = readZaloRoster(info, pageId);
  if (roster.restricted) {
    return scanFailure(groupId, 'MEMBERS_RESTRICTED', tr('Zalo giới hạn danh sách cho quản trị viên nhóm.'));
  }

  const profiles = new Map<string, any>();
  const missing = roster.members.filter(member => !member.displayName || !member.avatar);
  for (let i = 0; i < missing.length; i += 50) {
    const memberIds = missing.slice(i, i + 50).map(member => member.memberId);
    const response = await ipc.zalo?.getGroupMembersInfo({ auth, groupId, memberIds });
    if (!response?.success) break;
    for (const [id, profile] of Object.entries(response.response?.profiles || {})) {
      profiles.set(id.replace(/_\d+$/, ''), profile);
    }
    if (i + 50 < missing.length) await new Promise(resolve => setTimeout(resolve, 250));
  }
  const members = roster.members.map(member => {
    const profile = profiles.get(member.memberId);
    return {
      userId: member.memberId, id: member.memberId, role: member.role,
      displayName: String(profile?.displayName || profile?.zaloName || member.displayName || ''),
      zaloName: String(profile?.zaloName || ''),
      avatar: String(profile?.avatar || member.avatar || ''),
      accountStatus: Number(profile?.accountStatus || 0), type: Number(profile?.type || 0),
      lastUpdateTime: Number(profile?.lastUpdateTime || 0), globalId: String(profile?.globalId || ''),
    };
  });
  return {
    success: true, groupId, source: 'local', members, totalMembers: members.length,
    status: classifyZaloRosterStatus({
      restricted: roster.restricted,
      complete: roster.complete,
      expectedCount: roster.expectedCount ?? undefined,
      syncedCount: members.length,
    }),
    complete: roster.complete, expectedCount: roster.expectedCount,
    detailedMembers: members.filter(member => member.displayName).length,
  };
}

/** Send a consented session to GoTek over HTTPS. Restricted rosters are never retried through another provider. */
export async function scanGroupViaBackend(params: ScanParams): Promise<ScanGroupResult> {
  const { groupId } = params;
  if (!hasHiddenScanConsent()) {
    return scanFailure(groupId, 'CONSENT_REQUIRED', tr('Chưa đồng ý đọc danh sách qua máy chủ GoTek.'));
  }
  if (!params.cookie || !params.imei) {
    return scanFailure(groupId, 'NO_SESSION', tr('Máy này không có phiên đăng nhập Zalo của tài khoản.'));
  }
  if (!/^\d{1,20}$/.test(groupId)) {
    return scanFailure(groupId, 'INVALID_REQUEST', tr('ID nhóm Zalo không hợp lệ.'));
  }

  if (await goTekRosterAvailable()) {
    const cooldown = Math.ceil((rosterBusyUntil - Date.now()) / 1_000);
    if (cooldown > 0) return busyScan(groupId, cooldown);
    try {
      const response = await fetch(`${WORDPRESS_API}/groups/members`, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(50_000),
        headers: { 'Content-Type': 'application/json', 'x-api-key': SECRET_KEY },
        body: JSON.stringify({ groupId, cookie: params.cookie, imei: params.imei, userAgent: params.userAgent }),
      });
      const result = await response.json().catch(() => null) as ScanGroupResult | null;
      if (response.ok && result?.success && result.groupId === groupId && Array.isArray(result.members)) {
        const status = classifyZaloRosterStatus({
          restricted: result.code === 'MEMBERS_RESTRICTED',
          complete: result.complete,
          expectedCount: result.expectedCount ?? undefined,
          syncedCount: result.members.length,
        });
        return { ...result, status, source: 'gotek' };
      }
      if (response.status === 429) {
        const wait = Math.min(120, Math.max(1, Math.ceil(Number(result?.retryAfterSeconds || response.headers.get('Retry-After')) || 10)));
        rosterBusyUntil = Math.max(rosterBusyUntil, Date.now() + wait * 1_000);
        return busyScan(groupId, wait);
      }
      const serviceMissing = (response.status === 503 && result?.code === 'USE_LOCAL_SCAN')
        || (response.status === 404 && result?.code === 'rest_no_route');
      if (!serviceMissing) {
        return scanFailure(groupId, result?.code || 'GOTEK_ERROR', result?.error || tr('Máy chủ GoTek từ chối yêu cầu.'));
      }
    } catch {
      // After a POST the server may already be reading Zalo, even if the response is lost.
      return scanFailure(groupId, 'GOTEK_NO_RESPONSE', tr('Chưa nhận được kết quả từ GoTek. Vui lòng thử lại sau.'));
    }
  }

  try {
    return await scanGroupLocally(params);
  } catch {
    return scanFailure(groupId, 'ZALO_UNAVAILABLE', tr('Không đọc được danh sách từ máy chủ GoTek hoặc phiên Zalo trên máy.'));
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
  const url = `${WORDPRESS_API}/shared-groups/submit`;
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
    message: data.message || data.error || '',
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
    ...(params.categoryId ? { category_id: String(params.categoryId) } : {}),
    ...(params.page ? { page: String(params.page) } : {}),
    ...(params.limit ? { limit: String(params.limit) } : {}),
  }).toString();
  const res = await fetch(`${WORDPRESS_API}/shared-groups/list?${query}`, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.message || data.error || tr('Không đọc được kho nhóm GoTek.'));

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
