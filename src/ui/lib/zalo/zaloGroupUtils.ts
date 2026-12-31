import { readZaloRoster, zaloId } from '../../../../gotek-backend/zaloRoster.mjs';
import ipc from '@/lib/ipc';
import DataAccessor, { isReadFailure, readFailureMessage } from '@/lib/data/DataAccessor';
import { extractUserProfile } from '../../../utils/zalo/profileUtils';
import { tr } from '../../../shared/i18n';

// ── Public types ──────────────────────────────────────────────────────────────

export interface MemberPlaceholder {
  memberId: string;
  displayName: string;
  avatar: string;
  role: number;
}

export interface SyncGroupsProgress {
  phase: 'groups' | 'members';
  /** Phase 1: groups processed. Phase 2: members processed for current group. */
  current: number;
  /** Phase 1: total groups. Phase 2: total members for current group. */
  total: number;
  /** Phase 2 only: which group we're on (1-based) */
  groupCurrent?: number;
  /** Phase 2 only: total groups to enrich */
  groupTotal?: number;
  /** Phase 2 only: display name of current group */
  currentGroupName?: string;
}

export interface SyncGroupsOptions {
  activeAccountId: string;
  auth: { cookies: any; imei: string; userAgent: string };

  /**
   * Single-group mode: enrich only this group (skip getAllGroups + batch getGroupInfo).
   * Omit for full sync of all Zalo groups.
   */
  groupId?: string;

  /** Called on each progress update for Phase 1 and Phase 2 */
  onProgress?: (p: SyncGroupsProgress) => void;

  /**
   * Called once after Phase 1 is complete:
   *  - Full sync: after all group contacts + initial members are saved to DB
   *  - Single-group: after getGroupInfo placeholders are saved to DB
   * Use to reload the group/member list in the UI immediately (show UIDs).
   */
  onPhase1Done?: () => Promise<void>;

  /**
   * Called after each group's member enrichment finishes in Phase 2.
   * Use to refresh member list / group member counts in the UI.
   */
  onGroupEnriched?: () => Promise<void>;

  /** Set .current = true to stop between groups or profile batches. */
  stopRef?: { current: boolean };

  /**
   * (Single-group mode only) Pre-parsed member IDs from a getGroupInfo call the caller
   * already made. When provided together with placeholders, skips the internal getGroupInfo
   * call to avoid a duplicate API request.
   * Placeholders are saved first (INSERT OR REPLACE): carry the names already known, otherwise they are blanked in the
   * DB until enrichment finishes. Use `forceEnrich` to re-fetch every name.
   */
  memberIds?: string[];
  /** Paired with memberIds above. */
  placeholders?: MemberPlaceholder[];
  /**
   * (Single-group mode only) Fetch the name / photo of ALL members again, including people who already have a name (manual refresh).
   * Placeholders still keep the current name, so the first save step does not blank the names in the DB while it waits.
   */
  forceEnrich?: boolean;
}

// ── Internal ──────────────────────────────────────────────────────────────────

interface EnrichOptions {
  activeAccountId: string;
  auth: SyncGroupsOptions['auth'];
  groupId: string;
  memberIds: string[];
  placeholders: MemberPlaceholder[];
  onProgress?: (current: number, total: number) => void;
  stopRef?: { current: boolean };
  forceEnrich?: boolean;
  profiles?: Map<string, MemberProfile>;
}

type MemberProfile = Pick<MemberPlaceholder, 'displayName' | 'avatar'>;
const MAX_CACHED_PROFILES = 5_000;
const PROFILE_BATCH_SIZE = 50;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function groupInfoMap(result: any): Record<string, any> {
  return result?.success ? result.response?.gridInfoMap || result.response?.data?.gridInfoMap || result.response?.changed_groups || {} : {};
}

async function saveMembers(accountId: string, groupId: string, members: MemberPlaceholder[]) {
  const result = await DataAccessor.saveGroupMembers({ zaloId: accountId, groupId, members });
  if (isReadFailure(result)) throw new Error(readFailureMessage(result) || tr('Không lưu được thành viên.'));
}

function rememberProfiles(cache: Map<string, MemberProfile> | undefined, members: MemberPlaceholder[]) {
  if (!cache) return;
  for (const member of members) {
    const displayName = member.displayName?.trim();
    if (!displayName || displayName === member.memberId) continue;
    const existing = cache.get(member.memberId);
    if (!existing && cache.size >= MAX_CACHED_PROFILES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(member.memberId, { displayName, avatar: member.avatar || existing?.avatar || '' });
  }
}

async function _fetchGroupMembersComplete(opts: EnrichOptions): Promise<boolean> {
  const { activeAccountId, auth, groupId, placeholders, onProgress, stopRef, forceEnrich } = opts;
  const existing = new Map(placeholders.map(member => [member.memberId, member]));
  const pending = opts.memberIds.filter(id => {
    const member = existing.get(id);
    return forceEnrich || !member?.displayName?.trim() || member.displayName === id;
  });
  let resolved = opts.memberIds.length - pending.length;
  onProgress?.(resolved, opts.memberIds.length);
  for (let i = 0; i < pending.length && !stopRef?.current; i += PROFILE_BATCH_SIZE) {
    const memberIds = pending.slice(i, i + PROFILE_BATCH_SIZE);
    const response = await ipc.zalo?.getGroupMembersInfo({ auth, groupId, memberIds });
    if (stopRef?.current) break;
    if (/rate.limit|vượt quá số request|too many/i.test(response?.error || '')) {
      throw new Error(response.error);
    }
    const profiles = response?.success ? response.response?.profiles ?? response.response?.membersInfo ?? {} : {};
    const normalized = new Map(Object.entries(profiles).map(([id, value]) => [zaloId(id), value as any]));
    const stillMissing = memberIds.filter(id => !normalized.get(id)?.displayName && !normalized.get(id)?.zaloName);
    const updates: MemberPlaceholder[] = [];
    for (const id of memberIds) {
      const profile = normalized.get(id);
      const displayName = profile?.displayName || profile?.zaloName || '';
      if (displayName) updates.push({
        memberId: id, displayName, avatar: profile.avatar || existing.get(id)?.avatar || '',
        role: existing.get(id)?.role ?? 0,
      });
    }

    if (stillMissing.length && !stopRef?.current) {
      const profilesResult = await ipc.zalo?.getUserInfo({ auth, userId: stillMissing });
      if (stopRef?.current) break;
      const changedProfiles = profilesResult?.success ? profilesResult.response?.changed_profiles || {} : {};
      for (const memberId of stillMissing) {
        const rawProfile = changedProfiles[memberId] ?? changedProfiles[`${memberId}_0`];
        if (!rawProfile) continue;
        const { displayName, avatar, phone, gender, birthday } = extractUserProfile(rawProfile);
        if (displayName) updates.push({
          memberId, displayName, avatar: avatar || existing.get(memberId)?.avatar || '',
          role: existing.get(memberId)?.role ?? 0,
        });
        if (phone || gender != null || birthday) await DataAccessor.updateContactProfile({
          zaloId: activeAccountId, contactId: memberId, displayName, avatarUrl: avatar, phone,
          contactType: 'friend', gender, birthday,
        });
      }
    }
    if (updates.length) {
      await saveMembers(activeAccountId, groupId, updates);
      rememberProfiles(opts.profiles, updates);
      resolved += updates.length;
    }
    onProgress?.(opts.memberIds.length - pending.length + Math.min(i + memberIds.length, pending.length), opts.memberIds.length);
    if (i + PROFILE_BATCH_SIZE < pending.length) await sleep(250);
  }
  return resolved === opts.memberIds.length;
}

// ── Single-group mode ─────────────────────────────────────────────────────────

async function _syncSingleGroup(opts: SyncGroupsOptions, profiles?: Map<string, MemberProfile>): Promise<boolean> {
  const {
    activeAccountId, auth, groupId, onProgress, onPhase1Done, onGroupEnriched, stopRef,
    memberIds: prebuiltMemberIds, placeholders: prebuiltPlaceholders, forceEnrich,
  } = opts;
  if (!groupId) return false;

  let memberIds: string[];
  let placeholders: MemberPlaceholder[];
  let groupName = groupId;

  if (prebuiltMemberIds && prebuiltPlaceholders && prebuiltMemberIds.length > 0) {
    // Caller already called getGroupInfo → skip duplicate API call
    memberIds = prebuiltMemberIds;
    placeholders = prebuiltPlaceholders;
    console.log(`[zaloGroupUtils] _syncSingleGroup: using pre-built memberIds (${memberIds.length}) for ${groupId}`);
  } else {
    // getGroupInfo → member IDs + roles
    const infoRes = await ipc.zalo?.getGroupInfo({ auth, groupId });
    const gData = groupInfoMap(infoRes)[groupId];
    if (!gData) throw new Error(infoRes?.error || tr('Zalo không trả thông tin nhóm.'));
    const roster = readZaloRoster(gData, activeAccountId);
    if (roster.restricted) return false;
    groupName = gData.name || groupId;
    placeholders = roster.members;
    memberIds = placeholders.map(member => member.memberId);
  }
  const current = await DataAccessor.getGroupMembers({ zaloId: activeAccountId, groupId });
  if (isReadFailure(current)) throw new Error(readFailureMessage(current));
  const known = new Map<string, { display_name?: string; avatar?: string }>((current.members || []).map(row => [String(row.member_id), row]));
  placeholders = placeholders.map(member => {
    const saved = known.get(member.memberId);
    const cached = profiles?.get(member.memberId);
    const memberName = member.displayName === member.memberId ? '' : member.displayName;
    const savedName = saved?.display_name === member.memberId ? '' : saved?.display_name;
    return {
      ...member,
      displayName: memberName || cached?.displayName || savedName || member.displayName || '',
      avatar: member.avatar || cached?.avatar || saved?.avatar || '',
    };
  });
  await saveMembers(activeAccountId, groupId, placeholders);
  rememberProfiles(profiles, placeholders);

  // Phase 1 done: let UI show UIDs
  await onPhase1Done?.();

  // Signal enrichment starting (total known now)
  onProgress?.({ phase: 'members', current: 0, total: memberIds.length, groupCurrent: 1, groupTotal: 1, currentGroupName: groupName });

  const profilesComplete = await _fetchGroupMembersComplete({
    activeAccountId, auth, groupId, memberIds, placeholders, forceEnrich,
    onProgress: (cur, total) => onProgress?.({
      phase: 'members', current: cur, total,
      groupCurrent: 1, groupTotal: 1, currentGroupName: groupName,
    }),
    stopRef, profiles,
  });

  await onGroupEnriched?.();
  return profilesComplete;
}

// ── Full-sync mode ────────────────────────────────────────────────────────────

export interface ZaloGroupsSyncSummary {
  groupIds: string[];
  loadedGroups: number;
  partialGroups: number;
  failedGroups: number;
  cancelled: boolean;
}

const runningGroupSync = new Map<string, Promise<ZaloGroupsSyncSummary>>();

async function _syncAllGroups(opts: SyncGroupsOptions): Promise<ZaloGroupsSyncSummary> {
  const { activeAccountId, auth, onProgress, onPhase1Done, stopRef } = opts;
  const inventory = await ipc.zalo?.getGroups(auth);
  const inventoryMap = inventory?.response?.gridVerMap || inventory?.response?.data?.gridVerMap;
  if (!inventory?.success || !inventoryMap || typeof inventoryMap !== 'object') {
    throw new Error(inventory?.error || tr('Không lấy được danh sách nhóm từ Zalo.'));
  }
  const groupIds = Object.keys(inventoryMap).filter(id => /^\d+$/.test(id));
  const summary = { groupIds, loadedGroups: 0, partialGroups: 0, failedGroups: 0, cancelled: false };
  const batchSize = 30;
  const profiles = new Map<string, MemberProfile>();

  // Save the inventory first so groups remain visible if a roster request stalls or is cancelled.
  for (let start = 0; start < groupIds.length && !stopRef?.current; start += batchSize) {
    const groups = groupIds.slice(start, start + batchSize).map(contactId => ({ contactId }));
    const saved = await DataAccessor.saveZaloGroupContacts({ zaloId: activeAccountId, groups });
    if (isReadFailure(saved)) throw new Error(readFailureMessage(saved) || tr('Không lưu được danh sách nhóm.'));
    onProgress?.({ phase: 'groups', current: start + groups.length, total: groupIds.length });
  }
  await onPhase1Done?.();

  for (let i = 0; i < groupIds.length && !stopRef?.current; i += batchSize) {
    const batch = groupIds.slice(i, i + batchSize);
    const response = await ipc.zalo?.getGroupInfo({ auth, groupId: batch });
    const byId = { ...groupInfoMap(response) };
    for (const groupId of batch) {
      if (stopRef?.current) break;
      if (!byId[groupId] && response?.success) {
        // Zalo may omit an individual group in the batch. Try an exact lookup.
        await sleep(250);
        if (stopRef?.current) break;
        const individual = await ipc.zalo?.getGroupInfo({ auth, groupId });
        byId[groupId] = groupInfoMap(individual)[groupId];
      }
    }
    if (stopRef?.current) break;
    const groups = batch.filter(groupId => byId[groupId]).map(contactId => ({
      contactId, displayName: String(byId[contactId].name || ''), avatarUrl: String(byId[contactId].fullAvt || byId[contactId].avt || ''),
    }));
    if (groups.length > 0) {
      const saved = await DataAccessor.saveZaloGroupContacts({ zaloId: activeAccountId, groups });
      if (isReadFailure(saved)) throw new Error(readFailureMessage(saved) || tr('Không lưu được danh sách nhóm.'));
    }
    for (const [index, groupId] of batch.entries()) {
      if (stopRef?.current) break;
      const info = byId[groupId];
      if (!info) {
        summary.failedGroups++;
        continue;
      }
      summary.loadedGroups++;
      const roster = readZaloRoster(info, activeAccountId);
      let partial = !roster.complete;
      if (!roster.restricted && roster.members.length) {
        const groupName = info.name || groupId;
        try {
          const profilesComplete = await _syncSingleGroup({
            ...opts, groupId, memberIds: roster.members.map(member => member.memberId),
            placeholders: roster.members, onPhase1Done: undefined, onGroupEnriched: undefined,
            onProgress: progress => onProgress?.({
              ...progress, groupCurrent: i + index + 1, groupTotal: groupIds.length, currentGroupName: groupName,
            }),
          }, profiles);
          partial = partial || !profilesComplete;
        } catch {
          partial = true;
        }
        if (!stopRef?.current) await sleep(250);
      }
      if (partial) summary.partialGroups++;
    }
    if (i + batchSize < groupIds.length && !stopRef?.current) await sleep(600);
  }
  summary.cancelled = !!stopRef?.current;
  await opts.onGroupEnriched?.();
  return summary;
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Sync Zalo group members (full or single-group mode).
 *
 * opts.groupId present → single-group: getGroupInfo → enrich (skip getAllGroups)
 * opts.groupId absent  → full sync: getAllGroups → getGroupInfo batches → enrich
 */
export async function syncZaloGroups(opts: SyncGroupsOptions): Promise<ZaloGroupsSyncSummary | void> {
  if (opts.groupId) {
    await _syncSingleGroup(opts);
    return;
  }
  const active = runningGroupSync.get(opts.activeAccountId);
  if (active) return active;
  const task = _syncAllGroups(opts);
  runningGroupSync.set(opts.activeAccountId, task);
  try {
    return await task;
  } finally {
    runningGroupSync.delete(opts.activeAccountId);
  }
}
