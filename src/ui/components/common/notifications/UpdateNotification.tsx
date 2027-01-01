import { useEffect, useRef, useCallback, useState } from 'react';
import DOMPurify from 'dompurify';
import { useAppStore } from '@/store/app/appStore';
import { useUpdateStore, UpdateInfo, ProgressInfo, UpdateError } from '@/store/app/updateStore';
import { getLanguage, tr } from '../../../../shared/i18n';
import { releaseNotesForLanguage } from '@/lib/app/releaseNotes';
import { CHANGELOG } from '@/components/settings/changelog/ChangelogSettings';
import { CheckCircleIcon, CloseIcon, FileTextIcon } from '@/components/common/icons';
import { trx } from '@/lib/i18n/trx';

const LAST_SEEN_VERSION_KEY = 'zago_last_seen_app_version';

const DOWNLOAD_STALL_TIMEOUT_MS = 45_000;
const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '?';

const DEFAULT_RELEASE_REPO = 'GoTekIT/zago-care';

/** Fetch aggregated release notes from GitHub for all versions between current and target */
async function fetchAggregatedNotes(currentVersion: string, targetVersion: string, repoSlug = DEFAULT_RELEASE_REPO): Promise<string> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repoSlug}/releases?per_page=30`);
    if (!res.ok) return '';
    const releases: any[] = await res.json();

    // Collect releases newer than current version, up to target (sorted newest → oldest)
    const matched: Array<{ v: string; body: string }> = [];
    for (const r of releases) {
      const v = (r.tag_name || '').replace(/^v/, '');
      if (!v) continue;
      // Include if v > currentVersion and v <= targetVersion
      if (compareVersions(v, currentVersion) > 0 && compareVersions(v, targetVersion) <= 0) {
        // English is the visible text on GitHub; Vietnamese users get the hidden Vietnamese notes (lib/app/releaseNotes)
        const body = releaseNotesForLanguage(r.body || '', getLanguage());
        matched.push({ v, body });
      }
    }
    matched.sort((a, b) => compareVersions(b.v, a.v));
    const notes = matched.map(({ v, body }) => (
      `<h2>Phiên bản v${v}</h2>\n${body ? mdToHtml(body) : tr('<em>Không có ghi chú</em>')}`
    ));
    return notes.length > 0 ? notes.join('\n<hr/>\n') : '';
  } catch {
    return '';
  }
}

/** Minimal markdown → HTML (headers, lists, bold, italic, links, code) */
function mdToHtml(md: string): string {
  const inline = (s: string) => s
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inList = false;
  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (hMatch) {
      closeList();
      const level = hMatch[1].length;
      out.push(`<h${level}>${inline(hMatch[2])}</h${level}>`);
      continue;
    }
    const liMatch = /^[-*]\s+(.+)$/.exec(line);
    if (liMatch) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(liMatch[1])}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  return out.join('\n');
}

/** Simple semver compare: returns 1 if a > b, -1 if a < b, 0 if equal */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = pa[i] || 0;
    const nb = pb[i] || 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

export function UpdateNotification() {
  const {
    status, updateInfo, progress, error, showPopup, platform,
    setStatus, setUpdateInfo, setProgress, setError, setShowPopup, startDownload, installUpdate, dismiss,
  } = useUpdateStore();

  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLight = useAppStore(s => s.theme) === 'light';
  const isMac = platform === 'darwin';
  const currentArch = updateInfo?.arch || (window as any).electronAPI?.arch || 'arm64';
  const releaseRepo = updateInfo?.repo || DEFAULT_RELEASE_REPO;
  const [aggregatedNotes, setAggregatedNotes] = useState('');
  const [notesLoading, setNotesLoading] = useState(false);
  const [autoInstallOnReady, setAutoInstallOnReady] = useState(true);
  const [installCountdown, setInstallCountdown] = useState<number | null>(null);
  const [whatsNewModal, setWhatsNewModal] = useState<{
    fromVersion: string | null;
    version: string;
    entries: Array<{ version: string; date: string; highlights: string[]; items: string[] }>;
    remoteHtml: string;
  } | null>(null);

  // Detect post-update launch: show "What's New" modal grouped across ALL versions updated from prev → APP_VERSION
  useEffect(() => {
    if (!APP_VERSION || APP_VERSION === '?') return;
    try {
      const prev = localStorage.getItem(LAST_SEEN_VERSION_KEY);
      if (prev === APP_VERSION) return;
      localStorage.setItem(LAST_SEEN_VERSION_KEY, APP_VERSION);

      const matchedEntries = prev && compareVersions(APP_VERSION, prev) > 0
        ? CHANGELOG.filter((e) => compareVersions(e.version, prev) > 0 && compareVersions(e.version, APP_VERSION) <= 0)
        : [CHANGELOG.find((e) => e.version === APP_VERSION) || CHANGELOG[0]].filter(Boolean);

      const entries = matchedEntries.map((e) => ({
        version: e.version,
        date: e.date,
        highlights: e.highlights || [],
        items: (e.changes || []).flatMap((c) => c.items),
      }));
      const hasLocalHighlights = entries.some((e) => e.highlights.length > 0 || e.items.length > 0);

      // Show post-update modal whenever upgrading from another version OR first time opening a release with highlights
      if (prev !== null || hasLocalHighlights) {
        setWhatsNewModal({
          fromVersion: prev,
          version: APP_VERSION,
          entries,
          remoteHtml: '',
        });
        if (!hasLocalHighlights) {
          fetchAggregatedNotes(prev || '0.0.0', APP_VERSION, DEFAULT_RELEASE_REPO)
            .then((html) => {
              if (html) {
                setWhatsNewModal((cur) => (cur ? { ...cur, remoteHtml: html } : cur));
              }
            })
            .catch(() => {});
        }
      }
    } catch {}
  }, []);

  // Release notes of every skipped version, read from the GitHub API: its raw text carries the hidden Vietnamese notes.
  // electron-updater's releaseNotes is GitHub's rendered HTML (English only, hidden part dropped): used only when the
  // API cannot be reached.
  useEffect(() => {
    if (!updateInfo || !showPopup) return;
    let alive = true;
    const updaterNotes = updateInfo.releaseNotes
      ? (Array.isArray(updateInfo.releaseNotes)
        ? updateInfo.releaseNotes.map((n: any) => n.note || n).join('\n')
        : updateInfo.releaseNotes)
      : '';
    setNotesLoading(true);
    fetchAggregatedNotes(APP_VERSION, updateInfo.version, updateInfo.repo || DEFAULT_RELEASE_REPO)
      .then((notes) => {
        if (alive) setAggregatedNotes(notes || (typeof updaterNotes === 'string' ? updaterNotes : String(updaterNotes)));
      })
      .finally(() => {
        if (alive) setNotesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [updateInfo, showPopup]);

  const resetStallTimer = useCallback(() => {
    if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    stallTimerRef.current = setTimeout(() => {
      setError({ message: tr('Tải bị gián đoạn'), platform });
    }, DOWNLOAD_STALL_TIMEOUT_MS);
  }, [setError, platform]);

  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.on) return;

    // Tell the main process the renderer is ready to receive update events
    try { api.update?.rendererReady?.(); } catch {}

    const offAvailable = api.on('update:available', (info: UpdateInfo) => {
      setUpdateInfo(info);
      setStatus('available');
      setError(null);
      // Automatically show the popup for a new version (same as clicking the TopBar button)
      setShowPopup(true);
    });

    const offProgress = api.on('update:progress', (p: ProgressInfo) => {
      setStatus('downloading');
      setProgress(p);
      if (p.phase === 'verifying' || p.phase === 'extracting') {
        if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
      } else {
        resetStallTimer();
      }
    });

    const offDownloaded = api.on('update:downloaded', (info: UpdateInfo) => {
      setStatus('downloaded');
      setUpdateInfo(info);
      setError(null);
      setProgress(null);
      setShowPopup(true);
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    });

    const offNotAvailable = api.on('update:not-available', () => {
      setStatus('not-available');
      setTimeout(() => {
        if (useUpdateStore.getState().status === 'not-available') {
          setStatus('idle');
        }
      }, 3000);
    });

    const offError = api.on('update:error', (err: UpdateError) => {
      setError(err);
      setStatus('error');
      setInstallCountdown(null);
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    });

    return () => {
      offAvailable?.();
      offProgress?.();
      offDownloaded?.();
      offNotAvailable?.();
      offError?.();
      if (stallTimerRef.current) clearTimeout(stallTimerRef.current);
    };
  }, [resetStallTimer, setStatus, setUpdateInfo, setProgress, setError, setShowPopup]);

  // Automatic 3-second countdown to apply update immediately once downloaded when user chose direct update
  useEffect(() => {
    if (status !== 'downloaded' || !autoInstallOnReady) {
      setInstallCountdown(null);
      return;
    }
    setInstallCountdown(3);
    const interval = setInterval(() => {
      setInstallCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(interval);
          installUpdate();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [status, autoInstallOnReady, installUpdate]);

  if (!showPopup || !updateInfo) {
    if (!whatsNewModal) return null;
    return (
      <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50 p-4" onClick={() => setWhatsNewModal(null)}>
        <div
          className={`w-full max-w-[540px] rounded-2xl shadow-2xl p-6 ${isLight ? 'bg-white border border-gray-200 text-gray-800' : 'bg-card border border-input text-foreground'}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 mb-4">
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 mb-2">
                <CheckCircleIcon className="h-3.5 w-3.5" />
                Cập nhật hoàn tất
              </span>
              <h3 className="text-lg font-bold">
                Zago Care đã sẵn sàng ở phiên bản v{whatsNewModal.version}
              </h3>
              <p className={`text-xs mt-0.5 ${isLight ? 'text-gray-500' : 'text-muted-foreground'}`}>
                {whatsNewModal.fromVersion
                  ? `Đã nâng cấp thành công từ v${whatsNewModal.fromVersion} → v${whatsNewModal.version}. Dưới đây là các tính năng mới nổi bật:`
                  : `Chào mừng bạn đến với Zago Care v${whatsNewModal.version}. Các tính năng mới nổi bật:`}
              </p>
            </div>
            <button
              onClick={() => setWhatsNewModal(null)}
              className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${isLight ? 'text-gray-500 hover:bg-gray-100' : 'text-muted-foreground hover:bg-muted'}`}
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>

          <div className={`max-h-[55vh] overflow-y-auto rounded-xl p-3.5 space-y-3 text-xs leading-relaxed ${isLight ? 'bg-gray-50 text-gray-700' : 'bg-muted/40 text-foreground/90'}`}>
            {whatsNewModal.entries.length > 0 ? (
              <div className="space-y-3">
                {whatsNewModal.entries.map((entry, eIdx) => (
                  <div key={entry.version} className={eIdx > 0 ? 'pt-3 border-t border-border/50 space-y-2' : 'space-y-2'}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-foreground">Phiên bản v{entry.version}</span>
                      {entry.date && <span className="text-[10px] text-muted-foreground">{entry.date}</span>}
                    </div>
                    {entry.highlights.map((h, i) => (
                      <div key={i} className="p-2.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-foreground">
                        {h}
                      </div>
                    ))}
                    {entry.items.length > 0 && (
                      <div className="pt-1">
                        <p className="text-[11px] font-semibold text-muted-foreground mb-1 uppercase tracking-wider">Chi tiết nâng cấp</p>
                        <ul className="list-disc pl-4 space-y-1 text-[11px] text-muted-foreground">
                          {entry.items.map((it, idx) => <li key={idx}>{it}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : whatsNewModal.remoteHtml ? (
              <div className="release-notes" dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(whatsNewModal.remoteHtml) }} />
            ) : (
              <p className="text-muted-foreground">Đã hoàn tất cài đặt phiên bản v{whatsNewModal.version} với các cải tiến hiệu năng và độ ổn định mới nhất.</p>
            )}
          </div>

          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              onClick={() => setWhatsNewModal(null)}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
            >
              Bắt đầu sử dụng v{whatsNewModal.version}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const formatBytes = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  };

  const handleConfirmDownload = () => {
    setInstallCountdown(null);
    startDownload();
  };

  const progressPhaseLabel = progress?.phase === 'verifying'
    ? tr('Đang kiểm tra toàn vẹn (SHA-512)...')
    : progress?.phase === 'extracting'
      ? tr('Đang giải nén gói ứng dụng...')
      : tr('Đang tải trực tiếp...');

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center" onClick={() => { if (status !== 'downloading') dismiss(); }}>
      <style>{`
        .release-notes h1, .release-notes h2, .release-notes h3 { font-weight: 700; margin: 0.5em 0 0.25em; }
        .release-notes h1 { font-size: 1.1em; }
        .release-notes h2 { font-size: 1em; }
        .release-notes h3 { font-size: 0.95em; }
        .release-notes ul, .release-notes ol { padding-left: 1.2em; margin: 0.25em 0; }
        .release-notes li { margin: 0.15em 0; }
        .release-notes a { color: #60a5fa; text-decoration: underline; }
        .release-notes a:hover { color: #93bbfc; }
        .release-notes p { margin: 0.25em 0; }
        .release-notes code { background: rgba(255,255,255,0.1); padding: 0.1em 0.3em; border-radius: 3px; font-size: 0.95em; }
        .release-notes hr { border: none; border-top: 1px solid rgba(255,255,255,0.15); margin: 0.75em 0; }
      `}</style>
      <div className={`w-[480px] max-w-[92vw] rounded-2xl shadow-2xl p-6 ${isLight ? 'bg-white border border-gray-200 text-gray-800' : 'bg-card border border-input text-foreground'}`} onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="text-lg font-bold flex items-center gap-2">
              {tr('Bản cập nhật mới')}
            </h3>
            <p className={`text-sm mt-0.5 ${isLight ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>{trx('Phiên bản {{APP_VERSION}} → <0>{{version}}</0>', { APP_VERSION, 0: <span className="font-semibold text-foreground" />, version: updateInfo.version })}</p>
          </div>
          {status !== 'downloading' && (
            <button onClick={() => { setInstallCountdown(null); if (status === 'downloaded') setAutoInstallOnReady(false); dismiss(); }} className={`w-7 h-7 flex items-center justify-center rounded-full transition-colors ${isLight ? 'text-muted-foreground hover:bg-gray-100' : 'text-muted-foreground hover:bg-muted'}`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          )}
        </div>

        {/* Release notes - aggregated across skipped versions */}
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-400 uppercase tracking-wider">
              <FileTextIcon className="h-3.5 w-3.5" />
              {tr('Ghi chú bản cập nhật (Có gì mới)')}
            </span>
            <span className="text-[10px] font-medium text-muted-foreground tabular-nums">v{APP_VERSION} → v{updateInfo.version}</span>
          </div>
          {notesLoading ? (
            <div className={`p-3 rounded-xl text-xs ${isLight ? 'bg-gray-50 text-muted-foreground' : 'bg-muted/40 text-muted-foreground'}`}>
              <span className="animate-pulse">{tr('Đang tải danh sách tính năng mới...')}</span>
            </div>
          ) : aggregatedNotes ? (
            <div className={`release-notes p-3 rounded-xl text-xs leading-relaxed max-h-60 overflow-y-auto border ${isLight ? 'bg-gray-50 border-gray-200 text-gray-700' : 'bg-muted/40 border-border/60 text-foreground/85'}`}
              dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(aggregatedNotes) }} />
          ) : (
            <div className={`p-3 rounded-xl text-xs border ${isLight ? 'bg-gray-50 border-gray-200 text-gray-600' : 'bg-muted/40 border-border/60 text-muted-foreground'}`}>
              {tr('Phiên bản mới v{{version}} cải thiện hiệu năng, độ ổn định và bổ sung tính năng mới. Nhấn cập nhật để cài đặt trực tiếp.', { version: updateInfo.version })}
            </div>
          )}
        </div>

        {status === 'available' && !error && (
          <div className="space-y-3">
            <p className={`text-xs ${isLight ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>
              {tr('Nhấn "Cập nhật ngay" để tải và cập nhật trực tiếp ngay trong ứng dụng (không cần tải lại từ GitHub). Ứng dụng sẽ tự động khởi động lại sau khi hoàn tất.')}
            </p>
            <label className={`flex items-center gap-2 text-xs cursor-pointer select-none ${isLight ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>
              <input
                type="checkbox"
                checked={autoInstallOnReady}
                onChange={(e) => setAutoInstallOnReady(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              <span>{tr('Tự động khởi động lại & cài đặt ngay khi tải xong')}</span>
            </label>
            <div className="flex gap-2">
              <button onClick={dismiss}
                className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors ${isLight ? 'bg-gray-100 hover:bg-gray-200 text-subtle-foreground' : 'bg-muted hover:bg-accent text-foreground/80'}`}>
                {tr('Để sau')}
              </button>
              <button onClick={handleConfirmDownload}
                className="flex-1 py-2.5 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-sm font-medium transition-colors">
                {tr('Cập nhật ngay')}
              </button>
            </div>
          </div>
        )}

        {status === 'downloading' && (
          <div className="space-y-3">
            <div className="flex justify-between text-xs">
              <span className={isLight ? 'text-subtle-foreground' : 'text-muted-foreground'}>{progressPhaseLabel}</span>
              <span className="text-blue-400 font-medium">{progress?.percent ?? 0}%</span>
            </div>
            <div className={`h-2 rounded-full overflow-hidden ${isLight ? 'bg-gray-200' : 'bg-muted'}`}>
              <div className="h-full bg-blue-500 rounded-full transition-all duration-300" style={{ width: `${progress?.percent ?? 0}%` }} />
            </div>
            {progress && progress.total > 0 && progress.phase !== 'extracting' && progress.phase !== 'verifying' && (
              <div className={`flex justify-between text-xs ${isLight ? 'text-muted-foreground' : 'text-subtle-foreground'}`}>
                <span>{formatBytes(progress.transferred)} / {formatBytes(progress.total)}</span>
                <span>{formatBytes(progress.bytesPerSecond)}/s</span>
              </div>
            )}
            <label className={`flex items-center gap-2 text-xs cursor-pointer select-none ${isLight ? 'text-subtle-foreground' : 'text-muted-foreground'}`}>
              <input
                type="checkbox"
                checked={autoInstallOnReady}
                onChange={(e) => setAutoInstallOnReady(e.target.checked)}
                className="rounded border-input accent-primary"
              />
              <span>{tr('Tự động khởi động lại & cài đặt ngay khi tải xong')}</span>
            </label>
          </div>
        )}

        {status === 'downloaded' && (
          <div className="space-y-3">
            <p className={`text-sm ${isLight ? 'text-green-600' : 'text-green-400'}`}>
              {installCountdown !== null && installCountdown > 0
                ? tr('Đã tải xong! Tự động khởi động lại & cập nhật sau {{v1}}s...', { v1: installCountdown })
                : tr('Đã tải xong! Nhấn "Khởi động lại & cài đặt" để hoàn tất cập nhật.')}
            </p>
            <div className="flex gap-2">
              {installCountdown !== null && installCountdown > 0 && (
                <button onClick={() => { setAutoInstallOnReady(false); setInstallCountdown(null); }}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-medium transition-colors ${isLight ? 'bg-gray-100 hover:bg-gray-200 text-subtle-foreground' : 'bg-muted hover:bg-accent text-foreground/80'}`}>
                  {tr('Để sau')}
                </button>
              )}
              <button onClick={() => { setInstallCountdown(null); installUpdate(); }}
                className="flex-1 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-medium transition-colors">
                {tr('Khởi động lại & cài đặt')}
              </button>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="space-y-3">
            <p className={`text-xs ${isLight ? 'text-red-500' : 'text-red-400'}`}>
              {error?.message || tr('Không thể tải bản cập nhật')}
            </p>
            <div className="flex gap-2">
              <button onClick={() => { setStatus('available'); setError(null); }}
                className={`flex-1 py-2 rounded-xl text-xs font-medium transition-colors ${isLight ? 'bg-gray-100 hover:bg-gray-200 text-subtle-foreground' : 'bg-muted hover:bg-accent text-foreground/80'}`}>
                {tr('Thử lại')}
              </button>
              <a
                href={isMac
                  ? `https://github.com/${releaseRepo}/releases/latest/download/Zago-Care-${updateInfo.version}-${currentArch === 'arm64' ? 'arm64' : 'x64'}.dmg`
                  : `https://github.com/${releaseRepo}/releases/tag/v${updateInfo.version}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={dismiss}
                className="flex-1 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium text-center no-underline"
              >
                {tr('Tải dự phòng')}
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
