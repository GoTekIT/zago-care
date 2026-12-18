import React, { useCallback, useEffect, useRef, useState } from 'react';
import ipc from '@/lib/ipc';
import { useChatStore } from '@/store/chat/chatStore';
import {
    BarChartIcon,
    CalendarIcon,
    CheckIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    ClockIcon,
    CloseIcon,
    LightbulbIcon,
    RefreshIcon,
    SendIcon,
    SparklesIcon,
    TagIcon,
    TargetIcon,
} from '@/components/common/icons';

type CareGoal = 'customer_care' | 'post_purchase' | 'lead_nurture' | 'reactivation';

const FOLLOWUP_DAYS = [1, 3, 7, 30] as const;

const CARE_GOALS: Array<{ id: CareGoal; label: string }> = [
    { id: 'customer_care', label: 'Chăm sóc & Tư vấn (1-3-7-30 ngày)' },
    { id: 'post_purchase', label: 'Chăm sóc sau mua / Khách cũ' },
    { id: 'lead_nurture', label: 'Nuôi dưỡng khách đang cân nhắc' },
    { id: 'reactivation', label: 'Tái kết nối khách lâu ngày' },
];

interface ContextAnalysis {
    intent: string;
    stage: string;
    stageStep?: number;
    stagePercent?: number;
    progressDetail?: string;
    sentiment: 'positive' | 'neutral' | 'hesitant' | 'urgent';
    sentimentLabel: string;
    summary: string;
    staffAdvice: string;
    suggestedLabel: string;
    drafts: string[];
    sources: Array<{ id: string; title: string; category: string }>;
    customerQuestion: string;
    usedAi: boolean;
    assistantName?: string;
}

const AUTO_KEY = 'zago_ai_auto_context_coach_v1';

const SENTIMENT_STYLE: Record<string, string> = {
    positive: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    neutral:  'bg-blue-500/15 text-blue-300 border-blue-500/30',
    hesitant: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    urgent:   'bg-red-500/15 text-red-400 border-red-500/30',
};

export default function ChatContextCoachBar({
    zaloId,
    threadId,
    onInsertDraft,
}: {
    zaloId?: string | null;
    threadId?: string | null;
    onInsertDraft: (text: string) => void;
}) {
    const [autoEnabled, setAutoEnabled] = useState<boolean>(() => {
        try { return localStorage.getItem(AUTO_KEY) !== '0'; } catch { return true; }
    });
    const [expanded, setExpanded] = useState<boolean>(false);
    const [loading, setLoading] = useState(false);
    const [analysis, setAnalysis] = useState<ContextAnalysis | null>(null);
    const [dismissedKey, setDismissedKey] = useState<string>('');
    const [showFollowup, setShowFollowup] = useState(false);
    const [followupSteps, setFollowupSteps] = useState<any[]>([]);
    const [selectedDays, setSelectedDays] = useState<number[]>([1, 3, 7, 30]);
    const [careGoal, setCareGoal] = useState<CareGoal>('customer_care');
    const [useAiContext, setUseAiContext] = useState(true);
    const [stopOnReply, setStopOnReply] = useState(true);
    const [enrolling, setEnrolling] = useState(false);
    const [previewingDay, setPreviewingDay] = useState<number | null>(null);
    const [previewResult, setPreviewResult] = useState<{ day: number; message: string; snapshot: string } | null>(null);
    const [followupNotice, setFollowupNotice] = useState<string | null>(null);
    const [busyStepId, setBusyStepId] = useState<number | null>(null);
    const lastAnalyzedSigRef = useRef<string>('');
    const aliveRef = useRef<boolean>(true);
    useEffect(() => {
        aliveRef.current = true;
        return () => { aliveRef.current = false; };
    }, []);

    const loadFollowups = useCallback(async () => {
        if (!zaloId || !threadId || !ipc.ai?.followupList) return;
        try {
            const res = await ipc.ai.followupList({
                ownerZaloId: String(zaloId),
                contactId: String(threadId),
                limit: 20,
            });
            if (aliveRef.current && res?.success) {
                setFollowupSteps(res.items || []);
            }
        } catch {}
    }, [zaloId, threadId]);

    useEffect(() => {
        void loadFollowups();
        if (!ipc.on) return;
        const off = ipc.on('ai:followupUpdated', (data: any) => {
            if (!data || (String(data.ownerZaloId) === String(zaloId) && (!data.contactId || String(data.contactId) === String(threadId)))) {
                void loadFollowups();
            }
        });
        return () => { if (typeof off === 'function') off(); };
    }, [zaloId, threadId, loadFollowups]);

    const toggleDay = (d: number) => {
        setSelectedDays((prev) => {
            const has = prev.includes(d);
            if (has && prev.length === 1) return prev;
            return has ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b);
        });
    };

    const handleEnrollFollowup = async () => {
        if (!zaloId || !threadId || enrolling || !ipc.ai?.followupEnroll) return;
        setEnrolling(true);
        setFollowupNotice(null);
        try {
            const res = await ipc.ai.followupEnroll({
                ownerZaloId: String(zaloId),
                contactId: String(threadId),
                days: selectedDays,
                careGoal,
                useAiContext,
                stopOnReply,
            });
            if (aliveRef.current) {
                if (res?.success) {
                    setFollowupNotice(`Đã kích hoạt chuỗi AI Follow-up (${selectedDays.join(', ')} ngày) cho khách hàng này!`);
                    await loadFollowups();
                } else {
                    setFollowupNotice(res?.error || 'Không thể tạo chuỗi Follow-up');
                }
            }
        } finally {
            if (aliveRef.current) setEnrolling(false);
        }
    };

    const handlePreviewFollowup = async (day: number) => {
        if (!zaloId || !threadId || previewingDay !== null || !ipc.ai?.followupPreview) return;
        setPreviewingDay(day);
        try {
            const res = await ipc.ai.followupPreview({
                ownerZaloId: String(zaloId),
                contactId: String(threadId),
                stepDay: day,
                careGoal,
                useAiContext,
            });
            if (aliveRef.current && res?.success) {
                setPreviewResult({
                    day,
                    message: res.message || res.contextSnapshot || '',
                    snapshot: res.contextSnapshot || '',
                });
            }
        } finally {
            if (aliveRef.current) setPreviewingDay(null);
        }
    };

    const handleSendStepNow = async (id: number) => {
        if (busyStepId !== null || !ipc.ai?.followupSendNow) return;
        setBusyStepId(id);
        try {
            const res = await ipc.ai.followupSendNow({ id });
            if (aliveRef.current) {
                setFollowupNotice(res?.success ? 'Đã gửi tin chăm sóc theo ngữ cảnh ngay!' : (res?.error || 'Gửi thất bại'));
                await loadFollowups();
            }
        } finally {
            if (aliveRef.current) setBusyStepId(null);
        }
    };

    const handleCancelStep = async (id: number) => {
        if (busyStepId !== null || !ipc.ai?.followupCancelStep) return;
        setBusyStepId(id);
        try {
            await ipc.ai.followupCancelStep({ id });
            await loadFollowups();
        } finally {
            if (aliveRef.current) setBusyStepId(null);
        }
    };

    const pendingFollowupCount = followupSteps.filter((s) => s.status === 'pending').length;

    // Watch the latest customer message in this thread so auto-analysis triggers automatically on new incoming messages
    const threadKey = zaloId && threadId ? `${zaloId}_${threadId}` : '';
    const lastCustomerSig = useChatStore((s) => {
        if (!threadKey) return '';
        const list = s.messages[threadKey] || [];
        for (let i = list.length - 1; i >= 0; i--) {
            const m: any = list[i];
            if (!m?.isSelf && !m?.is_sent && m?.content) {
                const text = typeof m.content === 'string' ? m.content : '';
                if (text.trim()) {
                    return `${threadKey}:${m.msgId || m.id || i}:${text.slice(0, 40)}`;
                }
            }
        }
        return list.length > 0 ? `${threadKey}:len:${list.length}` : '';
    });

    const runAnalysis = useCallback(async (force = false) => {
        if (!zaloId || !threadId || !ipc.ai?.analyzeContext) return;
        const sig = lastCustomerSig || `${zaloId}_${threadId}`;
        if (!force && lastAnalyzedSigRef.current === sig) return;
        lastAnalyzedSigRef.current = sig;
        setLoading(true);
        try {
            const res = await ipc.ai.analyzeContext({
                zaloId: String(zaloId),
                threadId: String(threadId),
                allowWebAi: force,
            });
            if (!aliveRef.current) return;
            if (res?.success && (res.intent || res.staffAdvice || res.drafts?.length)) {
                setAnalysis({
                    intent: res.intent,
                    stage: res.stage,
                    stageStep: res.stageStep,
                    stagePercent: res.stagePercent,
                    progressDetail: res.progressDetail,
                    sentiment: res.sentiment,
                    sentimentLabel: res.sentimentLabel,
                    summary: res.summary,
                    staffAdvice: res.staffAdvice,
                    suggestedLabel: res.suggestedLabel,
                    drafts: res.drafts || [],
                    sources: res.sources || [],
                    customerQuestion: res.customerQuestion || '',
                    usedAi: res.usedAi,
                    assistantName: res.assistantName,
                });
            }
        } catch {}
        finally {
            if (aliveRef.current) setLoading(false);
        }
    }, [zaloId, threadId, lastCustomerSig]);

    // Reset when switching conversations
    useEffect(() => {
        setAnalysis(null);
        setDismissedKey('');
        setShowFollowup(false);
        setPreviewResult(null);
        setFollowupNotice(null);
        lastAnalyzedSigRef.current = '';
    }, [zaloId, threadId]);

    // Automatically analyze context (debounced 900ms) when thread opens or new customer message arrives
    useEffect(() => {
        if (!autoEnabled || !zaloId || !threadId || !lastCustomerSig) return;
        const timer = setTimeout(() => {
            void runAnalysis(false);
        }, 900);
        return () => clearTimeout(timer);
    }, [autoEnabled, zaloId, threadId, lastCustomerSig, runAnalysis]);

    const toggleAuto = () => {
        const next = !autoEnabled;
        setAutoEnabled(next);
        try { localStorage.setItem(AUTO_KEY, next ? '1' : '0'); } catch {}
        if (next) void runAnalysis(true);
    };

    const handlePickDraft = (draft: string) => {
        onInsertDraft(draft);
        // Reinforce AI self-learning with staff selection
        if (zaloId && threadId && analysis?.customerQuestion && ipc.ai?.learningRecordFeedback) {
            ipc.ai.learningRecordFeedback({
                zaloId: String(zaloId),
                threadId: String(threadId),
                customerQuestion: analysis.customerQuestion,
                finalAnswer: draft,
                edited: false,
            }).catch(() => {});
        }
    };

    if (!zaloId || !threadId) return null;
    if (dismissedKey === lastCustomerSig && !expanded) return null;

    return (
        <div className="border-b border-border/70 bg-purple-500/[0.04] px-3 py-1.5 text-[11px]">
            {/* Compact header strip */}
            <div className="flex flex-wrap items-center gap-1.5">
                <button
                    type="button"
                    onClick={() => setExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 font-semibold text-purple-300 hover:text-purple-200"
                    title="Bấm để mở rộng / thu gọn phân tích ngữ cảnh & hướng dẫn nhân sự"
                >
                    <SparklesIcon className="h-3.5 w-3.5" />
                    <span>AI Ngữ cảnh</span>
                    {expanded ? <ChevronDownIcon className="h-3 w-3 opacity-75" /> : <ChevronRightIcon className="h-3 w-3 opacity-75" />}
                </button>

                {loading ? (
                    <span className="text-muted-foreground animate-pulse">Đang phân tích ngữ cảnh khách hàng...</span>
                ) : analysis ? (
                    <>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200 font-medium truncate max-w-[190px]" title={analysis.intent}>
                            <TargetIcon className="h-3 w-3 shrink-0" />
                            <span className="truncate">{analysis.intent}</span>
                        </span>
                        {analysis.stage && (
                            <span
                                className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-muted text-foreground/85 border border-border/70 truncate max-w-[230px]"
                                title={analysis.progressDetail || analysis.stage}
                            >
                                <BarChartIcon className="h-3 w-3 shrink-0 text-blue-400" />
                                <span className="truncate">{analysis.stage}</span>
                                {typeof analysis.stagePercent === 'number' && (
                                    <span className="text-[9px] font-bold text-blue-400 shrink-0">{analysis.stagePercent}%</span>
                                )}
                            </span>
                        )}
                        {analysis.sentimentLabel && (
                            <span className={`px-1.5 py-0.5 rounded border ${SENTIMENT_STYLE[analysis.sentiment] || SENTIMENT_STYLE.neutral}`}>
                                {analysis.sentimentLabel}
                            </span>
                        )}
                        {analysis.staffAdvice && !expanded && (
                            <span className="inline-flex items-center gap-1 text-muted-foreground truncate flex-1 min-w-[120px]" title={analysis.staffAdvice}>
                                <LightbulbIcon className="h-3 w-3 shrink-0 text-amber-400" />
                                <span className="truncate">{analysis.staffAdvice}</span>
                            </span>
                        )}
                    </>
                ) : (
                    <span className="text-muted-foreground">
                        {autoEnabled ? 'Sẵn sàng tự động phân tích khi có tin khách' : 'Đang tắt tự động phân tích'}
                    </span>
                )}

                <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => setShowFollowup((v) => !v)}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                            showFollowup || pendingFollowupCount > 0
                                ? 'border-blue-500/40 bg-blue-500/15 text-blue-300'
                                : 'border-border text-muted-foreground hover:text-foreground'
                        }`}
                        title="Thiết lập tiến trình AI Follow-up chăm sóc khách hàng 1 - 3 - 7 - 30 ngày theo ngữ cảnh"
                    >
                        <CalendarIcon className="h-3 w-3" />
                        <span>Follow-up 1-3-7-30{pendingFollowupCount > 0 ? ` (${pendingFollowupCount})` : ''}</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => void runAnalysis(true)}
                        disabled={loading}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-purple-500/30 text-purple-300 hover:bg-purple-500/15 disabled:opacity-40"
                        title="Phân tích sâu ngữ cảnh cuộc hội thoại này bằng AI"
                    >
                        <RefreshIcon className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                        <span>Phân tích</span>
                    </button>
                    <button
                        type="button"
                        onClick={toggleAuto}
                        className={`px-1.5 py-0.5 rounded border text-[10px] ${
                            autoEnabled
                                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
                                : 'border-border text-muted-foreground hover:text-foreground'
                        }`}
                        title="Tự động phân tích ngữ cảnh khi mở hội thoại hoặc có tin mới từ khách"
                    >
                        {autoEnabled ? 'Auto: Bật' : 'Auto: Tắt'}
                    </button>
                    {analysis && (
                        <button
                            type="button"
                            onClick={() => { setExpanded(false); setDismissedKey(lastCustomerSig); }}
                            className="inline-flex items-center justify-center text-muted-foreground hover:text-foreground p-0.5 rounded"
                            title="Ẩn thanh phân tích cho tin này"
                        >
                            <CloseIcon className="h-3 w-3" />
                        </button>
                    )}
                </div>
            </div>

            {/* Expanded coaching + stage progress + 1-click contextual reply chips */}
            {expanded && analysis && (
                <div className="mt-2 pt-2 border-t border-border/50 space-y-2">
                    {analysis.progressDetail && (
                        <div className="rounded-lg bg-blue-500/10 border border-blue-500/25 px-2.5 py-1.5 space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="font-semibold text-blue-300 flex items-center gap-1">
                                    <BarChartIcon className="h-3 w-3" />
                                    Tiến trình tìm hiểu: {analysis.stage}
                                </span>
                                {typeof analysis.stagePercent === 'number' && (
                                    <span className="font-bold text-blue-300">{analysis.stagePercent}%</span>
                                )}
                            </div>
                            {typeof analysis.stagePercent === 'number' && (
                                <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                    <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${Math.min(100, analysis.stagePercent)}%` }} />
                                </div>
                            )}
                            <p className="text-foreground/90 leading-relaxed">{analysis.progressDetail}</p>
                        </div>
                    )}
                    {analysis.summary && (
                        <p className="text-muted-foreground leading-relaxed">
                            <strong className="text-foreground/90">Tóm tắt:</strong> {analysis.summary}
                        </p>
                    )}
                    {analysis.staffAdvice && (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1.5 text-amber-200 leading-relaxed flex flex-wrap items-center gap-1.5">
                            <LightbulbIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            <span><strong>Hướng dẫn cho nhân sự:</strong> {analysis.staffAdvice}</span>
                            {analysis.suggestedLabel && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px]">
                                    <TagIcon className="h-2.5 w-2.5" />
                                    Nên gắn nhãn: {analysis.suggestedLabel}
                                </span>
                            )}
                        </div>
                    )}
                    {analysis.drafts.length > 0 && (
                        <div className="space-y-1">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-purple-300">
                                Câu trả lời gợi ý theo ngữ cảnh ({analysis.usedAi ? (analysis.assistantName || 'AI') : 'Kho tri thức / Offline'} — bấm để chèn):
                            </p>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-1.5">
                                {analysis.drafts.map((d, idx) => (
                                    <button
                                        key={idx}
                                        type="button"
                                        onClick={() => handlePickDraft(d)}
                                        className="text-left p-2 rounded-lg border border-border bg-card/80 hover:border-purple-500 hover:bg-purple-500/10 text-[11px] text-foreground leading-snug line-clamp-3 transition-colors"
                                        title={d}
                                    >
                                        {d}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* AI Contextual Follow-up 1 - 3 - 7 - 30 Days Panel */}
            {showFollowup && (
                <div className="mt-2 pt-2 border-t border-border/60 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                            <CalendarIcon className="h-3.5 w-3.5 text-blue-400" />
                            <span className="font-semibold text-foreground">Tiến trình AI Follow-up chăm sóc khách (1 · 3 · 7 · 30 ngày)</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowFollowup(false)}
                            className="text-muted-foreground hover:text-foreground p-0.5"
                        >
                            <CloseIcon className="h-3 w-3" />
                        </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <select
                            value={careGoal}
                            onChange={(e) => {
                                const next = e.target.value as CareGoal;
                                setCareGoal(next);
                                setStopOnReply(next !== 'post_purchase');
                            }}
                            className="bg-card border border-input rounded-lg px-2 py-1 text-[11px] text-foreground outline-none"
                        >
                            {CARE_GOALS.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                        </select>

                        <div className="flex items-center gap-1">
                            {FOLLOWUP_DAYS.map((d) => {
                                const active = selectedDays.includes(d);
                                return (
                                    <button
                                        key={d}
                                        type="button"
                                        onClick={() => toggleDay(d)}
                                        className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${
                                            active
                                                ? 'border-blue-500 bg-blue-500/20 text-blue-300'
                                                : 'border-border text-muted-foreground hover:text-foreground'
                                        }`}
                                    >
                                        Ngày {d}
                                    </button>
                                );
                            })}
                        </div>

                        <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer select-none">
                            <input type="checkbox" checked={useAiContext} onChange={(e) => setUseAiContext(e.target.checked)} className="accent-purple-500" />
                            AI đọc ngữ cảnh chat
                        </label>
                        <label className="inline-flex items-center gap-1 text-[10px] text-muted-foreground cursor-pointer select-none">
                            <input type="checkbox" checked={stopOnReply} onChange={(e) => setStopOnReply(e.target.checked)} className="accent-blue-500" />
                            Dừng khi khách trả lời
                        </label>

                        <div className="ml-auto flex items-center gap-1.5">
                            <button
                                type="button"
                                disabled={previewingDay !== null}
                                onClick={() => void handlePreviewFollowup(selectedDays[0] || 1)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-purple-500/35 bg-purple-500/10 text-purple-300 hover:bg-purple-500/20 text-[10px] font-semibold disabled:opacity-50"
                            >
                                <SparklesIcon className="h-3 w-3" />
                                {previewingDay !== null ? 'AI đang soạn...' : `Xem mẫu Ngày ${selectedDays[0] || 1}`}
                            </button>
                            <button
                                type="button"
                                disabled={enrolling}
                                onClick={() => void handleEnrollFollowup()}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-semibold disabled:opacity-50"
                            >
                                <CheckIcon className="h-3 w-3" />
                                {enrolling ? 'Đang tạo...' : 'Kích hoạt chuỗi'}
                            </button>
                        </div>
                    </div>

                    {followupNotice && (
                        <p className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 rounded-lg px-2.5 py-1">
                            {followupNotice}
                        </p>
                    )}

                    {previewResult && (
                        <div className="rounded-lg border border-purple-500/30 bg-purple-500/5 p-2 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-semibold text-purple-300">Xem trước AI (Mốc Ngày {previewResult.day}) — {previewResult.snapshot}</span>
                                <button
                                    type="button"
                                    onClick={() => onInsertDraft(previewResult.message)}
                                    className="text-[10px] text-blue-400 hover:underline font-medium"
                                >
                                    Chèn vào ô chat
                                </button>
                            </div>
                            <p className="text-[11px] text-foreground whitespace-pre-wrap">{previewResult.message}</p>
                        </div>
                    )}

                    {followupSteps.length > 0 && (
                        <div className="max-h-32 overflow-y-auto space-y-1">
                            {followupSteps.slice(0, 8).map((st) => (
                                <div key={st.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/70 px-2.5 py-1.5 text-[10px]">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                        <ClockIcon className="h-3 w-3 text-blue-400 shrink-0" />
                                        <span className="font-semibold text-foreground shrink-0">Ngày {st.step_day}</span>
                                        <span className="text-muted-foreground truncate">
                                            {st.scheduled_at ? new Date(st.scheduled_at).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}
                                        </span>
                                        <span className={`px-1.5 py-0.5 rounded font-medium shrink-0 ${
                                            st.status === 'sent' ? 'bg-emerald-500/15 text-emerald-400'
                                                : st.status === 'pending' ? 'bg-blue-500/15 text-blue-300'
                                                    : st.status === 'skipped_replied' ? 'bg-amber-500/15 text-amber-300'
                                                        : 'bg-muted text-muted-foreground'
                                        }`}>
                                            {st.status === 'sent' ? 'Đã gửi' : st.status === 'pending' ? 'Đang hẹn' : st.status === 'skipped_replied' ? 'Khách đã rep' : st.status === 'cancelled' ? 'Đã huỷ' : 'Lỗi'}
                                        </span>
                                    </div>
                                    {st.status === 'pending' && (
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                disabled={busyStepId !== null}
                                                onClick={() => void handleSendStepNow(st.id)}
                                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 disabled:opacity-40"
                                            >
                                                <SendIcon className="h-2.5 w-2.5" /> Gửi ngay
                                            </button>
                                            <button
                                                type="button"
                                                disabled={busyStepId !== null}
                                                onClick={() => void handleCancelStep(st.id)}
                                                className="px-1.5 py-0.5 rounded text-muted-foreground hover:text-red-400 disabled:opacity-40"
                                            >
                                                Huỷ
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
