/**
 * StorageOptimizerService.ts
 * Smart Disk & SQLite Storage Optimizer for multi-GB databases (>3 GB) and heavy MMO/community media caches:
 *  - Analyzes SQLite DB, WAL, SHM, and media cache footprint (including breakdown of files >30/60/90 days
 *    and media belonging to muted / "Khác" conversations).
 *  - Safely purges ONLY old/muted cached media files on disk while keeping 100% of text message history intact.
 *  - Runs safe `PRAGMA wal_checkpoint(TRUNCATE)`, `PRAGMA optimize`, and optional `VACUUM` on demand.
 */
import * as fs from 'fs';
import * as path from 'path';
import { app } from 'electron';
import DatabaseService from '../database/DatabaseService';
import Logger from '../../utils/Logger';

export interface StorageAnalysis {
  dbPath: string;
  dbSizeBytes: number;
  walSizeBytes: number;
  shmSizeBytes: number;
  mediaDir: string;
  mediaTotalBytes: number;
  mediaFileCount: number;
  mediaOlder30dBytes: number;
  mediaOlder30dCount: number;
  mediaOlder60dBytes: number;
  mediaOlder90dBytes: number;
  othersMutedMediaBytes: number;
  othersMutedMediaCount: number;
  totalMessages: number;
  totalContacts: number;
  analyzedAt: number;
}

function safeFileSize(p: string): number {
  try {
    return fs.existsSync(p) ? fs.statSync(p).size : 0;
  } catch {
    return 0;
  }
}

class StorageOptimizerService {
  private static instance: StorageOptimizerService;

  public static getInstance(): StorageOptimizerService {
    if (!StorageOptimizerService.instance) {
      StorageOptimizerService.instance = new StorageOptimizerService();
    }
    return StorageOptimizerService.instance;
  }

  private getMediaRoot(): string {
    return path.join(app.getPath('userData'), 'media');
  }

  /** Collect local file paths associated with muted or "Khác" conversations without scanning millions of messages. */
  private async collectMutedOrOthersMediaPaths(): Promise<Set<string>> {
    const db = DatabaseService.getInstance();
    const paths = new Set<string>();
    try {
      const mutedContacts = db.query<{ owner_zalo_id: string; contact_id: string }>(
        `SELECT owner_zalo_id, contact_id FROM contacts
         WHERE COALESCE(is_in_others, 0) = 1 OR COALESCE(is_muted, 0) = 1
         ORDER BY last_message_time DESC
         LIMIT 120`,
      );
      let checked = 0;
      for (const c of mutedContacts || []) {
        const rows = db.query<{ local_paths: string }>(
          `SELECT local_paths FROM messages
           WHERE owner_zalo_id = ? AND thread_id = ?
           ORDER BY timestamp DESC, msg_id DESC
           LIMIT 30`,
          [c.owner_zalo_id, c.contact_id],
        );
        for (const r of rows || []) {
          if (!r.local_paths || r.local_paths === '{}') continue;
          try {
            const obj = JSON.parse(r.local_paths);
            if (obj && typeof obj === 'object') {
              for (const v of Object.values(obj)) {
                if (typeof v === 'string' && v.trim()) paths.add(path.resolve(v));
              }
            }
          } catch {}
        }
        checked++;
        if (checked % 8 === 0) {
          await new Promise((r) => setImmediate(r));
        }
      }
    } catch {}
    return paths;
  }

  private async walkDirFilesAsync(
    dir: string,
    out: Array<{ fullPath: string; size: number; mtimeMs: number }>,
    cap = 50_000,
  ): Promise<void> {
    if (out.length >= cap) return;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    let step = 0;
    for (const entry of entries) {
      if (out.length >= cap) break;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '_avatars') continue;
        await this.walkDirFilesAsync(fullPath, out, cap);
      } else if (entry.isFile()) {
        try {
          const st = await fs.promises.stat(fullPath);
          out.push({ fullPath: path.resolve(fullPath), size: st.size, mtimeMs: st.mtimeMs });
        } catch {}
      }
      step++;
      if (step % 100 === 0) {
        await new Promise((r) => setImmediate(r));
      }
    }
  }

  public async analyzeStorage(): Promise<StorageAnalysis> {
    const db = DatabaseService.getInstance();
    const dbPath = (db as any).getDbPath?.() || path.join(app.getPath('userData'), 'Zago Care-tool.db');
    const mediaDir = this.getMediaRoot();
    const files: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
    await this.walkDirFilesAsync(mediaDir, files);

    const mutedSet = await this.collectMutedOrOthersMediaPaths();
    const now = Date.now();
    const d30 = now - 30 * 86400_000;
    const d60 = now - 60 * 86400_000;
    const d90 = now - 90 * 86400_000;

    let mediaTotalBytes = 0;
    let mediaOlder30dBytes = 0;
    let mediaOlder30dCount = 0;
    let mediaOlder60dBytes = 0;
    let mediaOlder90dBytes = 0;
    let othersMutedMediaBytes = 0;
    let othersMutedMediaCount = 0;

    for (const f of files) {
      mediaTotalBytes += f.size;
      if (f.mtimeMs < d30) { mediaOlder30dBytes += f.size; mediaOlder30dCount++; }
      if (f.mtimeMs < d60) mediaOlder60dBytes += f.size;
      if (f.mtimeMs < d90) mediaOlder90dBytes += f.size;
      if (mutedSet.has(f.fullPath)) {
        othersMutedMediaBytes += f.size;
        othersMutedMediaCount++;
      }
    }

    let totalMessages = 0;
    let totalContacts = 0;
    try {
      totalMessages = Number(db.queryOne<any>(`SELECT COALESCE(MAX(rowid), 0) AS n FROM messages`)?.n || 0);
      totalContacts = Number(db.queryOne<any>(`SELECT COUNT(*) AS n FROM contacts`)?.n || 0);
    } catch {}

    return {
      dbPath,
      dbSizeBytes: safeFileSize(dbPath),
      walSizeBytes: safeFileSize(`${dbPath}-wal`),
      shmSizeBytes: safeFileSize(`${dbPath}-shm`),
      mediaDir,
      mediaTotalBytes,
      mediaFileCount: files.length,
      mediaOlder30dBytes,
      mediaOlder30dCount,
      mediaOlder60dBytes,
      mediaOlder90dBytes,
      othersMutedMediaBytes,
      othersMutedMediaCount,
      totalMessages,
      totalContacts,
      analyzedAt: now,
    };
  }

  /**
   * Clean cached media files without touching ANY text message history in SQLite.
   */
  public async cleanMediaCache(opts: { olderThanDays?: number; othersAndMutedOnly?: boolean }): Promise<{
    success: boolean;
    deletedFiles: number;
    freedBytes: number;
  }> {
    const mediaDir = this.getMediaRoot();
    const files: Array<{ fullPath: string; size: number; mtimeMs: number }> = [];
    await this.walkDirFilesAsync(mediaDir, files);

    const mutedSet = opts.othersAndMutedOnly ? await this.collectMutedOrOthersMediaPaths() : null;
    const cutoff = opts.olderThanDays && opts.olderThanDays > 0
      ? Date.now() - opts.olderThanDays * 86400_000
      : 0;

    let deletedFiles = 0;
    let freedBytes = 0;

    for (const f of files) {
      if (mutedSet && !mutedSet.has(f.fullPath)) continue;
      if (cutoff > 0 && f.mtimeMs >= cutoff) continue;
      try {
        await fs.promises.unlink(f.fullPath);
        deletedFiles++;
        freedBytes += f.size;
        if (deletedFiles % 50 === 0) await new Promise((r) => setImmediate(r));
      } catch {}
    }

    Logger.log(`[StorageOptimizer] Cleaned ${deletedFiles} media files (${(freedBytes / (1024 * 1024)).toFixed(1)} MB freed)`);
    return { success: true, deletedFiles, freedBytes };
  }

  /**
   * Run safe SQLite maintenance (WAL TRUNCATE + PRAGMA optimize, plus optional full VACUUM).
   */
  public optimizeDatabase(opts?: { vacuum?: boolean }): {
    success: boolean;
    beforeBytes: number;
    afterBytes: number;
    durationMs: number;
    error?: string;
  } {
    const t0 = Date.now();
    const db = DatabaseService.getInstance();
    const dbPath = (db as any).getDbPath?.() || path.join(app.getPath('userData'), 'Zago Care-tool.db');
    const beforeBytes = safeFileSize(dbPath) + safeFileSize(`${dbPath}-wal`);
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.exec('PRAGMA optimize;');
      if (opts?.vacuum) {
        db.exec('VACUUM;');
        db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      }
      const afterBytes = safeFileSize(dbPath) + safeFileSize(`${dbPath}-wal`);
      return { success: true, beforeBytes, afterBytes, durationMs: Date.now() - t0 };
    } catch (err: any) {
      return { success: false, beforeBytes, afterBytes: beforeBytes, durationMs: Date.now() - t0, error: err?.message || String(err) };
    }
  }
}

export default StorageOptimizerService;
