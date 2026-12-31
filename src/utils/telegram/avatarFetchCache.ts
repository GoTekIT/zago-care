/** Back off for unavailable Telegram avatars without keeping contacts blocked forever. */
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_ATTEMPTS = 4096;
const retryAt = new Map<string, number>();
const keyOf = (accountId: string, contactId: string) => `${accountId}:${contactId}`;

export function shouldFetchAvatar(accountId: string, contactId: string): boolean {
  const key = keyOf(accountId, contactId);
  const until = retryAt.get(key);
  if (until !== undefined && Date.now() < until) return false;
  retryAt.delete(key);
  return true;
}

export function markAvatarFetched(accountId: string, contactId: string, cooldownMs = CACHE_TTL_MS): void {
  const key = keyOf(accountId, contactId);
  retryAt.delete(key);
  retryAt.set(key, Date.now() + cooldownMs);
  if (retryAt.size > MAX_CACHED_ATTEMPTS) retryAt.delete(retryAt.keys().next().value!);
}

export function resetAvatarCache(accountId: string, contactId: string): void {
  retryAt.delete(keyOf(accountId, contactId));
}

export const markAvatarSuccess = resetAvatarCache;

export function clearAvatarCache(): void {
  retryAt.clear();
}
