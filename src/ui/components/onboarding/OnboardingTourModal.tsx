import React, { useEffect, useState } from 'react';
import { useAppStore } from '@/store/app/appStore';
import ipc from '@/lib/ipc';
import { GoTekBrandBadge } from '@/components/common/branding/GoTekBrandBadge';
import {
    ArrowLeftIcon,
    ArrowRightIcon,
    BookOpenIcon,
    CalendarIcon,
    CheckCircleIcon,
    CloseIcon,
    CompassIcon,
    CookieIcon,
    MegaphoneIcon,
    MessageSquareIcon,
    RocketIcon,
    ShieldIcon,
    SparklesIcon,
} from '@/components/common/icons';

const ONBOARDING_STORAGE_KEY = 'zago_onboarding_completed_v1';

interface OnboardingStep {
    id: string;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    accent: string;
    highlights: string[];
    tip: string;
    actionLabel?: string;
    onAction?: () => void;
}

export default function OnboardingTourModal() {
    const [open, setOpen] = useState(false);
    const [stepIdx, setStepIdx] = useState(0);
    const [dontShowAgain, setDontShowAgain] = useState(true);
    const setView = useAppStore((s) => s.setView);
    const setAddAccountModalOpen = useAppStore((s) => s.setAddAccountModalOpen);

    // Auto-show once for brand-new users (wait for EnvironmentSetupModal / Terms dialog so they never overlap)
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let cancelled = false;
        let waitingForEnvSetup = false;

        const scheduleShow = (delay = 1800) => {
            if (cancelled) return;
            try {
                if (localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1') return;
            } catch {
                return;
            }
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                if (!cancelled) setOpen(true);
            }, delay);
        };

        try {
            if (localStorage.getItem(ONBOARDING_STORAGE_KEY) !== '1') {
                if (ipc.env?.checkStatus) {
                    waitingForEnvSetup = true;
                    void ipc.env.checkStatus()
                        .then((res) => {
                            if (cancelled) return;
                            if (!res?.success || !res?.status?.shouldPromptOnStartup) {
                                waitingForEnvSetup = false;
                                scheduleShow(1800);
                            }
                        })
                        .catch(() => {
                            if (cancelled) return;
                            waitingForEnvSetup = false;
                            scheduleShow(1800);
                        });
                } else {
                    scheduleShow(1800);
                }
            }
        } catch {}

        const onEnvSetupDone = () => {
            if (waitingForEnvSetup) {
                waitingForEnvSetup = false;
                scheduleShow(350);
            }
        };
        const onManualOpen = () => {
            setStepIdx(0);
            setOpen(true);
        };
        window.addEventListener('zago:envSetupDone', onEnvSetupDone);
        window.addEventListener('zago:openOnboarding', onManualOpen);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            window.removeEventListener('zago:envSetupDone', onEnvSetupDone);
            window.removeEventListener('zago:openOnboarding', onManualOpen);
        };
    }, []);

    const closeTour = (markCompleted = dontShowAgain) => {
        if (markCompleted) {
            try { localStorage.setItem(ONBOARDING_STORAGE_KEY, '1'); } catch {}
        }
        setOpen(false);
    };

    const steps: OnboardingStep[] = [
        {
            id: 'welcome',
            title: 'Chào mừng đến với Zago Care',
            subtitle: 'Nền tảng quản lý đa kênh Zalo · Facebook · Telegram tích hợp AI tự học & CSKH toàn diện.',
            icon: <CompassIcon className="h-6 w-6 text-blue-400" />,
            accent: 'bg-blue-500/15 border-blue-500/30',
            highlights: [
                'Thanh điều hướng bên trái giúp chuyển nhanh giữa Tổng quan, Tin nhắn, CRM Chiến dịch, Báo cáo và Cài đặt.',
                'Hỗ trợ quản lý đồng thời nhiều tài khoản trên Windows, macOS Intel và macOS Apple Silicon (M+).',
                'Bạn có thể bấm "Bỏ qua" bất cứ lúc nào và mở lại hướng dẫn từ nút "Hướng dẫn" trên thanh tiêu đề.',
            ],
            tip: 'Mẹo: Bấm Ctrl+K (hoặc Cmd+K trên macOS) để tìm nhanh hội thoại hoặc chuyển tài khoản tức thì.',
        },
        {
            id: 'accounts',
            title: 'Kết nối tài khoản & Chia sẻ 10 máy không đăng xuất',
            subtitle: 'Đăng nhập bằng mã QR hoặc Cookie Đa Máy Realtime để cả đội Sale cùng dùng 1 tài khoản Zalo.',
            icon: <CookieIcon className="h-6 w-6 text-emerald-400" />,
            accent: 'bg-emerald-500/15 border-emerald-500/30',
            highlights: [
                'Bấm dấu "+" ở cột trái để thêm tài khoản Zalo (QR / Cookie), Facebook hoặc Telegram.',
                'Tại Tổng quan (Dashboard) → nút "Chia sẻ / Get Cookie" cho phép lấy Cookie Đa Máy Realtime dùng chung tối đa 10 máy mà không văng phiên Zalo.',
                'Khi đồng nghiệp đang xem hoặc đang gõ trả lời khách, hệ thống tự hiện cảnh báo realtime để tránh nhắn đè.',
            ],
            tip: 'Mẹo: Bật thêm chế độ "Chia hội thoại tự động (Round-Robin)" trong Cài đặt → Thông báo để phân đều khách mới cho đội Sale.',
            actionLabel: 'Mở cửa sổ Thêm tài khoản',
            onAction: () => {
                closeTour(true);
                setAddAccountModalOpen(true);
            },
        },
        {
            id: 'chat-ai',
            title: 'Chăm sóc khách hàng thông minh & AI Ngữ cảnh',
            subtitle: 'Tự động phân tích ý định, cảm xúc, hướng dẫn nhân sự cách trả lời và chèn mẫu phản hồi trong 1 chạm.',
            icon: <MessageSquareIcon className="h-6 w-6 text-purple-400" />,
            accent: 'bg-purple-500/15 border-purple-500/30',
            highlights: [
                'Ngay phía trên ô nhập tin nhắn có thanh "AI Ngữ cảnh": tự nhận diện khách đang hỏi giá, cân nhắc, chốt đơn hay cần hỗ trợ gấp.',
                'Nút "AI RAG" tra cứu trực tiếp Kho tri thức nội bộ (bảng giá, chính sách, FAQ) để gợi ý 3 câu trả lời chính xác.',
                'Bấm "AI Học hội thoại này" để AI tự ghi nhớ cách xử lý hay của nhân sự cho những lần tư vấn sau.',
            ],
            tip: 'Mẹo: Mở Kho tri thức và nhập bảng giá hoặc file .txt/.md để AI tư vấn sát thực tế doanh nghiệp 100%.',
            actionLabel: 'Đi tới màn hình Tin nhắn',
            onAction: () => {
                closeTour(true);
                setView('chat');
            },
        },
        {
            id: 'followup',
            title: 'Tiến trình AI Follow-up 1 · 3 · 7 · 30 ngày theo ngữ cảnh',
            subtitle: 'Ưu tiên chăm sóc khách hàng bền vững, tối ưu công việc và tự dừng khi khách đã phản hồi.',
            icon: <CalendarIcon className="h-6 w-6 text-indigo-400" />,
            accent: 'bg-indigo-500/15 border-indigo-500/30',
            highlights: [
                'Ngày 1: Hỏi thăm nhẹ nhàng & hỗ trợ giải đáp ngay · Ngày 3: Trao giá trị & gỡ băn khoăn · Ngày 7: Đề xuất phương án tối ưu · Ngày 30: Chăm sóc dài hạn & tái kết nối.',
                'Trước mỗi mốc gửi, AI tự đọc lịch sử chat gần nhất, nhãn CRM và Kho tri thức để viết lời hỏi thăm tự nhiên, không văn mẫu cứng nhắc.',
                'Kích hoạt ngay từ nút "Follow-up 1-3-7-30" trong khung Chat hoặc bật trực tiếp khi tạo Chiến dịch CRM.',
            ],
            tip: 'Mẹo: Hệ thống tự động huỷ lịch nếu khách báo không có nhu cầu để bảo vệ uy tín tài khoản Zalo.',
            actionLabel: 'Mở màn hình CRM & Chiến dịch',
            onAction: () => {
                closeTour(true);
                setView('crm');
            },
        },
        {
            id: 'campaigns',
            title: 'Chiến dịch đa luồng, Lọc SĐT & Reset giới hạn tức thì',
            subtitle: 'Chạy song song nhiều chiến dịch, tự luân phiên nhiều nick và không bị kẹt chờ giới hạn.',
            icon: <MegaphoneIcon className="h-6 w-6 text-amber-400" />,
            accent: 'bg-amber-500/15 border-amber-500/30',
            highlights: [
                'Lọc SĐT có Zalo trước khi gửi + chống gửi trùng trong 7–30 ngày và lưu cache tiết kiệm lượt tra cứu.',
                'Hỗ trợ Luân phiên nhiều nick Zalo, Warm-up tăng dần cho nick mới và "AI Viết 3 biến thể" chống spam.',
                'Khi chạm giới hạn, vào tab "Giới hạn" để bấm "Reset giới hạn & Tiếp tục ngay", "Bỏ qua" hoặc "Gửi lại lỗi" chỉ với 1 click.',
            ],
            tip: 'Mẹo: Nên giữ giãn cách tối thiểu 30–60 giây giữa các liên hệ để tài khoản Zalo hoạt động bền bỉ nhất.',
            actionLabel: 'Đi tới tab Chiến dịch CRM',
            onAction: () => {
                closeTour(true);
                setView('crm');
            },
        },
        {
            id: 'ai-hub',
            title: 'Zago AI Hub, Cảnh báo Lark & Cập nhật trực tiếp',
            subtitle: 'Kết nối Claude / Gemini / Codex / ChatGPT không cần API key và theo dõi vận hành realtime.',
            icon: <SparklesIcon className="h-6 w-6 text-cyan-400" />,
            accent: 'bg-cyan-500/15 border-cyan-500/30',
            highlights: [
                'Bấm nút "AI Hub" trên thanh tiêu đề để đăng nhập trực tiếp tài khoản Claude, Google Gemini, OpenAI Codex, ChatGPT hoặc nhập API Model.',
                'Tab "Phân tích & Huấn luyện" tổng hợp dữ liệu 7 ngày, chỉ ra điểm nghẽn SLA và đề xuất việc cần ưu tiên cho nhân sự.',
                'Cài đặt → Thông báo cho phép bật cảnh báo Lark Bot khi khách chờ quá SLA, gửi báo cáo KPI hằng ngày và tự cập nhật phiên bản mới ngay trong app.',
            ],
            tip: 'Mẹo: Nếu gặp sự cố kỹ thuật, bấm mục "Báo lỗi hỗ trợ" ở menu góc phải để gửi nhanh log máy về nhóm kỹ thuật qua Lark.',
            actionLabel: 'Mở Zago AI Hub ngay',
            onAction: () => {
                closeTour(true);
                window.dispatchEvent(new CustomEvent('zago:openAiHub'));
            },
        },
    ];

    if (!open) return null;

    const current = steps[stepIdx] || steps[0];
    const isFirst = stepIdx === 0;
    const isLast = stepIdx === steps.length - 1;

    return (
        <div
            className="fixed inset-0 z-[9995] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => closeTour(dontShowAgain)}
        >
            <div
                className="w-full max-w-[780px] rounded-2xl border border-border bg-card shadow-2xl overflow-hidden flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                {/* Top Header */}
                <div className="px-5 py-3.5 border-b border-border bg-muted/25 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <BookOpenIcon className="h-4 w-4 text-primary" />
                        <span className="text-xs font-bold text-foreground">Hướng dẫn nhanh cho người mới — Zago Care</span>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary/15 text-primary font-semibold tabular-nums">
                            Bước {stepIdx + 1} / {steps.length}
                        </span>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => closeTour(true)}
                            className="px-2.5 py-1 rounded-lg border border-border text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                        >
                            Bỏ qua hướng dẫn
                        </button>
                        <button
                            type="button"
                            onClick={() => closeTour(dontShowAgain)}
                            aria-label="Đóng hướng dẫn"
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                        >
                            <CloseIcon className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                {/* Body: Left Step Rail + Right Content */}
                <div className="flex flex-col md:flex-row min-h-[360px]">
                    {/* Step Sidebar */}
                    <div className="md:w-60 border-b md:border-b-0 md:border-r border-border bg-muted/15 p-3 flex md:flex-col gap-1 overflow-x-auto md:overflow-visible">
                        {steps.map((s, idx) => {
                            const active = idx === stepIdx;
                            const visited = idx < stepIdx;
                            return (
                                <button
                                    key={s.id}
                                    type="button"
                                    onClick={() => setStepIdx(idx)}
                                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left text-xs transition-colors shrink-0 md:shrink ${
                                        active
                                            ? 'bg-primary/15 border border-primary/35 text-foreground font-semibold'
                                            : 'border border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                                    }`}
                                >
                                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 ${
                                        active
                                            ? 'bg-primary text-primary-foreground'
                                            : visited
                                                ? 'bg-emerald-500/20 text-emerald-400'
                                                : 'bg-muted text-muted-foreground'
                                    }`}>
                                        {visited ? <CheckCircleIcon className="h-3.5 w-3.5" /> : idx + 1}
                                    </span>
                                    <span className="truncate">{s.title}</span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Step Detail */}
                    <div className="flex-1 p-5 flex flex-col justify-between gap-4">
                        <div className="space-y-4">
                            <div className="flex items-start gap-3.5">
                                <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 ${current.accent}`}>
                                    {current.icon}
                                </div>
                                <div className="min-w-0">
                                    <h3 className="text-base font-bold text-foreground leading-snug">{current.title}</h3>
                                    <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{current.subtitle}</p>
                                </div>
                            </div>

                            <div className="space-y-2">
                                {current.highlights.map((item, i) => (
                                    <div key={i} className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-background/60 px-3 py-2.5 text-xs text-foreground/90 leading-relaxed">
                                        <CheckCircleIcon className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                                        <span>{item}</span>
                                    </div>
                                ))}
                            </div>

                            <div className="rounded-xl border border-blue-500/25 bg-blue-500/10 px-3.5 py-2.5 text-[11px] text-blue-300 leading-relaxed flex items-start gap-2">
                                <ShieldIcon className="h-4 w-4 shrink-0 mt-0.5 text-blue-400" />
                                <span>{current.tip}</span>
                            </div>
                        </div>

                        {current.actionLabel && current.onAction && (
                            <div className="pt-1">
                                <button
                                    type="button"
                                    onClick={current.onAction}
                                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-primary/40 bg-primary/10 hover:bg-primary/20 text-primary text-xs font-semibold transition-colors"
                                >
                                    <RocketIcon className="h-3.5 w-3.5" />
                                    {current.actionLabel}
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* Footer Controls */}
                <div className="px-5 py-3.5 border-t border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
                        <input
                            type="checkbox"
                            checked={dontShowAgain}
                            onChange={(e) => setDontShowAgain(e.target.checked)}
                            className="accent-primary w-3.5 h-3.5 rounded"
                        />
                        <span>Không tự động hiện lại khi mở app</span>
                    </label>

                    <div className="flex items-center gap-2">
                        <GoTekBrandBadge variant="inline" className="hidden sm:inline-flex mr-1" />
                        <button
                            type="button"
                            onClick={() => closeTour(true)}
                            className="px-3 py-1.5 rounded-xl text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                        >
                            Bỏ qua
                        </button>
                        {!isFirst && (
                            <button
                                type="button"
                                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl border border-input bg-background hover:bg-muted text-xs font-medium text-foreground transition-colors"
                            >
                                <ArrowLeftIcon className="h-3.5 w-3.5" />
                                Quay lại
                            </button>
                        )}
                        {!isLast ? (
                            <button
                                type="button"
                                onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
                                className="inline-flex items-center gap-1 px-4 py-1.5 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold transition-colors"
                            >
                                Tiếp theo
                                <ArrowRightIcon className="h-3.5 w-3.5" />
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => closeTour(true)}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                            >
                                <CheckCircleIcon className="h-3.5 w-3.5" />
                                Bắt đầu sử dụng ngay
                            </button>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
