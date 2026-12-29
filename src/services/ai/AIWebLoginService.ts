import { BrowserWindow, clipboard, session, shell } from 'electron';
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';
import AICliService, { type AICliProvider } from './AICliService';
import AIActivityService from './AIActivityService';

export type WebAIProvider = 'claude' | 'gemini' | 'codex' | 'chatgpt';
export type WebAIPlatformId = 'web_claude' | 'web_gemini' | 'web_codex' | 'web_chatgpt';

export interface DetectedWebModel {
    id: string;
    label: string;
    badge?: string;
}

export interface WebAISessionInfo {
    provider: WebAIProvider;
    platformId: WebAIPlatformId;
    label: string;
    url: string;
    loggedIn: boolean;
    accountLabel: string;
    planLabel: string;
    models: DetectedWebModel[];
    selectedModel: string;
    lastCheckedAt: number;
}

const SETTING_KEY = 'ai_web_login_sessions_v1';

// Match Electron's bundled Chromium version exactly so Sec-CH-UA / TLS / navigator.userAgent
// never mismatch and trigger Cloudflare "Just a moment... Stuck looping?"
const CHROME_VERSION = (typeof process !== 'undefined' && process.versions?.chrome) ? process.versions.chrome : '138.0.0.0';
const CHROME_DESKTOP_UA =
    process.platform === 'darwin'
        ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`
        : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_VERSION} Safari/537.36`;

export const WEB_AI_PROVIDERS: Record<
    WebAIProvider,
    {
        platformId: WebAIPlatformId;
        label: string;
        url: string;
        partition: string;
        cookieDomains: string[];
        authCookieNames: string[];
        defaultModels: DetectedWebModel[];
    }
> = {
    codex: {
        platformId: 'web_codex',
        label: 'Codex (OpenAI / ChatGPT Codex)',
        url: 'https://chatgpt.com/codex',
        partition: 'persist:ai-web-codex',
        cookieDomains: ['chatgpt.com', '.chatgpt.com', 'openai.com', '.openai.com'],
        authCookieNames: ['__Secure-next-auth.session-token', '__Secure-next-auth.session-token.0'],
        defaultModels: [
            { id: 'auto', label: 'Codex Auto (theo gói tài khoản)', badge: 'Mặc định' },
            { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', badge: 'Mới nhất' },
            { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex', badge: 'Khuyên dùng' },
            { id: 'o3', label: 'OpenAI o3 (Lý luận)', badge: 'Pro/Plus' },
            { id: 'gpt-4o', label: 'GPT-4o', badge: 'Phổ biến' },
        ],
    },
    chatgpt: {
        platformId: 'web_chatgpt',
        label: 'ChatGPT (Đăng nhập tài khoản)',
        url: 'https://chatgpt.com/',
        partition: 'persist:ai-web-chatgpt',
        cookieDomains: ['chatgpt.com', '.chatgpt.com', 'chat.openai.com'],
        authCookieNames: ['__Secure-next-auth.session-token', '__Secure-next-auth.session-token.0'],
        defaultModels: [
            { id: 'auto', label: 'ChatGPT Auto (theo gói tài khoản)', badge: 'Mặc định' },
            { id: 'gpt-4o', label: 'GPT-4o', badge: 'Phổ biến' },
            { id: 'gpt-4o-mini', label: 'GPT-4o mini', badge: 'Nhanh' },
            { id: 'o3-mini', label: 'o3-mini (Lý luận)', badge: 'Plus/Pro' },
        ],
    },
    claude: {
        platformId: 'web_claude',
        label: 'Claude (Đăng nhập tài khoản)',
        url: 'https://claude.ai/new',
        partition: 'persist:ai-web-claude',
        cookieDomains: ['claude.ai', '.claude.ai'],
        authCookieNames: ['sessionKey'],
        defaultModels: [
            { id: 'auto', label: 'Claude Auto (theo gói tài khoản)', badge: 'Mặc định' },
            { id: 'claude-sonnet', label: 'Claude Sonnet (Mới nhất)', badge: 'Khuyên dùng' },
            { id: 'claude-opus', label: 'Claude Opus', badge: 'Pro/Max' },
            { id: 'claude-haiku', label: 'Claude Haiku (Nhanh)', badge: 'Nhanh' },
        ],
    },
    gemini: {
        platformId: 'web_gemini',
        label: 'Google Gemini (Đăng nhập tài khoản)',
        url: 'https://gemini.google.com/app',
        partition: 'persist:ai-web-gemini',
        cookieDomains: ['gemini.google.com', '.google.com'],
        authCookieNames: ['__Secure-1PSID', '__Secure-3PSID', 'SID'],
        defaultModels: [
            { id: 'auto', label: 'Gemini Auto (theo gói tài khoản)', badge: 'Mặc định' },
            { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', badge: 'Nhanh' },
            { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', badge: 'Advanced' },
        ],
    },
};

export function providerFromPlatform(platform: string): WebAIProvider | null {
    const p = String(platform || '').toLowerCase();
    if (p === 'web_codex' || p === 'codex') return 'codex';
    if (p === 'web_chatgpt' || p === 'chatgpt') return 'chatgpt';
    if (p === 'web_claude' || p === 'claude') return 'claude';
    if (p === 'web_gemini' || p === 'gemini') return 'gemini';
    return null;
}

class AIWebLoginService {
    private static instance: AIWebLoginService;
    private loginWindows: Map<WebAIProvider, BrowserWindow> = new Map();
    private runnerWindows: Map<WebAIProvider, BrowserWindow> = new Map();
    private runnerIdleTimers: Map<WebAIProvider, ReturnType<typeof setTimeout>> = new Map();
    private busyProviders: Set<WebAIProvider> = new Set();
    private cloudflareCooldownUntil: Map<WebAIProvider, number> = new Map();
    private partitionsConfigured = false;

    /**
     * Configure all persist:ai-web-* Electron partitions with a genuine Chrome Desktop User-Agent
     * (no Electron/ or ZagoCare/ token) so Google OAuth (Gemini), Claude, ChatGPT, and Codex
     * do not reject embedded <webview> or login windows.
     */
    public configureWebPartitions(): void {
        if (this.partitionsConfigured) return;
        this.partitionsConfigured = true;
        try {
            const major = CHROME_VERSION.split('.')[0] || '138';
            const cleanSecChUa = `"Google Chrome";v="${major}", "Chromium";v="${major}", "Not/A)Brand";v="24"`;
            for (const cfg of Object.values(WEB_AI_PROVIDERS)) {
                const ses = session.fromPartition(cfg.partition);
                ses.setUserAgent(CHROME_DESKTOP_UA);
                ses.webRequest.onBeforeSendHeaders((details, callback) => {
                    const headers = { ...details.requestHeaders };
                    headers['User-Agent'] = CHROME_DESKTOP_UA;
                    if (headers['sec-ch-ua'] || headers['Sec-CH-UA']) {
                        headers['sec-ch-ua'] = cleanSecChUa;
                        delete headers['Sec-CH-UA'];
                    }
                    callback({ requestHeaders: headers });
                });
            }
            Logger.log(`[AIWebLogin] Configured ${Object.keys(WEB_AI_PROVIDERS).length} AI web partitions with Chrome/${CHROME_VERSION} UA`);
        } catch (err: any) {
            Logger.warn(`[AIWebLogin] configureWebPartitions error: ${err?.message || err}`);
        }
    }

    public getChromeDesktopUA(): string {
        return CHROME_DESKTOP_UA;
    }

    public isProviderInCooldown(provider: WebAIProvider): boolean {
        const until = this.cloudflareCooldownUntil.get(provider) || 0;
        if (until > Date.now()) return true;
        if (until > 0) this.cloudflareCooldownUntil.delete(provider);
        return false;
    }

    public static getInstance(): AIWebLoginService {
        if (!AIWebLoginService.instance) {
            AIWebLoginService.instance = new AIWebLoginService();
        }
        return AIWebLoginService.instance;
    }

    /** Release hidden runner windows after 3 minutes of inactivity to prevent Chromium RAM/OOM crashes. */
    private scheduleRunnerIdleCleanup(provider: WebAIProvider): void {
        const prev = this.runnerIdleTimers.get(provider);
        if (prev) clearTimeout(prev);
        const timer = setTimeout(() => {
            this.runnerIdleTimers.delete(provider);
            if (this.busyProviders.has(provider)) return;
            const w = this.runnerWindows.get(provider);
            if (w && !w.isDestroyed()) {
                Logger.log(`[AIWebLogin] Auto-releasing idle hidden runner window (${provider}) to free RAM`);
                try { w.destroy(); } catch {}
            }
            this.runnerWindows.delete(provider);
        }, 3 * 60 * 1000);
        (timer as any).unref?.();
        this.runnerIdleTimers.set(provider, timer);
    }

    /** Safely tear down all AI Web Login / Runner windows (called on app quit). */
    public destroyAllWindows(): void {
        for (const t of this.runnerIdleTimers.values()) clearTimeout(t);
        this.runnerIdleTimers.clear();
        for (const w of this.loginWindows.values()) {
            try { if (w && !w.isDestroyed()) w.destroy(); } catch {}
        }
        this.loginWindows.clear();
        for (const w of this.runnerWindows.values()) {
            try { if (w && !w.isDestroyed()) w.destroy(); } catch {}
        }
        this.runnerWindows.clear();
        this.busyProviders.clear();
    }

    private async safeExecuteJs<T = any>(win: BrowserWindow, script: string, timeoutMs = 95_000): Promise<T> {
        if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
            throw new Error('Cửa sổ AI web đã đóng trước khi hoàn tất.');
        }
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
            return await Promise.race([
                win.webContents.executeJavaScript(script) as Promise<T>,
                new Promise<T>((_resolve, reject) => {
                    timer = setTimeout(() => reject(new Error('Hết thời gian chờ phản hồi từ AI web.')), timeoutMs);
                }),
            ]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    private readPersistedState(): Partial<Record<WebAIProvider, Partial<WebAISessionInfo>>> {
        try {
            const raw = DatabaseService.getInstance().getSetting(SETTING_KEY);
            if (raw) return JSON.parse(raw);
        } catch {}
        return {};
    }

    private savePersistedState(provider: WebAIProvider, patch: Partial<WebAISessionInfo>): WebAISessionInfo {
        const current = this.readPersistedState();
        const cfg = WEB_AI_PROVIDERS[provider];
        const merged: WebAISessionInfo = {
            provider,
            platformId: cfg.platformId,
            label: cfg.label,
            url: cfg.url,
            loggedIn: false,
            accountLabel: '',
            planLabel: '',
            models: cfg.defaultModels,
            selectedModel: cfg.defaultModels[0]?.id || 'auto',
            lastCheckedAt: Date.now(),
            ...(current[provider] || {}),
            ...patch,
        };
        if (!merged.models || merged.models.length === 0) {
            merged.models = cfg.defaultModels;
        }
        if (!merged.selectedModel || !merged.models.some((m) => m.id === merged.selectedModel)) {
            merged.selectedModel = merged.models[0]?.id || 'auto';
        }
        current[provider] = merged;
        try {
            const db = DatabaseService.getInstance();
            db.setSetting(SETTING_KEY, JSON.stringify(current));
            db.save();
        } catch {}
        EventBroadcaster.emit('ai:webSessionUpdated', { provider, session: merged });
        return merged;
    }

    private async hasAuthCookies(provider: WebAIProvider): Promise<boolean> {
        const cfg = WEB_AI_PROVIDERS[provider];
        try {
            const ses = session.fromPartition(cfg.partition);
            const allCookies = await ses.cookies.get({});
            return allCookies.some(
                (c) =>
                    cfg.authCookieNames.includes(c.name) &&
                    Boolean(c.value) &&
                    cfg.cookieDomains.some((d) => (c.domain || '').endsWith(d.replace(/^\./, ''))),
            );
        } catch {
            return false;
        }
    }

    public async listSessions(): Promise<WebAISessionInfo[]> {
        const persisted = this.readPersistedState();
        const providers: WebAIProvider[] = ['claude', 'gemini', 'codex', 'chatgpt'];
        const out: WebAISessionInfo[] = [];
        for (const p of providers) {
            const cfg = WEB_AI_PROVIDERS[p];
            const loggedIn = await this.hasAuthCookies(p);
            const saved = persisted[p] || {};
            const models = Array.isArray(saved.models) && saved.models.length > 0 ? saved.models : cfg.defaultModels;
            out.push({
                provider: p,
                platformId: cfg.platformId,
                label: cfg.label,
                url: cfg.url,
                loggedIn,
                accountLabel: loggedIn ? (saved.accountLabel || '') : '',
                planLabel: loggedIn ? (saved.planLabel || '') : '',
                models,
                selectedModel: saved.selectedModel && models.some((m) => m.id === saved.selectedModel)
                    ? saved.selectedModel
                    : (models[0]?.id || 'auto'),
                lastCheckedAt: saved.lastCheckedAt || 0,
            });
        }
        return out;
    }

    /**
     * Open a standard interactive Electron BrowserWindow so the user can sign into their own
     * ChatGPT, Claude, or Google Gemini account directly. Once signed in, detects available models.
     */
    public async openLoginWindow(provider: WebAIProvider): Promise<{ success: boolean; session?: WebAISessionInfo; error?: string }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        if (!cfg) return { success: false, error: 'Nhà cung cấp AI không hợp lệ' };

        const existing = this.loginWindows.get(provider);
        if (existing && !existing.isDestroyed()) {
            existing.show();
            existing.focus();
            return { success: true };
        }

        this.configureWebPartitions();
        const ses = session.fromPartition(cfg.partition);
        ses.setUserAgent(CHROME_DESKTOP_UA);

        const win = new BrowserWindow({
            width: 1120,
            height: 760,
            title: `Đăng nhập ${cfg.label} — Zago Care`,
            autoHideMenuBar: true,
            webPreferences: {
                partition: cfg.partition,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
            },
        });

        this.loginWindows.set(provider, win);
        win.webContents.setUserAgent(CHROME_DESKTOP_UA);
        // Allow Google / Apple / Microsoft / OpenAI OAuth popups inside the same partition with clean Chrome UA
        win.webContents.setWindowOpenHandler(({ url }) => {
            if (/^https?:\/\//i.test(url)) {
                return {
                    action: 'allow',
                    overrideBrowserWindowOptions: {
                        width: 560,
                        height: 680,
                        autoHideMenuBar: true,
                        webPreferences: {
                            partition: cfg.partition,
                            contextIsolation: true,
                            nodeIntegration: false,
                            sandbox: true,
                        },
                    },
                };
            }
            return { action: 'deny' };
        });

        const tryDetect = async () => {
            if (win.isDestroyed()) return;
            const loggedIn = await this.hasAuthCookies(provider);
            if (!loggedIn) return;
            try {
                const detected = await this.inspectWindowForModels(provider, win);
                this.savePersistedState(provider, {
                    loggedIn: true,
                    accountLabel: detected.accountLabel || 'Đã đăng nhập',
                    planLabel: detected.planLabel || '',
                    models: detected.models.length > 0 ? detected.models : cfg.defaultModels,
                    lastCheckedAt: Date.now(),
                });
            } catch (err: any) {
                Logger.warn(`[AIWebLogin] detect after login (${provider}): ${err?.message || err}`);
                this.savePersistedState(provider, {
                    loggedIn: true,
                    accountLabel: 'Đã đăng nhập',
                    models: cfg.defaultModels,
                    lastCheckedAt: Date.now(),
                });
            }
        };

        win.webContents.on('did-finish-load', () => {
            setTimeout(() => { void tryDetect(); }, 1800);
        });
        win.webContents.on('did-navigate', () => {
            setTimeout(() => { void tryDetect(); }, 1800);
        });
        win.webContents.on('render-process-gone', (_ev, details) => {
            Logger.warn(`[AIWebLogin] Login window (${provider}) renderer gone: ${details.reason}`);
            this.loginWindows.delete(provider);
            try { if (!win.isDestroyed()) win.destroy(); } catch {}
        });

        win.on('closed', () => {
            this.loginWindows.delete(provider);
            // Update login state from cookies only — do NOT spawn another hidden BrowserWindow on close
            void this.refreshSessionStatus(provider, { allowHiddenProbe: false });
        });

        try {
            await win.loadURL(cfg.url, { userAgent: CHROME_DESKTOP_UA });
        } catch (err: any) {
            Logger.warn(`[AIWebLogin] openLoginWindow(${provider}) loadURL: ${err?.message || err}`);
        }
        return { success: true };
    }

    public async openExternalBrowserLogin(provider: WebAIProvider): Promise<{ success: boolean; error?: string }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        if (!cfg) return { success: false, error: 'Nhà cung cấp AI không hợp lệ' };
        await shell.openExternal(cfg.url);
        return { success: true };
    }

    /**
     * Quick-detect an API key pasted anywhere (no popup, no Cloudflare, auto-configures system + backup chain).
     */
    private detectApiKeyPreset(text: string): { platform: string; model: string; label: string } | null {
        const trimmed = String(text || '').trim();
        if (!trimmed || /\s/.test(trimmed) || trimmed.length < 20 || trimmed.length > 300) return null;
        if (trimmed.startsWith('sk-ant-')) return { platform: 'claude', model: 'claude-4.6-sonnet-20260301', label: 'Claude API (Tự nhận diện)' };
        if (trimmed.startsWith('AIza')) return { platform: 'gemini', model: 'gemini-3.5-flash', label: 'Google Gemini API (Tự nhận diện)' };
        if (trimmed.startsWith('sk-or-')) return { platform: 'openrouter', model: 'openrouter/auto', label: 'OpenRouter API (Tự nhận diện)' };
        if (/^sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{16,}$/.test(trimmed)) return { platform: 'openai', model: 'gpt-5.4-mini', label: 'OpenAI / Codex API (Tự nhận diện)' };
        return null;
    }

    /**
     * Extract a cookie header string if the user copied a DevTools "Copy as cURL" command.
     */
    private extractCookieFromCurl(raw: string): string | null {
        if (!/^\s*curl\s+/i.test(raw)) return null;
        const headerMatch = raw.match(/(?:-H|--header)\s+['"]cookie:\s*([^'"]+)['"]/i);
        if (headerMatch?.[1]) return headerMatch[1].trim();
        const bMatch = raw.match(/(?:-b|--cookie)\s+['"]([^'"]+)['"]/i);
        if (bMatch?.[1]) return bMatch[1].trim();
        return null;
    }

    /**
     * Import browser cookies (JSON array, Cookie-Editor, cURL, Netscape cookies.txt, Header string)
     * OR a pasted API key directly into the provider/system without opening any popup window.
     */
    public async importSessionCookies(
        provider: WebAIProvider,
        rawCookies: string,
    ): Promise<{ success: boolean; importedCount: number; session?: WebAISessionInfo; syncedAssistantId?: string; detectedApiPlatform?: string; error?: string }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        if (!cfg) return { success: false, importedCount: 0, error: 'Nhà cung cấp AI không hợp lệ' };
        let text = String(rawCookies || '').trim();
        if (!text) return { success: false, importedCount: 0, error: 'Vui lòng dán Cookie JSON, cURL, Cookie header hoặc API Key.' };

        // 1. Direct API key quick connect (fastest & immune to Cloudflare)
        const apiPreset = this.detectApiKeyPreset(text);
        if (apiPreset) {
            try {
                const AIAssistantService = require('./AIAssistantService').default;
                const aiSvc = AIAssistantService.getInstance();
                const hasDefault = Boolean(aiSvc.getDefaultAssistant());
                const id = aiSvc.saveAssistant({
                    name: `${apiPreset.label}`,
                    platform: apiPreset.platform as any,
                    model: apiPreset.model,
                    apiKey: text,
                    enabled: true,
                    isDefault: !hasDefault,
                    systemPrompt: 'Bạn là trợ lý CSKH & vận hành chuyên nghiệp, trả lời ngắn gọn, chính xác bằng tiếng Việt.',
                    temperature: 0.5,
                    maxTokens: 1400,
                    contextMessageCount: 20,
                });
                aiSvc.autoConfigureSystemAI();
                return {
                    success: true,
                    importedCount: 1,
                    syncedAssistantId: id,
                    detectedApiPlatform: apiPreset.platform,
                };
            } catch (err: any) {
                return { success: false, importedCount: 0, error: err?.message || String(err) };
            }
        }

        // 2. "Copy as cURL" from browser DevTools
        const curlCookie = this.extractCookieFromCurl(text);
        if (curlCookie) text = curlCookie;

        const ses = session.fromPartition(cfg.partition);
        const targetOrigin = new URL(cfg.url).origin;
        let imported = 0;

        try {
            if (text.startsWith('[') || text.startsWith('{')) {
                const parsed = JSON.parse(text);
                const list: any[] = Array.isArray(parsed)
                    ? parsed
                    : (Array.isArray(parsed?.cookies) ? parsed.cookies : [parsed]);
                for (const c of list) {
                    const name = String(c?.name || '').trim();
                    const value = String(c?.value ?? '');
                    if (!name || !value) continue;
                    const domain = String(c?.domain || cfg.cookieDomains[0] || '').trim();
                    const url = `https://${(domain.replace(/^\./, '') || new URL(cfg.url).hostname)}`;
                    await ses.cookies.set({
                        url,
                        name,
                        value,
                        domain: domain || undefined,
                        path: String(c?.path || '/'),
                        secure: c?.secure !== false,
                        httpOnly: Boolean(c?.httpOnly),
                        expirationDate: Number(c?.expirationDate) > 0 ? Number(c.expirationDate) : Math.floor(Date.now() / 1000) + 30 * 86400,
                    }).catch(() => {});
                    imported++;
                }
            } else if (/^[^\t\n]+(?:\t[^\t\n]+){6}$/m.test(text)) {
                // 3. Netscape cookies.txt tab-separated format
                for (const line of text.split(/\r?\n/)) {
                    const trimmed = line.trim();
                    if (!trimmed || trimmed.startsWith('#')) continue;
                    const cols = trimmed.split('\t');
                    if (cols.length < 7) continue;
                    const [domain, , pathVal, secVal, expVal, name, ...valRest] = cols;
                    const value = valRest.join('\t');
                    if (!name || !value) continue;
                    const cleanHost = domain.replace(/^\./, '') || new URL(cfg.url).hostname;
                    await ses.cookies.set({
                        url: `https://${cleanHost}`,
                        name: name.trim(),
                        value,
                        domain: domain.trim() || undefined,
                        path: pathVal || '/',
                        secure: secVal.toUpperCase() === 'TRUE' || true,
                        expirationDate: Number(expVal) > 0 ? Number(expVal) : Math.floor(Date.now() / 1000) + 30 * 86400,
                    }).catch(() => {});
                    imported++;
                }
            } else {
                // 4. Parse "Cookie: name=value; name2=value2" or raw "name=value; ..." string
                const cleaned = text.replace(/^cookie:\s*/i, '');
                for (const part of cleaned.split(';')) {
                    const idx = part.indexOf('=');
                    if (idx <= 0) continue;
                    const name = part.slice(0, idx).trim();
                    const value = part.slice(idx + 1).trim();
                    if (!name || !value) continue;
                    await ses.cookies.set({
                        url: targetOrigin,
                        name,
                        value,
                        path: '/',
                        secure: true,
                        expirationDate: Math.floor(Date.now() / 1000) + 30 * 86400,
                    }).catch(() => {});
                    imported++;
                }
            }
        } catch (err: any) {
            return { success: false, importedCount: 0, error: `Định dạng Cookie chưa đúng: ${err?.message || err}` };
        }

        if (imported === 0) {
            return { success: false, importedCount: 0, error: 'Không trích xuất được Cookie hợp lệ từ dữ liệu đã dán.' };
        }

        this.cloudflareCooldownUntil.delete(provider);
        const loggedIn = await this.hasAuthCookies(provider);
        const nextSession = this.savePersistedState(provider, {
            loggedIn: loggedIn || imported > 0,
            accountLabel: loggedIn ? 'Đã nhập Cookie nhanh' : `Đã nhập ${imported} cookie`,
            models: cfg.defaultModels,
            lastCheckedAt: Date.now(),
        });

        let syncedAssistantId: string | undefined;
        try {
            const syncRes = this.createOrSyncAssistant(provider, nextSession.selectedModel, false);
            if (syncRes.success) syncedAssistantId = syncRes.assistantId;
            const AIAssistantService = require('./AIAssistantService').default;
            AIAssistantService.getInstance().autoConfigureSystemAI();
        } catch {}

        return { success: true, importedCount: imported, session: nextSession, syncedAssistantId };
    }

    /**
     * 1-Click Quick Login from OS Clipboard: reads Cookie JSON / cURL / Header / Netscape / API Key directly.
     */
    public async quickImportFromClipboard(provider: WebAIProvider) {
        const clipText = clipboard.readText() || '';
        if (!clipText.trim()) {
            return { success: false, importedCount: 0, error: 'Clipboard đang trống. Hãy copy Cookie hoặc API Key trước rồi bấm nút này.' };
        }
        return await this.importSessionCookies(provider, clipText);
    }

    /**
     * Sync login status & assistant directly from the inline <webview> partition (no BrowserWindow popup).
     */
    public async syncFromPartition(provider: WebAIProvider): Promise<{ success: boolean; loggedIn: boolean; session?: WebAISessionInfo; error?: string }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        if (!cfg) return { success: false, loggedIn: false, error: 'Nhà cung cấp AI không hợp lệ' };
        this.cloudflareCooldownUntil.delete(provider);
        const loggedIn = await this.hasAuthCookies(provider);
        const prev = this.readPersistedState()[provider] || {};
        const nextSession = this.savePersistedState(provider, {
            loggedIn,
            accountLabel: loggedIn ? (prev.accountLabel || 'Đã đăng nhập tại app') : '',
            planLabel: loggedIn ? (prev.planLabel || '') : '',
            models: (Array.isArray(prev.models) && prev.models.length > 0) ? prev.models : cfg.defaultModels,
            lastCheckedAt: Date.now(),
        });
        if (loggedIn) {
            try {
                this.createOrSyncAssistant(provider, nextSession.selectedModel, false);
                const AIAssistantService = require('./AIAssistantService').default;
                AIAssistantService.getInstance().autoConfigureSystemAI();
            } catch {}
        }
        return { success: true, loggedIn, session: nextSession };
    }

    public async refreshSessionStatus(provider: WebAIProvider, opts?: { allowHiddenProbe?: boolean }): Promise<WebAISessionInfo> {
        const cfg = WEB_AI_PROVIDERS[provider];
        const loggedIn = await this.hasAuthCookies(provider);
        if (!loggedIn) {
            return this.savePersistedState(provider, {
                loggedIn: false,
                accountLabel: '',
                planLabel: '',
                models: cfg.defaultModels,
                lastCheckedAt: Date.now(),
            });
        }

        const allowHiddenProbe = opts?.allowHiddenProbe !== false;
        let win = this.loginWindows.get(provider);
        if ((!win || win.isDestroyed()) && !allowHiddenProbe) {
            const prev = this.readPersistedState()[provider] || {};
            return this.savePersistedState(provider, {
                loggedIn: true,
                accountLabel: prev.accountLabel || 'Đã đăng nhập',
                planLabel: prev.planLabel || '',
                models: (Array.isArray(prev.models) && prev.models.length > 0) ? prev.models : cfg.defaultModels,
                lastCheckedAt: Date.now(),
            });
        }

        // If login window is open, inspect it directly; otherwise only probe if explicitly requested
        let tempWin: BrowserWindow | null = null;
        try {
            if (!win || win.isDestroyed()) {
                const ses = session.fromPartition(cfg.partition);
                ses.setUserAgent(CHROME_DESKTOP_UA);
                tempWin = new BrowserWindow({
                    width: 1080,
                    height: 720,
                    show: false,
                    webPreferences: {
                        partition: cfg.partition,
                        contextIsolation: true,
                        nodeIntegration: false,
                        sandbox: true,
                    },
                });
                tempWin.webContents.setUserAgent(CHROME_DESKTOP_UA);
                await tempWin.loadURL(cfg.url, { userAgent: CHROME_DESKTOP_UA });
                await new Promise((r) => setTimeout(r, 2500));
                win = tempWin;
            }
            const detected = await this.inspectWindowForModels(provider, win);
            return this.savePersistedState(provider, {
                loggedIn: true,
                accountLabel: detected.accountLabel || 'Đã đăng nhập',
                planLabel: detected.planLabel || '',
                models: detected.models.length > 0 ? detected.models : cfg.defaultModels,
                lastCheckedAt: Date.now(),
            });
        } catch (err: any) {
            Logger.warn(`[AIWebLogin] refreshSessionStatus(${provider}): ${err?.message || err}`);
            return this.savePersistedState(provider, {
                loggedIn: true,
                lastCheckedAt: Date.now(),
            });
        } finally {
            if (tempWin && !tempWin.isDestroyed()) tempWin.destroy();
        }
    }

    public setSelectedModel(provider: WebAIProvider, modelId: string): WebAISessionInfo {
        return this.savePersistedState(provider, { selectedModel: modelId });
    }

    public async logout(provider: WebAIProvider): Promise<WebAISessionInfo> {
        const cfg = WEB_AI_PROVIDERS[provider];
        const prevTimer = this.runnerIdleTimers.get(provider);
        if (prevTimer) { clearTimeout(prevTimer); this.runnerIdleTimers.delete(provider); }
        const loginWin = this.loginWindows.get(provider);
        if (loginWin && !loginWin.isDestroyed()) loginWin.destroy();
        const runWin = this.runnerWindows.get(provider);
        if (runWin && !runWin.isDestroyed()) runWin.destroy();
        this.loginWindows.delete(provider);
        this.runnerWindows.delete(provider);

        try {
            const ses = session.fromPartition(cfg.partition);
            await ses.clearStorageData();
        } catch {}

        return this.savePersistedState(provider, {
            loggedIn: false,
            accountLabel: '',
            planLabel: '',
            models: cfg.defaultModels,
            selectedModel: cfg.defaultModels[0]?.id || 'auto',
            lastCheckedAt: Date.now(),
        });
    }

    /** Create or update an AIAssistant backed by this logged-in web AI account (no API key needed). */
    public createOrSyncAssistant(provider: WebAIProvider, modelId?: string, setAsDefault = false): { success: boolean; assistantId?: string; error?: string } {
        const cfg = WEB_AI_PROVIDERS[provider];
        const persisted = this.readPersistedState()[provider];
        const chosenModel = modelId || persisted?.selectedModel || cfg.defaultModels[0]?.id || 'auto';
        try {
            const AIAssistantService = require('./AIAssistantService').default;
            const aiSvc = AIAssistantService.getInstance();
            const existing = aiSvc.listAssistants().find((a: any) => a.platform === cfg.platformId);
            const id = aiSvc.saveAssistant({
                id: existing?.id,
                name: existing?.name || `${cfg.label.split(' ')[0]} Web (${chosenModel})`,
                platform: cfg.platformId,
                model: chosenModel,
                apiKey: '',
                baseUrl: cfg.url,
                enabled: true,
                isDefault: setAsDefault || existing?.isDefault || aiSvc.listAssistants().length === 0,
                systemPrompt: existing?.systemPrompt || 'Bạn là trợ lý CSKH & vận hành chuyên nghiệp, trả lời ngắn gọn, chính xác bằng tiếng Việt.',
                temperature: 0.5,
                maxTokens: 1200,
                contextMessageCount: 20,
            });
            return { success: true, assistantId: id };
        } catch (err: any) {
            return { success: false, error: err?.message || String(err) };
        }
    }

    /**
     * Inspect an authenticated BrowserWindow to auto-detect available models & account info.
     * Uses read-only in-page fetches / DOM text reading inside the user's own logged-in session.
     */
    private async inspectWindowForModels(
        provider: WebAIProvider,
        win: BrowserWindow,
    ): Promise<{ accountLabel: string; planLabel: string; models: DetectedWebModel[] }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        if (win.isDestroyed()) return { accountLabel: '', planLabel: '', models: cfg.defaultModels };

        if (provider === 'chatgpt' || provider === 'codex') {
            const data = await win.webContents.executeJavaScript(`
                (async () => {
                    const out = { accountLabel: '', planLabel: '', models: [] };
                    try {
                        const sRes = await fetch('/api/auth/session', { credentials: 'include' });
                        if (sRes.ok) {
                            const s = await sRes.json();
                            out.accountLabel = s?.user?.email || s?.user?.name || '';
                            const accessToken = s?.accessToken || '';
                            const headers = accessToken ? { Authorization: 'Bearer ' + accessToken } : {};
                            const mRes = await fetch('/backend-api/models', { credentials: 'include', headers });
                            if (mRes.ok) {
                                const mData = await mRes.json();
                                const rawModels = Array.isArray(mData?.models) ? mData.models : [];
                                out.models = rawModels.slice(0, 20).map((m) => ({
                                    id: String(m.slug || m.id || ''),
                                    label: String(m.title || m.slug || m.id || ''),
                                    badge: m.tags?.includes('beta') ? 'Beta' : (m.max_tokens ? '' : undefined),
                                })).filter((m) => m.id);
                            }
                            const accRes = await fetch('/backend-api/accounts/check/v4-2023-04-27', { credentials: 'include', headers });
                            if (accRes.ok) {
                                const acc = await accRes.json();
                                const firstKey = Object.keys(acc?.accounts || {})[0];
                                const plan = acc?.accounts?.[firstKey]?.account?.plan_type || '';
                                if (plan) out.planLabel = String(plan).toUpperCase();
                            }
                        }
                    } catch {}
                    return out;
                })();
            `);
            const models = this.mergeDetectedModels(data?.models, cfg.defaultModels);
            return { accountLabel: data?.accountLabel || '', planLabel: data?.planLabel || '', models };
        }

        if (provider === 'claude') {
            const data = await win.webContents.executeJavaScript(`
                (async () => {
                    const out = { accountLabel: '', planLabel: '', models: [] };
                    try {
                        const oRes = await fetch('/api/organizations', { credentials: 'include' });
                        if (oRes.ok) {
                            const orgs = await oRes.json();
                            const org = Array.isArray(orgs) ? orgs[0] : null;
                            if (org) {
                                out.accountLabel = org.name || '';
                                const caps = Array.isArray(org.capabilities) ? org.capabilities : [];
                                if (caps.some((c) => String(c).includes('max'))) out.planLabel = 'MAX';
                                else if (caps.some((c) => String(c).includes('pro'))) out.planLabel = 'PRO';
                                else out.planLabel = 'FREE';
                                if (org.settings?.claude_console_model_list && Array.isArray(org.settings.claude_console_model_list)) {
                                    out.models = org.settings.claude_console_model_list.map((m) => ({
                                        id: String(m),
                                        label: String(m),
                                    }));
                                }
                            }
                        }
                        // Also read visible model labels from DOM model switcher if present
                        const btnTexts = Array.from(document.querySelectorAll('button, [role="menuitem"]'))
                            .map((el) => (el.textContent || '').trim())
                            .filter((t) => /claude\s+(?:3|4|sonnet|opus|haiku)/i.test(t) && t.length < 48);
                        for (const t of Array.from(new Set(btnTexts)).slice(0, 8)) {
                            const id = t.toLowerCase().replace(/[^a-z0-9.]+/g, '-');
                            if (!out.models.some((m) => m.id === id)) {
                                out.models.push({ id, label: t });
                            }
                        }
                    } catch {}
                    return out;
                })();
            `);
            const models = this.mergeDetectedModels(data?.models, cfg.defaultModels);
            return { accountLabel: data?.accountLabel || '', planLabel: data?.planLabel || '', models };
        }

        // Gemini
        const data = await win.webContents.executeJavaScript(`
            (() => {
                const out = { accountLabel: '', planLabel: '', models: [] };
                try {
                    const acctBtn = document.querySelector('a[aria-label*="@"], button[aria-label*="@"]');
                    if (acctBtn) {
                        const match = (acctBtn.getAttribute('aria-label') || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/);
                        if (match) out.accountLabel = match[0];
                    }
                    const textAll = (document.body?.innerText || '').slice(0, 6000);
                    if (/gemini\s+advanced|google\s+ai\s+pro|ultra/i.test(textAll)) out.planLabel = 'PRO / ADVANCED';
                    const candidates = textAll.match(/(?:Gemini\s+\d+(?:\.\d+)?\s*(?:Pro|Flash|Thinking|Ultra)?|2\.5\s+(?:Pro|Flash)|2\.0\s+Flash)/gi) || [];
                    for (const raw of Array.from(new Set(candidates)).slice(0, 8)) {
                        const label = raw.trim().startsWith('Gemini') ? raw.trim() : ('Gemini ' + raw.trim());
                        const id = label.toLowerCase().replace(/[^a-z0-9.]+/g, '-');
                        if (!out.models.some((m) => m.id === id)) {
                            out.models.push({ id, label });
                        }
                    }
                } catch {}
                return out;
            })();
        `);
        const models = this.mergeDetectedModels(data?.models, cfg.defaultModels);
        return { accountLabel: data?.accountLabel || '', planLabel: data?.planLabel || '', models };
    }

    private mergeDetectedModels(detected: DetectedWebModel[] | undefined, fallback: DetectedWebModel[]): DetectedWebModel[] {
        const list: DetectedWebModel[] = [];
        const seen = new Set<string>();
        if (Array.isArray(detected) && detected.length > 0) {
            for (const m of detected) {
                const id = String(m?.id || '').trim();
                if (!id || seen.has(id)) continue;
                seen.add(id);
                list.push({ id, label: String(m.label || id).trim(), badge: m.badge || 'Tự nhận diện' });
            }
        }
        for (const f of fallback) {
            if (!seen.has(f.id)) {
                seen.add(f.id);
                list.push(f);
            }
        }
        return list;
    }

    /**
     * Send a completion request using the user's logged-in ChatGPT / Claude / Gemini web session.
     * Never attempts to solve/bypass CAPTCHA or login gates — if verification is needed, opens the window for the user.
     */
    /**
     * When a Web AI session (ChatGPT/Codex/Claude/Gemini) is blocked by Cloudflare or in cooldown,
     * seamlessly delegate to the user's own authenticated official local CLI (e.g. Codex CLI / Claude Code / Gemini CLI)
     * if installed and signed in — 100% official, zero Cloudflare, real token usage.
     */
    private async tryOfficialCliFallback(
        provider: WebAIProvider,
        messages: Array<{ role: string; content: string }>,
    ): Promise<{ result: string; model: string; promptTokens: number; completionTokens: number; totalTokens: number } | null> {
        const cliProv: AICliProvider = (provider === 'chatgpt' || provider === 'codex') ? 'codex' : provider;
        try {
            const cliSvc = AICliService.getInstance();
            const st = cliSvc.listCliStatuses().find((s) => s.provider === cliProv);
            if (!st || !st.installed || !st.loggedIn) return null;
            Logger.log(`[AIWebLogin] ${provider} Web gặp Cloudflare/tạm nghỉ → chuyển mượt sang ${st.label} chính chủ trên máy`);
            AIActivityService.getInstance().record({
                kind: 'failover',
                status: 'warning',
                title: `${provider.toUpperCase()} Web gặp Cloudflare → tự chuyển sang ${st.label}`,
                detail: 'Sử dụng CLI chính chủ đã đăng nhập trên máy (không Cloudflare, đồng bộ Token thật)',
                platform: st.platformId,
                channel: 'system',
            });
            return await cliSvc.completeViaCli(cliProv, 'auto', messages);
        } catch (err: any) {
            Logger.warn(`[AIWebLogin] Official CLI fallback (${cliProv}) failed: ${err?.message || err}`);
            return null;
        }
    }

    public async completeViaWebSession(
        provider: WebAIProvider,
        model: string,
        messages: Array<{ role: string; content: string }>,
    ): Promise<{ result: string; model: string; promptTokens: number; completionTokens: number; totalTokens: number }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        const loggedIn = await this.hasAuthCookies(provider);
        if (!loggedIn) {
            const cliRes = await this.tryOfficialCliFallback(provider, messages);
            if (cliRes) return cliRes;
            throw new Error(`Chưa đăng nhập tài khoản ${cfg.label}. Hãy vào AI Hub → Tài khoản AI để kết nối.`);
        }
        if (this.isProviderInCooldown(provider)) {
            const cliRes = await this.tryOfficialCliFallback(provider, messages);
            if (cliRes) return cliRes;
            throw new Error(`${cfg.label} đang tạm nghỉ do Cloudflare xác minh. Khuyến nghị dùng API Model hoặc CLI (Cách 1 / Cách 2).`);
        }
        if (this.busyProviders.has(provider)) {
            throw new Error(`Tài khoản ${cfg.label} đang xử lý câu hỏi khác, vui lòng thử lại sau vài giây.`);
        }

        this.busyProviders.add(provider);
        try {
            let win = this.runnerWindows.get(provider);
            if (!win || win.isDestroyed()) {
                const ses = session.fromPartition(cfg.partition);
                ses.setUserAgent(CHROME_DESKTOP_UA);
                win = new BrowserWindow({
                    width: 1080,
                    height: 760,
                    show: false,
                    webPreferences: {
                        partition: cfg.partition,
                        contextIsolation: true,
                        nodeIntegration: false,
                        sandbox: true,
                    },
                });
                win.webContents.setUserAgent(CHROME_DESKTOP_UA);
                win.webContents.on('render-process-gone', (_ev, details) => {
                    Logger.warn(`[AIWebLogin] Runner window (${provider}) renderer gone: ${details.reason}`);
                    this.runnerWindows.delete(provider);
                    try { if (win && !win.isDestroyed()) win.destroy(); } catch {}
                });
                win.on('closed', () => this.runnerWindows.delete(provider));
                this.runnerWindows.set(provider, win);
            }
            const prevIdle = this.runnerIdleTimers.get(provider);
            if (prevIdle) { clearTimeout(prevIdle); this.runnerIdleTimers.delete(provider); }

            const targetUrl =
                (provider === 'chatgpt' || provider === 'codex')
                    ? (model && model !== 'auto' ? `https://chatgpt.com/?model=${encodeURIComponent(model)}` : 'https://chatgpt.com/')
                    : cfg.url;

            const currentUrl = win.webContents.getURL() || '';
            const alreadyOnHost =
                (provider === 'claude' && currentUrl.startsWith('https://claude.ai')) ||
                (provider === 'gemini' && currentUrl.startsWith('https://gemini.google.com')) ||
                ((provider === 'chatgpt' || provider === 'codex') && currentUrl.startsWith('https://chatgpt.com') && (!model || model === 'auto' || currentUrl.includes(`model=${encodeURIComponent(model)}`)));

            if (!alreadyOnHost || provider === 'claude' || provider === 'chatgpt' || provider === 'codex') {
                await win.loadURL(targetUrl, { userAgent: CHROME_DESKTOP_UA });
                await new Promise((r) => setTimeout(r, 2400));
            }

            // Check if the page redirected to login or Cloudflare challenge — NEVER pop up a window in background!
            const pageState = await this.safeExecuteJs(win, `
                (() => {
                    const url = location.href;
                    const title = (document.title || '').toLowerCase();
                    const text = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
                    const needsAuth = /accounts\\.google\\.com|auth0|login|signin/i.test(url)
                        || title.includes('just a moment')
                        || text.includes('verify you are human')
                        || text.includes('stuck looping')
                        || text.includes('sign in to continue');
                    return { url, needsAuth, isCloudflare: title.includes('just a moment') || text.includes('stuck looping') || text.includes('verify you are human') };
                })();
            `, 15_000);
            if (pageState?.needsAuth) {
                // Tear down hidden runner silently so no broken "Just a moment..." window EVER pops up
                this.runnerWindows.delete(provider);
                try { if (!win.isDestroyed()) win.destroy(); } catch {}
                if (pageState?.isCloudflare) {
                    this.cloudflareCooldownUntil.set(provider, Date.now() + 10 * 60 * 1000);
                    const cliRes = await this.tryOfficialCliFallback(provider, messages);
                    if (cliRes) return cliRes;
                }
                throw new Error(
                    pageState?.isCloudflare
                        ? `${cfg.label} đang gặp chặn Cloudflare ("Just a moment"). Khuyến nghị dùng API Key hoặc CLI (Cách 1 / Cách 2) trong AI Hub.`
                        : `Phiên đăng nhập ${cfg.label} đã hết hạn — vui lòng kết nối lại hoặc dùng API Key / CLI trong AI Hub.`,
                );
            }

            const combinedPrompt = messages
                .map((m) => {
                    if (m.role === 'system') return `[Hướng dẫn hệ thống]\n${m.content}`;
                    if (m.role === 'assistant') return `[Nhân viên]\n${m.content}`;
                    return `[Khách hàng / Yêu cầu]\n${m.content}`;
                })
                .join('\n\n')
                .slice(0, 12_000);

            const replyText = await this.submitPromptInWindow(provider, win, combinedPrompt, model);
            if (!replyText.trim()) {
                throw new Error(`${cfg.label} không trả về nội dung. Hãy mở cửa sổ đăng nhập để kiểm tra hạn mức tài khoản.`);
            }

            const approxPromptTokens = Math.ceil(combinedPrompt.length / 4);
            const approxCompletionTokens = Math.ceil(replyText.length / 4);
            return {
                result: replyText.trim(),
                model: model || 'auto',
                promptTokens: approxPromptTokens,
                completionTokens: approxCompletionTokens,
                totalTokens: approxPromptTokens + approxCompletionTokens,
            };
        } finally {
            this.busyProviders.delete(provider);
            this.scheduleRunnerIdleCleanup(provider);
        }
    }

    /** 1-click live test to verify that a logged-in Claude / Gemini / Codex / ChatGPT account responds. */
    public async testWebSession(provider: WebAIProvider): Promise<{
        success: boolean;
        latencyMs: number;
        model: string;
        sample?: string;
        error?: string;
    }> {
        const started = Date.now();
        const persisted = this.readPersistedState()[provider];
        const model = persisted?.selectedModel || WEB_AI_PROVIDERS[provider]?.defaultModels[0]?.id || 'auto';
        try {
            const resp = await this.completeViaWebSession(provider, model, [
                { role: 'user', content: 'Trả lời ngắn gọn bằng tiếng Việt đúng 1 câu: "Kết nối AI Zago Care thành công!"' },
            ]);
            return {
                success: true,
                latencyMs: Date.now() - started,
                model: resp.model || model,
                sample: resp.result.slice(0, 160),
            };
        } catch (err: any) {
            return {
                success: false,
                latencyMs: Date.now() - started,
                model,
                error: err?.message || String(err),
            };
        }
    }

    private async submitPromptInWindow(provider: WebAIProvider, win: BrowserWindow, prompt: string, model?: string): Promise<string> {
        const serializedPrompt = JSON.stringify(prompt);
        const serializedModel = JSON.stringify(model || 'auto');
        // Helper snippet injected into all providers so ProseMirror / Quill / Angular editors reliably register input
        const insertHelper = `
            const setEditorText = (el, text) => {
                el.focus();
                if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
                    const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
                    if (proto && proto.set) proto.set.call(el, text);
                    else el.value = text;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    return;
                }
                try {
                    const sel = window.getSelection();
                    const range = document.createRange();
                    range.selectNodeContents(el);
                    sel.removeAllRanges();
                    sel.addRange(range);
                    const ok = document.execCommand('insertText', false, text);
                    if (!ok || !(el.innerText || '').trim()) {
                        el.textContent = text;
                        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
                    }
                } catch {
                    el.textContent = text;
                    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
                }
            };
        `;

        const chatgptLikeScript = `
            (async () => {
                ${insertHelper}
                const promptText = ${serializedPrompt};
                const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                let input = null;
                for (let i = 0; i < 25; i++) {
                    input = document.querySelector('#prompt-textarea, div.ProseMirror[contenteditable="true"], textarea[data-id], div[contenteditable="true"][id="prompt-textarea"]');
                    if (input) break;
                    await wait(400);
                }
                if (!input) throw new Error('Không tìm thấy ô nhập liệu ChatGPT/Codex (hãy mở cửa sổ đăng nhập để kiểm tra)');
                const beforeCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
                setEditorText(input, promptText);
                await wait(450);
                const sendBtn = document.querySelector('button[data-testid="send-button"], button[aria-label*="Send"], button[aria-label*="Gửi"]');
                if (sendBtn && !sendBtn.disabled) sendBtn.click();
                else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                let lastText = '';
                let stableTicks = 0;
                for (let i = 0; i < 100; i++) {
                    await wait(700);
                    const nodes = document.querySelectorAll('[data-message-author-role="assistant"]');
                    const stopBtn = document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop"]');
                    if (nodes.length > beforeCount) {
                        const target = nodes[nodes.length - 1];
                        const md = target.querySelector('.markdown') || target;
                        const txt = (md.innerText || '').trim();
                        if (txt && txt === lastText && !stopBtn) {
                            stableTicks++;
                            if (stableTicks >= 2) return txt;
                        } else {
                            lastText = txt;
                            stableTicks = 0;
                        }
                    }
                }
                return lastText;
            })();
        `;

        const scriptByProvider: Record<WebAIProvider, string> = {
            codex: chatgptLikeScript,
            chatgpt: chatgptLikeScript,
            claude: `
                (async () => {
                    ${insertHelper}
                    const promptText = ${serializedPrompt};
                    const chosenModel = ${serializedModel};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

                    // Fast-path: same-origin authenticated Claude conversation API inside logged-in session
                    try {
                        const orgRes = await fetch('/api/organizations', { credentials: 'include' });
                        if (orgRes.ok) {
                            const orgs = await orgRes.json();
                            const orgId = Array.isArray(orgs) && orgs[0]?.uuid ? orgs[0].uuid : '';
                            if (orgId) {
                                const convUuid = (crypto.randomUUID ? crypto.randomUUID() : ('zago-' + Date.now()));
                                const createRes = await fetch('/api/organizations/' + orgId + '/chat_conversations', {
                                    method: 'POST',
                                    credentials: 'include',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({ uuid: convUuid, name: '' }),
                                });
                                if (createRes.ok) {
                                    const bodyObj = { prompt: promptText, timezone: 'Asia/Ho_Chi_Minh', attachments: [], files: [] };
                                    if (chosenModel && chosenModel !== 'auto' && /^claude-/i.test(chosenModel)) {
                                        bodyObj.model = chosenModel;
                                    }
                                    const compRes = await fetch('/api/organizations/' + orgId + '/chat_conversations/' + convUuid + '/completion', {
                                        method: 'POST',
                                        credentials: 'include',
                                        headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
                                        body: JSON.stringify(bodyObj),
                                    });
                                    if (compRes.ok && compRes.body) {
                                        const reader = compRes.body.getReader();
                                        const decoder = new TextDecoder();
                                        let buf = '';
                                        let out = '';
                                        while (true) {
                                            const { done, value } = await reader.read();
                                            if (done) break;
                                            buf += decoder.decode(value, { stream: true });
                                            const lines = buf.split('\\n');
                                            buf = lines.pop() || '';
                                            for (const line of lines) {
                                                const trimmed = line.trim();
                                                if (!trimmed.startsWith('data:')) continue;
                                                const jsonStr = trimmed.slice(5).trim();
                                                if (!jsonStr || jsonStr === '[DONE]') continue;
                                                try {
                                                    const ev = JSON.parse(jsonStr);
                                                    if (typeof ev.completion === 'string') out += ev.completion;
                                                    else if (ev.delta?.text) out += ev.delta.text;
                                                } catch {}
                                            }
                                        }
                                        // Clean up temporary conversation in background
                                        fetch('/api/organizations/' + orgId + '/chat_conversations/' + convUuid, { method: 'DELETE', credentials: 'include' }).catch(() => {});
                                        if (out.trim()) return out.trim();
                                    }
                                }
                            }
                        }
                    } catch {}

                    // DOM fallback
                    let input = null;
                    for (let i = 0; i < 25; i++) {
                        input = document.querySelector('div.ProseMirror[contenteditable="true"], div[contenteditable="true"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu Claude (hãy mở cửa sổ đăng nhập để kiểm tra)');
                    const getReplies = () => Array.from(document.querySelectorAll('[data-is-streaming], .font-claude-message, .font-claude-response'));
                    const beforeCount = getReplies().length;
                    setEditorText(input, promptText);
                    await wait(450);
                    const sendBtn = document.querySelector('button[aria-label*="Send"], button[type="submit"]');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 100; i++) {
                        await wait(700);
                        const nodes = getReplies();
                        const streaming = document.querySelector('[data-is-streaming="true"], button[aria-label*="Stop"]');
                        if (nodes.length > beforeCount || (nodes.length > 0 && !streaming)) {
                            const txt = (nodes[nodes.length - 1]?.innerText || '').trim();
                            if (txt && txt === lastText && !streaming) {
                                stableTicks++;
                                if (stableTicks >= 2) return txt;
                            } else {
                                lastText = txt;
                                stableTicks = 0;
                            }
                        }
                    }
                    return lastText;
                })();
            `,
            gemini: `
                (async () => {
                    ${insertHelper}
                    const promptText = ${serializedPrompt};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                    let input = null;
                    for (let i = 0; i < 25; i++) {
                        input = document.querySelector('.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu Gemini (hãy mở cửa sổ đăng nhập để kiểm tra)');
                    const getReplies = () => Array.from(document.querySelectorAll('model-response .markdown, model-response message-content, .model-response-text, model-response'));
                    const beforeCount = getReplies().length;
                    setEditorText(input, promptText);
                    await wait(450);
                    const sendBtn = document.querySelector('button[aria-label*="Send"], button[aria-label*="Gửi"], button.send-button');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 100; i++) {
                        await wait(700);
                        const nodes = getReplies();
                        const stopBtn = document.querySelector('button[aria-label*="Stop"], button[aria-label*="Dừng"]');
                        if (nodes.length > beforeCount) {
                            const txt = (nodes[nodes.length - 1]?.innerText || '').trim();
                            if (txt && txt === lastText && !stopBtn) {
                                stableTicks++;
                                if (stableTicks >= 2) return txt;
                            } else {
                                lastText = txt;
                                stableTicks = 0;
                            }
                        }
                    }
                    return lastText;
                })();
            `,
        };

        return String((await this.safeExecuteJs(win, scriptByProvider[provider], 85_000)) || '');
    }
}

export default AIWebLoginService;
