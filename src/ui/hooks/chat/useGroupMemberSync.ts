import { useCallback } from 'react';
import DataAccessor, { isReadFailure, readFailureMessage } from '@/lib/data/DataAccessor';
import { hasHiddenScanConsent } from '@/lib/crm/hiddenScanConsent';
import { useAppStore } from '@/store/app/appStore';
import { useAccountStore } from '@/store/accounts/accountStore';
import { ensureHiddenScanConsent } from '@/components/crm/groups/HiddenScanConsentDialog';
import { tr } from '../../../shared/i18n';

interface UseGroupMemberSyncOptions {
  accountId: string;
  groupId: string;
  onMembersSynced?: () => void;
}

/** synced = scanned + saved; declined = the user refused; skipped = not agreed and not asked; failed = error. */
export type GroupMemberSyncOutcome = 'synced' | 'declined' | 'skipped' | 'failed';

interface UseGroupMemberSyncResult {
  /**
   * Fully scans the group members via the Zago Care server (sends the Zalo cookie, needs the user's consent).
   * `askConsent`: if no consent yet, asks with a dialog (the button the user clicks to scan); false = silently skip (e.g. the reload button
   * of the members panel: only scans more if consent was given earlier).
   */
  syncMembers: (options?: { askConsent?: boolean }) => Promise<GroupMemberSyncOutcome>;
}

/** Sync the authorized roster via GoTek after obtaining consent. */
export function useGroupMemberSync({
  accountId,
  groupId,
  onMembersSynced,
}: UseGroupMemberSyncOptions): UseGroupMemberSyncResult {
  const syncMembers = useCallback(async (options: { askConsent?: boolean } = {}): Promise<GroupMemberSyncOutcome> => {
    if (!accountId || !groupId) return 'failed';

    // The correct account of the group (not the account selected elsewhere): the cookie sent must be that of this same account
    const accountState = useAccountStore.getState();
    const account = accountState.accounts.find((item) => item.zalo_id === accountId) ?? accountState.getActiveAccount();
    if (!account || account.zalo_id !== accountId) return 'failed';

    // Sending the Zalo cookie to the server → consent is required first
    if (!hasHiddenScanConsent()) {
      if (!options.askConsent) return 'skipped';
      const agreed = await ensureHiddenScanConsent({ accountName: account.full_name || account.zalo_id });
      if (!agreed) return 'declined';
    }

    const { scanGroupViaBackend } = await import('@/lib/crm/backendService');
    const result = await scanGroupViaBackend({
      pageId: accountId,
      cookie: account.cookies,
      imei: account.imei,
      userAgent: account.user_agent,
      groupId,
    });

    if (!result?.success) {
      console.warn('[useGroupMemberSync] scan failed:', result?.error || 'Unknown error');
      try {
        void (window as any).electronAPI?.zalo?.setGroupRosterStatus?.({
          ownerZaloId: accountId,
          groupId,
          status: result?.status || (result?.code === 'MEMBERS_RESTRICTED' || result?.code === 'NOT_MEMBER' ? 'restricted_permission' : 'error'),
          expectedCount: result?.expectedCount ?? 0,
          syncedCount: 0,
          errorCode: result?.code || 'ERROR',
          errorMessage: result?.error || 'Unknown error',
        });
      } catch {}
      if (options.askConsent && result?.error) {
        useAppStore.getState().showNotification(tr('Không quét được thành viên: {{error}}', { error: result.error }), 'error');
      }
      return 'failed';
    }

    // The scan API returns the complete member set, but group roles are owned
    // by the local group-info sync. Keep a known owner/admin role when a scan
    // response does not include it.
    const existing = await DataAccessor.getGroupMembers({ zaloId: accountId, groupId });
    // Cannot read the current roles (employee: connection to BOSS lost) → do not write: saving now would demote the group leaders / deputies
    // to regular members
    if (isReadFailure(existing)) {
      console.warn('[useGroupMemberSync] skip save — cannot read existing members:', readFailureMessage(existing));
      useAppStore.getState().showNotification(tr('Chưa lưu thành viên nhóm: không đọc được danh sách hiện có (mất kết nối). Thử lại sau.'), 'warning');
      return 'failed';
    }
    const byId = new Map<string, { display_name?: string; avatar?: string }>((existing?.members || []).map(member => [String(member.member_id), member]));
    const existingRoles = new Map(
      (existing?.members || []).map((member: any) => [
        String(member.member_id || member.memberId || member.user_id || member.userId || ''),
        Number(member.role || 0),
      ]),
    );

    const saved = await DataAccessor.saveGroupMembers({
      zaloId: accountId,
      groupId,
      members: (result.members || []).map((member: any) => {
        const memberId = String(member.userId || member.id || '');
        return {
          memberId,
          displayName: member.displayName || member.zaloName || byId.get(memberId)?.display_name || '',
          avatar: member.avatar || byId.get(memberId)?.avatar || '',
          role: Number(member.role ?? existingRoles.get(memberId) ?? 0),
        };
      }),
    });
    if (isReadFailure(saved)) return 'failed';
    try {
      void (window as any).electronAPI?.zalo?.setGroupRosterStatus?.({
        ownerZaloId: accountId,
        groupId,
        status: result.status || (result.complete ? 'complete' : 'partial'),
        expectedCount: result.expectedCount ?? result.totalMembers ?? 0,
        syncedCount: result.totalMembers ?? (result.members || []).length,
        errorCode: '',
        errorMessage: '',
      });
    } catch {}
    if (options.askConsent && result.complete === false) {
      useAppStore.getState().showNotification(
        tr('Zalo trả về {{count}} thành viên. Danh sách có thể chưa đầy đủ.', { count: result.totalMembers }), 'warning',
      );
    }
    onMembersSynced?.();
    return 'synced';
  }, [accountId, groupId, onMembersSynced]);

  return { syncMembers };
}
