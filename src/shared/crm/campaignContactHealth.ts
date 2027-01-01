/**
 * Shared classifier for CRM campaign contact health & send errors.
 * Used by main-process scanner/queue (`zaloCampaignNameResolver`, `CRMQueueService`)
 * and renderer UI (`campaignView`, `CampaignDetail`).
 */
import { tr } from '../i18n';

export type CampaignIssueKind =
    | 'locked_account'
    | 'rate_limit'
    | 'stranger_blocked'
    | 'network_transient'
    | 'other_error';

type BadgeTone = 'default' | 'primary' | 'success' | 'warning' | 'destructive' | 'info';

export interface CampaignIssueMeta {
    label: string;
    shortLabel: string;
    description: string;
    tone: BadgeTone;
    retryable: boolean;
}

export const CAMPAIGN_ISSUE_META: Record<CampaignIssueKind, CampaignIssueMeta> = {
    locked_account: {
        label: tr('Tài khoản bị khóa / không tồn tại'),
        shortLabel: tr('TK bị khóa'),
        description: tr('Tài khoản Zalo đã bị khóa, xoá hoặc không còn tồn tại — nên bỏ qua hoặc xoá khỏi chiến dịch.'),
        tone: 'destructive',
        retryable: false,
    },
    rate_limit: {
        label: tr('Vượt giới hạn tốc độ'),
        shortLabel: tr('Quá request'),
        description: tr('Zalo tạm giới hạn số yêu cầu — có thể gửi lại sau khi tài khoản hết tạm nghỉ.'),
        tone: 'warning',
        retryable: true,
    },
    stranger_blocked: {
        label: tr('Chặn người lạ'),
        shortLabel: tr('Chặn người lạ'),
        description: tr('Người nhận chặn hoặc chưa thể nhận tin nhắn từ người lạ.'),
        tone: 'warning',
        retryable: false,
    },
    network_transient: {
        label: tr('Lỗi mạng / tạm thời'),
        shortLabel: tr('Lỗi mạng'),
        description: tr('Mất kết nối hoặc timeout tạm thời — an toàn để gửi lại.'),
        tone: 'info',
        retryable: true,
    },
    other_error: {
        label: tr('Lỗi khác'),
        shortLabel: tr('Lỗi khác'),
        description: tr('Các lỗi gửi khác cần kiểm tra thủ công.'),
        tone: 'destructive',
        retryable: false,
    },
};

function foldText(value?: string | null): string {
    return String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

const LOCKED_NAME_SUBSTRINGS = [
    'tai khoan bi khoa',
    'tai khoan da bi khoa',
    'tai khoan da xoa',
    'tai khoan khong ton tai',
    'nguoi dung khong ton tai',
    'nguoi dung da bi khoa',
    'account locked',
    'account disabled',
    'account suspended',
    'deleted account',
    'deleted user',
] as const;

const LOCKED_NAME_EXACT = new Set([
    'zalo user',
    'unknown user',
]);

export function isLockedAccountName(name?: string | null): boolean {
    const folded = foldText(name);
    if (!folded) return false;
    if (LOCKED_NAME_EXACT.has(folded)) return true;
    return LOCKED_NAME_SUBSTRINGS.some((needle) => folded.includes(needle));
}

export function isLockedAccountProfile(profile: any): boolean {
    if (!profile || typeof profile !== 'object') return false;
    if (isLockedAccountName(profile.displayName || profile.zaloName || profile.dName || profile.name)) {
        return true;
    }
    if (typeof profile.accountStatus === 'number' && profile.accountStatus > 0) {
        return true;
    }
    if (profile.isValid === 0) {
        return true;
    }
    return false;
}

const LOCKED_ERROR_PATTERNS = [
    'tai khoan bi khoa',
    'tai khoan khong ton tai',
    'tai khoan da xoa',
    'nguoi dung khong ton tai',
    'khong tim thay sdt tren zalo',
    'account locked',
    'account disabled',
    'user not found',
    'invalid user',
] as const;

const RATE_LIMIT_ERROR_PATTERNS = [
    'vuot qua so request',
    'vuot qua yeu cau',
    'qua so request',
    'rate limit',
    'too many request',
    '429',
    'tam cham gioi han',
    'gioi han toc do',
    'flood_wait',
    'flood wait',
] as const;

const STRANGER_BLOCKED_PATTERNS = [
    'chan khong nhan tin nhan tu nguoi la',
    'khong the nhan tin nhan tu ban',
    'khong the gui tin nhan den nguoi nay',
    'chan tin nhan',
    'stranger',
    'blocked',
    'privacy',
] as const;

const NETWORK_ERROR_PATTERNS = [
    'fetch failed',
    'timeout',
    'etimedout',
    'econnreset',
    'econnrefused',
    'socket hang up',
    'network',
    'chua ket noi',
    '502',
    '503',
    '504',
] as const;

export function classifyCampaignContactIssue(contact: {
    display_name?: string | null;
    status?: string | null;
    error?: string | null;
}): CampaignIssueKind | null {
    if (isLockedAccountName(contact.display_name)) {
        return 'locked_account';
    }
    const err = String(contact.error ?? '').trim();
    if (contact.status !== 'failed' && !err) {
        return null;
    }
    const folded = foldText(err);
    if (folded) {
        if (LOCKED_ERROR_PATTERNS.some((p) => folded.includes(p))) return 'locked_account';
        if (RATE_LIMIT_ERROR_PATTERNS.some((p) => folded.includes(p))) return 'rate_limit';
        if (STRANGER_BLOCKED_PATTERNS.some((p) => folded.includes(p))) return 'stranger_blocked';
        if (NETWORK_ERROR_PATTERNS.some((p) => folded.includes(p))) return 'network_transient';
    }
    if (contact.status === 'failed' || err) {
        return 'other_error';
    }
    return null;
}

export function isRetryableIssue(kind: CampaignIssueKind | null): boolean {
    return kind === 'rate_limit' || kind === 'network_transient';
}

export interface CampaignIssueSummary {
    totalIssues: number;
    byKind: Record<CampaignIssueKind, number>;
    lockedIds: string[];
    rateLimitIds: string[];
    strangerBlockedIds: string[];
    networkIds: string[];
    otherErrorIds: string[];
    retryableIds: string[];
}

export function summarizeCampaignIssues(
    contacts: ReadonlyArray<{ contact_id: string; display_name?: string | null; status?: string | null; error?: string | null }>,
): CampaignIssueSummary {
    const byKind: Record<CampaignIssueKind, number> = {
        locked_account: 0,
        rate_limit: 0,
        stranger_blocked: 0,
        network_transient: 0,
        other_error: 0,
    };
    const lockedIds: string[] = [];
    const rateLimitIds: string[] = [];
    const strangerBlockedIds: string[] = [];
    const networkIds: string[] = [];
    const otherErrorIds: string[] = [];
    const retryableIds: string[] = [];

    for (const contact of contacts) {
        const kind = classifyCampaignContactIssue(contact);
        if (!kind) continue;
        const cid = String(contact.contact_id ?? '').trim();
        byKind[kind]++;
        if (!cid) continue;
        if (kind === 'locked_account') lockedIds.push(cid);
        else if (kind === 'rate_limit') rateLimitIds.push(cid);
        else if (kind === 'stranger_blocked') strangerBlockedIds.push(cid);
        else if (kind === 'network_transient') networkIds.push(cid);
        else otherErrorIds.push(cid);

        if (isRetryableIssue(kind)) retryableIds.push(cid);
    }

    const totalIssues =
        byKind.locked_account +
        byKind.rate_limit +
        byKind.stranger_blocked +
        byKind.network_transient +
        byKind.other_error;

    return {
        totalIssues,
        byKind,
        lockedIds,
        rateLimitIds,
        strangerBlockedIds,
        networkIds,
        otherErrorIds,
        retryableIds,
    };
}
