/**
 * Multi-thread concurrency settings for CRM campaigns.
 * - Each active campaign runs on its own independent scheduling track (never blocked by other campaigns).
 * - Within a single campaign, `max_threads` (1..10) controls how many contacts can be processed concurrently.
 */
export const CAMPAIGN_MIN_THREADS = 1;
export const CAMPAIGN_MAX_THREADS = 10;
export const CAMPAIGN_DEFAULT_THREADS = 1;
export const CAMPAIGN_THREAD_CHOICES = [1, 2, 3, 5, 10] as const;

/** Hard cap on simultaneous in-flight send threads per account across all active campaigns. */
export const ACCOUNT_MAX_CONCURRENT_THREADS = 20;

export function normalizeCampaignThreads(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < CAMPAIGN_MIN_THREADS) return CAMPAIGN_DEFAULT_THREADS;
  if (n > CAMPAIGN_MAX_THREADS) return CAMPAIGN_MAX_THREADS;
  return n;
}
