/** Coalesce visible Telegram avatars into small, per-account batches. */
import ipc from '@/lib/ipc';
import { useChatStore } from '@/store/chat/chatStore';
import { useEmployeeStore } from '@/store/employee/employeeStore';

const BATCH_WAIT_MS = 300;
const BATCH_SIZE = 12;
const ASK_AGAIN_MS = 30 * 60_000;
const RETRY_WAIT_MS = 20_000;
const MAX_RETRIES = 6;
const MAX_REMEMBERED = 2048;

type AvatarRequest = { accountId: string; chatId: string; readyAt: number; retries: number };
const askedAt = new Map<string, number>();
const pending = new Map<string, AvatarRequest>();
let batchTimer: ReturnType<typeof setTimeout> | undefined;
let running = false;

function scheduleBatch(): void {
  if (running) return;
  clearTimeout(batchTimer);
  if (!pending.size) return;
  const next = Math.min(...Array.from(pending.values(), item => item.readyAt));
  batchTimer = setTimeout(() => { void flush(); }, Math.max(0, next - Date.now()));
}

/** A Telegram chat with no thumbnail has come into view or has been opened. */
export function requestTelegramUserAvatar(accountId: string, chatId: string): void {
  if (!accountId || accountId === chatId || !/^\d{1,20}$/.test(chatId)) return;
  if (useEmployeeStore.getState().mode === 'employee') return;
  const key = `${accountId}\u0001${chatId}`;
  const now = Date.now();
  const asked = askedAt.get(key);
  if (pending.has(key) || (asked !== undefined && now - asked < ASK_AGAIN_MS)) return;
  askedAt.delete(key);
  askedAt.set(key, now);
  if (askedAt.size > MAX_REMEMBERED) askedAt.delete(askedAt.keys().next().value!);
  pending.set(key, { accountId, chatId, readyAt: now + BATCH_WAIT_MS, retries: 0 });
  scheduleBatch();
}

async function flush(): Promise<void> {
  if (running) return;
  const now = Date.now();
  const first = Array.from(pending.values()).find(item => item.readyAt <= now);
  if (!first) {
    scheduleBatch();
    return;
  }
  const batch: Array<[string, AvatarRequest]> = [];
  for (const [key, item] of pending) {
    if (item.accountId !== first.accountId || item.readyAt > now) continue;
    batch.push([key, item]);
    pending.delete(key);
    if (batch.length === BATCH_SIZE) break;
  }

  running = true;
  try {
    const chatIds = batch.map(([, item]) => item.chatId);
    const result = await ipc.telegramUser?.hydrateAvatars({ accountId: first.accountId, chatIds }).catch(() => undefined);
    if (result?.avatars) {
      const profiles = new Map<string, { avatar_url: string }>();
      for (const [id, url] of Object.entries(result.avatars)) {
        if (typeof url === 'string' && url) profiles.set(id, { avatar_url: url });
      }
      useChatStore.getState().applyContactProfiles(first.accountId, profiles);
    }
    const retryIds = new Set(result?.retry || !result ? chatIds : result.retryChatIds);
    for (const [key, item] of batch) {
      if (retryIds.has(item.chatId) && item.retries < MAX_RETRIES) {
        pending.set(key, { ...item, readyAt: Date.now() + RETRY_WAIT_MS, retries: item.retries + 1 });
      }
    }
  } finally {
    running = false;
    scheduleBatch();
  }
}
