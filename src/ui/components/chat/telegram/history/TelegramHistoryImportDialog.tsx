import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import ipc from '@/lib/ipc';
import { appLocale, tr } from '../../../../../shared/i18n';
import type { TelegramHistoryImportStatus, TelegramHistoryImportTarget } from '../../../../../shared/telegram/telegramHistoryImport';

export default function TelegramHistoryImportDialog({ target, onClose }: {
  target: TelegramHistoryImportTarget;
  onClose: () => void;
}) {
  const { accountId, chatId } = target;
  const [status, setStatus] = useState<TelegramHistoryImportStatus>();
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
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
  const resumeTime = status?.resumeAfter && status.resumeAfter > Date.now()
    ? new Date(status.resumeAfter).toLocaleString(appLocale()) : '';
  const statusText = running ? tr('Đang đồng bộ')
    : status?.state === 'paused' ? tr('Đã tạm dừng')
    : status?.state === 'completed' ? tr('Đã hoàn tất')
    : loaded ? tr('Sẵn sàng đồng bộ') : tr('Đang đọc trạng thái…');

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
      <DialogBody>
        <p className="mb-2 text-sm font-medium" role="status">{statusText}</p>
        {status && (
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-sm">
            <dt>{tr('Tin đã đọc từ Telegram')}</dt><dd className="tabular-nums">{format.format(status.read)}</dd>
            <dt>{tr('Tin mới đã lưu')}</dt><dd className="tabular-nums">{format.format(status.inserted)}</dd>
            {!chatId && <><dt>{tr('Hội thoại đã tải hết')}</dt><dd>{format.format(status.completedChats)}</dd></>}
            {status.unavailableChats > 0 && (
              <><dt>{tr('Hội thoại Telegram hạn chế truy cập')}</dt><dd>{format.format(status.unavailableChats)}</dd></>
            )}
          </dl>
        )}
        {resumeTime && <p className="mt-3 text-sm text-muted-foreground">{tr('Telegram cho phép thử lại lúc {{time}}.', { time: resumeTime })}</p>}
        {(error || status?.error) && <p className="mt-3 text-sm text-destructive" role="alert">{error || status?.error}</p>}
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
