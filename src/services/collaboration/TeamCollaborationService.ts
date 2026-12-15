import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

export interface AgentPresenceEntry {
    agentId: string;
    agentName: string;
    state: 'viewing' | 'typing';
    updatedAt: number;
}

export interface ConversationAssignmentRecord {
    owner_zalo_id: string;
    thread_id: string;
    assignee_id: string;
    assignee_name: string;
    assigned_at: number;
    auto_assigned: number;
}

const PRESENCE_TTL_MS = 45_000;

class TeamCollaborationService {
    private static instance: TeamCollaborationService;
    private presenceByThread: Map<string, Map<string, AgentPresenceEntry>> = new Map();
    private rrCursorByAccount: Map<string, number> = new Map();
    private started = false;
    private cleanupTimer: ReturnType<typeof setInterval> | null = null;

    public static getInstance(): TeamCollaborationService {
        if (!TeamCollaborationService.instance) {
            TeamCollaborationService.instance = new TeamCollaborationService();
        }
        return TeamCollaborationService.instance;
    }

    public start(): void {
        if (this.started) return;
        this.started = true;

        // Hook incoming messages (Zalo / Telegram) for round-robin auto-assign
        EventBroadcaster.onBeforeSend('event:message', (payload: any) => {
            try {
                const zaloId = String(payload?.zaloId || '');
                const msg = payload?.message;
                if (!zaloId || !msg || msg.isSelf) return;
                const threadId = String(msg.threadId || msg.data?.uidFrom || '');
                if (!threadId) return;
                this.autoAssignOnIncoming(zaloId, threadId);
            } catch {}
        });

        // Hook incoming Facebook messages
        EventBroadcaster.onBeforeSend('fb:onMessage', (payload: any) => {
            try {
                const accountId = String(payload?.fbAccountId || payload?.accountId || payload?.zaloId || '');
                const msg = payload?.message || payload;
                if (!accountId || !msg || msg.isSelf || msg.is_sent) return;
                const threadId = String(msg.threadId || msg.thread_id || '');
                if (!threadId) return;
                this.autoAssignOnIncoming(accountId, threadId);
            } catch {}
        });

        // Periodically expire stale viewing/typing states and notify listeners
        this.cleanupTimer = setInterval(() => this.pruneExpiredPresence(), 15_000);
        (this.cleanupTimer as any)?.unref?.();
        Logger.log('[TeamCollab] Started live presence & round-robin auto-assign service');
    }

    public stop(): void {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
        this.started = false;
    }

    private threadKey(zaloId: string, threadId: string): string {
        return `${zaloId}:${threadId}`;
    }

    private getActiveList(key: string, nowMs = Date.now()): AgentPresenceEntry[] {
        const map = this.presenceByThread.get(key);
        if (!map) return [];
        const active: AgentPresenceEntry[] = [];
        for (const [aid, entry] of map) {
            if (nowMs - entry.updatedAt > PRESENCE_TTL_MS) {
                map.delete(aid);
            } else {
                active.push(entry);
            }
        }
        if (map.size === 0) this.presenceByThread.delete(key);
        active.sort((a, b) => b.updatedAt - a.updatedAt);
        return active;
    }

    private pruneExpiredPresence(): void {
        const now = Date.now();
        for (const [key, map] of Array.from(this.presenceByThread.entries())) {
            let changed = false;
            for (const [aid, entry] of Array.from(map.entries())) {
                if (now - entry.updatedAt > PRESENCE_TTL_MS) {
                    map.delete(aid);
                    changed = true;
                }
            }
            if (changed) {
                const sep = key.indexOf(':');
                const zaloId = key.slice(0, sep);
                const threadId = key.slice(sep + 1);
                const agents = Array.from(map.values());
                if (map.size === 0) this.presenceByThread.delete(key);
                EventBroadcaster.emit('chat:agentPresence', { zaloId, threadId, agents });
            }
        }
    }

    public setPresence(params: {
        zaloId: string;
        threadId: string;
        agentId: string;
        agentName: string;
        state: 'viewing' | 'typing' | 'leave';
    }): AgentPresenceEntry[] {
        const { zaloId, threadId, agentId, agentName, state } = params;
        if (!zaloId || !threadId || !agentId) return [];
        const key = this.threadKey(zaloId, threadId);
        let map = this.presenceByThread.get(key);
        if (!map) {
            map = new Map();
            this.presenceByThread.set(key, map);
        }

        if (state === 'leave') {
            map.delete(agentId);
        } else {
            map.set(agentId, {
                agentId,
                agentName: agentName || agentId,
                state,
                updatedAt: Date.now(),
            });
        }

        const agents = this.getActiveList(key);
        EventBroadcaster.emit('chat:agentPresence', { zaloId, threadId, agents });
        return agents;
    }

    public getPresence(zaloId: string, threadId: string): AgentPresenceEntry[] {
        if (!zaloId || !threadId) return [];
        return this.getActiveList(this.threadKey(zaloId, threadId));
    }

    public getAssignment(zaloId: string, threadId: string): ConversationAssignmentRecord | null {
        if (!zaloId || !threadId) return null;
        return DatabaseService.getInstance().getConversationAssignment(zaloId, threadId);
    }

    public assignThread(params: {
        zaloId: string;
        threadId: string;
        assigneeId: string;
        assigneeName: string;
        autoAssigned?: boolean;
    }): ConversationAssignmentRecord | null {
        const { zaloId, threadId, assigneeId, assigneeName, autoAssigned = false } = params;
        if (!zaloId || !threadId) return null;
        const db = DatabaseService.getInstance();
        db.setConversationAssignment(zaloId, threadId, assigneeId, assigneeName, autoAssigned);
        db.save();
        const assignment = assigneeId ? db.getConversationAssignment(zaloId, threadId) : null;
        EventBroadcaster.emit('chat:threadAssigned', { zaloId, threadId, assignment });
        return assignment;
    }

    public getAutoAssignConfig(): { enabled: boolean; includeBoss: boolean } {
        const db = DatabaseService.getInstance();
        return {
            enabled: db.getSetting('auto_assign_round_robin') === '1',
            includeBoss: db.getSetting('auto_assign_include_boss') !== '0',
        };
    }

    public setAutoAssignConfig(cfg: { enabled?: boolean; includeBoss?: boolean }): { enabled: boolean; includeBoss: boolean } {
        const db = DatabaseService.getInstance();
        if (typeof cfg.enabled === 'boolean') {
            db.setSetting('auto_assign_round_robin', cfg.enabled ? '1' : '0');
        }
        if (typeof cfg.includeBoss === 'boolean') {
            db.setSetting('auto_assign_include_boss', cfg.includeBoss ? '1' : '0');
        }
        db.save();
        return this.getAutoAssignConfig();
    }

    public listOnlineAgents(zaloId: string): Array<{ id: string; name: string }> {
        const agents: Array<{ id: string; name: string }> = [];
        try {
            const HttpRelayService = require('../http/HttpRelayService').default;
            const online = HttpRelayService.getInstance().getOnlineAgentsForAccount(zaloId);
            agents.push(...online);
        } catch {}
        return agents;
    }

    /** Round-robin auto-assign an incoming unassigned conversation to an online agent. */
    public autoAssignOnIncoming(
        zaloId: string,
        threadId: string,
        overrideAgents?: Array<{ id: string; name: string }>,
    ): ConversationAssignmentRecord | null {
        const cfg = this.getAutoAssignConfig();
        if (!cfg.enabled) return null;

        const db = DatabaseService.getInstance();
        const existing = db.getConversationAssignment(zaloId, threadId);
        if (existing) return existing;

        const pool = overrideAgents ? [...overrideAgents] : this.listOnlineAgents(zaloId);
        if (cfg.includeBoss && !pool.some((a) => a.id === 'boss')) {
            pool.push({ id: 'boss', name: 'Quản lý (Máy chủ)' });
        }
        if (pool.length === 0) return null;

        const cursor = this.rrCursorByAccount.get(zaloId) ?? 0;
        const chosen = pool[cursor % pool.length];
        this.rrCursorByAccount.set(zaloId, (cursor + 1) % pool.length);

        Logger.log(`[TeamCollab] Auto-assigned ${zaloId}/${threadId} → ${chosen.name} (${chosen.id}) via round-robin`);
        return this.assignThread({
            zaloId,
            threadId,
            assigneeId: chosen.id,
            assigneeName: chosen.name,
            autoAssigned: true,
        });
    }
}

export default TeamCollaborationService;
