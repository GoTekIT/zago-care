/**
 * RealtimeAccountsCommandCenter.tsx (ZAGO15 #12)
 * Real-time unified KPI strip + live multi-channel account health table + live event feed.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { Badge, Button } from '@/components/ui';
import { RefreshIcon, FlameIcon, AlertIcon, CheckCircleIcon, ChartIcon } from '@/components/common/icons';

export default function RealtimeAccountsCommandCenter() {
  const [snap, setSnap] = useState<any | null>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ipc.ops?.liveDashboardSnapshot?.();
      if (res?.success) {
        setSnap(res);
        setEvents(res.recentEvents || []);
      }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => { void load(); }, 30_000);
    const offHealth = ipc.on?.('ops:healthUpdated', () => { void load(); });
    const offEvent = ipc.on?.('ops:liveDashboardEvent', (evt: any) => {
      if (!evt) return;
      setEvents((prev) => [evt, ...prev].slice(0, 12));
    });
    return () => { clearInterval(timer); offHealth?.(); offEvent?.(); };
  }, [load]);

  const s = snap?.summary;
  if (!s) return null;

  return (
    <div className="mb-4 rounded-2xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ChartIcon className="h-4 w-4 text-blue-400" />
          <h3 className="text-sm font-semibold text-foreground">Trung tâm điều hành tất cả tài khoản (Thời gian thực)</h3>
          <Badge size="sm" variant="success" dot>Live</Badge>
        </div>
        <Button size="sm" variant="ghost" onClick={() => void load()} leftIcon={<RefreshIcon className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}>
          Cập nhật
        </Button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground">Online / Tổng TK</p>
          <p className="text-base font-bold text-emerald-400 tabular-nums">{s.online}/{s.total}</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground">Chưa đọc</p>
          <p className="text-base font-bold text-foreground tabular-nums">{s.totalUnread || 0}</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground">Tin / 1 giờ qua</p>
          <p className="text-base font-bold text-blue-400 tabular-nums">{s.msgsLastHourTotal || 0}</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground flex items-center gap-1"><FlameIcon className="h-3 w-3 text-orange-400" />Khách nóng</p>
          <p className="text-base font-bold text-orange-400 tabular-nums">{s.hotLeadsCount || 0}</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground flex items-center gap-1"><AlertIcon className="h-3 w-3 text-amber-400" />Chạm giới hạn / Lỗi</p>
          <p className="text-base font-bold text-amber-400 tabular-nums">{(s.rateLimited || 0) + (s.critical || 0)}</p>
        </div>
        <div className="rounded-xl bg-muted/50 px-3 py-2">
          <p className="text-[10px] text-muted-foreground">Doanh thu hôm nay</p>
          <p className="text-base font-bold text-emerald-400 tabular-nums">{Number(s.todayRevenueVnd || 0).toLocaleString('vi-VN')}đ</p>
        </div>
      </div>

      {events.length > 0 && (
        <div className="border-t border-border/60 pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Sự kiện realtime gần nhất</p>
          <div className="flex flex-wrap gap-1.5">
            {events.slice(0, 5).map((e) => (
              <span key={e.id} className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-foreground">
                <CheckCircleIcon className="h-3 w-3 text-blue-400 shrink-0" />
                <span className="font-medium">{e.title}</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
