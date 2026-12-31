export interface ZaloRosterMember {
  memberId: string;
  displayName: string;
  avatar: string;
  role: number;
}

export function zaloId(value: unknown): string;
export function readZaloRoster(info: unknown, accountId: string): {
  members: ZaloRosterMember[];
  expectedCount: number | null;
  complete: boolean;
  restricted: boolean;
};
