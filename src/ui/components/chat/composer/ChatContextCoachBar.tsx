import React, { useCallback, useEffect, useRef, useState } from 'react';
import ipc from '@/lib/ipc';
import { useChatStore } from '@/store/chat/chatStore';

interface ContextAnalysis {
    intent: string;
    stage: string;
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
    const lastAnalyzedSigRef = useRef<string>('');

    // Watch the latest customer message in this thread so auto-analysis triggers automatically on new incoming messages
    const threadKey = zaloId && threadId ? `${zaloId}_${threadId}` : '';
    const lastCustomerSig = useChatStore((s) => {
        if (!threadKey) return '';
        const list = s.messages[threadKey] || [];
        for (let i = list.length - 1; i >= 0; i--) {
            const m: any = list[i];
            if (!m?.isSelf && !m?.is_sent && m?.content) {
                return `${threadKey}:${m.msgId || m.id || i}:${String(m.content).slice(0, 40)}`;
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
            });
            if (res?.success && (res.intent || res.staffAdvice || res.drafts?.length)) {
                setAnalysis({
                    intent: res.intent,
                    stage: res.stage,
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
            setLoading(false);
        }
    }, [zaloId, threadId, lastCustomerSig]);

    // Reset when switching conversations
    useEffect(() => {
        setAnalysis(null);
        setDismissedKey('');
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
                    <span>✨ AI Ngữ cảnh</span>
                    <span className="text-[10px] opacity-70">{expanded ? '▾' : '▸'}</span>
                </button>

                {loading ? (
                    <span className="text-muted-foreground animate-pulse">Đang phân tích ngữ cảnh khách hàng...</span>
                ) : analysis ? (
                    <>
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/15 border border-purple-500/30 text-purple-200 font-medium truncate max-w-[190px]" title={analysis.intent}>
                            🎯 {analysis.intent}
                        </span>
                        {analysis.stage && (
                            <span className="px-1.5 py-0.5 rounded bg-muted text-foreground/80 border border-border/70 truncate max-w-[140px]">
                                📊 {analysis.stage}
                            </span>
                        )}
                        {analysis.sentimentLabel && (
                            <span className={`px-1.5 py-0.5 rounded border ${SENTIMENT_STYLE[analysis.sentiment] || SENTIMENT_STYLE.neutral}`}>
                                {analysis.sentimentLabel}
                            </span>
                        )}
                        {analysis.staffAdvice && !expanded && (
                            <span className="text-muted-foreground truncate flex-1 min-w-[120px]" title={analysis.staffAdvice}>
                                💡 {analysis.staffAdvice}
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
                        onClick={() => void runAnalysis(true)}
                        disabled={loading}
                        className="px-1.5 py-0.5 rounded border border-purple-500/30 text-purple-300 hover:bg-purple-500/15 disabled:opacity-40"
                        title="Phân tích lại ngữ cảnh cuộc hội thoại này"
                    >
                        ↻ Phân tích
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
                            className="text-muted-foreground hover:text-foreground px-1"
                            title="Ẩn thanh phân tích cho tin này"
                        >
                            ✕
                        </button>
                    )}
                </div>
            </div>

            {/* Expanded coaching + 1-click contextual reply chips */}
            {expanded && analysis && (
                <div className="mt-2 pt-2 border-t border-border/50 space-y-2">
                    {analysis.summary && (
                        <p className="text-muted-foreground leading-relaxed">
                            <strong className="text-foreground/90">Tóm tắt:</strong> {analysis.summary}
                        </p>
                    )}
                    {analysis.staffAdvice && (
                        <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-1.5 text-amber-200 leading-relaxed">
                            <strong>💡 Hướng dẫn cho nhân sự:</strong> {analysis.staffAdvice}
                            {analysis.suggestedLabel && (
                                <span className="ml-2 inline-block px-1.5 py-0.5 rounded bg-amber-500/20 text-[10px]">
                                    🏷️ Nên gắn nhãn: {analysis.suggestedLabel}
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
        </div>
    );
}
