import { BrowserWindow, session } from 'electron';
import DatabaseService from '../database/DatabaseService';
import EventBroadcaster from '../event/EventBroadcaster';
import Logger from '../../utils/Logger';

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

const CHROME_DESKTOP_UA =
    process.platform === 'darwin'
        ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
        : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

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
    private busyProviders: Set<WebAIProvider> = new Set();

    public static getInstance(): AIWebLoginService {
        if (!AIWebLoginService.instance) {
            AIWebLoginService.instance = new AIWebLoginService();
        }
        return AIWebLoginService.instance;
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

        win.on('closed', () => {
            this.loginWindows.delete(provider);
            void this.refreshSessionStatus(provider);
        });

        await win.loadURL(cfg.url, { userAgent: CHROME_DESKTOP_UA });
        return { success: true };
    }

    public async refreshSessionStatus(provider: WebAIProvider): Promise<WebAISessionInfo> {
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

        // If login window is open, inspect it directly; otherwise briefly load in hidden window to read models
        let win = this.loginWindows.get(provider);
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
    public async completeViaWebSession(
        provider: WebAIProvider,
        model: string,
        messages: Array<{ role: string; content: string }>,
    ): Promise<{ result: string; model: string; promptTokens: number; completionTokens: number; totalTokens: number }> {
        const cfg = WEB_AI_PROVIDERS[provider];
        const loggedIn = await this.hasAuthCookies(provider);
        if (!loggedIn) {
            throw new Error(`Chưa đăng nhập tài khoản ${cfg.label}. Hãy vào Trợ lý AI → Đăng nhập tài khoản AI trước.`);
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
                win.on('closed', () => this.runnerWindows.delete(provider));
                this.runnerWindows.set(provider, win);
            }

            await win.loadURL(provider === 'codex' ? 'https://chatgpt.com/' : cfg.url, { userAgent: CHROME_DESKTOP_UA });
            await new Promise((r) => setTimeout(r, 2600));

            // Check if the page redirected to login or human verification; if so, ask user directly
            const pageState = await win.webContents.executeJavaScript(`
                (() => {
                    const url = location.href;
                    const title = (document.title || '').toLowerCase();
                    const text = (document.body?.innerText || '').slice(0, 1500).toLowerCase();
                    const needsAuth = /accounts\\.google\\.com|auth0|login|signin/i.test(url)
                        || title.includes('just a moment')
                        || text.includes('verify you are human')
                        || text.includes('sign in to continue');
                    return { url, needsAuth };
                })();
            `);
            if (pageState?.needsAuth) {
                win.show();
                win.focus();
                throw new Error(`${cfg.label} yêu cầu xác minh hoặc đăng nhập lại trên cửa sổ vừa mở. Hoàn tất xong hãy thử lại.`);
            }

            const combinedPrompt = messages
                .map((m) => {
                    if (m.role === 'system') return `[Hướng dẫn hệ thống]\n${m.content}`;
                    if (m.role === 'assistant') return `[Nhân viên]\n${m.content}`;
                    return `[Khách hàng / Yêu cầu]\n${m.content}`;
                })
                .join('\n\n')
                .slice(0, 12_000);

            const replyText = await this.submitPromptInWindow(provider, win, combinedPrompt);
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
        }
    }

    private async submitPromptInWindow(provider: WebAIProvider, win: BrowserWindow, prompt: string): Promise<string> {
        const serializedPrompt = JSON.stringify(prompt);
        const scriptByProvider: Record<WebAIProvider, string> = {
            codex: `
                (async () => {
                    const promptText = ${serializedPrompt};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                    let input = null;
                    for (let i = 0; i < 20; i++) {
                        input = document.querySelector('#prompt-textarea, textarea[data-id], div[contenteditable="true"][id="prompt-textarea"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu Codex/ChatGPT');
                    const beforeCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
                    input.focus();
                    if (input.tagName === 'TEXTAREA') {
                        input.value = promptText;
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    } else {
                        input.innerText = promptText;
                        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
                    }
                    await wait(350);
                    const sendBtn = document.querySelector('button[data-testid="send-button"], button[aria-label*="Send"]');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 90; i++) {
                        await wait(700);
                        const nodes = document.querySelectorAll('[data-message-author-role="assistant"]');
                        const stopBtn = document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop"]');
                        if (nodes.length > beforeCount) {
                            const txt = (nodes[nodes.length - 1].innerText || '').trim();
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
            chatgpt: `
                (async () => {
                    const promptText = ${serializedPrompt};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                    let input = null;
                    for (let i = 0; i < 20; i++) {
                        input = document.querySelector('#prompt-textarea, textarea[data-id], div[contenteditable="true"][id="prompt-textarea"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu ChatGPT');
                    const beforeCount = document.querySelectorAll('[data-message-author-role="assistant"]').length;
                    input.focus();
                    if (input.tagName === 'TEXTAREA') {
                        input.value = promptText;
                        input.dispatchEvent(new Event('input', { bubbles: true }));
                    } else {
                        input.innerText = promptText;
                        input.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
                    }
                    await wait(350);
                    const sendBtn = document.querySelector('button[data-testid="send-button"], button[aria-label*="Send"]');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 90; i++) {
                        await wait(700);
                        const nodes = document.querySelectorAll('[data-message-author-role="assistant"]');
                        const stopBtn = document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop"]');
                        if (nodes.length > beforeCount) {
                            const txt = (nodes[nodes.length - 1].innerText || '').trim();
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
            claude: `
                (async () => {
                    const promptText = ${serializedPrompt};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                    let input = null;
                    for (let i = 0; i < 20; i++) {
                        input = document.querySelector('div.ProseMirror[contenteditable="true"], div[contenteditable="true"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu Claude');
                    const getReplies = () => Array.from(document.querySelectorAll('[data-is-streaming], .font-claude-message, .font-claude-response'));
                    const beforeCount = getReplies().length;
                    input.focus();
                    input.innerText = promptText;
                    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
                    await wait(350);
                    const sendBtn = document.querySelector('button[aria-label*="Send"], button[type="submit"]');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 90; i++) {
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
                    const promptText = ${serializedPrompt};
                    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                    let input = null;
                    for (let i = 0; i < 20; i++) {
                        input = document.querySelector('.ql-editor[contenteditable="true"], rich-textarea [contenteditable="true"], div[role="textbox"]');
                        if (input) break;
                        await wait(400);
                    }
                    if (!input) throw new Error('Không tìm thấy ô nhập liệu Gemini');
                    const getReplies = () => Array.from(document.querySelectorAll('model-response, message-content, .model-response-text'));
                    const beforeCount = getReplies().length;
                    input.focus();
                    input.innerText = promptText;
                    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: promptText }));
                    await wait(350);
                    const sendBtn = document.querySelector('button[aria-label*="Send"], button[aria-label*="Gửi"], .send-button');
                    if (sendBtn && !sendBtn.disabled) sendBtn.click();
                    else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));

                    let lastText = '';
                    let stableTicks = 0;
                    for (let i = 0; i < 90; i++) {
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

        return String((await win.webContents.executeJavaScript(scriptByProvider[provider])) || '');
    }
}

export default AIWebLoginService;
