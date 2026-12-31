import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
    ScanSearch,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
    Star,
    Tag,
    Trash2,
    Upload,
    UserCheck,
    X,
    Zap,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import { AIModelLogo, ChannelPlatformLogo } from '@/components/common/icons';

type AIChannelKey = 'zalo' | 'facebook' | 'telegram';
const CHANNEL_META: Record<AIChannelKey, { label: string; pill: string; bar: string; border: string }> = {
    zalo:     { label: 'Zalo',                         pill: 'bg-blue-500/15 text-blue-400 border-blue-500/30',       bar: 'bg-blue-500',   border: 'border-blue-500/25' },
    facebook: { label: 'Facebook (Cá nhân / Fanpage)', pill: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30', bar: 'bg-indigo-500', border: 'border-indigo-500/25' },
    telegram: { label: 'Telegram',                     pill: 'bg-sky-500/15 text-sky-400 border-sky-500/30',          bar: 'bg-sky-500',    border: 'border-sky-500/25' },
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
        label: 'Google Gemini API',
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
        label: 'OpenAI API',
        shortLabel: 'OpenAI',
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
        label: 'Anthropic Claude API',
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
        label: 'OpenRouter API',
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
        label: 'DeepSeek API',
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

function isAccountAssistant(a: any): boolean {
    const p = String(a?.platform || '');
    return p.startsWith('cli_') || (p === 'openrouter' && String(a?.name || '').includes('Đăng nhập'));
}

function formatTimeSafe(ts?: number | string): string {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return 'vừa xong';
    const d = new Date(num);
    if (Number.isNaN(d.getTime())) return 'vừa xong';
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function AIWebLoginPanel({ onAssistantSynced }: { onAssistantSynced?: () => void }) {
    const onAssistantSyncedRef = useRef(onAssistantSynced);
    onAssistantSyncedRef.current = onAssistantSynced;
    const didInitRef = useRef(false);
    const activeZaloId = useAccountStore((s) => s.activeAccountId) || undefined;
    const [tab, setTab] = useState<'account' | 'apikey' | 'learning'>('account');
    const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

    // Connected assistants + live AI runtime/activity state
    const [assistants, setAssistants] = useState<any[]>([]);
    const [cliStatuses, setCliStatuses] = useState<any[]>([]);
    const [activityEntries, setActivityEntries] = useState<any[]>([]);
    const [runtimeInfo, setRuntimeInfo] = useState<any>(null);
    const [scanningAccounts, setScanningAccounts] = useState(false);

    // Live quick test state
    const [liveTesting, setLiveTesting] = useState(false);
    const [liveTestResult, setLiveTestResult] = useState<{ ok: boolean; text: string; latencyMs?: number; needsReloginProvider?: 'codex' | 'claude' | 'gemini' } | null>(null);

    // Per-card busy/test states
    const [testingId, setTestingId] = useState<string | null>(null);
    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [cliBusy, setCliBusy] = useState<{ provider: string; phase: 'installing' | 'waiting' | 'syncing'; authUrl?: string } | null>(null);
    const [oauthState, setOauthState] = useState<'idle' | 'waiting' | 'exchanging' | 'connected' | 'error'>('idle');

    // Separate API Key tab state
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

    const primaryAssistant = useMemo(
        () => assistants.find((a) => a.isDefault && a.enabled) || assistants.find((a) => a.enabled) || null,
        [assistants],
    );

    const accountAssistants = useMemo(() => assistants.filter(isAccountAssistant), [assistants]);
    const apiKeyAssistants = useMemo(() => assistants.filter((a) => !isAccountAssistant(a)), [assistants]);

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

    // Auto-discover existing logged-in AI accounts cleanly (NO infinite re-render loop!)
    const handleAutoDiscoverAccounts = useCallback(async (silent = false) => {
        setScanningAccounts(true);
        try {
            const res = await ipc.ai?.systemAutoSetup?.();
            await Promise.all([loadCliStatuses(), loadAssistants(), loadActivity()]);
            if (!silent) {
                onAssistantSyncedRef.current?.();
                flash(res?.message || 'Đã quét và đồng bộ tài khoản AI có sẵn trên máy!', res?.success ? 'success' : 'info');
            }
        } finally {
            setScanningAccounts(false);
        }
    }, [flash, loadActivity, loadAssistants, loadCliStatuses]);

    useEffect(() => {
        if (!didInitRef.current) {
            didInitRef.current = true;
            void handleAutoDiscoverAccounts(true);
        }
        const poll = setInterval(() => {
            void loadActivity();
        }, 8000);
        return () => clearInterval(poll);
    }, [handleAutoDiscoverAccounts, loadActivity]);

    useEffect(() => {
        void loadLearning();
    }, [loadLearning]);

    // Subscribe to real-time OAuth, CLI Auth, Activity, and Training events
    useEffect(() => {
        const unsubOAuth = (window as any).electronAPI?.on?.('ai:oauthUpdated', (payload: any) => {
            if (!payload?.status) return;
            setOauthState(payload.status);
            if (payload.status === 'connected') {
                flash('Đăng nhập tài khoản AI thành công! Đã tự động kích hoạt và bắt đầu chạy.', 'success');
                setLiveTestResult(null);
                void loadAssistants();
                void loadActivity();
                onAssistantSyncedRef.current?.();
            } else if (payload.status === 'error') {
                flash(payload.error || 'Đăng nhập AI chưa hoàn tất.', 'error');
            }
        });

        const unsubCliAuth = (window as any).electronAPI?.on?.('ai:cliAuthUpdated', async (payload: any) => {
            if (!payload?.provider) return;
            if (payload.status === 'installing') {
                setCliBusy({ provider: payload.provider, phase: 'installing' });
                flash(payload.message || 'Đang tự động cài công cụ đăng nhập...', 'info');
            } else if (payload.status === 'waiting') {
                setCliBusy({ provider: payload.provider, phase: 'waiting' });
            } else if (payload.status === 'connected') {
                setCliBusy(null);
                await loadCliStatuses();
                const syncRes = await ipc.ai?.cliSyncAssistant?.({
                    provider: payload.provider,
                    modelId: 'auto',
                    setAsDefault: true,
                });
                if (syncRes?.success) {
                    flash(`Đã nhận tài khoản ${String(payload.provider).toUpperCase()} thành công — AI đang hoạt động và tự học!`, 'success');
                    setLiveTestResult(null);
                    await loadAssistants();
                    await loadActivity();
                    onAssistantSyncedRef.current?.();
                }
            } else if (payload.status === 'error') {
                setCliBusy(null);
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
    }, [flash, loadActivity, loadAssistants, loadCliStatuses]);

    // ─── Live AI Quick Test ──────────────────────────────────────────────────
    const handleLiveQuickTest = async () => {
        if (!primaryAssistant) {
            flash('Chưa có tài khoản AI nào. Hãy đăng nhập 1 chạm hoặc thêm API Key bên dưới!', 'error');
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
                setLiveTestResult({ ok: false, text: errText, latencyMs: ms, needsReloginProvider });
            }
            void loadActivity();
        } catch (err: any) {
            setLiveTestResult({ ok: false, text: err?.message || 'Lỗi kết nối AI.' });
        } finally {
            setLiveTesting(false);
        }
    };

    // ─── Account Login Handlers (Zero WebView, Real Browser OAuth) ───────────
    const handleBrowserAccountLogin = async (provider: 'codex' | 'claude' | 'gemini') => {
        if (!ipc.ai?.cliStartBrowserLogin) return;
        setCliBusy({ provider, phase: 'waiting' });
        const res = await ipc.ai.cliStartBrowserLogin(provider);
        if (!res?.success) {
            setCliBusy(null);
            flash(res?.error || `Không thể mở đăng nhập ${provider.toUpperCase()}.`, 'error');
        } else {
            if (res.verificationUrl) {
                setCliBusy({ provider, phase: 'waiting', authUrl: res.verificationUrl });
            }
            flash(res.message || `Đã mở trình duyệt thật để đăng nhập ${provider.toUpperCase()} — Zago Care sẽ tự động nhận ngay khi xác nhận xong!`, 'info');
        }
    };

    const handleCliLogout = async (provider: 'codex' | 'claude' | 'gemini') => {
        await ipc.ai?.cliLogout?.(provider);
        await loadCliStatuses();
        flash(`Đã đăng xuất tài khoản ${provider.toUpperCase()}.`, 'info');
    };

    const handleSyncCli = async (provider: 'codex' | 'claude' | 'gemini', defaultModel?: string) => {
        setCliBusy({ provider, phase: 'syncing' });
        try {
            const res = await ipc.ai?.cliSyncAssistant?.({ provider, modelId: defaultModel || 'auto', setAsDefault: true });
            if (res?.success) {
                flash(`Đã kích hoạt tài khoản ${provider.toUpperCase()} làm AI chính — sẵn sàng chạy và tự học!`, 'success');
                setLiveTestResult(null);
                await loadAssistants();
                await loadActivity();
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'Chưa thể kích hoạt.', 'error');
            }
        } finally {
            setCliBusy(null);
        }
    };

    const handleStartOAuth = async () => {
        if (!ipc.ai?.oauthStart) return;
        setOauthState('waiting');
        const res = await ipc.ai.oauthStart();
        if (!res?.success) {
            setOauthState('error');
            flash(res?.error || 'Không thể mở trang đăng nhập.', 'error');
        } else {
            flash('Đã mở trình duyệt thật — bấm tiếp tục với Google/Email để tự động kết nối!', 'info');
        }
    };

    const handleCancelOAuth = async () => {
        await ipc.ai?.oauthCancel?.();
        setOauthState('idle');
    };

    // ─── Separate API Key Connect Handler ────────────────────────────────────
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
                flash(`Đã kết nối API Key ${res.label} (${res.model}) · ${res.latencyMs || 0}ms!`, 'success');
                await loadAssistants();
                await loadActivity();
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'API Key chưa hợp lệ hoặc không kết nối được.', 'error');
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

    const renderAssistantCard = (a: any) => {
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
                                        <Star className="h-2.5 w-2.5 fill-current" /> Đang chạy chính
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
                                title="Đặt làm AI chính"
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
    };

    return (
        <div className="mb-6 rounded-2xl border border-border bg-card shadow-sm overflow-hidden">
            {/* ─── LIVE AI STATUS & ACTIVITY PULSE BAR ─── */}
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
                                            : 'Chưa kết nối AI — Đăng nhập Tài khoản AI hoặc dán API Key bên dưới'}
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
                                    Gần nhất ({formatTimeSafe(activityEntries[0].ts || activityEntries[0].at)}):{' '}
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

            {/* ─── 3 SEPARATED TABS: ACCOUNT LOGIN | API KEY | AI SELF-LEARNING ─── */}
            <div className="px-5 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3 bg-muted/15">
                <div className="flex flex-wrap items-center gap-1.5 bg-muted/50 p-1 rounded-xl border border-border/70">
                    <button
                        type="button"
                        onClick={() => setTab('account')}
                        className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'account' ? 'bg-blue-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <UserCheck className="h-3.5 w-3.5" />
                        Đăng nhập Tài khoản AI
                        {accountAssistants.length > 0 && (
                            <span className={`px-1.5 rounded-full text-[10px] font-bold ${
                                tab === 'account' ? 'bg-white/20 text-white' : 'bg-emerald-500/15 text-emerald-500'
                            }`}>
                                {accountAssistants.length}
                            </span>
                        )}
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('apikey')}
                        className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'apikey' ? 'bg-emerald-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <KeyRound className="h-3.5 w-3.5" />
                        Kết nối API Key (Riêng)
                        {apiKeyAssistants.length > 0 && (
                            <span className={`px-1.5 rounded-full text-[10px] font-bold ${
                                tab === 'apikey' ? 'bg-white/20 text-white' : 'bg-emerald-500/15 text-emerald-500'
                            }`}>
                                {apiKeyAssistants.length}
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
                        AI Tự học & Lịch sử Log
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

            {tab === 'account' && (
                /* ─── TAB 1: DIRECT ACCOUNT LOGIN (NO API KEY · NO WEBVIEW) ─── */
                <div className="p-5 space-y-5">
                    <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                            <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                                Đăng nhập bằng Tài khoản có sẵn qua Trình duyệt thật (Không WebView · Không cần API Key)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                Nếu máy đã đăng nhập sẵn ChatGPT / Google Gemini / Claude, Zago Care sẽ <strong>tự động nhận diện</strong>, kích hoạt làm AI chính và tự học ngay lập tức.
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={scanningAccounts}
                            onClick={() => void handleAutoDiscoverAccounts(false)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-500 text-xs font-bold disabled:opacity-50 shrink-0"
                        >
                            {scanningAccounts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                            Quét tài khoản có sẵn trên máy
                        </button>
                    </div>

                    {cliBusy && (
                        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs text-foreground">
                                <Loader2 className="h-4 w-4 animate-spin text-emerald-500 shrink-0" />
                                <span>
                                    {cliBusy.phase === 'installing'
                                        ? `Đang tự cài công cụ đăng nhập ${cliBusy.provider.toUpperCase()}... (khoảng 15–30 giây)`
                                        : cliBusy.phase === 'syncing'
                                            ? `Đang đồng bộ tài khoản ${cliBusy.provider.toUpperCase()} vào Zago Care...`
                                            : `Đang chờ bạn xác nhận đăng nhập ${cliBusy.provider.toUpperCase()} trên trình duyệt thật — Zago Care sẽ tự nhận ngay khi xong!`}
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                {cliBusy.authUrl && (
                                    <button
                                        type="button"
                                        onClick={() => openExternalUrl(cliBusy.authUrl!)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                                    >
                                        <ExternalLink className="h-3 w-3" /> Mở lại trình duyệt
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => {
                                        setCliBusy(null);
                                        void handleAutoDiscoverAccounts(false);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border bg-card hover:bg-muted text-[11px] font-semibold text-foreground"
                                >
                                    <RefreshCw className="h-3 w-3" /> Đã xong? Kiểm tra ngay
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setCliBusy(null)}
                                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
                                    title="Đóng thông báo chờ"
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            </div>
                        </div>
                    )}

                    {/* 4 Pure Account Login Cards (Zero API Key redirects!) */}
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                        {/* Card 1: ChatGPT Account (OpenAI) */}
                        <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/5 p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="h-9 w-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
                                        <AIModelLogo platform="openai" className="h-5 w-5" />
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                        codexCli?.loggedIn
                                            ? 'bg-emerald-500/20 text-emerald-500'
                                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                    }`}>
                                        {codexCli?.loggedIn ? 'Đã nhận tài khoản' : 'Không cần cài đặt'}
                                    </span>
                                </div>
                                <p className="text-sm font-bold text-foreground">Tài khoản ChatGPT</p>
                                <p className="text-[11px] text-muted-foreground leading-snug">
                                    Đăng nhập trực tiếp tài khoản <strong>ChatGPT Free / Plus / Pro</strong> qua trình duyệt thật (OAuth chính chủ OpenAI, không WebView).
                                </p>
                            </div>
                            <div className="flex gap-1.5">
                                {codexCli?.loggedIn ? (
                                    <>
                                        <button
                                            type="button"
                                            disabled={cliBusy?.provider === 'codex'}
                                            onClick={() => void handleSyncCli('codex', codexCli.defaultModel)}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                                        >
                                            {cliBusy?.provider === 'codex' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                                            Kích hoạt ngay
                                        </button>
                                        <button
                                            type="button"
                                            disabled={cliBusy?.provider === 'codex'}
                                            onClick={() => void handleBrowserAccountLogin('codex')}
                                            title="Đăng nhập lại / Đổi tài khoản ChatGPT"
                                            className="p-2 rounded-xl border border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground"
                                        >
                                            <RefreshCw className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void handleCliLogout('codex')}
                                            title="Đăng xuất tài khoản ChatGPT"
                                            className="p-2 rounded-xl border border-border bg-card hover:bg-red-500/10 hover:text-red-400 text-muted-foreground"
                                        >
                                            <LogOut className="h-3.5 w-3.5" />
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={cliBusy?.provider === 'codex'}
                                        onClick={() => void handleBrowserAccountLogin('codex')}
                                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50"
                                    >
                                        {cliBusy?.provider === 'codex' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                        {cliBusy?.provider === 'codex'
                                            ? (cliBusy.phase === 'installing' ? 'Đang cài tự động...' : 'Chờ trình duyệt...')
                                            : 'Đăng nhập ChatGPT'}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Card 2: Google Gemini Account */}
                        <div className="rounded-2xl border border-blue-500/35 bg-blue-500/5 p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="h-9 w-9 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center">
                                        <AIModelLogo platform="gemini" className="h-5 w-5" />
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                        geminiCli?.loggedIn
                                            ? 'bg-emerald-500/20 text-emerald-500'
                                            : 'bg-blue-500/15 text-blue-500'
                                    }`}>
                                        {geminiCli?.loggedIn ? 'Đã nhận tài khoản' : 'Tài khoản Google'}
                                    </span>
                                </div>
                                <p className="text-sm font-bold text-foreground">Tài khoản Google Gemini</p>
                                <p className="text-[11px] text-muted-foreground leading-snug">
                                    Đăng nhập bằng tài khoản <strong>Google / Gmail</strong> có sẵn qua trình duyệt thật (miễn phí hạn mức cao từ Google).
                                </p>
                            </div>
                            <div className="flex gap-1.5">
                                {geminiCli?.loggedIn ? (
                                    <>
                                        <button
                                            type="button"
                                            disabled={cliBusy?.provider === 'gemini'}
                                            onClick={() => void handleSyncCli('gemini', geminiCli.defaultModel)}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-50"
                                        >
                                            <CheckCircle2 className="h-3.5 w-3.5" /> Kích hoạt ngay
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void handleCliLogout('gemini')}
                                            title="Đăng xuất Google Gemini"
                                            className="p-2 rounded-xl border border-border bg-card hover:bg-red-500/10 hover:text-red-400 text-muted-foreground"
                                        >
                                            <LogOut className="h-3.5 w-3.5" />
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={cliBusy?.provider === 'gemini'}
                                        onClick={() => void handleBrowserAccountLogin('gemini')}
                                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-50"
                                    >
                                        {cliBusy?.provider === 'gemini' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                        {cliBusy?.provider === 'gemini'
                                            ? (cliBusy.phase === 'installing' ? 'Đang cài tự động...' : 'Chờ trình duyệt...')
                                            : 'Đăng nhập Google Gemini'}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Card 3: Claude Account (Anthropic) */}
                        <div className="rounded-2xl border border-amber-500/35 bg-amber-500/5 p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
                                        <AIModelLogo platform="claude" className="h-5 w-5" />
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                        claudeCli?.loggedIn
                                            ? 'bg-emerald-500/20 text-emerald-500'
                                            : 'bg-muted text-muted-foreground'
                                    }`}>
                                        {claudeCli?.loggedIn ? 'Đã nhận tài khoản' : 'Chưa đăng nhập'}
                                    </span>
                                </div>
                                <p className="text-sm font-bold text-foreground">Tài khoản Claude</p>
                                <p className="text-[11px] text-muted-foreground leading-snug">
                                    Đăng nhập trực tiếp tài khoản <strong>Claude Pro / Max</strong> qua trình duyệt thật, tự động đồng bộ vào Zago Care.
                                </p>
                            </div>
                            <div className="flex gap-1.5">
                                {claudeCli?.loggedIn ? (
                                    <>
                                        <button
                                            type="button"
                                            disabled={cliBusy?.provider === 'claude'}
                                            onClick={() => void handleSyncCli('claude', claudeCli.defaultModel)}
                                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                                        >
                                            <CheckCircle2 className="h-3.5 w-3.5" /> Kích hoạt ngay
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void handleCliLogout('claude')}
                                            title="Đăng xuất Claude"
                                            className="p-2 rounded-xl border border-border bg-card hover:bg-red-500/10 hover:text-red-400 text-muted-foreground"
                                        >
                                            <LogOut className="h-3.5 w-3.5" />
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={cliBusy?.provider === 'claude'}
                                        onClick={() => void handleBrowserAccountLogin('claude')}
                                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold disabled:opacity-50"
                                    >
                                        {cliBusy?.provider === 'claude' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogIn className="h-3.5 w-3.5" />}
                                        {cliBusy?.provider === 'claude'
                                            ? (cliBusy.phase === 'installing' ? 'Đang cài tự động...' : 'Chờ trình duyệt...')
                                            : 'Đăng nhập Claude'}
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Card 4: OpenRouter 1-Click Account Sign-In */}
                        <div className="rounded-2xl border border-indigo-500/35 bg-indigo-500/5 p-4 flex flex-col justify-between gap-3">
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="h-9 w-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                                        <AIModelLogo platform="openrouter" className="h-5 w-5" />
                                    </div>
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400">
                                        Không cần cài đặt
                                    </span>
                                </div>
                                <p className="text-sm font-bold text-foreground">Tài khoản Google / Email</p>
                                <p className="text-[11px] text-muted-foreground leading-snug">
                                    Đăng nhập 1 chạm qua <strong>OpenRouter OAuth</strong> trên trình duyệt thật — dùng chung GPT, Gemini, Claude, DeepSeek.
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

                    {/* Connected Account Assistants + Live Activity Feed */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        <div className="lg:col-span-2 space-y-2.5">
                            <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <UserCheck className="h-3.5 w-3.5 text-emerald-500" />
                                Tài khoản AI đã nhận diện & đang chạy ({accountAssistants.length})
                            </h4>
                            {accountAssistants.length === 0 ? (
                                <div className="rounded-xl border border-dashed border-border bg-muted/10 px-4 py-6 text-center text-xs text-muted-foreground">
                                    Chưa có tài khoản AI nào được kích hoạt. Bấm <strong>"Đăng nhập ChatGPT / Google Gemini / Claude"</strong> ở trên để liên kết trong 1 chạm.
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    {accountAssistants.map(renderAssistantCard)}
                                </div>
                            )}
                        </div>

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
                                        Chưa có hoạt động AI gần đây. Bấm <strong>"Test AI ngay"</strong> để kiểm tra.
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
                                                    {formatTimeSafe(ev.ts || ev.at)}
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
            )}

            {tab === 'apikey' && (
                /* ─── TAB 2: SEPARATE API KEY CONNECTION ─── */
                <div className="p-5 space-y-5">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                    <KeyRound className="h-4 w-4 text-emerald-500" />
                                    Kết nối riêng bằng API Key (Tự nhận diện hãng · Tự test trước khi lưu)
                                </p>
                                <p className="text-[11px] text-muted-foreground mt-0.5">
                                    Dành cho người dùng có sẵn API Key (hoặc lấy miễn phí Google Gemini API trong 15 giây). Hoàn toàn tách biệt với mục Đăng nhập Tài khoản AI.
                                </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1">
                                {QUICK_PROVIDERS.map((p) => (
                                    <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => {
                                            setSelectedProviderId(p.id);
                                            openExternalUrl(p.keyUrl);
                                        }}
                                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                                            selectedProviderId === p.id
                                                ? 'border-emerald-500 bg-emerald-600 text-white'
                                                : 'border-border bg-card hover:bg-muted text-muted-foreground hover:text-foreground'
                                        }`}
                                    >
                                        <AIModelLogo platform={p.id} className="h-3 w-3" />
                                        Lấy Key {p.shortLabel}
                                        <ExternalLink className="h-2.5 w-2.5 opacity-75" />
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
                                className="flex-1 min-w-0 bg-card border border-input rounded-xl px-3.5 py-2 text-xs text-foreground outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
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
                                {connectingKey ? 'Đang test...' : apiKeyInput.trim() ? 'Kết nối API Key' : 'Dán & Kết nối'}
                            </button>
                        </div>

                        <div>
                            <button
                                type="button"
                                onClick={() => setShowAdvanced((v) => !v)}
                                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                            >
                                <SlidersHorizontal className="h-3 w-3" />
                                Base URL / Proxy tuỳ chỉnh (Ollama, 9Router, API nội bộ...)
                                {showAdvanced ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            </button>
                            {showAdvanced && (
                                <input
                                    value={customBaseUrl}
                                    onChange={(e) => setCustomBaseUrl(e.target.value)}
                                    placeholder="VD: http://localhost:11434/v1 hoặc https://your-proxy.com/v1"
                                    className="mt-2 w-full bg-card border border-input rounded-lg px-3 py-1.5 text-xs text-foreground outline-none focus:border-emerald-500"
                                />
                            )}
                        </div>
                    </div>

                    <div className="space-y-2.5">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                            <KeyRound className="h-3.5 w-3.5 text-emerald-500" />
                            Model API Key đã kết nối ({apiKeyAssistants.length})
                        </h4>
                        {apiKeyAssistants.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-border bg-muted/10 px-4 py-6 text-center text-xs text-muted-foreground">
                                Chưa có API Key nào được thêm. Dán mã API ở trên nếu bạn muốn dùng API Key riêng hoặc làm model dự phòng.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                {apiKeyAssistants.map(renderAssistantCard)}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {tab === 'learning' && (
                /* ─── TAB 3: AI SELF-LEARNING & LOG HISTORY ─── */
                <div className="p-5 space-y-4">
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                Tự động âm thầm học 100% hội thoại (50.000 tin/tài khoản · Tách biệt Zalo / Facebook / Telegram)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {learningStats?.silentTraining?.lastSummary
                                    ? `${learningStats.silentTraining.lastSummary}${learningStats.silentTraining.lastTrainedAt ? ` · Cập nhật lúc ${new Date(learningStats.silentTraining.lastTrainedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}`
                                    : 'Tự động quét hội thoại mỗi 2 phút trong nền — không cần hỏi ý kiến, dữ liệu từng kênh tách biệt hoàn toàn.'}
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

                    {/* Lịch sử log tiến trình AI học */}
                    <div className="rounded-xl border border-border bg-background/60 overflow-hidden">
                        <div className="px-3.5 py-2.5 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/20">
                            <div className="flex items-center gap-2">
                                <Activity className="h-3.5 w-3.5 text-emerald-500" />
                                <p className="text-xs font-bold text-foreground">Lịch sử log tiến trình AI học</p>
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
                                            Chưa có log tiến trình học nào trong phiên này. Bấm <strong>"Học hàng loạt ngay"</strong> để xem AI quét và ghi log chi tiết theo thời gian thực.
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
                                        <div key={ev.id || idx} className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs hover:bg-muted/20">
                                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                                                <span className={`mt-1.5 h-2 w-2 rounded-full shrink-0 ${
                                                    ev.status === 'error' ? 'bg-red-500' : ev.status === 'running' ? 'bg-blue-500 animate-pulse' : 'bg-emerald-500'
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
                                                    {ev.detail && <p className="text-[11px] text-muted-foreground leading-snug">{ev.detail}</p>}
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
