import React, { useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import KnowledgeBaseModal from './KnowledgeBaseModal';
import { BarChartIcon, BookOpenIcon, BrainIcon, CloseIcon, SparklesIcon } from '@/components/common/icons';

interface Props {
    zaloId?: string | null;
    threadId?: string | null;
    onInsertDraft: (text: string) => void;
}

export default function RagCopilotButton({ zaloId, threadId, onInsertDraft }: Props) {
    const [open, setOpen] = useState(false);
    const [showKbModal, setShowKbModal] = useState(false);
    const [instruction, setInstruction] = useState('');
    const [loading, setLoading] = useState(false);
    const [learning, setLearning] = useState(false);
    const [drafts, setDrafts] = useState<string[]>([]);
    const [sources, setSources] = useState<Array<{ id: string; title: string; category: string; score: number }>>([]);
    const [metaText, setMetaText] = useState<string>('');
    const [stageInfo, setStageInfo] = useState<{ stage?: string; progressDetail?: string } | null>(null);
    const [errorText, setErrorText] = useState<string>('');
    const [learnNotice, setLearnNotice] = useState<string>('');

    // Strictly reset drafts whenever switching customer conversation so replies NEVER leak between people
    useEffect(() => {
        setDrafts([]);
        setSources([]);
        setMetaText('');
        setStageInfo(null);
        setErrorText('');
        setLearnNotice('');
    }, [zaloId, threadId]);

    const runSuggest = async (customInstruction?: string) => {
        if (!zaloId || !threadId || !ipc.ai?.suggestCopilotReply) return;
        setLoading(true);
        setErrorText('');
        try {
            const res = await ipc.ai.suggestCopilotReply({
                zaloId: String(zaloId),
                threadId: String(threadId),
                instruction: customInstruction ?? instruction,
            });
            if (res?.success) {
                setDrafts(res.drafts || []);
                setSources(res.sources || []);
                setStageInfo(res.stage || res.progressDetail ? { stage: res.stage, progressDetail: res.progressDetail } : null);
                setMetaText(
                    res.usedAi
                        ? `Tạo bởi ${res.assistantName || 'Trợ lý AI'}${res.sources?.length ? ` + ${res.sources.length} tài liệu công ty` : ''}`
                        : `Gợi ý riêng theo ngữ cảnh hội thoại này${res.sources?.length ? ` + ${res.sources.length} tài liệu công ty` : ''}`,
                );
                if (res.error) setErrorText(res.error);
            } else {
                setErrorText(res?.error || 'Không tạo được gợi ý');
            }
        } catch (err: any) {
            setErrorText(err?.message || 'Lỗi kết nối AI Copilot');
        } finally {
            setLoading(false);
        }
    };

    const handleToggle = () => {
        const next = !open;
        setOpen(next);
        if (next && drafts.length === 0 && !loading) {
            void runSuggest('');
        }
    };

    const handleLearnConversation = async () => {
        if (!zaloId || !threadId || learning || !ipc.ai?.learningDistillThread) return;
        setLearning(true);
        setLearnNotice('');
        try {
            const res = await ipc.ai.learningDistillThread({
                zaloId: String(zaloId),
                threadId: String(threadId),
            });
            if (res?.success && res.learnedCount > 0) {
                setLearnNotice(`AI đã tự học thêm ${res.learnedCount} tình huống CSKH từ hội thoại này!`);
            } else {
                setLearnNotice(res?.error || 'Chưa thấy cặp hỏi-đáp mới nổi bật để học');
            }
        } finally {
            setLearning(false);
        }
    };

    if (!zaloId || !threadId) return null;

    return (
        <div className="relative">
            <button
                type="button"
                onClick={handleToggle}
                title="AI RAG Copilot: Gợi ý trả lời theo Kho tri thức & Trí nhớ AI tự học"
                className={`h-8 px-2 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-colors border ${
                    open
                        ? 'bg-purple-600 border-purple-500 text-white'
                        : 'border-purple-500/30 bg-purple-500/10 text-purple-300 hover:bg-purple-500/20'
                }`}
            >
                <SparklesIcon className="h-3.5 w-3.5" />
                <span>AI RAG</span>
            </button>

            {open && (
                <div className="absolute bottom-full left-0 mb-2 w-[420px] max-w-[90vw] bg-popover border border-border rounded-2xl shadow-2xl z-50 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2 bg-muted/30">
                        <div>
                            <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                <SparklesIcon className="h-3.5 w-3.5 text-purple-400" />
                                AI Gợi ý từ Kho tri thức (RAG)
                            </p>
                            {metaText && <p className="text-[10px] text-purple-300 mt-0.5">{metaText}</p>}
                        </div>
                        <button type="button" onClick={() => setOpen(false)} className="p-1 rounded text-muted-foreground hover:text-foreground">
                            <CloseIcon className="h-3.5 w-3.5" />
                        </button>
                    </div>

                    <div className="p-3 space-y-2.5">
                        {/* Optional instruction */}
                        <div className="flex gap-1.5">
                            <input
                                value={instruction}
                                onChange={(e) => setInstruction(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void runSuggest(instruction); } }}
                                placeholder="Yêu cầu thêm (VD: báo giá gói Pro, hẹn gọi lại...)"
                                className="flex-1 bg-background border border-input rounded-lg px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-purple-500"
                            />
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => void runSuggest(instruction)}
                                className="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[11px] font-medium disabled:opacity-50"
                            >
                                {loading ? '...' : 'Gợi ý'}
                            </button>
                        </div>

                        {stageInfo?.stage && (
                            <div className="rounded-lg bg-blue-500/10 border border-blue-500/25 px-2.5 py-1.5 text-[10px] space-y-0.5">
                                <p className="font-semibold text-blue-300 flex items-center gap-1">
                                    <BarChartIcon className="h-3 w-3 shrink-0" />
                                    {stageInfo.stage}
                                </p>
                                {stageInfo.progressDetail && (
                                    <p className="text-foreground/85 leading-snug">{stageInfo.progressDetail}</p>
                                )}
                            </div>
                        )}

                        {sources.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                <span className="text-muted-foreground">Nguồn khớp:</span>
                                {sources.map((s) => (
                                    <span key={s.id} className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 truncate max-w-[160px]" title={s.title}>
                                        {s.title}
                                    </span>
                                ))}
                            </div>
                        )}

                        {errorText && (
                            <p className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                                {errorText}
                            </p>
                        )}
                        {learnNotice && (
                            <p className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-2.5 py-1.5">
                                {learnNotice}
                            </p>
                        )}

                        {loading ? (
                            <p className="text-xs text-muted-foreground text-center py-6 animate-pulse flex items-center justify-center gap-1.5">
                                <SparklesIcon className="h-3.5 w-3.5 text-purple-400" />
                                Đang tra cứu Kho tri thức & soạn gợi ý...
                            </p>
                        ) : drafts.length > 0 ? (
                            <div className="max-h-56 overflow-y-auto space-y-1.5">
                                {drafts.map((d, i) => (
                                    <button
                                        key={i}
                                        type="button"
                                        onClick={() => {
                                            onInsertDraft(d);
                                            setOpen(false);
                                        }}
                                        className="w-full text-left p-2.5 rounded-xl border border-border bg-background/70 hover:border-purple-500 hover:bg-purple-500/5 text-xs text-foreground leading-relaxed transition-colors whitespace-pre-wrap"
                                    >
                                        <span className="text-[10px] font-semibold text-purple-400 block mb-0.5">Gợi ý #{i + 1} (bấm để chèn vào ô chat)</span>
                                        {d}
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs text-muted-foreground text-center py-4">Chưa có gợi ý. Hãy thêm tài liệu vào Kho tri thức hoặc đăng nhập tài khoản AI.</p>
                        )}

                        <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-2">
                            <button
                                type="button"
                                disabled={learning}
                                onClick={handleLearnConversation}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 text-[11px] font-medium disabled:opacity-50"
                            >
                                <BrainIcon className="h-3.5 w-3.5" />
                                {learning ? 'Đang học...' : 'AI Học hội thoại này'}
                            </button>
                            <button
                                type="button"
                                onClick={() => { setOpen(false); setShowKbModal(true); }}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-input bg-muted/50 text-foreground/90 hover:bg-muted text-[11px] font-medium"
                            >
                                <BookOpenIcon className="h-3.5 w-3.5" />
                                Kho tri thức
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showKbModal && <KnowledgeBaseModal onClose={() => setShowKbModal(false)} />}
        </div>
    );
}
