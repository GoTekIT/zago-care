/**
 * MobileRemoteSettingsPanel.tsx (ZAGO15 #15)
 * Desktop Settings panel to enable/disable the LAN-only Mobile Remote Management App,
 * view LAN URLs, create/manage RBAC users (`admin | manager | sales | viewer`), revoke sessions,
 * and inspect the mobile security audit log.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { Badge, Button, Input } from '@/components/ui';
import { ShieldIcon, RefreshIcon, LockIcon } from '@/components/common/icons';

export default function MobileRemoteSettingsPanel() {
  const showNotification = useAppStore((s) => s.showNotification);
  const [enabled, setEnabled] = useState(false);
  const [lanUrls, setLanUrls] = useState<string[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [newUser, setNewUser] = useState({ username: '', password: '', displayName: '', role: 'viewer' });

  const load = useCallback(async () => {
    const res = await ipc.mobile?.getStatus?.();
    if (res?.success) {
      setEnabled(Boolean(res.enabled));
      setLanUrls(res.lanUrls || []);
      setUsers(res.users || []);
      setAuditLogs(res.auditLogs || []);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const toggleEnabled = async (next: boolean) => {
    const res = await ipc.mobile?.setEnabled?.({ enabled: next });
    if (res?.success) {
      setEnabled(next);
      showNotification(next ? 'Đã bật Mobile Remote App (chỉ mạng LAN nội bộ)' : 'Đã tắt Mobile Remote App', 'success');
    }
  };

  const handleCreateUser = async () => {
    const res = await ipc.mobile?.createUser?.(newUser);
    if (res?.success) {
      showNotification(`Đã tạo tài khoản mobile "${newUser.username}" (${newUser.role})`, 'success');
      setNewUser({ username: '', password: '', displayName: '', role: 'viewer' });
      await load();
    } else {
      showNotification(res?.error || 'Không tạo được tài khoản', 'error');
    }
  };

  const handleRevoke = async (id: number) => {
    const res = await ipc.mobile?.revokeSessions?.({ id });
    if (res?.success) {
      showNotification('Đã thu hồi mọi phiên đăng nhập của tài khoản này', 'info');
      await load();
    }
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <ShieldIcon className="h-4 w-4 text-blue-400" />
            Quản lý từ xa trên điện thoại (LAN-only · JWT & RBAC 4 vai trò)
          </h4>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Chỉ chấp nhận kết nối trực tiếp trong mạng LAN / Loopback. Từ chối hoàn toàn mạng công khai và mọi request qua tunnel (`X-Forwarded-For`, `CF-Connecting-IP`).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => void load()} leftIcon={<RefreshIcon className="h-3.5 w-3.5" />}>Làm mới</Button>
          <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
            <input type="checkbox" checked={enabled} onChange={(e) => void toggleEnabled(e.target.checked)} className="accent-blue-600" />
            {enabled ? 'Đang bật' : 'Đã tắt'}
          </label>
        </div>
      </div>

      {enabled && lanUrls.length > 0 && (
        <div className="rounded-lg bg-blue-500/10 border border-blue-500/25 p-3 space-y-1 text-xs">
          <p className="font-semibold text-blue-400">Địa chỉ mở trên điện thoại (cùng Wi-Fi / LAN):</p>
          {lanUrls.map((u) => <p key={u} className="font-mono text-foreground">{u}</p>)}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
        <Input placeholder="Username" value={newUser.username} onChange={(e) => setNewUser({ ...newUser, username: e.target.value })} className="h-8 text-xs" />
        <Input type="password" placeholder="Mật khẩu (>=6 ký tự)" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="h-8 text-xs" />
        <Input placeholder="Tên hiển thị" value={newUser.displayName} onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })} className="h-8 text-xs" />
        <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
          <option value="viewer">Viewer (Chỉ xem)</option>
          <option value="sales">Sales (Khách & Cảnh báo)</option>
          <option value="manager">Manager (QA, Doanh thu, Chiến dịch)</option>
          <option value="admin">Admin (Toàn quyền)</option>
        </select>
        <Button size="sm" onClick={() => void handleCreateUser()} leftIcon={<LockIcon className="h-3.5 w-3.5" />}>Tạo user</Button>
      </div>

      {users.length > 0 && (
        <div className="divide-y divide-border/60 rounded-lg border border-border overflow-hidden text-xs">
          {users.map((u) => (
            <div key={u.id} className="px-3 py-2 flex items-center justify-between gap-2">
              <div>
                <span className="font-semibold text-foreground">{u.display_name || u.username}</span>
                <span className="ml-2 font-mono text-[11px] text-muted-foreground">@{u.username}</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge size="sm" variant="info">{String(u.role).toUpperCase()}</Badge>
                <Button size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => void handleRevoke(u.id)}>Đăng xuất mọi máy</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {auditLogs.length > 0 && (
        <div className="space-y-1">
          <p className="text-[11px] font-semibold text-muted-foreground">Nhật ký bảo mật Mobile gần nhất</p>
          <div className="max-h-32 overflow-y-auto divide-y divide-border/50 text-[10px] font-mono text-muted-foreground">
            {auditLogs.slice(0, 10).map((l) => (
              <div key={l.id} className="py-1 flex justify-between gap-2">
                <span className="truncate">[{l.status}] {l.username || 'anon'} · {l.action} · {l.target}</span>
                <span className="shrink-0">{new Date(l.created_at).toLocaleTimeString('vi-VN')}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
