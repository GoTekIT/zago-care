/** Normalize only member IDs exposed in the authenticated group's ordinary roster response. */
export function zaloId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^(\d{1,20})(?:_\d+)?$/.exec(id)?.[1] ?? '';
}

export function readZaloRoster(info, accountId) {
  const owner = zaloId(info?.creatorId);
  const admins = new Set((Array.isArray(info?.adminIds) ? info.adminIds : []).map(zaloId));
  const ownId = zaloId(accountId);
  const restricted = Number(info?.setting?.lockViewMember || 0) !== 0
    && (!ownId || (ownId !== owner && !admins.has(ownId)));
  const expected = info?.totalMember == null || info.totalMember === '' ? NaN : Number(info.totalMember);
  const expectedCount = Number.isSafeInteger(expected) && expected >= 0 ? expected : null;
  if (restricted) {
    return {
      members: [],
      expectedCount,
      complete: false,
      restricted: true,
      status: 'restricted_permission',
    };
  }

  const current = Array.isArray(info?.currentMems) ? info.currentMems : [];
  const detailed = new Map(current.map(member => [zaloId(member?.id), member]));
  const versions = info?.memVerList;
  const ids = new Set([
    ...(Array.isArray(info?.memberIds) ? info.memberIds : []),
    ...detailed.keys(),
    ...(Array.isArray(versions) ? versions : (versions && typeof versions === 'object' ? Object.keys(versions) : [])),
  ].map(zaloId).filter(Boolean));
  const members = [...ids].map(memberId => {
    const profile = detailed.get(memberId);
    return {
      memberId,
      displayName: String(profile?.dName || profile?.displayName || profile?.zaloName || ''),
      avatar: String(profile?.avatar || profile?.avatar_25 || ''),
      role: memberId === owner ? 2 : admins.has(memberId) ? 1 : 0,
    };
  });
  const complete = expectedCount !== null
    ? members.length === expectedCount
    : members.length > 0 && Number(info?.hasMoreMember) === 0;
  return {
    members,
    expectedCount,
    complete,
    restricted: false,
    status: complete ? 'complete' : 'partial',
  };
}
