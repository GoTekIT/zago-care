/**
 * ExternalCRMSyncPanel.tsx
 * Unified UI to configure, test (Mock / Dry-run), run Push/Pull/2-Way sync,
 * inspect field mapping, sync logs, and retry queue for BOTH:
 *  - SaleMate CRM
 *  - GoTek CRM
 */
import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { Button, Badge, Input } from '@/components/ui';
import { CheckCircleIcon, RefreshIcon, ShieldIcon, UploadIcon, DownloadIcon, AlertIcon } from '@/components/common/icons';

type ProviderKey = 'salemate' | 'gotek_crm';

interface CRMConfig {
  provider: ProviderKey;
  label: string;
  enabled: boolean;
  mockMode: boolean;
  endpointUrl: string;
  apiKey: string;
  workspaceId: string;
  conflictPolicy: 'newest_wins' | 'local_wins' | 'remote_wins';
  fieldMap: Record<string, string>;
  lastSyncedAt: number;
}

export default function ExternalCRMSyncPanel() {
  const showNotification = useAppStore((s) => s.showNotification);
  const [configs, setConfigs] = useState<Record<ProviderKey, CRMConfig> | null>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [retries, setRetries] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyProvider, setBusyProvider] = useState<string>('');
  const [lastPreview, setLastPreview] = useState<any | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ipc.growth?.externalSyncGetConfigs?.();
      if (res?.success) {
        setConfigs(res.configs);
        setLogs(res.logs || []);
        setRetries(res.retries || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const updateCfg = async (provider: ProviderKey, patch: Partial<CRMConfig>) => {
    setBusyProvider(`${provider}:save`);
    try {
      const res = await ipc.growth?.externalSyncSaveConfig?.({ provider, patch });
      if (res?.success && res.config) {
        setConfigs((prev) => (prev ? { ...prev, [provider]: res.config } : prev));
        showNotification(`Đã lưu cấu hình ${res.config.label}`, 'success');
      }
    } finally {
      setBusyProvider('');
    }
  };

  const handleTest = async (provider: ProviderKey) => {
    setBusyProvider(`${provider}:test`);
    try {
      const res = await ipc.growth?.externalSyncTest?.({ provider });
      showNotification(res?.message || (res?.success ? 'Kết nối thành công' : 'Lỗi kết nối'), res?.success ? 'success' : 'error');
    } finally {
      setBusyProvider('');
    }
  };

  const handleRun = async (provider: ProviderKey, direction: 'push' | 'pull' | 'both', dryRun: boolean) => {
    setBusyProvider(`${provider}:${dryRun ? 'dry' : direction}`);
    try {
      const res = await ipc.growth?.externalSyncRun?.({ provider, direction, dryRun, limit: 50 });
      if (res) {
        setLastPreview(res);
        showNotification(res.summary || 'Hoàn tất đồng bộ', res.success ? 'success' : 'warning');
        await load();
      }
    } finally {
      setBusyProvider('');
    }
  };

  const handleRetry = async (provider: ProviderKey) => {
    setBusyProvider(`${provider}:retry`);
    try {
      const res = await ipc.growth?.externalSyncRetryFailed?.({ provider });
      showNotification(`Đã thử lại ${res?.retried || 0} bản ghi (${res?.succeeded || 0} thành công, ${res?.failed || 0} lỗi)`, 'info');
      await load();
    } finally {
      setBusyProvider('');
    }
  };

  const renderCard = (provider: ProviderKey) => {
    const cfg = configs?.[provider];
    if (!cfg) return null;
    const providerRetries = retries.filter((r) => r.provider === provider);
    return (
      <div key={provider} className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h4 className="text-sm font-semibold text-foreground">{cfg.label}</h4>
              <Badge size="sm" variant={cfg.mockMode ? 'warning' : cfg.enabled ? 'success' : 'default'}>
                {cfg.mockMode ? 'Chế độ Mock an toàn' : cfg.enabled ? 'Đang bật' : 'Đã tắt'}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              Đồng bộ 2 chiều khách hàng, SĐT, giai đoạn Pipeline, điểm Nóng/Ấm/Lạnh & ghi chú.
              {cfg.lastSyncedAt > 0 ? ` · Lần cuối: ${new Date(cfg.lastSyncedAt).toLocaleString('vi-VN')}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.mockMode}
                onChange={(e) => void updateCfg(provider, { mockMode: e.target.checked })}
                className="accent-amber-500"
              />
              Mock (không gửi production)
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={cfg.enabled}
                onChange={(e) => void updateCfg(provider, { enabled: e.target.checked })}
                className="accent-emerald-500"
              />
              Kích hoạt đồng bộ thật
            </label>
          </div>
        </div>

        {!cfg.mockMode && (!cfg.endpointUrl.trim() || !cfg.apiKey.trim() || !cfg.enabled) && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-500">
            Trước khi đồng bộ thật với {cfg.label}, vui lòng nhập đầy đủ{' '}
            {[
              !cfg.endpointUrl.trim() ? 'Endpoint URL (http/https)' : '',
              !cfg.apiKey.trim() ? 'API Key / Token' : '',
              !cfg.enabled ? 'bật "Kích hoạt đồng bộ thật"' : '',
            ].filter(Boolean).join(', ')}.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div>
            <label className="block text-[11px] text-muted-foreground mb-1">Endpoint URL</label>
            <Input
              value={cfg.endpointUrl}
              placeholder={`Nhập Endpoint API của ${cfg.label} (bắt buộc khi tắt Mock)`}
              onChange={(e) => setConfigs((prev) => (prev ? { ...prev, [provider]: { ...prev[provider], endpointUrl: e.target.value } } : prev))}
              onBlur={() => void updateCfg(provider, { endpointUrl: cfg.endpointUrl })}
              className="h-8 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted-foreground mb-1">API Key / Token</label>
            <Input
              type="password"
              value={cfg.apiKey}
              placeholder="Để trống khi dùng Mock"
              onChange={(e) => setConfigs((prev) => (prev ? { ...prev, [provider]: { ...prev[provider], apiKey: e.target.value } } : prev))}
              onBlur={() => void updateCfg(provider, { apiKey: cfg.apiKey })}
              className="h-8 text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-muted-foreground mb-1">Xử lý xung đột</label>
            <select
              value={cfg.conflictPolicy}
              onChange={(e) => void updateCfg(provider, { conflictPolicy: e.target.value as any })}
              className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground"
            >
              <option value="newest_wins">Mới nhất thắng (Newest wins)</option>
              <option value="local_wins">Zago Care ưu tiên (Local wins)</option>
              <option value="remote_wins">{cfg.label} ưu tiên (Remote wins)</option>
            </select>
          </div>
        </div>

        <div className="rounded-lg bg-muted/40 border border-border/60 p-2.5 text-[11px] text-muted-foreground">
          <span className="font-semibold text-foreground mr-2">Ánh xạ trường:</span>
          {Object.entries(cfg.fieldMap).map(([k, v]) => (
            <span key={k} className="inline-block mr-3 font-mono">{k} → {v}</span>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={Boolean(busyProvider)} leftIcon={<CheckCircleIcon className="h-3.5 w-3.5" />} onClick={() => void handleTest(provider)}>
            Kiểm tra kết nối
          </Button>
          <Button size="sm" variant="outline" disabled={Boolean(busyProvider)} leftIcon={<ShieldIcon className="h-3.5 w-3.5" />} onClick={() => void handleRun(provider, 'both', true)}>
            Xem trước (Dry-run)
          </Button>
          <Button size="sm" variant="outline" disabled={Boolean(busyProvider)} leftIcon={<UploadIcon className="h-3.5 w-3.5" />} onClick={() => void handleRun(provider, 'push', false)}>
            Đẩy lên (Push)
          </Button>
          <Button size="sm" variant="outline" disabled={Boolean(busyProvider)} leftIcon={<DownloadIcon className="h-3.5 w-3.5" />} onClick={() => void handleRun(provider, 'pull', false)}>
            Kéo về (Pull)
          </Button>
          <Button size="sm" disabled={Boolean(busyProvider)} leftIcon={<RefreshIcon className="h-3.5 w-3.5" />} onClick={() => void handleRun(provider, 'both', false)}>
            Đồng bộ 2 chiều
          </Button>
          {providerRetries.length > 0 && (
            <Button size="sm" variant="outline" className="border-amber-500/40 text-amber-500" disabled={Boolean(busyProvider)} leftIcon={<AlertIcon className="h-3.5 w-3.5" />} onClick={() => void handleRetry(provider)}>
              Thử lại lỗi ({providerRetries.length})
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Đồng bộ khách hàng đa CRM — SaleMate & GoTek CRM</h3>
          <p className="text-xs text-muted-foreground">Mặc định chạy chế độ Mock an toàn — chống trùng theo SĐT/UID, hỗ trợ xem trước diff và hàng đợi thử lại.</p>
        </div>
        <Button size="sm" variant="ghost" leftIcon={<RefreshIcon className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />} onClick={() => void load()}>
          Làm mới
        </Button>
      </div>

      {renderCard('salemate')}
      {renderCard('gotek_crm')}

      {lastPreview && Array.isArray(lastPreview.diffPreview) && lastPreview.diffPreview.length > 0 && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-blue-400">{lastPreview.summary}</span>
            <button type="button" onClick={() => setLastPreview(null)} className="text-muted-foreground hover:text-foreground">Đóng</button>
          </div>
          <div className="max-h-40 overflow-y-auto divide-y divide-border/50 text-[11px]">
            {lastPreview.diffPreview.map((d: any, i: number) => (
              <div key={i} className="py-1 flex items-center justify-between gap-2">
                <span className="truncate text-foreground">{d.name} {d.phone ? `(${d.phone})` : ''}</span>
                <span className="shrink-0 font-mono text-muted-foreground">{d.direction.toUpperCase()} · {d.action}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {logs.length > 0 && (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-2 border-b border-border text-xs font-semibold text-foreground">Lịch sử đồng bộ CRM gần nhất</div>
          <div className="max-h-48 overflow-y-auto divide-y divide-border/60 text-[11px]">
            {logs.map((l) => (
              <div key={l.id} className="px-4 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-foreground">{l.summary}</p>
                  {l.error && <p className="truncate text-destructive">{l.error}</p>}
                </div>
                <span className="shrink-0 tabular-nums text-muted-foreground">{new Date(l.created_at).toLocaleString('vi-VN')}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
