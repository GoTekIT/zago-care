/**
 * Download the `.db.crypt` backup file (URL taken from the syncmsg_info event).
 *
 * Follows the download request of Zalo PC (`handleCustomHeaders` in main-dist/main.js, option `cookies: true`):
 * sends ALL session cookies of the auth domain in the `cookie` header, plus no-cache headers; no
 * `Origin`/`Referer`. The header set below is the one PR #269 captured from Zalo (including the `Sec-Fetch-*` of Electron net).
 *
 * Does not use `fetch` (undici), because it always overrides `sec-fetch-mode: cors` and adds headers on its own → it cannot reproduce
 * the Zalo request. Uses `https.request` to control all the headers, and still goes through the account's proxy.
 */
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { tr } from '../../../shared/i18n';

/** Zalo domains: session cookies are only sent to these domains. */
export const ZALO_HOST_RE = /(^|\.)(zalo\.me|zaloapp\.com|zdn\.vn|zadn\.vn)$/i;

const MAX_REDIRECTS = 5;
const IDLE_TIMEOUT_MS = 120 * 1000;
const MAX_DOWNLOAD_RETRIES = 4;

export class DownloadAbortedError extends Error {
    constructor() {
        super('aborted');
        this.name = 'AbortError';
    }
}

export interface BackupDownloadOptions {
    url: string;
    userAgent: string;
    /** Session cookie (string `a=b; c=d`), only sent when the host belongs to Zalo. */
    sessionCookie: string;
    /** The account's proxy agent (zca-js ctx.options.agent), if any. */
    agent?: http.Agent;
    destPath: string;
    expectedSize?: number;
    onProgress?: (percent: number) => void;
    shouldAbort?: () => boolean;
    log?: (message: string) => void;
}

export function zaloDownloadHeaders(userAgent: string, cookie: string): Record<string, string> {
    const headers: Record<string, string> = {
        'User-Agent': userAgent,
        'Accept-Encoding': 'gzip, deflate, br',
        'Accept-Language': 'en-US',
        'Cache-Control': 'no-store, must-revalidate',
        Pragma: 'no-cache',
        Expires: '0',
        'Sec-Fetch-Dest': 'empty',
        'Sec-Fetch-Mode': 'no-cors',
        'Sec-Fetch-Site': 'none',
        Connection: 'keep-alive',
    };
    if (cookie) headers.Cookie = cookie;
    return headers;
}

function get(url: URL, headers: Record<string, string>, agent: http.Agent | undefined, redirectsLeft: number): Promise<http.IncomingMessage> {
    return new Promise((resolve, reject) => {
        const lib = url.protocol === 'http:' ? http : https;
        const req = lib.request(url, { method: 'GET', headers, agent }, res => {
            const status = res.statusCode || 0;
            const location = res.headers.location;
            if ([301, 302, 303, 307, 308].includes(status) && location && redirectsLeft > 0) {
                res.resume();
                const next = new URL(location, url);
                const nextHeaders = { ...headers };
                if (!ZALO_HOST_RE.test(next.hostname)) delete nextHeaders.Cookie;
                get(next, nextHeaders, agent, redirectsLeft - 1).then(resolve, reject);
                return;
            }
            resolve(res);
        });
        req.setTimeout(IDLE_TIMEOUT_MS, () => req.destroy(new Error(tr('Máy chủ Zalo không phản hồi khi tải bản sao lưu'))));
        req.on('error', reject);
        req.end();
    });
}

function decoderFor(res: http.IncomingMessage): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null {
    switch (String(res.headers['content-encoding'] || '').toLowerCase()) {
        case 'gzip':
        case 'x-gzip':
            return zlib.createGunzip();
        case 'deflate':
            return zlib.createInflate();
        case 'br':
            return zlib.createBrotliDecompress();
        default:
            return null;
    }
}

/** Read at most `max` bytes of the error body, for logging / display. */
async function readSnippet(res: http.IncomingMessage, max = 1024): Promise<string> {
    const decoder = decoderFor(res);
    const body: Readable = decoder ? res.pipe(decoder) : res;
    const chunks: Buffer[] = [];
    let size = 0;
    try {
        for await (const chunk of body) {
            chunks.push(chunk as Buffer);
            size += (chunk as Buffer).length;
            if (size >= max) break;
        }
    } catch { /* error body could not be read */ }
    res.destroy();
    return Buffer.concat(chunks).subarray(0, max).toString('utf8').replace(/\s+/g, ' ').trim();
}

/** Get the server's error message (JSON error_message if present). */
function serverMessage(snippet: string): string {
    try {
        const json = JSON.parse(snippet);
        const msg = json?.error_message || json?.message || json?.error;
        if (msg) return `: ${String(msg).slice(0, 120)}`;
    } catch { /* not JSON */ }
    return '';
}

export async function downloadBackupFile(opts: BackupDownloadOptions): Promise<{ bytes: number }> {
    let url: URL;
    try {
        url = new URL(opts.url);
    } catch {
        throw new Error(tr('Đường dẫn tải bản sao lưu không hợp lệ'));
    }
    if (url.protocol !== 'https:') throw new Error(tr('Đường dẫn tải bản sao lưu không hợp lệ'));

    const zaloHost = ZALO_HOST_RE.test(url.hostname);
    const cookies = zaloHost && opts.sessionCookie ? [opts.sessionCookie, ''] : [''];
    const where = `${url.host}${url.pathname}`;
    if (!zaloHost) opts.log?.(`host tải không thuộc Zalo (${url.host}) → không gửi cookie phiên`);

    let lastStatus = 0;
    let lastDetail = '';
    for (const cookie of cookies) {
        if (opts.shouldAbort?.()) throw new DownloadAbortedError();
        let attemptErr: any = null;
        for (let attempt = 0; attempt < MAX_DOWNLOAD_RETRIES; attempt++) {
            if (opts.shouldAbort?.()) throw new DownloadAbortedError();
            let existingBytes = 0;
            try {
                if (attempt > 0 && fs.existsSync(opts.destPath)) {
                    existingBytes = fs.statSync(opts.destPath).size;
                }
            } catch { existingBytes = 0; }

            const headers = zaloDownloadHeaders(opts.userAgent, cookie);
            if (existingBytes > 0) {
                // Request uncompressed byte range resume on retry so large downloads continue where they dropped
                headers['Accept-Encoding'] = 'identity';
                headers.Range = `bytes=${existingBytes}-`;
            }

            let res: http.IncomingMessage;
            try {
                res = await get(url, headers, opts.agent, MAX_REDIRECTS);
            } catch (netErr: any) {
                attemptErr = netErr;
                opts.log?.(`tải ${where} lỗi mạng (lần ${attempt + 1}/${MAX_DOWNLOAD_RETRIES}): ${netErr?.message || netErr}`);
                if (attempt < MAX_DOWNLOAD_RETRIES - 1) {
                    await new Promise(r => setTimeout(r, 2000 * Math.pow(2, attempt)));
                    continue;
                }
                throw netErr;
            }

            const status = res.statusCode || 0;
            if (status >= 200 && status < 300) {
                const isPartial = status === 206 && existingBytes > 0;
                try {
                    return await saveResponse(res, opts, isPartial ? existingBytes : 0);
                } catch (streamErr: any) {
                    if (streamErr instanceof DownloadAbortedError || opts.shouldAbort?.()) throw streamErr;
                    attemptErr = streamErr;
                    opts.log?.(`gián đoạn khi ghi file sao lưu (lần ${attempt + 1}/${MAX_DOWNLOAD_RETRIES}): ${streamErr?.message || streamErr}`);
                    if (attempt < MAX_DOWNLOAD_RETRIES - 1) {
                        await new Promise(r => setTimeout(r, 2000 * Math.pow(2, attempt)));
                        continue;
                    }
                    throw streamErr;
                }
            }

            lastStatus = status;
            lastDetail = await readSnippet(res);
            opts.log?.(`tải ${where} (${cookie ? 'cookie phiên' : 'không cookie'}) → HTTP ${status} `
                + `${res.headers['content-type'] || ''} ${lastDetail.slice(0, 300)}`);

            // Retry 5xx / 429 / 416 (reset partial file on 416)
            if ((status >= 500 || status === 429 || status === 416) && attempt < MAX_DOWNLOAD_RETRIES - 1) {
                if (status === 416) {
                    try { fs.unlinkSync(opts.destPath); } catch {}
                }
                await new Promise(r => setTimeout(r, 2000 * Math.pow(2, attempt)));
                continue;
            }
            // For 4xx errors (cookie/session), break retry loop and try next cookie variant
            if (status >= 400 && status < 500) break;
            throw new Error(tr('Tải bản sao lưu thất bại (HTTP {{lastStatus}}{{v1}})', { lastStatus, v1: serverMessage(lastDetail) }));
        }
        if (attemptErr && lastStatus === 0) throw attemptErr;
    }
    throw new Error(tr('Tải bản sao lưu thất bại (HTTP {{lastStatus}}{{v1}})', { lastStatus, v1: serverMessage(lastDetail) }));
}

async function saveResponse(res: http.IncomingMessage, opts: BackupDownloadOptions, startOffset = 0): Promise<{ bytes: number }> {
    const decoder = startOffset > 0 ? null : decoderFor(res);
    const expected = Number(opts.expectedSize) || 0;
    const contentLen = decoder ? 0 : Number(res.headers['content-length']) || 0;
    const total = expected || (contentLen ? startOffset + contentLen : 0);
    let received = startOffset;
    let idleTimer: NodeJS.Timeout | null = null;
    const resetIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            res.destroy(new Error(tr('Máy chủ Zalo ngừng gửi dữ liệu quá lâu')));
        }, IDLE_TIMEOUT_MS);
    };
    resetIdle();
    const meter = new Transform({
        transform: (chunk: Buffer, _enc, cb) => {
            if (opts.shouldAbort?.()) return cb(new DownloadAbortedError());
            resetIdle();
            received += chunk.length;
            if (total) opts.onProgress?.((received / total) * 100);
            cb(null, chunk);
        },
    });
    const out = fs.createWriteStream(opts.destPath, { flags: startOffset > 0 ? 'a' : 'w' });
    try {
        if (decoder) await pipeline(res, decoder, meter, out);
        else await pipeline(res, meter, out);
    } finally {
        if (idleTimer) clearTimeout(idleTimer);
    }
    if (expected && received !== expected) {
        opts.log?.(`kích thước tải về ${received} khác file_size ${expected}`);
    }
    return { bytes: received };
}
