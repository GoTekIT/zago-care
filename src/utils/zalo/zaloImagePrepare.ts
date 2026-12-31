import * as fs from 'fs';
import * as path from 'path';
import imageSize from 'image-size';
import { tr } from '../../shared/i18n';

const MAX_ZALO_IMAGE_BYTES = 8 * 1024 * 1024;
const HARD_MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const MAX_ZALO_DIMENSION = 2560;
const FALLBACK_ZALO_DIMENSION = 1920;
const SUPPORTED_STATIC_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

export interface PreparedZaloImage {
    data: Buffer;
    filename: `${string}.${string}`;
    metadata: { totalSize: number; width: number; height: number };
    resolvedPath: string;
    isGif: boolean;
    converted: boolean;
}

/**
 * Normalize media path from UI / DB / Electron URLs into a real absolute filesystem path.
 * Handles `local-media://`, `file://`, URL-encoded characters, and relative `media/...` paths.
 */
export function resolveMediaFilePath(rawPath: string): string {
    let cleaned = String(rawPath || '').trim();
    if (!cleaned) return '';

    if (/^local-media:\/\//i.test(cleaned)) {
        cleaned = cleaned.replace(/^local-media:\/\//i, '');
        try { cleaned = decodeURIComponent(cleaned); } catch {}
        // On macOS/Linux absolute path starts with `/`; strip accidental extra host prefix if any
        if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(cleaned)) {
            cleaned = cleaned.slice(1);
        }
    } else if (/^file:\/\//i.test(cleaned)) {
        cleaned = cleaned.replace(/^file:\/\//i, '');
        try { cleaned = decodeURIComponent(cleaned); } catch {}
        if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(cleaned)) {
            cleaned = cleaned.slice(1);
        }
    }

    if (fs.existsSync(cleaned)) return cleaned;

    try {
        // Lazy require avoids circular dependency and keeps Node unit tests runnable without Electron init
        const FileStorageService = require('../../services/file/FileStorageService').default;
        const resolved = FileStorageService.resolveAbsolutePath(cleaned);
        if (resolved) return resolved;
    } catch {}

    return cleaned;
}

function getNativeImage(): any | null {
    try {
        // Lazy require so pure Node smoke tests can import this module cleanly
        const electron = require('electron');
        return electron?.nativeImage ?? null;
    } catch {
        return null;
    }
}

function toJpgFilename(baseName: string): `${string}.${string}` {
    const stem = path.basename(baseName, path.extname(baseName)) || 'image';
    return `${stem}.jpg`;
}

function encodeViaNativeImage(buffer: Buffer, filePath: string, maxDim: number, quality: number): { data: Buffer; width: number; height: number } | null {
    const nativeImage = getNativeImage();
    if (!nativeImage) return null;
    try {
        let img = nativeImage.createFromBuffer(buffer);
        if (!img || img.isEmpty?.()) {
            img = nativeImage.createFromPath(filePath);
        }
        if (!img || img.isEmpty?.()) return null;

        let size = img.getSize();
        if (!size?.width || !size?.height) return null;

        if (size.width > maxDim || size.height > maxDim) {
            if (size.width >= size.height) {
                img = img.resize({ width: maxDim, quality: 'good' });
            } else {
                img = img.resize({ height: maxDim, quality: 'good' });
            }
            size = img.getSize();
        }

        const jpg = img.toJPEG(quality);
        if (!jpg || !jpg.length) return null;
        return { data: jpg, width: size.width, height: size.height };
    } catch {
        return null;
    }
}

/**
 * Validate, resolve, convert (HEIC/BMP/JFIF/WebP/unreadable), and compress (>8 MB) an image
 * so Zalo's upload endpoint accepts it reliably without dimension or file-size rejections.
 */
export function prepareZaloImageAttachment(rawPath: string): PreparedZaloImage {
    const resolvedPath = resolveMediaFilePath(rawPath);
    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
        throw new Error(tr('Không tìm thấy tệp ảnh để gửi ({{filePath}})', { filePath: rawPath || '' }));
    }

    const stat = fs.statSync(resolvedPath);
    if (stat.size <= 0) {
        throw new Error(tr('Tệp ảnh bị rỗng (0 byte): {{filePath}}', { filePath: path.basename(resolvedPath) }));
    }
    if (stat.size > HARD_MAX_SOURCE_BYTES) {
        throw new Error(tr('Ảnh vượt quá 25 MB ({{mb}} MB), vui lòng chọn ảnh nhẹ hơn.', {
            mb: (stat.size / (1024 * 1024)).toFixed(1),
        }));
    }

    const buffer = fs.readFileSync(resolvedPath);
    const baseName = path.basename(resolvedPath);
    const ext = path.extname(baseName).toLowerCase();

    if (ext === '.gif') {
        if (buffer.length > 10 * 1024 * 1024) {
            throw new Error(tr('Ảnh GIF vượt quá giới hạn 10 MB của Zalo.'));
        }
        let width = 0;
        let height = 0;
        try {
            const dim = imageSize(buffer);
            width = dim.width ?? 0;
            height = dim.height ?? 0;
        } catch {}
        return {
            data: buffer,
            filename: (baseName || 'animation.gif') as `${string}.${string}`,
            metadata: { totalSize: buffer.length, width, height },
            resolvedPath,
            isGif: true,
            converted: false,
        };
    }

    let width = 0;
    let height = 0;
    try {
        const dim = imageSize(buffer);
        width = dim.width ?? 0;
        height = dim.height ?? 0;
    } catch {}

    const needsConvert =
        !SUPPORTED_STATIC_EXTS.has(ext) ||
        !width ||
        !height ||
        buffer.length > MAX_ZALO_IMAGE_BYTES;

    if (needsConvert) {
        let converted = encodeViaNativeImage(buffer, resolvedPath, MAX_ZALO_DIMENSION, 88);
        if (converted && converted.data.length > MAX_ZALO_IMAGE_BYTES) {
            converted = encodeViaNativeImage(buffer, resolvedPath, FALLBACK_ZALO_DIMENSION, 75) || converted;
        }
        if (converted && converted.width > 0 && converted.height > 0) {
            if (converted.data.length > 10 * 1024 * 1024) {
                throw new Error(tr('Ảnh sau khi nén vẫn vượt quá giới hạn 10 MB của Zalo.'));
            }
            return {
                data: converted.data,
                filename: toJpgFilename(baseName),
                metadata: {
                    totalSize: converted.data.length,
                    width: converted.width,
                    height: converted.height,
                },
                resolvedPath,
                isGif: false,
                converted: true,
            };
        }
        if (!SUPPORTED_STATIC_EXTS.has(ext)) {
            throw new Error(tr('Định dạng {{v1}} không được Zalo gửi dưới dạng ảnh — vui lòng chuyển sang JPG hoặc PNG.', {
                v1: ext || tr('không có phần mở rộng'),
            }));
        }
        if (!width || !height) {
            throw new Error(tr('Không đọc được kích thước ảnh. Vui lòng dùng JPG, PNG hoặc WebP hợp lệ'));
        }
        if (buffer.length > 10 * 1024 * 1024) {
            throw new Error(tr('Ảnh vượt quá giới hạn 10 MB của Zalo.'));
        }
    }

    const safeExt = ext || '.jpg';
    const safeFilename = (path.extname(baseName) ? baseName : `${baseName}${safeExt}`) as `${string}.${string}`;
    return {
        data: buffer,
        filename: safeFilename,
        metadata: { totalSize: buffer.length, width, height },
        resolvedPath,
        isGif: false,
        converted: false,
    };
}
