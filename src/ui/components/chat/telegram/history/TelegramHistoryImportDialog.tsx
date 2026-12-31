import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, PauseCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ipc from '@/lib/ipc';
import { appLocale, tr } from '../../../../../shared/i18n';
import type { TelegramHistoryImportStatus, TelegramHistoryImportTarget } from '../../../../../shared/telegram/telegramHistoryImport';

function fmtElapsed(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}p ${String(s).padStart(2, '0')}s` : `${s}s`;
}

export default function TelegramHistoryImportDialog({ target, onClose }: {
  target: TelegramHistoryImportTarget;
  onClose: () => void;
}) {
  const { accountId, chatId } = target;
  const [status, setStatus] = useState<TelegramHistoryImportStatus>();
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [nowTick, setNowTick] = useState(() => Date.now());
  const actionPending = useRef(false);
  const actionVersion = useRef(0);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const version = actionVersion.current;
      try {
        const result = await ipc.telegramUser?.bulkHistoryStatus({ accountId, chatId });
        if (stopped || actionPending.current || version !== actionVersion.current) return;
        if (result?.success) {
          setStatus(result.status);
          setLoaded(true);
        } else {
          setError(result?.error || tr('Không đọc được trạng thái đồng bộ.'));
        }
      } catch {
        if (!stopped && version === actionVersion.current) setError(tr('Không đọc được trạng thái đồng bộ.'));
      } finally {
        if (!stopped) timer = setTimeout(poll, 1_500);
      }
    };
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [accountId, chatId]);

  const running = status?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  const changeState = async () => {
    if (actionPending.current) return;
    actionPending.current = true;
    actionVersion.current++;
    setWorking(true);
    setError('');
    try {
      const result = running
        ? await ipc.telegramUser?.pauseBulkHistory({ accountId, chatId })
        : await ipc.telegramUser?.startBulkHistory({ accountId, chatId });
      if (result?.success) setStatus(result.status);
      else setError(result?.error || tr('Không thực hiện được thao tác đồng bộ.'));
    } catch {
      setError(tr('Không thực hiện được thao tác đồng bộ.'));
    } finally {
      actionPending.current = false;
      setWorking(false);
    }
  };

  const format = new Intl.NumberFormat(appLocale());
  const isWaitingLimit = !!(running && status?.resumeAfter && status.resumeAfter > nowTick);
  const resumeTime = status?.resumeAfter && status.resumeAfter > nowTick
    ? new Date(status.resumeAfter).toLocaleString(appLocale()) : '';
  const hasErr = Boolean(error || status?.error);
  const elapsed = running && status?.startedAt ? fmtElapsed(nowTick - status.startedAt) : '';

  const badge = hasErr
    ? { cls: 'bg-red-500/15 text-red-400', icon: <AlertCircle className="w-3.5 h-3.5" />, text: tr('Có lỗi') }
    : isWaitingLimit
    ? { cls: 'bg-amber-500/15 text-amber-400', icon: <Clock className="w-3.5 h-3.5" />, text: tr('Chờ giới hạn Telegram') }
    : running
    ? { cls: 'bg-blue-500/15 text-blue-400', icon: <Loader2 className="w-3.5 h-3.5 animate-spin" />, text: tr('Đang đồng bộ') }
    : status?.state === 'paused'
    ? { cls: 'bg-amber-500/15 text-amber-400', icon: <PauseCircle className="w-3.5 h-3.5" />, text: tr('Đã tạm dừng') }
    : status?.state === 'completed'
    ? { cls: 'bg-emerald-500/15 text-emerald-400', icon: <CheckCircle2 className="w-3.5 h-3.5" />, text: tr('Đã hoàn tất') }
    : { cls: 'bg-muted text-muted-foreground', icon: null, text: loaded ? tr('Sẵn sàng đồng bộ') : tr('Đang đọc trạng thái…') };

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }} size="sm">
      <DialogHeader>
        <div>
          <DialogTitle>{chatId ? tr('Đồng bộ lịch sử hội thoại') : tr('Đồng bộ lịch sử tài khoản Telegram')}</DialogTitle>
          <DialogDescription>
            {tr('Tải tin nhắn cũ ở chế độ nền. Bạn có thể đóng cửa sổ này và tiếp tục chat. Ảnh, video và tệp được tải khi cần xem.')}
          </DialogDescription>
        </div>
        <DialogClose />
      </DialogHeader>
      <DialogBody className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${badge.cls}`} role="status">
            {badge.icon}
            {badge.text}
          </span>
          {elapsed && (
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
              <Clock className="w-3.5 h-3.5" /> {tr('Đã chạy: {{time}}', { time: elapsed })}
            </span>
          )}
        </div>

        {running && (
          <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
            <div className={`h-full rounded-full ${isWaitingLimit ? 'w-1/2 bg-amber-500/80' : 'w-2/5 bg-blue-500'} animate-pulse`} />
          </div>
        )}

        {status?.activeChatId && (running || status.state === 'paused') && (
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
            <span className="text-muted-foreground">{tr('Đang tải:')} </span>
            <span className="font-medium text-foreground">{status.activeChatName || status.activeChatId}</span>
          </div>
        )}

        {status && (
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <dt className="text-muted-foreground">{tr('Tin đã đọc')}</dt>
              <dd className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{format.format(status.read)}</dd>
            </div>
            <div className="rounded-lg border border-border bg-card px-3 py-2">
              <dt className="text-muted-foreground">{tr('Tin mới đã lưu')}</dt>
              <dd className="text-sm font-semibold text-foreground tabular-nums mt-0.5">+{format.format(status.inserted)}</dd>
            </div>
            {!chatId && (
              <div className="rounded-lg border border-border bg-card px-3 py-2">
                <dt className="text-muted-foreground">{tr('Hội thoại đã tải hết')}</dt>
                <dd className="text-sm font-semibold text-foreground tabular-nums mt-0.5">{format.format(status.completedChats)}</dd>
              </div>
            )}
            {status.unavailableChats > 0 && (
              <div className="rounded-lg border border-border bg-card px-3 py-2">
                <dt className="text-muted-foreground">{tr('Hạn chế truy cập')}</dt>
                <dd className="text-sm font-semibold text-amber-400 tabular-nums mt-0.5">{format.format(status.unavailableChats)}</dd>
              </div>
            )}
          </dl>
        )}

        {resumeTime && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
            {tr('Telegram yêu cầu tạm chờ. Sẽ tự động tiếp tục lúc {{time}}.', { time: resumeTime })}
          </div>
        )}
        {hasErr && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300 flex items-start gap-2" role="alert">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{error || status?.error}</span>
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr('Đóng')}</Button>
        <Button onClick={() => void changeState()} disabled={working || !loaded}>
          {running ? tr('Tạm dừng')
            : status?.state === 'paused' ? tr('Tiếp tục')
            : status?.state === 'completed' ? tr('Đồng bộ lại') : tr('Bắt đầu')}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
