export interface TelegramHistoryImportTarget {
    accountId: string;
    chatId?: string;
}

export interface TelegramHistoryImportStatus {
    state: 'running' | 'paused' | 'completed';
    read: number;
    inserted: number;
    completedChats: number;
    unavailableChats: number;
    activeChatId?: string;
    activeChatName?: string;
    startedAt?: number;
    resumeAfter?: number;
    error?: string;
}

export interface TelegramHistoryImportResponse {
    success: boolean;
    status?: TelegramHistoryImportStatus;
    error?: string;
}
