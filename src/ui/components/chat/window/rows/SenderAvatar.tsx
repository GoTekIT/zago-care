/**
 * Sender's avatar next to a message (only the last message of a run): click to open the profile; a broken image → a letter avatar + try fetching a new image
 * (once per sender / session).
 */
import { CHANNEL } from '@/lib/channels/channelHelper';
import { handleAvatarError } from '@/lib/contacts/avatarRetry';
import { useAccountStore } from '@/store/accounts/accountStore';
import { useAppStore } from '@/store/app/appStore';
import type { MessageRowContext, RowLocals } from './rowContext';
import { tr } from '../../../../../shared/i18n';

type SenderAvatarProps = { ctx: MessageRowContext } & Pick<RowLocals, 'msg' | 'isLastInRun' | 'displayName' | 'avatarUrl' | 'senderAvatarFallback'>;

export function SenderAvatar({ ctx, msg, isLastInRun, displayName, avatarUrl, senderAvatarFallback }: SenderAvatarProps) {
  const { activeAccountId, activeThreadId, avatarRefreshAttempted, failedMsgAvatars, getContact, setFailedMsgAvatars, setUserProfilePopup, updateContact } = ctx;
  return (
    <div className="pv-avatar w-7 h-7 flex-shrink-0 self-end mb-1">
      {isLastInRun ? (
        <button
          className="w-7 h-7 rounded-full overflow-hidden focus:outline-none hover:ring-2 hover:ring-blue-400 transition-all"
          title={tr('Xem thông tin: {{displayName}}', { displayName })}
          onClick={(e) => {
            e.stopPropagation();
            setUserProfilePopup({ userId: msg.sender_id, x: e.clientX, y: e.clientY });
          }}
        >
          {avatarUrl && !failedMsgAvatars.has(msg.sender_id) ? (
            <img src={avatarUrl} alt={displayName} className="w-7 h-7 rounded-full object-cover"
              onError={() => {
                setFailedMsgAvatars(prev => new Set(prev).add(msg.sender_id));
                if (activeAccountId && !avatarRefreshAttempted.current.has(msg.sender_id)) {
                  avatarRefreshAttempted.current.add(msg.sender_id);
                  const contact = getContact(msg.sender_id);
                  const activeAccount = useAccountStore.getState().accounts.find(a => a.zalo_id === activeAccountId);
                  handleAvatarError({
                    ownerId: activeAccountId,
                    contactId: msg.sender_id,
                    channel: contact?.channel || activeAccount?.channel || CHANNEL.ZALO,
                  })
                    .then(newUrl => {
                      if (newUrl) {
                        updateContact(activeAccountId!, { contact_id: msg.sender_id, avatar_url: newUrl });
                        if (activeThreadId) {
                          const appState = useAppStore.getState();
                          const cached = appState.groupInfoCache?.[activeAccountId]?.[activeThreadId];
                          if (cached?.members) {
                            const members = cached.members.map(m => String(m.userId) === String(msg.sender_id) ? { ...m, avatar: newUrl } : m);
                            appState.setGroupInfo(activeAccountId, activeThreadId, { ...cached, members, fetchedAt: Date.now() });
                          }
                        }
                        setFailedMsgAvatars(prev => { const n = new Set(prev); n.delete(msg.sender_id); return n; });
                      }
                    }).catch(() => {});
                }
              }} />
          ) : (
            senderAvatarFallback
          )}
        </button>
      ) : <div className="w-7 h-7" />}
    </div>
  );
}
