import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';
import { classifyPlatformRateLimit } from '../../shared/crm/platformRateLimit';

export type PhonePrecheckStatus =
    | 'valid'
    | 'not_found'
    | 'recently_messaged'
    | 'duplicate'
    | 'invalid_format'
    | 'rate_limited'
    | 'error';

export interface PhonePrecheckItem {
    raw: string;
    phone: string;
    status: PhonePrecheckStatus;
    uid?: string;
    displayName?: string;
    avatar?: string;
    fromCache?: boolean;
    error?: string;
}

export interface PhonePrecheckResult {
    success: boolean;
    cancelled: boolean;
    rateLimited: boolean;
    rateLimitMessage?: string;
    total: number;
    checked: number;
    valid: number;
    notFound: number;
    recentlyMessaged: number;
    duplicates: number;
    invalidFormat: number;
    fromCache: number;
    items: PhonePrecheckItem[];
    error?: string;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOOKUP_TIMEOUT_MS = 12_000;

export function normalizeVnPhoneForLookup(raw: string): string {
    const trimmed = String(raw || '').trim().replace(/^phone:/i, '');
    const cleaned = trimmed.replace(/[\s().-]/g, '');
    if (cleaned.startsWith('+84')) return '0' + cleaned.slice(3).replace(/^0+/, '');
    if (/^84[2-9]\d{8,9}$/.test(cleaned)) return '0' + cleaned.slice(2);
    return cleaned;
}

export function isValidLookupPhone(phone: string): boolean {
    if (!phone) return false;
    return /^0[2-9]\d{8,9}$/.test(phone) || /^\+\d{9,15}$/.test(phone);
}

class PhonePrecheckService {
    private static instance: PhonePrecheckService;
    private cancelledOwners: Set<string> = new Set();

    public static getInstance(): PhonePrecheckService {
        if (!PhonePrecheckService.instance) {
            PhonePrecheckService.instance = new PhonePrecheckService();
        }
        return PhonePrecheckService.instance;
    }

    public cancel(ownerZaloId: string): void {
        this.cancelledOwners.add(ownerZaloId);
    }

    public async precheckPhones(params: {
        ownerZaloId: string;
        phones: string[];
        dedupeDays?: number;
        useCache?: boolean;
    }): Promise<PhonePrecheckResult> {
        const { ownerZaloId, phones, dedupeDays = 7, useCache = true } = params;
        this.cancelledOwners.delete(ownerZaloId);

        const db = DatabaseService.getInstance();
        const now = Date.now();
        const sinceMs = dedupeDays > 0 ? now - dedupeDays * 24 * 60 * 60 * 1000 : 0;

        const items: PhonePrecheckItem[] = [];
        const seenPhones = new Set<string>();
        const toLookup: Array<{ raw: string; phone: string }> = [];

        let valid = 0;
        let notFound = 0;
        let recentlyMessaged = 0;
        let duplicates = 0;
        let invalidFormat = 0;
        let fromCache = 0;

        for (const raw of phones || []) {
            const phone = normalizeVnPhoneForLookup(raw);
            if (!isValidLookupPhone(phone)) {
                invalidFormat++;
                items.push({ raw, phone, status: 'invalid_format', error: 'Định dạng SĐT không hợp lệ' });
                continue;
            }
            if (seenPhones.has(phone)) {
                duplicates++;
                items.push({ raw, phone, status: 'duplicate' });
                continue;
            }
            seenPhones.add(phone);

            // Dedupe against recent campaign send logs first (zero API calls)
            if (sinceMs > 0 && db.hasRecentCRMSend(ownerZaloId, [phone, `phone:${phone}`], sinceMs)) {
                recentlyMessaged++;
                items.push({ raw, phone, status: 'recently_messaged' });
                continue;
            }

            // Check 7-day SQLite phone cache
            if (useCache) {
                const cached = db.getZaloPhoneCache(ownerZaloId, phone);
                if (cached && now - cached.checked_at <= CACHE_TTL_MS) {
                    fromCache++;
                    if (cached.exists_on_zalo === 1 && cached.uid) {
                        if (sinceMs > 0 && db.hasRecentCRMSend(ownerZaloId, [cached.uid, phone, `phone:${phone}`], sinceMs)) {
                            recentlyMessaged++;
                            items.push({
                                raw,
                                phone,
                                status: 'recently_messaged',
                                uid: cached.uid,
                                displayName: cached.display_name || phone,
                                avatar: cached.avatar_url || '',
                                fromCache: true,
                            });
                        } else {
                            valid++;
                            items.push({
                                raw,
                                phone,
                                status: 'valid',
                                uid: cached.uid,
                                displayName: cached.display_name || phone,
                                avatar: cached.avatar_url || '',
                                fromCache: true,
                            });
                        }
                    } else {
                        notFound++;
                        items.push({ raw, phone, status: 'not_found', fromCache: true });
                    }
                    continue;
                }
            }

            toLookup.push({ raw, phone });
        }

        const total = (phones || []).length;
        const emitProgress = (checked: number, rateLimited = false) => {
            EventBroadcaster.emit('crm:precheckProgress', {
                ownerZaloId,
                total,
                checked,
                valid,
                notFound,
                recentlyMessaged,
                duplicates,
                invalidFormat,
                fromCache,
                rateLimited,
            });
        };

        emitProgress(items.length, false);

        let cancelled = false;
        let rateLimited = false;
        let rateLimitMessage: string | undefined;

        if (toLookup.length > 0) {
            const api = ConnectionManager.getConnection(ownerZaloId)?.api as any;
            if (!api || typeof api.findUser !== 'function') {
                return {
                    success: false,
                    cancelled: false,
                    rateLimited: false,
                    total,
                    checked: items.length,
                    valid,
                    notFound,
                    recentlyMessaged,
                    duplicates,
                    invalidFormat,
                    fromCache,
                    items,
                    error: 'Tài khoản Zalo chưa kết nối trực tuyến để kiểm tra SĐT mới',
                };
            }

            const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
                Promise.race([
                    p,
                    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('API timeout')), ms)),
                ]);

            let dirtyCache = false;
            for (let i = 0; i < toLookup.length; i++) {
                if (this.cancelledOwners.has(ownerZaloId)) {
                    cancelled = true;
                    break;
                }

                // Safe jittered delay between live Zalo phone searches
                if (i > 0) {
                    const jitterMs = 850 + Math.floor(Math.random() * 650);
                    await new Promise((r) => setTimeout(r, jitterMs));
                    if (this.cancelledOwners.has(ownerZaloId)) {
                        cancelled = true;
                        break;
                    }
                }

                const { raw, phone } = toLookup[i];
                try {
                    const res: any = await withTimeout(api.findUser(phone), LOOKUP_TIMEOUT_MS);
                    const u: any = res?.response ?? res;
                    if (u?.uid) {
                        const uid = String(u.uid);
                        const displayName = String(u.display_name || u.zalo_name || phone);
                        const avatar = String(u.avatar || u.avatar_url || '');
                        db.upsertZaloPhoneCache({
                            owner_zalo_id: ownerZaloId,
                            phone,
                            uid,
                            display_name: displayName,
                            avatar_url: avatar,
                            exists_on_zalo: true,
                        });
                        dirtyCache = true;

                        if (sinceMs > 0 && db.hasRecentCRMSend(ownerZaloId, [uid, phone, `phone:${phone}`], sinceMs)) {
                            recentlyMessaged++;
                            items.push({ raw, phone, status: 'recently_messaged', uid, displayName, avatar });
                        } else {
                            valid++;
                            items.push({ raw, phone, status: 'valid', uid, displayName, avatar });
                        }
                    } else {
                        db.upsertZaloPhoneCache({
                            owner_zalo_id: ownerZaloId,
                            phone,
                            exists_on_zalo: false,
                        });
                        dirtyCache = true;
                        notFound++;
                        items.push({ raw, phone, status: 'not_found' });
                    }
                } catch (err: any) {
                    const errMsg = err?.message || String(err);
                    const errCode = err?.errorCode ?? err?.code ?? err?.error_code;
                    const limit = classifyPlatformRateLimit({
                        channel: 'zalo',
                        actionType: 'phone_lookup',
                        errorCode: errCode,
                        message: errMsg,
                    });
                    if (limit) {
                        rateLimited = true;
                        rateLimitMessage = limit.message;
                        Logger.warn(`[PhonePrecheck] Hit Zalo phone lookup rate limit for ${ownerZaloId}: ${errMsg}`);
                        const record = db.recordPlatformRateLimit({
                            owner_zalo_id: ownerZaloId,
                            channel: 'zalo',
                            limit_type: limit.limit_type,
                            scope: 'account',
                            error_code: limit.error_code,
                            message: limit.message,
                            hit_at: Date.now(),
                            reset_at: limit.reset_at,
                            reset_exact: limit.reset_exact,
                        });
                        if (record) {
                            EventBroadcaster.emit('crm:rateLimitHit', { zaloId: ownerZaloId, record });
                        }
                        items.push({ raw, phone, status: 'rate_limited', error: limit.message });
                        for (let j = i + 1; j < toLookup.length; j++) {
                            items.push({
                                raw: toLookup[j].raw,
                                phone: toLookup[j].phone,
                                status: 'rate_limited',
                                error: 'Tạm dừng do chạm giới hạn tra cứu SĐT của Zalo',
                            });
                        }
                        emitProgress(items.length, true);
                        break;
                    }

                    // Non-rate-limit "not found" errors (Zalo frequently throws error for unregistered phones)
                    const lower = errMsg.toLowerCase();
                    if (lower.includes('not found') || lower.includes('không tìm thấy') || lower.includes('không tồn tại') || Number(errCode) === 216) {
                        db.upsertZaloPhoneCache({
                            owner_zalo_id: ownerZaloId,
                            phone,
                            exists_on_zalo: false,
                        });
                        dirtyCache = true;
                        notFound++;
                        items.push({ raw, phone, status: 'not_found' });
                    } else {
                        items.push({ raw, phone, status: 'error', error: errMsg });
                    }
                }

                emitProgress(items.length, false);
            }

            if (dirtyCache) {
                try { db.save(); } catch {}
            }
        }

        this.cancelledOwners.delete(ownerZaloId);

        return {
            success: true,
            cancelled,
            rateLimited,
            rateLimitMessage,
            total,
            checked: items.length,
            valid,
            notFound,
            recentlyMessaged,
            duplicates,
            invalidFormat,
            fromCache,
            items,
        };
    }
}

export default PhonePrecheckService;
