/**
 * Shared avatar retry logic for Zalo, Facebook and Telegram contacts.
 * Handles an avatar that fails to load (403, expired CDN, broken URL, file missing) by
 * calling the refresh API and updating the contact store again.
 *
 * Used in: ConversationList, ChatWindow, AccountCard, GroupInfoPanel...
 */

import ipc from '../ipc';
import DataAccessor from '@/lib/data/DataAccessor';
import { CHANNEL, isFacebook, isTelegramBot, isTelegramUser } from '@/lib/channels/channelHelper';
import { useAccountStore } from '@/store/accounts/accountStore';

// ─── Module-level debounce: avoids duplicate refresh calls ─────────────────────
const _pending = new Map<string, Promise<string | null>>();

// TTL cache: if the refresh just finished and it still fails → no more retries for 60 minutes
// Transient errors (not connected, timeout, connection changed) retry after 20 seconds.
const _recentlyFailed = new Map<string, number>();
const FAIL_COOLDOWN_MS = 60 * 60 * 1000;
const SHORT_FAIL_COOLDOWN_MS = 20 * 1000;

/**
 * Handles an avatar that fails to load (img onError).
 * Detects the channel itself (Zalo/Facebook/Telegram) and calls the matching refresh API.
 *
 * @returns the new avatar URL if the refresh succeeds, null if it fails.
 */
export async function handleAvatarError(opts: {
  ownerId: string;        // zaloId of the logged-in account
  contactId: string;      // userId / contact_id of the person or group whose avatar failed
  channel?: string;       // 'zalo' | 'facebook' | ...
  isGroup?: boolean;      // true for group chats (uses getGroupInfo on Zalo)
  signal?: AbortSignal;   // optional abort
}): Promise<string | null> {
  const { ownerId, contactId, channel = CHANNEL.ZALO, isGroup = false } = opts;
  if (!ownerId || !contactId) return null;

  const cacheKey = JSON.stringify([ownerId, contactId, channel, !!isGroup]);

  // Cooldown: failed recently → skip
  const lastFail = _recentlyFailed.get(cacheKey);
  if (lastFail && Date.now() - lastFail < FAIL_COOLDOWN_MS) return null;

  // A request is already pending for the same contact → reuse the promise
  const existing = _pending.get(cacheKey);
  if (existing) return existing;

  const promise = _doRefresh(ownerId, contactId, channel, isGroup, cacheKey).finally(() => {
    _pending.delete(cacheKey);
  });
  _pending.set(cacheKey, promise);
  return promise;
}

function _markFailed(cacheKey: string, transient: boolean): void {
  _recentlyFailed.set(
    cacheKey,
    transient ? Date.now() - FAIL_COOLDOWN_MS + SHORT_FAIL_COOLDOWN_MS : Date.now(),
  );
}

async function _doRefresh(ownerId: string, contactId: string, channel: string, isGroup: boolean, cacheKey: string): Promise<string | null> {
  try {
    let newUrl: string | undefined;
    let transient = false;

    if (isFacebook(channel)) {
      // Facebook: use refreshContactAvatar (GraphQL re-fetch)
      const res = await ipc.fb?.refreshContactAvatar({ accountId: ownerId, userId: contactId });
      if (res?.success && res.avatarUrl) {
        newUrl = res.avatarUrl;
      }
    } else if (isTelegramUser(channel)) {
      const res = contactId === ownerId
        ? await ipc.telegramUser?.fetchSelfAvatar(ownerId)
        : await ipc.telegramUser?.refreshContactAvatar({ accountId: ownerId, chatId: contactId });
      if (res?.success && res.avatarUrl) {
        newUrl = res.avatarUrl;
      } else if (/chưa kết nối|not connected|connection changed|timeout/i.test(String(res?.error || ''))) {
        transient = true;
      }
    } else if (!isTelegramBot(channel)) {
      // Zalo: if it is my own account → checkAndRefreshAvatar
      // If it is a group → getGroupInfo
      // If it is another contact → getUserInfo (with getMiniProfiles fallback in main IPC)
      if (contactId === ownerId) {
        const res = await ipc.login?.checkAndRefreshAvatar(ownerId);
        if (res?.success && res.refreshed && res.avatar_url) {
          newUrl = res.avatar_url;
        }
      } else if (isGroup) {
        const auth = _buildAuth(ownerId);
        if (auth) {
          const res: any = await ipc.zalo?.getGroupInfo({ auth, groupId: [contactId] });
          const gi = res?.response?.gridInfoMap?.[contactId] ?? res?.response?.changed_groups?.[contactId];
          const groupAvatar = gi?.avt || gi?.fullAvt || '';
          if (groupAvatar) {
            newUrl = groupAvatar;
            DataAccessor.updateContactProfile({
              zaloId: ownerId,
              contactId,
              displayName: gi?.name || contactId,
              avatarUrl: groupAvatar,
              phone: '',
              contactType: 'group',
            }).catch(() => {});
          }
        }
      } else {
        const auth = _buildAuth(ownerId);
        if (auth) {
          const res: any = await ipc.zalo?.getUserInfo({ auth, userId: contactId });
          const profile = res?.response?.changed_profiles?.[contactId] ?? res?.response?.changed_profiles?.[`${contactId}_0`];
          if (profile?.avatar) {
            newUrl = profile.avatar;
            DataAccessor.updateContactProfile({
              zaloId: ownerId,
              contactId,
              displayName: profile?.displayName || profile?.zaloName || contactId,
              avatarUrl: profile.avatar,
              phone: '',
              contactType: 'user',
            }).catch(() => {});
          } else if (res?.response?._rateLimited) {
            transient = true;
          }
        }
      }
    }

    if (!newUrl) {
      _markFailed(cacheKey, transient);
      return null;
    }
    return newUrl;
  } catch {
    _markFailed(cacheKey, true);
    return null;
  }
}

/**
 * Builds a minimal auth object for IPC calls.
 * Uses buildZaloAuth if it exists, otherwise a fallback.
 */
function _buildAuth(ownerId: string) {
  try {
    const acc = useAccountStore.getState().accounts.find((a: any) => a.zalo_id === ownerId);
    if (!acc) return null;
    return { cookies: acc.cookies || '', imei: acc.imei || '', userAgent: acc.user_agent || '', accountId: ownerId };
  } catch {
    return null;
  }
}
