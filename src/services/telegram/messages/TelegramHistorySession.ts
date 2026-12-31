import { StringSession } from 'telegram/sessions';

const MAX_SESSION_PEERS = 16_384;

/** GramJS's MemorySession adds a fresh row for every response, even for the same peer. */
export class TelegramHistorySession extends StringSession {
    private readonly rowsByPeer = new Map<string, ReturnType<StringSession['_entitiesToRows']>[number]>();

    override processEntities(response: unknown): void {
        if (!response || typeof response !== 'object') return;
        for (const row of this._entitiesToRows(response)) {
            const peerId = String(row[0]);
            const existing = this.rowsByPeer.get(peerId);
            if (existing && String(existing[1]) !== '0' && String(row[1]) === '0') continue;
            if (existing) this._entities.delete(existing);
            this.rowsByPeer.delete(peerId);
            this.rowsByPeer.set(peerId, row);
            this._entities.add(row);
            if (this.rowsByPeer.size <= MAX_SESSION_PEERS) continue;
            const oldest = this.rowsByPeer.keys().next().value!;
            this._entities.delete(this.rowsByPeer.get(oldest));
            this.rowsByPeer.delete(oldest);
        }
    }
}
