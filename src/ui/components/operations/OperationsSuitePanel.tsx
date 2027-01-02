/**
 * OperationsSuitePanel.tsx
 * Unified 6-tab Operations Center for Zago Care v2.2.3 (100% lucide-react icons):
 *  - fanpage:   Facebook Fanpage Auto-Comment -> Hide + Auto-Inbox + Hot Pipeline
 *  - autoreply: AI 3-Mode Auto-Reply (Work-Hours Copilot / Anti-Drop SLA / After-Hours)
 *  - qa:        AI Daily Staff CSKH Quality Audit (Auto QA + Lark Bot)
 *  - routing:   Multi-Device Team Routing (Round-Robin) & Anti-Drop SLA Escalation
 *  - storage:   Smart Storage Optimizer (DB + WAL + Media Cache >30/60/90d & Muted/Khác)
 *  - health:    Unified Account Health Radar (Zalo / Facebook Personal E2EE & Fanpage / Telegram)
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Bot,
  CheckCircle2,
  Clock,
  Database,
  HardDrive,
  HeartPulse,
  Loader2,
  MessageSquareText,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Users,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import { useAppStore } from '@/store/app/appStore';

export type OpsTabId = 'fanpage' | 'autoreply' | 'qa' | 'routing' | 'storage' | 'health';

interface Props {
  defaultTab?: OpsTabId;
  visibleTabs?: OpsTabId[];
}

const ALL_TABS: Array<{ id: OpsTabId; label: string; icon: React.ComponentType<any> }> = [
  { id: 'fanpage',   label: 'Fanpage Auto-Comment', icon: Store },
  { id: 'autoreply', label: 'AI Trực ca 3 chế độ',  icon: Bot },
  { id: 'qa',        label: 'AI Auto QA Nhân sự',   icon: Award },
  { id: 'routing',   label: 'Team Routing & SLA',   icon: Users },
  { id: 'storage',   label: 'Dọn dẹp & Nén DB',     icon: HardDrive },
  { id: 'health',    label: 'Radar Tài khoản',      icon: HeartPulse },
];

function fmtBytes(bytes: number): string {
  const n = Number(bytes) || 0;
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}

export default function OperationsSuitePanel({ defaultTab = 'fanpage', visibleTabs }: Props) {
  const tabs = visibleTabs ? ALL_TABS.filter((t) => visibleTabs.includes(t.id)) : ALL_TABS;
  const [tab, setTab] = useState<OpsTabId>(tabs.some((t) => t.id === defaultTab) ? defaultTab : tabs[0].id);
  const showNotification = useAppStore((s) => s.showNotification);
  const accounts = useAccountStore((s) => s.accounts);
  const fbAccounts = accounts.filter((a) => a.channel === 'facebook');

  // ── 1. Fanpage Auto-Comment state ──────────────────────────────────────
  const [fpRules, setFpRules] = useState<any[]>([]);
  const [fpLogs, setFpLogs] = useState<any[]>([]);
  const [fpPolling, setFpPolling] = useState(false);
  const [newRule, setNewRule] = useState({
    page_account_id: fbAccounts[0]?.zalo_id || '',
    post_id: '',
    keywords: 'giá,inbox,ib,tư vấn,đặt hàng,báo giá',
    detect_phone: 1,
    auto_hide_comment: 1,
    auto_inbox_enabled: 1,
    push_hot_pipeline: 1,
    inbox_template: 'Chào {name}, shop đã nhận được bình luận của bạn và gửi thông tin tư vấn chi tiết ngay tại đây ạ!',
  });

  // ── 2. AI 3-Mode Auto-Reply state ──────────────────────────────────────
  const [arConfig, setArConfig] = useState<any>(null);
  const [arInWork, setArInWork] = useState(true);
  const [arLogs, setArLogs] = useState<any[]>([]);
  const [arSaving, setArSaving] = useState(false);

  // ── 3. AI Auto QA state ────────────────────────────────────────────────
  const [qaReports, setQaReports] = useState<any[]>([]);
  const [qaRunning, setQaRunning] = useState(false);

  // ── 4. Team Routing & SLA state ────────────────────────────────────────
  const [rtConfig, setRtConfig] = useState<any>(null);
  const [rtEmployees, setRtEmployees] = useState<any[]>([]);
  const [rtSlaEvents, setRtSlaEvents] = useState<any[]>([]);
  const [rtSaving, setRtSaving] = useState(false);

  // ── 5. Storage Optimizer state ─────────────────────────────────────────
  const [storage, setStorage] = useState<any>(null);
  const [storageBusy, setStorageBusy] = useState(false);

  // ── 6. Account Health Radar state ──────────────────────────────────────
  const [health, setHealth] = useState<any>(null);
  const [healthLoading, setHealthLoading] = useState(false);

  const loadTab = useCallback(async (t: OpsTabId) => {
    try {
      if (t === 'fanpage') {
        const res = await ipc.ops?.fanpageRulesList();
        if (res?.success) {
          setFpRules(res.rules || []);
          setFpLogs(res.logs || []);
        }
      } else if (t === 'autoreply') {
        const res = await ipc.ops?.autoReplyGet();
        if (res?.success) {
          setArConfig(res.config);
          setArInWork(Boolean(res.inWorkHours));
          setArLogs(res.logs || []);
        }
      } else if (t === 'qa') {
        const res = await ipc.ops?.staffQaList();
        if (res?.success) setQaReports(res.reports || []);
      } else if (t === 'routing') {
        const res = await ipc.ops?.routingGet();
        if (res?.success) {
          setRtConfig(res.config);
          setRtEmployees(res.employees || []);
          setRtSlaEvents(res.slaEvents || []);
        }
      } else if (t === 'storage') {
        setStorageBusy(true);
        const res = await ipc.ops?.storageAnalyze();
        if (res?.success) setStorage(res.analysis);
        setStorageBusy(false);
      } else if (t === 'health') {
        setHealthLoading(true);
        const res = await ipc.ops?.healthSnapshot();
        if (res?.success) setHealth(res);
        setHealthLoading(false);
      }
    } catch {
      setStorageBusy(false);
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  return (
    <div className="space-y-4">
      {/* Top tab strip */}
      {tabs.length > 1 && (
        <div className="flex flex-wrap gap-1.5 border-b border-border pb-2.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-muted/60 text-muted-foreground hover:text-foreground hover:bg-muted'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* ═══ TAB 1: FANPAGE AUTO-COMMENT ═══ */}
      {tab === 'fanpage' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Store className="w-4 h-4 text-blue-400" />
                Facebook Fanpage Auto-Comment → Ẩn bình luận chống cướp khách + Tự nhắn Messenger + Đẩy Pipeline Nóng
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Tự quét bình luận chứa SĐT hoặc từ khóa mua hàng trên bài viết Fanpage mỗi 90 giây.
              </p>
            </div>
            <button
              type="button"
              disabled={fpPolling}
              onClick={async () => {
                setFpPolling(true);
                try {
                  const r = await ipc.ops?.fanpagePollNow();
                  showNotification(`Đã quét ${r?.checkedRules || 0} quy tắc · xử lý ${r?.processedComments || 0} bình luận mới`, 'success');
                  await loadTab('fanpage');
                } finally {
                  setFpPolling(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
            >
              {fpPolling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              Quét bình luận ngay
            </button>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <p className="text-xs font-bold text-foreground">Thêm quy tắc Auto-Comment mới</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-muted-foreground block mb-1">Tài khoản Fanpage / Facebook</label>
                <select
                  value={newRule.page_account_id}
                  onChange={(e) => setNewRule((p) => ({ ...p, page_account_id: e.target.value }))}
                  className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <option value="">-- Chọn tài khoản Facebook / Fanpage --</option>
                  {fbAccounts.map((a) => (
                    <option key={a.zalo_id} value={a.zalo_id}>
                      {a.full_name || a.zalo_id}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[11px] text-muted-foreground block mb-1">Post ID hoặc Link bài viết Fanpage</label>
                <input
                  value={newRule.post_id}
                  onChange={(e) => setNewRule((p) => ({ ...p, post_id: e.target.value }))}
                  placeholder="https://www.facebook.com/... hoặc Post ID"
                  className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="text-[11px] text-muted-foreground block mb-1">Từ khóa kích hoạt (cách nhau bằng dấu phẩy)</label>
                <input
                  value={newRule.keywords}
                  onChange={(e) => setNewRule((p) => ({ ...p, keywords: e.target.value }))}
                  className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="md:col-span-2">
                <label className="text-[11px] text-muted-foreground block mb-1">Mẫu tin nhắn Messenger tự động (dùng {'{name}'}, {'{phone}'}, {'{keyword}'})</label>
                <textarea
                  rows={2}
                  value={newRule.inbox_template}
                  onChange={(e) => setNewRule((p) => ({ ...p, inbox_template: e.target.value }))}
                  className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap gap-3 text-[11px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={newRule.detect_phone === 1} onChange={(e) => setNewRule((p) => ({ ...p, detect_phone: e.target.checked ? 1 : 0 }))} />
                  Bắt tự động SĐT
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={newRule.auto_hide_comment === 1} onChange={(e) => setNewRule((p) => ({ ...p, auto_hide_comment: e.target.checked ? 1 : 0 }))} />
                  Tự ẩn bình luận công khai
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={newRule.auto_inbox_enabled === 1} onChange={(e) => setNewRule((p) => ({ ...p, auto_inbox_enabled: e.target.checked ? 1 : 0 }))} />
                  Tự nhắn Messenger
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={newRule.push_hot_pipeline === 1} onChange={(e) => setNewRule((p) => ({ ...p, push_hot_pipeline: e.target.checked ? 1 : 0 }))} />
                  Đẩy Pipeline Khách Nóng
                </label>
              </div>
              <button
                type="button"
                disabled={!newRule.page_account_id}
                onClick={async () => {
                  const res = await ipc.ops?.fanpageRuleSave(newRule);
                  if (res?.success) {
                    showNotification('Đã lưu quy tắc Auto-Comment Fanpage!', 'success');
                    setNewRule((p) => ({ ...p, post_id: '' }));
                    await loadTab('fanpage');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Lưu quy tắc
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <p className="text-xs font-bold text-foreground">Quy tắc đang cấu hình ({fpRules.length})</p>
              {fpRules.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">Chưa có quy tắc nào.</p>
              ) : (
                fpRules.map((r) => (
                  <div key={r.id} className="rounded-lg border border-border/80 bg-background/60 p-2.5 flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold text-foreground truncate">{r.page_name} {r.post_id ? `· ${r.post_id.slice(0, 28)}` : ''}</p>
                      <p className="text-[11px] text-muted-foreground">Từ khóa: {r.keywords}</p>
                      <p className="text-[10px] text-emerald-400">
                        {[r.auto_hide_comment ? 'Ẩn comment' : '', r.auto_inbox_enabled ? 'Auto-Inbox' : '', r.push_hot_pipeline ? 'Pipeline Nóng' : ''].filter(Boolean).join(' · ')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await ipc.ops?.fanpageRuleDelete({ id: r.id });
                        await loadTab('fanpage');
                      }}
                      className="p-1 text-muted-foreground hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <p className="text-xs font-bold text-foreground">Nhật ký xử lý bình luận ({fpLogs.length})</p>
              <div className="max-h-56 overflow-y-auto space-y-1.5">
                {fpLogs.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-4 text-center">Chưa có bình luận nào được xử lý.</p>
                ) : (
                  fpLogs.map((l) => (
                    <div key={l.id} className="rounded-lg border border-border/70 bg-background/60 p-2 text-[11px] space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-foreground">{l.commenter_name}</span>
                        <span className="text-[10px] text-emerald-400">{l.detected_phone || l.matched_keyword}</span>
                      </div>
                      <p className="text-muted-foreground truncate">"{l.comment_text}"</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══ TAB 2: AI 3-MODE AUTO-REPLY ═══ */}
      {tab === 'autoreply' && arConfig && (
        <div className="space-y-4">
          <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-purple-400" />
                AI Trực ca Ngoài giờ & Tự động Phản hồi Thông minh (3 chế độ)
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Trạng thái hiện tại: <strong className="text-foreground">{arInWork ? 'Trong giờ hành chính' : 'Ngoài giờ hành chính (AI trực ca)'}</strong> · Tuyệt đối bỏ qua nhóm, hội thoại tắt thông báo & mục Khác.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={arConfig.enabled}
                onChange={(e) => setArConfig((p: any) => ({ ...p, enabled: e.target.checked }))}
                className="w-4 h-4 accent-purple-500"
              />
              Bật AI Trực ca
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <p className="text-xs font-bold text-blue-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" /> 1. Trong giờ hành chính
              </p>
              <p className="text-[11px] text-muted-foreground">AI chỉ gợi ý câu trả lời trong khung chat để nhân sự duyệt 1 chạm.</p>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="text-[10px] text-muted-foreground block">Từ giờ</label>
                  <input type="number" min={0} max={23} value={arConfig.workStartHour} onChange={(e) => setArConfig((p: any) => ({ ...p, workStartHour: Number(e.target.value) }))} className="w-full bg-background border border-input rounded px-2 py-1 text-xs" />
                </div>
                <div>
                  <label className="text-[10px] text-muted-foreground block">Đến giờ</label>
                  <input type="number" min={0} max={23} value={arConfig.workEndHour} onChange={(e) => setArConfig((p: any) => ({ ...p, workEndHour: Number(e.target.value) }))} className="w-full bg-background border border-input rounded px-2 py-1 text-xs" />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" /> 2. Chống bỏ sót SLA
                </p>
                <input type="checkbox" checked={arConfig.slaFallbackEnabled} onChange={(e) => setArConfig((p: any) => ({ ...p, slaFallbackEnabled: e.target.checked }))} />
              </div>
              <p className="text-[11px] text-muted-foreground">Quá số phút sau nhân sự chưa rep → AI tự gửi lời chào giữ chân khách:</p>
              <input type="number" min={1} max={60} value={arConfig.slaMinutes} onChange={(e) => setArConfig((p: any) => ({ ...p, slaMinutes: Number(e.target.value) }))} className="w-full bg-background border border-input rounded px-2 py-1 text-xs" />
              <textarea rows={2} value={arConfig.slaFallbackMessage} onChange={(e) => setArConfig((p: any) => ({ ...p, slaFallbackMessage: e.target.value }))} className="w-full bg-background border border-input rounded px-2 py-1 text-[11px]" />
            </div>

            <div className="rounded-xl border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" /> 3. Trực ca Ngoài giờ
                </p>
                <input type="checkbox" checked={arConfig.afterHoursEnabled} onChange={(e) => setArConfig((p: any) => ({ ...p, afterHoursEnabled: e.target.checked }))} />
              </div>
              <p className="text-[11px] text-muted-foreground">AI tự trả lời bằng kho tri thức RAG đã học. Câu dự phòng khi offline:</p>
              <textarea rows={3} value={arConfig.afterHoursFallbackMessage} onChange={(e) => setArConfig((p: any) => ({ ...p, afterHoursFallbackMessage: e.target.value }))} className="w-full bg-background border border-input rounded px-2 py-1 text-[11px]" />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <span className="text-muted-foreground font-medium">Kênh áp dụng:</span>
              {(['zalo', 'facebook', 'telegram'] as const).map((ch) => (
                <label key={ch} className="inline-flex items-center gap-1.5 cursor-pointer capitalize">
                  <input
                    type="checkbox"
                    checked={Boolean(arConfig.channels?.[ch])}
                    onChange={(e) => setArConfig((p: any) => ({ ...p, channels: { ...p.channels, [ch]: e.target.checked } }))}
                  />
                  {ch}
                </label>
              ))}
            </div>
            <button
              type="button"
              disabled={arSaving}
              onClick={async () => {
                setArSaving(true);
                try {
                  const r = await ipc.ops?.autoReplySave(arConfig);
                  if (r?.success) showNotification('Đã lưu cấu hình AI Trực ca 3 chế độ!', 'success');
                } finally {
                  setArSaving(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold"
            >
              <Save className="w-3.5 h-3.5" /> {arSaving ? 'Đang lưu...' : 'Lưu cấu hình'}
            </button>
          </div>

          <div className="rounded-xl border border-border bg-card p-3 space-y-2">
            <p className="text-xs font-bold text-foreground">Lịch sử AI đã tự động phản hồi ({arLogs.length})</p>
            <div className="max-h-48 overflow-y-auto space-y-1.5">
              {arLogs.length === 0 ? (
                <p className="text-xs text-muted-foreground py-3 text-center">Chưa có lượt tự động phản hồi nào.</p>
              ) : (
                arLogs.map((l) => (
                  <div key={l.id} className="rounded-lg border border-border/70 bg-background/60 p-2 text-[11px] space-y-0.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-foreground">{l.customer_name} ({String(l.channel).toUpperCase()} · {l.mode})</span>
                      <span className={l.status === 'sent' ? 'text-emerald-400' : 'text-red-400'}>{l.status}</span>
                    </div>
                    <p className="text-muted-foreground truncate">Khách: {l.customer_message}</p>
                    <p className="text-foreground/90 truncate">AI: {l.reply_text}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ═══ TAB 3: AI AUTO QA NHÂN SỰ ═══ */}
      {tab === 'qa' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-400" />
                AI Chấm điểm Chất lượng CSKH Nhân sự (Auto QA)
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Chấm điểm tốc độ phản hồi, văn phong, số khách bỏ sót và gửi tổng kết thẳng về Lark Bot quản lý.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={qaRunning}
                onClick={async () => {
                  setQaRunning(true);
                  try {
                    const r = await ipc.ops?.staffQaRun({ days: 1, sendToLark: false });
                    if (r?.success) {
                      showNotification(`Đã chấm điểm QA cho ${r.reports?.length || 0} tài khoản/nhân sự!`, 'success');
                      await loadTab('qa');
                    }
                  } finally {
                    setQaRunning(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {qaRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Chạy chấm điểm QA ngay
              </button>
              <button
                type="button"
                disabled={qaRunning}
                onClick={async () => {
                  setQaRunning(true);
                  try {
                    const r = await ipc.ops?.staffQaRun({ days: 1, sendToLark: true });
                    showNotification(r?.larkSent ? 'Đã chấm QA và gửi báo cáo về Lark Bot!' : 'Đã chấm QA (chưa cấu hình Webhook Lark Bot).', r?.larkSent ? 'success' : 'info');
                    await loadTab('qa');
                  } finally {
                    setQaRunning(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" /> Chấm & Gửi Lark Bot
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {qaReports.length === 0 ? (
              <p className="md:col-span-2 text-xs text-muted-foreground text-center py-6 rounded-xl border border-dashed border-border">
                Bấm "Chạy chấm điểm QA ngay" để AI phân tích chất lượng CSKH hôm nay.
              </p>
            ) : (
              qaReports.map((r) => (
                <div key={r.id} className="rounded-xl border border-border bg-card p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-foreground">{r.staff_name}</p>
                      <p className="text-[10px] text-muted-foreground">{r.report_date} · {String(r.channels).toUpperCase()}</p>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                      r.qa_score >= 85 ? 'bg-emerald-500/15 text-emerald-400' : r.qa_score >= 70 ? 'bg-amber-500/15 text-amber-400' : 'bg-red-500/15 text-red-400'
                    }`}>
                      {r.qa_score}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center bg-muted/40 rounded-lg p-2 text-[11px]">
                    <div><p className="text-muted-foreground text-[10px]">Hội thoại</p><p className="font-bold">{r.threads_audited}</p></div>
                    <div><p className="text-muted-foreground text-[10px]">Tốc độ TB</p><p className="font-bold">{r.avg_reply_sec > 0 ? `${r.avg_reply_sec}s` : '—'}</p></div>
                    <div><p className="text-muted-foreground text-[10px]">Chưa rep</p><p className="font-bold text-amber-400">{r.unreplied_count}</p></div>
                  </div>
                  <p className="text-[11px] text-emerald-400">Điểm mạnh: {r.strengths}</p>
                  <p className="text-[11px] text-amber-300">Cần cải thiện: {r.improvements}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ═══ TAB 4: TEAM ROUTING & SLA ═══ */}
      {tab === 'routing' && rtConfig && (
        <div className="space-y-4">
          <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/5 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <Users className="w-4 h-4 text-indigo-400" />
                Chia khách tự động Round-Robin & Cảnh báo SLA Chống rớt khách
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Tự chia khách mới cho {rtEmployees.filter((e) => e.active).length} nhân sự đang hoạt động; quá hạn SLA tự chuyển sang nhân sự kế tiếp.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={rtConfig.enabled} onChange={(e) => setRtConfig((p: any) => ({ ...p, enabled: e.target.checked }))} className="w-4 h-4 accent-indigo-500" />
              Bật Routing & SLA
            </label>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={rtConfig.roundRobinEnabled} onChange={(e) => setRtConfig((p: any) => ({ ...p, roundRobinEnabled: e.target.checked }))} />
              Chia vòng tròn Round-Robin
            </label>
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={rtConfig.slaEscalationEnabled} onChange={(e) => setRtConfig((p: any) => ({ ...p, slaEscalationEnabled: e.target.checked }))} />
              Tự chuyển nhân sự khi quá SLA
            </label>
            <div>
              <label className="text-[11px] text-muted-foreground block mb-1">Thời hạn SLA (phút)</label>
              <input type="number" min={1} max={120} value={rtConfig.slaMinutes} onChange={(e) => setRtConfig((p: any) => ({ ...p, slaMinutes: Number(e.target.value) }))} className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs" />
            </div>
            <div className="md:col-span-3 flex items-center justify-between pt-1">
              <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                <input type="checkbox" checked={rtConfig.notifyLarkOnEscalation} onChange={(e) => setRtConfig((p: any) => ({ ...p, notifyLarkOnEscalation: e.target.checked }))} />
                Bắn cảnh báo về Lark Bot khi quá SLA
              </label>
              <button
                type="button"
                disabled={rtSaving}
                onClick={async () => {
                  setRtSaving(true);
                  try {
                    const r = await ipc.ops?.routingSave(rtConfig);
                    if (r?.success) showNotification('Đã lưu cấu hình Team Routing & SLA!', 'success');
                  } finally {
                    setRtSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" /> Lưu cấu hình
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-3 space-y-2">
            <p className="text-xs font-bold text-foreground">Lịch sử tự chuyển khách do quá SLA ({rtSlaEvents.length})</p>
            <div className="max-h-52 overflow-y-auto space-y-1.5">
              {rtSlaEvents.length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-4">Chưa có sự kiện quá hạn SLA nào.</p>
              ) : (
                rtSlaEvents.map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-border/70 bg-background/60 p-2 text-[11px] flex justify-between gap-2">
                    <div>
                      <span className="font-semibold text-foreground">{ev.customer_name}</span>{' '}
                      <span className="text-muted-foreground">({ev.from_assignee_name} → <strong className="text-emerald-400">{ev.to_assignee_name}</strong>)</span>
                    </div>
                    <span className="text-amber-400 shrink-0">Chờ {ev.wait_minutes}p</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ═══ TAB 5: STORAGE OPTIMIZER ═══ */}
      {tab === 'storage' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <HardDrive className="w-4 h-4 text-amber-400" />
                Bộ Dọn dẹp & Tối ưu Dung lượng DB Thông minh (Giữ nguyên 100% lịch sử tin nhắn chữ)
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Giải phóng hàng GB ảnh/video cache cũ từ các nhóm MMO mục Khác & tối ưu SQLite WAL/Index.
              </p>
            </div>
            <button
              type="button"
              disabled={storageBusy}
              onClick={() => void loadTab('storage')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-card hover:bg-muted text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${storageBusy ? 'animate-spin' : ''}`} /> Phân tích lại
            </button>
          </div>

          {storage && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[10px] text-muted-foreground uppercase font-semibold">SQLite Database</p>
                  <p className="text-base font-bold text-foreground mt-0.5">{fmtBytes(storage.dbSizeBytes)}</p>
                  <p className="text-[10px] text-muted-foreground">WAL: {fmtBytes(storage.walSizeBytes)} · {Number(storage.totalContacts).toLocaleString()} hội thoại</p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[10px] text-muted-foreground uppercase font-semibold">Tổng Cache Media</p>
                  <p className="text-base font-bold text-blue-400 mt-0.5">{fmtBytes(storage.mediaTotalBytes)}</p>
                  <p className="text-[10px] text-muted-foreground">{Number(storage.mediaFileCount).toLocaleString()} tệp ảnh/video/file</p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[10px] text-muted-foreground uppercase font-semibold">Media nhóm Khác / Tắt TB</p>
                  <p className="text-base font-bold text-amber-400 mt-0.5">{fmtBytes(storage.othersMutedMediaBytes)}</p>
                  <p className="text-[10px] text-muted-foreground">{Number(storage.othersMutedMediaCount).toLocaleString()} tệp có thể dọn an toàn</p>
                </div>
                <div className="rounded-xl border border-border bg-card p-3">
                  <p className="text-[10px] text-muted-foreground uppercase font-semibold">Media cũ hơn 30 ngày</p>
                  <p className="text-base font-bold text-emerald-400 mt-0.5">{fmtBytes(storage.mediaOlder30dBytes)}</p>
                  <p className="text-[10px] text-muted-foreground">60d: {fmtBytes(storage.mediaOlder60dBytes)} · 90d: {fmtBytes(storage.mediaOlder90dBytes)}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={storageBusy}
                  onClick={async () => {
                    setStorageBusy(true);
                    try {
                      const r = await ipc.ops?.storageCleanMedia({ othersAndMutedOnly: true });
                      showNotification(`Đã dọn ${r?.deletedFiles || 0} tệp cache mục Khác/Tắt TB (giải phóng ${fmtBytes(r?.freedBytes || 0)})`, 'success');
                      await loadTab('storage');
                    } finally {
                      setStorageBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Dọn cache mục Khác & Tắt thông báo
                </button>
                <button
                  type="button"
                  disabled={storageBusy}
                  onClick={async () => {
                    setStorageBusy(true);
                    try {
                      const r = await ipc.ops?.storageCleanMedia({ olderThanDays: 30 });
                      showNotification(`Đã dọn ${r?.deletedFiles || 0} tệp media cũ >30 ngày (giải phóng ${fmtBytes(r?.freedBytes || 0)})`, 'success');
                      await loadTab('storage');
                    } finally {
                      setStorageBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Dọn media cũ &gt;30 ngày
                </button>
                <button
                  type="button"
                  disabled={storageBusy}
                  onClick={async () => {
                    setStorageBusy(true);
                    try {
                      const r = await ipc.ops?.storageOptimizeDb({ vacuum: false });
                      showNotification(`Đã gộp WAL & tối ưu chỉ mục SQLite trong ${r?.durationMs || 0}ms!`, 'success');
                      await loadTab('storage');
                    } finally {
                      setStorageBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" /> Gộp WAL & Tối ưu Index (Nhanh)
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ═══ TAB 6: ACCOUNT HEALTH RADAR ═══ */}
      {tab === 'health' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                <HeartPulse className="w-4 h-4 text-emerald-400" />
                Radar Sức khỏe Toàn bộ Tài khoản (Zalo · Facebook Cá nhân E2EE & Fanpage · Telegram)
              </p>
              {health?.summary && (
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Tổng: <strong>{health.summary.total}</strong> · Online: <strong className="text-emerald-400">{health.summary.online}</strong> · Cảnh báo: <strong className="text-amber-400">{health.summary.warning}</strong> · Lỗi/Mất kết nối: <strong className="text-red-400">{health.summary.critical}</strong>
                  {typeof health.summary.rateLimited === 'number' && health.summary.rateLimited > 0 && (
                    <> · Chạm giới hạn: <strong className="text-orange-400">{health.summary.rateLimited}</strong></>
                  )}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={healthLoading}
              onClick={() => void loadTab('health')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-card hover:bg-muted text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} /> Quét lại
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(health?.accounts || []).map((a: any) => (
              <div key={a.accountId} className="rounded-xl border border-border bg-card p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {a.connected ? <Wifi className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> : <WifiOff className="w-3.5 h-3.5 text-red-400 shrink-0" />}
                      <p className="text-xs font-bold text-foreground truncate">{a.name}</p>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                      {a.subType === 'fb_fanpage' ? 'Facebook Fanpage (E2EE)' : a.subType === 'fb_personal' ? 'Facebook Cá nhân (E2EE)' : a.subType.toUpperCase()} · {a.proxyName}
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                    a.statusLevel === 'healthy' ? 'bg-emerald-500/15 text-emerald-400'
                      : a.statusLevel === 'warning' ? 'bg-amber-500/15 text-amber-400'
                      : a.statusLevel === 'critical' ? 'bg-red-500/15 text-red-400'
                      : 'bg-muted text-muted-foreground'
                  }`}>
                    {a.isActive ? `${a.healthScore}/100` : 'Đã đăng xuất'}
                  </span>
                </div>
                {a.e2eeStatus && (
                  <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3 text-blue-400" />
                    Cầu nối E2EE: <strong className={a.e2eeStatus === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>{a.e2eeStatus}</strong>
                  </p>
                )}
                {a.isActive && (
                  <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-foreground">
                    <span>Token giờ: <strong className={(a.hourlyTokensRemaining ?? 60) <= 5 ? 'text-amber-400' : 'text-foreground'}>{a.hourlyTokensRemaining ?? 60}/{a.hourlyTokensMax ?? 60}</strong></span>
                    {(a.warmupDailyCap ?? 0) > 0 && (
                      <span>Warm-up ngày: <strong className={(a.warmupUsagePct ?? 0) >= 80 ? 'text-amber-400' : 'text-foreground'}>{a.warmupDailySent}/{a.warmupDailyCap} ({a.warmupUsagePct}%)</strong></span>
                    )}
                  </div>
                )}
                {(a.warnings || []).length > 0 ? (
                  <div className="space-y-1">
                    {a.warnings.map((w: string, i: number) => (
                      <p key={i} className="text-[10px] text-amber-400 flex items-start gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" /> <span>{w}</span>
                      </p>
                    ))}
                  </div>
                ) : a.isActive ? (
                  <p className="text-[10px] text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> Hoạt động ổn định · Không có giới hạn nền tảng
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
