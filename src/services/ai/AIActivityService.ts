import EventBroadcaster from '../event/EventBroadcaster';

export type AIActivityKind = 'llm' | 'learning' | 'followup' | 'health' | 'failover' | 'system';
export type AIActivityStatus = 'running' | 'success' | 'warning' | 'error';

export interface AIActivityEntry {
    id: string;
    ts: number;
    kind: AIActivityKind;
    status: AIActivityStatus;
    title: string;
    detail?: string;
    channel?: string;
    platform?: string;
    model?: string;
    latencyMs?: number;
    tokens?: number;
}

const MAX_ACTIVITY_ENTRIES = 150;

class AIActivityService {
    private static instance: AIActivityService;
    private entries: AIActivityEntry[] = [];
    private seq = 0;

    public static getInstance(): AIActivityService {
        if (!AIActivityService.instance) {
            AIActivityService.instance = new AIActivityService();
        }
        return AIActivityService.instance;
    }

    public record(input: Omit<AIActivityEntry, 'id' | 'ts'>): AIActivityEntry {
        const entry: AIActivityEntry = {
            id: `${Date.now()}_${++this.seq}`,
            ts: Date.now(),
            ...input,
        };
        this.entries.unshift(entry);
        if (this.entries.length > MAX_ACTIVITY_ENTRIES) {
            this.entries.length = MAX_ACTIVITY_ENTRIES;
        }
        try {
            EventBroadcaster.emit('ai:activityLog', entry);
        } catch {}
        return entry;
    }

    public list(limit = 80): AIActivityEntry[] {
        return this.entries.slice(0, Math.max(1, Math.min(MAX_ACTIVITY_ENTRIES, limit)));
    }

    public clear(): void {
        this.entries = [];
        try {
            EventBroadcaster.emit('ai:activityLog', { cleared: true, ts: Date.now() });
        } catch {}
    }
}

export default AIActivityService;
