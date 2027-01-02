/**
 * Shared 4-state Zalo group member roster status model (zero privacy bypass).
 * Distinguishes: complete | partial | restricted_permission | error
 */
export type GroupRosterStatus = 'complete' | 'partial' | 'restricted_permission' | 'error';

export interface GroupRosterDiagnostic {
  groupId: string;
  status: GroupRosterStatus;
  expectedCount: number;
  syncedCount: number;
  errorCode?: string;
  errorMessage?: string;
  checkedAt: number;
}

export const GROUP_ROSTER_STATUS_LABEL: Record<GroupRosterStatus, string> = {
  complete: 'Đầy đủ',
  partial: 'Thiếu dữ liệu',
  restricted_permission: 'Giới hạn quyền Zalo',
  error: 'Lỗi truy vấn',
};

export const GROUP_ROSTER_STATUS_TOOLTIP: Record<GroupRosterStatus, string> = {
  complete: 'Danh sách thành viên đã đồng bộ đầy đủ theo phản hồi của Zalo.',
  partial: 'Chỉ nhận được một phần danh sách thành viên (Zalo chỉ trả về tập con hoặc bị ngắt giữa chừng). Zago Care không vượt quyền riêng tư.',
  restricted_permission: 'Quản trị viên nhóm đã bật ẩn danh sách thành viên (lockViewMember). Chỉ chủ nhóm / quản trị viên mới có quyền xem — Zago Care tuyệt đối không vượt quyền.',
  error: 'Không thể lấy danh sách thành viên do lỗi kết nối, phiên đăng nhập hoặc giới hạn tốc độ Zalo.',
};

export function classifyZaloRosterStatus(input: {
  restricted?: boolean;
  complete?: boolean;
  expectedCount?: number;
  syncedCount?: number;
  errorCode?: string | null;
  errorMessage?: string | null;
}): GroupRosterStatus {
  const code = String(input.errorCode || '').toUpperCase();
  const msg = String(input.errorMessage || '').toLowerCase();

  if (
    input.restricted ||
    code === 'MEMBERS_RESTRICTED' ||
    code === 'NOT_MEMBER' ||
    code === 'FORBIDDEN' ||
    msg.includes('giới hạn danh sách') ||
    msg.includes('không có quyền') ||
    msg.includes('chưa tham gia nhóm')
  ) {
    return 'restricted_permission';
  }

  if (code || (msg && (input.syncedCount ?? 0) === 0)) {
    return 'error';
  }

  const expected = Math.max(0, Number(input.expectedCount) || 0);
  const synced = Math.max(0, Number(input.syncedCount) || 0);

  if (input.complete === true) return 'complete';
  if (expected > 0 && synced >= expected) return 'complete';
  if (synced > 0 && expected > synced) return 'partial';
  if (synced > 0) return input.complete === false ? 'partial' : 'complete';
  if (expected > 0 && synced === 0) return 'partial';
  return 'error';
}
