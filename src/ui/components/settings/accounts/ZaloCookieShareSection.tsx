import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { Button, Switch } from '@/components/ui';
import { CheckIcon, CookieIcon, CopyIcon, GlobeIcon, KeyIcon, LinkIcon, RefreshIcon, ShieldIcon, TrashIcon } from '@/components/common/icons';
import { showConfirm } from '@/components/common/ConfirmDialog';
import { tr } from '../../../../shared/i18n';
import { trx } from '@/lib/i18n/trx';

interface SharedDeviceInfo {
  employee_id: string;
  username: string;
  display_name: string;
  last_login: string;
  is_active: number;
  online: boolean;
}

export default function ZaloCookieShareSection({ accountId }: { accountId: string }) {
  const showNotification = useAppStore((s) => s.showNotification);
  const [mode, setMode] = useState<'shared' | 'raw'>('shared');
  const [enableTunnel, setEnableTunnel] = useState(true);
  const [cookieJson, setCookieJson] = useState('');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [lanUrl, setLanUrl] = useState('');
  const [tunnelUrl, setTunnelUrl] = useState<string | null>(null);
  const [devices, setDevices] = useState<SharedDeviceInfo[]>([]);
  const [maxDevices, setMaxDevices] = useState(10);
  const [revoking, setRevoking] = useState(false);

  const loadDevices = useCallback(async () => {
    try {
      const res = await ipc.login?.getSharedDevices?.(accountId);
      if (res?.success) {
        setDevices(res.devices || []);
        setMaxDevices(res.maxDevices || 10);
        if (res.lanUrl) setLanUrl(res.lanUrl);
        setTunnelUrl(res.tunnelUrl || null);
      }
    } catch {}
  }, [accountId]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  const handleGetCookie = async (targetMode: 'shared' | 'raw' = mode) => {
    setLoading(true);
    setError('');
    setCopied(false);
    try {
      const res = await ipc.login?.exportCookie?.({
        zaloId: accountId,
        mode: targetMode,
        enableTunnel: targetMode === 'shared' ? enableTunnel : false,
      });
      if (!res?.success || !res.json) {
        setError(res?.error || tr('Không thể lấy cookie'));
        return;
      }
      setCookieJson(res.json);
      if (res.lanUrl) setLanUrl(res.lanUrl);
      if (res.tunnelUrl !== undefined) setTunnelUrl(res.tunnelUrl || null);
      if (res.maxDevices) setMaxDevices(res.maxDevices);

      try {
        await navigator.clipboard.writeText(res.json);
        setCopied(true);
        setTimeout(() => setCopied(false), 3000);
        showNotification(
          targetMode === 'shared'
            ? tr('Đã lấy & sao chép Cookie Đa Máy Realtime! Dán vào mục Thêm tài khoản → Zalo → Cookies trên tối đa 10 máy khác.')
            : tr('Đã lấy & sao chép Cookie Zalo thuần!'),
          'success',
        );
      } catch {
        showNotification(tr('Đã tạo Cookie — bấm nút Sao chép bên dưới để copy.'), 'success');
      }
      if (targetMode === 'shared') void loadDevices();
    } catch (err: any) {
      setError(err?.message || tr('Lỗi lấy cookie'));
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!cookieJson) return;
    try {
      await navigator.clipboard.writeText(cookieJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
      showNotification(tr('Đã sao chép Cookie vào bộ nhớ tạm'), 'success');
    } catch {
      showNotification(tr('Không thể tự sao chép — hãy bôi đen và Ctrl+C'), 'warning');
    }
  };

  const handleRevoke = async () => {
    const ok = await showConfirm({
      title: tr('Thu hồi toàn bộ thiết bị dùng chung?'),
      message: tr('Tất cả các máy đang dùng chung tài khoản Zalo này qua Cookie Đa Máy sẽ bị ngắt kết nối và mã chia sẻ cũ sẽ hết hiệu lực.'),
      variant: 'danger',
      confirmText: tr('Thu hồi ngay'),
    });
    if (!ok) return;
    setRevoking(true);
    try {
      const res = await ipc.login?.revokeSharedCookie?.(accountId);
      if (res?.success) {
        setCookieJson('');
        showNotification(tr('Đã thu hồi {{v1}} thiết bị và làm mới mã chia sẻ', { v1: res.revokedCount ?? 0 }), 'success');
        void loadDevices();
      } else {
        showNotification(res?.error || tr('Thu hồi thất bại'), 'error');
      }
    } finally {
      setRevoking(false);
    }
  };

  const onlineCount = devices.filter((d) => d.online).length;

  return (
    <div className="space-y-3 text-xs">
      {/* Mode switcher */}
      <div className="flex gap-1.5 rounded-lg bg-muted p-1">
        <button
          type="button"
          onClick={() => { setMode('shared'); setCookieJson(''); setError(''); }}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors ${
            mode === 'shared'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <LinkIcon className="h-3.5 w-3.5" />
          {tr('Cookie Đa Máy Realtime (10 app)')}
        </button>
        <button
          type="button"
          onClick={() => { setMode('raw'); setCookieJson(''); setError(''); }}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors ${
            mode === 'raw'
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          <CookieIcon className="h-3.5 w-3.5" />
          {tr('Cookie Zalo thuần (JSON)')}
        </button>
      </div>

      {mode === 'shared' ? (
        <div className="space-y-2.5 rounded-xl border border-primary/25 bg-primary/5 p-3">
          <p className="text-[11px] leading-relaxed text-foreground/90">
            {tr('Cho phép tối đa {{v1}} ứng dụng Zago Care cùng dùng chung 1 tài khoản Zalo song song mà KHÔNG bị đăng xuất lẫn nhau. Tin nhắn, CRM và các chiến dịch đang chạy sẽ đồng bộ tức thì theo thời gian thực.', { v1: maxDevices })}
          </p>
          <Switch
            size="sm"
            checked={enableTunnel}
            disabled={loading}
            onCheckedChange={setEnableTunnel}
            label={tr('Mở kết nối qua Internet (Cloudflare Tunnel)')}
            description={tr('Bật để máy ở mạng Wi-Fi/4G khác vẫn dán cookie và dùng chung realtime được (cùng mạng LAN luôn tự nhận tốc độ cao).')}
          />
          {(lanUrl || tunnelUrl) && (
            <div className="flex flex-wrap gap-2 text-[11px] text-muted-foreground">
              {lanUrl && (
                <span className="inline-flex items-center gap-1 rounded bg-card px-2 py-0.5 border border-border">
                  LAN: <code className="font-mono text-foreground">{lanUrl}</code>
                </span>
              )}
              {tunnelUrl && (
                <span className="inline-flex items-center gap-1 rounded bg-card px-2 py-0.5 border border-green-500/30 text-green-400">
                  <GlobeIcon className="h-3 w-3" />
                  <code className="font-mono">{tunnelUrl}</code>
                </span>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3 text-[11px] leading-relaxed text-muted-foreground">
          {tr('Xuất chuỗi JSON gốc { imei, cookies, userAgent } để sao lưu hoặc chuyển sang máy mới. Lưu ý: nếu 2 máy cùng đăng nhập trực tiếp bằng Cookie thuần một lúc, máy chủ Zalo sẽ đá phiên cũ (hãy dùng tab Cookie Đa Máy Realtime nếu muốn chạy song song tới 10 máy).')}
        </div>
      )}

      {/* Action button */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          leftIcon={<KeyIcon className="h-3.5 w-3.5" />}
          onClick={() => void handleGetCookie(mode)}
          disabled={loading}
        >
          {loading
            ? tr('Đang lấy Cookie...')
            : mode === 'shared'
              ? tr('Get Cookie Đa Máy & Sao chép')
              : tr('Get Cookie thuần & Sao chép')}
        </Button>
        {cookieJson && (
          <Button
            variant="outline"
            size="sm"
            leftIcon={copied ? <CheckIcon className="h-3.5 w-3.5 text-green-400" /> : <CopyIcon className="h-3.5 w-3.5" />}
            onClick={() => void handleCopy()}
          >
            {copied ? tr('Đã sao chép!') : tr('Sao chép lại')}
          </Button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          {error}
        </div>
      )}

      {/* Cookie JSON preview */}
      {cookieJson && (
        <div>
          <textarea
            readOnly
            value={cookieJson}
            rows={5}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-lg border border-input bg-background px-2.5 py-2 font-mono text-[11px] text-foreground/90 focus:outline-none focus:border-primary resize-none"
          />
          <p className="mt-1 text-[10px] text-muted-foreground">
            {tr('Ở máy khác: mở Thêm tài khoản → Zalo cá nhân → tab Cookies / Đa máy → dán đoạn mã trên và bấm Đăng nhập.')}
          </p>
        </div>
      )}

      {/* Connected shared devices tracker (up to 10) */}
      {mode === 'shared' && (
        <div className="rounded-xl border border-border/70 bg-muted/30 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <ShieldIcon className="h-3.5 w-3.5 text-primary" />
              <span>
                {trx('Thiết bị đang dùng chung: <0>{{v1}}/{{v2}}</0>', {
                  0: <span className="font-semibold text-primary tabular-nums" />,
                  v1: devices.length,
                  v2: maxDevices,
                })}
              </span>
              {onlineCount > 0 && (
                <span className="rounded-full bg-green-500/15 px-1.5 py-0.5 text-[10px] text-green-400">
                  {tr('{{v1}} online', { v1: onlineCount })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button variant="ghost" size="sm" leftIcon={<RefreshIcon className="h-3 w-3" />} onClick={() => void loadDevices()}>
                {tr('Cập nhật')}
              </Button>
              {devices.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<TrashIcon className="h-3 w-3" />}
                  onClick={() => void handleRevoke()}
                  disabled={revoking}
                  className="text-destructive hover:text-destructive"
                >
                  {revoking ? tr('Đang thu hồi...') : tr('Thu hồi hết')}
                </Button>
              )}
            </div>
          </div>
          {devices.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              {tr('Chưa có máy nào kết nối bằng Cookie Đa Máy. Bấm "Get Cookie Đa Máy" rồi gửi cho các máy còn lại nhập vào để chạy song song.')}
            </p>
          ) : (
            <ul className="divide-y divide-border/50">
              {devices.map((dev) => (
                <li key={dev.employee_id} className="flex items-center justify-between py-1.5 text-[11px]">
                  <span className="flex items-center gap-2 text-foreground font-medium truncate">
                    <span className={`h-2 w-2 rounded-full ${dev.online ? 'bg-green-400 animate-pulse' : 'bg-muted-foreground/40'}`} />
                    {dev.display_name}
                  </span>
                  <span className="text-muted-foreground shrink-0">
                    {dev.online ? tr('Đang đồng bộ realtime') : tr('Ngoại tuyến')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
