import { app, BrowserWindow, ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import { autoUpdater } from 'electron-updater';
import Logger from '../../src/utils/Logger';

export type UpdateSourceMode = 'auto' | 'gotekit' | 'gomediait';

interface RepoTarget {
  id: 'gotekit' | 'gomediait';
  owner: string;
  repo: string;
}

const REPOS: Record<'gotekit' | 'gomediait', RepoTarget> = {
  gotekit: { id: 'gotekit', owner: 'GoTekIT', repo: 'zago-care' },
  gomediait: { id: 'gomediait', owner: 'gomediait', repo: 'zago-full-app' },
};

const REALTIME_CHECK_INTERVAL_MINUTES = 15;
const REALTIME_CHECK_INTERVAL_MS = REALTIME_CHECK_INTERVAL_MINUTES * 60 * 1000;

function compareSemver(a: string, b: string): number {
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

async function fetchLatestReleaseTag(target: RepoTarget): Promise<string | null> {
  try {
    const res = await axios.get(
      `https://api.github.com/repos/${target.owner}/${target.repo}/releases/latest`,
      {
        timeout: 6000,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `ZagoCare/${app.getVersion()}`,
        },
      },
    );
    const tag = String(res.data?.tag_name || '').replace(/^v/i, '').trim();
    return tag || null;
  } catch {
    return null;
  }
}

async function resolveTargetRepo(source: UpdateSourceMode): Promise<RepoTarget> {
  if (source === 'gotekit') return REPOS.gotekit;
  if (source === 'gomediait') return REPOS.gomediait;

  // 'auto': check both GoTekIT/zago-care and gomediait/zago-full-app in parallel,
  // pick whichever has the newest SemVer release (prefer GoTekIT on tie).
  const [gotekVer, gomediaVer] = await Promise.all([
    fetchLatestReleaseTag(REPOS.gotekit),
    fetchLatestReleaseTag(REPOS.gomediait),
  ]);

  if (gotekVer && gomediaVer) {
    return compareSemver(gomediaVer, gotekVer) > 0 ? REPOS.gomediait : REPOS.gotekit;
  }
  if (gotekVer) return REPOS.gotekit;
  if (gomediaVer) return REPOS.gomediait;
  return REPOS.gotekit;
}

export function setupRealtimeUpdater(
  getMainWindow: () => BrowserWindow | null,
  isDev: boolean,
): void {
  let sourceMode: UpdateSourceMode = readUpdateSource();
  let activeTarget: RepoTarget = sourceMode === 'gomediait' ? REPOS.gomediait : REPOS.gotekit;
  let lastCheckedAt: number | null = null;
  let isChecking = false;

  const getActiveRepoSlug = () => `${activeTarget.owner}/${activeTarget.repo}`;

  const emitChecked = () => {
    getMainWindow()?.webContents.send('update:checked', {
      checkedAt: lastCheckedAt,
      activeRepo: getActiveRepoSlug(),
      source: sourceMode,
    });
  };

  const runRealtimeCheck = async (reason: string) => {
    if (isChecking) return;
    isChecking = true;
    try {
      activeTarget = await resolveTargetRepo(sourceMode);
      lastCheckedAt = Date.now();
      emitChecked();

      if (isDev) {
        Logger.info(`[AutoUpdate] Dev mode check (${reason}) → resolved repo ${getActiveRepoSlug()}`);
        getMainWindow()?.webContents.send('update:not-available');
        return;
      }

      autoUpdater.setFeedURL({
        provider: 'github',
        owner: activeTarget.owner,
        repo: activeTarget.repo,
      });

      Logger.info(`[AutoUpdate] Checking (${reason}) from ${getActiveRepoSlug()} (source=${sourceMode})`);
      await autoUpdater.checkForUpdates();
    } catch (err: any) {
      Logger.error(`[AutoUpdate] Check failed (${reason}): ${err?.message || err}`);
      getMainWindow()?.webContents.send('update:error', {
        message: err?.message || 'Không thể kiểm tra cập nhật',
        platform: process.platform,
      });
    } finally {
      isChecking = false;
    }
  };

  if (!isDev) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;

    autoUpdater.on('update-available', (info) => {
      getMainWindow()?.webContents.send('update:available', {
        version: info.version,
        releaseNotes: info.releaseNotes,
        repo: getActiveRepoSlug(),
        arch: process.arch,
      });
    });

    autoUpdater.on('download-progress', (progress) => {
      getMainWindow()?.webContents.send('update:progress', {
        percent: Math.round(progress.percent),
        bytesPerSecond: progress.bytesPerSecond,
        total: progress.total,
        transferred: progress.transferred,
      });
    });

    autoUpdater.on('update-downloaded', (info) => {
      getMainWindow()?.webContents.send('update:downloaded', {
        version: info.version,
        repo: getActiveRepoSlug(),
        arch: process.arch,
      });
    });

    autoUpdater.on('update-not-available', () => {
      getMainWindow()?.webContents.send('update:not-available');
    });

    autoUpdater.on('error', (err) => {
      Logger.error(`[AutoUpdate] Error: ${err.message}`);
      getMainWindow()?.webContents.send('update:error', {
        message: err.message,
        platform: process.platform,
      });
    });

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
    activeTarget = await resolveTargetRepo(sourceMode);
    emitChecked();
    void runRealtimeCheck('source-changed');
    return { success: true, source: sourceMode, activeRepo: getActiveRepoSlug() };
  });

  ipcMain.on('update:check', () => {
    void runRealtimeCheck('manual');
  });

  ipcMain.on('update:download', () => {
    if (!isDev) autoUpdater.downloadUpdate();
  });

  ipcMain.on('update:install', () => {
    if (!isDev) autoUpdater.quitAndInstall(false, true);
  });
}
