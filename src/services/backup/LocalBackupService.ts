/**
 * LocalBackupService.ts (ZAGO15 #11)
 * Local automated SQLite backup, SHA-256 checksum manifest, standalone dry-run verification
 * (`SHA-256` + `PRAGMA integrity_check` + `PRAGMA foreign_key_check` + row counts),
 * safe restore with pre-restore snapshot, and one-click rollback management.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import Database from 'better-sqlite3';
import Logger from '../../utils/Logger';

export interface BackupMeta {
  fileName: string;
  filePath: string;
  createdAt: number;
  sizeBytes: number;
  sha256: string;
  rowCounts: Record<string, number>;
  sourceDbPath: string;
}

export interface BackupVerifyReport {
  ok: boolean;
  filePath: string;
  sha256Expected?: string;
  sha256Actual: string;
  sha256Match: boolean;
  integrityCheck: string;
  foreignKeyErrors: number;
  rowCounts: Record<string, number>;
  rowCountMismatches: Array<{ table: string; expected: number; actual: number }>;
  error?: string;
}

export interface LocalBackupConfig {
  enabled: boolean;
  intervalHours: number;
  keepCount: number;
  backupDir: string;
}

const TRACKED_TABLES = ['accounts', 'contacts', 'messages', 'crm_campaigns', 'crm_lead_scores', 'crm_orders'];

function sha256FileSync(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  const fd = fs.openSync(filePath, 'r');
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function collectRowCounts(dbPath: string): Record<string, number> {
  const out: Record<string, number> = {};
  const ro = new Database(dbPath, { readonly: true });
  try {
    for (const t of TRACKED_TABLES) {
      try {
        const exists = ro.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(t);
        if (!exists) continue;
        const r = ro.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number };
        out[t] = Number(r?.n) || 0;
      } catch {}
    }
  } finally {
    ro.close();
  }
  return out;
}

class LocalBackupService {
  private static instance: LocalBackupService;
  private timer: ReturnType<typeof setInterval> | null = null;
  private defaultBackupDir = path.join(os.homedir(), '.zago-care-backups');

  public static getInstance(): LocalBackupService {
    if (!LocalBackupService.instance) {
      LocalBackupService.instance = new LocalBackupService();
    }
    return LocalBackupService.instance;
  }

  public setDefaultBackupDir(dir: string): void {
    this.defaultBackupDir = dir;
  }

  public getDefaultBackupDir(): string {
    return this.defaultBackupDir;
  }

  public async createBackup(params: { sourceDbPath: string; backupDir?: string; keepCount?: number }): Promise<BackupMeta> {
    const dir = params.backupDir || this.defaultBackupDir;
    fs.mkdirSync(dir, { recursive: true });
    const ts = Date.now();
    const stamp = new Date(ts).toISOString().replace(/[:.]/g, '-');
    const fileName = `zago-backup-${stamp}.db`;
    const destPath = path.join(dir, fileName);

    const src = new Database(params.sourceDbPath, { readonly: true });
    try {
      await src.backup(destPath);
    } finally {
      src.close();
    }

    const sha256 = sha256FileSync(destPath);
    const sizeBytes = fs.statSync(destPath).size;
    const rowCounts = collectRowCounts(destPath);
    const meta: BackupMeta = {
      fileName,
      filePath: destPath,
      createdAt: ts,
      sizeBytes,
      sha256,
      rowCounts,
      sourceDbPath: params.sourceDbPath,
    };
    fs.writeFileSync(`${destPath}.meta.json`, JSON.stringify(meta, null, 2), 'utf8');

    const keep = Math.max(1, Number(params.keepCount) || 10);
    this.pruneOldBackups(dir, keep);
    Logger.log(`[LocalBackup] Created verified backup ${fileName} (${Math.round(sizeBytes / 1024)} KB, sha256=${sha256.slice(0, 12)})`);
    return meta;
  }

  public listBackups(backupDir?: string): BackupMeta[] {
    const dir = backupDir || this.defaultBackupDir;
    if (!fs.existsSync(dir)) return [];
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.db') && f.startsWith('zago-backup-'));
    const metas: BackupMeta[] = [];
    for (const f of files) {
      const full = path.join(dir, f);
      const metaPath = `${full}.meta.json`;
      if (fs.existsSync(metaPath)) {
        try {
          metas.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')));
          continue;
        } catch {}
      }
      const st = fs.statSync(full);
      metas.push({
        fileName: f,
        filePath: full,
        createdAt: st.mtimeMs,
        sizeBytes: st.size,
        sha256: '',
        rowCounts: {},
        sourceDbPath: '',
      });
    }
    return metas.sort((a, b) => b.createdAt - a.createdAt);
  }

  public pruneOldBackups(backupDir: string, keepCount: number): number {
    const list = this.listBackups(backupDir);
    let removed = 0;
    for (const old of list.slice(keepCount)) {
      try { fs.unlinkSync(old.filePath); } catch {}
      try { fs.unlinkSync(`${old.filePath}.meta.json`); } catch {}
      removed++;
    }
    return removed;
  }

  /**
   * Standalone verification WITHOUT modifying live DB:
   *  1. SHA-256 checksum vs `.meta.json`
   *  2. `PRAGMA integrity_check`
   *  3. `PRAGMA foreign_key_check`
   *  4. Table row counts vs `.meta.json`
   */
  public verifyBackup(backupPath: string): BackupVerifyReport {
    if (!fs.existsSync(backupPath)) {
      return {
        ok: false,
        filePath: backupPath,
        sha256Actual: '',
        sha256Match: false,
        integrityCheck: 'missing',
        foreignKeyErrors: 0,
        rowCounts: {},
        rowCountMismatches: [],
        error: 'Không tìm thấy tệp sao lưu',
      };
    }

    let meta: BackupMeta | null = null;
    const metaPath = `${backupPath}.meta.json`;
    if (fs.existsSync(metaPath)) {
      try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch {}
    }

    const sha256Actual = sha256FileSync(backupPath);
    const sha256Match = !meta?.sha256 || meta.sha256 === sha256Actual;

    const tmpCopy = path.join(os.tmpdir(), `zago-verify-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    let integrityCheck = 'error';
    let foreignKeyErrors = 0;
    let rowCounts: Record<string, number> = {};
    const rowCountMismatches: Array<{ table: string; expected: number; actual: number }> = [];

    try {
      fs.copyFileSync(backupPath, tmpCopy);
      const db = new Database(tmpCopy, { readonly: true });
      try {
        const ic = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
        integrityCheck = String(ic?.integrity_check || 'unknown');
        const fk = db.prepare('PRAGMA foreign_key_check').all();
        foreignKeyErrors = Array.isArray(fk) ? fk.length : 0;
      } finally {
        db.close();
      }
      rowCounts = collectRowCounts(tmpCopy);
      if (meta?.rowCounts) {
        for (const [t, exp] of Object.entries(meta.rowCounts)) {
          const act = rowCounts[t] ?? -1;
          if (act !== exp) {
            rowCountMismatches.push({ table: t, expected: exp, actual: act });
          }
        }
      }
    } catch (err: any) {
      return {
        ok: false,
        filePath: backupPath,
        sha256Expected: meta?.sha256,
        sha256Actual,
        sha256Match,
        integrityCheck,
        foreignKeyErrors,
        rowCounts,
        rowCountMismatches,
        error: err?.message || String(err),
      };
    } finally {
      try { fs.unlinkSync(tmpCopy); } catch {}
    }

    const ok = sha256Match && integrityCheck === 'ok' && rowCountMismatches.length === 0;
    return {
      ok,
      filePath: backupPath,
      sha256Expected: meta?.sha256,
      sha256Actual,
      sha256Match,
      integrityCheck,
      foreignKeyErrors,
      rowCounts,
      rowCountMismatches,
    };
  }

  /**
   * Verified restore with pre-restore rollback snapshot.
   * When `dryRun: true`, performs full verification only and NEVER modifies `targetDbPath`.
   */
  public restoreFromBackup(params: { backupPath: string; targetDbPath: string; dryRun?: boolean }): {
    ok: boolean;
    dryRun: boolean;
    verifyReport: BackupVerifyReport;
    preRestoreSnapshotPath?: string;
    error?: string;
  } {
    const verifyReport = this.verifyBackup(params.backupPath);
    if (!verifyReport.ok) {
      return {
        ok: false,
        dryRun: Boolean(params.dryRun),
        verifyReport,
        error: verifyReport.error || `Kiểm tra bản sao lưu thất bại (sha256=${verifyReport.sha256Match}, integrity=${verifyReport.integrityCheck})`,
      };
    }
    if (params.dryRun) {
      return { ok: true, dryRun: true, verifyReport };
    }

    const preRestoreSnapshotPath = `${params.targetDbPath}.before-restore-${Date.now()}`;
    const hadTarget = fs.existsSync(params.targetDbPath);
    if (hadTarget) {
      fs.copyFileSync(params.targetDbPath, preRestoreSnapshotPath);
    }
    try {
      const staged = `${params.targetDbPath}.restoring-${Date.now()}`;
      fs.copyFileSync(params.backupPath, staged);
      // Clean WAL/SHM siblings before atomic rename
      try { fs.unlinkSync(`${params.targetDbPath}-wal`); } catch {}
      try { fs.unlinkSync(`${params.targetDbPath}-shm`); } catch {}
      fs.renameSync(staged, params.targetDbPath);
      return { ok: true, dryRun: false, verifyReport, preRestoreSnapshotPath: hadTarget ? preRestoreSnapshotPath : undefined };
    } catch (err: any) {
      // Auto-rollback if swap failed
      if (hadTarget && fs.existsSync(preRestoreSnapshotPath)) {
        try { fs.copyFileSync(preRestoreSnapshotPath, params.targetDbPath); } catch {}
      }
      return { ok: false, dryRun: false, verifyReport, error: err?.message || String(err) };
    }
  }

  public listPreRestoreSnapshots(targetDbPath: string): Array<{ fileName: string; filePath: string; sizeBytes: number; createdAt: number }> {
    const dir = path.dirname(targetDbPath);
    const prefix = `${path.basename(targetDbPath)}.before-restore-`;
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
      .filter((f) => f.startsWith(prefix))
      .map((f) => {
        const full = path.join(dir, f);
        const st = fs.statSync(full);
        return { fileName: f, filePath: full, sizeBytes: st.size, createdAt: st.mtimeMs };
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  public rollbackToPreRestore(snapshotPath: string, targetDbPath: string): { ok: boolean; error?: string } {
    if (!fs.existsSync(snapshotPath)) return { ok: false, error: 'Không tìm thấy bản snapshot trước khi phục hồi' };
    try {
      try { fs.unlinkSync(`${targetDbPath}-wal`); } catch {}
      try { fs.unlinkSync(`${targetDbPath}-shm`); } catch {}
      fs.copyFileSync(snapshotPath, targetDbPath);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  public startAutoSchedule(params: { getSourceDbPath: () => string; intervalHours?: number; keepCount?: number }): void {
    this.stopAutoSchedule();
    const hours = Math.max(1, Number(params.intervalHours) || 12);
    this.timer = setInterval(() => {
      try {
        const p = params.getSourceDbPath();
        if (p && fs.existsSync(p)) {
          void this.createBackup({ sourceDbPath: p, keepCount: params.keepCount || 10 }).catch((err) => {
            Logger.warn(`[LocalBackup] scheduled backup failed: ${err?.message || err}`);
          });
        }
      } catch {}
    }, hours * 3600_000);
    (this.timer as any)?.unref?.();
  }

  public stopAutoSchedule(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export default LocalBackupService;
