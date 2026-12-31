import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { GoTekBrandBadge } from '@/components/common/branding/GoTekBrandBadge';

interface EnvStatus {
  appVersion: string;
  platform: string;
  arch: string;
  termsVersion: string;
  termsUrl: string;
  termsAccepted: boolean;
  termsAcceptedAt: number | null;
  shouldPromptOnStartup: boolean;
  node: { installed: boolean; version: string | null; path: string | null };
  npm: { installed: boolean; version: string | null };
  packageManager: { winget: boolean; brew: boolean };
  bridgeE2ee: { available: boolean; path: string | null };
  sqlite: { ready: boolean; userDataPath: string };
  installingNode: boolean;
}

interface EnvProgress {
  phase: string;
  percent: number;
  message: string;
  done?: boolean;
  success?: boolean;
  needsManualFinish?: boolean;
  error?: string;
}

function notifySetupDone() {
  try {
    window.dispatchEvent(new CustomEvent('zago:envSetupDone'));
  } catch {}
}

export default function EnvironmentSetupModal() {
  const [open, setOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [status, setStatus] = useState<EnvStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [termsChecked, setTermsChecked] = useState(false);
  const [autoInstallNodeChecked, setAutoInstallNodeChecked] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<EnvProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadStatus = useCallback(async (openIfNeeded = false, forceOpen = false) => {
    if (!ipc.env?.checkStatus) {
      if (openIfNeeded) notifySetupDone();
      return;
    }
    setLoading(true);
    try {
      const res = await ipc.env.checkStatus();
      if (res?.success && res.status) {
        const s = res.status as EnvStatus;
        setStatus(s);
        setTermsChecked(s.termsAccepted);
        if (forceOpen) {
          setManualOpen(true);
          setOpen(true);
        } else if (openIfNeeded) {
          if (s.shouldPromptOnStartup) {
            setManualOpen(false);
            setOpen(true);
          } else {
            notifySetupDone();
          }
        }
      } else if (openIfNeeded) {
        notifySetupDone();
      }
    } catch {
      if (openIfNeeded) notifySetupDone();
    } finally {
      setLoading(false);
    }
  }, []);

  // Delay initial check slightly so initial chat/splash paint stays instant (2.2.6 optimization)
  useEffect(() => {
    const timer = setTimeout(() => {
      void loadStatus(true, false);
    }, 1100);

    const onManual = () => {
      setErrorMsg(null);
      setProgress(null);
      void loadStatus(false, true);
    };
    window.addEventListener('zago:openEnvSetup', onManual);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('zago:openEnvSetup', onManual);
    };
  }, [loadStatus]);

  useEffect(() => {
    if (!ipc.on) return;
    const off = ipc.on('env:setupProgress', (p: EnvProgress) => {
      setProgress(p);
      if (p.error) {
        setErrorMsg(p.error);
      }
      if (p.done) {
        setInstalling(false);
        if (p.success && !p.needsManualFinish) {
          void loadStatus(false, false);
        }
      }
    });
    return () => {
      off?.();
    };
  }, [loadStatus]);

  if (!open || !status) return null;

  const nodeMissing = !status.node.installed;
  const canClose = status.termsAccepted && !installing;
  const isPostUpdate = status.termsAccepted && !manualOpen;

  const handleOpenTermsUrl = () => {
    try {
      ipc.shell?.openExternal(status.termsUrl || 'https://zago.gotek.asia/dieu-khoan');
    } catch {}
  };

  const handleOpenNodeUrl = async () => {
    try {
      if (ipc.env?.openOfficialNodeDownload) {
        await ipc.env.openOfficialNodeDownload();
      } else {
        ipc.shell?.openExternal('https://nodejs.org/en/download');
      }
    } catch {}
  };

  const handleDismissLater = async () => {
    if (!termsChecked || installing) return;
    setErrorMsg(null);
    await ipc.env?.acceptTerms({ dismissForCurrentVersion: true });
    setOpen(false);
    notifySetupDone();
  };

  const handlePrimaryAction = async () => {
    if (!termsChecked || installing) return;
    setErrorMsg(null);

    if (nodeMissing && autoInstallNodeChecked) {
      // Save terms acceptance immediately before running installer
      await ipc.env?.acceptTerms({ dismissForCurrentVersion: false });
      setStatus((prev) => (prev ? { ...prev, termsAccepted: true } : prev));
      setInstalling(true);
      setProgress({
        phase: 'checking',
        percent: 5,
        message: 'Đang chuẩn bị cài đặt Node.js LTS chính chủ...',
      });
      try {
        const res = await ipc.env?.installNode();
        if (res?.status) {
          setStatus(res.status);
        }
        if (!res?.success) {
          setErrorMsg(res?.error || 'Không thể tự động cài đặt Node.js. Bạn có thể tải thủ công tại nodejs.org.');
          setInstalling(false);
          return;
        }
        if (res.needsManualFinish) {
          setInstalling(false);
          return;
        }
        await loadStatus(false, false);
        setInstalling(false);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Có lỗi khi cài đặt Node.js.');
        setInstalling(false);
      }
      return;
    }

    await ipc.env?.acceptTerms({ dismissForCurrentVersion: true });
    setOpen(false);
    notifySetupDone();
  };

  const handleFinishAfterManual = async () => {
    await loadStatus(false, false);
  };

  const handleClose = () => {
    if (!canClose) return;
    setOpen(false);
    notifySetupDone();
  };

  const installFinishedOk = !nodeMissing && progress?.done && progress?.success;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-card text-foreground shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-border bg-muted/40">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold text-foreground">
                  {isPostUpdate
                    ? 'Cập nhật hoàn tất · Kiểm tra môi trường bổ sung'
                    : 'Điều khoản Zago Care & Kiểm tra Môi trường'}
                </h2>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary">
                  v{status.appVersion}
                </span>
                <GoTekBrandBadge variant="inline" />
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Xác nhận điều khoản sử dụng và tuỳ chọn tự động cài đặt thành phần hỗ trợ để ứng dụng hoạt động ổn định nhất.
              </p>
            </div>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-4">
          {/* Section 1: Terms Agreement */}
          <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-primary" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
                  1. Điều khoản sử dụng & Chính sách bảo mật Zago Care
                </h3>
              </div>
              <button
                type="button"
                onClick={handleOpenTermsUrl}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
              >
                <span>Xem bản đầy đủ</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            {status.termsAccepted && !manualOpen ? (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Bạn đã đồng ý Điều khoản sử dụng & Chính sách bảo mật Zago Care (phiên bản {status.termsVersion}).</span>
              </div>
            ) : (
              <>
                <div className="max-h-36 overflow-y-auto rounded-lg border border-border/80 bg-background p-3 text-[11px] leading-relaxed text-muted-foreground space-y-2">
                  <p>
                    <strong className="text-foreground">1. Mục đích hợp pháp:</strong> Zago Care hỗ trợ doanh nghiệp quản lý giao tiếp đa kênh (Zalo, Facebook Messenger, Telegram), chăm sóc khách hàng và tự động hoá hợp pháp. Nghiêm cấm sử dụng cho spam trái phép hoặc khai thác dữ liệu cá nhân trái quy định.
                  </p>
                  <p>
                    <strong className="text-foreground">2. Dữ liệu Local-First 100%:</strong> Tin nhắn, danh bạ, ghi chú CRM được lưu trực tiếp trên máy tính của bạn (<code className="text-foreground">Zago Care-tool.db</code>). GoTek không thu thập hay truy cập nội dung hội thoại khách hàng. Đăng nhập qua mã QR / OAuth trình duyệt thật, không lưu mật khẩu.
                  </p>
                  <p>
                    <strong className="text-foreground">3. Thành phần hỗ trợ môi trường:</strong> SQLite cục bộ và Facebook E2EE Bridge đã tích hợp sẵn. Riêng <strong>Node.js LTS & npm</strong> (hỗ trợ Google Gemini CLI, Claude CLI & tiện ích mở rộng) <strong>chỉ được tải và cài đặt chính chủ từ nodejs.org / winget / Homebrew khi bạn chủ động đồng ý bên dưới</strong>.
                  </p>
                  <p>
                    <strong className="text-foreground">4. Chẩn đoán kỹ thuật & Đơn vị phát triển:</strong> Nhật ký lỗi chỉ được gửi khi bạn bấm báo lỗi (đã ẩn token/API key). Phát triển bởi <strong className="text-foreground">GoTek · Go Media Agency Đà Nẵng</strong> — 55 Lê Quảng Chí, Hòa Xuân, Đà Nẵng · <span className="text-primary">phunx@gotek.asia</span>.
                  </p>
                </div>

                <label className="flex items-start gap-2.5 cursor-pointer select-none pt-0.5">
                  <input
                    type="checkbox"
                    checked={termsChecked}
                    onChange={(e) => setTermsChecked(e.target.checked)}
                    disabled={installing}
                    className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                  />
                  <span className="text-xs font-medium text-foreground leading-snug">
                    Tôi đã đọc và đồng ý với <strong>Điều khoản sử dụng & Chính sách bảo mật</strong> của Zago Care (GoTek).
                  </span>
                </label>
              </>
            )}
          </div>

          {/* Section 2: Environment Dependencies */}
          <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-primary" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-foreground">
                  2. Thành phần hỗ trợ hoạt động ({status.platform === 'win32' ? 'Windows' : status.platform === 'darwin' ? 'macOS' : status.platform} · {status.arch})
                </h3>
              </div>
              <button
                type="button"
                onClick={handleFinishAfterManual}
                disabled={loading || installing}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>Kiểm tra lại</span>
              </button>
            </div>

            <div className="space-y-2">
              {/* SQLite */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background px-3 py-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Database className="w-4 h-4 text-emerald-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground">CSDL SQLite cục bộ</p>
                    <p className="text-[11px] text-muted-foreground truncate">Lưu trữ tin nhắn & CRM Local-First trên máy</p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {status.sqlite.ready ? 'Đã sẵn sàng' : 'Kiểm tra quyền ghi'}
                </span>
              </div>

              {/* Facebook E2EE Bridge */}
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 bg-background px-3 py-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldCheck className={`w-4 h-4 shrink-0 ${status.bridgeE2ee.available ? 'text-emerald-500' : 'text-amber-500'}`} />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground">Facebook E2EE Bridge</p>
                    <p className="text-[11px] text-muted-foreground truncate">Tích hợp sẵn trong bộ cài đúng kiến trúc {status.arch}</p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                    status.bridgeE2ee.available ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {status.bridgeE2ee.available ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {status.bridgeE2ee.available ? 'Đã tích hợp sẵn' : 'Chưa tìm thấy'}
                </span>
              </div>

              {/* Node.js LTS & npm */}
              <div
                className={`flex flex-col gap-2 rounded-lg border px-3 py-2.5 ${
                  status.node.installed
                    ? 'border-border/70 bg-background'
                    : 'border-amber-500/40 bg-amber-500/5'
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {status.node.installed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-foreground">Node.js LTS & npm (Tuỳ chọn mở rộng AI CLI)</p>
                      <p className="text-[11px] text-muted-foreground">
                        {status.node.installed
                          ? `Đã cài đặt Node.js ${status.node.version}${status.npm.version ? ` · npm ${status.npm.version}` : ''}`
                          : 'Chưa cài — Khuyến nghị cài để bật đăng nhập Google Gemini CLI, Claude CLI & tiện ích mở rộng (ChatGPT OAuth vẫn chạy sẵn không cần cài).'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 ${
                      status.node.installed ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {status.node.installed ? status.node.version : 'Chưa cài'}
                  </span>
                </div>

                {nodeMissing && !installing && (
                  <label className="flex items-start gap-2.5 cursor-pointer select-none border-t border-amber-500/20 pt-2">
                    <input
                      type="checkbox"
                      checked={autoInstallNodeChecked}
                      onChange={(e) => setAutoInstallNodeChecked(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                    />
                    <span className="text-xs text-foreground leading-snug">
                      <strong>Chấp nhận để Zago Care tự động tải và cài đặt Node.js LTS chính chủ</strong>{' '}
                      <span className="text-muted-foreground">
                        ({status.platform === 'win32'
                          ? status.packageManager.winget ? 'qua winget / nodejs.org' : 'từ nodejs.org (.msi)'
                          : status.platform === 'darwin'
                            ? status.packageManager.brew ? 'qua Homebrew / nodejs.org' : 'mở bộ cài chính chủ nodejs.org (.pkg)'
                            : 'từ nodejs.org'})
                      </span>
                    </span>
                  </label>
                )}

                {(installing || progress) && (
                  <div className="border-t border-border/60 pt-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 text-foreground font-medium truncate">
                        {installing && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />}
                        {!installing && installFinishedOk && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
                        <span className="truncate">{progress?.message || 'Đang cài đặt...'}</span>
                      </span>
                      <span className="tabular-nums text-muted-foreground shrink-0">{progress?.percent ?? 0}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={`h-full transition-all duration-300 ${
                          errorMsg ? 'bg-destructive' : installFinishedOk ? 'bg-emerald-500' : 'bg-primary'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, progress?.percent ?? 0))}%` }}
                      />
                    </div>
                    {progress?.needsManualFinish && (
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={handleFinishAfterManual}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/15 text-primary text-[11px] font-semibold hover:bg-primary/25 transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Kiểm tra lại sau khi cài
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {errorMsg && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/10 border border-destructive/25 px-2.5 py-2 text-[11px] text-destructive">
                    <span>{errorMsg}</span>
                    <button
                      type="button"
                      onClick={handleOpenNodeUrl}
                      className="inline-flex items-center gap-1 font-semibold underline hover:opacity-80 shrink-0"
                    >
                      Tải thủ công nodejs.org
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-border bg-muted/30">
          <div className="text-[11px] text-muted-foreground">
            Bạn có thể mở lại mục này tại <strong>Cài đặt → Giới thiệu → Tổng quan</strong>.
          </div>
          <div className="flex items-center gap-2 ml-auto">
            {nodeMissing && !installing && (
              <button
                type="button"
                onClick={handleDismissLater}
                disabled={!termsChecked}
                className="px-3 py-1.5 rounded-lg border border-border bg-background text-xs font-medium text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                Đồng ý Điều khoản · Để sau
              </button>
            )}
            <button
              type="button"
              onClick={handlePrimaryAction}
              disabled={!termsChecked || installing}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {installing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Đang cài đặt Node.js...
                </>
              ) : nodeMissing && autoInstallNodeChecked ? (
                <>
                  <Download className="w-3.5 h-3.5" />
                  Đồng ý & Tự động cài đặt Node.js
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đồng ý & Bắt đầu sử dụng
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
