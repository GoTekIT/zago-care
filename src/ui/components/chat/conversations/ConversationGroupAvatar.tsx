/**
 * Group avatar for a row in the conversation list. Reads its own group info from the cache (only this row re-renders
 * when the group finishes loading) and only asks to load the image when the row enters the viewport (the list's shared observer →
 * groupAvatarLoader). A group that already has an image / enough member avatars does not watch anything.
 * Facebook: a group photo that fails to load (Facebook CDN links expire) is fetched again, like the 1:1 rows do.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAppStore } from '@/store/app/appStore';
import { useChatStore } from '@/store/chat/chatStore';
import GroupAvatar from '../../common/avatars/GroupAvatar';
import { groupAvatarSatisfied, requestGroupAvatarForce } from '@/lib/chat/conversations/groupAvatarLoader';
import { isTelegramBot } from '@/lib/channels/channelHelper';

function ConversationGroupAvatar({ accountId, groupId, avatarUrl, name, observer, channel }: {
  accountId: string;
  groupId: string;
  avatarUrl?: string;
  name: string;
  /** The list's IntersectionObserver (null until it is built). */
  observer: IntersectionObserver | null;
  channel?: string;
}) {
  const groupInfo = useAppStore(s => s.groupInfoCache[accountId]?.[groupId]);
  const ref = useRef<HTMLDivElement>(null);
  const [avatarErrored, setAvatarErrored] = useState(false);

  useEffect(() => {
    setAvatarErrored(false);
  }, [avatarUrl]);

  const effectiveAvatarUrl = avatarErrored ? '' : avatarUrl;
  const needsData = !groupAvatarSatisfied(effectiveAvatarUrl, groupInfo);

  useEffect(() => {
    const el = ref.current;
    if (!el || !observer || !needsData) return undefined;
    observer.observe(el);
    return () => observer.unobserve(el);
  }, [observer, needsData]);

  const handleAvatarRefetch = useCallback(() => {
    setAvatarErrored(true);
    import('@/lib/contacts/avatarRetry')
      .then(({ handleAvatarError }) => handleAvatarError({ ownerId: accountId, contactId: groupId, channel, isGroup: true }))
      .then(newUrl => {
        if (newUrl) {
          useChatStore.getState().updateContact(accountId, { contact_id: groupId, avatar_url: newUrl });
          setAvatarErrored(false);
        } else {
          requestGroupAvatarForce(accountId, groupId);
        }
      })
      .catch(() => {
        requestGroupAvatarForce(accountId, groupId);
      });
  }, [accountId, groupId, channel]);
  const refetchPhoto = !isTelegramBot(channel) ? handleAvatarRefetch : undefined;

  const handleMemberError = useCallback((memberId: string) => {
    if (!memberId || isTelegramBot(channel)) return;
    import('@/lib/contacts/avatarRetry')
      .then(({ handleAvatarError }) => handleAvatarError({ ownerId: accountId, contactId: memberId, channel }))
      .then(newUrl => {
        if (newUrl) {
          const appState = useAppStore.getState();
          const cached = appState.groupInfoCache?.[accountId]?.[groupId];
          if (cached?.members) {
            const members = cached.members.map(m => String(m.userId) === String(memberId) ? { ...m, avatar: newUrl } : m);
            appState.setGroupInfo(accountId, groupId, { ...cached, members, fetchedAt: Date.now() });
          }
        }
      })
      .catch(() => {});
    requestGroupAvatarForce(accountId, groupId);
  }, [accountId, groupId, channel]);

  return (
    <div ref={ref} data-avatar-account={accountId} data-avatar-group={groupId} className="flex">
      <GroupAvatar
        avatarUrl={effectiveAvatarUrl}
        groupInfo={groupInfo}
        name={name}
        id={groupId}
        size="md"
        onAvatarError={refetchPhoto}
        onMemberAvatarError={handleMemberError}
      />
    </div>
  );
}

export default React.memo(ConversationGroupAvatar);
