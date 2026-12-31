/**
 * Platform rate-limit classification & reset-time estimation across Zalo, Facebook Messenger, Telegram,
 * and Zago Care's own hourly/daily campaign safety limits.
 */

export type PlatformRateLimitType =
  | 'hourly_quota'
  | 'daily_limit'
  | 'zalo_stranger_limit'
  | 'zalo_friend_limit'
  | 'zalo_phone_limit'
  | 'zalo_group_limit'
  | 'telegram_flood_wait'
  | 'facebook_rate_limit'
  | 'platform_spam_block'
  | 'auto_stop';

export interface PlatformRateLimitRecord {
  id: number;
  owner_zalo_id: string;
  channel: string;
  limit_type: PlatformRateLimitType;
  scope: 'account' | 'campaign';
  campaign_id?: number | null;
  campaign_name?: string;
  error_code?: string;
  message: string;
  hit_at: number;
  /** Unix timestamp (ms) when the limit resets; 0 if unknown. */
  reset_at: number;
  /** 1 = exact reset timestamp from platform/app, 0 = estimated cooldown. */
  reset_exact: number;
  resolved?: number;
}

export interface DetectedRateLimit {
  limit_type: PlatformRateLimitType;
  error_code: string;
  message: string;
  reset_at: number;
  reset_exact: number;
}

export const RATE_LIMIT_META: Record<PlatformRateLimitType, { label: string; shortLabel: string; tone: 'warning' | 'danger' | 'info' }> = {
  hourly_quota:         { label: 'Hạn mức 60 lượt/giờ', shortLabel: 'Hạn mức/giờ', tone: 'info' },
  daily_limit:          { label: 'Giới hạn ngày của chiến dịch', shortLabel: 'Giới hạn/ngày', tone: 'warning' },
  zalo_stranger_limit:  { label: 'Zalo giới hạn nhắn người lạ', shortLabel: 'Chặn người lạ', tone: 'danger' },
  zalo_friend_limit:    { label: 'Zalo giới hạn kết bạn', shortLabel: 'Giới hạn kết bạn', tone: 'danger' },
  zalo_phone_limit:     { label: 'Zalo giới hạn tìm SĐT', shortLabel: 'Giới hạn tìm SĐT', tone: 'warning' },
  zalo_group_limit:     { label: 'Zalo giới hạn mời nhóm', shortLabel: 'Giới hạn mời nhóm', tone: 'warning' },
  telegram_flood_wait:  { label: 'Telegram Flood Wait', shortLabel: 'Flood Wait', tone: 'warning' },
  facebook_rate_limit:  { label: 'Facebook giới hạn tốc độ', shortLabel: 'FB Rate Limit', tone: 'danger' },
  platform_spam_block:  { label: 'Nền tảng tạm chặn spam', shortLabel: 'Tạm chặn spam', tone: 'danger' },
  auto_stop:            { label: 'Tự dừng do lỗi liên tiếp', shortLabel: 'Tự dừng lỗi', tone: 'danger' },
};

/** Compute next local midnight (00:00 tomorrow) or next occurrence of HH:MM. */
export function computeNextDayResetAt(nowMs: number, hhmm?: string): number {
  const now = new Date(nowMs);
  let hh = 0;
  let mm = 0;
  if (hhmm && /^\d{1,2}:\d{2}$/.test(hhmm.trim())) {
    const [h, m] = hhmm.trim().split(':').map(Number);
    if (!isNaN(h) && !isNaN(m)) {
      hh = Math.min(23, Math.max(0, h));
      mm = Math.min(59, Math.max(0, m));
    }
  }
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hh, mm, 0, 0);
  if (target.getTime() <= nowMs) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

/** Try to extract an explicit wait duration in seconds from platform error text (e.g. FLOOD_WAIT_42, "sau 30 phút", "retry after 120s"). */
export function parseWaitDurationSeconds(message: string): number | null {
  if (!message) return null;

  // Telegram FLOOD_WAIT_123 / SLOWMODE_WAIT_15
  const tgMatch = message.match(/(?:FLOOD_WAIT|SLOWMODE_WAIT|PEER_FLOOD)_(\d+)/i);
  if (tgMatch) return parseInt(tgMatch[1], 10);

  // "A wait of 123 seconds is required" / "retry_after: 60" / "retry after 45s"
  const secEn = message.match(/(?:wait\s+of|retry[_\s-]*after[:\s]*|wait\s+)(\d+)\s*(?:s|sec|secs|seconds?)?/i);
  if (secEn && parseInt(secEn[1], 10) > 0) return parseInt(secEn[1], 10);

  // Vietnamese / English durations: "sau 24 giờ", "after 2 hours", "sau 30 phút", "after 15 minutes"
  const hourMatch = message.match(/(?:sau|trong|after|for|wait)\s+(\d+)\s*(?:giờ|tiếng|h|hr|hrs|hours?)\b/i);
  if (hourMatch && parseInt(hourMatch[1], 10) > 0) return parseInt(hourMatch[1], 10) * 3600;

  const minMatch = message.match(/(?:sau|trong|after|for|wait)\s+(\d+)\s*(?:phút|p|min|mins|minutes?)\b/i);
  if (minMatch && parseInt(minMatch[1], 10) > 0) return parseInt(minMatch[1], 10) * 60;

  const secVi = message.match(/(?:sau|trong)\s+(\d+)\s*(?:giây|s)\b/i);
  if (secVi && parseInt(secVi[1], 10) > 0) return parseInt(secVi[1], 10);

  return null;
}

/**
 * Inspect an API error thrown while sending a campaign / message / friend request / phone lookup
 * and determine whether it represents a platform rate limit or temporary spam block.
 */
export function classifyPlatformRateLimit(input: {
  channel: string;
  actionType?: string;
  errorCode?: string | number | null;
  message: string;
  nowMs?: number;
}): DetectedRateLimit | null {
  const now = input.nowMs ?? Date.now();
  const msg = String(input.message || '').trim();
  const lower = msg.toLowerCase();
  const codeStr = input.errorCode != null && String(input.errorCode) !== '-1' ? String(input.errorCode) : '';
  const codeNum = Number(codeStr);
  const channel = (input.channel || 'zalo').toLowerCase();

  // 1. Explicit wait duration (Telegram FLOOD_WAIT or Retry-After)
  const waitSec = parseWaitDurationSeconds(msg);
  if (channel.startsWith('telegram') && (waitSec != null || lower.includes('flood') || lower.includes('too many requests') || codeNum === 420 || codeNum === 429)) {
    const isExact = waitSec != null && waitSec > 0;
    const resetAt = isExact ? now + waitSec * 1000 : now + 15 * 60 * 1000;
    return {
      limit_type: 'telegram_flood_wait',
      error_code: codeStr || (lower.includes('flood') ? 'FLOOD_WAIT' : '429'),
      message: msg,
      reset_at: resetAt,
      reset_exact: isExact ? 1 : 0,
    };
  }

  // 2. Facebook Messenger rate limits (HTTP 429, error 368/613, temporarily blocked)
  if (channel === 'facebook') {
    const isFbLimit =
      codeNum === 429 ||
      codeNum === 368 ||
      codeNum === 613 ||
      codeNum === 4 ||
      codeNum === 17 ||
      lower.includes('rate limit') ||
      lower.includes('too many') ||
      lower.includes('temporarily blocked') ||
      lower.includes('action blocked') ||
      lower.includes('spam') ||
      lower.includes('limit');
    if (isFbLimit) {
      const isExact = waitSec != null && waitSec > 0;
      const resetAt = isExact ? now + waitSec * 1000 : now + 60 * 60 * 1000;
      return {
        limit_type: 'facebook_rate_limit',
        error_code: codeStr || '429',
        message: msg,
        reset_at: resetAt,
        reset_exact: isExact ? 1 : 0,
      };
    }
    return null;
  }

  // 3. Zalo rate limits & spam blocks
  const isFriendLimit =
    input.actionType === 'friend_request' &&
    ([215, 222, 224, 429, 576, 579].includes(codeNum) ||
      lower.includes('giới hạn') ||
      lower.includes('quá nhiều') ||
      lower.includes('limit') ||
      lower.includes('tạm') ||
      lower.includes('spam') ||
      lower.includes('vượt quá'));
  if (isFriendLimit) {
    const isExact = waitSec != null && waitSec > 0;
    return {
      limit_type: 'zalo_friend_limit',
      error_code: codeStr,
      message: msg,
      reset_at: isExact ? now + waitSec * 1000 : computeNextDayResetAt(now, '00:00'),
      reset_exact: isExact ? 1 : 0,
    };
  }

  const isGroupLimit =
    (input.actionType === 'invite_to_group' || input.actionType === 'invite_to_groups') &&
    ([215, 222, 429, 576, 579].includes(codeNum) ||
      lower.includes('giới hạn') ||
      lower.includes('quá nhiều') ||
      lower.includes('limit') ||
      lower.includes('spam'));
  if (isGroupLimit) {
    const isExact = waitSec != null && waitSec > 0;
    return {
      limit_type: 'zalo_group_limit',
      error_code: codeStr,
      message: msg,
      reset_at: isExact ? now + waitSec * 1000 : computeNextDayResetAt(now, '00:00'),
      reset_exact: isExact ? 1 : 0,
    };
  }

  const isPhoneLimit =
    input.actionType === 'phone_lookup' &&
    ([215, 216, 429].includes(codeNum) ||
      lower.includes('quá nhiều') ||
      lower.includes('giới hạn') ||
      lower.includes('tìm kiếm') ||
      lower.includes('limit') ||
      lower.includes('too many') ||
      lower.includes('vượt quá số request') ||
      lower.includes('vượt quá yêu cầu') ||
      lower.includes('quá số request') ||
      (lower.includes('vượt quá') && lower.includes('request')));
  if (isPhoneLimit) {
    const isExact = waitSec != null && waitSec > 0;
    return {
      limit_type: 'zalo_phone_limit',
      error_code: codeStr,
      message: msg,
      reset_at: isExact ? now + waitSec * 1000 : now + 60 * 60 * 1000,
      reset_exact: isExact ? 1 : 0,
    };
  }

  // Single-recipient privacy block ("người này chặn không nhận tin từ người lạ" / "User không hợp lệ"):
  // That is the recipient's privacy setting, NOT an account-wide Zalo daily stranger rate limit!
  const isSingleRecipientPrivacyBlock =
    lower.includes('người này chặn') ||
    lower.includes('chặn không nhận tin từ người lạ') ||
    lower.includes('user không hợp lệ') ||
    lower.includes('không nhận tin nhắn từ người lạ');
  if (isSingleRecipientPrivacyBlock) {
    return null;
  }

  const isStrangerLimit =
    [214, 576, 579].includes(codeNum) ||
    lower.includes('giới hạn nhắn người lạ') ||
    lower.includes('giới hạn gửi tin') ||
    lower.includes('stranger limit') ||
    (lower.includes('người lạ') && (lower.includes('giới hạn') || lower.includes('quá nhiều') || lower.includes('vượt')));
  if (isStrangerLimit) {
    const isExact = waitSec != null && waitSec > 0;
    return {
      limit_type: 'zalo_stranger_limit',
      error_code: codeStr,
      message: msg,
      reset_at: isExact ? now + waitSec * 1000 : computeNextDayResetAt(now, '00:00'),
      reset_exact: isExact ? 1 : 0,
    };
  }

  const isBurstRequestLimit =
    lower.includes('vượt quá số request') ||
    lower.includes('vượt quá yêu cầu') ||
    lower.includes('quá số request') ||
    (lower.includes('vượt quá') && lower.includes('request'));
  const isGenericSpamOrRateLimit =
    codeNum === 429 ||
    codeNum === 215 ||
    codeNum === 222 ||
    isBurstRequestLimit ||
    lower.includes('rate limit') ||
    lower.includes('too many requests') ||
    lower.includes('quá nhiều yêu cầu') ||
    lower.includes('đạt giới hạn') ||
    lower.includes('vượt giới hạn') ||
    lower.includes('tạm khóa') ||
    lower.includes('tạm chặn') ||
    lower.includes('spam');
  if (isGenericSpamOrRateLimit) {
    const isExact = waitSec != null && waitSec > 0;
    const defaultCooldownMs = isBurstRequestLimit ? 15 * 60 * 1000 : 60 * 60 * 1000;
    return {
      limit_type: 'platform_spam_block',
      error_code: codeStr,
      message: msg,
      reset_at: isExact ? now + waitSec * 1000 : now + defaultCooldownMs,
      reset_exact: isExact ? 1 : 0,
    };
  }

  return null;
}

/** Human-readable Vietnamese remaining time string (e.g. "12g 05p", "14p 22s", "45s"). */
export function formatRemainingTime(resetAt: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.ceil((resetAt - nowMs) / 1000));
  if (diffSec <= 0) return 'Đã reset';
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  if (h > 0) return m > 0 ? `${h}g ${m}p` : `${h}g`;
  if (m > 0) return `${m}p ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}
