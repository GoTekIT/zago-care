import React, { useEffect, useState } from 'react';
import ipc, { type SystemDiagnostics } from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { useAccountStore } from '@/store/accounts/accountStore';
import { useEmployeeStore } from '@/store/employee/employeeStore';
import { BugIcon, CheckIcon, CloseIcon, MonitorIcon, SendIcon } from '@/components/common/icons';
import { tr } from '../../../../shared/i18n';

const CATEGORIES = [
  'Báo lỗi phần mềm',
  'Lỗi kết nối tài khoản (Zalo / Facebook / Telegram)',
  'Lỗi Workflow / Trợ lý AI',
  'Lỗi đồng bộ / Nhân viên / Workspace',
  'Yêu cầu hỗ trợ / Tính năng mới',
];

const SEVERITIES: Array<{ value: 'critical' | 'high' | 'medium' | 'low'; label: string }> = [
  { value: 'critical', label: '🔴 Khẩn cấp — Không làm việc được' },
  { value: 'high', label: '🟠 Cao — Ảnh hưởng trực tiếp' },
  { value: 'medium', label: '🔵 Trung bình' },
  { value: 'low', label: '⚪ Thấp / Góp ý' },
];

interface SupportReportFormProps {
  initialErrorCode?: string;
  initialTitle?: string;
  onSubmitted?: (ticketId: string) => void;
  compact?: boolean;
}

export function SupportReportForm({
  initialErrorCode = '',
  initialTitle = '',
  onSubmitted,
  compact = false,
}: SupportReportFormProps) {
  const showNotification = useAppStore((s) => s.showNotification);
  const currentView = useAppStore((s) => s.view);
  const accounts = useAccountStore((s) => s.accounts);
  const empMode = useEmployeeStore((s) => s.mode);
  const currentEmployee = useEmployeeStore((s) => s.currentEmployee);

  const [diag, setDiag] = useState<SystemDiagnostics | null>(null);
  const [recentErrorCount, setRecentErrorCount] = useState(0);
  const [recentLogsPreview, setRecentLogsPreview] = useState('');
  const [showLogPreview, setShowLogPreview] = useState(false);

  const [reporterName, setReporterName] = useState(currentEmployee?.display_name || '');
  const [department, setDepartment] = useState('');
  const [contact, setContact] = useState('');
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [severity, setSeverity] = useState<'critical' | 'high' | 'medium' | 'low'>('medium');
  const [errorCode, setErrorCode] = useState(initialErrorCode);
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState('');
  const [stepsToReproduce, setStepsToReproduce] = useState('');
  const [includeLogs, setIncludeLogs] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submittedTicket, setSubmittedTicket] = useState<{ ticketId: string; sentAt: string } | null>(null);

  useEffect(() => {
    let alive = true;
    ipc.support?.getDiagnostics?.().then((res) => {
      if (!alive || !res?.success) return;
      setDiag(res.system);
      setRecentErrorCount(res.recentErrorCount || 0);
      setRecentLogsPreview(res.recentLogsPreview || '');
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (initialErrorCode) setErrorCode(initialErrorCode);
  }, [initialErrorCode]);

  useEffect(() => {
    if (initialTitle) setTitle(initialTitle);
  }, [initialTitle]);

  const channelSummary = (() => {
    const counts: Record<string, number> = {};
    for (const acc of accounts || []) {
      const ch = (acc as any).channel || 'zalo';
      counts[ch] = (counts[ch] || 0) + 1;
    }
    return Object.entries(counts)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ') || 'Chưa kết nối tài khoản';
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!title.trim() && !description.trim()) {
      setErrorMsg(tr('Vui lòng nhập tiêu đề hoặc mô tả chi tiết lỗi.'));
      return;
    }
    if (!ipc.support?.submitLarkReport) {
      setErrorMsg(tr('Chức năng gửi báo lỗi chỉ khả dụng trên ứng dụng desktop.'));
      return;
    }
    setSubmitting(true);
    try {
      const res = await ipc.support.submitLarkReport({
        reporterName: reporterName.trim() || 'Nhân sự Zago Care',
        department: department.trim(),
        contact: contact.trim(),
        category,
        severity,
        errorCode: errorCode.trim(),
        title: title.trim() || description.trim().slice(0, 80),
        description: description.trim() || title.trim(),
        stepsToReproduce: stepsToReproduce.trim(),
        includeLogs,
        workspaceMode: empMode === 'employee' ? `Nhân viên (${currentEmployee?.username || '?'})` : 'Boss / Độc lập',
        activeChannels: channelSummary,
        currentView: String(currentView || 'chat'),
      });
      if (res?.success && res.ticketId) {
        setSubmittedTicket({ ticketId: res.ticketId, sentAt: res.sentAt || '' });
        showNotification?.(tr('Đã gửi báo lỗi tới đội kỹ thuật ({{v1}})', { v1: res.ticketId }), 'success');
        onSubmitted?.(res.ticketId);
      } else {
        setErrorMsg(res?.error || tr('Gửi yêu cầu thất bại, vui lòng thử lại.'));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || tr('Lỗi kết nối khi gửi báo lỗi.'));
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedTicket) {
    return (
      <div className="rounded-xl border border-success/40 bg-success/10 p-5 text-center space-y-3">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-success/20 text-success">
          <CheckIcon className="w-6 h-6" />
        </div>
        <div>
          <h4 className="text-sm font-bold text-foreground">{tr('Đã gửi yêu cầu hỗ trợ thành công!')}</h4>
          <p className="text-xs text-muted-foreground mt-1">
            {tr('Đội kỹ thuật Go Media Vietnam đã nhận được thông tin qua Lark Bot kèm cấu hình máy tự động.')}
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-xs">
          <span className="text-muted-foreground">{tr('Mã Ticket:')}</span>
          <code className="font-mono font-bold text-primary">{submittedTicket.ticketId}</code>
        </div>
        <div className="pt-1">
          <button
            type="button"
            onClick={() => {
              setSubmittedTicket(null);
              setTitle('');
              setDescription('');
              setStepsToReproduce('');
              setErrorCode('');
            }}
            className="px-4 py-1.5 rounded-lg bg-muted hover:bg-accent text-foreground text-xs font-medium transition-colors"
          >
            {tr('Gửi yêu cầu khác')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      {/* Auto-collected machine diagnostics */}
      <div className="rounded-xl border border-primary/25 bg-primary/5 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <MonitorIcon className="w-4 h-4 text-primary" />
            {tr('Thông tin máy & hệ thống (tự động thu thập)')}
          </p>
          {recentLogsPreview && (
            <button
              type="button"
              onClick={() => setShowLogPreview((v) => !v)}
              className="text-[11px] text-primary hover:underline"
            >
              {showLogPreview ? tr('Ẩn log xem trước') : tr('Xem log đính kèm ({{v1}} lỗi)', { v1: recentErrorCount })}
            </button>
          )}
        </div>
        {diag ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
            <div><strong className="text-foreground">App:</strong> Zago Care v{diag.appVersion}</div>
            <div><strong className="text-foreground">OS:</strong> {diag.osLabel}</div>
            <div><strong className="text-foreground">Chip:</strong> {diag.archLabel}</div>
            <div><strong className="text-foreground">RAM:</strong> {diag.freeMemoryGB}/{diag.totalMemoryGB} GB trống</div>
            <div className="sm:col-span-2 truncate"><strong className="text-foreground">CPU:</strong> {diag.cpuModel} ({diag.cpuCores} cores) · <strong className="text-foreground">Máy:</strong> {diag.hostname}</div>
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">{tr('Đang đọc thông số hệ thống...')}</p>
        )}
        {showLogPreview && recentLogsPreview && (
          <pre className="mt-2 max-h-36 overflow-auto rounded-lg bg-background/80 p-2 text-[10px] font-mono text-muted-foreground border border-border whitespace-pre-wrap">
            {recentLogsPreview}
          </pre>
        )}
      </div>

      {/* Reporter & contact */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Họ tên nhân sự *')}</label>
          <input
            type="text"
            required
            value={reporterName}
            onChange={(e) => setReporterName(e.target.value)}
            placeholder={tr('VD: Nguyễn Văn A')}
            className="w-full rounded-lg border border-input bg-muted/60 px-3 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Bộ phận / Team')}</label>
          <input
            type="text"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            placeholder={tr('VD: Sales / CSKH')}
            className="w-full rounded-lg border border-input bg-muted/60 px-3 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('SĐT / Lark / Email liên hệ')}</label>
          <input
            type="text"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder={tr('Để kỹ thuật phản hồi nhanh')}
            className="w-full rounded-lg border border-input bg-muted/60 px-3 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Category, Severity, Error Code */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Phân loại')}</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full rounded-lg border border-input bg-muted/60 px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
          >
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Mức độ ưu tiên')}</label>
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as any)}
            className="w-full rounded-lg border border-input bg-muted/60 px-2.5 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary"
          >
            {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Mã lỗi (nếu có)')}</label>
          <input
            type="text"
            value={errorCode}
            onChange={(e) => setErrorCode(e.target.value)}
            placeholder={tr('VD: ERR_405, TIMEOUT...')}
            className="w-full rounded-lg border border-input bg-muted/60 px-3 py-1.5 text-xs font-mono text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Title */}
      <div>
        <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Tiêu đề vấn đề *')}</label>
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={tr('Tóm tắt ngắn gọn lỗi gặp phải (VD: Không gửi được ảnh trong nhóm Zalo)')}
          className="w-full rounded-lg border border-input bg-muted/60 px-3 py-1.5 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary"
        />
      </div>

      {/* Description */}
      <div>
        <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Mô tả chi tiết lỗi / yêu cầu hỗ trợ *')}</label>
        <textarea
          required
          rows={compact ? 3 : 4}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={tr('Mô tả chuyện gì đã xảy ra, tài khoản/kênh nào bị lỗi, thông báo lỗi hiển thị trên màn hình...')}
          className="w-full rounded-lg border border-input bg-muted/60 px-3 py-2 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary resize-y"
        />
      </div>

      {/* Steps to reproduce */}
      <div>
        <label className="block text-[11px] font-medium text-foreground mb-1">{tr('Các bước thao tác dẫn đến lỗi (tuỳ chọn)')}</label>
        <textarea
          rows={2}
          value={stepsToReproduce}
          onChange={(e) => setStepsToReproduce(e.target.value)}
          placeholder={tr('1. Mở mục...\n2. Bấm nút...\n3. Kết quả bị lỗi...')}
          className="w-full rounded-lg border border-input bg-muted/60 px-3 py-2 text-xs text-foreground placeholder:text-subtle-foreground focus:outline-none focus:border-primary resize-y"
        />
      </div>

      {/* Include logs checkbox */}
      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
        <input
          type="checkbox"
          checked={includeLogs}
          onChange={(e) => setIncludeLogs(e.target.checked)}
          className="rounded border-input accent-primary"
        />
        <span>{tr('Tự động đính kèm 25 dòng nhật ký lỗi gần nhất (đã che cookie, token & mật khẩu)')}</span>
      </label>

      {errorMsg && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-60 px-4 py-2 text-xs font-semibold text-primary-foreground transition-colors"
        >
          <SendIcon className="w-3.5 h-3.5" />
          {submitting ? tr('Đang gửi lên Lark...') : tr('Gửi yêu cầu hỗ trợ ngay')}
        </button>
      </div>
    </form>
  );
}

/** Global modal triggered via window.dispatchEvent(new CustomEvent('support:openForm', { detail })) */
export function SupportReportModal() {
  const [open, setOpen] = useState(false);
  const [initialErrorCode, setInitialErrorCode] = useState('');
  const [initialTitle, setInitialTitle] = useState('');

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      setInitialErrorCode(detail.errorCode || '');
      setInitialTitle(detail.title || '');
      setOpen(true);
    };
    window.addEventListener('support:openForm', handler);
    return () => window.removeEventListener('support:openForm', handler);
  }, []);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-border bg-card shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <BugIcon className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-foreground">{tr('Gửi yêu cầu hỗ trợ & Báo lỗi Zago Care')}</h3>
              <p className="text-[11px] text-muted-foreground">{tr('Thông tin máy & nhật ký lỗi tự động gửi trực tiếp tới Lark Bot kỹ thuật')}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            aria-label={tr('Đóng')}
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">
          <SupportReportForm
            compact
            initialErrorCode={initialErrorCode}
            initialTitle={initialTitle}
          />
        </div>
      </div>
    </div>
  );
}
