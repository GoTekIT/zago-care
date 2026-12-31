import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import ipc, { type MobileSyncStatus } from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import { isFacebook, isTelegram, isTelegramBot, isTelegramUser } from '@/lib/channels/channelHelper';
import { FB_HISTORY_SYNC_EVENT, isFbHistorySyncActive, type FbHistorySyncStatus } from '../../../../shared/facebook/facebookHistorySync';
import { appLocale, tr } from '../../../../shared/i18n';

interface AccountSyncState {
  accountId: string;
  status: 'idle' | 'running' | 'completed' | 'error';
  phaseLabel: string;
  currentChatName?: string;
  current?: number;
  total?: number;
  percent: number;
  inserted: number;
  failedCount: number;
  error?: string;
  startedAt?: number;
  updatedAt: number;
}

function fmtDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

function fmtTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function channelLabel(channel?: string): string {
  if (isTelegram(channel)) return 'Telegram';
  if (isFacebook(channel)) return 'Facebook';
  return 'Zalo';
}

export default function SyncStatusCenter() {
  const { accounts } = useAccountStore(useShallow(s => ({ accounts: s.accounts })));
  const [open, setOpen] = useState(false);
  const [states, setStates] = useState<Record<string, AccountSyncState>>({});
  const [nowTick, setNowTick] = useState(() => Date.now());
  const containerRef = useRef<HTMLDivElement>(null);

  const visibleAccounts = useMemo(
    () => accounts.filter(a => !isTelegramBot(a.channel)),
    [accounts],
  );

  // Tick every second only while popover is open or an account is actively syncing
  const hasRunning = useMemo(
    () => Object.values(states).some(s => s.status === 'running'),
    [states],
  );
  useEffect(() => {
    if (!open && !hasRunning) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open, hasRunning]);

  // Close popover on outside click
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  // Subscribe to all channel sync progress streams
  useEffect(() => {
    if (!ipc.on) return;
    const unsubs: Array<() => void> = [];

    const u1 = ipc.on('event:telegramSync', (data: any) => {
      const id = String(data?.zaloId || '');
      if (!id) return;
      const rawStatus = String(data?.status || '');
      setStates(prev => {
        const cur = prev[id];
        const isDone = rawStatus === 'completed';
        const isErr = rawStatus === 'failed';
        const isRun = rawStatus === 'started' || rawStatus === 'syncing';
        return {
          ...prev,
          [id]: {
            accountId: id,
            status: isErr ? 'error' : isDone ? 'completed' : isRun ? 'running' : (cur?.status || 'idle'),
            phaseLabel: String(
              data?.phaseLabel
              || (isErr ? tr('Đồng bộ Telegram thất bại')
                : isDone ? (Number(data?.inserted || 0) > 0 ? tr('Đã đồng bộ +{{count}} tin mới', { count: Number(data.inserted) }) : tr('Đã cập nhật mới nhất'))
                : data?.pending ? tr('Đang tải nền {{pending}} kênh...', { pending: data.pending })
                : tr('Đang đồng bộ Telegram...'))
            ),
            currentChatName: data?.currentChatName ? String(data.currentChatName) : (isDone || isErr ? undefined : cur?.currentChatName),
            current: typeof data?.current === 'number' ? data.current : cur?.current,
            total: typeof data?.total === 'number' ? data.total : cur?.total,
            percent: typeof data?.percent === 'number' ? data.percent : (isDone ? 100 : isRun ? Math.max(cur?.percent || 5, 5) : 0),
            inserted: typeof data?.inserted === 'number' ? data.inserted : (isRun && rawStatus === 'started' ? 0 : (cur?.inserted || 0)),
            failedCount: typeof data?.failedCount === 'number' ? data.failedCount : (rawStatus === 'started' ? 0 : (cur?.failedCount || 0)),
            error: isErr ? String(data?.error || tr('Lỗi không xác định')) : undefined,
            startedAt: rawStatus === 'started' ? Date.now() : (cur?.startedAt || (isRun ? Date.now() : undefined)),
            updatedAt: Number(data?.updatedAt) || Date.now(),
          },
        };
      });
    });
    if (typeof u1 === 'function') unsubs.push(u1);

    const u2 = ipc.on('event:zaloAutoSync', (data: any) => {
      const id = String(data?.zaloId || '');
      if (!id) return;
      const rawStatus = String(data?.status || '');
      setStates(prev => {
        const cur = prev[id];
        const isDone = rawStatus === 'completed';
        const isErr = rawStatus === 'failed';
        const isRun = rawStatus === 'started' || rawStatus === 'syncing';
        return {
          ...prev,
          [id]: {
            accountId: id,
            status: isErr ? 'error' : isDone ? 'completed' : isRun ? 'running' : (cur?.status || 'idle'),
            phaseLabel: String(data?.phaseLabel || (isDone ? tr('Đã cập nhật mới nhất') : tr('Đang kiểm tra tin Zalo mới...'))),
            percent: typeof data?.percent === 'number' ? data.percent : (isDone ? 100 : 25),
            inserted: typeof data?.inserted === 'number' ? data.inserted : (cur?.inserted || 0),
            failedCount: 0,
            error: isErr ? String(data?.error || '') : undefined,
            startedAt: rawStatus === 'started' ? Date.now() : (cur?.startedAt || (isRun ? Date.now() : undefined)),
            updatedAt: Number(data?.updatedAt) || Date.now(),
          },
        };
      });
    });
    if (typeof u2 === 'function') unsubs.push(u2);

    const u3 = ipc.on('event:mobileSync', (data: MobileSyncStatus) => {
      const id = String(data?.zaloId || '');
      if (!id) return;
      const active = ['requesting', 'waiting_confirm', 'waiting_backup', 'mobile_idle', 'downloading', 'decrypting', 'resolving_ids', 'importing'].includes(data.stage);
      const isErr = data.stage === 'failed';
      const isDone = data.stage === 'completed';
      setStates(prev => {
        const cur = prev[id];
        return {
          ...prev,
          [id]: {
            accountId: id,
            status: isErr ? 'error' : isDone ? 'completed' : active ? 'running' : 'idle',
            phaseLabel: String(data.message || data.stage || ''),
            current: data.stats?.conversationsResolved,
            total: data.stats?.conversations,
            percent: typeof data.progress === 'number' ? data.progress : (isDone ? 100 : 0),
            inserted: data.stats?.messagesImported ?? 0,
            failedCount: data.stats?.conversationsFailed ?? 0,
            error: isErr ? String(data.error || data.message || tr('Đồng bộ điện thoại thất bại')) : undefined,
            startedAt: data.stage === 'requesting' ? Date.now() : (cur?.startedAt || (active ? Date.now() : undefined)),
            updatedAt: Date.now(),
          },
        };
      });
    });
    if (typeof u3 === 'function') unsubs.push(u3);

    const u4 = ipc.on(FB_HISTORY_SYNC_EVENT, (data: FbHistorySyncStatus) => {
      const id = String(data?.accountId || '');
      if (!id) return;
      const active = isFbHistorySyncActive(data);
      const isErr = data.stage === 'failed';
      const isDone = data.stage === 'completed';
      setStates(prev => {
        const cur = prev[id];
        return {
          ...prev,
          [id]: {
            accountId: id,
            status: isErr ? 'error' : isDone ? 'completed' : active ? 'running' : 'idle',
            phaseLabel: String(data.message || data.stage || ''),
            current: data.threadsDone,
            total: data.threadsTotal,
            percent: data.threadsTotal > 0 ? Math.round((data.threadsDone / data.threadsTotal) * 100) : (isDone ? 100 : 0),
            inserted: data.messagesSaved ?? 0,
            failedCount: 0,
            error: isErr ? String(data.error || tr('Đồng bộ Facebook thất bại')) : undefined,
            startedAt: active ? (cur?.startedAt || Date.now()) : cur?.startedAt,
            updatedAt: Date.now(),
          },
        };
      });
    });
    if (typeof u4 === 'function') unsubs.push(u4);

    return () => {
      for (const fn of unsubs) fn();
    };
  }, []);

  const syncAccountNow = useCallback((accountId: string, channel?: string) => {
    if (!accountId) return;
    setStates(prev => ({
      ...prev,
      [accountId]: {
        accountId,
        status: 'running',
        phaseLabel: tr('Đang bắt đầu đồng bộ...'),
        percent: 5,
        inserted: 0,
        failedCount: 0,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      },
    }));
    if (isTelegramUser(channel)) {
      ipc.telegramUser?.refreshMessages({ accountId }).then(res => {
        if (!res?.success) {
          setStates(prev => ({
            ...prev,
            [accountId]: {
              ...(prev[accountId] || { accountId, percent: 0, inserted: 0, failedCount: 0 }),
              status: 'error',
              phaseLabel: tr('Chưa thể đồng bộ'),
              error: res?.error || tr('Tài khoản Telegram chưa kết nối'),
              updatedAt: Date.now(),
            },
          }));
        }
      }).catch(() => {});
    } else if (!isFacebook(channel)) {
      ipc.zalo?.syncOfflineMessages?.(accountId).then(res => {
        if (!res?.success) {
          setStates(prev => ({
            ...prev,
            [accountId]: {
              ...(prev[accountId] || { accountId, percent: 0, inserted: 0, failedCount: 0 }),
              status: 'error',
              phaseLabel: tr('Chưa thể đồng bộ'),
              error: res?.error || tr('Tài khoản Zalo chưa kết nối xong'),
              updatedAt: Date.now(),
            },
          }));
        }
      }).catch(() => {});
    } else {
      // Facebook uses its own history sync button / automatic catch-up
      setStates(prev => ({
        ...prev,
        [accountId]: {
          ...(prev[accountId] || { accountId, percent: 0, inserted: 0, failedCount: 0 }),
          status: 'idle',
          phaseLabel: tr('Dùng nút Đồng bộ Facebook bên cạnh để chọn khoảng thời gian'),
          updatedAt: Date.now(),
        },
      }));
    }
  }, []);

  const syncAllNow = useCallback(() => {
    for (const acc of visibleAccounts) {
      if (isFacebook(acc.channel)) continue;
      if (states[acc.zalo_id]?.status === 'running') continue;
      syncAccountNow(acc.zalo_id, acc.channel);
    }
  }, [visibleAccounts, states, syncAccountNow]);

  const runningList = Object.values(states).filter(s => s.status === 'running');
  const errorList = Object.values(states).filter(s => s.status === 'error');
  const recentDone = Object.values(states).find(s => s.status === 'completed' && nowTick - s.updatedAt < 15_000 && s.inserted > 0);
  const totalNewRunning = runningList.reduce((sum, s) => sum + (s.inserted || 0), 0);

  let pillClass = 'text-muted-foreground hover:bg-muted hover:text-foreground border-transparent';
  let pillLabel = tr('Đồng bộ');
  let pillIcon: React.ReactNode = <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />;

  if (runningList.length > 0) {
    const first = runningList[0];
    const firstAcc = visibleAccounts.find(a => a.zalo_id === first.accountId);
    pillClass = 'bg-blue-500/15 border-blue-500/35 text-blue-400 hover:bg-blue-500/20';
    pillIcon = <Loader2 className="w-3 h-3 animate-spin" />;
    pillLabel = runningList.length > 1
      ? tr('Đang đồng bộ {{count}} TK', { count: runningList.length }) + (totalNewRunning > 0 ? ` (+${totalNewRunning})` : '')
      : `${channelLabel(firstAcc?.channel)} ${Math.round(first.percent || 0)}%` + (first.inserted > 0 ? ` (+${first.inserted})` : '');
  } else if (errorList.length > 0) {
    pillClass = 'bg-red-500/15 border-red-500/35 text-red-400 hover:bg-red-500/20';
    pillIcon = <AlertCircle className="w-3 h-3" />;
    pillLabel = tr('Lỗi đồng bộ ({{count}})', { count: errorList.length });
  } else if (recentDone) {
    pillClass = 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400 hover:bg-emerald-500/20';
    pillIcon = <CheckCircle2 className="w-3 h-3" />;
    pillLabel = `+${recentDone.inserted} ${tr('tin mới')}`;
  }

  return (
    <div className="relative flex items-center" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        className={`h-7 px-2 mx-0.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${pillClass}`}
        title={tr('Xem chi tiết tiến trình đồng bộ Zalo / Telegram / Facebook')}
      >
        {pillIcon}
        <span className="tabular-nums">{pillLabel}</span>
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-1.5 w-[360px] max-w-[92vw] bg-card border border-border rounded-xl shadow-2xl z-[9999] overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2 bg-muted/30">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground">{tr('Tiến trình đồng bộ')}</div>
              <div className="text-[10px] text-muted-foreground">
                {runningList.length > 0
                  ? tr('Đang đồng bộ {{count}} tài khoản...', { count: runningList.length })
                  : errorList.length > 0
                  ? tr('Có {{count}} tài khoản cần kiểm tra', { count: errorList.length })
                  : tr('Tự động đồng bộ tin mới khi mở ứng dụng')}
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={syncAllNow}
                className="h-6 px-2 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-medium flex items-center gap-1 transition-colors"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                {tr('Đồng bộ tất cả')}
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="w-6 h-6 rounded-md hover:bg-muted text-muted-foreground flex items-center justify-center"
                aria-label={tr('Đóng')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="max-h-[380px] overflow-y-auto divide-y divide-border/60">
            {visibleAccounts.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                {tr('Chưa có tài khoản nào được kết nối.')}
              </div>
            ) : (
              visibleAccounts.map(acc => {
                const st = states[acc.zalo_id];
                const isRunning = st?.status === 'running';
                const isErr = st?.status === 'error';
                const isDone = st?.status === 'completed';
                const elapsed = isRunning && st?.startedAt ? fmtDuration(nowTick - st.startedAt) : '';

                return (
                  <div key={acc.zalo_id} className="px-3.5 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase flex-shrink-0 ${
                          isTelegram(acc.channel) ? 'bg-sky-500/15 text-sky-400'
                            : isFacebook(acc.channel) ? 'bg-indigo-500/15 text-indigo-400'
                            : 'bg-blue-500/15 text-blue-400'
                        }`}>
                          {channelLabel(acc.channel)}
                        </span>
                        <span className="text-xs font-medium text-foreground truncate">
                          {acc.full_name || acc.display_name || acc.zalo_id}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium flex items-center gap-1 ${
                          isRunning ? 'bg-blue-500/15 text-blue-400'
                            : isErr ? 'bg-red-500/15 text-red-400'
                            : isDone ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-muted text-muted-foreground'
                        }`}>
                          {isRunning && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                          {isRunning ? tr('Đang chạy')
                            : isErr ? tr('Lỗi')
                            : isDone ? tr('Hoàn tất')
                            : tr('Sẵn sàng')}
                        </span>
                      </div>
                    </div>

                    {st && (
                      <>
                        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                          <span className="truncate">{st.phaseLabel}</span>
                          {elapsed && (
                            <span className="flex items-center gap-0.5 text-[10px] tabular-nums flex-shrink-0">
                              <Clock className="w-2.5 h-2.5" /> {elapsed}
                            </span>
                          )}
                        </div>
                        {st.currentChatName && isRunning && (
                          <div className="text-[10px] text-subtle-foreground truncate">
                            {tr('Đang quét:')} <span className="text-foreground/80">{st.currentChatName}</span>
                          </div>
                        )}
                        {isRunning && (
                          <div className="space-y-0.5">
                            <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                              {st.percent > 0 ? (
                                <div className="h-full bg-blue-500 transition-all duration-300" style={{ width: `${Math.min(100, Math.max(0, st.percent))}%` }} />
                              ) : (
                                <div className="h-full w-1/3 bg-blue-500/80 animate-pulse rounded-full" />
                              )}
                            </div>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-2 text-[10px] text-subtle-foreground tabular-nums">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span>{tr('Tin mới:')} <strong className="text-foreground">+{st.inserted.toLocaleString(appLocale())}</strong></span>
                            {typeof st.total === 'number' && st.total > 0 && (
                              <span>{tr('Hội thoại:')} <strong className="text-foreground">{(st.current ?? 0).toLocaleString(appLocale())}/{st.total.toLocaleString(appLocale())}</strong></span>
                            )}
                            {st.failedCount > 0 && (
                              <span className="text-amber-400">{tr('Bỏ qua/Lỗi:')} {st.failedCount}</span>
                            )}
                          </div>
                          {!isRunning && st.updatedAt > 0 && (
                            <span>{fmtTime(st.updatedAt)}</span>
                          )}
                        </div>
                        {isErr && st.error && (
                          <div className="rounded-lg bg-red-500/10 border border-red-500/25 px-2.5 py-1.5 text-[11px] text-red-300 break-words">
                            {st.error}
                          </div>
                        )}
                      </>
                    )}

                    {!isRunning && !isFacebook(acc.channel) && (
                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => syncAccountNow(acc.zalo_id, acc.channel)}
                          className="px-2 py-0.5 rounded-md bg-muted hover:bg-muted/80 text-foreground text-[10px] font-medium flex items-center gap-1 transition-colors"
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          {isErr ? tr('Thử lại') : tr('Đồng bộ ngay')}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
