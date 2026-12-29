import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Activity,
    AlertCircle,
    ArrowRight,
    BookOpen,
    Brain,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    ClipboardPaste,
    ExternalLink,
    KeyRound,
    Loader2,
    LogIn,
    LogOut,
    Megaphone,
    Play,
    Radio,
    RefreshCw,
    Repeat,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
    Star,
    Tag,
    Trash2,
    Upload,
    X,
    Zap,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import { AIModelLogo, ChannelPlatformLogo } from '@/components/common/icons';

type AIChannelKey = 'zalo' | 'facebook' | 'telegram';
const CHANNEL_META: Record<AIChannelKey, { label: string; pill: string; bar: string; border: string }> = {
    zalo:     { label: 'Zalo',     pill: 'bg-blue-500/15 text-blue-400 border-blue-500/30',       bar: 'bg-blue-500',   border: 'border-blue-500/25' },
    facebook: { label: 'Facebook', pill: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30', bar: 'bg-indigo-500', border: 'border-indigo-500/25' },
    telegram: { label: 'Telegram', pill: 'bg-sky-500/15 text-sky-400 border-sky-500/30',          bar: 'bg-sky-500',    border: 'border-sky-500/25' },
};

interface QuickProvider {
    id: 'gemini' | 'openai' | 'claude' | 'openrouter' | 'deepseek';
    label: string;
    shortLabel: string;
    badge?: string;
    defaultModel: string;
    keyUrl: string;
    placeholder: string;
    models: Array<{ value: string; label: string }>;
}

const QUICK_PROVIDERS: QuickProvider[] = [
    {
        id: 'gemini',
        label: 'Google Gemini',
        shortLabel: 'Gemini',
        badge: 'Miễn phí',
        defaultModel: 'gemini-2.5-flash',
        keyUrl: 'https://aistudio.google.com/apikey',
        placeholder: 'Dán mã bắt đầu bằng AIza...',
        models: [
            { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Nhanh · Miễn phí)' },
            { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (Thông minh)' },
            { value: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
        ],
    },
    {
        id: 'openai',
        label: 'OpenAI ChatGPT',
        shortLabel: 'ChatGPT',
        defaultModel: 'gpt-4o-mini',
        keyUrl: 'https://platform.openai.com/api-keys',
        placeholder: 'Dán mã bắt đầu bằng sk-...',
        models: [
            { value: 'gpt-4o-mini', label: 'GPT-4o Mini (Nhanh · Tiết kiệm)' },
            { value: 'gpt-4o', label: 'GPT-4o (Mạnh mẽ)' },
        ],
    },
    {
        id: 'claude',
        label: 'Anthropic Claude',
        shortLabel: 'Claude',
        defaultModel: 'claude-sonnet-4-20250514',
        keyUrl: 'https://console.anthropic.com/settings/keys',
        placeholder: 'Dán mã bắt đầu bằng sk-ant-...',
        models: [
            { value: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Khuyên dùng)' },
            { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (Nhanh)' },
        ],
    },
    {
        id: 'openrouter',
        label: 'OpenRouter (Đa Model)',
        shortLabel: 'OpenRouter',
        badge: '100+ Model',
        defaultModel: 'openrouter/auto',
        keyUrl: 'https://openrouter.ai/keys',
        placeholder: 'Dán mã bắt đầu bằng sk-or-...',
        models: [
            { value: 'openrouter/auto', label: 'Tự động chọn Model tối ưu (Auto)' },
            { value: 'google/gemini-2.0-flash-exp:free', label: 'Gemini 2.0 Flash (Free)' },
            { value: 'openai/gpt-4o-mini', label: 'ChatGPT 4o-mini' },
            { value: 'anthropic/claude-3.5-sonnet', label: 'Claude 3.5 Sonnet' },
            { value: 'deepseek/deepseek-chat', label: 'DeepSeek Chat' },
        ],
    },
    {
        id: 'deepseek',
        label: 'DeepSeek AI',
        shortLabel: 'DeepSeek',
        defaultModel: 'deepseek-chat',
        keyUrl: 'https://platform.deepseek.com/api_keys',
        placeholder: 'Dán mã DeepSeek API Key...',
        models: [
            { value: 'deepseek-chat', label: 'DeepSeek Chat (Tiết kiệm)' },
            { value: 'deepseek-reasoner', label: 'DeepSeek Reasoner' },
        ],
    },
];

const PROPOSAL_KIND_LABEL: Record<string, { label: string; tone: string }> = {
    quick_reply: { label: 'Tin nhắn nhanh', tone: 'bg-emerald-500/15 text-emerald-400' },
    knowledge_doc: { label: 'Kho tri thức SOP', tone: 'bg-blue-500/15 text-blue-400' },
    campaign_template: { label: 'Mẫu chiến dịch', tone: 'bg-purple-500/15 text-purple-400' },
    label: { label: 'Nhãn khách hàng', tone: 'bg-amber-500/15 text-amber-400' },
};

function ProposalKindIcon({ kind }: { kind: string }) {
    if (kind === 'quick_reply') return <Zap className="h-3 w-3" />;
    if (kind === 'campaign_template') return <Megaphone className="h-3 w-3" />;
    if (kind === 'label') return <Tag className="h-3 w-3" />;
    return <BookOpen className="h-3 w-3" />;
}

function openExternalUrl(url: string) {
    const ext = (window as any).electronAPI?.openExternal;
    if (typeof ext === 'function') void ext(url);
    else window.open(url, '_blank', 'noopener');
}

export default function AIWebLoginPanel({ onAssistantSynced }: { onAssistantSynced?: () => void }) {
    const activeZaloId = useAccountStore((s) => s.activeAccountId) || undefined;
    const [tab, setTab] = useState<'connect' | 'learning'>('connect');
    const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    // Connected assistants + live AI runtime/activity state
    const [assistants, setAssistants] = useState<any[]>([]);
    const [cliStatuses, setCliStatuses] = useState<any[]>([]);
    const [activityEntries, setActivityEntries] = useState<any[]>([]);
    const [runtimeInfo, setRuntimeInfo] = useState<any>(null);

    // Live quick test state
    const [liveTesting, setLiveTesting] = useState(false);
    const [liveTestResult, setLiveTestResult] = useState<{ ok: boolean; text: string; latencyMs?: number; needsReloginProvider?: 'codex' | 'claude' | 'gemini' } | null>(null);

    // Per-card busy/test states
    const [testingId, setTestingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [cliWaiting, setCliWaiting] = useState<string | null>(null);
    const [oauthState, setOauthState] = useState<'idle' | 'waiting' | 'exchanging' | 'connected' | 'error'>('idle');

    // Quick Key Connect state
    const [selectedProviderId, setSelectedProviderId] = useState<QuickProvider['id']>('gemini');
    const [apiKeyInput, setApiKeyInput] = useState('');
    const [customBaseUrl, setCustomBaseUrl] = useState('');
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [connectingKey, setConnectingKey] = useState(false);

    // Self-learning & AI proposals state
    const [memories, setMemories] = useState<any[]>([]);
    const [learningStats, setLearningStats] = useState<any>(null);
    const [proposals, setProposals] = useState<any[]>([]);
    const [proposing, setProposing] = useState(false);
    const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set());
    const [trainingNow, setTrainingNow] = useState(false);
    const [learningChannel, setLearningChannel] = useState<'all' | AIChannelKey>('all');

    const selectedProvider = useMemo(
        () => QUICK_PROVIDERS.find((p) => p.id === selectedProviderId) || QUICK_PROVIDERS[0],
        [selectedProviderId],
    );

    const primaryAssistant = useMemo(
        () => assistants.find((a) => a.isDefault && a.enabled) || assistants.find((a) => a.enabled) || null,
        [assistants],
    );

    const flash = useCallback((text: string, type: 'success' | 'error' | 'info' = 'success') => {
        setNotice({ type, text });
    }, []);

    useEffect(() => {
        if (!notice) return;
        const t = setTimeout(() => setNotice(null), 7000);
        return () => clearTimeout(t);
    }, [notice]);

    const loadAssistants = useCallback(async () => {
        try {
            const res = await ipc.ai?.listAssistants?.();
            if (res?.success && Array.isArray(res.assistants)) {
                setAssistants(res.assistants.filter((a: any) => !String(a.platform || '').startsWith('web_')));
            }
        } catch {}
    }, []);

    const loadCliStatuses = useCallback(async () => {
        try {
            const res = await ipc.ai?.cliListStatuses?.();
            if (res?.success && Array.isArray(res.statuses)) {
                setCliStatuses(res.statuses);
            }
        } catch {}
    }, []);

    const loadActivity = useCallback(async () => {
        try {
            const res = await ipc.ai?.activityList?.({ limit: 50 });
            if (res?.success) {
                setActivityEntries(res.entries || []);
                setRuntimeInfo(res.runtime || null);
            }
        } catch {}
    }, []);

    const loadLearning = useCallback(async () => {
        try {
            const res = await ipc.ai?.learningList?.({
                limit: 120,
                channel: learningChannel === 'all' ? undefined : learningChannel,
            });
            if (res?.success) {
                setMemories(res.memories || []);
                setLearningStats(res.stats || null);
            }
        } catch {}
    }, [learningChannel]);

    useEffect(() => {
        void loadAssistants();
        void loadCliStatuses();
        void loadActivity();
        void loadLearning();
        const poll = setInterval(() => {
            void loadActivity();
        }, 6000);
        return () => clearInterval(poll);
    }, [loadAssistants, loadCliStatuses, loadActivity, loadLearning]);

    // Subscribe to real-time OAuth, CLI Auth, Activity, and Training events
    useEffect(() => {
        const unsubOAuth = (window as any).electronAPI?.on?.('ai:oauthUpdated', (payload: any) => {
            if (!payload?.status) return;
            setOauthState(payload.status);
            if (payload.status === 'connected') {
                flash('Đăng nhập AI thành công! Đã tự động kích hoạt làm AI mặc định.', 'success');
                setLiveTestResult(null);
                void loadAssistants();
                void loadActivity();
                onAssistantSynced?.();
            } else if (payload.status === 'error') {
                flash(payload.error || 'Đăng nhập AI chưa hoàn tất.', 'error');
            }
        });

        const unsubCliAuth = (window as any).electronAPI?.on?.('ai:cliAuthUpdated', async (payload: any) => {
            if (!payload?.provider) return;
            if (payload.status === 'connected') {
                setCliWaiting(null);
                await loadCliStatuses();
                // Automatically activate this CLI provider as default assistant!
                const syncRes = await ipc.ai?.cliSyncAssistant?.({
                    provider: payload.provider,
                    modelId: 'auto',
                    setAsDefault: true,
                });
                if (syncRes?.success) {
                    flash(`Đăng nhập ${String(payload.provider).toUpperCase()} thành công và đã tự động kích hoạt!`, 'success');
                    setLiveTestResult(null);
                    await loadAssistants();
                    await loadActivity();
                    onAssistantSynced?.();
                }
            } else if (payload.status === 'error') {
                setCliWaiting(null);
                flash(payload.error || `Đăng nhập ${payload.provider} chưa hoàn tất.`, 'error');
            } else if (payload.status === 'logged_out') {
                void loadCliStatuses();
            }
        });

        const unsubActivity = (window as any).electronAPI?.on?.('ai:activityLog', () => {
            void loadActivity();
        });

        const unsubTrain = (window as any).electronAPI?.on?.('ai:trainingProgress', (payload: any) => {
            if (payload?.stats) setLearningStats(payload.stats);
        });

        return () => {
            unsubOAuth?.();
            unsubCliAuth?.();
            unsubActivity?.();
            unsubTrain?.();
        };
    }, [flash, loadActivity, loadAssistants, loadCliStatuses, onAssistantSynced]);

    // ─── Live AI Quick Test (Right on the Status Bar) ────────────────────────
    const handleLiveQuickTest = async () => {
        if (!primaryAssistant) {
            flash('Chưa có tài khoản AI nào được kết nối. Hãy đăng nhập 1 chạm bên dưới!', 'error');
            return;
        }
        setLiveTesting(true);
        setLiveTestResult(null);
        const start = Date.now();
        try {
            const res = await ipc.ai?.systemAsk?.({
                prompt: 'Trả lời ngắn gọn 1 câu tiếng Việt xác nhận bạn đang hoạt động tốt.',
                assistantId: primaryAssistant.id,
                useRag: false,
            });
            const ms = Date.now() - start;
            if (res?.success && res.result) {
                setLiveTestResult({
                    ok: true,
                    text: `${res.assistantName || primaryAssistant.name}: "${String(res.result).trim().slice(0, 140)}"`,
                    latencyMs: ms,
                });
            } else {
                const errText = res?.error || 'AI không phản hồi.';
                const needsReloginProvider =
                    primaryAssistant.platform === 'cli_codex' ? 'codex'
                        : primaryAssistant.platform === 'cli_claude' ? 'claude'
                            : primaryAssistant.platform === 'cli_gemini' ? 'gemini'
                                : undefined;
                setLiveTestResult({
                    ok: false,
                    text: errText,
                    latencyMs: ms,
                    needsReloginProvider,
                });
            }
            void loadActivity();
        } catch (err: any) {
            setLiveTestResult({ ok: false, text: err?.message || 'Lỗi kết nối AI.' });
        } finally {
            setLiveTesting(false);
        }
    };

    // ─── 1-Click Account Login (ChatGPT/Codex, Claude, Gemini, OpenRouter) ───
    const handleBrowserAccountLogin = async (provider: 'codex' | 'claude' | 'gemini') => {
        if (!ipc.ai?.cliStartBrowserLogin) return;
        setCliWaiting(provider);
        const res = await ipc.ai.cliStartBrowserLogin(provider);
        if (!res?.success) {
            setCliWaiting(null);
            flash(res?.error || `Không thể mở đăng nhập ${provider.toUpperCase()}.`, 'error');
        } else {
            flash(res.message || `Đã mở trình duyệt đăng nhập ${provider.toUpperCase()} — xác nhận để tự động kết nối!`, 'info');
        }
    };

    const handleCliLogout = async (provider: 'codex' | 'claude' | 'gemini') => {
        await ipc.ai?.cliLogout?.(provider);
        await loadCliStatuses();
        flash(`Đã đăng xuất phiên ${provider.toUpperCase()} cũ.`, 'info');
    };

    const handleSyncCli = async (provider: 'codex' | 'claude' | 'gemini', defaultModel?: string) => {
        setCliWaiting(provider);
        try {
            const res = await ipc.ai?.cliSyncAssistant?.({ provider, modelId: defaultModel || 'auto', setAsDefault: true });
            if (res?.success) {
                flash(`Đã kích hoạt ${provider.toUpperCase()} làm AI mặc định.`, 'success');
                setLiveTestResult(null);
                await loadAssistants();
                await loadActivity();
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'Chưa thể kích hoạt.', 'error');
            }
        } finally {
            setCliWaiting(null);
        }
    };

    const handleStartOAuth = async () => {
        if (!ipc.ai?.oauthStart) return;
        setOauthState('waiting');
        const res = await ipc.ai.oauthStart();
        if (!res?.success) {
            setOauthState('error');
            flash(res?.error || 'Không thể mở trang đăng nhập AI.', 'error');
        } else {
            flash('Đã mở trình duyệt — bấm tiếp tục với Google/Email để tự kết nối!', 'info');
        }
    };

    const handleCancelOAuth = async () => {
        await ipc.ai?.oauthCancel?.();
        setOauthState('idle');
    };

    // ─── Smart Key Connect (Auto-Detect + Live Ping) ─────────────────────────
    const handleSmartConnect = async (fromClipboard = false) => {
        if (!ipc.ai?.smartConnect) return;
        setConnectingKey(true);
        try {
            const res = await ipc.ai.smartConnect({
                apiKey: fromClipboard ? undefined : apiKeyInput.trim(),
                fromClipboard,
                platform: apiKeyInput.trim() || fromClipboard ? 'auto' : selectedProviderId,
                baseUrl: customBaseUrl.trim() || undefined,
            });
            if (res?.success) {
                setApiKeyInput('');
                setLiveTestResult(null);
                flash(`Đã kết nối ${res.label} (${res.model}) thành công · ${res.latencyMs || 0}ms!`, 'success');
                await loadAssistants();
                await loadActivity();
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'Mã API chưa hợp lệ hoặc không kết nối được.', 'error');
            }
        } finally {
            setConnectingKey(false);
        }
    };

    // ─── Manage Connected Assistants ─────────────────────────────────────────
    const handleTestAssistant = async (id: string) => {
        setTestingId(id);
        const start = Date.now();
        try {
            const res = await ipc.ai?.testAssistant?.(id);
            const ms = Date.now() - start;
            if (res?.success) {
                setTestResults((prev) => ({ ...prev, [id]: { ok: true, text: `Ổn định · ${ms}ms` } }));
                flash(`Kết nối AI hoạt động tốt (${ms}ms).`, 'success');
            } else {
                setTestResults((prev) => ({ ...prev, [id]: { ok: false, text: res?.message || 'Hết hạn / Lỗi' } }));
                flash(res?.message || 'Kiểm tra kết nối thất bại.', 'error');
            }
            void loadActivity();
        } finally {
            setTestingId(null);
        }
    };

    const handleSetDefault = async (assistant: any) => {
        const res = await ipc.ai?.saveAssistant?.({ ...assistant, isDefault: true, enabled: true });
        if (res?.success) {
            await ipc.ai?.systemAutoSetup?.();
            setLiveTestResult(null);
            flash(`Đã đặt "${assistant.name}" làm AI mặc định.`, 'success');
            await loadAssistants();
            onAssistantSynced?.();
        }
    };

    const handleChangeModel = async (assistant: any, newModel: string) => {
        const res = await ipc.ai?.saveAssistant?.({ ...assistant, model: newModel });
        if (res?.success) {
            flash(`Đã chuyển model sang ${newModel}.`, 'success');
            await loadAssistants();
            onAssistantSynced?.();
        }
    };

    const handleDeleteAssistant = async (assistant: any) => {
        const res = await ipc.ai?.deleteAssistant?.(assistant.id);
        if (res?.success) {
            flash(`Đã ngắt kết nối "${assistant.name}".`, 'info');
            await loadAssistants();
            onAssistantSynced?.();
        }
    };

    // ─── Self-Learning Handlers ──────────────────────────────────────────────
    const handleRunSilentTrainingNow = async (channel: 'all' | AIChannelKey = learningChannel) => {
        setTrainingNow(true);
        try {
            const res = await ipc.ai?.learningTrainNow?.({ channel });
            if (res?.success) {
                flash(`Đã quét ${res.scannedThreads} hội thoại, học thêm ${res.learnedCount} tri thức mới.`, 'success');
                await loadLearning();
                await loadActivity();
            } else {
                flash(res?.error || 'Không thể chạy học ngay lúc này.', 'error');
            }
        } finally {
            setTrainingNow(false);
        }
    };

    const handleResetChannelTraining = async (channel: AIChannelKey) => {
        setTrainingNow(true);
        try {
            const res = await ipc.ai?.learningResetTraining?.({ channel });
            if (res?.success) {
                flash(`Đã đặt lại tiến độ học ${CHANNEL_META[channel].label}.`, 'info');
                await loadLearning();
            }
        } finally {
            setTrainingNow(false);
        }
    };

    const handleToggleAutoLearn = async (enabled: boolean) => {
        await ipc.ai?.learningSetAutoLearn?.(enabled);
        await loadLearning();
    };

    const handleGenerateProposals = async () => {
        setProposing(true);
        try {
            const res = await ipc.ai?.learningProposeActions?.({
                zaloId: activeZaloId,
                channel: learningChannel === 'all' ? undefined : learningChannel,
            });
            if (res?.success) {
                setProposals(res.proposals || []);
                flash(`AI đã đề xuất ${res.proposals?.length || 0} tính năng có thể áp dụng 1-click.`, 'success');
            } else {
                flash(res?.error || 'Chưa tạo được đề xuất.', 'error');
            }
        } finally {
            setProposing(false);
        }
    };

    const handleApplyProposal = async (p: any) => {
        const res = await ipc.ai?.learningApplyProposal?.({ kind: p.kind, payload: p.payload, zaloId: activeZaloId });
        if (res?.success) {
            setAppliedIds((prev) => new Set(prev).add(p.id));
            flash(res.message, 'success');
        } else {
            flash(res?.message || 'Không áp dụng được đề xuất.', 'error');
        }
    };

    const handlePromoteMemory = async (id: number) => {
        const res = await ipc.ai?.learningPromoteToKb?.({ id });
        if (res?.success) {
            flash('Đã đẩy tri thức vào Kho tri thức RAG chính thức.', 'success');
            await loadLearning();
        }
    };

    const handleDeleteMemory = async (id: number) => {
        await ipc.ai?.learningDelete?.({ id });
        await loadLearning();
    };

    const codexCli = cliStatuses.find((c) => c.provider === 'codex');
    const claudeCli = cliStatuses.find((c) => c.provider === 'claude');
    const geminiCli = cliStatuses.find((c) => c.provider === 'gemini');

    return (
        <div className="mb-6 rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
            {/* ─── LIVE AI STATUS & ACTIVITY PULSE BAR (Always visible!) ─── */}
            <div className={`px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3 ${
                liveTestResult?.ok === false
                    ? 'bg-red-500/8'
                    : primaryAssistant
                        ? 'bg-emerald-500/8'
                        : 'bg-amber-500/8'
            }`}>
                <div className="flex items-center gap-3 min-w-0">
                    <div className="relative flex h-3 w-3 shrink-0">
                        <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                            liveTesting ? 'bg-blue-400' : liveTestResult?.ok === false ? 'bg-red-400' : primaryAssistant ? 'bg-emerald-400' : 'bg-amber-400'
                        }`} />
                        <span className={`relative inline-flex rounded-full h-3 w-3 ${
                            liveTesting ? 'bg-blue-500' : liveTestResult?.ok === false ? 'bg-red-500' : primaryAssistant ? 'bg-emerald-500' : 'bg-amber-500'
                        }`} />
                    </div>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-bold text-foreground">
                                {liveTesting
                                    ? 'AI đang kiểm tra phản hồi...'
                                    : liveTestResult?.ok === false
                                        ? 'AI đang gặp lỗi kết nối / Hết hạn phiên'
                                        : primaryAssistant
                                            ? `AI Đang hoạt động · ${primaryAssistant.name}`
                                            : 'Chưa kết nối AI — Chọn 1 cách đăng nhập bên dưới'}
                            </span>
                            {primaryAssistant && (
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-background/80 border border-border text-muted-foreground">
                                    {primaryAssistant.model || 'auto'}
                                </span>
                            )}
                            {runtimeInfo && (
                                <span className="text-[10px] text-muted-foreground hidden sm:inline">
                                    · Tự học: {runtimeInfo.percent || 0}% ({runtimeInfo.totalMemories || 0} tri thức)
                                </span>
                            )}
                        </div>
                        {liveTestResult ? (
                            <p className={`text-[11px] mt-0.5 truncate ${liveTestResult.ok ? 'text-emerald-500' : 'text-red-400'}`}>
                                {liveTestResult.ok ? '✓ ' : '✕ '}{liveTestResult.text}
                                {liveTestResult.latencyMs ? ` (${liveTestResult.latencyMs}ms)` : ''}
                            </p>
                        ) : activityEntries[0] ? (
                            <p className="text-[11px] text-muted-foreground mt-0.5 truncate flex items-center gap-1.5">
                                <Radio className="h-3 w-3 text-blue-400 shrink-0" />
                                <span>
                                    Gần nhất ({new Date(activityEntries[0].at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}):{' '}
                                    <strong className="text-foreground/85">{activityEntries[0].title}</strong>
                                    {activityEntries[0].latencyMs ? ` · ${activityEntries[0].latencyMs}ms` : ''}
                                </span>
                            </p>
                        ) : null}
                    </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    {liveTestResult?.needsReloginProvider && (
                        <button
                            type="button"
                            onClick={() => void handleBrowserAccountLogin(liveTestResult.needsReloginProvider!)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold"
                        >
                            <LogIn className="h-3.5 w-3.5" />
                            Đăng nhập lại ngay
                        </button>
                    )}
                    <button
                        type="button"
                        disabled={liveTesting || !primaryAssistant}
                        onClick={() => void handleLiveQuickTest()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground disabled:opacity-40"
                    >
                        {liveTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-500" /> : <Play className="h-3.5 w-3.5 text-emerald-500" />}
                        Test AI ngay
                    </button>
                </div>
            </div>

            {/* ─── Header Tabs + Toast ─── */}
            <div className="px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/15">
                <div className="flex items-center gap-1.5 bg-muted/50 p-1 rounded-xl border border-border/70">
                    <button
                        type="button"
                        onClick={() => setTab('connect')}
                        className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'connect' ? 'bg-blue-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <Sparkles className="h-3.5 w-3.5" />
                        Đăng nhập & Kết nối AI
                        {assistants.length > 0 && (
                            <span className={`px-1.5 rounded-full text-[10px] font-bold ${
                                tab === 'connect' ? 'bg-white/20 text-white' : 'bg-emerald-500/15 text-emerald-500'
                            }`}>
                                {assistants.length}
                            </span>
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={() => { setTab('learning'); void loadLearning(); }}
                        className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'learning' ? 'bg-purple-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <Brain className="h-3.5 w-3.5" />
                        AI Tự học & Đề xuất
                        <span className={`px-1.5 rounded-full text-[10px] font-bold ${
                            tab === 'learning' ? 'bg-white/20 text-white' : 'bg-purple-500/15 text-purple-400'
                        }`}>
                            {learningStats?.totalMemories || memories.length}
                        </span>
                    </button>
                </div>

                {notice && (
                    <div className={`inline-flex items-center gap-1.5 text-[11px] font-medium rounded-lg px-3 py-1.5 border ${
                        notice.type === 'error'
                            ? 'bg-red-500/10 border-red-500/30 text-red-400'
                            : notice.type === 'info'
                                ? 'bg-blue-500/10 border-blue-500/30 text-blue-400'
                                : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    }`}>
                        {notice.type === 'error' ? <AlertCircle className="h-3.5 w-3.5 shrink-0" /> : <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                        <span>{notice.text}</span>
                    </div>
                )}
            </div>

            {tab === 'connect' ? (
                <div className="p-5 space-y-5">
                    {/* ─── SECTION 1: 1-CLICK DIRECT ACCOUNT LOGIN (ChatGPT / Gemini / Claude / OpenRouter) ─── */}
                    <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <Zap className="h-3.5 w-3.5 text-blue-500" />
                                Đăng nhập tài khoản AI trực tiếp (1 chạm qua trình duyệt thật)
                            </h4>
                            <span className="text-[11px] text-emerald-500 font-medium inline-flex items-center gap-1">
                                <ShieldCheck className="h-3.5 w-3.5" /> Không chặn Cloudflare
                            </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                            {/* Card 1: ChatGPT / Codex Account */}
                            <div className="rounded-2xl border border-border bg-background/60 p-4 flex flex-col justify-between gap-3 hover:border-emerald-500/40 transition-colors">
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="h-9 w-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                                            <AIModelLogo platform="openai" className="h-5 w-5" />
                                        </div>
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                            codexCli?.loggedIn
                                                ? 'bg-emerald-500/15 text-emerald-500'
                                                : 'bg-muted text-muted-foreground'
                                        }`}>
                                            {codexCli?.loggedIn ? 'Đã liên kết' : codexCli?.installed ? 'Sẵn sàng' : 'Dùng API Key'}
                                        </span>
                                    </div>
                                    <p className="text-sm font-bold text-foreground">ChatGPT (Codex)</p>
                                    <p className="text-[11px] text-muted-foreground leading-snug">
                                        Đăng nhập trực tiếp tài khoản ChatGPT Plus / Pro qua trình duyệt, không cần nhập mã.
                                    </p>
                                </div>
                                <div className="flex gap-1.5">
                                    {codexCli?.installed ? (
                                        <>
                                            <button
                                                type="button"
                                                disabled={cliWaiting === 'codex'}
                                                onClick={() => void handleBrowserAccountLogin('codex')}
                                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                                            >
                                                {cliWaiting === 'codex' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                                {cliWaiting === 'codex' ? 'Đang chờ...' : codexCli.loggedIn ? 'Đăng nhập lại' : 'Đăng nhập 1 chạm'}
                                            </button>
                                            {codexCli.loggedIn && (
                                                <button
                                                    type="button"
                                                    onClick={() => void handleCliLogout('codex')}
                                                    title="Đăng xuất tài khoản ChatGPT"
                                                    className="p-2 rounded-xl border border-border hover:bg-red-500/10 hover:text-red-400 text-muted-foreground"
                                                >
                                                    <LogOut className="h-3.5 w-3.5" />
                                                </button>
                                            )}
                                        </>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedProviderId('openai'); openExternalUrl('https://platform.openai.com/api-keys'); }}
                                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground"
                                        >
                                            <KeyRound className="h-3.5 w-3.5" /> Lấy Key OpenAI
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Card 2: Google Gemini (Antigravity / AI Studio) */}
                            <div className="rounded-2xl border border-blue-500/35 bg-blue-500/5 p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="h-9 w-9 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center">
                                            <AIModelLogo platform="gemini" className="h-5 w-5" />
                                        </div>
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500">
                                            Miễn phí · Khuyên dùng
                                        </span>
                                    </div>
                                    <p className="text-sm font-bold text-foreground">Google Gemini</p>
                                    <p className="text-[11px] text-muted-foreground leading-snug">
                                        {geminiCli?.installed
                                            ? 'Đăng nhập tài khoản Google trực tiếp hoặc lấy mã Gemini miễn phí trong 15 giây.'
                                            : 'Mở Google AI Studio bằng tài khoản Google để lấy mã Gemini 2.5 Flash miễn phí (15 giây).'}
                                    </p>
                                </div>
                                <div className="flex gap-1.5">
                                    {geminiCli?.installed ? (
                                        <button
                                            type="button"
                                            disabled={cliWaiting === 'gemini'}
                                            onClick={() => void handleBrowserAccountLogin('gemini')}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-50"
                                        >
                                            {cliWaiting === 'gemini' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                            {cliWaiting === 'gemini' ? 'Đang chờ...' : 'Đăng nhập Google'}
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedProviderId('gemini'); openExternalUrl('https://aistudio.google.com/apikey'); }}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
                                        >
                                            <ExternalLink className="h-3.5 w-3.5" />
                                            Lấy mã miễn phí (15s)
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Card 3: Claude (Anthropic) */}
                            <div className="rounded-2xl border border-border bg-background/60 p-4 flex flex-col justify-between gap-3 hover:border-amber-500/40 transition-colors">
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
                                            <AIModelLogo platform="claude" className="h-5 w-5" />
                                        </div>
                                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                            claudeCli?.loggedIn
                                                ? 'bg-emerald-500/15 text-emerald-500'
                                                : 'bg-muted text-muted-foreground'
                                        }`}>
                                            {claudeCli?.loggedIn ? 'Đã liên kết' : claudeCli?.installed ? 'Sẵn sàng' : 'Dùng API Key'}
                                        </span>
                                    </div>
                                    <p className="text-sm font-bold text-foreground">Claude (Anthropic)</p>
                                    <p className="text-[11px] text-muted-foreground leading-snug">
                                        Đăng nhập tài khoản Claude Pro / Max trực tiếp qua trình duyệt.
                                    </p>
                                </div>
                                <div className="flex gap-1.5">
                                    {claudeCli?.installed ? (
                                        <>
                                            <button
                                                type="button"
                                                disabled={cliWaiting === 'claude'}
                                                onClick={() =>
                                                    claudeCli.loggedIn
                                                        ? void handleSyncCli('claude', claudeCli.defaultModel)
                                                        : void handleBrowserAccountLogin('claude')
                                                }
                                                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                                            >
                                                {cliWaiting === 'claude' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                                {cliWaiting === 'claude' ? 'Đang chờ...' : claudeCli.loggedIn ? 'Kích hoạt ngay' : 'Đăng nhập 1 chạm'}
                                            </button>
                                            {claudeCli.loggedIn && (
                                                <button
                                                    type="button"
                                                    onClick={() => void handleBrowserAccountLogin('claude')}
                                                    title="Đăng nhập lại Claude"
                                                    className="p-2 rounded-xl border border-border hover:bg-muted text-muted-foreground"
                                                >
                                                    <RefreshCw className="h-3.5 w-3.5" />
                                                </button>
                                            )}
                                        </>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => { setSelectedProviderId('claude'); openExternalUrl('https://console.anthropic.com/settings/keys'); }}
                                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-border bg-card hover:bg-muted text-xs font-semibold text-foreground"
                                        >
                                            <KeyRound className="h-3.5 w-3.5" /> Lấy Key Claude
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Card 4: OpenRouter 1-Click Google/Email OAuth (No CLI, No Copy-Paste) */}
                            <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                                            <AIModelLogo platform="openrouter" className="h-5 w-5" />
                                        </div>
                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400">
                                            100+ Model
                                        </span>
                                    </div>
                                    <p className="text-sm font-bold text-foreground">Đăng nhập Google / Email</p>
                                    <p className="text-[11px] text-muted-foreground leading-snug">
                                        Không cần cài đặt hay copy mã — tự nhận kết nối Gemini, GPT, Claude qua OpenRouter.
                                    </p>
                                </div>
                                {oauthState === 'waiting' || oauthState === 'exchanging' ? (
                                    <div className="flex items-center gap-1.5">
                                        <div className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-500/15 text-indigo-400 text-xs font-semibold">
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            Chờ trình duyệt...
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => void handleCancelOAuth()}
                                            className="px-2.5 py-2 rounded-xl border border-border text-xs text-muted-foreground hover:text-foreground"
                                        >
                                            Huỷ
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => void handleStartOAuth()}
                                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold"
                                    >
                                        <LogIn className="h-3.5 w-3.5" />
                                        Đăng nhập 1 chạm
                                        <ArrowRight className="h-3 w-3" />
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* ─── SECTION 2: 1-BOX SMART API KEY CONNECT ─── */}
                    <div className="rounded-2xl border border-border bg-muted/20 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                <KeyRound className="h-3.5 w-3.5 text-emerald-500" />
                                Hoặc dán API Key trực tiếp (Tự nhận diện Gemini / ChatGPT / Claude / OpenRouter / DeepSeek)
                            </p>
                            <div className="flex flex-wrap items-center gap-1">
                                {QUICK_PROVIDERS.map((p) => (
                                    <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => {
                                            setSelectedProviderId(p.id);
                                            openExternalUrl(p.keyUrl);
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-card hover:bg-muted text-[10px] font-medium text-muted-foreground hover:text-foreground"
                                    >
                                        <AIModelLogo platform={p.id} className="h-3 w-3" />
                                        Lấy key {p.shortLabel}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="flex gap-2">
                            <input
                                type="password"
                                value={apiKeyInput}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setApiKeyInput(val);
                                    const t = val.trim();
                                    if (t.startsWith('AIza')) setSelectedProviderId('gemini');
                                    else if (t.startsWith('sk-or-')) setSelectedProviderId('openrouter');
                                    else if (t.startsWith('sk-ant-')) setSelectedProviderId('claude');
                                    else if (t.startsWith('sk-')) setSelectedProviderId('openai');
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && apiKeyInput.trim()) void handleSmartConnect(false);
                                }}
                                placeholder="Dán mã API Key (AIza... / sk-... / sk-ant-... / sk-or-...) rồi bấm Kết nối"
                                className="flex-1 min-w-0 bg-card border border-input rounded-xl px-3.5 py-2 text-xs text-foreground outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15"
                            />
                            <button
                                type="button"
                                disabled={connectingKey}
                                onClick={() => void handleSmartConnect(!apiKeyInput.trim())}
                                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 shrink-0"
                            >
                                {connectingKey ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : apiKeyInput.trim() ? (
                                    <Check className="h-3.5 w-3.5" />
                                ) : (
                                    <ClipboardPaste className="h-3.5 w-3.5" />
                                )}
                                {connectingKey ? 'Đang test...' : apiKeyInput.trim() ? 'Kết nối ngay' : 'Dán & Kết nối'}
                            </button>
                        </div>

                        {/* Collapsible Custom Base URL */}
                        <div>
                            <button
                                type="button"
                                onClick={() => setShowAdvanced((v) => !v)}
                                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                            >
                                <SlidersHorizontal className="h-3 w-3" />
                                Base URL / Proxy tuỳ chỉnh (Ollama, 9Router...)
                                {showAdvanced ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            </button>
                            {showAdvanced && (
                                <input
                                    value={customBaseUrl}
                                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                                    placeholder="VD: http://localhost:11434/v1 hoặc https://your-proxy.com/v1"
                                    className="mt-2 w-full bg-card border border-input rounded-lg px-3 py-1.5 text-xs text-foreground outline-none focus:border-blue-500"
                                />
                            )}
                        </div>
                    </div>

                    {/* ─── SECTION 3: CONNECTED AI ACCOUNTS + LIVE ACTIVITY LOG ─── */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        <div className="lg:col-span-2 space-y-2.5">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                                Tài khoản AI đang kết nối ({assistants.length})
                            </h4>

                            {assistants.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-border bg-muted/10 px-4 py-6 text-center text-xs text-muted-foreground">
                                    Chưa có tài khoản AI nào. Hãy bấm 1 trong 4 thẻ đăng nhập ở trên để kích hoạt ngay.
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    {assistants.map((a) => {
                                        const providerMeta = QUICK_PROVIDERS.find((p) => p.id === a.platform);
                                        const testRes = testResults[a.id];
                                        const isTesting = testingId === a.id;
                                        return (
                                            <div
                                                key={a.id}
                                                className={`rounded-xl border p-3.5 flex flex-col gap-2.5 ${
                                                    a.isDefault ? 'border-blue-500/45 bg-blue-500/5' : 'border-border bg-background/60'
                                                }`}
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <div className="h-8 w-8 rounded-lg bg-muted/70 border border-border flex items-center justify-center shrink-0">
                                                            <AIModelLogo platform={a.platform} className="h-4 w-4" />
                                                        </div>
                                                        <div className="min-w-0">
                                                            <div className="flex items-center gap-1.5">
                                                                <p className="text-xs font-bold text-foreground truncate">{a.name}</p>
                                                                {a.isDefault ? (
                                                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-blue-500/15 text-blue-400 text-[10px] font-bold shrink-0">
                                                                        <Star className="h-2.5 w-2.5 fill-current" /> Chính
                                                                    </span>
                                                                ) : (
                                                                    <span className="px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] shrink-0">
                                                                        Dự phòng
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {testRes && (
                                                                <p className={`text-[10px] font-medium truncate mt-0.5 ${testRes.ok ? 'text-emerald-500' : 'text-red-400'}`}>
                                                                    {testRes.text}
                                                                </p>
                                                            )}
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center gap-1 shrink-0">
                                                        <button
                                                            type="button"
                                                            disabled={isTesting}
                                                            onClick={() => void handleTestAssistant(a.id)}
                                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-medium text-foreground disabled:opacity-50"
                                                        >
                                                            {isTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3 text-emerald-500" />}
                                                            Test
                                                        </button>
                                                        {!a.isDefault && (
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleSetDefault(a)}
                                                                title="Đặt làm AI mặc định"
                                                                className="p-1.5 rounded-lg border border-border bg-card hover:bg-blue-500/10 hover:text-blue-400 text-muted-foreground"
                                                            >
                                                                <Star className="h-3.5 w-3.5" />
                                                            </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={() => void handleDeleteAssistant(a)}
                                                            title="Xoá kết nối AI này"
                                                            className="p-1.5 rounded-lg border border-border bg-card hover:bg-red-500/10 hover:text-red-400 text-muted-foreground"
                                                        >
                                                            <Trash2 className="h-3.5 w-3.5" />
                                                        </button>
                                                    </div>
                                                </div>

                                                {providerMeta && providerMeta.models.length > 0 ? (
                                                    <select
                                                        value={a.model || providerMeta.defaultModel}
                                                        onChange={(e) => void handleChangeModel(a, e.target.value)}
                                                        className="w-full bg-card border border-input rounded-lg px-2 py-1 text-[11px] text-foreground outline-none focus:border-blue-500"
                                                    >
                                                        {!providerMeta.models.some((m) => m.value === a.model) && a.model && (
                                                            <option value={a.model}>{a.model}</option>
                                                        )}
                                                        {providerMeta.models.map((m) => (
                                                            <option key={m.value} value={m.value}>{m.label}</option>
                                                        ))}
                                                    </select>
                                                ) : (
                                                    <div className="text-[10px] text-muted-foreground truncate">
                                                        Model: <code className="px-1.5 py-0.5 rounded bg-muted text-foreground">{a.model || 'auto'}</code>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Live AI Activity Mini-Feed */}
                        <div className="space-y-2.5">
                            <div className="flex items-center justify-between">
                                <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                    <Activity className="h-3.5 w-3.5 text-blue-500" />
                                    Tiến trình AI realtime
                                </h4>
                                <button
                                    type="button"
                                    onClick={() => void loadActivity()}
                                    className="text-[10px] text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                                >
                                    <RefreshCw className="h-3 w-3" /> Làm mới
                                </button>
                            </div>
                            <div className="rounded-xl border border-border bg-background/60 p-3 space-y-2 min-h-[120px]">
                                {activityEntries.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground text-center py-6">
                                        Chưa có hoạt động AI gần đây. Bấm <strong>"Test AI ngay"</strong> ở trên để kiểm tra.
                                    </p>
                                ) : (
                                    activityEntries.slice(0, 4).map((ev, idx) => (
                                        <div key={ev.id || idx} className="flex items-start gap-2 text-[11px] pb-2 border-b border-border/50 last:border-0 last:pb-0">
                                            <span className={`mt-1 h-1.5 w-1.5 rounded-full shrink-0 ${
                                                ev.status === 'error' ? 'bg-red-500' : ev.status === 'running' ? 'bg-blue-500 animate-pulse' : 'bg-emerald-500'
                                            }`} />
                                            <div className="min-w-0 flex-1">
                                                <p className="font-medium text-foreground truncate">{ev.title}</p>
                                                <p className="text-[10px] text-muted-foreground truncate">
                                                    {new Date(ev.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                                    {ev.latencyMs ? ` · ${ev.latencyMs}ms` : ''}
                                                    {ev.tokens ? ` · ${ev.tokens} tokens` : ''}
                                                </p>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                /* ─── AI Self-Learning & Operational Proposals Tab ─── */
                <div className="p-5 space-y-4">
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                Học hàng loạt đa luồng (Tách biệt Zalo / Facebook / Telegram)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {learningStats?.silentTraining?.lastSummary
                                    ? `${learningStats.silentTraining.lastSummary}${learningStats.silentTraining.lastTrainedAt ? ` · Cập nhật lúc ${new Date(learningStats.silentTraining.lastTrainedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}`
                                    : 'Tự động quét hội thoại mỗi 2 phút trong nền — dữ liệu từng kênh được lưu tách biệt hoàn toàn.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={trainingNow}
                            onClick={() => void handleRunSilentTrainingNow(learningChannel)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 text-[11px] font-semibold disabled:opacity-50 shrink-0"
                        >
                            <RefreshCw className={`h-3.5 w-3.5 ${trainingNow ? 'animate-spin' : ''}`} />
                            {trainingNow ? 'Đang học...' : (learningChannel === 'all' ? 'Học hàng loạt ngay' : `Học ${CHANNEL_META[learningChannel].label}`)}
                        </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                        {(['zalo', 'facebook', 'telegram'] as AIChannelKey[]).map((ch) => {
                            const meta = CHANNEL_META[ch];
                            const prog = learningStats?.channelBreakdown?.[ch];
                            const total = prog?.totalThreads ?? 0;
                            const scanned = prog?.scannedThreads ?? 0;
                            const pct = prog?.percent ?? 0;
                            const status = prog?.status || 'idle';
                            const isSelected = learningChannel === ch;
                            return (
                                <div
                                    key={ch}
                                    onClick={() => setLearningChannel((cur) => (cur === ch ? 'all' : ch))}
                                    className={`cursor-pointer rounded-xl border p-3 space-y-2 transition-colors ${
                                        isSelected ? 'border-purple-500 bg-purple-500/10' : `${meta.border} bg-background/60 hover:bg-muted/30`
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full border ${meta.pill}`}>
                                            <ChannelPlatformLogo channel={ch} className="h-3.5 w-3.5 shrink-0" />
                                            {meta.label} riêng
                                        </span>
                                        <span className={`inline-flex items-center gap-1 text-[10px] font-medium ${
                                            status === 'running' ? 'text-amber-400'
                                                : status === 'completed' ? 'text-emerald-400'
                                                    : 'text-muted-foreground'
                                        }`}>
                                            {status === 'running' && <Activity className="h-3 w-3 animate-pulse" />}
                                            {status === 'completed' && <CheckCircle2 className="h-3 w-3" />}
                                            {status === 'running' ? 'Đang học...' : status === 'completed' ? 'Hoàn tất' : 'Theo dõi'}
                                        </span>
                                    </div>
                                    <div>
                                        <div className="flex items-center justify-between text-[11px] mb-1">
                                            <span className="text-foreground font-semibold">{scanned} / {total} hội thoại</span>
                                            <span className="font-bold text-foreground">{pct}%</span>
                                        </div>
                                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                            <div className={`h-full rounded-full transition-all duration-500 ${meta.bar}`} style={{ width: `${Math.min(100, pct)}%` }} />
                                        </div>
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                                        <span>{prog?.totalMemories ?? 0} kiến thức · {prog?.totalMessagesScanned ?? 0} tin</span>
                                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                                            <button type="button" disabled={trainingNow} onClick={() => void handleRunSilentTrainingNow(ch)} className="px-1.5 py-0.5 rounded border border-border hover:bg-muted text-foreground/80 disabled:opacity-40">Quét</button>
                                            <button type="button" disabled={trainingNow} onClick={() => void handleResetChannelTraining(ch)} className="px-1.5 py-0.5 rounded border border-border hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-40">Học lại</button>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={learningStats?.autoLearnEnabled !== false}
                                    onChange={(e) => handleToggleAutoLearn(e.target.checked)}
                                    className="accent-purple-500 w-4 h-4"
                                />
                                Tự động học từ lịch sử hội thoại
                            </label>
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-400">
                                <BookOpen className="h-3 w-3" /> {learningStats?.totalMemories || 0} tri thức
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400">
                                <Repeat className="h-3 w-3" /> {learningStats?.totalReuses || 0} lần dùng lại
                            </span>
                        </div>
                        <button
                            type="button"
                            disabled={proposing}
                            onClick={handleGenerateProposals}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                            <Sparkles className="h-3.5 w-3.5" />
                            {proposing ? 'AI đang phân tích...' : 'AI Tự đề xuất tính năng vận hành'}
                        </button>
                    </div>

                    {proposals.length > 0 && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {proposals.map((p) => {
                                const meta = PROPOSAL_KIND_LABEL[p.kind] || PROPOSAL_KIND_LABEL.knowledge_doc;
                                const applied = appliedIds.has(p.id);
                                return (
                                    <div key={p.id} className="rounded-xl border border-purple-500/30 bg-purple-500/5 p-3 flex flex-col gap-1.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold ${meta.tone}`}>
                                                <ProposalKindIcon kind={p.kind} /> {meta.label}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={applied}
                                                onClick={() => handleApplyProposal(p)}
                                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                                                    applied ? 'bg-emerald-500/15 text-emerald-400 cursor-default' : 'bg-purple-600 hover:bg-purple-500 text-white'
                                                }`}
                                            >
                                                {applied ? <><Check className="h-3 w-3" /> Đã tạo</> : <><Zap className="h-3 w-3" /> Áp dụng</>}
                                            </button>
                                        </div>
                                        <p className="text-xs font-semibold text-foreground">{p.title}</p>
                                        <p className="text-[11px] text-muted-foreground leading-relaxed">{p.reason}</p>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* ─── Lịch sử log tiến trình AI học ─── */}
                    <div className="rounded-xl border border-border bg-background/60 overflow-hidden">
                        <div className="px-3.5 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/20">
                            <div className="flex items-center gap-2">
                                <Activity className="h-3.5 w-3.5 text-emerald-500" />
                                <p className="text-xs font-bold text-foreground">
                                    Lịch sử log tiến trình AI học
                                </p>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-semibold">
                                    {activityEntries.filter((e) => e.kind === 'learning' && (learningChannel === 'all' || e.channel === learningChannel || e.channel === 'system')).length} dòng
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    onClick={() => void loadActivity()}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[10px] font-medium text-muted-foreground hover:text-foreground"
                                >
                                    <RefreshCw className="h-3 w-3" /> Làm mới
                                </button>
                                <button
                                    type="button"
                                    onClick={async () => {
                                        await ipc.ai?.activityClear?.();
                                        await loadActivity();
                                        flash('Đã xoá lịch sử log tiến trình AI.', 'info');
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-card hover:bg-red-500/10 hover:text-red-400 text-[10px] font-medium text-muted-foreground"
                                >
                                    <Trash2 className="h-3 w-3" /> Xoá log
                                </button>
                            </div>
                        </div>
                        <div className="max-h-56 overflow-y-auto divide-y divide-border/50">
                            {(() => {
                                const learningLogs = activityEntries.filter(
                                    (e) =>
                                        e.kind === 'learning' &&
                                        (learningChannel === 'all' || e.channel === learningChannel || e.channel === 'system'),
                                );
                                if (learningLogs.length === 0) {
                                    return (
                                        <p className="text-[11px] text-muted-foreground text-center py-5 px-4">
                                            Chưa có log tiến trình học nào trong phiên này. Bấm <strong>"Học hàng loạt ngay"</strong> ở trên để xem AI quét và ghi log chi tiết theo thời gian thực.
                                        </p>
                                    );
                                }
                                return learningLogs.slice(0, 30).map((ev, idx) => {
                                    const chKey = ev.channel as AIChannelKey;
                                    const chMeta = CHANNEL_META[chKey];
                                    const timeStr = new Date(ev.at).toLocaleString('vi-VN', {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                        second: '2-digit',
                                        day: '2-digit',
                                        month: '2-digit',
                                    });
                                    return (
                                        <div key={ev.id || idx} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs hover:bg-muted/20 transition-colors">
                                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                                <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                                                    ev.status === 'error'
                                                        ? 'bg-red-500'
                                                        : ev.status === 'running'
                                                            ? 'bg-blue-500 animate-pulse'
                                                            : 'bg-emerald-500'
                                                }`} />
                                                <div className="min-w-0 flex-1 space-y-0.5">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${
                                                            chMeta ? chMeta.pill : 'bg-purple-500/15 text-purple-400 border-purple-500/30'
                                                        }`}>
                                                            {chMeta ? chMeta.label : 'Hệ thống'}
                                                        </span>
                                                        <span className="font-semibold text-foreground text-[11px]">{ev.title}</span>
                                                    </div>
                                                    {ev.detail && (
                                                        <p className="text-[11px] text-muted-foreground leading-snug">{ev.detail}</p>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="text-right shrink-0 space-y-0.5">
                                                <p className="text-[10px] font-mono text-muted-foreground">{timeStr}</p>
                                                {typeof ev.latencyMs === 'number' && ev.latencyMs > 0 && (
                                                    <p className="text-[10px] text-emerald-500 font-medium">
                                                        {ev.latencyMs >= 1000 ? `${(ev.latencyMs / 1000).toFixed(1)}s` : `${ev.latencyMs}ms`}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    );
                                });
                            })()}
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Tri thức AI đã học ({memories.length})
                        </p>
                        {memories.length === 0 ? (
                            <p className="text-xs text-muted-foreground py-4 text-center rounded-xl border border-dashed border-border">
                                Chưa có tri thức nào được học. AI sẽ tự động tích lũy khi nhân sự nhắn tin chăm sóc khách hàng.
                            </p>
                        ) : (
                            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                                {memories.slice(0, 30).map((m) => (
                                    <div key={m.id} className="rounded-xl border border-border bg-background/60 p-2.5 text-xs space-y-1">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5">
                                                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                                                    CHANNEL_META[(m.channel as AIChannelKey) || 'zalo']?.pill || CHANNEL_META.zalo.pill
                                                }`}>
                                                    {CHANNEL_META[(m.channel as AIChannelKey) || 'zalo']?.label || 'Zalo'}
                                                </span>
                                                <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px] font-medium">{m.topic}</span>
                                                <span className="text-[10px] text-muted-foreground">Độ tin cậy {Math.round((m.confidence || 0.75) * 100)}%</span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handlePromoteMemory(m.id)}
                                                    className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                                                >
                                                    <Upload className="h-3 w-3" /> Đẩy vào Kho tri thức
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteMemory(m.id)}
                                                    className="inline-flex items-center justify-center text-muted-foreground hover:text-red-400 p-0.5"
                                                >
                                                    <X className="h-3 w-3" />
                                                </button>
                                            </div>
                                        </div>
                                        <p className="text-[11px] text-muted-foreground"><strong className="text-foreground/80">Khách hỏi:</strong> {m.question}</p>
                                        <p className="text-[11px] text-foreground/90"><strong className="text-emerald-400">Trả lời chuẩn:</strong> {m.answer}</p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
