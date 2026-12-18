import React, { useEffect, useState } from 'react';
import { ClockIcon, LightningIcon, ShieldIcon } from '@/components/common/icons';
import { tr, appLocale } from '../../../../shared/i18n';
import { trx } from '@/lib/i18n/trx';

interface QueueStatus {
  running: boolean;
  tokens: number;
  maxTokens?: number;
  lastSentAt: number;
  dailyPaused?: boolean;
  activeThreads?: number;
  activeCampaigns?: number;
  nextTokenResetAt?: number;
}

interface QueueStatusBarProps {
  status: QueueStatus | undefined;
  maxTokens?: number;
  onOpenLimits?: () => void;
  onResetLimits?: () => void;
}

export default function QueueStatusBar({ status, maxTokens: maxTokensProp = 60, onOpenLimits, onResetLimits }: QueueStatusBarProps) {
  const [elapsedSec, setElapsedSec] = useState(0);

  // Count up seconds since last send
  useEffect(() => {
    if (!status?.running || !status.lastSentAt) { setElapsedSec(0); return; }
    const update = () => setElapsedSec(Math.floor((Date.now() - status.lastSentAt) / 1000));
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [status?.running, status?.lastSentAt]);

  if (!status?.running) return null;

  const maxTokens = status.maxTokens ?? maxTokensProp;
  const tokenPct = Math.min(100, (status.tokens / maxTokens) * 100);
  const tokenColor =
    tokenPct > 50 ? 'bg-green-500' :
    tokenPct > 20 ? 'bg-yellow-500' : 'bg-red-500';
  const tokenTextColor =
    tokenPct > 50 ? 'text-green-400' :
    tokenPct > 20 ? 'text-yellow-400' : 'text-red-400';

  const fmtElapsed = (s: number) => {
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return rem > 0 ? `${m}p${rem}s` : tr('{{m}} phút', { m });
  };

  return (
    <div className="flex items-center gap-3 px-4 py-2 bg-card/80 border-t border-border text-xs">
      {/* Pulse dot or daily paused indicator */}
      {status?.dailyPaused ? (
        <span className="flex items-center gap-1.5 text-yellow-400 flex-shrink-0">
          <span className="w-2 h-2 rounded-full bg-yellow-400" />
          {tr('Tạm dừng (đạt giới hạn/ngày)')}
        </span>
      ) : (
        <span className="flex items-center gap-1.5 text-green-400 flex-shrink-0">
          <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
          {tr('Queue đang chạy')}
          {(status.activeCampaigns ?? 0) > 1 && (
            <span className="rounded-full bg-green-500/15 px-1.5 py-0.5 text-[10px] font-medium text-green-400 tabular-nums">
              {trx('{{v1}} chiến dịch', { v1: status.activeCampaigns })}
            </span>
          )}
          {(status.activeThreads ?? 0) > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-400 tabular-nums">
              <LightningIcon className="h-2.5 w-2.5" />
              {trx('{{v1}} luồng', { v1: status.activeThreads })}
            </span>
          )}
        </span>
      )}

      {/* Token bar */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <span className="text-muted-foreground">{tr('Hạn mức:')}</span>
        <div className="w-24 h-1.5 bg-muted rounded-full overflow-hidden">
          <div className={`h-full rounded-full transition-all duration-500 ${tokenColor}`}
            style={{ width: `${tokenPct}%` }} />
        </div>
        <span className={`font-medium tabular-nums ${tokenTextColor}`}>
          {trx('{{tokens}}/{{maxTokens}}<0> /giờ</0>', { tokens: status.tokens, maxTokens, 0: <span className="text-muted-foreground font-normal" /> })}
        </span>
      </div>

      {/* Elapsed since last send */}
      {status.lastSentAt > 0 && elapsedSec > 0 && (
        <span className="inline-flex items-center gap-1 text-muted-foreground flex-shrink-0">
          <ClockIcon className="h-3 w-3" />
          {trx('Gửi lần cuối: <0>{{v1}}</0> trước', { 0: <span className="text-blue-400 font-medium" />, v1: fmtElapsed(elapsedSec) })}
        </span>
      )}

      {/* Last sent timestamp + quick reset + link to Platform Limits history */}
      <div className="ml-auto flex items-center gap-2 flex-shrink-0">
        {onResetLimits && (status.dailyPaused || status.tokens < maxTokens) && (
          <button
            type="button"
            onClick={onResetLimits}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/25 transition-colors"
            title={tr('Reset hạn mức/giờ (60/60) & giới hạn ngày để tiếp tục chạy ngay không cần chờ')}
          >
            <LightningIcon className="h-3 w-3" />
            {tr('Reset & Chạy tiếp')}
          </button>
        )}
        {onOpenLimits && (
          <button
            type="button"
            onClick={onOpenLimits}
            className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
            title={tr('Xem lịch sử giới hạn nền tảng & thời gian reset')}
          >
            <ShieldIcon className="h-3 w-3" />
            {tr('Lịch sử giới hạn')}
          </button>
        )}
        {status.lastSentAt > 0 && (
          <span className="text-muted-foreground">
            {new Date(status.lastSentAt).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        )}
      </div>
    </div>
  );
}
