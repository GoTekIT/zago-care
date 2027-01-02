import React, { useCallback, useEffect, useRef, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';
import { useAccountStore } from '@/store/accounts/accountStore';
import AIWebLoginPanel from '@/components/integration/ai/AIWebLoginPanel';
import OperationsSuitePanel from '@/components/operations/OperationsSuitePanel';
import KnowledgeBaseModal from '@/components/chat/composer/KnowledgeBaseModal';
import {
    ActivityIcon,
    AIModelLogo,
    AlertIcon,
    BarChartIcon,
    BookOpenIcon,
    CalendarIcon,
    ChannelPlatformLogo,
    CheckCircleIcon,
    CheckIcon,
    ClockIcon,
    CloseIcon,
    DatabaseIcon,
    EditIcon,
    FlameIcon,
    GraduationCapIcon,
    LightningIcon,
    LockIcon,
    MessageSquareIcon,
    RefreshIcon,
    RepeatIcon,
    SaveIcon,
    SendIcon,
    ShieldIcon,
    SlidersIcon,
    SparklesIcon,
    TrendingUpIcon,
} from '@/components/common/icons';

type ChannelScope = 'all' | 'zalo' | 'facebook' | 'telegram';
const CHANNEL_BADGE_MAP: Record<string, { label: string; tone: string }> = {
    zalo:     { label: 'Zalo',     tone: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
    facebook: { label: 'Facebook', tone: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30' },
    telegram: { label: 'Telegram', tone: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
    system:   { label: 'Hệ thống', tone: 'bg-purple-500/15 text-purple-400 border-purple-500/30' },
};

interface ChatMsg {
    role: 'user' | 'assistant';
    content: string;
    meta?: string;
    sources?: Array<{ id: string; title: string }>;
}

const QUICK_PROMPTS = [
    { id: 'zalo_variants', label: 'Viết 3 mẫu tin Zalo chống spam', prompt: 'Viết 3 biến thể tin nhắn Zalo giới thiệu sản phẩm/dịch vụ tự nhiên, thân thiện, có chèn {name}, tránh bị Zalo đánh spam.' },
    { id: 'followup_1_3_7_30', label: 'Kịch bản Follow-up 1-3-7-30 ngày', prompt: 'Viết chuỗi kịch bản chăm sóc khách hàng tự động theo mốc 1 ngày, 3 ngày, 7 ngày và 30 ngày lịch sự, ưu tiên giá trị chăm sóc và tăng tỷ lệ phản hồi.' },
    { id: 'objection_price', label: 'Xử lý khách từ chối giá cao', prompt: 'Đề xuất 3 cách trả lời khéo léo khi khách hàng chê giá cao trên Zalo, tập trung vào giá trị & ưu đãi.' },
    { id: 'campaign_opt', label: 'Gợi ý tối ưu tỷ lệ gửi chiến dịch', prompt: 'Đề xuất chiến lược chia lịch giãn cách, warm-up nick Zalo và luân phiên nhiều tài khoản để đạt tỷ lệ gửi cao nhất.' },
];

export default function GlobalAICopilotDrawer({ open = true, embedded = true, onClose }: { open?: boolean; embedded?: boolean; onClose?: () => void }) {
    const activeView = useAppStore((s) => s.view);
    const activeAccountId = useAccountStore((s) => s.activeAccountId);
    const [tab, setTab] = useState<'chat' | 'coaching' | 'followups' | 'autoreply_qa' | 'usage' | 'monitor' | 'accounts'>('chat');
    const [assistants, setAssistants] = useState<any[]>([]);
    const [selectedAssistantId, setSelectedAssistantId] = useState<string>('');
    const [channelScope, setChannelScope] = useState<ChannelScope>('all');
    const [messages, setMessages] = useState<ChatMsg[]>([]);
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const [useRag, setUseRag] = useState(true);
    const [showKbModal, setShowKbModal] = useState(false);
    const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
    const [coaching, setCoaching] = useState<any>(null);
    const [loadingCoaching, setLoadingCoaching] = useState(false);
    const [followupItems, setFollowupItems] = useState<any[]>([]);
    const [dncItems, setDncItems] = useState<any[]>([]);
    const [loadingFollowups, setLoadingFollowups] = useState(false);
    const [busyFollowupId, setBusyFollowupId] = useState<number | null>(null);
    const [scanningFollowups, setScanningFollowups] = useState(false);
    const [followupNotice, setFollowupNotice] = useState<string | null>(null);
    const [followupPreviews, setFollowupPreviews] = useState<Record<number, { message: string; contextSnapshot: string; usedAi: boolean }>>({});
    const [learningStats, setLearningStats] = useState<any>(null);
    const [usageDashboard, setUsageDashboard] = useState<any>(null);
    const [usageChannel, setUsageChannel] = useState<'all' | 'zalo' | 'facebook' | 'telegram' | 'system'>('all');
    const [quotaForm, setQuotaForm] = useState({
        hourlyTokenLimit: 0,
        dailyTokenLimit: 0,
        weeklyTokenLimit: 0,
        monthlyTokenLimit: 0,
        dailyRequestLimit: 0,
        perAssistantDailyTokenLimit: 0,
        warnAtPercent: 80,
        blockWhenExceeded: false,
        autoFailoverOnQuota: true,
    });
    const [savingQuota, setSavingQuota] = useState(false);
    const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
    const [failoverBanner, setFailoverBanner] = useState<string | null>(null);
    const [systemSyncing, setSystemSyncing] = useState(false);
    const [activityLogs, setActivityLogs] = useState<any[]>([]);
    const [activityRuntime, setActivityRuntime] = useState<any>(null);
    const [healthReport, setHealthReport] = useState<any>(null);
    const [checkingHealth, setCheckingHealth] = useState(false);
    const [trainingNowMonitor, setTrainingNowMonitor] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);

    const loadActivityMonitor = useCallback(async () => {
        try {
            const res = await ipc.ai?.activityList?.({ limit: 80 });
            if (res?.success) {
                setActivityLogs(res.entries || []);
                if (res.runtime) setActivityRuntime(res.runtime);
            }
        } catch {}
    }, []);

    const loadLearningStats = useCallback(async () => {
        try {
            const res = await ipc.ai?.learningList?.({ limit: 1 });
            if (res?.success && res.stats) setLearningStats(res.stats);
        } catch {}
    }, []);

    const loadUsageDashboard = useCallback(async () => {
        try {
            const res = await ipc.ai?.getUsageDashboard?.({ days: 30, channel: usageChannel });
            if (res?.success) {
                setUsageDashboard(res);
                if (res.quota) {
                    setQuotaForm({
                        hourlyTokenLimit: Number(res.quota.hourlyTokenLimit) || 0,
                        dailyTokenLimit: Number(res.quota.dailyTokenLimit) || 0,
                        weeklyTokenLimit: Number(res.quota.weeklyTokenLimit) || 0,
                        monthlyTokenLimit: Number(res.quota.monthlyTokenLimit) || 0,
                        dailyRequestLimit: Number(res.quota.dailyRequestLimit) || 0,
                        perAssistantDailyTokenLimit: Number(res.quota.perAssistantDailyTokenLimit) || 0,
                        warnAtPercent: Number(res.quota.warnAtPercent) || 80,
                        blockWhenExceeded: Boolean(res.quota.blockWhenExceeded),
                        autoFailoverOnQuota: res.quota.autoFailoverOnQuota !== false,
                    });
                }
            }
        } catch {}
    }, [usageChannel]);

    const loadFollowups = useCallback(async () => {
        if (!ipc.ai?.followupList) return;
        setLoadingFollowups(true);
        try {
            const [res, dncRes] = await Promise.all([
                ipc.ai.followupList({ ownerZaloId: activeAccountId || undefined, limit: 100 }),
                ipc.ai.followupDncList?.({ ownerZaloId: activeAccountId || undefined }).catch(() => null),
            ]);
            if (res?.success) setFollowupItems(res.items || []);
            if (dncRes?.success) setDncItems(dncRes.items || []);
        } finally {
            setLoadingFollowups(false);
        }
    }, [activeAccountId]);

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

    const selectedAssistantIdRef = useRef(selectedAssistantId);
    selectedAssistantIdRef.current = selectedAssistantId;

    const loadAssistants = useCallback(async () => {
        try {
            const res = await ipc.ai?.listAssistants?.();
            if (res?.success && Array.isArray(res.assistants)) {
                const enabled = res.assistants.filter((a: any) => a.enabled && !String(a.platform || '').startsWith('web_'));
                setAssistants(enabled);
                const cur = selectedAssistantIdRef.current;
                if (!cur || !enabled.some((a: any) => a.id === cur)) {
                    const def = enabled.find((a: any) => a.isDefault) || enabled[0];
                    setSelectedAssistantId(def?.id || '');
                }
            }
        } catch {}
    }, []);

    const runHealthCheckAll = useCallback(async (livePing = false) => {
        if (!ipc.ai?.healthCheckAll) return;
        setCheckingHealth(true);
        try {
            const res = await ipc.ai.healthCheckAll({ livePing });
            if (res?.success) setHealthReport(res);
            await loadActivityMonitor();
            await loadAssistants();
        } finally {
            setCheckingHealth(false);
        }
    }, [loadActivityMonitor, loadAssistants]);

    useEffect(() => {
        if (!open && !embedded) return;
        void loadAssistants();
        void loadLearningStats();
        void loadUsageDashboard();
        if (!ipc.on) return;
        const offLearn = ipc.on('ai:learningUpdated', (data: any) => {
            if (data?.stats) setLearningStats(data.stats);
            else void loadLearningStats();
        });
        const offProg = ipc.on('ai:trainingProgress', (data: any) => {
            if (data?.stats) setLearningStats(data.stats);
            else void loadLearningStats();
        });
        const offUsage = ipc.on('ai:usageUpdated', () => {
            void loadUsageDashboard();
        });
        const offFailover = ipc.on('ai:modelFailover', (ev: any) => {
            if (ev?.toName) {
                setFailoverBanner(`Đã tự chuyển AI backup: ${ev.fromName || ev.fromModel} → ${ev.toName} (${ev.toModel || ''})`);
            }
            void loadUsageDashboard();
        });
        const offFollowup = ipc.on('ai:followupUpdated', () => {
            void loadFollowups();
        });
        const offMsg = ipc.on('event:message', () => {
            if (tab === 'followups') void loadFollowups();
        });
        const offActivity = ipc.on('ai:activityLog', (entry: any) => {
            if (entry?.cleared) {
                setActivityLogs([]);
                return;
            }
            if (entry?.id) {
                setActivityLogs((prev) => [entry, ...prev.filter((p) => p.id !== entry.id)].slice(0, 100));
            }
        });
        return () => {
            if (typeof offLearn === 'function') offLearn();
            if (typeof offProg === 'function') offProg();
            if (typeof offUsage === 'function') offUsage();
            if (typeof offFailover === 'function') offFailover();
            if (typeof offFollowup === 'function') offFollowup();
            if (typeof offMsg === 'function') offMsg();
            if (typeof offActivity === 'function') offActivity();
        };
    }, [open, embedded, tab, loadAssistants, loadLearningStats, loadUsageDashboard, loadFollowups]);

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, [messages, sending]);

    if (!embedded && !open) return null;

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
                channel: channelScope,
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
                        meta: `${res.assistantName || 'AI'} · ${res.model || ''}${res.failoverFrom ? ` (Backup tự động từ ${res.failoverFrom})` : ''}`,
                        sources: res.sources || [],
                    },
                ]);
            } else {
                setMessages((prev) => [
                    ...prev,
                    {
                        role: 'assistant',
                        content: res?.error || 'Chưa kết nối được AI. Hãy chuyển sang tab "Đăng nhập AI & Tự học" để đăng nhập Claude / Gemini / Codex hoặc nhập API key.',
                    },
                ]);
            }
        } catch (err: any) {
            setMessages((prev) => [...prev, { role: 'assistant', content: `Lỗi: ${err?.message || String(err)}` }]);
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
            <div className={embedded ? 'h-full w-full flex flex-col bg-background overflow-hidden' : 'fixed inset-0 z-[9980] bg-black/35 flex justify-end'} onClick={embedded ? undefined : onClose}>
                <div
                    className={embedded ? 'flex-1 h-full w-full bg-background flex flex-col overflow-hidden' : 'w-full max-w-[680px] h-full bg-card border-l border-border shadow-2xl flex flex-col overflow-hidden'}
                    onClick={(e) => { if (!embedded) e.stopPropagation(); }}
                >
                    {/* Header */}
                    <div className="px-5 py-3.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-card flex-shrink-0">
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
                                    <SparklesIcon className="h-4 w-4 text-purple-400 shrink-0" />
                                    Zago AI Hub — Tích hợp Toàn hệ thống
                                </h3>
                                {learningStats?.autoLearnEnabled !== false && (
                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-medium text-emerald-400">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                        {(() => {
                                            const progs: any[] = learningStats?.progress || [];
                                            const tot = progs.reduce((s, p) => s + (p.totalThreads || 0), 0);
                                            const scn = progs.reduce((s, p) => s + (p.scannedThreads || 0), 0);
                                            const pct = tot > 0 ? Math.round((scn / tot) * 100) : 0;
                                            return `Đang âm thầm training (${scn}/${tot} hội thoại · ${pct}% · ${learningStats?.totalMemories || 0} kiến thức)`;
                                        })()}
                                    </span>
                                )}
                                {usageDashboard?.today && (
                                    <button
                                        type="button"
                                        onClick={() => setTab('usage')}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/10 border border-blue-500/30 text-[10px] font-medium text-blue-300 hover:bg-blue-500/20"
                                    >
                                        <ActivityIcon className="h-3 w-3" />
                                        Hôm nay: {Number(usageDashboard.today.totalTokens || 0).toLocaleString()} tokens
                                    </button>
                                )}
                            </div>
                            <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                Kết nối API Model hoặc Cookie AI · Tự động âm thầm học từ lịch sử chat & Follow-up 1-3-7-30 ngày (không popup)
                            </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            <button
                                type="button"
                                disabled={systemSyncing}
                                onClick={async () => {
                                    if (!ipc.ai?.systemAutoSetup) return;
                                    setSystemSyncing(true);
                                    try {
                                        const res = await ipc.ai.systemAutoSetup();
                                        setFailoverBanner(res?.message || null);
                                        await Promise.all([loadAssistants(), loadLearningStats(), loadUsageDashboard()]);
                                    } finally { setSystemSyncing(false); }
                                }}
                                title="Đồng bộ Model chính + Model Backup + Học ngầm cho toàn bộ hệ thống (Chat, Follow-up, Chiến dịch, Workflow)"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                            >
                                <LightningIcon className="h-3.5 w-3.5" />
                                {systemSyncing ? 'Đang đồng bộ...' : 'Đồng bộ AI toàn hệ thống'}
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowKbModal(true)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-input bg-muted/50 text-[11px] font-medium hover:bg-muted"
                            >
                                <BookOpenIcon className="h-3.5 w-3.5" />
                                Kho tri thức
                            </button>
                            {!embedded && onClose && (
                                <button
                                    type="button"
                                    onClick={onClose}
                                    className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted hover:text-foreground"
                                >
                                    <CloseIcon className="h-4 w-4" />
                                </button>
                            )}
                        </div>
                    </div>

                    {failoverBanner && (
                        <div className="px-5 py-2 border-b border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-300 flex items-center justify-between gap-2 flex-shrink-0">
                            <span className="inline-flex items-center gap-1.5 font-medium">
                                <RepeatIcon className="h-3.5 w-3.5 shrink-0" />
                                {failoverBanner}
                            </span>
                            <button type="button" onClick={() => setFailoverBanner(null)} className="text-amber-300/70 hover:text-amber-200">
                                <CloseIcon className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    )}

                    {/* Tabs + Active Model selector */}
                    <div className="px-4 py-2 border-b border-border flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
                        <div className="flex flex-wrap items-center gap-1">
                            <button
                                type="button"
                                onClick={() => setTab('chat')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'chat' ? 'bg-purple-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <MessageSquareIcon className="h-3.5 w-3.5" />
                                Trợ lý AI
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('coaching'); if (!coaching) void runStaffCoaching(); }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'coaching' ? 'bg-emerald-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <TrendingUpIcon className="h-3.5 w-3.5" />
                                Phân tích & Huấn luyện
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('followups'); void loadFollowups(); }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'followups' ? 'bg-indigo-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <CalendarIcon className="h-3.5 w-3.5" />
                                Follow-up 1-3-7-30
                            </button>
                            <button
                                type="button"
                                onClick={() => setTab('autoreply_qa')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'autoreply_qa' ? 'bg-violet-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <SparklesIcon className="h-3.5 w-3.5" />
                                Trực ca & Auto QA
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('usage'); void loadUsageDashboard(); }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'usage' ? 'bg-amber-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <ActivityIcon className="h-3.5 w-3.5" />
                                Token & Hạn mức
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTab('monitor'); void loadActivityMonitor(); if (!healthReport) void runHealthCheckAll(false); }}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'monitor' ? 'bg-teal-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <ShieldIcon className="h-3.5 w-3.5" />
                                Tiến trình & Kết nối
                            </button>
                            <button
                                type="button"
                                onClick={() => setTab('accounts')}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                    tab === 'accounts' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                }`}
                            >
                                <LockIcon className="h-3.5 w-3.5" />
                                Tài khoản AI & Tự học
                            </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                            <div className="inline-flex items-center gap-1.5 bg-background border border-input rounded-lg px-2 py-1">
                                <ChannelPlatformLogo channel={channelScope === 'all' ? 'system' : channelScope} className="h-3.5 w-3.5 shrink-0" />
                                <select
                                    value={channelScope}
                                    onChange={(e) => setChannelScope(e.target.value as ChannelScope)}
                                    title="Tách dữ liệu RAG / AI theo từng nền tảng"
                                    className="bg-transparent text-[11px] text-foreground outline-none"
                                >
                                    <option value="all">Kênh: Tất cả</option>
                                    <option value="zalo">Kênh: Zalo riêng</option>
                                    <option value="facebook">Kênh: Facebook riêng</option>
                                    <option value="telegram">Kênh: Telegram riêng</option>
                                </select>
                            </div>
                            {assistants.length > 0 && (() => {
                                const cur = assistants.find((a) => a.id === selectedAssistantId) || assistants[0];
                                return (
                                    <div className="inline-flex items-center gap-1.5 bg-background border border-input rounded-lg px-2 py-1">
                                        <AIModelLogo platform={cur?.platform || cur?.model} className="h-3.5 w-3.5 shrink-0 text-foreground/85" />
                                        <select
                                            value={selectedAssistantId}
                                            onChange={(e) => setSelectedAssistantId(e.target.value)}
                                            title="Chọn model AI đang sử dụng"
                                            className="max-w-[190px] bg-transparent text-[11px] text-foreground outline-none"
                                        >
                                            {assistants.map((a) => (
                                                <option key={a.id} value={a.id}>
                                                    {a.name} ({a.model || a.platform})
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {tab === 'chat' ? (
                        <div className="flex-1 min-h-0 flex flex-col">
                            {/* Messages area */}
                            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
                                {messages.length === 0 ? (
                                    <div className="space-y-4 py-4">
                                        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-4 text-xs space-y-1.5">
                                            <p className="font-semibold text-foreground flex items-center gap-1.5">
                                                {assistants.length > 0 ? (
                                                    <><CheckCircleIcon className="h-3.5 w-3.5 text-emerald-400" /> Sẵn sàng hoạt động với {assistants.length} cấu hình AI (Login / API)</>
                                                ) : (
                                                    <><LightningIcon className="h-3.5 w-3.5 text-amber-400" /> Chưa kết nối tài khoản AI nào</>
                                                )}
                                            </p>
                                            <p className="text-muted-foreground leading-relaxed">
                                                Bạn có thể hỏi bất kỳ nghiệp vụ nào (soạn chiến dịch Zalo, viết kịch bản follow-up 1-3-7-30 ngày, phân tích xử lý từ chối, tạo SOP...) — AI sẽ tự tra cứu Kho tri thức & Trí nhớ tự học của doanh nghiệp.
                                            </p>
                                            {assistants.length === 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setTab('accounts')}
                                                    className="mt-1 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                                                >
                                                    <LockIcon className="h-3.5 w-3.5" />
                                                    Đăng nhập Claude / Gemini / Codex hoặc nhập API ngay
                                                </button>
                                            )}
                                        </div>

                                        <div>
                                            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-2">Gợi ý thao tác nhanh</p>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {QUICK_PROMPTS.map((q) => (
                                                    <button
                                                        key={q.id}
                                                        type="button"
                                                        onClick={() => void handleSend(q.prompt)}
                                                        className="flex items-center gap-2 text-left p-2.5 rounded-xl border border-border bg-background/60 hover:border-purple-500/50 hover:bg-purple-500/5 text-xs text-foreground/90 transition-colors"
                                                    >
                                                        {q.id === 'zalo_variants' && <EditIcon className="h-3.5 w-3.5 text-purple-400 shrink-0" />}
                                                        {q.id === 'followup_1_3_7_30' && <RepeatIcon className="h-3.5 w-3.5 text-blue-400 shrink-0" />}
                                                        {q.id === 'objection_price' && <ShieldIcon className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                                                        {q.id === 'campaign_opt' && <BarChartIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />}
                                                        <span>{q.label}</span>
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
                                                        <span className="inline-flex items-center gap-1 text-blue-400">
                                                            <BookOpenIcon className="h-3 w-3" /> {m.sources.length} nguồn RAG
                                                        </span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopy(m.content, idx)}
                                                        className="inline-flex items-center gap-0.5 text-foreground/70 hover:text-foreground underline"
                                                    >
                                                        {copiedIdx === idx ? <><CheckIcon className="h-3 w-3 text-emerald-400" /> Đã copy</> : 'Copy'}
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                                {sending && (
                                    <div className="inline-flex items-center gap-1.5 text-xs text-purple-300 animate-pulse">
                                        <SparklesIcon className="h-3.5 w-3.5" /> AI đang suy nghĩ & tra cứu Kho tri thức...
                                    </div>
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
                                    <h4 className="font-bold text-foreground text-sm flex items-center gap-1.5">
                                        <TrendingUpIcon className="h-4 w-4 text-emerald-400" />
                                        AI Phân tích Vận hành & Hỗ trợ Nhân sự (7 ngày)
                                    </h4>
                                    <p className="text-[11px] text-muted-foreground">
                                        AI đọc dữ liệu tin nhắn, SLA, chiến dịch & trí nhớ đã học để phát hiện điểm nghẽn và huấn luyện đội ngũ.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    disabled={loadingCoaching}
                                    onClick={() => void runStaffCoaching()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                                >
                                    <RefreshIcon className={`h-3.5 w-3.5 ${loadingCoaching ? 'animate-spin' : ''}`} />
                                    {loadingCoaching ? 'Đang phân tích...' : 'Phân tích mới'}
                                </button>
                            </div>

                            {loadingCoaching && !coaching ? (
                                <div className="py-12 flex items-center justify-center gap-2 text-muted-foreground animate-pulse">
                                    <SparklesIcon className="h-4 w-4 text-purple-400" />
                                    AI đang tổng hợp dữ liệu vận hành 7 ngày & đưa ra khuyến nghị cho nhân sự...
                                </div>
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
                                            <p className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                                                <FlameIcon className="h-3.5 w-3.5" /> Việc cần làm ngay hôm nay
                                            </p>
                                            <ul className="list-disc pl-4 space-y-1 text-foreground/90">
                                                {coaching.priorityActions.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                            </ul>
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        {coaching.strengths?.length > 0 && (
                                            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3 space-y-1">
                                                <p className="text-[11px] font-bold text-emerald-400 flex items-center gap-1.5">
                                                    <CheckCircleIcon className="h-3.5 w-3.5" /> Điểm mạnh đội ngũ
                                                </p>
                                                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                                    {coaching.strengths.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                        {coaching.bottlenecks?.length > 0 && (
                                            <div className="rounded-xl border border-red-500/25 bg-red-500/5 p-3 space-y-1">
                                                <p className="text-[11px] font-bold text-red-400 flex items-center gap-1.5">
                                                    <AlertIcon className="h-3.5 w-3.5" /> Điểm nghẽn cần gỡ
                                                </p>
                                                <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                                                    {coaching.bottlenecks.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                                </ul>
                                            </div>
                                        )}
                                    </div>

                                    {coaching.coachingTips?.length > 0 && (
                                        <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-3 space-y-1.5">
                                            <p className="text-[11px] font-bold text-purple-300 flex items-center gap-1.5">
                                                <GraduationCapIcon className="h-3.5 w-3.5" /> Gợi ý huấn luyện & tối ưu kịch bản cho nhân sự
                                            </p>
                                            <ul className="list-disc pl-4 space-y-1 text-foreground/90">
                                                {coaching.coachingTips.map((it: string, i: number) => <li key={i}>{it}</li>)}
                                            </ul>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <p className="text-muted-foreground text-center py-8">Bấm "Phân tích mới" để AI tổng hợp dữ liệu vận hành.</p>
                            )}
                        </div>
                    ) : tab === 'followups' ? (
                        <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <div>
                                    <h4 className="font-bold text-foreground text-sm flex items-center gap-1.5">
                                        <CalendarIcon className="h-4 w-4 text-indigo-400" />
                                        Tiến trình AI Follow-up Chăm sóc Khách hàng (1 · 3 · 7 · 30 ngày)
                                    </h4>
                                    <p className="text-[11px] text-muted-foreground">
                                        AI tự đọc lịch sử chat, nhãn CRM & Kho tri thức trước khi gửi từng mốc để chăm sóc tự nhiên, tự dừng nếu khách đã trả lời hoặc từ chối.
                                    </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                        type="button"
                                        disabled={scanningFollowups}
                                        onClick={async () => {
                                            setScanningFollowups(true);
                                            setFollowupNotice(null);
                                            try {
                                                const res = await ipc.ai?.followupScanEnroll?.({ ownerZaloId: activeAccountId || undefined, limit: 20 });
                                                if (res?.success) {
                                                    setFollowupNotice(
                                                        res.enrolled > 0
                                                            ? `Đã quét ${res.scanned} hội thoại 1-1 và tạo lịch AI Follow-up cho ${res.enrolled} khách hàng.`
                                                            : `Đã quét ${res.scanned} hội thoại — chưa có khách mới đủ điều kiện hẹn lịch.`
                                                    );
                                                    await loadFollowups();
                                                } else {
                                                    setFollowupNotice(res?.error || 'Không quét được hội thoại.');
                                                }
                                            } catch (err: any) {
                                                setFollowupNotice(err?.message || 'Lỗi quét hội thoại');
                                            } finally {
                                                setScanningFollowups(false);
                                            }
                                        }}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50"
                                    >
                                        <SparklesIcon className={`h-3.5 w-3.5 ${scanningFollowups ? 'animate-spin' : ''}`} />
                                        {scanningFollowups ? 'Đang quét...' : 'Quét hội thoại & Tạo lịch AI'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={loadingFollowups}
                                        onClick={() => void loadFollowups()}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-muted/50 hover:bg-muted text-xs font-medium"
                                    >
                                        <RefreshIcon className={`h-3.5 w-3.5 ${loadingFollowups ? 'animate-spin' : ''}`} />
                                        Làm mới
                                    </button>
                                </div>
                            </div>

                            {followupNotice && (
                                <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-[11px] text-indigo-300 flex items-center justify-between gap-2">
                                    <span>{followupNotice}</span>
                                    <button type="button" onClick={() => setFollowupNotice(null)} className="text-indigo-200 hover:text-white text-[10px]">Đóng</button>
                                </div>
                            )}

                            {loadingFollowups && followupItems.length === 0 ? (
                                <p className="text-center text-muted-foreground py-10 animate-pulse">Đang tải danh sách lịch Follow-up...</p>
                            ) : followupItems.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-1.5 text-muted-foreground">
                                    <CalendarIcon className="h-7 w-7 mx-auto opacity-40" />
                                    <p className="font-medium text-foreground/80">Chưa có lịch AI Follow-up 1-3-7-30 ngày nào</p>
                                    <p className="text-[11px]">
                                        Bạn có thể bật ngay trong khung Chat (nút <strong>Follow-up 1-3-7-30</strong> trên thanh AI Ngữ cảnh) hoặc bật khi tạo Chiến dịch CRM.
                                    </p>
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    {followupItems.map((it) => (
                                        <div key={it.id} className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-1.5 min-w-0">
                                                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-semibold text-[10px]">
                                                        Ngày {it.step_day}
                                                    </span>
                                                    <span className="font-semibold text-foreground truncate max-w-[180px]">
                                                        {it.display_name || it.contact_id}
                                                    </span>
                                                    <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
                                                        <ClockIcon className="h-3 w-3" />
                                                        {(() => {
                                                            const d = it.scheduled_at ? new Date(it.scheduled_at) : null;
                                                            return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
                                                        })()}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                                        it.status === 'sent' ? 'bg-emerald-500/15 text-emerald-400'
                                                            : it.status === 'pending' ? 'bg-blue-500/15 text-blue-300'
                                                                : it.status === 'skipped_replied' ? 'bg-amber-500/15 text-amber-300'
                                                                    : 'bg-muted text-muted-foreground'
                                                    }`}>
                                                        {it.status === 'sent' ? 'Đã gửi' : it.status === 'pending' ? 'Đang hẹn' : it.status === 'skipped_replied' ? 'Khách đã trả lời' : it.status === 'cancelled' ? 'Đã huỷ' : 'Lỗi'}
                                                    </span>
                                                    {it.status === 'pending' && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={busyFollowupId !== null}
                                                                onClick={async () => {
                                                                    setBusyFollowupId(it.id);
                                                                    try {
                                                                        const prev = await ipc.ai?.followupPreview?.({
                                                                            ownerZaloId: it.owner_zalo_id,
                                                                            contactId: String(it.contact_id),
                                                                            displayName: it.display_name,
                                                                            stepDay: Number(it.step_day) || 1,
                                                                            careGoal: it.care_goal || 'customer_care',
                                                                            templateMessage: it.template_message,
                                                                            useAiContext: true,
                                                                        });
                                                                        if (prev?.success) {
                                                                            setFollowupPreviews((cur) => ({
                                                                                ...cur,
                                                                                [it.id]: {
                                                                                    message: prev.shouldCancelOptOut ? '[Khách từ chối nhận tin — nên huỷ]' : prev.message,
                                                                                    contextSnapshot: prev.contextSnapshot,
                                                                                    usedAi: prev.usedAi,
                                                                                },
                                                                            }));
                                                                        }
                                                                    } finally { setBusyFollowupId(null); }
                                                                }}
                                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300 hover:bg-purple-500/25 text-[10px] font-semibold disabled:opacity-40"
                                                            >
                                                                <SparklesIcon className="h-3 w-3" /> Xem trước AI soạn
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busyFollowupId !== null}
                                                                onClick={async () => {
                                                                    setBusyFollowupId(it.id);
                                                                    try {
                                                                        await ipc.ai?.followupSendNow?.({ id: it.id });
                                                                        await loadFollowups();
                                                                    } finally { setBusyFollowupId(null); }
                                                                }}
                                                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 text-[10px] font-semibold disabled:opacity-40"
                                                            >
                                                                <SendIcon className="h-3 w-3" /> Gửi ngay
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busyFollowupId !== null}
                                                                onClick={async () => {
                                                                    setBusyFollowupId(it.id);
                                                                    try {
                                                                        await ipc.ai?.followupCancelStep?.({ id: it.id });
                                                                        await loadFollowups();
                                                                    } finally { setBusyFollowupId(null); }
                                                                }}
                                                                className="px-2 py-0.5 rounded-md border border-border text-muted-foreground hover:text-red-400 text-[10px] disabled:opacity-40"
                                                            >
                                                                Huỷ
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                            {followupPreviews[it.id] ? (
                                                <div className="rounded-lg border border-purple-500/30 bg-purple-500/10 p-2 space-y-1">
                                                    <p className="text-[11px] text-foreground whitespace-pre-wrap">{followupPreviews[it.id].message}</p>
                                                    <p className="text-[10px] text-purple-300/90">
                                                        {followupPreviews[it.id].usedAi ? 'AI đã soạn từ lịch sử tin nhắn' : 'Mẫu gợi ý'} · {followupPreviews[it.id].contextSnapshot}
                                                    </p>
                                                </div>
                                            ) : (
                                                <p className="text-[11px] text-muted-foreground line-clamp-2">
                                                    {String(it.generated_message || it.template_message || it.step_label || '')
                                                        .replace(/\{name\}|\{ten\}|\{\{name\}\}/gi, it.display_name || 'bạn')}
                                                </p>
                                            )}
                                            {it.context_snapshot && (
                                                <p className="text-[10px] text-purple-300/80">{it.context_snapshot}</p>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}

                            <details className="rounded-xl border border-border bg-background/40 p-3 mt-2">
                                <summary className="cursor-pointer font-semibold text-foreground/90 text-[11px] flex items-center justify-between">
                                    <span>Danh sách khách từ chối nhận tin / DNC ({dncItems.length})</span>
                                    <span className="text-[10px] text-muted-foreground font-normal">Tự chặn gửi Follow-up lặp lại</span>
                                </summary>
                                <div className="mt-2 space-y-1.5 max-h-48 overflow-y-auto">
                                    {dncItems.length === 0 ? (
                                        <p className="text-[11px] text-muted-foreground py-2">Chưa có khách nào trong danh sách từ chối nhận tin.</p>
                                    ) : (
                                        dncItems.map((d: any) => (
                                            <div key={`${d.owner_zalo_id}:${d.contact_id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1.5 text-[11px]">
                                                <div className="min-w-0">
                                                    <span className="font-mono font-semibold text-foreground">{d.phone || d.contact_id}</span>
                                                    {d.reason && <span className="text-muted-foreground"> · {d.reason}</span>}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        if (!ipc.ai?.followupDncRemove) return;
                                                        await ipc.ai.followupDncRemove({ ownerZaloId: d.owner_zalo_id, contactId: String(d.contact_id) });
                                                        await loadFollowups();
                                                    }}
                                                    className="px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-emerald-400 shrink-0"
                                                >
                                                    Bỏ chặn
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </details>
                        </div>
                    ) : tab === 'usage' ? (
                        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h4 className="font-bold text-foreground text-sm flex items-center gap-1.5">
                                        <ActivityIcon className="h-4 w-4 text-amber-400" />
                                        Số Token tiêu thụ & Hạn mức Usage
                                    </h4>
                                    <p className="text-[11px] text-muted-foreground">
                                        Theo dõi realtime lượng token Prompt / Completion theo từng nền tảng (Zalo, Facebook, Telegram), trợ lý và cấu hình ngưỡng chặn tự động.
                                    </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <select
                                        value={usageChannel}
                                        onChange={(e) => setUsageChannel(e.target.value as any)}
                                        className="bg-background border border-input rounded-lg px-2 py-1.5 text-[11px] text-foreground outline-none"
                                    >
                                        <option value="all">Tất cả nền tảng</option>
                                        <option value="zalo">Zalo riêng</option>
                                        <option value="facebook">Facebook riêng</option>
                                        <option value="telegram">Telegram riêng</option>
                                        <option value="system">Hệ thống (AI Hub)</option>
                                    </select>
                                    <button
                                        type="button"
                                        onClick={() => void loadUsageDashboard()}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-muted/50 hover:bg-muted text-xs font-medium shrink-0"
                                    >
                                        <RefreshIcon className="h-3.5 w-3.5" />
                                        Làm mới
                                    </button>
                                </div>
                            </div>

                            {(usageDashboard?.today?.totalTokens || 0) === 0 && (
                                <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] text-foreground/90 leading-relaxed">
                                        <strong>Chưa ghi nhận token hôm nay:</strong> Nếu bạn chỉ đang dùng tài khoản Web (ChatGPT/Claude Web) và gặp chặn Cloudflare, yêu cầu sẽ chưa chạy nên token hiển thị 0. Hãy bật <strong>Codex / Claude / Gemini CLI (nhập mã thiết bị, không Cloudflare)</strong> hoặc dán <strong>API Key</strong> để AI chạy ổn định và đồng bộ token realtime.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => setTab('accounts')}
                                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold shrink-0"
                                    >
                                        Kết nối CLI / API Key ngay
                                    </button>
                                </div>
                            )}

                            {(() => {
                                const hour = usageDashboard?.hour || { totalTokens: 0, promptTokens: 0, completionTokens: 0, requests: 0, resetAt: 0 };
                                const today = usageDashboard?.today || { totalTokens: 0, promptTokens: 0, completionTokens: 0, requests: 0, resetAt: 0 };
                                const week = usageDashboard?.week || { totalTokens: 0, promptTokens: 0, completionTokens: 0, requests: 0, resetAt: 0 };
                                const month = usageDashboard?.month || { totalTokens: 0, promptTokens: 0, completionTokens: 0, requests: 0, resetAt: 0 };
                                const q = usageDashboard?.quota || quotaForm;
                                const rem = usageDashboard?.remaining;
                                const hourPct = q.hourlyTokenLimit > 0 ? Math.min(100, Math.round((hour.totalTokens / q.hourlyTokenLimit) * 100)) : 0;
                                const dayPct = q.dailyTokenLimit > 0 ? Math.min(100, Math.round((today.totalTokens / q.dailyTokenLimit) * 100)) : 0;
                                const weekPct = q.weeklyTokenLimit > 0 ? Math.min(100, Math.round((week.totalTokens / q.weeklyTokenLimit) * 100)) : 0;
                                const monthPct = q.monthlyTokenLimit > 0 ? Math.min(100, Math.round((month.totalTokens / q.monthlyTokenLimit) * 100)) : 0;
                                const reqPct = q.dailyRequestLimit > 0 ? Math.min(100, Math.round((today.requests / q.dailyRequestLimit) * 100)) : 0;
                                const hourRem = rem?.hourly?.remaining ?? (q.hourlyTokenLimit > 0 ? Math.max(0, q.hourlyTokenLimit - hour.totalTokens) : null);
                                const dayRem = rem?.daily?.remaining ?? (q.dailyTokenLimit > 0 ? Math.max(0, q.dailyTokenLimit - today.totalTokens) : null);
                                const weekRem = rem?.weekly?.remaining ?? (q.weeklyTokenLimit > 0 ? Math.max(0, q.weeklyTokenLimit - week.totalTokens) : null);
                                const monthRem = rem?.monthly?.remaining ?? (q.monthlyTokenLimit > 0 ? Math.max(0, q.monthlyTokenLimit - month.totalTokens) : null);
                                const barColor = (pct: number) => pct >= 100 ? 'bg-red-500' : pct >= (q.warnAtPercent || 80) ? 'bg-amber-500' : 'bg-emerald-500';
                                const fmtReset = (ts?: number) => {
                                    if (!ts) return '';
                                    const d = new Date(ts);
                                    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
                                };
                                const maxPct = Math.max(hourPct, dayPct, weekPct, monthPct, reqPct);
                                return (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                                        {/* Quota 1 Giờ */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <div className="flex items-center justify-between gap-1">
                                                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Quota Theo Giờ (1H)</p>
                                                {hour.resetAt > 0 && <span className="text-[9px] text-muted-foreground">Reset: {fmtReset(hour.resetAt)}</span>}
                                            </div>
                                            <p className="text-base font-bold text-foreground">{Number(hour.totalTokens).toLocaleString()} <span className="text-[10px] font-normal text-muted-foreground">tokens đã dùng</span></p>
                                            <p className="text-[10px] font-medium text-emerald-400">
                                                {hourRem !== null ? `Còn lại: ${Number(hourRem).toLocaleString()} / ${Number(q.hourlyTokenLimit).toLocaleString()} tokens` : `Không giới hạn/giờ · ${hour.requests} lượt gọi`}
                                            </p>
                                            {q.hourlyTokenLimit > 0 && (
                                                <div className="space-y-0.5 pt-0.5">
                                                    <div className="flex justify-between text-[10px]">
                                                        <span>Đã dùng</span>
                                                        <span className="font-semibold">{hourPct}%</span>
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                        <div className={`h-full rounded-full ${barColor(hourPct)}`} style={{ width: `${hourPct}%` }} />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Quota Hôm nay (24h) */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <div className="flex items-center justify-between gap-1">
                                                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Quota Hôm Nay (24H)</p>
                                                <span className="text-[9px] text-muted-foreground">{today.requests} lượt</span>
                                            </div>
                                            <p className="text-base font-bold text-foreground">{Number(today.totalTokens).toLocaleString()} <span className="text-[10px] font-normal text-muted-foreground">tokens</span></p>
                                            <p className="text-[10px] font-medium text-emerald-400">
                                                {dayRem !== null ? `Còn lại: ${Number(dayRem).toLocaleString()} / ${Number(q.dailyTokenLimit).toLocaleString()} tokens` : `In: ${Number(today.promptTokens).toLocaleString()} · Out: ${Number(today.completionTokens).toLocaleString()}`}
                                            </p>
                                            {q.dailyTokenLimit > 0 && (
                                                <div className="space-y-0.5 pt-0.5">
                                                    <div className="flex justify-between text-[10px]">
                                                        <span>Hạn mức ngày</span>
                                                        <span className="font-semibold">{dayPct}%</span>
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                        <div className={`h-full rounded-full ${barColor(dayPct)}`} style={{ width: `${dayPct}%` }} />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Quota Tuần (7 ngày) */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <div className="flex items-center justify-between gap-1">
                                                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Quota Tuần Này (7 Ngày)</p>
                                                {week.resetAt > 0 && <span className="text-[9px] text-muted-foreground">Reset: {fmtReset(week.resetAt)}</span>}
                                            </div>
                                            <p className="text-base font-bold text-foreground">{Number(week.totalTokens).toLocaleString()} <span className="text-[10px] font-normal text-muted-foreground">tokens</span></p>
                                            <p className="text-[10px] font-medium text-emerald-400">
                                                {weekRem !== null ? `Còn lại: ${Number(weekRem).toLocaleString()} / ${Number(q.weeklyTokenLimit).toLocaleString()} tokens` : `Không giới hạn/tuần · ${week.requests} lượt gọi`}
                                            </p>
                                            {q.weeklyTokenLimit > 0 && (
                                                <div className="space-y-0.5 pt-0.5">
                                                    <div className="flex justify-between text-[10px]">
                                                        <span>Hạn mức tuần</span>
                                                        <span className="font-semibold">{weekPct}%</span>
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                        <div className={`h-full rounded-full ${barColor(weekPct)}`} style={{ width: `${weekPct}%` }} />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Quota Tháng */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <p className="text-[10px] text-muted-foreground uppercase font-semibold">Quota Tháng Này</p>
                                            <p className="text-base font-bold text-foreground">{Number(month.totalTokens).toLocaleString()} <span className="text-[10px] font-normal text-muted-foreground">tokens</span></p>
                                            <p className="text-[10px] font-medium text-emerald-400">
                                                {monthRem !== null ? `Còn lại: ${Number(monthRem).toLocaleString()} / ${Number(q.monthlyTokenLimit).toLocaleString()} tokens` : `In: ${Number(month.promptTokens).toLocaleString()} · Out: ${Number(month.completionTokens).toLocaleString()}`}
                                            </p>
                                            {q.monthlyTokenLimit > 0 && (
                                                <div className="space-y-0.5 pt-0.5">
                                                    <div className="flex justify-between text-[10px]">
                                                        <span>Hạn mức tháng</span>
                                                        <span className="font-semibold">{monthPct}%</span>
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                        <div className={`h-full rounded-full ${barColor(monthPct)}`} style={{ width: `${monthPct}%` }} />
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        {/* Lượt gọi AI */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <p className="text-[10px] text-muted-foreground uppercase font-semibold">Lượt gọi AI</p>
                                            <p className="text-base font-bold text-foreground">{today.requests} hôm nay · {week.requests} tuần · {month.requests} tháng</p>
                                            {q.dailyRequestLimit > 0 ? (
                                                <div className="space-y-0.5 pt-0.5">
                                                    <div className="flex justify-between text-[10px]">
                                                        <span>Còn lại: {Math.max(0, q.dailyRequestLimit - today.requests)}/{q.dailyRequestLimit} lượt/ngày</span>
                                                        <span className="font-semibold">{reqPct}%</span>
                                                    </div>
                                                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                                                        <div className={`h-full rounded-full ${barColor(reqPct)}`} style={{ width: `${reqPct}%` }} />
                                                    </div>
                                                </div>
                                            ) : (
                                                <p className="text-[10px] text-muted-foreground">Chưa đặt giới hạn lượt gọi/ngày</p>
                                            )}
                                        </div>

                                        {/* Chính sách Hạn mức */}
                                        <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1.5">
                                            <p className="text-[10px] text-muted-foreground uppercase font-semibold">Trạng thái Quota & Failover</p>
                                            <p className={`text-sm font-bold flex items-center gap-1.5 ${
                                                maxPct >= 100 ? 'text-red-400'
                                                    : maxPct >= (q.warnAtPercent || 80) ? 'text-amber-400'
                                                        : 'text-emerald-400'
                                            }`}>
                                                <ShieldIcon className="h-4 w-4" />
                                                {maxPct >= 100 ? 'Đã chạm hạn mức' : maxPct >= (q.warnAtPercent || 80) ? 'Gần chạm ngưỡng' : 'Trong ngưỡng an toàn'}
                                            </p>
                                            <p className="text-[10px] text-muted-foreground">
                                                {q.autoFailoverOnQuota ? 'Tự đổi Model Backup khi hết hạn mức' : 'Chưa bật tự đổi Backup'}
                                            </p>
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Usage isolated by Channel */}
                            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2.5">
                                <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                                    <DatabaseIcon className="h-3.5 w-3.5 text-blue-400" />
                                    Tiêu thụ Token tách biệt theo Nền tảng (30 ngày)
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
                                    {(['zalo', 'facebook', 'telegram', 'system'] as const).map((chKey) => {
                                        const row = (usageDashboard?.byChannel || []).find((r: any) => r.channel === chKey);
                                        const badge = CHANNEL_BADGE_MAP[chKey];
                                        return (
                                            <div key={chKey} className="rounded-lg border border-border/80 bg-card/60 p-2.5 space-y-1">
                                                <div className="flex items-center gap-1.5">
                                                    <ChannelPlatformLogo channel={chKey} className="h-4 w-4 shrink-0" />
                                                    <span className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-full border ${badge.tone}`}>
                                                        {badge.label}
                                                    </span>
                                                </div>
                                                <p className="text-sm font-bold text-foreground pt-0.5">
                                                    {Number(row?.total_tokens || 0).toLocaleString()} <span className="text-[10px] font-normal text-muted-foreground">tokens</span>
                                                </p>
                                                <p className="text-[10px] text-muted-foreground">
                                                    {Number(row?.request_count || 0)} lượt gọi · In {Number(row?.total_prompt_tokens || 0).toLocaleString()} / Out {Number(row?.total_completion_tokens || 0).toLocaleString()}
                                                </p>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Quota Configuration Form */}
                            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                                        <SlidersIcon className="h-3.5 w-3.5" />
                                        Cấu hình Hạn mức Usage & Cảnh báo
                                    </p>
                                    {quotaNotice && <span className="text-[11px] text-emerald-400 font-medium">{quotaNotice}</span>}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Giới hạn Token / giờ (1H · 0 = không giới hạn)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={1000}
                                            value={quotaForm.hourlyTokenLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, hourlyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Giới hạn Token / ngày (24H)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={1000}
                                            value={quotaForm.dailyTokenLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, dailyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Giới hạn Token / tuần (7 ngày)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={5000}
                                            value={quotaForm.weeklyTokenLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, weeklyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Giới hạn Token / tháng</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={10000}
                                            value={quotaForm.monthlyTokenLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, monthlyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Giới hạn lượt gọi / ngày</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={10}
                                            value={quotaForm.dailyRequestLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, dailyRequestLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Token/ngày mỗi Model (tự đổi Backup)</label>
                                        <input
                                            type="number"
                                            min={0}
                                            step={1000}
                                            value={quotaForm.perAssistantDailyTokenLimit}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, perAssistantDailyTokenLimit: Math.max(0, Number(e.target.value) || 0) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">Ngưỡng cảnh báo (%)</label>
                                        <input
                                            type="number"
                                            min={10}
                                            max={99}
                                            value={quotaForm.warnAtPercent}
                                            onChange={(e) => setQuotaForm((p) => ({ ...p, warnAtPercent: Math.min(99, Math.max(10, Number(e.target.value) || 80)) }))}
                                            className="w-full bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                                        />
                                    </div>
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                    <div className="flex flex-wrap items-center gap-4">
                                        <label className="flex items-center gap-2 text-[11px] text-emerald-300 font-medium cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={quotaForm.autoFailoverOnQuota}
                                                onChange={(e) => setQuotaForm((p) => ({ ...p, autoFailoverOnQuota: e.target.checked }))}
                                                className="accent-emerald-500 w-4 h-4"
                                            />
                                            Tự động đổi sang Model AI Backup khác khi hết token / quá tải (429/402)
                                        </label>
                                        <label className="flex items-center gap-2 text-[11px] text-foreground cursor-pointer select-none">
                                            <input
                                                type="checkbox"
                                                checked={quotaForm.blockWhenExceeded}
                                                onChange={(e) => setQuotaForm((p) => ({ ...p, blockWhenExceeded: e.target.checked }))}
                                                className="accent-amber-500 w-4 h-4"
                                            />
                                            Dừng gọi khi vượt tổng hạn mức toàn hệ thống
                                        </label>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={savingQuota}
                                        onClick={async () => {
                                            setSavingQuota(true);
                                            try {
                                                const res = await ipc.ai?.saveUsageQuota?.(quotaForm);
                                                if (res?.success) {
                                                    setQuotaNotice('Đã lưu cấu hình hạn mức & Backup');
                                                    setTimeout(() => setQuotaNotice(null), 3500);
                                                    await loadUsageDashboard();
                                                }
                                            } finally { setSavingQuota(false); }
                                        }}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                        <SaveIcon className="h-3.5 w-3.5" />
                                        {savingQuota ? 'Đang lưu...' : 'Lưu hạn mức'}
                                    </button>
                                </div>
                            </div>

                            {/* Automatic Backup Failover Chain Status */}
                            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
                                        <RepeatIcon className="h-3.5 w-3.5" />
                                        Chuỗi Model Backup & Chuyển đổi tự động ({usageDashboard?.failover?.assistants?.length || 0} model sẵn sàng)
                                    </p>
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            await ipc.ai?.clearUsageCooldown?.();
                                            await loadUsageDashboard();
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-emerald-500/30 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/15"
                                    >
                                        <RefreshIcon className="h-3 w-3" />
                                        Mở lại tất cả model
                                    </button>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                    {(usageDashboard?.failover?.assistants || []).map((a: any, idx: number) => (
                                        <div key={a.id} className={`rounded-lg border p-2.5 space-y-1 ${a.inCooldown ? 'border-amber-500/40 bg-amber-500/10' : 'border-border bg-card/70'}`}>
                                            <div className="flex items-center justify-between gap-1.5">
                                                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-muted text-foreground">
                                                    <AIModelLogo platform={a.platform || a.model} className="h-3.5 w-3.5" />
                                                    {a.isDefault ? 'Chính' : `Backup #${idx}`}
                                                </span>
                                                <span className={`text-[10px] font-semibold ${a.inCooldown ? 'text-amber-400' : 'text-emerald-400'}`}>
                                                    {a.inCooldown ? 'Tạm nghỉ (Hết quota)' : 'Sẵn sàng'}
                                                </span>
                                            </div>
                                            <p className="text-xs font-semibold text-foreground truncate">{a.name}</p>
                                            <p className="text-[10px] text-muted-foreground truncate">
                                                {a.model || a.platform} · Hôm nay: {Number(a.todayTokens || 0).toLocaleString()} tok
                                            </p>
                                            {a.inCooldown && a.cooldownReason && (
                                                <p className="text-[10px] text-amber-300 truncate" title={a.cooldownReason}>{a.cooldownReason}</p>
                                            )}
                                        </div>
                                    ))}
                                </div>
                                {(usageDashboard?.failover?.recentFailovers || []).length > 0 && (
                                    <div className="pt-1 border-t border-border/50 space-y-1">
                                        <p className="text-[10px] font-semibold text-muted-foreground">Lịch sử tự đổi sang Backup gần đây:</p>
                                        {(usageDashboard.failover.recentFailovers || []).slice(0, 5).map((f: any, idx: number) => (
                                            <p key={idx} className="text-[10px] text-foreground/85">
                                                <span className="text-amber-400">{f.fromName}</span> → <span className="text-emerald-400 font-semibold">{f.toName}</span> ({f.reason})
                                            </p>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Breakdown by Assistant & Feature */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2">
                                    <p className="text-[11px] font-bold text-foreground">Theo Trợ lý / Model AI</p>
                                    {(usageDashboard?.byAssistant || []).length === 0 ? (
                                        <p className="text-[11px] text-muted-foreground py-3 text-center">Chưa có dữ liệu gọi AI trong 30 ngày qua.</p>
                                    ) : (
                                        <div className="space-y-1.5 max-h-44 overflow-y-auto">
                                            {(usageDashboard?.byAssistant || []).map((a: any, idx: number) => (
                                                <div key={idx} className="flex items-center justify-between gap-2 text-[11px] border-b border-border/40 pb-1 last:border-0">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <AIModelLogo platform={a.platform || a.model} className="h-4 w-4 shrink-0 text-foreground/80" />
                                                        <div className="min-w-0">
                                                            <p className="font-medium text-foreground truncate">{a.assistant_name || a.platform}</p>
                                                            <p className="text-[10px] text-muted-foreground truncate">{a.model} · {a.request_count} lượt</p>
                                                        </div>
                                                    </div>
                                                    <span className="font-bold text-foreground shrink-0">{Number(a.total_tokens || 0).toLocaleString()}</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2">
                                    <p className="text-[11px] font-bold text-foreground">Theo Tính năng sử dụng</p>
                                    {(usageDashboard?.byFeature || []).length === 0 ? (
                                        <p className="text-[11px] text-muted-foreground py-3 text-center">Chưa có thống kê theo tính năng.</p>
                                    ) : (
                                        <div className="space-y-1.5 max-h-44 overflow-y-auto">
                                            {(usageDashboard?.byFeature || []).map((f: any, idx: number) => (
                                                <div key={idx} className="flex items-center justify-between gap-2 text-[11px] border-b border-border/40 pb-1 last:border-0">
                                                    <span className="text-foreground capitalize">{f.feature} ({f.request_count} lượt)</span>
                                                    <span className="font-bold text-foreground">{Number(f.total_tokens || 0).toLocaleString()} tokens</span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Recent Logs */}
                            <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2">
                                <p className="text-[11px] font-bold text-foreground">Nhật ký tiêu thụ gần đây</p>
                                {(usageDashboard?.recentLogs || []).length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground py-3 text-center">Chưa ghi nhận lượt gọi AI nào.</p>
                                ) : (
                                    <div className="max-h-48 overflow-y-auto divide-y divide-border/40">
                                        {(usageDashboard?.recentLogs || []).map((log: any) => {
                                            const badge = CHANNEL_BADGE_MAP[log.channel] || CHANNEL_BADGE_MAP.system;
                                            return (
                                                <div key={log.id} className="py-1.5 flex items-center justify-between gap-2 text-[11px]">
                                                    <div className="flex items-center gap-1.5 min-w-0">
                                                        <ChannelPlatformLogo channel={log.channel} className="h-3.5 w-3.5 shrink-0" />
                                                        <AIModelLogo platform={log.platform || log.model} className="h-3.5 w-3.5 shrink-0 text-foreground/80" />
                                                        <span className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold shrink-0 ${badge.tone}`}>
                                                            {badge.label}
                                                        </span>
                                                        <span className="font-medium text-foreground truncate">{log.assistant_name || log.model}</span>
                                                        <span className="text-[10px] text-muted-foreground shrink-0">· {log.feature}</span>
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0 text-[10px] text-muted-foreground">
                                                        <span className="font-semibold text-foreground">{Number(log.total_tokens || 0).toLocaleString()} tok</span>
                                                        <span>{(() => {
                                                            const d = log.created_at ? new Date(log.created_at) : null;
                                                            return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '';
                                                        })()}</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : tab === 'monitor' ? (
                        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
                            {/* Runtime Status Cards */}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h4 className="font-bold text-foreground text-sm flex items-center gap-1.5">
                                        <ShieldIcon className="h-4 w-4 text-teal-500" />
                                        Giám sát Tiến trình AI & Kiểm tra Kết nối Model (Realtime)
                                    </h4>
                                    <p className="text-[11px] text-muted-foreground">
                                        Theo dõi trực tiếp mọi luồng AI đang chạy (gọi model, chuyển backup, tự học tin nhắn, Follow-up) và kiểm tra sống toàn bộ kết nối AI.
                                    </p>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        disabled={trainingNowMonitor}
                                        onClick={async () => {
                                            setTrainingNowMonitor(true);
                                            try {
                                                await ipc.ai?.learningTrainNow?.({ channel: channelScope });
                                                await loadLearningStats();
                                                await loadActivityMonitor();
                                            } finally { setTrainingNowMonitor(false); }
                                        }}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20 text-[11px] font-semibold disabled:opacity-50"
                                    >
                                        <RefreshIcon className={`h-3.5 w-3.5 ${trainingNowMonitor ? 'animate-spin' : ''}`} />
                                        {trainingNowMonitor ? 'Đang học...' : 'Học tin nhắn ngay'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={checkingHealth}
                                        onClick={() => void runHealthCheckAll(true)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                    >
                                        <LightningIcon className={`h-3.5 w-3.5 ${checkingHealth ? 'animate-pulse' : ''}`} />
                                        {checkingHealth ? 'Đang Ping tất cả Model...' : 'Ping thử tất cả kết nối AI'}
                                    </button>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1">
                                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Tự học tin nhắn</p>
                                    <p className="text-sm font-bold text-emerald-500">
                                        {activityRuntime?.autoLearnEnabled !== false ? 'Đang bật (Realtime + Nền)' : 'Đang tạm tắt'}
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">
                                        {learningStats?.overallProgress?.scannedThreads ?? activityRuntime?.scannedThreads ?? 0}/{learningStats?.overallProgress?.totalThreads ?? activityRuntime?.totalThreads ?? 0} hội thoại · {learningStats?.totalMemories ?? activityRuntime?.totalMemories ?? 0} kiến thức
                                    </p>
                                </div>
                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1">
                                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Model AI sẵn sàng</p>
                                    <p className="text-sm font-bold text-foreground">
                                        {activityRuntime?.readyModelsCount ?? assistants.length} / {activityRuntime?.assistantsCount ?? assistants.length} trợ lý
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">
                                        {(healthReport?.cliStatuses || []).filter((c: any) => c.installed && c.loggedIn).length} CLI chính chủ sẵn sàng trên máy
                                    </p>
                                </div>
                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1">
                                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Follow-up 1-3-7-30</p>
                                    <p className="text-sm font-bold text-indigo-500">
                                        {activityRuntime?.followupsPending ?? followupItems.filter((i: any) => i.status === 'pending').length} lịch đang chạy
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">Tự dừng ngay khi khách phản hồi</p>
                                </div>
                                <div className="rounded-xl border border-border bg-background/60 p-3 space-y-1">
                                    <p className="text-[10px] text-muted-foreground uppercase font-semibold">Token hôm nay</p>
                                    <p className="text-sm font-bold text-amber-500">
                                        {Number(usageDashboard?.today?.totalTokens || 0).toLocaleString()} tokens
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">
                                        {Number(usageDashboard?.today?.requests || 0)} lượt gọi AI thành công
                                    </p>
                                </div>
                            </div>

                            {/* All Model Connection Health Matrix */}
                            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                                        <CheckCircleIcon className="h-3.5 w-3.5 text-teal-500" />
                                        Trạng thái kết nối từng Model AI (API Key · CLI · Web)
                                    </p>
                                    {healthReport?.summary && (
                                        <span className="text-[10px] text-muted-foreground">{healthReport.summary}</span>
                                    )}
                                </div>

                                {(healthReport?.items || []).length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground py-3 text-center">
                                        Bấm &ldquo;Ping thử tất cả kết nối AI&rdquo; để kiểm tra kết nối thực tế của từng model.
                                    </p>
                                ) : (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                        {(healthReport?.items || []).map((item: any) => (
                                            <div key={item.id} className="rounded-lg border border-border bg-card/70 p-2.5 flex items-start justify-between gap-2">
                                                <div className="flex items-start gap-2 min-w-0">
                                                    <AIModelLogo platform={item.platform || item.model} className="h-4 w-4 shrink-0 mt-0.5 text-foreground/85" />
                                                    <div className="min-w-0">
                                                        <p className="font-semibold text-foreground truncate">
                                                            {item.name} {item.isDefault && <span className="text-[9px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-400 ml-1">Mặc định</span>}
                                                        </p>
                                                        <p className="text-[10px] text-muted-foreground truncate">{item.model} · {item.kind.toUpperCase()}{item.latencyMs > 0 ? ` · ${item.latencyMs}ms` : ''}</p>
                                                        <p className="text-[10px] text-foreground/80 mt-0.5 leading-snug">{item.detail}</p>
                                                    </div>
                                                </div>
                                                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                                                    item.status === 'ok' ? 'bg-emerald-500/15 text-emerald-500'
                                                        : item.status === 'warning' ? 'bg-amber-500/15 text-amber-500'
                                                            : 'bg-red-500/15 text-red-500'
                                                }`}>
                                                    {item.status === 'ok' ? 'Hoạt động tốt' : item.status === 'warning' ? 'Cảnh báo' : item.status === 'not_logged_in' ? 'Chưa đăng nhập' : 'Lỗi'}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {/* Detected Local CLIs quick activation banner if available */}
                                {(healthReport?.cliStatuses || []).some((c: any) => c.installed && c.loggedIn) && (
                                    <div className="pt-2 border-t border-border/60 flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11px] text-emerald-500 font-medium">
                                            Phát hiện CLI chính chủ đã đăng nhập sẵn trên máy (không bị Cloudflare):
                                        </span>
                                        <div className="flex flex-wrap gap-1.5">
                                            {(healthReport?.cliStatuses || []).filter((c: any) => c.installed && c.loggedIn).map((c: any) => (
                                                <button
                                                    key={c.provider}
                                                    type="button"
                                                    onClick={async () => {
                                                        await ipc.ai?.cliSyncAssistant?.({ provider: c.provider, modelId: c.defaultModel || 'auto', setAsDefault: true });
                                                        await runHealthCheckAll(false);
                                                    }}
                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                                                >
                                                    <AIModelLogo platform={c.platformId} className="h-3.5 w-3.5" />
                                                    Kích hoạt {c.label} làm mặc định
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Live AI Activity Stream */}
                            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-[11px] font-bold text-foreground flex items-center gap-1.5">
                                        <ActivityIcon className="h-3.5 w-3.5 text-purple-500" />
                                        Nhật ký Tiến trình AI đang hoạt động ({activityLogs.length})
                                    </p>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => void loadActivityMonitor()}
                                            className="px-2 py-0.5 rounded border border-border text-[10px] hover:bg-muted"
                                        >
                                            Làm mới
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void ipc.ai?.activityClear?.()}
                                            className="px-2 py-0.5 rounded border border-border text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted"
                                        >
                                            Xoá log
                                        </button>
                                    </div>
                                </div>

                                {activityLogs.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground py-4 text-center">
                                        Chưa có tiến trình AI nào được ghi nhận trong phiên này. Hãy bấm &ldquo;Học tin nhắn ngay&rdquo;, &ldquo;Ping thử tất cả kết nối AI&rdquo; hoặc chat thử ở tab Trợ lý AI.
                                    </p>
                                ) : (
                                    <div className="max-h-72 overflow-y-auto divide-y divide-border/40">
                                        {activityLogs.map((ev: any) => (
                                            <div key={ev.id} className="py-2 flex items-start justify-between gap-2 text-[11px]">
                                                <div className="flex items-start gap-2 min-w-0">
                                                    <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                                                        ev.status === 'success' ? 'bg-emerald-500'
                                                            : ev.status === 'running' ? 'bg-blue-500 animate-pulse'
                                                                : ev.status === 'warning' ? 'bg-amber-500'
                                                                    : 'bg-red-500'
                                                    }`} />
                                                    <div className="min-w-0">
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            {ev.channel && <ChannelPlatformLogo channel={ev.channel} className="h-3.5 w-3.5 shrink-0" />}
                                                            {ev.platform && <AIModelLogo platform={ev.platform} className="h-3.5 w-3.5 shrink-0 text-foreground/80" />}
                                                            <span className="font-semibold text-foreground">{ev.title}</span>
                                                            {ev.latencyMs > 0 && <span className="text-[10px] text-muted-foreground">({ev.latencyMs}ms)</span>}
                                                            {ev.tokens > 0 && <span className="text-[10px] font-semibold text-amber-500">{Number(ev.tokens).toLocaleString()} tok</span>}
                                                        </div>
                                                        {ev.detail && <p className="text-[10px] text-muted-foreground mt-0.5 break-words">{ev.detail}</p>}
                                                    </div>
                                                </div>
                                                <span className="text-[10px] text-muted-foreground shrink-0">
                                                    {(() => {
                                                        const d = ev.ts ? new Date(ev.ts) : null;
                                                        return d && !Number.isNaN(d.getTime()) ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
                                                    })()}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : tab === 'autoreply_qa' ? (
                        <div className="flex-1 overflow-y-auto p-4">
                            <OperationsSuitePanel defaultTab="autoreply" visibleTabs={['autoreply', 'qa']} />
                        </div>
                    ) : (
                        <div className="flex-1 overflow-y-auto p-4">
                            <AIWebLoginPanel onAssistantSynced={() => { void loadAssistants(); void loadUsageDashboard(); }} />
                        </div>
                    )}
                </div>
            </div>

            {showKbModal && <KnowledgeBaseModal onClose={() => setShowKbModal(false)} />}
        </>
    );
}
