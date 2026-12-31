import DatabaseService from '../database/DatabaseService';
import ConnectionManager from '../../utils/connection/ConnectionManager';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

const MINI_PROFILE_BATCH_SIZE = 150;
const MINI_PROFILE_GAP_MS = 450;
const DEFAULT_MAX_API_IDS = 600;

export function isNumericOnlyName(name?: string | null): boolean {
    const clean = String(name ?? '').trim();
    return !clean || /^\d{6,}$/.test(clean);
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function pickName(raw: any): string {
    const candidates = [
        raw?.displayName,
        raw?.zaloName,
        raw?.dName,
        raw?.name,
    ];
    for (const c of candidates) {
        const s = String(c ?? '').trim();
        if (s && !isNumericOnlyName(s)) return s;
    }
    return '';
}

function pickAvatar(raw: any): string {
    const s = String(raw?.avatar ?? raw?.avt ?? raw?.avatar_url ?? '').trim();
    return /^https?:\/\//i.test(s) ? s : '';
}

function isRateLimitError(err: any): boolean {
    const msg = String(err?.message || err || '').toLowerCase();
    const code = Number(err?.code ?? err?.errorCode ?? err?.error_code ?? 0);
    return (
        code === 429 ||
        code === 215 ||
        code === 222 ||
        msg.includes('vượt quá số request') ||
        msg.includes('vượt quá') ||
        msg.includes('rate limit') ||
        msg.includes('too many')
    );
}

export interface ResolveCampaignNamesResult {
    resolvedFromDb: number;
    resolvedFromApi: number;
    remaining: number;
    rateLimited?: boolean;
}

/**
 * Automatically resolve real Zalo display names (and avatars) for numeric UIDs inside a CRM campaign.
 *  - Pass 1: instant local DB lookup in `contacts` and `page_group_member` (0 network requests).
 *  - Pass 2: batched `api.getMiniProfiles` (150 UIDs/request, 450ms gap) — stops immediately on rate limit.
 */
export async function resolveZaloCampaignNames(
    zaloId: string,
    campaignId: number,
    opts: { contactIds?: string[]; maxApiIds?: number } = {},
): Promise<ResolveCampaignNamesResult> {
    const db = DatabaseService.getInstance();
    const result: ResolveCampaignNamesResult = {
        resolvedFromDb: 0,
        resolvedFromApi: 0,
        remaining: 0,
    };

    try {
        const rows = db.getCampaignContacts(campaignId) || [];
        const filterSet = opts.contactIds && opts.contactIds.length > 0
            ? new Set(opts.contactIds.map((x) => String(x || '').trim()))
            : null;

        const targets = rows.filter((r: any) => {
            const cid = String(r.contact_id || '').trim();
            if (!/^\d{5,}$/.test(cid)) return false;
            if (filterSet && !filterSet.has(cid)) return false;
            return isNumericOnlyName(r.display_name) || String(r.display_name || '').trim() === cid;
        });

        if (targets.length === 0) return result;

        // Pass 1: instant local DB lookup
        const unresolved: any[] = [];
        const uniqueIds = Array.from(new Set(targets.map((r: any) => String(r.contact_id).trim())));
        const dbProfileMap = new Map<string, { name: string; avatar: string }>();

        for (let i = 0; i < uniqueIds.length; i += 400) {
            const chunk = uniqueIds.slice(i, i + 400);
            const placeholders = chunk.map(() => '?').join(',');
            try {
                const contactRows = (db as any).query(
                    `SELECT contact_id, COALESCE(NULLIF(TRIM(alias), ''), NULLIF(TRIM(display_name), '')) AS name, avatar_url
                     FROM contacts
                     WHERE owner_zalo_id = ? AND contact_id IN (${placeholders})`,
                    [zaloId, ...chunk],
                ) as Array<{ contact_id: string; name?: string; avatar_url?: string }>;
                for (const c of contactRows || []) {
                    const name = !isNumericOnlyName(c.name) ? String(c.name).trim() : '';
                    if (name) {
                        dbProfileMap.set(String(c.contact_id), { name, avatar: String(c.avatar_url || '').trim() });
                    }
                }
            } catch {}

            const missingAfterContacts = chunk.filter((id) => !dbProfileMap.has(id));
            if (missingAfterContacts.length > 0) {
                const ph2 = missingAfterContacts.map(() => '?').join(',');
                try {
                    const memberRows = (db as any).query(
                        `SELECT member_id, display_name, avatar
                         FROM page_group_member
                         WHERE owner_zalo_id = ? AND member_id IN (${ph2})`,
                        [zaloId, ...missingAfterContacts],
                    ) as Array<{ member_id: string; display_name?: string; avatar?: string }>;
                    for (const m of memberRows || []) {
                        const mid = String(m.member_id);
                        if (dbProfileMap.has(mid)) continue;
                        const name = !isNumericOnlyName(m.display_name) ? String(m.display_name).trim() : '';
                        if (name) {
                            dbProfileMap.set(mid, { name, avatar: String(m.avatar || '').trim() });
                        }
                    }
                } catch {}
            }
        }

        for (const row of targets) {
            const cid = String(row.contact_id).trim();
            const found = dbProfileMap.get(cid);
            if (found) {
                try {
                    (db as any).run(
                        `UPDATE crm_campaign_contacts
                         SET display_name = ?,
                             avatar = CASE WHEN COALESCE(TRIM(avatar), '') = '' AND ? != '' THEN ? ELSE avatar END
                         WHERE id = ?`,
                        [found.name, found.avatar, found.avatar, row.id],
                    );
                    result.resolvedFromDb++;
                } catch {}
            } else {
                unresolved.push(row);
            }
        }

        // Pass 2: batched getMiniProfiles API lookup
        const maxApiIds = Math.max(0, opts.maxApiIds ?? DEFAULT_MAX_API_IDS);
        const conn = ConnectionManager.getConnection(zaloId);
        const api: any = conn?.api;
        const canCallMiniProfiles = Boolean(conn?.connected && typeof api?.getMiniProfiles === 'function' && maxApiIds > 0);

        if (unresolved.length > 0 && canCallMiniProfiles) {
            const idsToFetch = Array.from(new Set(unresolved.map((r: any) => String(r.contact_id).trim()))).slice(0, maxApiIds);
            const apiProfileMap = new Map<string, { name: string; avatar: string }>();

            for (let i = 0; i < idsToFetch.length; i += MINI_PROFILE_BATCH_SIZE) {
                const batch = idsToFetch.slice(i, i + MINI_PROFILE_BATCH_SIZE);
                try {
                    const res = await api.getMiniProfiles(batch);
                    const mapObj = res?.data ?? res ?? {};
                    for (const uid of batch) {
                        const profile = mapObj[uid] ?? mapObj[`${uid}_0`];
                        if (!profile) continue;
                        const name = pickName(profile);
                        const avatar = pickAvatar(profile);
                        if (name) {
                            apiProfileMap.set(uid, { name, avatar });
                        }
                    }
                } catch (err: any) {
                    if (isRateLimitError(err)) {
                        result.rateLimited = true;
                        Logger.warn(`[ZaloCampaignNames] ${zaloId} C#${campaignId}: getMiniProfiles tạm dừng do giới hạn tốc độ (${err?.message || err})`);
                        break;
                    }
                    Logger.warn(`[ZaloCampaignNames] ${zaloId} C#${campaignId}: getMiniProfiles lỗi: ${err?.message || err}`);
                }
                if (i + MINI_PROFILE_BATCH_SIZE < idsToFetch.length) {
                    await sleep(MINI_PROFILE_GAP_MS);
                }
            }

            if (apiProfileMap.size > 0) {
                const now = Date.now();
                for (const row of unresolved) {
                    const cid = String(row.contact_id).trim();
                    const found = apiProfileMap.get(cid);
                    if (!found) continue;
                    try {
                        (db as any).run(
                            `UPDATE crm_campaign_contacts
                             SET display_name = ?,
                                 avatar = CASE WHEN COALESCE(TRIM(avatar), '') = '' AND ? != '' THEN ? ELSE avatar END
                             WHERE id = ?`,
                            [found.name, found.avatar, found.avatar, row.id],
                        );
                        result.resolvedFromApi++;
                    } catch {}
                }
                // Warm local cache so future campaigns/chats resolve instantly with 0 API calls
                for (const [uid, info] of apiProfileMap.entries()) {
                    try {
                        (db as any).run(
                            `UPDATE page_group_member
                             SET display_name = CASE WHEN COALESCE(TRIM(display_name), '') = '' OR display_name = ? THEN ? ELSE display_name END,
                                 avatar = CASE WHEN COALESCE(TRIM(avatar), '') = '' AND ? != '' THEN ? ELSE avatar END,
                                 updated_at = ?
                             WHERE owner_zalo_id = ? AND member_id = ?`,
                            [uid, info.name, info.avatar, info.avatar, now, zaloId, uid],
                        );
                    } catch {}
                    try {
                        (db as any).run(
                            `UPDATE contacts
                             SET display_name = CASE WHEN COALESCE(TRIM(display_name), '') = '' OR display_name = ? THEN ? ELSE display_name END,
                                 avatar_url = CASE WHEN COALESCE(TRIM(avatar_url), '') = '' AND ? != '' THEN ? ELSE avatar_url END
                             WHERE owner_zalo_id = ? AND contact_id = ?`,
                            [uid, info.name, info.avatar, info.avatar, zaloId, uid],
                        );
                    } catch {}
                }
            }
        }

        const totalResolved = result.resolvedFromDb + result.resolvedFromApi;
        result.remaining = Math.max(0, targets.length - totalResolved);

        if (totalResolved > 0) {
            db.save();
            Logger.log(`[ZaloCampaignNames] C#${campaignId}: lấy được ${totalResolved} họ tên Zalo (${result.resolvedFromDb} từ DB, ${result.resolvedFromApi} từ API, còn lại ${result.remaining})`);
            EventBroadcaster.emit('crm:campaignChanged', {
                action: 'contactsResolved',
                ownerZaloId: zaloId,
                campaignId,
                resolved: totalResolved,
            });
        }
    } catch (err: any) {
        Logger.warn(`[ZaloCampaignNames] C#${campaignId} error: ${err?.message || err}`);
    }

    return result;
}
