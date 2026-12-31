import { app, BrowserWindow, shell } from 'electron';
import axios from 'axios';
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import Logger from '../../utils/Logger';

export const TERMS_VERSION = '2026-12';
export const TERMS_URL = 'https://zago.gotek.asia/dieu-khoan';
export const NODE_DOWNLOAD_URL = 'https://nodejs.org/en/download';

export interface EnvironmentStatus {
    appVersion: string;
    platform: NodeJS.Platform;
    arch: string;
    termsVersion: string;
    termsUrl: string;
    termsAccepted: boolean;
    termsAcceptedAt: number | null;
    shouldPromptOnStartup: boolean;
    node: {
        installed: boolean;
        version: string | null;
        path: string | null;
    };
    npm: {
        installed: boolean;
        version: string | null;
    };
    packageManager: {
        winget: boolean;
        brew: boolean;
    };
    bridgeE2ee: {
        available: boolean;
        path: string | null;
    };
    sqlite: {
        ready: boolean;
        userDataPath: string;
    };
    installingNode: boolean;
}

export interface EnvSetupProgress {
    phase: 'checking' | 'winget' | 'brew' | 'downloading' | 'installing' | 'verifying' | 'manual_finish' | 'done' | 'error';
    percent: number;
    message: string;
    done?: boolean;
    success?: boolean;
    needsManualFinish?: boolean;
    error?: string;
}

interface ConfigData {
    termsAcceptedVersion?: string;
    termsAcceptedAt?: number;
    setupPromptDismissedVersion?: string;
    [key: string]: any;
}

let installingNode = false;

function getConfigPath(): string {
    return path.join(app.getPath('userData'), 'Zago Care-config.json');
}

function readConfig(): ConfigData {
    try {
        const cfgPath = getConfigPath();
        if (fs.existsSync(cfgPath)) {
            const raw = fs.readFileSync(cfgPath, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') return parsed;
        }
    } catch {}
    return {};
}

function writeConfig(patch: Partial<ConfigData>): void {
    const cfgPath = getConfigPath();
    const current = readConfig();
    const next = { ...current, ...patch };
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(next, null, 2), 'utf8');
}

function buildAugmentedPathDirs(): string[] {
    const sep = process.platform === 'win32' ? ';' : ':';
    const home = os.homedir();
    const extras: string[] = [];

    if (process.platform === 'win32') {
        const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        extras.push(
            'C:\\Program Files\\nodejs',
            path.join(localAppData, 'Programs', 'nodejs'),
            path.join(appData, 'npm'),
            path.join(home, '.local', 'bin'),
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
    return Array.from(new Set([...current, ...extras]));
}

function buildAugmentedPath(): string {
    const sep = process.platform === 'win32' ? ';' : ':';
    return buildAugmentedPathDirs().join(sep);
}

function refreshProcessPath(): void {
    try {
        process.env.PATH = buildAugmentedPath();
    } catch {}
}

function resolveBinary(bin: string): string | null {
    const dirs = buildAugmentedPathDirs();
    const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
    for (const dir of dirs) {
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
    return null;
}

function probeVersion(binPath: string, args: string[] = ['-v'], timeoutMs = 4000): Promise<string | null> {
    return new Promise((resolve) => {
        try {
            execFile(
                binPath,
                args,
                {
                    timeout: timeoutMs,
                    windowsHide: true,
                    env: { ...process.env, PATH: buildAugmentedPath() },
                },
                (err, stdout, stderr) => {
                    if (err) {
                        resolve(null);
                        return;
                    }
                    const text = String(stdout || stderr || '').trim().split(/\r?\n/)[0]?.trim();
                    resolve(text || null);
                },
            );
        } catch {
            resolve(null);
        }
    });
}

function findBridgeE2eePath(): string | null {
    const binName = process.platform === 'win32' ? 'fbchat-bridge-e2ee.exe' : 'fbchat-bridge-e2ee';
    const candidates = [
        path.join(process.resourcesPath || '', binName),
        path.join(process.cwd(), 'src', 'bridge-e2ee', 'build', binName),
    ];
    for (const p of candidates) {
        try {
            if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
                return p;
            }
        } catch {}
    }
    return null;
}

function emitProgress(payload: EnvSetupProgress): void {
    try {
        for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
                win.webContents.send('env:setupProgress', payload);
            }
        }
    } catch {}
}

function isUserDataWritable(): boolean {
    try {
        const dir = app.getPath('userData');
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
        return true;
    } catch {
        return false;
    }
}

async function resolveLatestNodeLtsVersion(): Promise<string> {
    try {
        const res = await axios.get<Array<{ version: string; lts: string | boolean }>>(
            'https://nodejs.org/dist/index.json',
            { timeout: 15_000 },
        );
        const list = Array.isArray(res.data) ? res.data : [];
        const preferred = list.find((item) => !!item.lts && typeof item.version === 'string' && item.version.startsWith('v22.'));
        if (preferred?.version) return preferred.version;
        const firstLts = list.find((item) => !!item.lts && typeof item.version === 'string');
        if (firstLts?.version) return firstLts.version;
    } catch (err: any) {
        Logger.warn(`[EnvSetup] Could not fetch Node.js index.json, using fallback v22.14.0: ${err?.message || err}`);
    }
    return 'v22.14.0';
}

async function downloadFileWithProgress(
    url: string,
    destPath: string,
    label: string,
    startPercent = 10,
    endPercent = 75,
): Promise<void> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const response = await axios.get(url, {
        responseType: 'stream',
        maxRedirects: 10,
        timeout: 60_000,
    });
    const total = parseInt(String(response.headers['content-length'] || '0'), 10) || 0;
    let transferred = 0;
    let lastEmit = 0;

    await new Promise<void>((resolve, reject) => {
        const writer = fs.createWriteStream(destPath);
        const stream = response.data as NodeJS.ReadableStream;

        const onError = (err: Error) => {
            try { writer.destroy(); } catch {}
            try { fs.unlinkSync(destPath); } catch {}
            reject(err);
        };

        stream.on('data', (chunk: Buffer) => {
            transferred += chunk.length;
            const now = Date.now();
            if (now - lastEmit >= 250 || (total > 0 && transferred >= total)) {
                lastEmit = now;
                const ratio = total > 0 ? Math.min(1, transferred / total) : 0;
                const pct = Math.round(startPercent + ratio * (endPercent - startPercent));
                const mbDone = (transferred / (1024 * 1024)).toFixed(1);
                const mbTotal = total > 0 ? ` / ${(total / (1024 * 1024)).toFixed(1)} MB` : ' MB';
                emitProgress({
                    phase: 'downloading',
                    percent: pct,
                    message: `Đang tải ${label} (${mbDone}${mbTotal})...`,
                });
            }
        });
        stream.on('error', onError);
        writer.on('error', onError);
        writer.on('finish', resolve);
        stream.pipe(writer);
    });
}

function runCommandWithTimeout(
    cmd: string,
    args: string[],
    timeoutMs: number,
    onOutput?: (line: string) => void,
): Promise<{ ok: boolean; code: number | null; stderr: string }> {
    return new Promise((resolve) => {
        let stderr = '';
        let finished = false;
        let child: ReturnType<typeof spawn> | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const done = (result: { ok: boolean; code: number | null; stderr: string }) => {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            resolve(result);
        };

        try {
            child = spawn(cmd, args, {
                windowsHide: true,
                env: { ...process.env, PATH: buildAugmentedPath() },
                stdio: ['ignore', 'pipe', 'pipe'],
            });
        } catch (err: any) {
            done({ ok: false, code: null, stderr: err?.message || String(err) });
            return;
        }

        timer = setTimeout(() => {
            try { child?.kill(); } catch {}
            done({ ok: false, code: null, stderr: 'Quá thời gian cài đặt tự động (5 phút).' });
        }, timeoutMs);

        child.stdout?.on('data', (chunk) => {
            const line = chunk.toString('utf8').trim().split(/\r?\n/).pop();
            if (line && onOutput) onOutput(line.slice(0, 120));
        });
        child.stderr?.on('data', (chunk) => {
            const text = chunk.toString('utf8');
            stderr += text;
            const line = text.trim().split(/\r?\n/).pop();
            if (line && onOutput) onOutput(line.slice(0, 120));
        });
        child.on('error', (err) => done({ ok: false, code: null, stderr: err.message }));
        child.on('close', (code) => done({ ok: code === 0, code, stderr: stderr.slice(-400) }));
    });
}

export async function checkEnvironmentStatus(): Promise<EnvironmentStatus> {
    const cfg = readConfig();
    const appVersion = app.getVersion();

    const nodeBin = resolveBinary('node');
    const npmBin = resolveBinary('npm');
    const wingetBin = process.platform === 'win32' ? resolveBinary('winget') : null;
    const brewBin = process.platform === 'darwin' ? resolveBinary('brew') : null;

    const [nodeVer, npmVer] = await Promise.all([
        nodeBin ? probeVersion(nodeBin, ['-v']) : Promise.resolve(null),
        npmBin ? probeVersion(npmBin, ['-v']) : Promise.resolve(null),
    ]);

    const nodeInstalled = !!nodeBin && !!nodeVer;
    const termsAccepted = cfg.termsAcceptedVersion === TERMS_VERSION;
    const dismissedForVersion = cfg.setupPromptDismissedVersion === appVersion;
    const shouldPromptOnStartup = !termsAccepted || (!dismissedForVersion && !nodeInstalled);
    const bridgePath = findBridgeE2eePath();

    return {
        appVersion,
        platform: process.platform,
        arch: process.arch,
        termsVersion: TERMS_VERSION,
        termsUrl: TERMS_URL,
        termsAccepted,
        termsAcceptedAt: typeof cfg.termsAcceptedAt === 'number' ? cfg.termsAcceptedAt : null,
        shouldPromptOnStartup,
        node: {
            installed: nodeInstalled,
            version: nodeVer,
            path: nodeInstalled ? nodeBin : null,
        },
        npm: {
            installed: !!npmBin && !!npmVer,
            version: npmVer,
        },
        packageManager: {
            winget: !!wingetBin,
            brew: !!brewBin,
        },
        bridgeE2ee: {
            available: !!bridgePath,
            path: bridgePath,
        },
        sqlite: {
            ready: isUserDataWritable(),
            userDataPath: app.getPath('userData'),
        },
        installingNode,
    };
}

export function acceptTerms(opts?: { dismissForCurrentVersion?: boolean }): { success: boolean; termsVersion: string } {
    const patch: Partial<ConfigData> = {
        termsAcceptedVersion: TERMS_VERSION,
        termsAcceptedAt: Date.now(),
    };
    if (opts?.dismissForCurrentVersion) {
        patch.setupPromptDismissedVersion = app.getVersion();
    }
    writeConfig(patch);
    return { success: true, termsVersion: TERMS_VERSION };
}

export function dismissSetupForCurrentVersion(): { success: boolean } {
    writeConfig({ setupPromptDismissedVersion: app.getVersion() });
    return { success: true };
}

export async function openOfficialNodeDownload(): Promise<{ success: boolean }> {
    await shell.openExternal(NODE_DOWNLOAD_URL);
    return { success: true };
}

export async function installNodeJs(): Promise<{
    success: boolean;
    needsManualFinish?: boolean;
    message?: string;
    error?: string;
    status?: EnvironmentStatus;
}> {
    if (installingNode) {
        return { success: false, error: 'Đang có tiến trình cài đặt Node.js chạy nền.' };
    }

    installingNode = true;
    const FIVE_MIN = 5 * 60 * 1000;

    try {
        emitProgress({
            phase: 'checking',
            percent: 5,
            message: 'Đang kiểm tra môi trường và công cụ cài đặt chính chủ...',
        });

        // Re-check first in case user already installed Node.js
        const before = await checkEnvironmentStatus();
        if (before.node.installed) {
            refreshProcessPath();
            emitProgress({
                phase: 'done',
                percent: 100,
                done: true,
                success: true,
                message: `Máy đã có sẵn Node.js ${before.node.version}.`,
            });
            return { success: true, message: `Máy đã có sẵn Node.js ${before.node.version}.`, status: before };
        }

        if (process.platform === 'win32') {
            // Strategy 1: winget (built into Windows 10/11)
            const wingetBin = resolveBinary('winget');
            if (wingetBin) {
                emitProgress({
                    phase: 'winget',
                    percent: 20,
                    message: 'Đang cài đặt Node.js LTS chính chủ qua winget...',
                });
                const res = await runCommandWithTimeout(
                    wingetBin,
                    [
                        'install',
                        '--id', 'OpenJS.NodeJS.LTS',
                        '-e',
                        '--accept-package-agreements',
                        '--accept-source-agreements',
                        '--silent',
                        '--disable-interactivity',
                    ],
                    FIVE_MIN,
                    (line) => emitProgress({ phase: 'winget', percent: 45, message: line || 'Đang cài đặt Node.js LTS...' }),
                );
                if (res.ok) {
                    refreshProcessPath();
                    emitProgress({ phase: 'verifying', percent: 90, message: 'Đang xác minh Node.js sau khi cài...' });
                    const after = await checkEnvironmentStatus();
                    if (after.node.installed) {
                        writeConfig({ setupPromptDismissedVersion: app.getVersion() });
                        const msg = `Đã cài đặt thành công Node.js ${after.node.version}.`;
                        emitProgress({ phase: 'done', percent: 100, done: true, success: true, message: msg });
                        return { success: true, message: msg, status: after };
                    }
                } else {
                    Logger.warn(`[EnvSetup] winget install failed (${res.code}): ${res.stderr}`);
                }
            }

            // Strategy 2: Official Node.js LTS .msi installer from nodejs.org
            const version = await resolveLatestNodeLtsVersion();
            const msiUrl = `https://nodejs.org/dist/${version}/node-${version}-x64.msi`;
            const msiPath = path.join(os.tmpdir(), 'zago-node-lts.msi');
            try {
                emitProgress({
                    phase: 'downloading',
                    percent: 12,
                    message: `Đang tải Node.js LTS ${version} chính chủ từ nodejs.org...`,
                });
                await downloadFileWithProgress(msiUrl, msiPath, `Node.js LTS ${version}`, 15, 72);
                emitProgress({
                    phase: 'installing',
                    percent: 80,
                    message: `Đang cài đặt Node.js LTS ${version} (vui lòng chấp nhận hộp thoại Windows nếu có)...`,
                });
                const installRes = await runCommandWithTimeout(
                    'msiexec',
                    ['/i', msiPath, '/passive', '/norestart'],
                    FIVE_MIN,
                );
                if (!installRes.ok) {
                    const errMsg = `Không thể tự động hoàn tất cài Node.js MSI (mã ${installRes.code ?? 'timeout'}). Bạn có thể tải thủ công tại nodejs.org.`;
                    emitProgress({ phase: 'error', percent: 0, done: true, success: false, error: errMsg, message: errMsg });
                    return { success: false, error: errMsg };
                }

                refreshProcessPath();
                emitProgress({ phase: 'verifying', percent: 92, message: 'Đang xác minh Node.js...' });
                const after = await checkEnvironmentStatus();
                if (after.node.installed) {
                    writeConfig({ setupPromptDismissedVersion: app.getVersion() });
                    const msg = `Đã cài đặt thành công Node.js ${after.node.version}.`;
                    emitProgress({ phase: 'done', percent: 100, done: true, success: true, message: msg });
                    return { success: true, message: msg, status: after };
                }
                const finishMsg = 'Đã chạy trình cài đặt Node.js. Hãy bấm "Kiểm tra lại" hoặc khởi động lại Zago Care nếu chưa nhận ngay.';
                emitProgress({ phase: 'manual_finish', percent: 95, done: true, success: true, needsManualFinish: true, message: finishMsg });
                return { success: true, needsManualFinish: true, message: finishMsg, status: after };
            } finally {
                try { if (fs.existsSync(msiPath)) fs.unlinkSync(msiPath); } catch {}
            }
        }

        if (process.platform === 'darwin') {
            // Strategy 1: Homebrew if installed
            const brewBin = resolveBinary('brew');
            if (brewBin) {
                emitProgress({
                    phase: 'brew',
                    percent: 25,
                    message: 'Đang cài đặt Node.js LTS qua Homebrew...',
                });
                const res = await runCommandWithTimeout(
                    brewBin,
                    ['install', 'node'],
                    FIVE_MIN,
                    (line) => emitProgress({ phase: 'brew', percent: 55, message: line || 'Đang cài Node.js qua Homebrew...' }),
                );
                if (res.ok) {
                    refreshProcessPath();
                    emitProgress({ phase: 'verifying', percent: 90, message: 'Đang xác minh Node.js...' });
                    const after = await checkEnvironmentStatus();
                    if (after.node.installed) {
                        writeConfig({ setupPromptDismissedVersion: app.getVersion() });
                        const msg = `Đã cài đặt thành công Node.js ${after.node.version}.`;
                        emitProgress({ phase: 'done', percent: 100, done: true, success: true, message: msg });
                        return { success: true, message: msg, status: after };
                    }
                } else {
                    Logger.warn(`[EnvSetup] brew install node failed (${res.code}): ${res.stderr}`);
                }
            }

            // Strategy 2: Official macOS .pkg installer (opens standard macOS Installer GUI)
            const version = await resolveLatestNodeLtsVersion();
            const pkgUrl = `https://nodejs.org/dist/${version}/node-${version}.pkg`;
            const pkgPath = path.join(os.tmpdir(), 'zago-node-lts.pkg');
            emitProgress({
                phase: 'downloading',
                percent: 12,
                message: `Đang tải Node.js LTS ${version} (.pkg) chính chủ từ nodejs.org...`,
            });
            await downloadFileWithProgress(pkgUrl, pkgPath, `Node.js LTS ${version} (.pkg)`, 15, 85);

            emitProgress({
                phase: 'installing',
                percent: 90,
                message: 'Đang mở trình cài đặt Node.js chính chủ macOS...',
            });
            const openErr = await shell.openPath(pkgPath);
            if (openErr) {
                const errMsg = `Không thể mở tệp cài đặt Node.js (${openErr}). Vui lòng tải trực tiếp từ nodejs.org.`;
                emitProgress({ phase: 'error', percent: 0, done: true, success: false, error: errMsg, message: errMsg });
                return { success: false, error: errMsg };
            }

            const msg = 'Đã mở trình cài đặt Node.js chính chủ macOS. Hoàn tất các bước trên cửa sổ cài đặt rồi bấm "Kiểm tra lại".';
            emitProgress({
                phase: 'manual_finish',
                percent: 95,
                done: true,
                success: true,
                needsManualFinish: true,
                message: msg,
            });
            return { success: true, needsManualFinish: true, message: msg };
        }

        // Linux / other platforms
        await shell.openExternal(NODE_DOWNLOAD_URL);
        const msg = 'Đã mở trang tải Node.js chính chủ (nodejs.org). Vui lòng cài Node.js LTS theo hệ điều hành rồi bấm "Kiểm tra lại".';
        emitProgress({ phase: 'manual_finish', percent: 95, done: true, success: true, needsManualFinish: true, message: msg });
        return { success: true, needsManualFinish: true, message: msg };
    } catch (err: any) {
        const errMsg = err?.message || 'Không thể cài đặt Node.js tự động.';
        Logger.error(`[EnvSetup] installNodeJs error: ${errMsg}`);
        emitProgress({ phase: 'error', percent: 0, done: true, success: false, error: errMsg, message: errMsg });
        return { success: false, error: errMsg };
    } finally {
        installingNode = false;
    }
}
