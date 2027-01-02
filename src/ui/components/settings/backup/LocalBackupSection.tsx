/**
 * LocalBackupSection.tsx (ZAGO15 #11)
 * Local automated SQLite backup, SHA-256 verification, dry-run restore check,
 * safe restore with pre-restore snapshot, and one-click rollback.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { Button, Badge } from '@/components/ui';
import { CheckCircleIcon, DownloadIcon, RefreshIcon, ShieldIcon, AlertIcon } from '@/components/common/icons';

function fmtBytes(b: number): string {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(2)} MB`;
}

export default function LocalBackupSection() {
  const showNotification = useAppStore((s) => s.showNotification);
  const [items, setItems] = useState<any[]>([]);
  const [preRestore, setPreRestore] = useState<any[]>([]);
  const [dir, setDir] = useState('');
  const [busy, setBusy] = useState('');
  const [verifyReport, setVerifyReport] = useState<any | null>(null);

  const load = useCallback(async () => {
    const [bRes, pRes] = await Promise.all([
      ipc.localBackup?.list?.().catch(() => null),
      ipc.localBackup?.listPreRestore?.().catch(() => null),
    ]);
    if (bRes?.success) { setItems(bRes.items || []); setDir(bRes.dir || ''); }
    if (pRes?.success) setPreRestore(pRes.items || []);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleCreate = async () => {
    setBusy('create');
    try {
      const res = await ipc.localBackup?.create?.({ keepCount: 10 });
      if (res?.success) {
        showNotification(`Đã tạo bản sao lưu cục bộ (${res.meta.fileName})`, 'success');
        await load();
      } else {
        showNotification(res?.error || 'Không tạo được bản sao lưu', 'error');
      }
    } finally { setBusy(''); }
  };

  const handleVerify = async (backupPath: string) => {
    setBusy(`verify:${backupPath}`);
    try {
      const res = await ipc.localBackup?.verify?.({ backupPath });
      if (res?.success && res.report) {
        setVerifyReport(res.report);
        showNotification(
          res.report.ok ? 'Bản sao lưu toàn vẹn (SHA-256 + PRAGMA integrity_check OK)' : 'Bản sao lưu có lỗi toàn vẹn!',
          res.report.ok ? 'success' : 'error',
        );
      }
    } finally { setBusy(''); }
  };

  const handleDryRun = async (backupPath: string) => {
    setBusy(`dry:${backupPath}`);
    try {
      const res = await ipc.localBackup?.restore?.({ backupPath, dryRun: true });
      if (res?.verifyReport) setVerifyReport(res.verifyReport);
      showNotification(
        res?.ok ? 'Kiểm tra phục hồi thử (Dry-run) thành công — không chạm DB đang chạy' : (res?.error || 'Dry-run thất bại'),
        res?.ok ? 'success' : 'error',
      );
    } finally { setBusy(''); }
  };

  const handleRollback = async (snapshotPath: string) => {
    setBusy(`rb:${snapshotPath}`);
    try {
      const res = await ipc.localBackup?.rollback?.({ snapshotPath });
      showNotification(res?.ok ? 'Đã hoàn tác về bản trước phục hồi — hãy khởi động lại app' : (res?.error || 'Hoàn tác lỗi'), res?.ok ? 'success' : 'error');
    } finally { setBusy(''); }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <ShieldIcon className="h-4 w-4 text-emerald-400" />
            Sao lưu cục bộ & Kiểm tra phục hồi (SHA-256 + Integrity Check)
          </h4>
          {dir && <p className="text-[11px] font-mono text-muted-foreground mt-0.5 truncate">{dir}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void load()} leftIcon={<RefreshIcon className="h-3.5 w-3.5" />}>Làm mới</Button>
          <Button size="sm" disabled={Boolean(busy)} onClick={() => void handleCreate()} leftIcon={<DownloadIcon className="h-3.5 w-3.5" />}>
            {busy === 'create' ? 'Đang sao lưu...' : 'Tạo bản sao lưu ngay'}
          </Button>
        </div>
      </div>

      {verifyReport && (
        <div className={`rounded-lg border p-3 text-xs space-y-1 ${verifyReport.ok ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400' : 'border-destructive/35 bg-destructive/10 text-destructive'}`}>
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              {verifyReport.ok ? <CheckCircleIcon className="h-3.5 w-3.5" /> : <AlertIcon className="h-3.5 w-3.5" />}
              {verifyReport.ok ? 'Bản sao lưu hợp lệ 100%' : 'Phát hiện lỗi toàn vẹn'}
            </span>
            <button type="button" onClick={() => setVerifyReport(null)} className="text-[11px] underline">Đóng</button>
          </div>
          <p className="font-mono text-[10px]">SHA-256: {verifyReport.sha256Match ? 'KHỚP' : 'LỆCH'} ({String(verifyReport.sha256Actual || '').slice(0, 16)}...) · integrity_check: {verifyReport.integrityCheck} · FK lỗi: {verifyReport.foreignKeyErrors}</p>
        </div>
      )}

      {items.length === 0 ? (
        <p className="text-xs text-muted-foreground">Chưa có bản sao lưu cục bộ nào. Nhấn "Tạo bản sao lưu ngay" để tạo snapshot đầu tiên kèm checksum SHA-256.</p>
      ) : (
        <div className="divide-y divide-border/60 rounded-lg border border-border overflow-hidden">
          {items.slice(0, 8).map((b) => (
            <div key={b.fileName} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <p className="font-mono font-medium text-foreground truncate">{b.fileName}</p>
                <p className="text-[10px] text-muted-foreground">
                  {fmtBytes(b.sizeBytes)} · {new Date(b.createdAt).toLocaleString('vi-VN')}
                  {b.sha256 ? ` · sha256: ${b.sha256.slice(0, 10)}…` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={Boolean(busy)} onClick={() => void handleVerify(b.filePath)}>Kiểm tra SHA-256</Button>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={Boolean(busy)} onClick={() => void handleDryRun(b.filePath)}>Thử phục hồi (Dry-run)</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {preRestore.length > 0 && (
        <div className="pt-2 border-t border-border/60 space-y-1.5">
          <p className="text-[11px] font-semibold text-muted-foreground">Bản an toàn trước khi phục hồi (Hoàn tác 1 chạm)</p>
          {preRestore.slice(0, 3).map((s) => (
            <div key={s.fileName} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="truncate font-mono text-muted-foreground">{s.fileName} ({fmtBytes(s.sizeBytes)})</span>
              <Badge size="sm" variant="warning" className="cursor-pointer" onClick={() => void handleRollback(s.filePath)}>Hoàn tác</Badge>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
