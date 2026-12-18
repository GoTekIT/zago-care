import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import {
    BookOpenIcon,
    BotIcon,
    BrainIcon,
    CheckIcon,
    CloseIcon,
    CookieIcon,
    CpuIcon,
    ExternalLinkIcon,
    FlaskIcon,
    KeyIcon,
    LightningIcon,
    LockIcon,
    MegaphoneIcon,
    RefreshIcon,
    RepeatIcon,
    SparklesIcon,
    TagIcon,
    UploadIcon,
    UserIcon,
} from '@/components/common/icons';

interface WebSession {
    provider: 'claude' | 'gemini' | 'codex' | 'chatgpt';
    platformId: string;
    label: string;
    url: string;
    loggedIn: boolean;
    accountLabel: string;
    planLabel: string;
    models: Array<{ id: string; label: string; badge?: string }>;
    selectedModel: string;
    lastCheckedAt: number;
}

const PROVIDER_STYLE: Record<string, { badgeBg: string; title: string; subtitle: string }> = {
    claude:  { badgeBg: 'bg-amber-600',   title: 'Claude (Anthropic)',      subtitle: 'claude.ai · Free / Pro / Max' },
    gemini:  { badgeBg: 'bg-blue-600',    title: 'Google Gemini',           subtitle: 'gemini.google.com · Free / Pro' },
    codex:   { badgeBg: 'bg-slate-700',   title: 'Codex (OpenAI)',          subtitle: 'chatgpt.com/codex · Plus / Pro / Team' },
    chatgpt: { badgeBg: 'bg-emerald-600', title: 'ChatGPT (OpenAI)',        subtitle: 'chatgpt.com · Free / Plus / Pro' },
};

function ProviderGlyph({ provider }: { provider: string }) {
    if (provider === 'gemini') return <SparklesIcon className="h-4 w-4" />;
    if (provider === 'codex') return <CpuIcon className="h-4 w-4" />;
    if (provider === 'claude') return <BrainIcon className="h-4 w-4" />;
    return <BotIcon className="h-4 w-4" />;
}

const QUICK_API_PLATFORMS = [
    { id: 'openai',     label: 'OpenAI / Codex API', defaultModel: 'gpt-5.4-mini' },
    { id: 'claude',     label: 'Anthropic Claude API', defaultModel: 'claude-4.6-sonnet-20260301' },
    { id: 'gemini',     label: 'Google Gemini API', defaultModel: 'gemini-3.5-flash' },
    { id: 'deepseek',   label: 'DeepSeek API', defaultModel: 'deepseek-flash' },
    { id: 'openrouter', label: 'OpenRouter API', defaultModel: 'openrouter/auto' },
];

const PROPOSAL_KIND_LABEL: Record<string, { label: string; tone: string }> = {
    quick_reply: { label: 'Tin nhắn nhanh', tone: 'bg-emerald-500/15 text-emerald-400' },
    knowledge_doc: { label: 'Kho tri thức SOP', tone: 'bg-blue-500/15 text-blue-400' },
    campaign_template: { label: 'Mẫu chiến dịch', tone: 'bg-purple-500/15 text-purple-400' },
    label: { label: 'Nhãn khách hàng', tone: 'bg-amber-500/15 text-amber-400' },
};

function ProposalKindIcon({ kind }: { kind: string }) {
    if (kind === 'quick_reply') return <LightningIcon className="h-3 w-3" />;
    if (kind === 'campaign_template') return <MegaphoneIcon className="h-3 w-3" />;
    if (kind === 'label') return <TagIcon className="h-3 w-3" />;
    return <BookOpenIcon className="h-3 w-3" />;
}

export default function AIWebLoginPanel({ onAssistantSynced }: { onAssistantSynced?: () => void }) {
    const activeZaloId = useAccountStore((s) => s.activeAccountId) || undefined;
    const [tab, setTab] = useState<'login' | 'learning'>('login');
    const [sessions, setSessions] = useState<WebSession[]>([]);
    const [busyProvider, setBusyProvider] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    // Self-learning & AI proposals state
    const [memories, setMemories] = useState<any[]>([]);
    const [learningStats, setLearningStats] = useState<any>(null);
    const [proposals, setProposals] = useState<any[]>([]);
    const [proposing, setProposing] = useState(false);
    const [appliedIds, setAppliedIds] = useState<Set<string>>(new Set());

    // Quick API model connect state
    const [apiPlatform, setApiPlatform] = useState('openai');
    const [apiModel, setApiModel] = useState('gpt-5.4-mini');
    const [apiKey, setApiKey] = useState('');
    const [apiBaseUrl, setApiBaseUrl] = useState('');
    const [savingApi, setSavingApi] = useState(false);

    // Inline cookie import (prevents external Cloudflare BrowserWindow loops)
    const [cookieProvider, setCookieProvider] = useState<'claude' | 'gemini' | 'codex' | 'chatgpt' | null>(null);
    const [cookieText, setCookieText] = useState('');
    const [importingCookie, setImportingCookie] = useState(false);
    const [trainingNow, setTrainingNow] = useState(false);

    const flash = (msg: string) => {
        setNotice(msg);
        setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 4500);
    };

    const loadSessions = useCallback(async () => {
        try {
            const res = await ipc.ai?.webListSessions?.();
            if (res?.success && Array.isArray(res.sessions)) setSessions(res.sessions);
        } catch {}
    }, []);

    const loadLearning = useCallback(async () => {
        try {
            const res = await ipc.ai?.learningList?.({ limit: 80 });
            if (res?.success) {
                setMemories(res.memories || []);
                setLearningStats(res.stats || null);
            }
        } catch {}
    }, []);

    useEffect(() => {
        void loadSessions();
        void loadLearning();
    }, [loadSessions, loadLearning]);

    const handleRunSilentTrainingNow = async () => {
        if (trainingNow || !ipc.ai?.learningTrainNow) return;
        setTrainingNow(true);
        try {
            const res = await ipc.ai.learningTrainNow();
            await loadLearning();
            if (res?.success) {
                flash(`Đã training ngầm xong (${res.scannedThreads} hội thoại · học thêm ${res.learnedCount} tình huống mới)`);
            } else {
                flash(res?.error || 'Không thể chạy quét training');
            }
        } finally {
            setTrainingNow(false);
        }
    };

    const handleImportCookies = async () => {
        if (!cookieProvider || !cookieText.trim() || importingCookie || !ipc.ai?.webImportCookies) return;
        setImportingCookie(true);
        try {
            const res = await ipc.ai.webImportCookies({ provider: cookieProvider, rawCookies: cookieText });
            if (res?.success) {
                setCookieText('');
                setCookieProvider(null);
                await loadSessions();
                flash(`Đã nạp ${res.importedCount} cookie cho ${PROVIDER_STYLE[cookieProvider].title} (không cần mở popup trình duyệt)`);
            } else {
                flash(res?.error || 'Không nạp được cookie');
            }
        } finally {
            setImportingCookie(false);
        }
    };

    useEffect(() => {
        if (!ipc.on) return;
        const off = ipc.on('ai:webSessionUpdated', () => {
            void loadSessions();
        });
        return () => { if (typeof off === 'function') off(); };
    }, [loadSessions]);

    const handleOpenLogin = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        setBusyProvider(provider);
        try {
            const res = await ipc.ai?.webOpenLogin?.(provider);
            if (!res?.success) flash(res?.error || 'Không mở được cửa sổ đăng nhập');
            else flash(`Đã mở cửa sổ đăng nhập ${PROVIDER_STYLE[provider].title}. Sau khi đăng nhập xong hệ thống sẽ tự nhận diện model.`);
        } finally {
            setBusyProvider(null);
        }
    };

    const handleDetectModels = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        setBusyProvider(provider);
        try {
            const res = await ipc.ai?.webDetectModels?.(provider);
            if (res?.success && res.session) {
                await loadSessions();
                flash(`Đã quét ${res.session.models?.length || 0} model cho ${PROVIDER_STYLE[provider].title}`);
            } else {
                flash(res?.error || 'Không quét được model');
            }
        } finally {
            setBusyProvider(null);
        }
    };

    const handleSelectModel = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt', modelId: string) => {
        await ipc.ai?.webSetModel?.(provider, modelId);
        await loadSessions();
    };

    const handleSyncAssistant = async (s: WebSession) => {
        setBusyProvider(s.provider);
        try {
            const res = await ipc.ai?.webSyncAssistant?.({
                provider: s.provider,
                modelId: s.selectedModel,
                setAsDefault: true,
            });
            if (res?.success) {
                flash(`Đã đồng bộ ${PROVIDER_STYLE[s.provider].title} (${s.selectedModel}) làm Trợ lý AI mặc định`);
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'Không đồng bộ được trợ lý');
            }
        } finally {
            setBusyProvider(null);
        }
    };

    const handleLogout = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        setBusyProvider(provider);
        try {
            await ipc.ai?.webLogout?.(provider);
            await loadSessions();
            flash(`Đã đăng xuất ${PROVIDER_STYLE[provider].title}`);
        } finally {
            setBusyProvider(null);
        }
    };

    const handleTestWebSession = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        setBusyProvider(provider);
        try {
            const res = await ipc.ai?.webTestSession?.(provider);
            if (res?.success) {
                flash(`${PROVIDER_STYLE[provider].title} hoạt động tốt (${res.latencyMs}ms · model: ${res.model}): "${res.sample}"`);
            } else {
                flash(`${PROVIDER_STYLE[provider].title} chưa phản hồi: ${res?.error || 'Kiểm tra lại đăng nhập'}`);
            }
        } finally {
            setBusyProvider(null);
        }
    };

    const handleQuickSaveApiModel = async () => {
        if (!apiKey.trim() || savingApi) return;
        setSavingApi(true);
        try {
            const meta = QUICK_API_PLATFORMS.find((p) => p.id === apiPlatform);
            const res = await ipc.ai?.saveAssistant?.({
                name: `${meta?.label || apiPlatform} (${apiModel.trim() || meta?.defaultModel || 'auto'})`,
                platform: apiPlatform,
                model: apiModel.trim() || meta?.defaultModel || 'gpt-5.4-mini',
                apiKey: apiKey.trim(),
                baseUrl: apiBaseUrl.trim() || undefined,
                enabled: true,
                isDefault: true,
                systemPrompt: 'Bạn là trợ lý AI vận hành CSKH & CRM chuyên nghiệp, trả lời ngắn gọn bằng tiếng Việt.',
                temperature: 0.5,
                maxTokens: 1400,
                contextMessageCount: 20,
            });
            if (res?.success) {
                setApiKey('');
                flash(`Đã kết nối API Model ${apiModel} làm Trợ lý AI mặc định toàn hệ thống`);
                onAssistantSynced?.();
            } else {
                flash(res?.error || 'Không lưu được API Model');
            }
        } finally {
            setSavingApi(false);
        }
    };

    const handleToggleAutoLearn = async (enabled: boolean) => {
        await ipc.ai?.learningSetAutoLearn?.(enabled);
        await loadLearning();
    };

    const handleGenerateProposals = async () => {
        setProposing(true);
        try {
            const res = await ipc.ai?.learningProposeActions?.({ zaloId: activeZaloId });
            if (res?.success) {
                setProposals(res.proposals || []);
                flash(`AI đã phân tích vận hành và đề xuất ${res.proposals?.length || 0} tính năng có thể tự tạo ngay`);
            } else {
                flash(res?.error || 'Chưa tạo được đề xuất');
            }
        } finally {
            setProposing(false);
        }
    };

    const handleApplyProposal = async (p: any) => {
        const res = await ipc.ai?.learningApplyProposal?.({
            kind: p.kind,
            payload: p.payload,
            zaloId: activeZaloId,
        });
        if (res?.success) {
            setAppliedIds((prev) => new Set(prev).add(p.id));
            flash(res.message);
        } else {
            flash(res?.message || 'Không áp dụng được đề xuất');
        }
    };

    const handlePromoteMemory = async (id: number) => {
        const res = await ipc.ai?.learningPromoteToKb?.({ id });
        if (res?.success) {
            flash('Đã đẩy tri thức vào Kho tri thức RAG chính thức');
            await loadLearning();
        }
    };

    const handleDeleteMemory = async (id: number) => {
        await ipc.ai?.learningDelete?.({ id });
        await loadLearning();
    };

    return (
        <div className="mb-6 rounded-2xl border border-border bg-card/80 overflow-hidden">
            {/* Header + Tabs */}
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 bg-muted/20">
                <div className="flex items-center gap-1.5">
                    <button
                        type="button"
                        onClick={() => setTab('login')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            tab === 'login' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                        }`}
                    >
                        <LockIcon className="h-3.5 w-3.5" />
                        Đăng nhập Tài khoản AI (Không cần API)
                    </button>
                    <button
                        type="button"
                        onClick={() => { setTab('learning'); void loadLearning(); }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            tab === 'learning' ? 'bg-purple-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-muted'
                        }`}
                    >
                        <BrainIcon className="h-3.5 w-3.5" />
                        AI Tự học & Tự tạo Tính năng ({learningStats?.totalMemories || memories.length})
                    </button>
                </div>
                {notice && (
                    <span className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2.5 py-1">
                        {notice}
                    </span>
                )}
            </div>

            {tab === 'login' ? (
                <div className="p-4 space-y-4">
                    <p className="text-xs text-muted-foreground">
                        Đăng nhập trực tiếp tài khoản <strong className="text-foreground">Claude</strong>, <strong className="text-foreground">Google Gemini</strong>, <strong className="text-foreground">OpenAI Codex</strong>, <strong className="text-foreground">ChatGPT</strong> (không cần API key) <em>hoặc</em> nhập <strong className="text-foreground">API Model</strong> bên dưới để dùng AI xuyên suốt toàn hệ thống (Chat, Chiến dịch CRM, Báo cáo, AI Hub).
                    </p>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                        {sessions.map((s) => {
                            const st = PROVIDER_STYLE[s.provider] || PROVIDER_STYLE.chatgpt;
                            const isBusy = busyProvider === s.provider;
                            return (
                                <div key={s.provider} className="rounded-xl border border-border bg-background/60 p-3.5 flex flex-col gap-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            <div className={`w-9 h-9 rounded-lg ${st.badgeBg} text-white flex items-center justify-center flex-shrink-0`}>
                                                <ProviderGlyph provider={s.provider} />
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-xs font-semibold text-foreground truncate">{st.title}</p>
                                                <p className="text-[10px] text-muted-foreground truncate">{st.subtitle}</p>
                                            </div>
                                        </div>
                                        <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${
                                            s.loggedIn ? 'bg-emerald-500/15 text-emerald-400' : 'bg-muted text-muted-foreground'
                                        }`}>
                                            {s.loggedIn ? '● Đã đăng nhập' : 'Chưa kết nối'}
                                        </span>
                                    </div>

                                    {s.loggedIn && (s.accountLabel || s.planLabel) && (
                                        <div className="text-[11px] text-muted-foreground flex items-center gap-1.5 flex-wrap">
                                            {s.accountLabel && (
                                                <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                                                    <UserIcon className="h-3 w-3 shrink-0" />
                                                    <span className="truncate">{s.accountLabel}</span>
                                                </span>
                                            )}
                                            {s.planLabel && <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px] font-semibold">{s.planLabel}</span>}
                                        </div>
                                    )}

                                    <div>
                                        <label className="text-[10px] text-muted-foreground block mb-1">
                                            Model tự nhận diện ({s.models?.length || 0})
                                        </label>
                                        <select
                                            value={s.selectedModel}
                                            onChange={(e) => handleSelectModel(s.provider, e.target.value)}
                                            className="w-full bg-card border border-input rounded-lg px-2 py-1.5 text-[11px] text-foreground outline-none"
                                        >
                                            {(s.models || []).map((m) => (
                                                <option key={m.id} value={m.id}>
                                                    {m.label}{m.badge ? ` · ${m.badge}` : ''}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-1.5 mt-auto pt-1">
                                        {!s.loggedIn ? (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setCookieProvider(cookieProvider === s.provider ? null : s.provider);
                                                        setCookieText('');
                                                    }}
                                                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                                                    title="Dán Cookie phiên từ Chrome/Safari (khuyên dùng — tránh bị Cloudflare kẹt vòng lặp)"
                                                >
                                                    <CookieIcon className="h-3.5 w-3.5" />
                                                    Dán Cookie
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void ipc.ai?.webOpenExternal?.(s.provider)}
                                                    title="Mở trang AI trên trình duyệt Chrome/Safari hệ thống"
                                                    className="inline-flex items-center justify-center p-1.5 rounded-lg border border-input text-muted-foreground hover:text-foreground hover:bg-muted"
                                                >
                                                    <ExternalLinkIcon className="h-3.5 w-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => handleOpenLogin(s.provider)}
                                                    title="Mở cửa sổ đăng nhập nội bộ"
                                                    className="px-2 py-1.5 rounded-lg border border-input text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-50"
                                                >
                                                    {isBusy ? '...' : 'Login'}
                                                </button>
                                            </>
                                        ) : (
                                            <>
                                                <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => handleSyncAssistant(s)}
                                                    className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium disabled:opacity-50"
                                                >
                                                    <SparklesIcon className="h-3 w-3" />
                                                    Dùng làm Trợ lý AI
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => void handleTestWebSession(s.provider)}
                                                    title="Gửi câu kiểm tra trực tiếp để xác nhận tài khoản AI đang phản hồi thật"
                                                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
                                                >
                                                    <FlaskIcon className="h-3 w-3" />
                                                    {isBusy ? '...' : 'Thử'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setCookieProvider(cookieProvider === s.provider ? null : s.provider);
                                                        setCookieText('');
                                                    }}
                                                    title="Cập nhật lại Cookie phiên cho tài khoản này"
                                                    className="inline-flex items-center justify-center p-1.5 rounded-lg border border-input text-muted-foreground hover:text-foreground hover:bg-muted"
                                                >
                                                    <CookieIcon className="h-3.5 w-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => handleLogout(s.provider)}
                                                    title="Đăng xuất tài khoản AI này"
                                                    className="px-2 py-1.5 rounded-lg border border-red-500/30 text-[11px] text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                                                >
                                                    Thoát
                                                </button>
                                            </>
                                        )}
                                    </div>
                                    {cookieProvider === s.provider && (
                                        <div className="pt-2 border-t border-border/60 space-y-1.5">
                                            <p className="text-[10px] text-muted-foreground leading-snug">
                                                Mở <strong>{st.title}</strong> trên trình duyệt thường → copy Cookie (JSON hoặc chuỗi header) dán vào đây để dùng trực tiếp mà không mở popup Cloudflare:
                                            </p>
                                            <textarea
                                                rows={2}
                                                value={cookieText}
                                                onChange={(e) => setCookieText(e.target.value)}
                                                placeholder="Dán Cookie JSON hoặc sessionKey=..."
                                                className="w-full bg-card border border-input rounded-lg px-2 py-1 text-[10px] font-mono text-foreground outline-none focus:border-blue-500 resize-none"
                                            />
                                            <div className="flex justify-end gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => { setCookieProvider(null); setCookieText(''); }}
                                                    className="px-2 py-1 rounded text-[10px] text-muted-foreground hover:text-foreground"
                                                >
                                                    Đóng
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={importingCookie || !cookieText.trim()}
                                                    onClick={() => void handleImportCookies()}
                                                    className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[10px] font-semibold disabled:opacity-40"
                                                >
                                                    {importingCookie ? 'Đang nạp...' : 'Lưu Cookie'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Quick API Model connector */}
                    <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2">
                        <p className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                            <KeyIcon className="h-3.5 w-3.5 text-blue-400" />
                            Hoặc kết nối nhanh qua API Model (OpenAI / Codex / Claude / Gemini / OpenRouter)
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                            <select
                                value={apiPlatform}
                                onChange={(e) => {
                                    const next = e.target.value;
                                    setApiPlatform(next);
                                    const m = QUICK_API_PLATFORMS.find((p) => p.id === next);
                                    if (m) setApiModel(m.defaultModel);
                                }}
                                className="bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                            >
                                {QUICK_API_PLATFORMS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                            </select>
                            <input
                                value={apiModel}
                                onChange={(e) => setApiModel(e.target.value)}
                                placeholder="Tên model (VD: gpt-5.4-mini)"
                                className="bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                            />
                            <input
                                type="password"
                                value={apiKey}
                                onChange={(e) => setApiKey(e.target.value)}
                                placeholder="Dán API Key (sk-... / AIza...)"
                                className="bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none"
                            />
                            <div className="flex gap-1.5">
                                <input
                                    value={apiBaseUrl}
                                    onChange={(e) => setApiBaseUrl(e.target.value)}
                                    placeholder="Base URL (tuỳ chọn)"
                                    className="flex-1 min-w-0 bg-card border border-input rounded-lg px-2 py-1.5 text-xs text-foreground outline-none"
                                />
                                <button
                                    type="button"
                                    disabled={savingApi || !apiKey.trim()}
                                    onClick={() => void handleQuickSaveApiModel()}
                                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-40 shrink-0"
                                >
                                    {savingApi ? '...' : 'Kết nối'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                <div className="p-4 space-y-4">
                    {/* Silent background training status banner */}
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                Tự động âm thầm training ngầm toàn hệ thống (không popup)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {learningStats?.silentTraining?.lastSummary
                                    ? `${learningStats.silentTraining.lastSummary}${learningStats.silentTraining.lastTrainedAt ? ` · Cập nhật lúc ${new Date(learningStats.silentTraining.lastTrainedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}`
                                    : 'Tự động quét lịch sử chat Zalo/Facebook/Telegram & phản hồi Follow-up mỗi 10 phút trong nền.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={trainingNow}
                            onClick={() => void handleRunSilentTrainingNow()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold disabled:opacity-50 shrink-0"
                        >
                            <RefreshIcon className={`h-3.5 w-3.5 ${trainingNow ? 'animate-spin' : ''}`} />
                            {trainingNow ? 'Đang training ngầm...' : 'Quét training ngay'}
                        </button>
                    </div>

                    {/* Top controls + stats */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                            <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={learningStats?.autoLearnEnabled !== false}
                                    onChange={(e) => handleToggleAutoLearn(e.target.checked)}
                                    className="accent-purple-500 w-4 h-4"
                                />
                                Tự động âm thầm học từ lịch sử hội thoại & nhân sự
                            </label>
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-300">
                                <BookOpenIcon className="h-3 w-3" /> {learningStats?.totalMemories || 0} tri thức đã học
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300">
                                <RepeatIcon className="h-3 w-3" /> {learningStats?.totalReuses || 0} lần tái sử dụng
                            </span>
                        </div>
                        <button
                            type="button"
                            disabled={proposing}
                            onClick={handleGenerateProposals}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
                        >
                            <SparklesIcon className="h-3.5 w-3.5" />
                            {proposing ? 'AI đang phân tích vận hành...' : 'AI Tự đề xuất & Tự tạo tính năng vận hành'}
                        </button>
                    </div>

                    {/* AI Proposed Capabilities (1-click auto-create) */}
                    {proposals.length > 0 && (
                        <div className="space-y-2">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                                Đề xuất tự động từ AI (Bấm để AI tự tạo ngay vào hệ thống)
                            </p>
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
                                                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                                        applied
                                                            ? 'bg-emerald-500/15 text-emerald-400 cursor-default'
                                                            : 'bg-purple-600 hover:bg-purple-500 text-white'
                                                    }`}
                                                >
                                                    {applied ? <><CheckIcon className="h-3 w-3" /> Đã tạo</> : <><LightningIcon className="h-3 w-3" /> Áp dụng 1-click</>}
                                                </button>
                                            </div>
                                            <p className="text-xs font-semibold text-foreground">{p.title}</p>
                                            <p className="text-[11px] text-muted-foreground leading-relaxed">{p.reason}</p>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* Learned memories list */}
                    <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Tri thức vận hành AI đã tự học ({memories.length})
                        </p>
                        {memories.length === 0 ? (
                            <p className="text-xs text-muted-foreground py-4 text-center rounded-xl border border-dashed border-border">
                                Chưa có tri thức nào được học. Khi nhân sự trả lời khách hoặc nhấn nút "AI Học hội thoại" trong khung chat, AI sẽ tự động tích lũy tại đây.
                            </p>
                        ) : (
                            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                                {memories.slice(0, 30).map((m) => (
                                    <div key={m.id} className="rounded-xl border border-border bg-background/60 p-2.5 text-xs space-y-1">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1.5">
                                                <span className="px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 text-[10px] font-medium">{m.topic}</span>
                                                <span className="text-[10px] text-muted-foreground">Độ tin cậy {Math.round((m.confidence || 0.75) * 100)}%</span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handlePromoteMemory(m.id)}
                                                    className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
                                                >
                                                    <UploadIcon className="h-3 w-3" /> Đẩy vào Kho tri thức
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteMemory(m.id)}
                                                    className="inline-flex items-center justify-center text-muted-foreground hover:text-red-400 p-0.5"
                                                >
                                                    <CloseIcon className="h-3 w-3" />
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
