import React, { useCallback, useEffect, useMemo, useState } from 'react';
import DataAccessor from '@/lib/data/DataAccessor';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import {
  RATE_LIMIT_META,
  formatRemainingTime,
  type PlatformRateLimitRecord,
  type PlatformRateLimitType,
} from '../../../../shared/crm/platformRateLimit';
import { AlertIcon, CheckIcon, ClockIcon, LightningIcon, RefreshIcon, RepeatIcon, ShieldIcon, SkipForwardIcon, TrashIcon } from '@/components/common/icons';
import { Button } from '@/components/ui';
import { showConfirm } from '@/components/common/ConfirmDialog';
import { tr, appLocale } from '../../../../shared/i18n';
import { trx } from '@/lib/i18n/trx';

function fmtDateTime(ts: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString(appLocale(), {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function channelLabel(ch: string): string {
  switch ((ch || '').toLowerCase()) {
    case 'facebook': return 'Facebook';
    case 'telegram_user': return 'Telegram';
    case 'telegram_bot': return 'Telegram Bot';
    default: return 'Zalo';
  }
}

export default function PlatformLimitPanel() {
  const activeAccountId = useAccountStore(s => s.activeAccountId);
  const [items, setItems] = useState<PlatformRateLimitRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filterType, setFilterType] = useState<'all' | 'active' | PlatformRateLimitType>('all');
  const [now, setNow] = useState(() => Date.now());

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 4500);
  };

  const loadLimits = useCallback(async () => {
    if (!activeAccountId) { setItems([]); return; }
    setLoading(true);
    try {
      const res = await DataAccessor.getRateLimits({ zaloId: activeAccountId, opts: { limit: 200 } });
      if (res?.success && Array.isArray(res.items)) {
        setItems(res.items);
      }
    } catch {
      // keep existing items on transient error
    } finally {
      setLoading(false);
    }
  }, [activeAccountId]);

  useEffect(() => {
    void loadLimits();
  }, [loadLimits]);

  // Live 1-second tick so active countdown timers update smoothly
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Realtime updates when a new rate limit hits (works on both Host and Shared Multi-Device clients)
  useEffect(() => {
    const unsub = ipc.on?.('crm:rateLimitHit', (data: any) => {
      if (!data || data.zaloId !== activeAccountId) return;
      void loadLimits();
    });
    return () => { unsub?.(); };
  }, [activeAccountId, loadLimits]);

  const activeItems = useMemo(
    () => items.filter(it => it.reset_at > now && !it.resolved),
    [items, now],
  );

  const todayCount = useMemo(() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    const start = d.getTime();
    return items.filter(it => it.hit_at >= start).length;
  }, [items, now]);

  const nextResetItem = useMemo(() => {
    if (activeItems.length === 0) return null;
    return [...activeItems].sort((a, b) => a.reset_at - b.reset_at)[0];
  }, [activeItems]);

  const filtered = useMemo(() => {
    if (filterType === 'all') return items;
    if (filterType === 'active') return activeItems;
    return items.filter(it => it.limit_type === filterType);
  }, [items, activeItems, filterType]);

  const handleClear = async () => {
    if (!activeAccountId || items.length === 0) return;
    const ok = await showConfirm({
      title: tr('Xoá lịch sử giới hạn?'),
      message: tr('Xoá toàn bộ lịch sử chạm giới hạn nền tảng của tài khoản này?'),
      variant: 'danger',
      confirmText: tr('Xoá'),
    });
    if (!ok) return;
    await DataAccessor.clearRateLimits({ zaloId: activeAccountId });
    setItems([]);
  };

  const handleResetAllAndResume = async () => {
    if (!activeAccountId || busyKey) return;
    setBusyKey('all');
    try {
      const res = await DataAccessor.resetRateLimit({ zaloId: activeAccountId, resumeCampaigns: true });
      await loadLimits();
      if (res?.success) {
        flashNotice(`Đã reset giới hạn (hồi đầy ${res.tokens ?? 60}/60 lượt/giờ${res.resumedCampaigns ? `, tiếp tục ${res.resumedCampaigns} chiến dịch` : ''}) — sẵn sàng chạy ngay!`);
      } else {
        flashNotice(res?.error || 'Không thể reset giới hạn');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSkipSingleLimit = async (it: PlatformRateLimitRecord) => {
    if (!activeAccountId || busyKey) return;
    setBusyKey(`skip-${it.id}`);
    try {
      const res = await DataAccessor.resetRateLimit({
        zaloId: activeAccountId,
        limitId: it.id,
        campaignId: it.campaign_id ?? undefined,
        resumeCampaigns: true,
      });
      await loadLimits();
      if (res?.success) {
        flashNotice(`Đã bỏ qua & reset giới hạn "${it.campaign_name || 'Toàn tài khoản'}" — hệ thống tiếp tục thực thi ngay!`);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetryCampaignErrors = async (it: PlatformRateLimitRecord) => {
    if (!activeAccountId || !it.campaign_id || busyKey) return;
    setBusyKey(`retry-${it.id}`);
    try {
      await DataAccessor.resetRateLimit({
        zaloId: activeAccountId,
        limitId: it.id,
        campaignId: it.campaign_id,
        resumeCampaigns: false,
      });
      const res = await DataAccessor.retryFailedContacts({
        zaloId: activeAccountId,
        campaignId: it.campaign_id,
        autoStart: true,
      });
      await loadLimits();
      if (res?.success && res.retried > 0) {
        flashNotice(`Đã đưa ${res.retried} liên hệ lỗi của "${it.campaign_name || `#${it.campaign_id}`}" vào hàng chờ gửi lại ngay!`);
      } else {
        flashNotice(`Chiến dịch "${it.campaign_name || `#${it.campaign_id}`}" không còn liên hệ lỗi để gửi lại (đã reset giới hạn).`);
      }
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-background">
      {/* Header & Summary cards */}
      <div className="flex-shrink-0 border-b border-border bg-card px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <ShieldIcon className="h-4 w-4 text-primary" />
              {tr('Lịch sử giới hạn nền tảng & Thời gian Reset')}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {tr('Tự động ghi nhận khi Zalo, Facebook, Telegram hoặc chiến dịch chạm giới hạn tốc độ / giới hạn ngày kèm đếm ngược thời gian reset.')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              leftIcon={<LightningIcon className="h-3.5 w-3.5" />}
              onClick={() => void handleResetAllAndResume()}
              disabled={!activeAccountId || busyKey !== null}
              title="Reset toàn bộ hạn mức/giờ (60/60), giới hạn ngày, cooldown và cho chạy tiếp chiến dịch ngay lập tức"
            >
              {busyKey === 'all' ? 'Đang reset...' : 'Reset giới hạn & Tiếp tục ngay'}
            </Button>
            <Button variant="outline" size="sm" leftIcon={<RefreshIcon className="h-3.5 w-3.5" />} onClick={() => void loadLimits()} disabled={loading}>
              {tr('Làm mới')}
            </Button>
            {items.length > 0 && (
              <Button variant="ghost" size="sm" leftIcon={<TrashIcon className="h-3.5 w-3.5" />} onClick={() => void handleClear()} className="text-destructive hover:text-destructive">
                {tr('Xoá lịch sử')}
              </Button>
            )}
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-400 font-medium">
            {notice}
          </div>
        )}

        {/* Summary KPI strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className={`rounded-xl border px-3.5 py-2.5 ${activeItems.length > 0 ? 'border-amber-500/40 bg-amber-500/10' : 'border-border bg-muted/40'}`}>
            <p className="text-[11px] text-muted-foreground">{tr('Đang bị giới hạn')}</p>
            <p className={`text-lg font-bold tabular-nums mt-0.5 ${activeItems.length > 0 ? 'text-amber-400' : 'text-green-400'}`}>
              {activeItems.length > 0 ? trx('{{count}} giới hạn', { count: activeItems.length }) : tr('Không có')}
            </p>
          </div>
          <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
            <p className="text-[11px] text-muted-foreground">{tr('Thời gian Reset gần nhất')}</p>
            {nextResetItem ? (
              <p className="text-sm font-semibold text-blue-400 tabular-nums mt-1 flex items-center gap-1.5">
                <ClockIcon className="h-3.5 w-3.5" />
                {formatRemainingTime(nextResetItem.reset_at, now)}
                <span className="text-[11px] font-normal text-muted-foreground">
                  ({new Date(nextResetItem.reset_at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}{nextResetItem.reset_exact ? '' : ` · ${tr('dự kiến')}`})
                </span>
              </p>
            ) : (
              <p className="text-sm font-medium text-muted-foreground mt-1">{tr('Sẵn sàng gửi bình thường')}</p>
            )}
          </div>
          <div className="rounded-xl border border-border bg-muted/40 px-3.5 py-2.5">
            <p className="text-[11px] text-muted-foreground">{tr('Chạm giới hạn hôm nay / tổng')}</p>
            <p className="text-lg font-bold tabular-nums text-foreground mt-0.5">
              {todayCount} <span className="text-xs font-normal text-muted-foreground">/ {items.length}</span>
            </p>
          </div>
        </div>

        {/* Active live countdown cards */}
        {activeItems.length > 0 && (
          <div className="space-y-1.5">
            {activeItems.slice(0, 4).map((it) => {
              const meta = RATE_LIMIT_META[it.limit_type] || { label: it.limit_type, shortLabel: it.limit_type, tone: 'warning' };
              return (
                <div key={it.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs">
                  <AlertIcon className="h-4 w-4 text-amber-400 shrink-0" />
                  <span className="font-semibold text-foreground">{meta.label}</span>
                  {it.campaign_name && (
                    <span className="rounded bg-card px-1.5 py-0.5 text-[11px] text-muted-foreground">{it.campaign_name}</span>
                  )}
                  <span className="text-muted-foreground truncate flex-1">{it.message}</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums shrink-0">
                    <ClockIcon className="h-3 w-3" />
                    {tr('Reset sau')} {formatRemainingTime(it.reset_at, now)} ({new Date(it.reset_at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' })}{it.reset_exact ? '' : ` · ${tr('dự kiến')}`})
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleSkipSingleLimit(it)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/25 disabled:opacity-50"
                      title="Bỏ qua cảnh báo giới hạn này, reset cooldown và tiếp tục chạy ngay"
                    >
                      <SkipForwardIcon className="h-3 w-3" />
                      {busyKey === `skip-${it.id}` ? '...' : 'Bỏ qua & Tiếp tục'}
                    </button>
                    {it.campaign_id ? (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleRetryCampaignErrors(it)}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-semibold text-blue-400 hover:bg-blue-500/25 disabled:opacity-50"
                        title="Đưa toàn bộ liên hệ bị lỗi trong chiến dịch này về hàng chờ và gửi lại ngay"
                      >
                        <RepeatIcon className="h-3 w-3" />
                        {busyKey === `retry-${it.id}` ? '...' : 'Gửi lại lỗi'}
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Filter pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            { id: 'all', label: `${tr('Tất cả')} (${items.length})` },
            { id: 'active', label: `${tr('Đang hiệu lực')} (${activeItems.length})` },
            { id: 'hourly_quota', label: tr('Hạn mức/giờ') },
            { id: 'daily_limit', label: tr('Giới hạn/ngày') },
            { id: 'zalo_stranger_limit', label: tr('Zalo người lạ') },
            { id: 'zalo_friend_limit', label: tr('Zalo kết bạn') },
            { id: 'telegram_flood_wait', label: 'Telegram Flood' },
            { id: 'facebook_rate_limit', label: 'Facebook Limit' },
          ] as const).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterType(f.id)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors border ${
                filterType === f.id
                  ? 'border-primary bg-primary/15 text-primary'
                  : 'border-border text-muted-foreground hover:text-foreground hover:bg-muted'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* History Table */}
      <div className="flex-1 overflow-auto p-4">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center text-muted-foreground">
            <ShieldIcon className="h-10 w-10 mb-2 opacity-40" />
            <p className="text-sm font-medium text-foreground/80">{tr('Chưa ghi nhận giới hạn nền tảng nào')}</p>
            <p className="text-xs mt-1 max-w-md">
              {tr('Khi tài khoản chạm giới hạn 60 lượt/giờ, giới hạn ngày của chiến dịch, hoặc nền tảng Zalo/Facebook/Telegram báo chặn tạm thời, lịch sử và đồng hồ reset sẽ hiện tại đây theo thời gian thực.')}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2.5 font-medium">{tr('Thời gian chạm')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Nền tảng')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Loại giới hạn')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Chiến dịch')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Chi tiết / Mã lỗi')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Thời gian Reset')}</th>
                  <th className="px-3 py-2.5 font-medium">{tr('Trạng thái')}</th>
                  <th className="px-3 py-2.5 font-medium text-right">{tr('Thao tác')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {filtered.map((it) => {
                  const meta = RATE_LIMIT_META[it.limit_type] || { label: it.limit_type, shortLabel: it.limit_type, tone: 'warning' };
                  const isActive = it.reset_at > now && !it.resolved;
                  const toneCls = meta.tone === 'danger'
                    ? 'bg-red-500/15 text-red-400 border-red-500/30'
                    : meta.tone === 'info'
                      ? 'bg-blue-500/15 text-blue-400 border-blue-500/30'
                      : 'bg-amber-500/15 text-amber-400 border-amber-500/30';
                  return (
                    <tr key={it.id} className="hover:bg-muted/30 transition-colors">
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-muted-foreground">{fmtDateTime(it.hit_at)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                          {channelLabel(it.channel)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${toneCls}`}>
                          {meta.shortLabel}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 max-w-[160px] truncate text-foreground">
                        {it.campaign_name || (it.campaign_id ? `#${it.campaign_id}` : tr('Toàn tài khoản'))}
                      </td>
                      <td className="px-3 py-2.5 max-w-[300px]">
                        <div className="flex items-center gap-1.5">
                          {it.error_code && (
                            <span className="rounded bg-red-500/15 px-1.5 py-0.5 font-mono text-[10px] text-red-400 shrink-0">
                              #{it.error_code}
                            </span>
                          )}
                          <span className="truncate text-muted-foreground" title={it.message}>{it.message || '—'}</span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        {it.reset_at > 0 ? (
                          <div>
                            <span className="text-foreground font-medium">{fmtDateTime(it.reset_at)}</span>
                            <span className="ml-1 text-[10px] text-muted-foreground">
                              ({it.reset_exact ? tr('chính xác') : tr('dự kiến')})
                            </span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">{tr('Chưa xác định')}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        {isActive ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400 tabular-nums">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-pulse" />
                            {formatRemainingTime(it.reset_at, now)}
                          </span>
                        ) : it.reset_at > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-green-500/15 px-2 py-0.5 text-[11px] font-medium text-green-400">
                            <CheckIcon className="h-3 w-3" />
                            {tr('Đã reset')}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">{tr('Đã ghi nhận')}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isActive && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleSkipSingleLimit(it)}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
                              title="Bỏ qua giới hạn & chạy tiếp ngay"
                            >
                              <SkipForwardIcon className="h-3 w-3" />
                              {busyKey === `skip-${it.id}` ? '...' : 'Bỏ qua / Reset'}
                            </button>
                          )}
                          {it.campaign_id ? (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => void handleRetryCampaignErrors(it)}
                              className="inline-flex items-center gap-1 rounded-md border border-blue-500/35 bg-blue-500/10 px-2 py-1 text-[11px] font-medium text-blue-400 hover:bg-blue-500/20 disabled:opacity-50"
                              title="Gửi lại các liên hệ lỗi của chiến dịch này"
                            >
                              <RepeatIcon className="h-3 w-3" />
                              {busyKey === `retry-${it.id}` ? '...' : 'Gửi lại lỗi'}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
