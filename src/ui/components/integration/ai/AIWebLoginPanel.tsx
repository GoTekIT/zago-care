import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import {
    ActivityIcon,
    AIModelLogo,
    BookOpenIcon,
    BotIcon,
    BrainIcon,
    ChannelPlatformLogo,
    CheckCircleIcon,
    CheckIcon,
    ClipboardIcon,
    CloseIcon,
    CookieIcon,
    CpuIcon,
    DatabaseIcon,
    ExternalLinkIcon,
    FlaskIcon,
    GlobeIcon,
    KeyIcon,
    LightningIcon,
    LockIcon,
    MegaphoneIcon,
    RefreshIcon,
    RepeatIcon,
    SparklesIcon,
    TagIcon,
    TerminalIcon,
    UploadIcon,
    UserIcon,
} from '@/components/common/icons';

type AIChannelKey = 'zalo' | 'facebook' | 'telegram';
const CHANNEL_META: Record<AIChannelKey, { label: string; pill: string; bar: string; border: string; partition: string }> = {
    zalo:     { label: 'Zalo',     pill: 'bg-blue-500/15 text-blue-400 border-blue-500/30',       bar: 'bg-blue-500',    border: 'border-blue-500/25', partition: 'persist:ai-web-zalo' },
    facebook: { label: 'Facebook', pill: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30', bar: 'bg-indigo-500',  border: 'border-indigo-500/25', partition: 'persist:ai-web-fb' },
    telegram: { label: 'Telegram', pill: 'bg-sky-500/15 text-sky-400 border-sky-500/30',          bar: 'bg-sky-500',     border: 'border-sky-500/25', partition: 'persist:ai-web-tg' },
};
const WEB_PARTITIONS: Record<string, string> = {
    claude:  'persist:ai-web-claude',
    gemini:  'persist:ai-web-gemini',
    codex:   'persist:ai-web-codex',
    chatgpt: 'persist:ai-web-chatgpt',
};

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
    return <AIModelLogo platform={provider} className="h-5 w-5" />;
}

const QUICK_API_PLATFORMS = [
    { id: 'gemini',     label: 'Google Gemini API (Miễn phí)', defaultModel: 'gemini-2.5-flash', keyUrl: 'https://aistudio.google.com/apikey' },
    { id: 'openai',     label: 'OpenAI / Codex API',           defaultModel: 'gpt-4o-mini',      keyUrl: 'https://platform.openai.com/api-keys' },
    { id: 'claude',     label: 'Anthropic Claude API',         defaultModel: 'claude-sonnet-4-20250514', keyUrl: 'https://console.anthropic.com/settings/keys' },
    { id: 'deepseek',   label: 'DeepSeek API',                 defaultModel: 'deepseek-chat',    keyUrl: 'https://platform.deepseek.com/api_keys' },
    { id: 'openrouter', label: 'OpenRouter API',               defaultModel: 'openrouter/auto',  keyUrl: 'https://openrouter.ai/keys' },
];

const CLEAN_WEBVIEW_UA = (typeof navigator !== 'undefined' ? navigator.userAgent : '')
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*ZagoCare\/[^\s]+/gi, '')
    .trim() || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';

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

    // Quick API model connect state (default to Gemini Free for fastest 15s onboarding)
    const [apiPlatform, setApiPlatform] = useState('gemini');
    const [apiModel, setApiModel] = useState('gemini-2.5-flash');
    const [apiKey, setApiKey] = useState('');
    const [apiBaseUrl, setApiBaseUrl] = useState('');
    const [savingApi, setSavingApi] = useState(false);

    // Inline cookie import & embedded non-popup login panel
    const [cookieProvider, setCookieProvider] = useState<'claude' | 'gemini' | 'codex' | 'chatgpt' | null>(null);
    const [embeddedProvider, setEmbeddedProvider] = useState<'claude' | 'gemini' | 'codex' | 'chatgpt' | null>(null);
    const [cookieText, setCookieText] = useState('');
    const [importingCookie, setImportingCookie] = useState(false);
    const [trainingNow, setTrainingNow] = useState(false);
    const [learningChannel, setLearningChannel] = useState<'all' | AIChannelKey>('all');

    // Local official AI CLI (Codex / Claude Code / Gemini CLI — Device Code, zero Cloudflare)
    const [cliStatuses, setCliStatuses] = useState<any[]>([]);
    const [cliBusy, setCliBusy] = useState<string | null>(null);
    const [cliModels, setCliModels] = useState<Record<string, string>>({});
    const [deviceAuthBox, setDeviceAuthBox] = useState<{ provider: string; url?: string; code?: string; message?: string } | null>(null);

    const loadCliStatuses = useCallback(async () => {
        try {
            const res = await ipc.ai?.cliListStatuses?.();
            if (res?.success && Array.isArray(res.statuses)) {
                setCliStatuses(res.statuses);
                setCliModels((prev) => {
                    const next = { ...prev };
                    for (const s of res.statuses) {
                        if (!next[s.provider]) next[s.provider] = s.defaultModel || 'auto';
                    }
                    return next;
                });
            }
        } catch {}
    }, []);

    useEffect(() => {
        void loadCliStatuses();
    }, [loadCliStatuses]);

    const handleStartCliDeviceAuth = async (provider: 'codex' | 'claude' | 'gemini') => {
        if (!ipc.ai?.cliStartDeviceAuth) return;
        setCliBusy(provider);
        try {
            const res = await ipc.ai.cliStartDeviceAuth(provider);
            if (res?.success) {
                setDeviceAuthBox({
                    provider,
                    url: res.verificationUrl,
                    code: res.userCode,
                    message: res.message,
                });
                flash(res.message || `Đã tạo mã đăng nhập cho ${provider.toUpperCase()} CLI.`);
                await loadCliStatuses();
            } else {
                flash(res?.error || `Không thể khởi chạy đăng nhập ${provider.toUpperCase()} CLI.`);
            }
        } finally {
            setCliBusy(null);
        }
    };

    const handleSyncCliAssistant = async (provider: 'codex' | 'claude' | 'gemini') => {
        if (!ipc.ai?.cliSyncAssistant) return;
        setCliBusy(provider);
        try {
            const res = await ipc.ai.cliSyncAssistant({
                provider,
                modelId: cliModels[provider] || 'auto',
                setAsDefault: true,
            });
            if (res?.success) {
                flash(`Đã kích hoạt ${provider.toUpperCase()} CLI làm Trợ lý AI toàn hệ thống (không Cloudflare, đồng bộ Token realtime)!`);
                setDeviceAuthBox(null);
                onAssistantSynced?.();
            } else {
                flash(res?.error || `Chưa thể kích hoạt ${provider.toUpperCase()} CLI.`);
            }
        } finally {
            setCliBusy(null);
        }
    };

    const handleTestCli = async (provider: 'codex' | 'claude' | 'gemini') => {
        if (!ipc.ai?.cliTest) return;
        setCliBusy(provider);
        try {
            const res = await ipc.ai.cliTest({ provider, modelId: cliModels[provider] || 'auto' });
            if (res?.success) {
                flash(`${provider.toUpperCase()} CLI phản hồi OK (${res.latencyMs}ms · ${res.totalTokens || 0} tokens): "${res.sample || ''}"`);
                onAssistantSynced?.();
            } else {
                flash(`Kiểm tra ${provider.toUpperCase()} CLI lỗi: ${res?.error || 'Không phản hồi'}`);
            }
        } finally {
            setCliBusy(null);
        }
    };

    const handleQuickClipboardLogin = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        if (!ipc.ai?.webQuickClipboard) return;
        setBusyProvider(provider);
        try {
            const res = await ipc.ai.webQuickClipboard(provider);
            if (res?.success) {
                await loadSessions();
                onAssistantSynced?.();
                if (res.detectedApiPlatform) {
                    flash(`Đã tự nhận diện API Key (${res.detectedApiPlatform}) từ Clipboard & kích hoạt toàn hệ thống!`);
                } else {
                    flash(`Đăng nhập nhanh thành công (${res.importedCount} cookie) cho ${PROVIDER_STYLE[provider].title} — không mở popup.`);
                }
            } else {
                flash(res?.error || 'Hãy copy Cookie (JSON / cURL) hoặc API Key vào Clipboard rồi bấm lại.');
            }
        } finally {
            setBusyProvider(null);
        }
    };

    const handleSyncEmbeddedLogin = async (provider: 'claude' | 'gemini' | 'codex' | 'chatgpt') => {
        if (!ipc.ai?.webSyncFromPartition) return;
        setBusyProvider(provider);
        try {
            const res = await ipc.ai.webSyncFromPartition(provider);
            await loadSessions();
            if (res?.loggedIn) {
                setEmbeddedProvider(null);
                onAssistantSynced?.();
                flash(`Đã xác nhận & đồng bộ ${PROVIDER_STYLE[provider].title} thành công (không mở popup)!`);
            } else {
                flash('Chưa thấy phiên đăng nhập trong khung nhúng. Vui lòng hoàn tất đăng nhập rồi bấm lại hoặc dùng Dán nhanh 1-Click.');
            }
        } finally {
            setBusyProvider(null);
        }
    };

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
            const res = await ipc.ai?.learningList?.({
                channel: learningChannel === 'all' ? undefined : learningChannel,
                limit: 80,
            });
            if (res?.success) {
                setMemories(res.memories || []);
                setLearningStats(res.stats || null);
            }
        } catch {}
    }, [learningChannel]);

    useEffect(() => {
        void loadSessions();
        void loadLearning();
    }, [loadSessions, loadLearning]);

    const handleRunSilentTrainingNow = async (channel: 'all' | AIChannelKey = learningChannel) => {
        if (trainingNow || !ipc.ai?.learningTrainNow) return;
        setTrainingNow(true);
        try {
            const res = await ipc.ai.learningTrainNow({ channel });
            await loadLearning();
            if (res?.success) {
                const scopeLabel = channel === 'all' ? 'tất cả nền tảng' : CHANNEL_META[channel].label;
                flash(`Đã training ngầm xong (${scopeLabel}: ${res.scannedThreads} hội thoại · +${res.learnedCount} kiến thức)`);
            } else {
                flash(res?.error || 'Không thể chạy quét training');
            }
        } finally {
            setTrainingNow(false);
        }
    };

    const handleResetChannelTraining = async (channel: AIChannelKey) => {
        if (trainingNow || !ipc.ai?.learningResetTraining) return;
        setTrainingNow(true);
        try {
            await ipc.ai.learningResetTraining({ channel });
            const res = await ipc.ai?.learningTrainNow?.({ channel });
            await loadLearning();
            flash(`Đã đặt lại tiến độ & quét lại ${CHANNEL_META[channel].label} (${res?.scannedThreads || 0} hội thoại)`);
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
        const offSession = ipc.on('ai:webSessionUpdated', () => {
            void loadSessions();
        });
        const offLearn = ipc.on('ai:learningUpdated', () => {
            void loadLearning();
        });
        const offProgress = ipc.on('ai:trainingProgress', (payload: any) => {
            if (payload?.stats) setLearningStats(payload.stats);
            else void loadLearning();
        });
        return () => {
            if (typeof offSession === 'function') offSession();
            if (typeof offLearn === 'function') offLearn();
            if (typeof offProgress === 'function') offProgress();
        };
    }, [loadSessions, loadLearning]);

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
            const res = await ipc.ai?.learningProposeActions?.({
                zaloId: activeZaloId,
                channel: learningChannel === 'all' ? undefined : learningChannel,
            });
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
                    {/* Cách 1: API Key Quick Connect (Recommended, zero Cloudflare, 100% realtime token sync) */}
                    <div className="rounded-xl border border-blue-500/35 bg-blue-500/5 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                                <KeyIcon className="h-3.5 w-3.5 text-blue-500" />
                                Cách 1 (Khuyên dùng · 10 giây): Kết nối qua API Key
                            </p>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-semibold">
                                Không chặn Cloudflare · Đồng bộ Token 100%
                            </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                            Chỉ cần chọn hãng AI bên dưới và dán <strong>API Key</strong> (Gemini có gói miễn phí tại <code className="px-1 py-0.5 rounded bg-muted text-foreground">aistudio.google.com</code>). Hệ thống tự nhận diện hãng theo key và đồng bộ số token tiêu thụ theo thời gian thực.
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                            {QUICK_API_PLATFORMS.map((p) => {
                                const active = apiPlatform === p.id;
                                return (
                                    <button
                                        key={p.id}
                                        type="button"
                                        onClick={() => {
                                            setApiPlatform(p.id);
                                            setApiModel(p.defaultModel);
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                            active
                                                ? 'border-blue-500 bg-blue-600 text-white'
                                                : 'border-border bg-card text-foreground hover:bg-muted'
                                        }`}
                                    >
                                        <AIModelLogo platform={p.id} className="h-3.5 w-3.5 shrink-0" />
                                        {p.label.replace(' API', '')}
                                    </button>
                                );
                            })}
                            {(() => {
                                const cur = QUICK_API_PLATFORMS.find((p) => p.id === apiPlatform) || QUICK_API_PLATFORMS[0];
                                return (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const ext = (window as any).electronAPI?.openExternal;
                                            if (typeof ext === 'function') void ext(cur.keyUrl);
                                            else window.open(cur.keyUrl, '_blank', 'noopener');
                                        }}
                                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-500/40 bg-blue-500/10 text-blue-500 hover:bg-blue-500/20 text-[11px] font-semibold"
                                    >
                                        <ExternalLinkIcon className="h-3 w-3" />
                                        Lấy Key {cur.id === 'gemini' ? 'Gemini miễn phí (15s)' : cur.id.toUpperCase()}
                                    </button>
                                );
                            })()}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
                            <input
                                value={apiModel}
                                onChange={(e) => setApiModel(e.target.value)}
                                placeholder="Tên model (VD: gemini-2.5-flash)"
                                className="bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-blue-500"
                            />
                            <input
                                type="password"
                                value={apiKey}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setApiKey(val);
                                    const t = val.trim();
                                    if (t.startsWith('sk-ant-')) { setApiPlatform('claude'); setApiModel('claude-sonnet-4-20250514'); }
                                    else if (t.startsWith('AIza')) { setApiPlatform('gemini'); setApiModel('gemini-2.5-flash'); }
                                    else if (t.startsWith('sk-or-')) { setApiPlatform('openrouter'); setApiModel('openrouter/auto'); }
                                    else if (t.startsWith('sk-')) { setApiPlatform('openai'); setApiModel('gpt-4o-mini'); }
                                }}
                                placeholder="Dán API Key (sk-... / sk-ant-... / AIza...)"
                                className="md:col-span-2 bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-blue-500"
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
                                    className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-40 shrink-0"
                                >
                                    {savingApi ? '...' : 'Kết nối'}
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Cách 2: Local Official AI CLI (Codex / Claude Code / Gemini CLI — Device Code, zero Cloudflare) */}
                    <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                                <TerminalIcon className="h-3.5 w-3.5 text-emerald-500" />
                                Cách 2 (Không Cloudflare · Dùng gói Plus / Pro sẵn có): Kết nối qua CLI (Nhập mã thiết bị)
                            </p>
                            <button
                                type="button"
                                onClick={() => void loadCliStatuses()}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-border bg-card text-[10px] text-muted-foreground hover:text-foreground"
                            >
                                <RefreshIcon className="h-3 w-3" /> Kiểm tra lại CLI
                            </button>
                        </div>
                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                            Dùng trực tiếp công cụ CLI chính chủ (<strong>Codex CLI</strong>, <strong>Claude Code</strong>, <strong>Gemini CLI</strong>) đã cài trên máy — đăng nhập bằng <strong>mã thiết bị (Device Code)</strong> trên trình duyệt thật nên <strong>không bao giờ bị Cloudflare chặn</strong> và vẫn đếm token realtime.
                        </p>

                        {deviceAuthBox && (
                            <div className="rounded-lg border border-emerald-500/40 bg-card p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="space-y-1 min-w-0">
                                    <p className="font-semibold text-emerald-500">
                                        {deviceAuthBox.code ? `Mã xác thực thiết bị (${deviceAuthBox.provider.toUpperCase()}):` : `Đăng nhập ${deviceAuthBox.provider.toUpperCase()} CLI`}
                                    </p>
                                    {deviceAuthBox.code && (
                                        <div className="flex items-center gap-2">
                                            <code className="px-2.5 py-1 rounded bg-emerald-500/15 text-emerald-400 font-mono text-sm font-bold tracking-wider">
                                                {deviceAuthBox.code}
                                            </code>
                                            <button
                                                type="button"
                                                onClick={() => { void navigator.clipboard?.writeText(deviceAuthBox.code || ''); flash('Đã copy mã thiết bị!'); }}
                                                className="px-2 py-1 rounded border border-border text-[10px] hover:bg-muted"
                                            >
                                                Copy mã
                                            </button>
                                        </div>
                                    )}
                                    <p className="text-[11px] text-muted-foreground">{deviceAuthBox.message}</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => void handleSyncCliAssistant(deviceAuthBox.provider as any)}
                                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shrink-0"
                                >
                                    Kiểm tra & Kích hoạt ngay
                                </button>
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                            {cliStatuses.map((c) => {
                                const busy = cliBusy === c.provider;
                                const badgeBg = c.provider === 'codex' ? 'bg-slate-800' : c.provider === 'claude' ? 'bg-amber-600' : 'bg-blue-600';
                                return (
                                    <div key={c.provider} className="rounded-xl border border-border bg-card/80 p-3 flex flex-col gap-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex items-center gap-2 min-w-0">
                                                <div className={`w-8 h-8 rounded-lg ${badgeBg} text-white flex items-center justify-center shrink-0`}>
                                                    <AIModelLogo platform={c.platformId} className="h-4 w-4" />
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-foreground truncate">{c.label}</p>
                                                    <p className="text-[10px] text-muted-foreground truncate">
                                                        {c.installed ? (c.accountHint || 'Đã cài CLI · Chưa đăng nhập') : 'Chưa cài trên máy'}
                                                    </p>
                                                </div>
                                            </div>
                                            <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium shrink-0 ${
                                                c.loggedIn ? 'bg-emerald-500/15 text-emerald-500' : c.installed ? 'bg-amber-500/15 text-amber-500' : 'bg-muted text-muted-foreground'
                                            }`}>
                                                <span className={`w-1.5 h-1.5 rounded-full ${c.loggedIn ? 'bg-emerald-400' : c.installed ? 'bg-amber-400' : 'bg-muted-foreground/60'}`} />
                                                {c.loggedIn ? 'Sẵn sàng' : c.installed ? 'Cần đăng nhập' : 'Chưa cài'}
                                            </span>
                                        </div>

                                        {c.installed ? (
                                            <>
                                                <select
                                                    value={cliModels[c.provider] || c.defaultModel || 'auto'}
                                                    onChange={(e) => setCliModels((prev) => ({ ...prev, [c.provider]: e.target.value }))}
                                                    className="w-full bg-background border border-input rounded-lg px-2 py-1 text-[11px] text-foreground outline-none"
                                                >
                                                    {(c.models || []).map((m: any) => (
                                                        <option key={m.id} value={m.id}>{m.label}</option>
                                                    ))}
                                                </select>
                                                <div className="flex items-center gap-1.5 mt-auto">
                                                    {c.loggedIn ? (
                                                        <>
                                                            <button
                                                                type="button"
                                                                disabled={busy}
                                                                onClick={() => void handleSyncCliAssistant(c.provider)}
                                                                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                                            >
                                                                <SparklesIcon className="h-3 w-3" />
                                                                {busy ? 'Đang kích hoạt...' : 'Dùng làm Trợ lý AI'}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                disabled={busy}
                                                                onClick={() => void handleTestCli(c.provider)}
                                                                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-[11px] font-medium text-emerald-500 hover:bg-emerald-500/20 disabled:opacity-50"
                                                            >
                                                                <FlaskIcon className="h-3 w-3" />
                                                                Thử
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            onClick={() => void handleStartCliDeviceAuth(c.provider)}
                                                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold disabled:opacity-50"
                                                        >
                                                            <KeyIcon className="h-3 w-3" />
                                                            {busy ? 'Đang lấy mã...' : (c.supportsDeviceCode ? 'Lấy mã đăng nhập' : 'Đăng nhập CLI')}
                                                        </button>
                                                    )}
                                                </div>
                                            </>
                                        ) : (
                                            <div className="flex items-center justify-between gap-1.5 bg-muted/50 rounded-lg px-2 py-1.5 text-[10px]">
                                                <code className="truncate text-foreground/85">{c.installCmd}</code>
                                                <button
                                                    type="button"
                                                    onClick={() => { void navigator.clipboard?.writeText(c.installCmd); flash(`Đã copy lệnh cài: ${c.installCmd}`); }}
                                                    className="px-1.5 py-0.5 rounded border border-border bg-card hover:bg-muted text-foreground shrink-0"
                                                >
                                                    Copy
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Cách 3: Web Account Login */}
                    <div className="space-y-1">
                        <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                            <GlobeIcon className="h-3.5 w-3.5 text-purple-500" />
                            Cách 3: Đăng nhập Tài khoản Web (Không cần API · Không mở popup)
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                            Bấm <strong className="text-foreground">Đăng nhập tại đây</strong> để mở khung đăng nhập ngay trong trang rồi bấm <strong className="text-foreground">Hoàn tất & Đồng bộ</strong>; hoặc copy Cookie/cURL từ trình duyệt rồi bấm <strong className="text-foreground">Dán nhanh</strong>. (Lưu ý: ChatGPT Web đôi khi bị Cloudflare giới hạn — nên thêm 1 API Key ở Cách 1 để AI tự dự phòng.)
                        </p>
                    </div>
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
                                        <span className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-medium flex-shrink-0 ${
                                            s.loggedIn ? 'bg-emerald-500/15 text-emerald-400' : 'bg-muted text-muted-foreground'
                                        }`}>
                                            <span className={`w-1.5 h-1.5 rounded-full ${s.loggedIn ? 'bg-emerald-400' : 'bg-muted-foreground/60'}`} />
                                            {s.loggedIn ? 'Đã đăng nhập' : 'Chưa kết nối'}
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
                                                    onClick={() => setEmbeddedProvider(embeddedProvider === s.provider ? null : s.provider)}
                                                    title="Mở khung đăng nhập ngay trong trang (không mở cửa sổ popup rời)"
                                                    className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors ${
                                                        embeddedProvider === s.provider
                                                            ? 'bg-purple-600 text-white'
                                                            : 'bg-blue-600 hover:bg-blue-500 text-white'
                                                    }`}
                                                >
                                                    <GlobeIcon className="h-3.5 w-3.5 shrink-0" />
                                                    Đăng nhập tại đây
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() => void handleQuickClipboardLogin(s.provider)}
                                                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg border border-input text-muted-foreground hover:text-foreground hover:bg-muted text-[11px] font-medium disabled:opacity-50"
                                                    title="Đọc Cookie JSON, lệnh cURL hoặc API Key trực tiếp từ Clipboard (1-click, không popup)"
                                                >
                                                    <ClipboardIcon className="h-3.5 w-3.5 shrink-0" />
                                                    {isBusy ? 'Đang nạp...' : 'Dán nhanh'}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setCookieProvider(cookieProvider === s.provider ? null : s.provider);
                                                        setCookieText('');
                                                    }}
                                                    title="Mở ô dán Cookie JSON / cURL / Header thủ công"
                                                    className="inline-flex items-center justify-center p-1.5 rounded-lg border border-input text-muted-foreground hover:text-foreground hover:bg-muted"
                                                >
                                                    <CookieIcon className="h-3.5 w-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => void ipc.ai?.webOpenExternal?.(s.provider)}
                                                    title="Mở trên Chrome/Safari hệ thống (không popup Electron)"
                                                    className="inline-flex items-center justify-center p-1.5 rounded-lg border border-input text-muted-foreground hover:text-foreground hover:bg-muted"
                                                >
                                                    <ExternalLinkIcon className="h-3.5 w-3.5" />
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
                                                Hỗ trợ mọi định dạng: <strong>Cookie JSON</strong>, <strong>Copy as cURL</strong> từ DevTools, <strong>Netscape cookies.txt</strong>, <strong>Cookie header</strong> hoặc <strong>API Key</strong> (tự động lưu không mở popup):
                                            </p>
                                            <textarea
                                                rows={2}
                                                value={cookieText}
                                                onChange={(e) => setCookieText(e.target.value)}
                                                placeholder="Dán Cookie JSON, lệnh curl ..., sessionKey=... hoặc sk-... / AIza..."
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
                                                    {importingCookie ? 'Đang nạp...' : 'Kích hoạt ngay'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Inline Non-Popup Embedded Login View */}
                    {embeddedProvider && (() => {
                        const targetSession = sessions.find((s) => s.provider === embeddedProvider);
                        if (!targetSession) return null;
                        return (
                            <div className="rounded-xl border border-purple-500/40 bg-background overflow-hidden">
                                <div className="px-3.5 py-2 border-b border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 text-xs">
                                        <GlobeIcon className="h-3.5 w-3.5 text-purple-400" />
                                        <span className="font-semibold text-foreground">Đăng nhập nhúng tại chỗ: {targetSession.label}</span>
                                        <span className="text-[10px] text-muted-foreground">(Không mở cửa sổ popup rời)</span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => void ipc.ai?.webOpenLogin?.(embeddedProvider)}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-input text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted"
                                            title="Mở cửa sổ đăng nhập lớn (khuyên dùng nếu cần đăng nhập Google OAuth)"
                                        >
                                            <ExternalLinkIcon className="h-3 w-3" />
                                            Cửa sổ lớn
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void ipc.ai?.webOpenExternal?.(embeddedProvider)}
                                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-input text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted"
                                        >
                                            <GlobeIcon className="h-3 w-3" />
                                            Trình duyệt máy
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => void handleSyncEmbeddedLogin(embeddedProvider)}
                                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                                        >
                                            <CheckIcon className="h-3 w-3" />
                                            Hoàn tất & Đồng bộ
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setEmbeddedProvider(null)}
                                            className="p-1 rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                                        >
                                            <CloseIcon className="h-3.5 w-3.5" />
                                        </button>
                                    </div>
                                </div>
                                {React.createElement('webview', {
                                    src: targetSession.url,
                                    partition: WEB_PARTITIONS[embeddedProvider] || 'persist:ai-web-chatgpt',
                                    useragent: CLEAN_WEBVIEW_UA,
                                    allowpopups: 'true',
                                    style: { width: '100%', height: '480px', background: '#fff' },
                                })}
                            </div>
                        );
                    })()}
                </div>
            ) : (
                <div className="p-4 space-y-4">
                    {/* Silent background training status banner */}
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5 min-w-0">
                            <p className="font-semibold text-emerald-400 flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                                Học hàng loạt đa luồng (40 hội thoại/lượt · 4 luồng · Tách biệt Zalo / Facebook / Telegram)
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                                {learningStats?.silentTraining?.lastSummary
                                    ? `${learningStats.silentTraining.lastSummary}${learningStats.silentTraining.lastTrainedAt ? ` · Cập nhật lúc ${new Date(learningStats.silentTraining.lastTrainedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}` : ''}`
                                    : 'Tự động quét hội thoại Zalo, Facebook, Telegram mỗi 2 phút trong nền — dữ liệu từng kênh được lưu tách biệt hoàn toàn.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={trainingNow}
                            onClick={() => void handleRunSilentTrainingNow(learningChannel)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold disabled:opacity-50 shrink-0"
                        >
                            <RefreshIcon className={`h-3.5 w-3.5 ${trainingNow ? 'animate-spin' : ''}`} />
                            {trainingNow ? 'Đang học hàng loạt...' : (learningChannel === 'all' ? 'Học hàng loạt ngay' : `Học hàng loạt ${CHANNEL_META[learningChannel].label}`)}
                        </button>
                    </div>

                    {/* Per-Channel Live Training Progress Cards (Zalo / Facebook / Telegram isolated) */}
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
                                            {status === 'running' && <ActivityIcon className="h-3 w-3 animate-pulse" />}
                                            {status === 'completed' && <CheckCircleIcon className="h-3 w-3" />}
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
                                            <button
                                                type="button"
                                                disabled={trainingNow}
                                                onClick={() => void handleRunSilentTrainingNow(ch)}
                                                className="px-1.5 py-0.5 rounded border border-border hover:bg-muted text-foreground/80 disabled:opacity-40"
                                                title={`Quét hội thoại mới của ${meta.label}`}
                                            >
                                                Quét
                                            </button>
                                            <button
                                                type="button"
                                                disabled={trainingNow}
                                                onClick={() => void handleResetChannelTraining(ch)}
                                                className="px-1.5 py-0.5 rounded border border-border hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-40"
                                                title={`Học lại toàn bộ lịch sử ${meta.label}`}
                                            >
                                                Học lại
                                            </button>
                                        </div>
                                    </div>
                                    {prog?.lastSummary && (
                                        <p className="text-[10px] text-muted-foreground truncate" title={prog.lastSummary}>{prog.lastSummary}</p>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* Platform filter tabs for learned memories */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex items-center gap-1 bg-muted/40 p-1 rounded-xl border border-border">
                            {(['all', 'zalo', 'facebook', 'telegram'] as const).map((ch) => (
                                <button
                                    key={ch}
                                    type="button"
                                    onClick={() => setLearningChannel(ch)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                                        learningChannel === ch ? 'bg-purple-600 text-white' : 'text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                    {ch === 'all' ? 'Tất cả kênh' : CHANNEL_META[ch].label}
                                </button>
                            ))}
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                            Dữ liệu học Zalo / Facebook / Telegram được tách kho độc lập, không gộp lẫn ngữ cảnh giữa các nền tảng.
                        </span>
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
