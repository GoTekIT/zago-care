import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import Logger from '../../utils/Logger';
import EventBroadcaster from '../event/EventBroadcaster';
import type { AICompletionResponse, AIProviderMessage } from './AIProviderAdapter';

// Official OpenAI Codex / ChatGPT OAuth PKCE endpoints (pure HTTPS inside Electron — ZERO Node.js/npm required!)
const OPENAI_CODEX_CLIENT_ID = 'app_EMoamEEZ73f0CkXaXp7hrann';
const OPENAI_CODEX_AUTH_URL = 'https://auth.openai.com/oauth/authorize';
const OPENAI_CODEX_TOKEN_URL = 'https://auth.openai.com/oauth/token';
const OPENAI_CODEX_REDIRECT_URI = 'http://localhost:1455/auth/callback';
const OPENAI_CODEX_RESPONSES_URL = 'https://chatgpt.com/backend-api/codex/responses';
const OPENAI_CODEX_MODELS_URL = 'https://chatgpt.com/backend-api/codex/models';
const DEFAULT_CODEX_CLIENT_VERSION = '0.177.4';
const CODEX_FALLBACK_MODELS = ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6-astra', 'gpt-5.6-luna'];
const CODEX_MODEL_CACHE_TTL_MS = 30 * 60 * 1000;

let resolvedCodexClientVersion: string | null = null;
let codexVersionProbing = false;
const codexModelCache = new Map<string, { models: string[]; fetchedAt: number }>();

function probeCodexClientVersionAsync(): void {
    if (codexVersionProbing) return;
    codexVersionProbing = true;
    try {
        const codexBin = resolveBinary('codex');
        if (!codexBin) {
            codexVersionProbing = false;
            return;
        }
        const child = spawn(codexBin, ['--version'], {
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'ignore'],
            env: { ...process.env, PATH: buildAugmentedPath() },
        });
        let out = '';
        const timer = setTimeout(() => {
            try { child.kill(); } catch {}
        }, 3000);
        (timer as any)?.unref?.();
        child.stdout?.on('data', (chunk) => { out += String(chunk); });
        child.on('error', () => {
            clearTimeout(timer);
            codexVersionProbing = false;
        });
        child.on('close', () => {
            clearTimeout(timer);
            const m = out.match(/\b(\d+\.\d+\.\d+)\b/);
            if (m?.[1]) resolvedCodexClientVersion = m[1];
            codexVersionProbing = false;
        });
        child.unref?.();
    } catch {
        codexVersionProbing = false;
    }
}

function getCodexClientVersion(): string {
    if (resolvedCodexClientVersion) return resolvedCodexClientVersion;
    probeCodexClientVersionAsync();
    return DEFAULT_CODEX_CLIENT_VERSION;
}

async function discoverCodexModels(accessToken: string, accountId: string, forceRefresh = false): Promise<string[]> {
    const cacheKey = accountId || 'default';
    const cached = codexModelCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CODEX_MODEL_CACHE_TTL_MS && cached.models.length > 0) {
        return cached.models;
    }
    const clientVer = getCodexClientVersion();
    try {
        const headers: Record<string, string> = {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json',
            'OpenAI-Beta': 'responses=experimental',
            originator: 'codex_cli_rs',
            'User-Agent': `codex_cli_rs/${clientVer}`,
        };
        if (accountId) headers['chatgpt-account-id'] = accountId;

        const res = await fetch(`${OPENAI_CODEX_MODELS_URL}?client_version=${encodeURIComponent(clientVer)}`, {
            headers,
            signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) {
            const json: any = await res.json().catch(() => ({}));
            const rawList: any[] = Array.isArray(json?.models) ? json.models : [];
            const listed = rawList.filter((m) => m?.slug && m.visibility === 'list' && !/review/i.test(String(m.slug)));
            const usable = listed.length > 0 ? listed : rawList.filter((m) => m?.slug && !/review/i.test(String(m.slug)));
            const slugs = usable
                .sort((a, b) => Number(a?.priority ?? 999) - Number(b?.priority ?? 999))
                .map((m) => String(m.slug));
            if (slugs.length > 0) {
                codexModelCache.set(cacheKey, { models: slugs, fetchedAt: Date.now() });
                Logger.log(`[AICliService] Discovered ${slugs.length} ChatGPT Codex model(s): ${slugs.slice(0, 5).join(', ')}`);
                return slugs;
            }
        }
    } catch (err: any) {
        Logger.warn(`[AICliService] discoverCodexModels warning: ${err?.message || err}`);
    }
    return CODEX_FALLBACK_MODELS;
}

function base64Url(buf: Buffer): string {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function extractChatGptAccountIdFromJwt(jwt?: string): string {
    if (!jwt || typeof jwt !== 'string') return '';
    try {
        const parts = jwt.split('.');
        if (parts.length < 2) return '';
        const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
        const authClaim = payload?.['https://api.openai.com/auth'];
        return String(authClaim?.chatgpt_account_id || payload?.chatgpt_account_id || '').trim();
    } catch {
        return '';
    }
}

function renderCodexCallbackHtml(ok: boolean, title: string, desc: string): string {
    const color = ok ? '#10b981' : '#ef4444';
    const icon = ok ? '✓' : '!';
    return `<!doctype html><html lang="vi"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${title} — Zago Care</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0f172a;color:#f8fafc;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}.card{max-width:440px;width:100%;background:#1e293b;border:1px solid #334155;border-radius:18px;padding:32px 28px;text-align:center;box-shadow:0 20px 50px rgba(0,0,0,.45)}.ic{width:56px;height:56px;border-radius:999px;margin:0 auto 18px;display:flex;align-items:center;justify-content:center;background:${color}22;color:${color};border:2px solid ${color};font-size:26px;font-weight:700}h1{font-size:20px;font-weight:700;margin-bottom:10px}p{font-size:14px;color:#94a3b8;line-height:1.6}</style></head><body><div class="card"><div class="ic">${icon}</div><h1>${title}</h1><p>${desc}</p></div><script>setTimeout(function(){try{window.close()}catch(e){}},4000)</script></body></html>`;
}

export type AICliProvider = 'codex' | 'claude' | 'gemini';

export interface AICliStatus {
    provider: AICliProvider;
    platformId: string;
    label: string;
    subtitle: string;
    installed: boolean;
    binaryPath: string;
    loggedIn: boolean;
    accountHint: string;
    defaultModel: string;
    models: Array<{ id: string; label: string }>;
    installCmd: string;
    supportsDeviceCode: boolean;
}

export interface DeviceAuthStartResult {
    success: boolean;
    provider: AICliProvider;
    verificationUrl?: string;
    userCode?: string;
    rawOutput?: string;
    message?: string;
    error?: string;
}

const CLI_META: Record<AICliProvider, {
    bin: string;
    platformId: string;
    label: string;
    subtitle: string;
    defaultModel: string;
    models: Array<{ id: string; label: string }>;
    installCmd: string;
    supportsDeviceCode: boolean;
}> = {
    codex: {
        bin: 'codex',
        platformId: 'cli_codex',
        label: 'ChatGPT / Codex (OpenAI)',
        subtitle: 'Đăng nhập 1 chạm tài khoản ChatGPT Plus / Pro · Không bị Cloudflare',
        defaultModel: 'auto',
        models: [
            { id: 'auto', label: 'Mặc định theo tài khoản ChatGPT / Codex' },
            { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' },
            { id: 'gpt-5.2-codex', label: 'GPT-5.2 Codex' },
        ],
        installCmd: 'npm i -g @openai/codex',
        supportsDeviceCode: true,
    },
    claude: {
        bin: 'claude',
        platformId: 'cli_claude',
        label: 'Claude Code CLI (Anthropic)',
        subtitle: 'Dùng gói Claude Pro / Max chính chủ · Không bị Cloudflare',
        defaultModel: 'auto',
        models: [
            { id: 'auto', label: 'Mặc định theo tài khoản Claude' },
            { id: 'sonnet', label: 'Claude Sonnet (Cân bằng)' },
            { id: 'haiku', label: 'Claude Haiku (Siêu nhanh)' },
            { id: 'opus', label: 'Claude Opus (Chuyên sâu)' },
        ],
        installCmd: 'npm i -g @anthropic-ai/claude-code',
        supportsDeviceCode: false,
    },
    gemini: {
        bin: 'gemini',
        platformId: 'cli_gemini',
        label: 'Gemini CLI (Google)',
        subtitle: 'Đăng nhập tài khoản Google miễn phí · Không bị Cloudflare',
        defaultModel: 'auto',
        models: [
            { id: 'auto', label: 'Mặc định theo tài khoản Gemini' },
            { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
            { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
        ],
        installCmd: 'npm i -g @google/gemini-cli',
        supportsDeviceCode: false,
    },
};

export function cliProviderFromPlatform(platform?: string | null): AICliProvider | null {
    if (platform === 'cli_codex') return 'codex';
    if (platform === 'cli_claude') return 'claude';
    if (platform === 'cli_gemini') return 'gemini';
    return null;
}

/** Build an augmented PATH so packaged Electron apps on macOS/Windows still find nvm/homebrew/npm-global CLIs. */
function buildAugmentedPath(): string {
    const sep = process.platform === 'win32' ? ';' : ':';
    const home = os.homedir();
    const extras: string[] = [];

    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        extras.push(
            path.join(appData, 'npm'),
            path.join(home, '.local', 'bin'),
            'C:\\Program Files\\nodejs',
        );
    } else {
        extras.push(
            '/opt/homebrew/bin',
            '/usr/local/bin',
            path.join(home, '.npm-global', 'bin'),
            path.join(home, '.local', 'bin'),
            path.join(home, '.volta', 'bin'),
            path.join(home, '.asdf', 'shims'),
        );
        // Include installed nvm node versions (newest first)
        try {
            const nvmDir = path.join(home, '.nvm', 'versions', 'node');
            if (fs.existsSync(nvmDir)) {
                const versions = fs.readdirSync(nvmDir).sort().reverse();
                for (const v of versions.slice(0, 6)) {
                    extras.push(path.join(nvmDir, v, 'bin'));
                }
            }
        } catch {}
    }

    const current = (process.env.PATH || '').split(sep).filter(Boolean);
    return Array.from(new Set([...current, ...extras])).join(sep);
}

function resolveBinary(bin: string): string {
    const pathEnv = buildAugmentedPath();
    const sep = process.platform === 'win32' ? ';' : ':';
    const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.bat', ''] : [''];

    for (const dir of pathEnv.split(sep)) {
        if (!dir) continue;
        for (const ext of exts) {
            const candidate = path.join(dir, `${bin}${ext}`);
            try {
                if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
                    return candidate;
                }
            } catch {}
        }
    }
    return '';
}

function detectCliLogin(provider: AICliProvider, _binaryPath: string): { loggedIn: boolean; accountHint: string } {
    const home = os.homedir();
    try {
        if (provider === 'codex') {
            const authPath = path.join(home, '.codex', 'auth.json');
            if (fs.existsSync(authPath)) {
                try {
                    const raw = JSON.parse(fs.readFileSync(authPath, 'utf8'));
                    const hasToken = !!(raw?.tokens?.access_token || raw?.tokens?.refresh_token || raw?.OPENAI_API_KEY || raw?.access_token);
                    if (hasToken) {
                        const mode = raw?.auth_mode || (raw?.OPENAI_API_KEY ? 'API Key' : 'ChatGPT / Codex');
                        return { loggedIn: true, accountHint: `Đã xác thực (${mode})` };
                    }
                } catch {}
            }
            return { loggedIn: false, accountHint: '' };
        }

        if (provider === 'claude') {
            const credPath = path.join(home, '.claude', '.credentials.json');
            if (fs.existsSync(credPath)) {
                try {
                    const raw = JSON.parse(fs.readFileSync(credPath, 'utf8'));
                    if (raw?.claudeAiOauth?.accessToken || raw?.accessToken || raw?.oauthToken || Object.keys(raw || {}).length > 0) {
                        return { loggedIn: true, accountHint: 'Đã xác thực Claude Account' };
                    }
                } catch {
                    return { loggedIn: true, accountHint: 'Đã xác thực Claude Account' };
                }
            }
            return { loggedIn: false, accountHint: '' };
        }

        if (provider === 'gemini') {
            const oauthPath = path.join(home, '.gemini', 'oauth_creds.json');
            if (fs.existsSync(oauthPath)) {
                try {
                    const raw = JSON.parse(fs.readFileSync(oauthPath, 'utf8'));
                    if (raw?.access_token || raw?.refresh_token) {
                        return { loggedIn: true, accountHint: 'Đã xác thực Google Gemini' };
                    }
                } catch {
                    return { loggedIn: true, accountHint: 'Đã xác thực Google Gemini' };
                }
            }
            return { loggedIn: false, accountHint: '' };
        }
    } catch {}
    return { loggedIn: false, accountHint: '' };
}

function ensureGeminiOAuthSettings(): void {
    try {
        const geminiDir = path.join(os.homedir(), '.gemini');
        if (!fs.existsSync(geminiDir)) fs.mkdirSync(geminiDir, { recursive: true });
        const settingsPath = path.join(geminiDir, 'settings.json');
        let settings: any = {};
        if (fs.existsSync(settingsPath)) {
            try {
                settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) || {};
            } catch {
                settings = {};
            }
        }
        if (!settings.security || typeof settings.security !== 'object') settings.security = {};
        if (!settings.security.auth || typeof settings.security.auth !== 'object') settings.security.auth = {};
        if (settings.security.auth.selectedType !== 'oauth-personal') {
            settings.security.auth.selectedType = 'oauth-personal';
            fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
        }
    } catch {}
}

function openExternalSafe(url: string): void {
    try {
        const { shell } = require('electron');
        if (shell && typeof shell.openExternal === 'function') {
            void shell.openExternal(url);
        }
    } catch {}
}

function formatPromptFromMessages(messages: AIProviderMessage[]): string {
    const sys = messages
        .filter((m) => m.role === 'system' && m.content?.trim())
        .map((m) => m.content.trim())
        .join('\n\n');
    const turns = messages
        .filter((m) => m.role !== 'system' && m.content?.trim())
        .map((m) => {
            const speaker = m.role === 'assistant' || m.role === 'model' ? 'Trợ lý' : 'Người dùng';
            return `${speaker}: ${m.content.trim()}`;
        })
        .join('\n\n');

    if (sys && turns) {
        return `[HƯỚNG DẪN HỆ THỐNG]\n${sys}\n\n[NỘI DUNG HỘI THOẠI]\n${turns}\n\nHãy trả lời trực tiếp, súc tích, đúng trọng tâm bằng tiếng Việt (không cần giải thích thừa).`;
    }
    return turns || sys || 'Xin chào';
}

class AICliService {
    private static instance: AICliService;
    private activeAuthProcs = new Map<AICliProvider, ChildProcess>();
    private activeCodexOAuthServer: http.Server | null = null;
    private activeCodexOAuthTimer: ReturnType<typeof setTimeout> | null = null;
    /** Serialize CLI calls per provider so concurrent calls never collide on single-use OAuth refresh token rotation. */
    private providerQueues = new Map<AICliProvider, Promise<void>>();
    /** Non-blocking cached login status for Claude on macOS Keychain (updated via async spawn, never execFileSync). */
    private claudeKeychainLoggedIn: boolean | null = null;
    private claudeCheckInFlight = false;

    public static getInstance(): AICliService {
        if (!AICliService.instance) {
            AICliService.instance = new AICliService();
        }
        return AICliService.instance;
    }

    private refreshClaudeStatusAsync(binaryPath: string): void {
        if (!binaryPath || this.claudeCheckInFlight) return;
        this.claudeCheckInFlight = true;
        try {
            const p = spawn(binaryPath, ['auth', 'status'], {
                env: { ...process.env, PATH: buildAugmentedPath(), NO_COLOR: '1' },
                cwd: os.tmpdir(),
                stdio: ['ignore', 'pipe', 'ignore'],
            });
            let out = '';
            p.stdout?.on('data', (d) => { out += d.toString('utf8'); });
            const timer = setTimeout(() => { try { p.kill(); } catch {} }, 4000);
            timer.unref?.();
            p.on('close', () => {
                clearTimeout(timer);
                this.claudeCheckInFlight = false;
                const loggedIn = /"loggedIn"\s*:\s*true/i.test(out);
                const prev = this.claudeKeychainLoggedIn;
                this.claudeKeychainLoggedIn = loggedIn;
                if (prev !== loggedIn && loggedIn) {
                    EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'claude', status: 'connected' });
                }
            });
            p.on('error', () => {
                clearTimeout(timer);
                this.claudeCheckInFlight = false;
            });
        } catch {
            this.claudeCheckInFlight = false;
        }
    }

    public listCliStatuses(): AICliStatus[] {
        return (['codex', 'claude', 'gemini'] as AICliProvider[]).map((provider) => {
            const meta = CLI_META[provider];
            const binaryPath = resolveBinary(meta.bin);
            // ChatGPT / Codex has built-in native OAuth PKCE + HTTPS client inside Electron (works on Windows/Mac without Node.js/npm!)
            const installed = provider === 'codex' ? true : !!binaryPath;
            let auth = installed ? detectCliLogin(provider, binaryPath) : { loggedIn: false, accountHint: '' };
            if (provider === 'claude' && installed && !auth.loggedIn) {
                if (this.claudeKeychainLoggedIn === null) {
                    this.refreshClaudeStatusAsync(binaryPath);
                } else if (this.claudeKeychainLoggedIn) {
                    auth = { loggedIn: true, accountHint: 'Đã xác thực Claude Account' };
                }
            }
            return {
                provider,
                platformId: meta.platformId,
                label: meta.label,
                subtitle: meta.subtitle,
                installed,
                binaryPath: binaryPath || (provider === 'codex' ? 'native-oauth' : ''),
                loggedIn: auth.loggedIn,
                accountHint: auth.accountHint,
                defaultModel: meta.defaultModel,
                models: meta.models,
                installCmd: meta.installCmd,
                supportsDeviceCode: meta.supportsDeviceCode,
            };
        });
    }

    /** Clear saved CLI auth credentials cleanly without blocking the main thread. */
    public logout(provider: AICliProvider): { success: boolean; message: string } {
        if (provider === 'codex') {
            this.stopNativeCodexOAuthServer();
        }
        try {
            this.activeAuthProcs.get(provider)?.kill();
        } catch {}
        this.activeAuthProcs.delete(provider);

        const home = os.homedir();
        try {
            if (provider === 'codex') {
                const authPath = path.join(home, '.codex', 'auth.json');
                if (fs.existsSync(authPath)) fs.unlinkSync(authPath);
            } else if (provider === 'claude') {
                this.claudeKeychainLoggedIn = false;
                const credPath = path.join(home, '.claude', '.credentials.json');
                if (fs.existsSync(credPath)) fs.unlinkSync(credPath);
                const binaryPath = resolveBinary('claude');
                if (binaryPath) {
                    try {
                        const p = spawn(binaryPath, ['auth', 'logout'], {
                            env: { ...process.env, PATH: buildAugmentedPath() },
                            stdio: 'ignore',
                            detached: true,
                        });
                        p.unref();
                    } catch {}
                }
            } else if (provider === 'gemini') {
                const oauthPath = path.join(home, '.gemini', 'oauth_creds.json');
                if (fs.existsSync(oauthPath)) fs.unlinkSync(oauthPath);
            }
            EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'logged_out' });
            return { success: true, message: `Đã đăng xuất ${CLI_META[provider].label}.` };
        } catch (err: any) {
            return { success: false, message: err?.message || 'Không thể đăng xuất.' };
        }
    }

    private stopNativeCodexOAuthServer(): void {
        if (this.activeCodexOAuthTimer) {
            clearTimeout(this.activeCodexOAuthTimer);
            this.activeCodexOAuthTimer = null;
        }
        if (this.activeCodexOAuthServer) {
            try { this.activeCodexOAuthServer.close(); } catch {}
            this.activeCodexOAuthServer = null;
        }
    }

    /**
     * Built-in 1-click ChatGPT / OpenAI OAuth PKCE sign-in using Electron's embedded Node runtime.
     * Works on EVERY Windows & macOS employee computer with ZERO Node.js/npm or external CLI installation!
     */
    private async startNativeCodexOAuth(): Promise<DeviceAuthStartResult> {
        this.stopNativeCodexOAuthServer();
        const codeVerifier = base64Url(crypto.randomBytes(32));
        const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
        const state = base64Url(crypto.randomBytes(16));

        const params = new URLSearchParams({
            response_type: 'code',
            client_id: OPENAI_CODEX_CLIENT_ID,
            redirect_uri: OPENAI_CODEX_REDIRECT_URI,
            scope: 'openid profile email offline_access',
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            state,
            id_token_add_organizations: 'true',
            codex_cli_simplified_flow: 'true',
            originator: 'codex_cli_rs',
        });
        const authUrl = `${OPENAI_CODEX_AUTH_URL}?${params.toString()}`;

        return await new Promise<DeviceAuthStartResult>((resolve) => {
            const server = http.createServer(async (req, res) => {
                try {
                    const reqUrl = new URL(req.url || '/', 'http://localhost:1455');
                    if (reqUrl.pathname === '/' || reqUrl.pathname === '/favicon.ico') {
                        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(renderCodexCallbackHtml(true, 'Đang chờ xác thực ChatGPT', 'Hãy hoàn tất đăng nhập trên tab OpenAI để Zago Care tự động kết nối.'));
                        return;
                    }
                    if (reqUrl.pathname !== '/auth/callback') {
                        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                        res.end('Not Found');
                        return;
                    }
                    const errParam = reqUrl.searchParams.get('error');
                    if (errParam) {
                        const errDesc = reqUrl.searchParams.get('error_description') || errParam;
                        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(renderCodexCallbackHtml(false, 'Đăng nhập chưa hoàn tất', `OpenAI trả về lỗi: ${errDesc}`));
                        EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'error', error: errDesc });
                        this.stopNativeCodexOAuthServer();
                        return;
                    }
                    const code = reqUrl.searchParams.get('code') || '';
                    const returnedState = reqUrl.searchParams.get('state') || '';
                    if (!code || (returnedState && returnedState !== state)) {
                        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(renderCodexCallbackHtml(false, 'Mã xác thực không hợp lệ', 'Vui lòng bấm "Đăng nhập ChatGPT" lại trong Zago Care.'));
                        EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'error', error: 'Mã xác thực OAuth không hợp lệ.' });
                        this.stopNativeCodexOAuthServer();
                        return;
                    }

                    const tokenBody = new URLSearchParams({
                        grant_type: 'authorization_code',
                        code,
                        redirect_uri: OPENAI_CODEX_REDIRECT_URI,
                        client_id: OPENAI_CODEX_CLIENT_ID,
                        code_verifier: codeVerifier,
                    });
                    const tokenRes = await fetch(OPENAI_CODEX_TOKEN_URL, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: tokenBody.toString(),
                        signal: AbortSignal.timeout(20_000),
                    });
                    const tokenJson: any = await tokenRes.json().catch(() => ({}));
                    if (!tokenRes.ok || !tokenJson?.access_token) {
                        const errMsg = tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenRes.status}`;
                        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(renderCodexCallbackHtml(false, 'Không thể lấy phiên đăng nhập', errMsg));
                        EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'error', error: errMsg });
                        this.stopNativeCodexOAuthServer();
                        return;
                    }

                    const accountId = extractChatGptAccountIdFromJwt(tokenJson.id_token || tokenJson.access_token);
                    const codexDir = path.join(os.homedir(), '.codex');
                    if (!fs.existsSync(codexDir)) fs.mkdirSync(codexDir, { recursive: true });
                    const authPayload = {
                        OPENAI_API_KEY: null,
                        auth_mode: 'chatgpt',
                        last_refresh: new Date().toISOString(),
                        tokens: {
                            id_token: tokenJson.id_token || '',
                            access_token: tokenJson.access_token,
                            refresh_token: tokenJson.refresh_token || '',
                            account_id: accountId,
                        },
                    };
                    fs.writeFileSync(path.join(codexDir, 'auth.json'), JSON.stringify(authPayload, null, 2), 'utf8');

                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end(renderCodexCallbackHtml(true, 'Đăng nhập ChatGPT thành công!', 'Zago Care đã tự động kết nối tài khoản ChatGPT của bạn. Bạn có thể đóng tab này và quay lại ứng dụng.'));
                    EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'connected' });
                    Logger.log('[AICliService] Native ChatGPT/Codex OAuth login completed cleanly (no Node.js/npm needed)');
                    this.stopNativeCodexOAuthServer();
                } catch (err: any) {
                    const msg = err?.message || 'Lỗi xác thực ChatGPT';
                    try {
                        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end(renderCodexCallbackHtml(false, 'Có lỗi xảy ra', msg));
                    } catch {}
                    EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'error', error: msg });
                    this.stopNativeCodexOAuthServer();
                }
            });

            server.on('error', (err: any) => {
                Logger.warn(`[AICliService] Native Codex OAuth port 1455 error: ${err?.message || err}`);
                this.stopNativeCodexOAuthServer();
                resolve({
                    success: false,
                    provider: 'codex',
                    error: err?.code === 'EADDRINUSE'
                        ? 'Cổng xác thực nội bộ 1455 đang bận (có thể 1 cửa sổ đăng nhập khác đang mở). Vui lòng đợi vài giây rồi bấm lại.'
                        : (err?.message || 'Không mở được cổng xác thực ChatGPT nội bộ.'),
                });
            });

            server.listen(1455, '127.0.0.1', () => {
                this.activeCodexOAuthServer = server;
                this.activeCodexOAuthTimer = setTimeout(() => {
                    this.stopNativeCodexOAuthServer();
                }, 5 * 60_000);
                (this.activeCodexOAuthTimer as any).unref?.();
                EventBroadcaster.emit('ai:cliAuthUpdated', { provider: 'codex', status: 'waiting' });
                openExternalSafe(authUrl);
                resolve({
                    success: true,
                    provider: 'codex',
                    verificationUrl: authUrl,
                    message: 'Đã mở trình duyệt thật để đăng nhập ChatGPT — hoàn tất trên trình duyệt để tự động kết nối (không cần cài Node.js)!',
                });
            });
        });
    }

    /** Auto-install official CLI if missing, then launch 1-click real-browser account OAuth (zero WebView). */
    public async installAndBrowserLogin(provider: AICliProvider): Promise<DeviceAuthStartResult> {
        // Built-in pure-Node OAuth PKCE for ChatGPT / Codex — works on EVERY Windows & Mac PC without Node.js/npm!
        if (provider === 'codex') {
            return await this.startNativeCodexOAuth();
        }

        const meta = CLI_META[provider];
        let binaryPath = resolveBinary(meta.bin);

        if (!binaryPath) {
            const npmBin = resolveBinary('npm');
            if (!npmBin) {
                return {
                    success: false,
                    provider,
                    error: `Máy nhân sự chưa cài sẵn ${meta.label}. Bạn hãy bấm "Đăng nhập ChatGPT" (tích hợp sẵn, không cần cài gì) hoặc "Đăng nhập 1 chạm Google / Email (OpenRouter)" để dùng ngay GPT, Gemini & Claude miễn phí!`,
                };
            }
            const pkg = provider === 'claude'
                ? '@anthropic-ai/claude-code'
                : '@google/gemini-cli';

            EventBroadcaster.emit('ai:cliAuthUpdated', {
                provider,
                status: 'installing',
                message: `Đang tự động cài đặt công cụ đăng nhập ${meta.label} (${pkg})... (khoảng 15–30 giây)`,
            });
            Logger.log(`[AICliService] Auto-installing ${pkg} via ${npmBin}...`);

            const installResult = await new Promise<{ ok: boolean; err?: string }>((resolve) => {
                const env = { ...process.env, PATH: buildAugmentedPath(), NO_COLOR: '1' };
                const child = spawn(npmBin, ['install', '-g', pkg, '--no-audit', '--no-fund'], {
                    env,
                    cwd: os.tmpdir(),
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                let errOut = '';
                child.stderr?.on('data', (d) => { errOut += d.toString('utf8'); });
                const timer = setTimeout(() => {
                    try { child.kill(); } catch {}
                    resolve({ ok: false, err: 'Quá thời gian cài đặt tự động (>120s).' });
                }, 120_000);
                child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, err: e.message }); });
                child.on('close', (code) => {
                    clearTimeout(timer);
                    resolve(code === 0 ? { ok: true } : { ok: false, err: errOut.slice(-300) || `npm exit ${code}` });
                });
            });

            if (!installResult.ok) {
                EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'error', error: installResult.err });
                return {
                    success: false,
                    provider,
                    error: `Không thể tự cài ${pkg}: ${installResult.err}. Hãy thử chạy "${meta.installCmd}" hoặc dùng nút "Đăng nhập Google / Email (OpenRouter)".`,
                };
            }

            binaryPath = resolveBinary(meta.bin);
            if (!binaryPath) {
                return {
                    success: false,
                    provider,
                    error: `Đã cài ${pkg} nhưng chưa tìm thấy đường dẫn lệnh "${meta.bin}". Hãy khởi động lại Zago Care rồi bấm lại.`,
                };
            }
        }

        return await this.startBrowserLogin(provider);
    }

    /** 1-Click official browser OAuth login (ChatGPT / Claude / Google Gemini) — opens real browser, zero WebView, zero API Key! */
    public async startBrowserLogin(provider: AICliProvider): Promise<DeviceAuthStartResult> {
        if (provider === 'codex') {
            return await this.startNativeCodexOAuth();
        }
        const meta = CLI_META[provider];
        const binaryPath = resolveBinary(meta.bin);
        if (!binaryPath) {
            return {
                success: false,
                provider,
                error: `${meta.label} chưa được cài trên máy. Hãy bấm lại để Zago Care tự cài công cụ đăng nhập.`,
            };
        }

        // Stop any previous pending auth process for this provider (do NOT delete working credentials upfront!)
        try {
            this.activeAuthProcs.get(provider)?.kill();
        } catch {}
        this.activeAuthProcs.delete(provider);

        if (provider === 'gemini') {
            ensureGeminiOAuthSettings();
        }

        const env: NodeJS.ProcessEnv = {
            ...process.env,
            PATH: buildAugmentedPath(),
            NO_COLOR: '1',
            FORCE_COLOR: '0',
            ...(provider === 'gemini'
                ? {
                    GEMINI_CLI_TRUST_WORKSPACE: 'true',
                    GOOGLE_GENAI_USE_GCA: 'true',
                }
                : {}),
        };
        // Remove NO_BROWSER if inherited from environment so real browser opens cleanly
        delete env.NO_BROWSER;

        const args = provider === 'claude'
            ? ['auth', 'login', '--claudeai']
            : ['--skip-trust', '-p', 'ok'];

        // Record credential mtime before login so we can detect fresh login immediately even before CLI exits
        const home = os.homedir();
        const credFiles = provider === 'claude'
            ? [path.join(home, '.claude', '.credentials.json'), path.join(home, '.claude.json')]
            : [path.join(home, '.gemini', 'oauth_creds.json')];
        const initialMtimes = new Map<string, number>();
        for (const f of credFiles) {
            try {
                if (fs.existsSync(f)) initialMtimes.set(f, fs.statSync(f).mtimeMs);
            } catch {}
        }

        return await new Promise<DeviceAuthStartResult>((resolve) => {
            let settled = false;
            let completed = false;
            let openedUrl = '';
            let answeredGeminiConfirm = false;
            let buffer = '';

            const finish = (res: DeviceAuthStartResult) => {
                if (settled) return;
                settled = true;
                resolve(res);
            };

            const child = spawn(binaryPath, args, {
                env,
                cwd: os.tmpdir(),
                stdio: ['pipe', 'pipe', 'pipe'],
            });
            this.activeAuthProcs.set(provider, child);
            EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'waiting' });

            // Poll credential file every 1.5s so the UI switches to Connected immediately when OAuth callback saves tokens
            const pollTimer = setInterval(() => {
                if (completed) {
                    clearInterval(pollTimer);
                    return;
                }
                const changed = credFiles.some((f) => {
                    try {
                        if (!fs.existsSync(f)) return false;
                        const prev = initialMtimes.get(f) || 0;
                        return fs.statSync(f).mtimeMs > prev;
                    } catch {
                        return false;
                    }
                });
                if (changed) {
                    const auth = detectCliLogin(provider, binaryPath);
                    if (auth.loggedIn) {
                        completed = true;
                        clearInterval(pollTimer);
                        EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'connected' });
                        finish({
                            success: true,
                            provider,
                            verificationUrl: openedUrl || undefined,
                            message: `Đăng nhập ${meta.label} thành công!`,
                        });
                    }
                }
            }, 1500);
            pollTimer.unref?.();

            const onChunk = (chunk: Buffer) => {
                const text = chunk.toString('utf8');
                buffer += text;
                const clean = buffer.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');

                // Auto-confirm Gemini CLI's "Opening authentication page in your browser. Do you want to continue? [Y/n]:"
                if (provider === 'gemini' && !answeredGeminiConfirm && /continue\?\s*\[Y\/n\]/i.test(clean)) {
                    answeredGeminiConfirm = true;
                    try {
                        child.stdin?.write('y\n');
                    } catch {}
                }

                // Extract ONLY real external https:// OAuth authorize URLs (NEVER match http://localhost:1455 callback server!)
                const urls = clean.match(/https:\/\/[^\s"'<>]+/gi) || [];
                const oauthUrl = urls.find((u) =>
                    !/(localhost|127\.0\.0\.1)/i.test(u)
                    && /(auth\.openai\.com|accounts\.google\.com|claude\.ai\/oauth|\/oauth\/|\/authorize\?)/i.test(u),
                );
                if (oauthUrl) {
                    const normalized = oauthUrl.replace(/[.,;)]+$/, '');
                    if (!openedUrl) {
                        openedUrl = normalized;
                    }
                    if (!settled) {
                        finish({
                            success: true,
                            provider,
                            verificationUrl: normalized,
                            message: `Đã mở trình duyệt đăng nhập ${meta.label}. Sau khi xác nhận, Zago Care sẽ tự động kết nối ngay!`,
                        });
                    }
                }
            };

            child.stdout?.on('data', onChunk);
            child.stderr?.on('data', onChunk);
            child.on('error', (err) => {
                clearInterval(pollTimer);
                this.activeAuthProcs.delete(provider);
                EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'error', error: err.message });
                finish({ success: false, provider, error: err.message });
            });
            child.on('close', (code) => {
                clearInterval(pollTimer);
                this.activeAuthProcs.delete(provider);
                if (completed) return;
                const auth = detectCliLogin(provider, binaryPath);
                if (code === 0 || auth.loggedIn) {
                    completed = true;
                    if (provider === 'claude') this.claudeKeychainLoggedIn = true;
                    EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'connected' });
                    finish({ success: true, provider, message: `Đăng nhập ${meta.label} thành công!` });
                } else {
                    const clean = buffer.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
                    const shortErr = clean.split('\n').filter(Boolean).slice(-3).join(' · ').slice(0, 260);
                    EventBroadcaster.emit('ai:cliAuthUpdated', { provider, status: 'error', error: shortErr || 'Đăng nhập chưa hoàn tất.' });
                    finish({ success: false, provider, error: shortErr || `Đăng nhập ${meta.label} chưa hoàn tất.` });
                }
            });

            // Auto-kill after 5 minutes if user abandons browser tab
            const bgTimeout = setTimeout(() => {
                clearInterval(pollTimer);
                try { child.kill(); } catch {}
                this.activeAuthProcs.delete(provider);
            }, 5 * 60_000);
            bgTimeout.unref?.();

            // Resolve quickly after 3s so UI shows "waiting in browser" smoothly when CLI opens browser silently
            setTimeout(() => {
                finish({
                    success: true,
                    provider,
                    verificationUrl: openedUrl || undefined,
                    message: `Đã mở trình duyệt đăng nhập ${meta.label}. Hoàn tất trên trình duyệt để tự động kích hoạt!`,
                });
            }, 3000);
        });
    }

    /** Start official device-code login (Codex CLI) or browser login (Claude/Gemini CLI) with zero Cloudflare popup. */
    public async startDeviceAuth(provider: AICliProvider): Promise<DeviceAuthStartResult> {
        const meta = CLI_META[provider];
        const binaryPath = resolveBinary(meta.bin);
        if (!binaryPath) {
            return {
                success: false,
                provider,
                error: `${meta.label} chưa được cài trên máy. Hãy chạy lệnh: ${meta.installCmd}`,
            };
        }

        // Kill any previous lingering auth process for this provider
        try {
            this.activeAuthProcs.get(provider)?.kill();
        } catch {}
        this.activeAuthProcs.delete(provider);

        const env = { ...process.env, PATH: buildAugmentedPath(), NO_COLOR: '1', FORCE_COLOR: '0' };

        if (provider === 'codex') {
            return await new Promise<DeviceAuthStartResult>((resolve) => {
                let settled = false;
                let buffer = '';
                const finish = (res: DeviceAuthStartResult) => {
                    if (settled) return;
                    settled = true;
                    resolve(res);
                };

                const child = spawn(binaryPath, ['login', '--device-auth'], {
                    env,
                    cwd: os.tmpdir(),
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                this.activeAuthProcs.set(provider, child);

                const parseAndResolve = () => {
                    const clean = buffer.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');
                    const urlMatch = clean.match(/https?:\/\/[^\s"'<>]+/i);
                    // Matches codes like ABCD-1234 or ABCD-EFGH
                    const codeMatch = clean.match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/);
                    if (urlMatch && codeMatch) {
                        const verificationUrl = urlMatch[0].replace(/[.,;)]+$/, '');
                        const userCode = codeMatch[1];
                        try {
                            const { shell } = require('electron');
                            void shell.openExternal(verificationUrl);
                        } catch {}
                        finish({
                            success: true,
                            provider,
                            verificationUrl,
                            userCode,
                            rawOutput: clean.trim(),
                            message: `Đã mở trang xác thực và tạo mã thiết bị: ${userCode}. Hãy nhập mã trên trình duyệt rồi bấm "Kiểm tra & Kích hoạt".`,
                        });
                    }
                };

                child.stdout?.on('data', (chunk) => {
                    buffer += chunk.toString('utf8');
                    parseAndResolve();
                });
                child.stderr?.on('data', (chunk) => {
                    buffer += chunk.toString('utf8');
                    parseAndResolve();
                });
                child.on('error', (err) => {
                    this.activeAuthProcs.delete(provider);
                    finish({ success: false, provider, error: err.message });
                });
                child.on('close', () => {
                    this.activeAuthProcs.delete(provider);
                    const clean = buffer.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
                    const auth = detectCliLogin('codex', binaryPath);
                    if (auth.loggedIn) {
                        finish({ success: true, provider, message: 'Codex CLI đã đăng nhập thành công!' });
                    } else {
                        finish({
                            success: false,
                            provider,
                            rawOutput: clean,
                            error: clean || 'Không lấy được mã đăng nhập Codex CLI.',
                        });
                    }
                });

                // Keep waiting up to 5 minutes in background after returning code to UI
                const bgTimeout = setTimeout(() => {
                    try { child.kill(); } catch {}
                    this.activeAuthProcs.delete(provider);
                }, 5 * 60_000);
                bgTimeout.unref?.();

                setTimeout(() => {
                    const clean = buffer.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
                    const urlMatch = clean.match(/https?:\/\/[^\s"'<>]+/i);
                    const codeMatch = clean.match(/\b([A-Z0-9]{4,5}-[A-Z0-9]{4,5})\b/);
                    if (urlMatch || codeMatch) {
                        if (urlMatch) {
                            try {
                                const { shell } = require('electron');
                                void shell.openExternal(urlMatch[0]);
                            } catch {}
                        }
                        finish({
                            success: true,
                            provider,
                            verificationUrl: urlMatch?.[0],
                            userCode: codeMatch?.[1],
                            rawOutput: clean,
                            message: codeMatch
                                ? `Mã thiết bị Codex: ${codeMatch[1]}`
                                : 'Đã khởi tạo đăng nhập Codex CLI — hoàn tất trên trình duyệt rồi bấm "Kiểm tra & Kích hoạt".',
                        });
                    } else {
                        finish({
                            success: false,
                            provider,
                            rawOutput: clean,
                            error: clean || 'Hết thời gian chờ mã thiết bị từ Codex CLI. Hãy thử lại hoặc chạy `codex login --device-auth` trong Terminal.',
                        });
                    }
                }, 7000);
            });
        }

        // For Claude / Gemini CLI: launch official login command (opens default browser cleanly)
        const args = provider === 'claude' ? ['login'] : [];
        try {
            const child = spawn(binaryPath, args, {
                env,
                cwd: os.tmpdir(),
                detached: true,
                stdio: 'ignore',
            });
            child.unref();
            return {
                success: true,
                provider,
                message: `Đã khởi chạy đăng nhập ${meta.label}. Sau khi xác nhận trên trình duyệt, bấm "Kiểm tra & Kích hoạt".`,
            };
        } catch (err: any) {
            return { success: false, provider, error: err?.message || `Không thể mở ${meta.label}` };
        }
    }

    /** Execute a completion through the user's installed official AI CLI (Codex / Claude / Gemini). */
    public async completeViaCli(
        provider: AICliProvider,
        model: string,
        messages: AIProviderMessage[],
    ): Promise<AICompletionResponse> {
        const prev = this.providerQueues.get(provider) || Promise.resolve();
        let release!: () => void;
        const nextLock = new Promise<void>((r) => { release = r; });
        this.providerQueues.set(provider, prev.then(() => nextLock, () => nextLock));
        await prev;
        try {
            return await this.runCliOnce(provider, model, messages);
        } finally {
            release();
        }
    }

    /**
     * Direct pure-HTTPS ChatGPT / Codex completion using ~/.codex/auth.json OAuth tokens
     * with automatic refresh_token rotation — ZERO external Node.js/npm or codex CLI binary needed!
     */
    private async completeViaNativeCodexHttp(
        model: string,
        messages: AIProviderMessage[],
    ): Promise<AICompletionResponse> {
        const authPath = path.join(os.homedir(), '.codex', 'auth.json');
        if (!fs.existsSync(authPath)) {
            const err: any = new Error('Chưa đăng nhập tài khoản ChatGPT. Hãy vào "Tài khoản AI" và bấm "Đăng nhập ChatGPT".');
            err.code = 'AI_AUTH_EXPIRED';
            throw err;
        }

        let authData: any = {};
        try {
            authData = JSON.parse(fs.readFileSync(authPath, 'utf8')) || {};
        } catch {
            const err: any = new Error('Phiên đăng nhập ChatGPT bị lỗi định dạng. Vui lòng bấm "Đăng nhập lại".');
            err.code = 'AI_AUTH_EXPIRED';
            throw err;
        }

        const refreshTokens = async (): Promise<boolean> => {
            const rt = String(authData?.tokens?.refresh_token || '').trim();
            if (!rt) return false;
            try {
                const body = new URLSearchParams({
                    grant_type: 'refresh_token',
                    refresh_token: rt,
                    client_id: OPENAI_CODEX_CLIENT_ID,
                });
                const res = await fetch(OPENAI_CODEX_TOKEN_URL, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: body.toString(),
                    signal: AbortSignal.timeout(20_000),
                });
                const json: any = await res.json().catch(() => ({}));
                if (!res.ok || !json?.access_token) return false;
                authData.tokens = {
                    ...(authData.tokens || {}),
                    access_token: json.access_token,
                    refresh_token: json.refresh_token || rt,
                    id_token: json.id_token || authData.tokens?.id_token || '',
                    account_id:
                        extractChatGptAccountIdFromJwt(json.id_token || json.access_token)
                        || authData.tokens?.account_id
                        || '',
                };
                authData.last_refresh = new Date().toISOString();
                fs.writeFileSync(authPath, JSON.stringify(authData, null, 2), 'utf8');
                return true;
            } catch {
                return false;
            }
        };

        let accessToken = String(authData?.tokens?.access_token || authData?.access_token || '').trim();
        if (!accessToken) {
            const refreshed = await refreshTokens();
            accessToken = String(authData?.tokens?.access_token || '').trim();
            if (!refreshed || !accessToken) {
                const err: any = new Error('Phiên đăng nhập ChatGPT đã hết hạn. Vui lòng bấm "Đăng nhập lại".');
                err.code = 'AI_AUTH_EXPIRED';
                throw err;
            }
        }

        const systemPrompt = messages
            .filter((m) => m.role === 'system' && m.content?.trim())
            .map((m) => m.content.trim())
            .join('\n\n') || 'Bạn là trợ lý AI chuyên nghiệp của Zago Care. Trả lời trực tiếp, súc tích, đúng trọng tâm bằng tiếng Việt.';
        const inputItems = messages
            .filter((m) => m.role !== 'system' && m.content?.trim())
            .map((m) => ({
                role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
                content: [{ type: m.role === 'assistant' || m.role === 'model' ? 'output_text' : 'input_text', text: m.content.trim() }],
            }));
        if (inputItems.length === 0) {
            inputItems.push({ role: 'user', content: [{ type: 'input_text', text: 'Xin chào' }] });
        }

        const accountId = String(authData?.tokens?.account_id || extractChatGptAccountIdFromJwt(authData?.tokens?.id_token || accessToken) || '').trim();
        const availableModels = await discoverCodexModels(accessToken, accountId);
        const resolvedModel = model && model !== 'auto'
            ? model.trim()
            : (availableModels[0] || CODEX_FALLBACK_MODELS[0]);

        const clientVer = getCodexClientVersion();
        const doRequest = async (token: string, reqModel: string) => {
            const curAccountId = String(authData?.tokens?.account_id || extractChatGptAccountIdFromJwt(authData?.tokens?.id_token || token) || '').trim();
            const headers: Record<string, string> = {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                Accept: 'text/event-stream',
                'OpenAI-Beta': 'responses=experimental',
                originator: 'codex_cli_rs',
                'User-Agent': `codex_cli_rs/${clientVer}`,
            };
            if (curAccountId) headers['chatgpt-account-id'] = curAccountId;

            return await fetch(OPENAI_CODEX_RESPONSES_URL, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    model: reqModel,
                    instructions: systemPrompt,
                    input: inputItems,
                    store: false,
                    stream: true,
                }),
                signal: AbortSignal.timeout(45_000),
            });
        };

        let activeModel = resolvedModel;
        let resp = await doRequest(accessToken, activeModel);
        if (resp.status === 401) {
            const ok = await refreshTokens();
            if (ok) {
                accessToken = String(authData?.tokens?.access_token || '').trim();
                resp = await doRequest(accessToken, activeModel);
            }
        }
        // Dynamically re-discover models if the chosen slug is unsupported / retired on this ChatGPT account
        if (resp.status === 400 || resp.status === 404) {
            const refreshedModels = await discoverCodexModels(accessToken, accountId, true);
            const candidates = refreshedModels.filter((s) => s !== activeModel).slice(0, 2);
            for (const candidate of candidates) {
                Logger.warn(`[AICliService] ChatGPT model "${activeModel}" trả HTTP ${resp.status} — thử tự chuyển sang "${candidate}"`);
                activeModel = candidate;
                resp = await doRequest(accessToken, activeModel);
                if (resp.status !== 400 && resp.status !== 404) break;
            }
        }

        if (resp.status === 401 || resp.status === 403) {
            const err: any = new Error('Phiên đăng nhập ChatGPT đã hết hạn. Vui lòng vào "Tài khoản AI" và bấm "Đăng nhập lại" (10 giây).');
            err.code = 'AI_AUTH_EXPIRED';
            throw err;
        }
        if (resp.status === 429) {
            const err: any = new Error('ChatGPT đang tạm giới hạn tốc độ (429). Hệ thống sẽ tự chuyển sang model dự phòng nếu có.');
            err.status = 429;
            err.code = 'AI_RATE_LIMIT';
            throw err;
        }
        if (!resp.ok) {
            const errTxt = (await resp.text().catch(() => '')).slice(0, 300);
            throw new Error(`ChatGPT phản hồi lỗi HTTP ${resp.status}: ${errTxt || resp.statusText}`);
        }

        const rawSse = await resp.text();
        let textOut = '';
        let finalModel = activeModel;
        let inputTokens = 0;
        let outputTokens = 0;

        for (const line of rawSse.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payloadStr = trimmed.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') continue;
            try {
                const ev = JSON.parse(payloadStr);
                if (ev.type === 'response.output_text.delta' && typeof ev.delta === 'string') {
                    textOut += ev.delta;
                } else if (ev.type === 'response.completed' && ev.response) {
                    if (ev.response.model) finalModel = String(ev.response.model);
                    if (ev.response.usage) {
                        inputTokens = Number(ev.response.usage.input_tokens || 0);
                        outputTokens = Number(ev.response.usage.output_tokens || 0);
                    }
                    if (!textOut && Array.isArray(ev.response.output)) {
                        for (const item of ev.response.output) {
                            for (const c of item?.content || []) {
                                if (typeof c?.text === 'string') textOut += c.text;
                            }
                        }
                    }
                } else if (ev.type === 'error' || ev.type === 'response.failed') {
                    const m = ev.error?.message || ev.response?.error?.message || 'Lỗi từ máy chủ ChatGPT';
                    throw new Error(String(m));
                }
            } catch (e: any) {
                if (e?.message && !/JSON/i.test(e.message)) throw e;
            }
        }

        const finalResult = textOut.trim();
        if (!finalResult) {
            throw new Error('ChatGPT không trả về nội dung — vui lòng thử lại hoặc đăng nhập lại.');
        }
        const estIn = inputTokens || Math.max(10, Math.ceil(formatPromptFromMessages(messages).length / 4));
        const estOut = outputTokens || Math.max(8, Math.ceil(finalResult.length / 4));
        return {
            result: finalResult,
            model: finalModel,
            promptTokens: estIn,
            completionTokens: estOut,
            totalTokens: estIn + estOut,
        };
    }

    private async runCliOnce(
        provider: AICliProvider,
        model: string,
        messages: AIProviderMessage[],
    ): Promise<AICompletionResponse> {
        const meta = CLI_META[provider];
        const binaryPath = resolveBinary(meta.bin);

        // For ChatGPT / Codex: run pure-HTTPS native client directly when CLI binary is absent (all employee Windows PCs!),
        // or as instant fast-path with automatic fallback to CLI if present.
        if (provider === 'codex') {
            try {
                return await this.completeViaNativeCodexHttp(model, messages);
            } catch (nativeErr: any) {
                if (
                    !binaryPath
                    || nativeErr?.code === 'AI_AUTH_EXPIRED'
                    || nativeErr?.code === 'AI_RATE_LIMIT'
                    || nativeErr?.status === 429
                ) {
                    throw nativeErr;
                }
                Logger.warn(`[AICliService] Native Codex HTTP fallback to local CLI: ${nativeErr?.message || nativeErr}`);
            }
        }

        if (!binaryPath) {
            throw new Error(`${meta.label} chưa được cài đặt (${meta.installCmd})`);
        }

        const prompt = formatPromptFromMessages(messages);
        const env: NodeJS.ProcessEnv = {
            ...process.env,
            PATH: buildAugmentedPath(),
            NO_COLOR: '1',
            FORCE_COLOR: '0',
            ...(provider === 'gemini'
                ? {
                    GEMINI_CLI_TRUST_WORKSPACE: 'true',
                    GOOGLE_GENAI_USE_GCA: 'true',
                }
                : {}),
        };
        const cleanModel = model && model !== 'auto' ? model.trim() : '';

        let args: string[] = [];
        if (provider === 'codex') {
            // Force direct official OpenAI provider so local proxies (e.g. CC Switch custom provider) never hijack or cause 401
            args = ['exec', '-c', 'model_provider=openai', '--skip-git-repo-check', '--json', '-s', 'read-only'];
            if (cleanModel) args.push('-m', cleanModel);
            args.push('-');
        } else if (provider === 'claude') {
            args = ['-p', '--output-format', 'json'];
            if (cleanModel) args.push('--model', cleanModel);
        } else {
            args = ['--skip-trust', '-p', prompt];
            if (cleanModel) args.push('-m', cleanModel);
        }

        Logger.log(`[AICliService] Running ${provider} CLI (model=${cleanModel || 'auto'}, promptLen=${prompt.length})`);

        return await new Promise<AICompletionResponse>((resolve, reject) => {
            const child = spawn(binaryPath, args, {
                env,
                cwd: os.tmpdir(),
                stdio: ['pipe', 'pipe', 'pipe'],
            });

            let stdout = '';
            let stderr = '';
            let finished = false;

            const timer = setTimeout(() => {
                if (finished) return;
                finished = true;
                try { child.kill('SIGKILL'); } catch {}
                reject(new Error(`${meta.label} phản hồi quá lâu (>45s)`));
            }, 45_000);

            child.stdout?.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
            child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

            child.on('error', (err) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);
                reject(new Error(`Lỗi chạy ${meta.label}: ${err.message}`));
            });

            child.on('close', (code) => {
                if (finished) return;
                finished = true;
                clearTimeout(timer);

                const parsed = this.parseCliOutput(provider, stdout, stderr, cleanModel || meta.defaultModel, prompt);
                const quotaRe = /Resource has been exhausted|RESOURCE_EXHAUSTED|rate.?limit|quota|429/i;
                if (parsed.errorMessage) {
                    const isAuthErr = /refresh token|revoked|log out and sign in|unauthorized|not logged in|authentication|token.*expired|401/i.test(parsed.errorMessage);
                    const isQuotaErr = quotaRe.test(parsed.errorMessage);
                    const err: any = new Error(
                        isAuthErr
                            ? `Phiên đăng nhập ${meta.label} đã hết hạn. Vui lòng vào "Kết nối AI" và bấm "Đăng nhập lại" (10 giây).`
                            : `${meta.label} lỗi: ${parsed.errorMessage.slice(0, 350)}`,
                    );
                    if (isAuthErr) err.code = 'AI_AUTH_EXPIRED';
                    if (isQuotaErr) {
                        err.status = 429;
                        err.code = 'AI_RATE_LIMIT';
                    }
                    reject(err);
                    return;
                }
                if (code !== 0 && !parsed.result) {
                    const errDetail = (stderr || stdout || `Exit code ${code}`).replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim().slice(0, 400);
                    const isUnsupportedErr = /This client is no longer supported|client.*no longer supported|please update.*gemini/i.test(errDetail);
                    const isAuthErr = /refresh token|revoked|log out and sign in|unauthorized|not logged in|authentication|401/i.test(errDetail);
                    const isQuotaErr = quotaRe.test(errDetail);
                    const err: any = new Error(
                        isUnsupportedErr
                            ? `${meta.label} đã lỗi thời (cần cập nhật CLI) — tự động tạm nghỉ và chuyển model dự phòng.`
                            : isAuthErr
                            ? `Phiên đăng nhập ${meta.label} đã hết hạn. Vui lòng vào "Kết nối AI" và bấm "Đăng nhập lại".`
                            : `${meta.label} lỗi: ${errDetail}`,
                    );
                    if (isUnsupportedErr) {
                        err.status = 410;
                        err.code = 'AI_CLI_UNSUPPORTED';
                    } else if (isAuthErr) {
                        err.code = 'AI_AUTH_EXPIRED';
                    }
                    if (isQuotaErr) {
                        err.status = 429;
                        err.code = 'AI_RATE_LIMIT';
                    }
                    reject(err);
                    return;
                }
                if (!parsed.result) {
                    const err: any = new Error(`${meta.label} không trả về nội dung — hãy kiểm tra lại đăng nhập trong mục Kết nối AI.`);
                    err.code = 'AI_AUTH_EXPIRED';
                    reject(err);
                    return;
                }
                resolve({
                    result: parsed.result,
                    model: parsed.model,
                    promptTokens: parsed.promptTokens,
                    completionTokens: parsed.completionTokens,
                    totalTokens: parsed.totalTokens,
                });
            });

            // Pipe prompt via stdin for codex & claude
            try {
                if (provider !== 'gemini') {
                    child.stdin?.write(prompt);
                }
                child.stdin?.end();
            } catch {}
        });
    }

    private parseCliOutput(
        provider: AICliProvider,
        stdout: string,
        stderr: string,
        fallbackModel: string,
        prompt: string,
    ): AICompletionResponse & { errorMessage?: string } {
        let result = '';
        let errorMessage = '';
        let promptTokens = 0;
        let completionTokens = 0;
        let answeredModel = fallbackModel;

        if (provider === 'codex') {
            // `codex exec --json` outputs NDJSON events — NEVER dump raw JSON events as the AI answer!
            const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            const texts: string[] = [];
            let sawJsonEvent = false;
            for (const line of lines) {
                if (!line.startsWith('{')) continue;
                try {
                    const ev = JSON.parse(line);
                    sawJsonEvent = true;
                    if (ev?.type === 'error' && typeof ev?.message === 'string') {
                        errorMessage = ev.message;
                    } else if (ev?.type === 'turn.failed' && typeof ev?.error?.message === 'string') {
                        errorMessage = ev.error.message;
                    } else if (ev?.type === 'item.completed' && ev?.item?.type === 'agent_message' && typeof ev.item.text === 'string') {
                        texts.push(ev.item.text);
                    } else if (ev?.type === 'message' && typeof ev?.content === 'string') {
                        texts.push(ev.content);
                    }
                    if (ev?.usage) {
                        promptTokens = Math.max(promptTokens, Number(ev.usage.input_tokens || ev.usage.prompt_tokens || 0));
                        completionTokens = Math.max(completionTokens, Number(ev.usage.output_tokens || ev.usage.completion_tokens || 0));
                    }
                    if (ev?.model) answeredModel = String(ev.model);
                } catch {}
            }
            result = texts.join('\n\n').trim();
            if (!result && !errorMessage && !sawJsonEvent) {
                result = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
            }
            if (!result && !errorMessage && stderr.trim()) {
                errorMessage = stderr.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
            }
        } else if (provider === 'claude') {
            try {
                const parsed = JSON.parse(stdout.trim());
                if (parsed?.is_error) {
                    errorMessage = String(parsed?.result || parsed?.error || 'Claude Code CLI lỗi');
                } else {
                    result = String(parsed?.result || parsed?.content || '').trim();
                }
                promptTokens = Number(parsed?.usage?.input_tokens || 0);
                completionTokens = Number(parsed?.usage?.output_tokens || 0);
                if (parsed?.model) answeredModel = String(parsed.model);
            } catch {
                const clean = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
                if (/not logged in|please login|unauthorized|invalid.*token/i.test(clean)) {
                    errorMessage = clean;
                } else {
                    result = clean;
                }
            }
        } else {
            const clean = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
            if (/not logged in|please login|unauthorized|invalid.*token|auth.*failed/i.test(clean)) {
                errorMessage = clean;
            } else {
                result = clean;
            }
        }

        if (!promptTokens && prompt) promptTokens = Math.max(1, Math.ceil(prompt.length / 4));
        if (!completionTokens && result) completionTokens = Math.max(1, Math.ceil(result.length / 4));

        return {
            result,
            errorMessage: errorMessage || undefined,
            model: answeredModel,
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
        };
    }
}

export default AICliService;
