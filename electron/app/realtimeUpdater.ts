import { app, BrowserWindow, ipcMain } from 'electron';
import * as crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import axios from 'axios';
import { autoUpdater } from 'electron-updater';
import Logger from '../../src/utils/Logger';
import { safeSend } from '../../src/utils/electron/safeSend';

export type UpdateSourceMode = 'auto' | 'gotekit' | 'gomediait';

interface RepoTarget {
  id: 'gotekit' | 'gomediait';
  owner: string;
  repo: string;
}

interface YmlFileEntry {
  url: string;
  sha512?: string;
  size?: number;
}

interface ParsedLatestYml {
  version: string;
  files: YmlFileEntry[];
}

interface MacAvailableUpdate {
  version: string;
  repo: RepoTarget;
  zipUrl: string;
  zipFileName: string;
  sha512?: string;
  size?: number;
  releaseNotes?: string;
}

interface MacDownloadedUpdate {
  version: string;
  repo: RepoTarget;
  extractedAppPath: string;
  stagingDir: string;
}

const REPOS: Record<'gotekit' | 'gomediait', RepoTarget> = {
  gotekit: { id: 'gotekit', owner: 'GoTekIT', repo: 'zago-care' },
  gomediait: { id: 'gomediait', owner: 'gomediait', repo: 'zago-full-app' },
};

const REALTIME_CHECK_INTERVAL_MINUTES = 15;
const REALTIME_CHECK_INTERVAL_MS = REALTIME_CHECK_INTERVAL_MINUTES * 60 * 1000;
const STAGING_ROOT_DIR = 'zago-care-updater';

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

/**
 * Lightweight parser for electron-builder latest.yml / latest-mac.yml.
 * Avoids external YAML dependencies and works offline/in packaged asar.
 */
export function parseLatestYml(yamlText: string): ParsedLatestYml | null {
  const versionMatch = yamlText.match(/^version:\s*['"]?([^\s'"]+)['"]?\s*$/m);
  if (!versionMatch) return null;
  const version = versionMatch[1].replace(/^v/i, '').trim();
  if (!version) return null;

  const files: YmlFileEntry[] = [];
  const lines = yamlText.split(/\r?\n/);
  let current: YmlFileEntry | null = null;
  let inFiles = false;

  for (const rawLine of lines) {
    if (/^files:\s*$/.test(rawLine)) {
      inFiles = true;
      continue;
    }
    if (inFiles && /^\S/.test(rawLine)) {
      // Exited top-level files: section
      if (current) {
        files.push(current);
        current = null;
      }
      inFiles = false;
      continue;
    }
    if (!inFiles) continue;

    const urlMatch = rawLine.match(/^\s*-\s*url:\s*['"]?(.+?)['"]?\s*$/);
    if (urlMatch) {
      if (current) files.push(current);
      current = { url: urlMatch[1].trim() };
      continue;
    }
    if (!current) continue;

    const shaMatch = rawLine.match(/^\s+sha512:\s*['"]?([^\s'"]+)['"]?\s*$/);
    if (shaMatch) {
      current.sha512 = shaMatch[1].trim();
      continue;
    }
    const sizeMatch = rawLine.match(/^\s+size:\s*(\d+)\s*$/);
    if (sizeMatch) {
      current.size = parseInt(sizeMatch[1], 10);
    }
  }
  if (current) files.push(current);

  return { version, files };
}

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'Zago Care-config.json');
}

function readUpdateSource(): UpdateSourceMode {
  try {
    const cfgPath = getConfigPath();
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg.updateSource === 'gotekit' || cfg.updateSource === 'gomediait' || cfg.updateSource === 'auto') {
        return cfg.updateSource;
      }
    }
  } catch {}
  return 'auto';
}

function writeUpdateSource(source: UpdateSourceMode): void {
  try {
    const cfgPath = getConfigPath();
    let cfg: Record<string, any> = {};
    if (fs.existsSync(cfgPath)) {
      try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch {}
    }
    cfg.updateSource = source;
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  } catch (err: any) {
    Logger.warn(`[AutoUpdate] Could not persist updateSource: ${err?.message || err}`);
  }
}

function getUserAgent(): string {
  return `ZagoCare/${app.getVersion()} (${process.platform}; ${process.arch})`;
}

/**
 * Fetch latest.yml / latest-mac.yml directly from GitHub Release CDN.
 * Avoids GitHub REST API's 60 req/hr per-IP rate limit for offices with many users.
 */
async function fetchLatestYml(target: RepoTarget): Promise<ParsedLatestYml | null> {
  const ymlName = process.platform === 'darwin' ? 'latest-mac.yml' : 'latest.yml';
  const ymlUrl = `https://github.com/${target.owner}/${target.repo}/releases/latest/download/${ymlName}`;
  try {
    const res = await axios.get<string>(ymlUrl, {
      timeout: 8000,
      maxRedirects: 10,
      responseType: 'text',
      headers: { 'User-Agent': getUserAgent() },
    });
    if (typeof res.data === 'string') {
      const parsed = parseLatestYml(res.data);
      if (parsed) return parsed;
    }
  } catch {
    // Fall back to GitHub Releases API below
  }

  try {
    const res = await axios.get(
      `https://api.github.com/repos/${target.owner}/${target.repo}/releases/latest`,
      {
        timeout: 6000,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': getUserAgent(),
        },
      },
    );
    const version = String(res.data?.tag_name || '').replace(/^v/i, '').trim();
    if (!version) return null;
    const assets: any[] = Array.isArray(res.data?.assets) ? res.data.assets : [];
    const files: YmlFileEntry[] = assets.map((a) => ({
      url: String(a.browser_download_url || a.name || ''),
      size: typeof a.size === 'number' ? a.size : undefined,
    }));
    return { version, files };
  } catch {
    return null;
  }
}

async function resolveTargetRepo(source: UpdateSourceMode): Promise<{ target: RepoTarget; yml: ParsedLatestYml | null }> {
  if (source === 'gotekit') {
    const yml = await fetchLatestYml(REPOS.gotekit);
    return { target: REPOS.gotekit, yml };
  }
  if (source === 'gomediait') {
    const yml = await fetchLatestYml(REPOS.gomediait);
    return { target: REPOS.gomediait, yml };
  }

  // 'auto': check both GoTekIT/zago-care and gomediait/zago-full-app in parallel,
  // pick whichever has the newest SemVer release (prefer GoTekIT on tie).
  const [gotekYml, gomediaYml] = await Promise.all([
    fetchLatestYml(REPOS.gotekit),
    fetchLatestYml(REPOS.gomediait),
  ]);

  if (gotekYml && gomediaYml) {
    return compareSemver(gomediaYml.version, gotekYml.version) > 0
      ? { target: REPOS.gomediait, yml: gomediaYml }
      : { target: REPOS.gotekit, yml: gotekYml };
  }
  if (gotekYml) return { target: REPOS.gotekit, yml: gotekYml };
  if (gomediaYml) return { target: REPOS.gomediait, yml: gomediaYml };
  return { target: REPOS.gotekit, yml: null };
}

function selectMacZipForArch(yml: ParsedLatestYml, target: RepoTarget, arch: string): MacAvailableUpdate | null {
  const zips = yml.files.filter((f) => /\.zip$/i.test(f.url));
  if (zips.length === 0) return null;

  const preferredSuffix = arch === 'arm64' ? '-arm64.zip' : '-x64.zip';
  let chosen = zips.find((f) => f.url.toLowerCase().endsWith(preferredSuffix));

  // Fallback: match arch token anywhere in filename, or single universal zip
  if (!chosen) {
    chosen = zips.find((f) => f.url.toLowerCase().includes(arch.toLowerCase()));
  }
  if (!chosen && arch === 'x64') {
    chosen = zips.find((f) => !f.url.toLowerCase().includes('arm64'));
  }
  if (!chosen && zips.length === 1) {
    chosen = zips[0];
  }
  if (!chosen) return null;

  const isAbsoluteUrl = /^https?:\/\//i.test(chosen.url);
  const zipFileName = path.basename(chosen.url.split('?')[0]);
  const zipUrl = isAbsoluteUrl
    ? chosen.url
    : `https://github.com/${target.owner}/${target.repo}/releases/download/v${yml.version}/${encodeURIComponent(chosen.url)}`;

  return {
    version: yml.version,
    repo: target,
    zipUrl,
    zipFileName,
    sha512: chosen.sha512,
    size: chosen.size,
  };
}

function execFileAsync(file: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || stdout || err.message || '').trim();
        reject(new Error(detail || `${file} failed`));
        return;
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

function findExtractedAppBundle(extractDir: string): string | null {
  const direct = path.join(extractDir, 'Zago Care.app');
  if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) {
    return direct;
  }
  try {
    const entries = fs.readdirSync(extractDir);
    const appDir = entries.find((e) => e.endsWith('.app'));
    if (appDir) {
      const full = path.join(extractDir, appDir);
      if (fs.statSync(full).isDirectory()) return full;
    }
  } catch {}
  return null;
}

function resolveMacTargetAppPath(): string {
  // process.execPath is e.g. /Applications/Zago Care.app/Contents/MacOS/Zago Care
  const candidate = path.resolve(process.execPath, '../../..');
  const isReadOnlyLocation =
    candidate.startsWith('/Volumes/') ||
    candidate.includes('/AppTranslocation/');

  if (candidate.endsWith('.app') && !isReadOnlyLocation) {
    return candidate;
  }
  return '/Applications/Zago Care.app';
}

function buildMacSwapScript(): string {
  return `#!/bin/sh
set -u
PID="$1"
NEW_APP="$2"
TARGET_APP="$3"
STAGING_DIR="$4"
LOG_FILE="$STAGING_DIR/update.log"
PARENT_DIR="$(dirname "$TARGET_APP")"
BACKUP_APP="\${TARGET_APP}.zago-backup"

# 1. Wait up to 20s for Zago Care to exit cleanly (flushing SQLite & closing sockets)
i=0
while kill -0 "$PID" 2>/dev/null; do
  sleep 0.25
  i=$((i + 1))
  if [ "$i" -ge 80 ]; then
    break
  fi
done
sleep 0.4

swap_apps() {
  rm -rf "$BACKUP_APP" 2>>"$LOG_FILE" || true
  if [ -e "$TARGET_APP" ]; then
    if ! mv "$TARGET_APP" "$BACKUP_APP" 2>>"$LOG_FILE"; then
      return 1
    fi
  fi

  if mv "$NEW_APP" "$TARGET_APP" 2>>"$LOG_FILE"; then
    rm -rf "$BACKUP_APP" 2>>"$LOG_FILE" || true
    /usr/bin/xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true
    /usr/bin/touch "$TARGET_APP" 2>/dev/null || true
    return 0
  else
    if [ -e "$BACKUP_APP" ]; then
      mv "$BACKUP_APP" "$TARGET_APP" 2>>"$LOG_FILE" || true
    fi
    return 1
  fi
}

NEED_ADMIN=0
if [ ! -w "$PARENT_DIR" ]; then
  NEED_ADMIN=1
elif [ -e "$TARGET_APP" ] && [ ! -w "$TARGET_APP" ]; then
  NEED_ADMIN=1
fi

SWAP_OK=0
if [ "$NEED_ADMIN" -eq 0 ]; then
  if swap_apps; then
    SWAP_OK=1
  fi
else
  # Non-writable /Applications: prompt standard macOS administrator dialog
  ADMIN_HELPER="$STAGING_DIR/admin-swap.sh"
  cat > "$ADMIN_HELPER" << 'EOF_ADMIN'
#!/bin/sh
NEW_APP="$1"
TARGET_APP="$2"
BACKUP_APP="\${TARGET_APP}.zago-backup"
rm -rf "$BACKUP_APP" 2>/dev/null || true
if [ -e "$TARGET_APP" ]; then
  mv "$TARGET_APP" "$BACKUP_APP" || exit 1
fi
if mv "$NEW_APP" "$TARGET_APP"; then
  rm -rf "$BACKUP_APP" 2>/dev/null || true
  /usr/bin/xattr -dr com.apple.quarantine "$TARGET_APP" 2>/dev/null || true
  /usr/bin/touch "$TARGET_APP" 2>/dev/null || true
  exit 0
else
  if [ -e "$BACKUP_APP" ]; then
    mv "$BACKUP_APP" "$TARGET_APP" 2>/dev/null || true
  fi
  exit 1
fi
EOF_ADMIN
  chmod 0755 "$ADMIN_HELPER"
  if /usr/bin/osascript - "$ADMIN_HELPER" "$NEW_APP" "$TARGET_APP" << 'EOF_OSA' 2>>"$LOG_FILE"
on run argv
  set helperPath to item 1 of argv
  set newApp to item 2 of argv
  set targetApp to item 3 of argv
  do shell script (quoted form of helperPath) & " " & (quoted form of newApp) & " " & (quoted form of targetApp) with administrator privileges
end run
EOF_OSA
  then
    SWAP_OK=1
  fi
fi

# 3. Relaunch Zago Care (new version if swap succeeded, existing version on rollback)
/usr/bin/open -n "$TARGET_APP" 2>>"$LOG_FILE" || /usr/bin/open "$TARGET_APP" 2>>"$LOG_FILE" || true

if [ "$SWAP_OK" -eq 1 ]; then
  rm -rf "$STAGING_DIR" 2>/dev/null || true
fi
`;
}

function cleanupOldStagingDirs(): void {
  try {
    const root = path.join(os.tmpdir(), STAGING_ROOT_DIR);
    if (fs.existsSync(root)) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  } catch {}
}

export function setupRealtimeUpdater(
  getMainWindow: () => BrowserWindow | null,
  isDev: boolean,
  onBeforeQuitInstall?: () => void,
): void {
  let sourceMode: UpdateSourceMode = readUpdateSource();
  let activeTarget: RepoTarget = sourceMode === 'gomediait' ? REPOS.gomediait : REPOS.gotekit;
  let lastCheckedAt: number | null = null;
  let isChecking = false;
  let isDownloading = false;
  let hasDownloadedUpdate = false;

  // macOS direct-update state
  let macAvailable: MacAvailableUpdate | null = null;
  let macDownloaded: MacDownloadedUpdate | null = null;

  const isMac = process.platform === 'darwin';
  const getActiveRepoSlug = () => `${activeTarget.owner}/${activeTarget.repo}`;

  const sendToRenderer = (channel: string, payload?: any) => {
    try {
      const win = getMainWindow();
      safeSend(win, channel, payload);
    } catch {}
  };

  const emitChecked = () => {
    sendToRenderer('update:checked', {
      checkedAt: lastCheckedAt,
      activeRepo: getActiveRepoSlug(),
      source: sourceMode,
    });
  };

  if (!isDev && isMac) {
    cleanupOldStagingDirs();
  }

  const runRealtimeCheck = async (reason: string) => {
    if (isChecking) return;
    // Never clobber an active download or ready-to-install update from background polling
    if ((isDownloading || hasDownloadedUpdate) && reason === 'realtime-interval') {
      return;
    }

    isChecking = true;
    try {
      const resolved = await resolveTargetRepo(sourceMode);
      activeTarget = resolved.target;
      lastCheckedAt = Date.now();
      emitChecked();

      if (isDev) {
        Logger.info(`[AutoUpdate] Dev mode check (${reason}) → resolved repo ${getActiveRepoSlug()}`);
        sendToRenderer('update:not-available');
        return;
      }

      if (isMac) {
        // Direct macOS updater (works on unsigned / ad-hoc signed Intel & Apple Silicon builds)
        const yml = resolved.yml;
        if (!yml) {
          throw new Error('Không thể đọc thông tin phiên bản mới nhất từ máy chủ');
        }
        const currentVersion = app.getVersion();
        Logger.info(
          `[AutoUpdate] macOS direct check (${reason}): current=${currentVersion}, remote=${yml.version}, repo=${getActiveRepoSlug()}, arch=${process.arch}`,
        );

        if (compareSemver(yml.version, currentVersion) > 0) {
          const candidate = selectMacZipForArch(yml, activeTarget, process.arch);
          if (!candidate) {
            throw new Error(`Không tìm thấy gói cập nhật macOS (${process.arch}) cho v${yml.version}`);
          }
          macAvailable = candidate;
          if (macDownloaded && macDownloaded.version === candidate.version && fs.existsSync(macDownloaded.extractedAppPath)) {
            sendToRenderer('update:downloaded', {
              version: candidate.version,
              repo: getActiveRepoSlug(),
              arch: process.arch,
            });
          } else {
            sendToRenderer('update:available', {
              version: candidate.version,
              releaseNotes: '',
              repo: getActiveRepoSlug(),
              arch: process.arch,
            });
          }
        } else {
          macAvailable = null;
          sendToRenderer('update:not-available');
        }
        return;
      }

      // Windows / Linux: use electron-updater (NSIS silent auto-update on Windows)
      autoUpdater.setFeedURL({
        provider: 'github',
        owner: activeTarget.owner,
        repo: activeTarget.repo,
      });

      Logger.info(`[AutoUpdate] Checking (${reason}) from ${getActiveRepoSlug()} (source=${sourceMode})`);
      await autoUpdater.checkForUpdates();
    } catch (err: any) {
      Logger.error(`[AutoUpdate] Check failed (${reason}): ${err?.message || err}`);
      sendToRenderer('update:error', {
        message: err?.message || 'Không thể kiểm tra cập nhật',
        platform: process.platform,
      });
    } finally {
      isChecking = false;
    }
  };

  const downloadMacUpdateDirectly = async () => {
    if (isDownloading) return;
    if (!macAvailable) {
      await runRealtimeCheck('download-trigger');
      if (!macAvailable) return;
    }

    const targetUpdate = macAvailable;
    isDownloading = true;
    hasDownloadedUpdate = false;
    macDownloaded = null;

    const stagingRoot = path.join(os.tmpdir(), STAGING_ROOT_DIR);
    const stagingDir = path.join(stagingRoot, `v${targetUpdate.version}-${process.arch}-${Date.now()}`);
    const zipPath = path.join(stagingDir, targetUpdate.zipFileName);
    const extractDir = path.join(stagingDir, 'extracted');

    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    try {
      fs.mkdirSync(extractDir, { recursive: true });
      Logger.info(`[AutoUpdate] macOS downloading ${targetUpdate.zipUrl} → ${zipPath}`);

      const response = await axios.get(targetUpdate.zipUrl, {
        responseType: 'stream',
        maxRedirects: 10,
        timeout: 60_000,
        headers: { 'User-Agent': getUserAgent() },
      });

      const contentLength = parseInt(String(response.headers['content-length'] || '0'), 10);
      const totalBytes = contentLength > 0 ? contentLength : (targetUpdate.size || 0);
      const hash = crypto.createHash('sha512');
      const writer = fs.createWriteStream(zipPath);

      let transferred = 0;
      const startedAt = Date.now();
      let lastEmitAt = 0;

      await new Promise<void>((resolve, reject) => {
        const stream = response.data as NodeJS.ReadableStream;

        const onError = (err: Error) => {
          try { writer.destroy(); } catch {}
          reject(err);
        };

        stream.on('data', (chunk: Buffer) => {
          transferred += chunk.length;
          hash.update(chunk);

          const now = Date.now();
          if (now - lastEmitAt >= 250 || (totalBytes > 0 && transferred >= totalBytes)) {
            lastEmitAt = now;
            const elapsedSec = Math.max((now - startedAt) / 1000, 0.1);
            const bytesPerSecond = Math.round(transferred / elapsedSec);
            const percent = totalBytes > 0
              ? Math.min(99, Math.round((transferred / totalBytes) * 100))
              : 0;
            sendToRenderer('update:progress', {
              percent,
              bytesPerSecond,
              total: totalBytes,
              transferred,
              phase: 'downloading',
            });
          }
        });

        stream.on('error', onError);
        writer.on('error', onError);
        writer.on('finish', () => resolve());
        stream.pipe(writer);
      });

      // Phase 2: Verify SHA-512 integrity
      sendToRenderer('update:progress', {
        percent: 99,
        bytesPerSecond: 0,
        total: totalBytes || transferred,
        transferred,
        phase: 'verifying',
      });

      if (targetUpdate.sha512) {
        const actualSha512 = hash.digest('base64');
        if (actualSha512 !== targetUpdate.sha512) {
          throw new Error('Gói cập nhật tải về không khớp mã kiểm tra SHA-512. Vui lòng thử lại.');
        }
      }

      // Phase 3: Extract .app bundle with macOS built-in ditto (preserves symlinks, ad-hoc signature & permissions)
      sendToRenderer('update:progress', {
        percent: 100,
        bytesPerSecond: 0,
        total: totalBytes || transferred,
        transferred,
        phase: 'extracting',
      });

      // Keep UI stall timer alive while ditto extracts on slower Intel Macs
      heartbeatTimer = setInterval(() => {
        sendToRenderer('update:progress', {
          percent: 100,
          bytesPerSecond: 0,
          total: totalBytes || transferred,
          transferred,
          phase: 'extracting',
        });
      }, 5000);

      await execFileAsync('/usr/bin/ditto', ['-xk', zipPath, extractDir]);

      const extractedAppPath = findExtractedAppBundle(extractDir);
      if (!extractedAppPath) {
        throw new Error('Không tìm thấy tệp Zago Care.app trong gói cập nhật');
      }

      const executablePath = path.join(extractedAppPath, 'Contents', 'MacOS', 'Zago Care');
      if (!fs.existsSync(executablePath)) {
        throw new Error('Gói cập nhật Zago Care.app không hợp lệ (thiếu tệp thực thi)');
      }

      // Clear quarantine attribute early so relaunch never triggers Gatekeeper "damaged" warning
      try {
        await execFileAsync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', extractedAppPath]);
      } catch {
        // Ignore if attribute is absent
      }

      // Delete zip archive right away to free disk space before swap
      try { fs.unlinkSync(zipPath); } catch {}

      macDownloaded = {
        version: targetUpdate.version,
        repo: targetUpdate.repo,
        extractedAppPath,
        stagingDir,
      };
      hasDownloadedUpdate = true;

      Logger.info(`[AutoUpdate] macOS v${targetUpdate.version} downloaded & extracted at ${extractedAppPath}`);
      sendToRenderer('update:downloaded', {
        version: targetUpdate.version,
        repo: `${targetUpdate.repo.owner}/${targetUpdate.repo.repo}`,
        arch: process.arch,
      });
    } catch (err: any) {
      Logger.error(`[AutoUpdate] macOS direct download failed: ${err?.message || err}`);
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
      sendToRenderer('update:error', {
        message: err?.message || 'Không thể tải và giải nén bản cập nhật',
        platform: process.platform,
      });
    } finally {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      isDownloading = false;
    }
  };

  const installMacUpdateDirectly = () => {
    if (!macDownloaded || !fs.existsSync(macDownloaded.extractedAppPath)) {
      sendToRenderer('update:error', {
        message: 'Bản cập nhật chưa sẵn sàng. Vui lòng tải lại.',
        platform: process.platform,
      });
      return;
    }

    try {
      const targetAppPath = resolveMacTargetAppPath();
      const scriptPath = path.join(macDownloaded.stagingDir, 'apply-update.sh');
      fs.writeFileSync(scriptPath, buildMacSwapScript(), { mode: 0o755 });

      Logger.info(
        `[AutoUpdate] macOS applying v${macDownloaded.version}: ${macDownloaded.extractedAppPath} → ${targetAppPath}`,
      );

      const child = spawn(
        '/bin/sh',
        [
          scriptPath,
          String(process.pid),
          macDownloaded.extractedAppPath,
          targetAppPath,
          macDownloaded.stagingDir,
        ],
        {
          detached: true,
          stdio: 'ignore',
        },
      );
      child.unref();

      // Ensure main window close handler does not intercept quit (minimize to tray)
      onBeforeQuitInstall?.();
      app.quit();
      // Safety fallback in case a background service delays quit
      setTimeout(() => app.exit(0), 6000).unref();
    } catch (err: any) {
      Logger.error(`[AutoUpdate] macOS install launch failed: ${err?.message || err}`);
      sendToRenderer('update:error', {
        message: err?.message || 'Không thể khởi chạy trình cập nhật',
        platform: process.platform,
      });
    }
  };

  if (!isDev) {
    if (!isMac) {
      autoUpdater.autoDownload = false;
      autoUpdater.autoInstallOnAppQuit = true;

      autoUpdater.on('update-available', (info) => {
        sendToRenderer('update:available', {
          version: info.version,
          releaseNotes: info.releaseNotes,
          repo: getActiveRepoSlug(),
          arch: process.arch,
        });
      });

      autoUpdater.on('download-progress', (progress) => {
        isDownloading = true;
        sendToRenderer('update:progress', {
          percent: Math.round(progress.percent),
          bytesPerSecond: progress.bytesPerSecond,
          total: progress.total,
          transferred: progress.transferred,
          phase: 'downloading',
        });
      });

      autoUpdater.on('update-downloaded', (info) => {
        isDownloading = false;
        hasDownloadedUpdate = true;
        sendToRenderer('update:downloaded', {
          version: info.version,
          repo: getActiveRepoSlug(),
          arch: process.arch,
        });
      });

      autoUpdater.on('update-not-available', () => {
        sendToRenderer('update:not-available');
      });

      autoUpdater.on('error', (err) => {
        isDownloading = false;
        Logger.error(`[AutoUpdate] Error: ${err.message}`);
        sendToRenderer('update:error', {
          message: err.message,
          platform: process.platform,
        });
      });
    }

    // Check as soon as renderer is ready (fallback after 10s), then every 15 minutes realtime
    let initialDone = false;
    ipcMain.once('update:renderer-ready', () => {
      if (initialDone) return;
      initialDone = true;
      void runRealtimeCheck('renderer-ready');
    });
    setTimeout(() => {
      if (!initialDone) {
        initialDone = true;
        void runRealtimeCheck('startup-fallback');
      }
    }, 10_000);
    setInterval(() => {
      void runRealtimeCheck('realtime-interval');
    }, REALTIME_CHECK_INTERVAL_MS);
  }

  ipcMain.handle('update:getConfig', () => ({
    source: sourceMode,
    activeRepo: getActiveRepoSlug(),
    lastCheckedAt,
    intervalMinutes: REALTIME_CHECK_INTERVAL_MINUTES,
  }));

  ipcMain.handle('update:setSource', async (_event, nextSource: UpdateSourceMode) => {
    if (nextSource !== 'auto' && nextSource !== 'gotekit' && nextSource !== 'gomediait') {
      return { success: false, source: sourceMode, activeRepo: getActiveRepoSlug() };
    }
    sourceMode = nextSource;
    writeUpdateSource(sourceMode);
    const resolved = await resolveTargetRepo(sourceMode);
    activeTarget = resolved.target;
    emitChecked();
    void runRealtimeCheck('source-changed');
    return { success: true, source: sourceMode, activeRepo: getActiveRepoSlug() };
  });

  ipcMain.on('update:check', () => {
    void runRealtimeCheck('manual');
  });

  ipcMain.on('update:download', () => {
    if (isDev) return;
    if (isMac) {
      void downloadMacUpdateDirectly();
    } else if (!isDownloading) {
      isDownloading = true;
      void autoUpdater.downloadUpdate().catch((err: any) => {
        isDownloading = false;
        Logger.error(`[AutoUpdate] downloadUpdate failed: ${err?.message || err}`);
        sendToRenderer('update:error', {
          message: err?.message || 'Không thể tải bản cập nhật',
          platform: process.platform,
        });
      });
    }
  });

  ipcMain.on('update:install', () => {
    if (isDev) return;
    if (isMac) {
      installMacUpdateDirectly();
    } else {
      // Silent NSIS install (/S) + automatic relaunch (isForceRunAfter = true)
      onBeforeQuitInstall?.();
      autoUpdater.quitAndInstall(true, true);
    }
  });
}
