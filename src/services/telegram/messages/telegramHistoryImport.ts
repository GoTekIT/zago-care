import type { TelegramHistoryImportStatus } from '../../../shared/telegram/telegramHistoryImport';

export const HISTORY_PAGE_SIZE = 100;
export const HISTORY_WRITE_SIZE = 20;

export interface HistoryCursor {
    /** Exclusive Telegram message id. Zero starts at the newest page. */
    offset: number;
    done: boolean;
}

interface HistoryImportOptions<T extends { id: number }> {
    cursor: HistoryCursor;
    ready: () => Promise<void>;
    fetchPage: (offset: number) => Promise<readonly T[]>;
    saveBatch: (messages: readonly T[], cursor: HistoryCursor, scanned: number) => Promise<void>;
    yieldAfterWrite: () => Promise<void>;
    yieldAfterPage: () => Promise<void>;
}

/** Walk newest to oldest; advance the cursor only through rows in the committed batch. */
export async function importTelegramHistory<T extends { id: number }>(options: HistoryImportOptions<T>): Promise<void> {
    let { offset } = options.cursor;
    if (options.cursor.done) return;
    for (;;) {
        await options.ready();
        const page = await options.fetchPage(offset);
        if (page.length > HISTORY_PAGE_SIZE) throw new Error('Telegram history page exceeded its limit');
        if (!page.length) {
            await options.ready();
            await options.saveBatch([], { offset, done: true }, 0);
            return;
        }
        const seen = new Set<number>();
        const eligible = page.filter(message => {
            const id = message?.id;
            if (!Number.isSafeInteger(id) || id <= 0 || (offset > 0 && id >= offset) || seen.has(id)) return false;
            seen.add(id);
            return true;
        });
        eligible.sort((a, b) => b.id - a.id);
        if (!eligible.length) throw new Error('Telegram history cursor did not advance');

        for (let start = 0; start < eligible.length; start += HISTORY_WRITE_SIZE) {
            await options.ready();
            const batch = eligible.slice(start, start + HISTORY_WRITE_SIZE);
            const next = batch[batch.length - 1].id;
            await options.saveBatch(batch, { offset: next, done: false }, batch.length);
            offset = next;
            await options.yieldAfterWrite();
        }
        await options.yieldAfterPage();
    }
}

export type StoredTelegramHistoryImport = TelegramHistoryImportStatus & { runId: string };
