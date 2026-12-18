import { spawn, execFileSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Logger from '../../utils/Logger';
import type { AICompletionResponse, AIProviderMessage } from './AIProviderAdapter';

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
        label: 'Codex CLI (OpenAI)',
        subtitle: 'Đăng nhập bằng mã thiết bị · Không bị Cloudflare chặn',
        defaultModel: 'gpt-5.4-mini',
        models: [
            { id: 'auto', label: 'Mặc định theo tài khoản Codex' },
            { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini (Nhanh)' },
            { id: 'gpt-5.4', label: 'GPT-5.4 (Chuyên sâu)' },
            { id: 'o4-mini', label: 'o4-mini (Suy luận)' },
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

function detectCliLogin(provider: AICliProvider, binaryPath: string): { loggedIn: boolean; accountHint: string } {
    const home = os.homedir();
    try {
        if (provider === 'codex') {
            const authPath = path.join(home, '.codex', 'auth.json');
            if (fs.existsSync(authPath)) {
                try {
                    const raw = JSON.parse(fs.readFileSync(authPath, 'utf8'));
                    const hasToken = !!(raw?.tokens?.access_token || raw?.OPENAI_API_KEY || raw?.access_token);
                    if (hasToken) {
                        const mode = raw?.auth_mode || (raw?.OPENAI_API_KEY ? 'API Key' : 'ChatGPT / Codex');
                        return { loggedIn: true, accountHint: `Đã xác thực (${mode})` };
                    }
                } catch {}
            }
            if (binaryPath) {
                try {
                    const out = execFileSync(binaryPath, ['login', 'status'], {
                        env: { ...process.env, PATH: buildAugmentedPath() },
                        timeout: 3000,
                        encoding: 'utf8',
                        stdio: ['ignore', 'pipe', 'pipe'],
                    });
                    if (/logged in/i.test(out)) {
                        return { loggedIn: true, accountHint: out.trim().slice(0, 80) };
                    }
                } catch {}
            }
            return { loggedIn: false, accountHint: '' };
        }

        if (provider === 'claude') {
            const credPath = path.join(home, '.claude', '.credentials.json');
            if (fs.existsSync(credPath)) {
                return { loggedIn: true, accountHint: 'Đã xác thực Claude Code' };
            }
            if (binaryPath) {
                try {
                    const out = execFileSync(binaryPath, ['auth', 'status'], {
                        env: { ...process.env, PATH: buildAugmentedPath() },
                        timeout: 3000,
                        encoding: 'utf8',
                        stdio: ['ignore', 'pipe', 'pipe'],
                    });
                    if (/loggedIn["']?\s*:\s*true|logged in|authenticated/i.test(out)) {
                        return { loggedIn: true, accountHint: 'Đã xác thực Claude Code' };
                    }
                } catch {}
            }
            return { loggedIn: false, accountHint: '' };
        }

        if (provider === 'gemini') {
            const oauthPath = path.join(home, '.gemini', 'oauth_creds.json');
            if (fs.existsSync(oauthPath)) {
                return { loggedIn: true, accountHint: 'Đã xác thực Google Gemini CLI' };
            }
            return { loggedIn: false, accountHint: '' };
        }
    } catch {}
    return { loggedIn: false, accountHint: '' };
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

    public static getInstance(): AICliService {
        if (!AICliService.instance) {
            AICliService.instance = new AICliService();
        }
        return AICliService.instance;
    }

    public listCliStatuses(): AICliStatus[] {
        return (['codex', 'claude', 'gemini'] as AICliProvider[]).map((provider) => {
            const meta = CLI_META[provider];
            const binaryPath = resolveBinary(meta.bin);
            const installed = !!binaryPath;
            const auth = installed ? detectCliLogin(provider, binaryPath) : { loggedIn: false, accountHint: '' };
            return {
                provider,
                platformId: meta.platformId,
                label: meta.label,
                subtitle: meta.subtitle,
                installed,
                binaryPath,
                loggedIn: auth.loggedIn,
                accountHint: auth.accountHint,
                defaultModel: meta.defaultModel,
                models: meta.models,
                installCmd: meta.installCmd,
                supportsDeviceCode: meta.supportsDeviceCode,
            };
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
        const meta = CLI_META[provider];
        const binaryPath = resolveBinary(meta.bin);
        if (!binaryPath) {
            throw new Error(`${meta.label} chưa được cài đặt (${meta.installCmd})`);
        }

        const prompt = formatPromptFromMessages(messages);
        const env = { ...process.env, PATH: buildAugmentedPath(), NO_COLOR: '1', FORCE_COLOR: '0' };
        const cleanModel = model && model !== 'auto' ? model.trim() : '';

        let args: string[] = [];
        if (provider === 'codex') {
            args = ['exec', '--skip-git-repo-check', '--json', '-s', 'read-only'];
            if (cleanModel) args.push('-m', cleanModel);
            args.push('-');
        } else if (provider === 'claude') {
            args = ['-p', '--output-format', 'json'];
            if (cleanModel) args.push('--model', cleanModel);
        } else {
            args = ['-p', prompt];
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
                reject(new Error(`${meta.label} phản hồi quá lâu (>90s)`));
            }, 90_000);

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
                if (code !== 0 && !parsed.result) {
                    const errDetail = (stderr || stdout || `Exit code ${code}`).replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim().slice(0, 400);
                    reject(new Error(`${meta.label} lỗi: ${errDetail}`));
                    return;
                }
                if (!parsed.result) {
                    reject(new Error(`${meta.label} trả về kết quả trống — kiểm tra lại trạng thái đăng nhập CLI.`));
                    return;
                }
                resolve(parsed);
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
        _stderr: string,
        fallbackModel: string,
        prompt: string,
    ): AICompletionResponse {
        let result = '';
        let promptTokens = 0;
        let completionTokens = 0;
        let answeredModel = fallbackModel;

        if (provider === 'codex') {
            // `codex exec --json` outputs NDJSON events
            const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            const texts: string[] = [];
            for (const line of lines) {
                if (!line.startsWith('{')) continue;
                try {
                    const ev = JSON.parse(line);
                    if (ev?.type === 'item.completed' && ev?.item?.type === 'agent_message' && typeof ev.item.text === 'string') {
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
            if (!result) {
                result = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
            }
        } else if (provider === 'claude') {
            try {
                const parsed = JSON.parse(stdout.trim());
                result = String(parsed?.result || parsed?.content || '').trim();
                promptTokens = Number(parsed?.usage?.input_tokens || 0);
                completionTokens = Number(parsed?.usage?.output_tokens || 0);
                if (parsed?.model) answeredModel = String(parsed.model);
            } catch {
                result = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
            }
        } else {
            result = stdout.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();
        }

        if (!promptTokens && prompt) promptTokens = Math.max(1, Math.ceil(prompt.length / 4));
        if (!completionTokens && result) completionTokens = Math.max(1, Math.ceil(result.length / 4));

        return {
            result,
            model: answeredModel,
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
        };
    }
}

export default AICliService;
