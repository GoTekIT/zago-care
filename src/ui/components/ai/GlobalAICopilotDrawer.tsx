import React, { useCallback, useEffect, useRef, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { useAccountStore } from '@/store/accounts/accountStore';
import AIWebLoginPanel from '@/components/integration/ai/AIWebLoginPanel';
import KnowledgeBaseModal from '@/components/chat/composer/KnowledgeBaseModal';

interface ChatMsg {
    role: 'user' | 'assistant';
    content: string;
    meta?: string;
    sources?: Array<{ id: string; title: string }>;
}

const QUICK_PROMPTS = [
    { label: '✍️ Viết 3 mẫu tin Zalo chống spam', prompt: 'Viết 3 biến thể tin nhắn Zalo giới thiệu sản phẩm/dịch vụ tự nhiên, thân thiện, có chèn {name}, tránh bị Zalo đánh spam.' },
    { label: '🔁 Kịch bản Follow-up 24h', prompt: 'Viết 2 mẫu tin nhắn chăm sóc lại khách hàng sau 24 giờ chưa trả lời, lịch sự và tạo động lực phản hồi.' },
    { label: '🛡️ Xử lý khách từ chối giá cao', prompt: 'Đề xuất 3 cách trả lời khéo léo khi khách hàng chê giá cao trên Zalo, tập trung vào giá trị & ưu đãi.' },
    { label: '📊 Gợi ý tối ưu tỷ lệ gửi chiến dịch', prompt: 'Đề xuất chiến lược chia lịch giãn cách, warm-up nick Zalo và luân phiên nhiều tài khoản để đạt tỷ lệ gửi cao nhất.' },
];

export default function GlobalAICopilotDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
    const activeView = useAppStore((s) => s.view);
    const activeAccountId = useAccountStore((s) => s.activeAccountId);
    const [tab, setTab] = useState<'chat' | 'coaching' | 'accounts'>('chat');
    const [assistants, setAssistants] = useState<any[]>([]);
    const [selectedAssistantId, setSelectedAssistantId] = useState<string>('');
    const [messages, setMessages] = useState<ChatMsg[]>([]);
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const [useRag, setUseRag] = useState(true);
    const [showKbModal, setShowKbModal] = useState(false);
    const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
    const [coaching, setCoaching] = useState<any>(null);
    const [loadingCoaching, setLoadingCoaching] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);

    const runStaffCoaching = useCallback(async () => {
        if (!ipc.ai?.learningStaffCoaching) return;
        setLoadingCoaching(true);
        try {
            const res = await ipc.ai.learningStaffCoaching({ zaloId: activeAccountId || undefined });
            if (res?.success) setCoaching(res);
        } finally {
            setLoadingCoaching(false);
        }
    }, [activeAccountId]);

    const loadAssistants = useCallback(async () => {
        try {
            const res = await ipc.ai?.listAssistants?.();
            if (res?.success && Array.isArray(res.assistants)) {
                const enabled = res.assistants.filter((a: any) => a.enabled);
                setAssistants(enabled);
                if (!selectedAssistantId || !enabled.some((a: any) => a.id === selectedAssistantId)) {
                    const def = enabled.find((a: any) => a.isDefault) || enabled[0];
                    setSelectedAssistantId(def?.id || '');
                }
            }
        } catch {}
    }, [selectedAssistantId]);

    useEffect(() => {
        if (open) void loadAssistants();
    }, [open, loadAssistants]);

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, [messages, sending]);

    if (!open) return null;

    const handleSend = async (overridePrompt?: string) => {
        const text = (overridePrompt ?? input).trim();
        if (!text || sending) return;
        if (!overridePrompt) setInput('');

        const history = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
        setMessages((prev) => [...prev, { role: 'user', content: text }]);
        setSending(true);
        try {
            const res = await ipc.ai?.systemAsk?.({
                prompt: text,
                assistantId: selectedAssistantId || undefined,
                context: `Màn hình hiện tại: ${activeView || 'dashboard'}${activeAccountId ? ` · Tài khoản đang chọn: ${activeAccountId}` : ''}`,
                useRag,
                history,
            });
            if (res?.success && res.result) {
                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'assistant',
                        content: res.result || '',
                        meta: `${res.assistantName || 'AI'} · ${res.model || ''}`,
                        sources: res.sources || [],
                    },
                ]);
            } else {
                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'assistant',
                        content: `⚠️ ${res?.error || 'Chưa kết nối được AI. Hãy chuyển sang tab "🔐 Tài khoản AI & Tự học" để đăng nhập Claude / Gemini / Codex hoặc nhập API key.'}`,
                    },
                ]);
            }
        } catch (err: any) {
            setMessages((prev) => [...prev, { role: 'assistant', content: `⚠️ Lỗi: ${err?.message || String(err)}` }]);
        } finally {
            setSending(false);
        }
    };

    const handleCopy = (text: string, idx: number) => {
        navigator.clipboard?.writeText(text).catch(() => {});
        setCopiedIdx(idx);
        setTimeout(() => setCopiedIdx((c) => (c === idx ? null : c)), 2000);
    };

    return (
        <>
            <div className="fixed inset-0 z-[9980] bg-black/35 flex justify-end" onClick={onClose}>
                <div
                    className="w-full max-w-[680px] h-full bg-card border-l border-border shadow-2xl flex flex-col overflow-hidden"
                    onClick={(e) => e.stopPropagation()}
                >
                    {/* Header */}
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-muted/20 flex-shrink-0">
                        <div className="min-w-0">
                            <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                                ✨ Zago AI Hub — Ứng dụng Toàn hệ thống
                            </h3>
                            <p className="text-[11px] text-muted-foreground truncate">
                                Dùng trực tiếp Claude / Gemini / Codex / ChatGPT (Login) hoặc API Model từ mọi màn hình
                            </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            <button
                                type="button"
                                onClick={() => setShowKbModal(true)}
                                className="px-2.5 py-1.5 rounded-lg border border-input bg-muted/50 text-[11px] font-medium hover:bg-muted"
                            >
                                📚 Kho tri thức
                            </button>
                            <button
                                type="button"
                                onClick={onClose}
                                className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                                ✕
                            </button>
                        </div>
                    </div>

                    {/* Tabs + Active Model selector */}
                    <div className="px-4 py-2 border-b border-border flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
                        <div className="flex flex-wrap items-center gap-1">
                            <button
                                type="button"
                                onClick={() => setTab('chat')}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'chat' ? 'bg-purple-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                💬 Trợ lý AI
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('coaching'); if (!coaching) void runStaffCoaching(); }}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'coaching' ? 'bg-emerald-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                📈 Phân tích & Huấn luyện Nhân sự
                            </button>
                            <button
                                type="button"
                                onClick={() => setTab('accounts')}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'accounts' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                🔐 Đăng nhập AI & Tự học
                            </button>
                        </div>

                        {assistants.length > 0 && (
                            <select
                                value={selectedAssistantId}
                                onChange={(e) => setSelectedAssistantId(e.target.value)}
                                title="Chọn model AI đang sử dụng"
                                className="max-w-[210px] bg-background border border-input rounded-lg px-2 py-1 text-[11px] text-foreground outline-none"
                            >
                                {assistants.map((a) => (
                                    <option key={a.id} value={a.id}>
                                        {a.name} ({a.model || a.platform})
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>

                    {tab === 'chat' ? (
                        <div className="flex-1 min-h-0 flex flex-col">
                            {/* Messages area */}
                            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
                                {messages.length === 0 ? (
                                    <div className="space-y-4 py-4">
                                        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-4 text-xs space-y-1.5">
                                            <p className="font-semibold text-foreground">
                                                {assistants.length > 0
                                                    ? `✅ Sẵn sàng hoạt động với ${assistants.length} cấu hình AI (Login / API)`
                                                    : '⚡ Chưa kết nối tài khoản AI nào'}
                                            </p>
                                            <p className="text-muted-foreground leading-relaxed">
                                                Bạn có thể hỏi bất kỳ nghiệp vụ nào (soạn chiến dịch Zalo, viết kịch bản follow-up, phân tích xử lý từ chối, tạo SOP...) — AI sẽ tự tra cứu Kho tri thức & Trí nhớ tự học của doanh nghiệp.
                                            </p>
                                            {assistants.length === 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setTab('accounts')}
                                                    className="mt-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                                                >
                                                    🔐 Đăng nhập Claude / Gemini / Codex hoặc nhập API ngay →
                                                </button>
                                            )}
                                        </div>

                                        <div>
                                            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Gợi ý thao tác nhanh</p>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {QUICK_PROMPTS.map((q) => (
                                                    <button
                                                        key={q.label}
                                                        type="button"
                                                        onClick={() => void handleSend(q.prompt)}
                                                        className="text-left p-2.5 rounded-xl border border-border bg-background/60 hover:border-purple-500/50 hover:bg-purple-500/5 text-xs text-foreground/90 transition-colors"
                                                    >
                                                        {q.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    messages.map((m, idx) => (
                                        <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
                                            <div
                                                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                                                    m.role === 'user'
                                                        ? 'bg-blue-600 text-white rounded-br-sm'
                                                        : 'bg-muted/60 border border-border text-foreground rounded-bl-sm'
                                                }`}
                                            >
                                                {m.content}
                                            </div>
                                            {m.role === 'assistant' && (
                                                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                                                    {m.meta && <span>{m.meta}</span>}
                                                    {m.sources && m.sources.length > 0 && (
                                                        <span className="text-blue-400">📚 {m.sources.length} nguồn RAG</span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopy(m.content, idx)}
                                                        className="text-foreground/70 hover:text-foreground underline"
                                                    >
                                                        {copiedIdx === idx ? '✓ Đã copy' : 'Copy'}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                                {sending && (
                                    <div className="text-xs text-purple-300 animate-pulse">✨ AI đang suy nghĩ & tra cứu Kho tri thức...</div>
                                )}
                            </div>

                            {/* Input bar */}
                            <div className="p-3 border-t border-border bg-background/50 space-y-2 flex-shrink-0">
                                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                    <label className="flex items-center gap-1.5 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={useRag}
                                            onChange={(e) => setUseRag(e.target.checked)}
                                            className="accent-purple-500 w-3.5 h-3.5"
                                        />
                                        Tự động tra cứu Kho tri thức & Trí nhớ AI tự học (RAG)
                                    </label>
                                    {messages.length > 0 && (
                                        <button type="button" onClick={() => setMessages([])} className="hover:text-foreground">Xoá hội thoại</button>
                                    )}
                                </div>
                                <div className="flex gap-2">
                                    <textarea
                                        value={input}
                                        onChange={(e) => setInput(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.shiftKey) {
                                                e.preventDefault();
                                                void handleSend();
                                            }
                                        }}
                                        rows={2}
                                        placeholder="Nhập yêu cầu cho AI (Enter để gửi, Shift+Enter xuống dòng)..."
                                        className="flex-1 bg-card border border-input rounded-xl px-3 py-2 text-xs text-foreground resize-none outline-none focus:border-purple-500"
                                    />
                                    <button
                                        type="button"
                                        disabled={sending || !input.trim()}
                                        onClick={() => void handleSend()}
                                        className="px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-40 shrink-0"
                                    >
                                        {sending ? '...' : 'Gửi'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    ) : tab === 'coaching' ? (
                        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <h4 className="font-bold text-foreground text-sm">📈 AI Phân tích Vận hành & Hỗ trợ Nhân sự (7 ngày)</h4>
                                    <p className="text-[11px] text-muted-foreground">
                                        AI đọc dữ liệu tin nhắn, SLA, chiến dịch & trí nhớ đã học để phát hiện điểm nghẽn và huấn luyện đội ngũ.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    disabled={loadingCoaching}
                                    onClick={() => void runStaffCoaching()}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                                >
                                    {loadingCoaching ? '⏳ Đang phân tích...' : '🔄 Phân tích mới'}
                                </button>
                            </div>

                            {loadingCoaching && !coaching ? (
                                <div className="py-12 text-center text-muted-foreground animate-pulse">✨ AI đang tổng hợp dữ liệu vận hành 7 ngày & đưa ra khuyến nghị cho nhân sự...</div>
                            ) : coaching ? (
                                <>
                                    {coaching.metrics && (
                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                            <div className="rounded-xl border border-border bg-background/60 p-2.5">
                                                <p className="text-[10px] text-muted-foreground">Khách nhắn / Trả lời</p>
                                                <p className="text-sm font-bold text-foreground mt-0.5">{coaching.metrics.incoming7d} / {coaching.metrics.outgoing7d}</p>
                                            </div>
                                            <div className="rounded-xl border border-border bg-background/60 p-2.5">
                                                <p className="text-[10px] text-muted-foreground">Khách chờ quá 10p</p>
                                                <p className={`text-sm font-bold mt-0.5 ${coaching.metrics.overdueSlaCount > 0 ? 'text-red-400' : 'text-emerald-400'}`}>{coaching.metrics.overdueSlaCount}</p>
                                            </div>
                                            <div className="rounded-xl border border-border bg-background/60 p-2.5">
                                                <p className="text-[10px] text-muted-foreground">Chiến dịch (OK / Lỗi)</p>
                                                <p className="text-sm font-bold text-foreground mt-0.5">{coaching.metrics.campaignSent7d} / <span className="text-red-400">{coaching.metrics.campaignFailed7d}</span></p>
                                            </div>
                                            <div className="rounded-xl border border-border bg-background/60 p-2.5">
                                                <p className="text-[10px] text-muted-foreground">Tri thức AI đã học</p>
                                                <p className="text-sm font-bold text-purple-400 mt-0.5">{coaching.metrics.learnedMemories}</p>
                                            </div>
                                        </div>
                                    )}

                                    {coaching.summary && (
                                        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-3 text-foreground leading-relaxed">
                                            <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300 mb-1">
                                                Tổng quan {coaching.usedAi ? `(${coaching.assistantName || 'AI'})` : '(Phân tích tự động)'}
                                            </p>
                                            {coaching.summary}
                                        </div>
                                    )}

                                    {coaching.priorityActions?.length > 0 && (
                                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1.5">
                                            <p className="text-[11px] font-bold text-amber-300">🔥 Việc cần làm ngay hôm nay</p>
                                            <ul className="list-disc pl-4 space-y-1 text-foreground/90">
                                                {coaching.priorityActions.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                            </ul>
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {coaching.strengths?.length > 0 && (
                                            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-1">
                                                <p className="text-[11px] font-bold text-emerald-400">✅ Điểm mạnh đội ngũ</p>
                                                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                                    {coaching.strengths.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                        {coaching.bottlenecks?.length > 0 && (
                                            <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-3 space-y-1">
                                                <p className="text-[11px] font-bold text-red-400">⚠️ Điểm nghẽn cần gỡ</p>
                                                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                                    {coaching.bottlenecks.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                    </div>

                                    {coaching.coachingTips?.length > 0 && (
                                        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3 space-y-1.5">
                                            <p className="text-[11px] font-bold text-purple-300">🎓 Gợi ý huấn luyện & tối ưu kịch bản cho nhân sự</p>
                                            <ul className="list-disc pl-4 space-y-1 text-foreground/90">
                                                {coaching.coachingTips.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                            </ul>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <p className="text-muted-foreground text-center py-8">Bấm "🔄 Phân tích mới" để AI tổng hợp dữ liệu vận hành.</p>
                            )}
                        </div>
                    ) : (
                        <div className="flex-1 overflow-y-auto p-4">
                            <AIWebLoginPanel onAssistantSynced={() => { void loadAssistants(); }} />
                        </div>
                    )}
                </div>
            </div>

            {showKbModal && <KnowledgeBaseModal onClose={() => setShowKbModal(false)} />}
        </>
    );
}
