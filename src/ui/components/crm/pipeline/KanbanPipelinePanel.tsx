import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    Bell,
    CalendarClock,
    CheckCircle2,
    CloudUpload,
    Copy,
    DollarSign,
    Flame,
    Kanban,
    Loader2,
    MessageSquare,
    Phone,
    Plus,
    RefreshCw,
    Search,
    Send,
    Settings2,
    Snowflake,
    Sparkles,
    Sun,
    Trash2,
    TrendingUp,
    UserCheck,
    X,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { useAppStore } from '@/store/app/appStore';

type PipelineStage = 'new' | 'consulting' | 'quoted' | 'negotiating' | 'won' | 'lost';
type LeadTier = 'hot' | 'warm' | 'cold';

const STAGES: Array<{ id: PipelineStage; label: string; dot: string; headerBg: string; border: string }> = [
    { id: 'new',         label: 'Khách mới',      dot: 'bg-sky-500',     headerBg: 'bg-sky-500/10 text-sky-500',         border: 'border-sky-500/25' },
    { id: 'consulting',  label: 'Đang tư vấn',    dot: 'bg-blue-500',    headerBg: 'bg-blue-500/10 text-blue-500',       border: 'border-blue-500/25' },
    { id: 'quoted',      label: 'Đã gửi báo giá', dot: 'bg-amber-500',   headerBg: 'bg-amber-500/10 text-amber-500',     border: 'border-amber-500/25' },
    { id: 'negotiating', label: 'Chờ ký / Chốt',  dot: 'bg-purple-500',  headerBg: 'bg-purple-500/10 text-purple-500',   border: 'border-purple-500/25' },
    { id: 'won',         label: 'Đã chốt đơn',    dot: 'bg-emerald-500', headerBg: 'bg-emerald-500/10 text-emerald-500', border: 'border-emerald-500/25' },
    { id: 'lost',        label: 'Chưa phù hợp',   dot: 'bg-slate-400',   headerBg: 'bg-slate-500/10 text-slate-400',     border: 'border-border' },
];

function formatVnd(val: number): string {
    if (!val || val <= 0) return '0đ';
    return `${Math.round(val).toLocaleString('vi-VN')}đ`;
}

function TierBadge({ tier, score }: { tier: LeadTier; score: number }) {
    if (tier === 'hot') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-500 text-[10px] font-bold">
                <Flame className="h-3 w-3" /> Nóng · {score}đ
            </span>
        );
    }
    if (tier === 'warm') {
        return (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500 text-[10px] font-bold">
                <Sun className="h-3 w-3" /> Ấm · {score}đ
            </span>
        );
    }
    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400 text-[10px] font-semibold">
            <Snowflake className="h-3 w-3" /> Lạnh · {score}đ
        </span>
    );
}

export default function KanbanPipelinePanel({ ownerZaloId }: { ownerZaloId?: string }) {
    const { openQuickChat, showNotification } = useAppStore();
    const [subView, setSubView] = useState<'kanban' | 'antidrop' | 'config'>('kanban');
    const [leads, setLeads] = useState<any[]>([]);
    const [summary, setSummary] = useState<any>(null);
    const [antiDrop, setAntiDrop] = useState<any[]>([]);
    const [config, setConfig] = useState<any>(null);

    const [search, setSearch] = useState('');
    const [tierFilter, setTierFilter] = useState<'all' | LeadTier>('all');
    const [scopeAll, setScopeAll] = useState(true);

    const [loading, setLoading] = useState(false);
    const [rescanning, setRescanning] = useState(false);
    const [sendingEod, setSendingEod] = useState(false);
    const [syncingCloud, setSyncingCloud] = useState(false);
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const [dragOverStage, setDragOverStage] = useState<PipelineStage | null>(null);
    const [editingDealKey, setEditingDealKey] = useState<string | null>(null);
    const [editingDealVal, setEditingDealVal] = useState('');
    const [enrollingKey, setEnrollingKey] = useState<string | null>(null);

    // Explicit Lark recipient picker modal (prevents staff machines from spamming owner's Lark)
    const [larkModalOpen, setLarkModalOpen] = useState(false);
    const [larkModalMode, setLarkModalMode] = useState<'send' | 'select_default'>('send');
    const [larkRecipients, setLarkRecipients] = useState<Array<{ id: string; name: string; role: string; webhookUrl: string }>>([]);
    const [selectedRecipientId, setSelectedRecipientId] = useState<string>('');
    const [saveAsDefaultRecipient, setSaveAsDefaultRecipient] = useState(false);
    const [addingRecipient, setAddingRecipient] = useState(false);
    const [newRecipName, setNewRecipName] = useState('');
    const [newRecipRole, setNewRecipRole] = useState('');
    const [newRecipWebhook, setNewRecipWebhook] = useState('');
    const [savingRecipient, setSavingRecipient] = useState(false);

    const loadLarkRecipients = useCallback(async () => {
        if (!ipc.growth?.larkRecipientsList) return;
        const res = await ipc.growth.larkRecipientsList();
        if (res?.success) {
            const list = res.recipients || [];
            setLarkRecipients(list);
            if (!selectedRecipientId && list.length > 0) {
                const matchDefault = config?.larkTargetWebhookUrl
                    ? list.find((r) => r.webhookUrl === config.larkTargetWebhookUrl)
                    : null;
                setSelectedRecipientId((matchDefault || list[0]).id);
            }
        }
    }, [config?.larkTargetWebhookUrl, selectedRecipientId]);

    const loadAll = useCallback(async () => {
        if (!ipc.growth) return;
        setLoading(true);
        try {
            const ownerFilter = scopeAll ? undefined : ownerZaloId;
            const [listRes, antiRes, cfgRes] = await Promise.all([
                ipc.growth.leadsList({ ownerZaloId: ownerFilter, tier: tierFilter, search: search.trim() || undefined, limit: 300 }),
                ipc.growth.leadsAntiDrop({ ownerZaloId: ownerFilter, limit: 50 }),
                ipc.growth.leadsGetConfig(),
            ]);
            if (listRes?.success) {
                setLeads(listRes.leads || []);
                setSummary(listRes.summary || null);
            }
            if (antiRes?.success) setAntiDrop(antiRes.items || []);
            if (cfgRes?.success) setConfig(cfgRes.config || null);
        } finally {
            setLoading(false);
        }
    }, [ownerZaloId, scopeAll, search, tierFilter]);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    useEffect(() => {
        const unsub = (window as any).electronAPI?.on?.('crm:leadScored', () => {
            void loadAll();
        });
        return () => unsub?.();
    }, [loadAll]);

    const handleRescan = async () => {
        if (!ipc.growth) return;
        setRescanning(true);
        try {
            const res = await ipc.growth.leadsRescan({ ownerZaloId: scopeAll ? undefined : ownerZaloId, limit: 100 });
            if (res?.success) {
                showNotification?.('success', `AI đã quét ${res.scanned} hội thoại (Phát hiện ${res.hot} khách Nóng · ${res.warm} khách Ấm)`);
                await loadAll();
            }
        } finally {
            setRescanning(false);
        }
    };

    const openLarkRecipientModal = async (mode: 'send' | 'select_default' = 'send') => {
        setLarkModalMode(mode);
        setSaveAsDefaultRecipient(mode === 'select_default');
        setLarkModalOpen(true);
        await loadLarkRecipients();
    };

    const handleAddLarkRecipient = async () => {
        if (!ipc.growth?.larkRecipientSave) return;
        if (!newRecipName.trim() || !newRecipWebhook.trim()) {
            showNotification?.('error', 'Vui lòng nhập Tên tài khoản / Nhóm Lark và Webhook URL');
            return;
        }
        setSavingRecipient(true);
        try {
            const res = await ipc.growth.larkRecipientSave({
                name: newRecipName.trim(),
                role: newRecipRole.trim(),
                webhookUrl: newRecipWebhook.trim(),
            });
            if (res?.success) {
                setLarkRecipients(res.recipients || []);
                if (res.recipient?.id) setSelectedRecipientId(res.recipient.id);
                setNewRecipName('');
                setNewRecipRole('');
                setNewRecipWebhook('');
                setAddingRecipient(false);
                showNotification?.('success', `Đã thêm người/nhóm nhận Lark: ${res.recipient?.name}`);
            } else {
                showNotification?.('error', res?.error || 'Không lưu được tài khoản Lark');
            }
        } finally {
            setSavingRecipient(false);
        }
    };

    const handleDeleteLarkRecipient = async (id: string) => {
        if (!ipc.growth?.larkRecipientDelete) return;
        const res = await ipc.growth.larkRecipientDelete(id);
        if (res?.success) {
            const next = res.recipients || [];
            setLarkRecipients(next);
            if (selectedRecipientId === id) setSelectedRecipientId(next[0]?.id || '');
        }
    };

    const handleConfirmLarkModal = async () => {
        const picked = larkRecipients.find((r) => r.id === selectedRecipientId);
        if (!picked) {
            showNotification?.('error', 'Vui lòng chọn hoặc thêm 1 tài khoản / nhóm Lark nhận trước khi tiếp tục.');
            return;
        }
        if (saveAsDefaultRecipient || larkModalMode === 'select_default') {
            await handleSaveConfig({
                larkTargetWebhookUrl: picked.webhookUrl,
                larkTargetName: picked.name,
            });
        }
        if (larkModalMode === 'select_default') {
            setLarkModalOpen(false);
            return;
        }
        if (!ipc.growth) return;
        setSendingEod(true);
        try {
            const res = await ipc.growth.leadsSendEodLark({
                webhookUrl: picked.webhookUrl,
                recipientName: picked.name,
            });
            showNotification?.(
                res?.success ? 'success' : 'error',
                res?.success
                    ? `Đã gửi bảng Kanban & KPI đến "${picked.name}" thành công!`
                    : (res?.error || 'Gửi báo cáo Lark thất bại'),
            );
            if (res?.success) setLarkModalOpen(false);
        } finally {
            setSendingEod(false);
        }
    };

    const handleSendEodLark = async () => {
        await openLarkRecipientModal('send');
    };

    const handleSyncCloud = async () => {
        if (!ipc.growth) return;
        setSyncingCloud(true);
        try {
            const res = await ipc.growth.gotekSyncPipeline();
            showNotification?.(
                res?.success ? 'success' : 'error',
                res?.success
                    ? `Đã sao lưu ${res.synced} khách Pipeline lên gotek.asia (${res.routeUsed === 'primary_api' ? '/api' : 'WP REST dự phòng'})`
                    : `Chưa đồng bộ được lên gotek.asia (${res?.error || 'offline'})`,
            );
        } finally {
            setSyncingCloud(false);
        }
    };

    const handleMoveStage = async (lead: any, nextStage: PipelineStage) => {
        if (!ipc.growth || lead.stage === nextStage) return;
        // Optimistic update
        setLeads((prev) => prev.map((l) => (l.owner_zalo_id === lead.owner_zalo_id && l.contact_id === lead.contact_id ? { ...l, stage: nextStage } : l)));
        await ipc.growth.leadsUpdate({
            ownerZaloId: lead.owner_zalo_id,
            contactId: lead.contact_id,
            stage: nextStage,
        });
        void loadAll();
    };

    const handleSaveDealValue = async (lead: any) => {
        const numeric = Number(String(editingDealVal).replace(/[^\d]/g, '')) || 0;
        setEditingDealKey(null);
        await ipc.growth?.leadsUpdate({
            ownerZaloId: lead.owner_zalo_id,
            contactId: lead.contact_id,
            dealValue: numeric,
        });
        void loadAll();
    };

    const handleEnrollFollowup = async (lead: any) => {
        const key = `${lead.owner_zalo_id}::${lead.contact_id}`;
        setEnrollingKey(key);
        try {
            const res = await ipc.ai?.followupEnroll?.({
                ownerZaloId: lead.owner_zalo_id,
                contactId: lead.contact_id,
                displayName: lead.display_name,
                channel: lead.channel || 'zalo',
                days: [1, 3, 7, 30],
                careGoal: 'lead_nurture',
                useAiContext: true,
                stopOnReply: true,
            });
            showNotification?.(
                res?.success ? 'success' : 'error',
                res?.success
                    ? `Đã đưa "${lead.display_name}" vào chuỗi Follow-up AI 1–3–7–30 ngày!`
                    : (res?.error || 'Không thể tạo chuỗi Follow-up'),
            );
            await loadAll();
        } finally {
            setEnrollingKey(null);
        }
    };

    const handleSaveConfig = async (patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.leadsSaveConfig(patch);
        if (res?.success) {
            setConfig(res.config);
            showNotification?.('success', 'Đã lưu cấu hình AI Lead Scoring & Cảnh báo Lark!');
        }
    };

    const groupedByStage = useMemo(() => {
        const map: Record<PipelineStage, any[]> = {
            new: [], consulting: [], quoted: [], negotiating: [], won: [], lost: [],
        };
        for (const l of leads) {
            const st = (map[l.stage as PipelineStage] ? l.stage : 'new') as PipelineStage;
            map[st].push(l);
        }
        return map;
    }, [leads]);

    return (
        <div className="h-full flex flex-col overflow-hidden bg-background">
            {/* Top Executive KPI + Action Bar */}
            <div className="px-4 py-3 border-b border-border bg-card/70 space-y-3 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 bg-muted/50 p-1 rounded-xl border border-border">
                        <button
                            type="button"
                            onClick={() => setSubView('kanban')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                subView === 'kanban' ? 'bg-blue-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                            }`}
                        >
                            <Kanban className="h-3.5 w-3.5" />
                            Kanban Pipeline ({summary?.total || leads.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setSubView('antidrop')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                subView === 'antidrop' ? 'bg-orange-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                            }`}
                        >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Khách dễ bị sót ({antiDrop.length})
                        </button>
                        <button
                            type="button"
                            onClick={() => setSubView('config')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                subView === 'config' ? 'bg-slate-700 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                            }`}
                        >
                            <Settings2 className="h-3.5 w-3.5" />
                            Cài đặt AI & Lark
                        </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            disabled={rescanning}
                            onClick={() => void handleRescan()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                            {rescanning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                            {rescanning ? 'AI đang chấm điểm...' : 'Quét & Chấm điểm AI'}
                        </button>
                        <button
                            type="button"
                            disabled={sendingEod}
                            onClick={() => void handleSendEodLark()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-orange-500/40 bg-orange-500/10 hover:bg-orange-500/20 text-orange-500 text-xs font-semibold disabled:opacity-50"
                        >
                            {sendingEod ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bell className="h-3.5 w-3.5" />}
                            Gửi tổng kết về Lark
                        </button>
                        <button
                            type="button"
                            disabled={syncingCloud}
                            onClick={() => void handleSyncCloud()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-foreground text-xs font-medium disabled:opacity-50"
                        >
                            {syncingCloud ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5 text-blue-500" />}
                            Đồng bộ gotek.asia
                        </button>
                    </div>
                </div>

                {/* Summary Stat Strip + Search */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-500/10 text-orange-500 font-bold">
                            <Flame className="h-3.5 w-3.5" /> Nóng: {summary?.hot || 0}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-500 font-semibold">
                            <Sun className="h-3.5 w-3.5" /> Ấm: {summary?.warm || 0}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-500/10 text-blue-500 font-semibold">
                            <TrendingUp className="h-3.5 w-3.5" /> Tổng Pipeline: {formatVnd(summary?.totalDealValue || 0)}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-500 font-bold">
                            <DollarSign className="h-3.5 w-3.5" /> Đã chốt: {formatVnd(summary?.wonValue || 0)}
                        </span>
                    </div>

                    {subView === 'kanban' && (
                        <div className="flex items-center gap-2">
                            <div className="relative">
                                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
                                <input
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    placeholder="Tìm khách, SĐT, nhãn AI..."
                                    className="pl-8 pr-3 py-1 rounded-lg border border-input bg-background text-xs text-foreground outline-none focus:border-blue-500 w-52"
                                />
                            </div>
                            <select
                                value={tierFilter}
                                onChange={(e) => setTierFilter(e.target.value as any)}
                                className="px-2.5 py-1 rounded-lg border border-input bg-background text-xs text-foreground outline-none"
                            >
                                <option value="all">Mọi nhiệt độ</option>
                                <option value="hot">Chỉ khách Nóng</option>
                                <option value="warm">Chỉ khách Ấm</option>
                                <option value="cold">Chỉ khách Lạnh</option>
                            </select>
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none">
                                <input type="checkbox" checked={scopeAll} onChange={(e) => setScopeAll(e.target.checked)} className="accent-blue-600" />
                                Tất cả tài khoản
                            </label>
                            <button
                                type="button"
                                onClick={() => void loadAll()}
                                className="p-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground"
                                title="Làm mới"
                            >
                                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* BODY */}
            {subView === 'kanban' ? (
                <div className="flex-1 overflow-x-auto overflow-y-hidden p-4">
                    <div className="flex gap-3 h-full min-w-max">
                        {STAGES.map((st) => {
                            const colLeads = groupedByStage[st.id] || [];
                            const colValue = colLeads.reduce((acc, l) => acc + (Number(l.deal_value) || 0), 0);
                            const isOver = dragOverStage === st.id;
                            return (
                                <div
                                    key={st.id}
                                    onDragOver={(e) => { e.preventDefault(); setDragOverStage(st.id); }}
                                    onDragLeave={() => setDragOverStage(null)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setDragOverStage(null);
                                        const key = e.dataTransfer.getData('text/plain') || draggingKey;
                                        const dragged = leads.find((l) => `${l.owner_zalo_id}::${l.contact_id}` === key);
                                        if (dragged) void handleMoveStage(dragged, st.id);
                                        setDraggingKey(null);
                                    }}
                                    className={`w-76 shrink-0 flex flex-col rounded-2xl border bg-muted/20 transition-all ${
                                        isOver ? 'border-blue-500 ring-2 ring-blue-500/25 bg-blue-500/5' : st.border
                                    }`}
                                >
                                    {/* Column Header */}
                                    <div className={`px-3.5 py-2.5 rounded-t-2xl border-b border-border/70 flex items-center justify-between gap-2 ${st.headerBg}`}>
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${st.dot}`} />
                                            <span className="text-xs font-bold truncate">{st.label}</span>
                                            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-background/70">
                                                {colLeads.length}
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-bold shrink-0">{formatVnd(colValue)}</span>
                                    </div>

                                    {/* Cards */}
                                    <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
                                        {colLeads.length === 0 ? (
                                            <div className="rounded-xl border border-dashed border-border/70 py-8 px-3 text-center text-[11px] text-muted-foreground">
                                                Kéo thả khách hàng vào cột này
                                            </div>
                                        ) : (
                                            colLeads.map((l) => {
                                                const cardKey = `${l.owner_zalo_id}::${l.contact_id}`;
                                                const isEditingDeal = editingDealKey === cardKey;
                                                return (
                                                    <div
                                                        key={cardKey}
                                                        draggable
                                                        onDragStart={(e) => {
                                                            setDraggingKey(cardKey);
                                                            e.dataTransfer.setData('text/plain', cardKey);
                                                        }}
                                                        className="rounded-xl border border-border bg-card p-3 space-y-2 shadow-xs hover:border-blue-500/45 cursor-grab active:cursor-grabbing transition-colors"
                                                    >
                                                        <div className="flex items-start justify-between gap-2">
                                                            <div className="min-w-0">
                                                                <p className="text-xs font-bold text-foreground truncate">{l.display_name}</p>
                                                                {l.phone && (
                                                                    <p className="text-[10px] text-muted-foreground inline-flex items-center gap-1">
                                                                        <Phone className="h-2.5 w-2.5" /> {l.phone}
                                                                    </p>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-col items-end gap-1 shrink-0">
                                                                <TierBadge tier={l.tier} score={l.score} />
                                                                <div className="flex items-center gap-0.5">
                                                                    {(['hot', 'warm', 'cold'] as const).map((t) => (
                                                                        <button
                                                                            key={t}
                                                                            type="button"
                                                                            title={`Đặt thủ công: ${t === 'hot' ? 'Nóng' : t === 'warm' ? 'Ấm' : 'Lạnh'}`}
                                                                            onClick={async (e) => {
                                                                                e.stopPropagation();
                                                                                await ipc.growth?.leadsSetTier?.({
                                                                                    ownerZaloId: l.owner_zalo_id,
                                                                                    contactId: l.contact_id,
                                                                                    tier: l.tier_locked && l.manual_tier === t ? null : t,
                                                                                    displayName: l.display_name,
                                                                                    channel: l.channel,
                                                                                });
                                                                                void loadLeads();
                                                                            }}
                                                                            className={`px-1 py-0.2 rounded text-[8px] font-bold border transition-colors ${
                                                                                l.tier === t
                                                                                    ? t === 'hot' ? 'bg-red-500/20 border-red-500 text-red-400' : t === 'warm' ? 'bg-amber-500/20 border-amber-500 text-amber-400' : 'bg-sky-500/20 border-sky-500 text-sky-400'
                                                                                    : 'border-border/50 text-muted-foreground hover:text-foreground'
                                                                            }`}
                                                                        >
                                                                            {t === 'hot' ? 'N' : t === 'warm' ? 'Ấ' : 'L'}
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        {/* AI Tags */}
                                                        {Array.isArray(l.tags) && l.tags.length > 0 && (
                                                            <div className="flex flex-wrap gap-1">
                                                                {l.tags.slice(0, 3).map((tag: string) => (
                                                                    <span key={tag} className="px-1.5 py-0.5 rounded bg-muted text-[9px] font-semibold text-foreground/80">
                                                                        {tag}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        )}

                                                        {/* Intent / Last message */}
                                                        {l.intent_summary && (
                                                            <p className="text-[11px] text-muted-foreground line-clamp-2 leading-snug">
                                                                {l.intent_summary}
                                                            </p>
                                                        )}

                                                        {/* Deal value inline edit */}
                                                        <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/50">
                                                            {isEditingDeal ? (
                                                                <div className="flex items-center gap-1 flex-1">
                                                                    <input
                                                                        autoFocus
                                                                        value={editingDealVal}
                                                                        onChange={(e) => setEditingDealVal(e.target.value)}
                                                                        onKeyDown={(e) => {
                                                                            if (e.key === 'Enter') void handleSaveDealValue(l);
                                                                            if (e.key === 'Escape') setEditingDealKey(null);
                                                                        }}
                                                                        placeholder="VD: 15000000"
                                                                        className="w-full px-2 py-0.5 rounded border border-blue-500 bg-background text-[11px] text-foreground outline-none"
                                                                    />
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void handleSaveDealValue(l)}
                                                                        className="px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold"
                                                                    >
                                                                        Lưu
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => { setEditingDealKey(cardKey); setEditingDealVal(String(l.deal_value || '')); }}
                                                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-500 hover:underline"
                                                                    title="Bấm để cập nhật giá trị đơn hàng dự kiến"
                                                                >
                                                                    <DollarSign className="h-3 w-3" />
                                                                    {l.deal_value > 0 ? formatVnd(l.deal_value) : 'Nhập giá trị'}
                                                                </button>
                                                            )}

                                                            <div className="flex items-center gap-1 shrink-0">
                                                                {l.suggested_reply && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            void navigator.clipboard?.writeText(l.suggested_reply);
                                                                            showNotification?.('success', 'Đã copy câu gợi ý chốt sale của AI!');
                                                                        }}
                                                                        title="Copy câu gợi ý chốt sale từ AI"
                                                                        className="p-1 rounded hover:bg-muted text-purple-400"
                                                                    >
                                                                        <Copy className="h-3 w-3" />
                                                                    </button>
                                                                )}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => void handleEnrollFollowup(l)}
                                                                    disabled={enrollingKey === cardKey}
                                                                    title="Đưa vào Follow-up AI 1–3–7–30 ngày"
                                                                    className="p-1 rounded hover:bg-muted text-blue-500 disabled:opacity-40"
                                                                >
                                                                    <CalendarClock className="h-3 w-3" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => openQuickChat?.({
                                                                        zaloId: l.owner_zalo_id,
                                                                        threadId: l.contact_id,
                                                                        name: l.display_name,
                                                                        avatar: l.avatar || '',
                                                                    })}
                                                                    title="Mở cửa sổ chat nhanh"
                                                                    className="p-1 rounded hover:bg-muted text-emerald-500"
                                                                >
                                                                    <MessageSquare className="h-3 w-3" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={async () => {
                                                                        await ipc.growth?.leadsDelete({ ownerZaloId: l.owner_zalo_id, contactId: l.contact_id });
                                                                        void loadAll();
                                                                    }}
                                                                    title="Xoá khỏi Pipeline"
                                                                    className="p-1 rounded hover:bg-red-500/10 text-muted-foreground hover:text-red-400"
                                                                >
                                                                    <Trash2 className="h-3 w-3" />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : subView === 'antidrop' ? (
                /* ─── Feature #2: Anti-Drop Forgotten Leads View ─── */
                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    <div className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1">
                            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                <AlertTriangle className="h-4 w-4 text-orange-500" />
                                Radar phát hiện khách có nguy cơ bị bỏ quên (Anti-Drop Lead)
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                Tự động gom các khách đã nhắn quá {config?.antiDropSlaMinutes || 15} phút chưa được trả lời, hoặc khách Nóng/Cân nhắc chưa có lịch Follow-up 1–3–7–30 ngày.
                            </p>
                        </div>
                        <button
                            type="button"
                            disabled={sendingEod}
                            onClick={() => void handleSendEodLark()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-xs font-bold disabled:opacity-50"
                        >
                            <Send className="h-3.5 w-3.5" />
                            Gửi danh sách & KPI cuối ngày về Lark ngay
                        </button>
                    </div>

                    {antiDrop.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border py-12 text-center space-y-2">
                            <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto" />
                            <p className="text-sm font-bold text-foreground">Không có khách hàng nào đang bị bỏ quên!</p>
                            <p className="text-xs text-muted-foreground">Bấm "Quét & Chấm điểm AI" ở góc trên để cập nhật dữ liệu mới nhất.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {antiDrop.map((item) => {
                                const k = `${item.owner_zalo_id}::${item.contact_id}`;
                                return (
                                    <div key={k} className="rounded-2xl border border-border bg-card p-4 space-y-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-foreground truncate">{item.display_name}</p>
                                                <p className="text-[11px] font-semibold text-orange-500">{item.reasonLabel}</p>
                                            </div>
                                            <TierBadge tier={item.tier} score={item.score} />
                                        </div>
                                        {item.last_customer_msg && (
                                            <p className="text-xs text-muted-foreground bg-muted/40 rounded-lg p-2.5 line-clamp-2">
                                                "{item.last_customer_msg}"
                                            </p>
                                        )}
                                        <div className="flex flex-wrap items-center gap-2 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => openQuickChat?.({
                                                    zaloId: item.owner_zalo_id,
                                                    threadId: item.contact_id,
                                                    name: item.display_name,
                                                    avatar: item.avatar || '',
                                                })}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                                            >
                                                <MessageSquare className="h-3.5 w-3.5" /> Trả lời ngay
                                            </button>
                                            <button
                                                type="button"
                                                disabled={item.hasActiveFollowup || enrollingKey === k}
                                                onClick={() => void handleEnrollFollowup(item)}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-45"
                                            >
                                                <CalendarClock className="h-3.5 w-3.5" />
                                                {item.hasActiveFollowup ? 'Đã có lịch Follow-up' : 'Đưa vào Follow-up 1-3-7-30'}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            ) : (
                /* ─── Configuration View ─── */
                <div className="flex-1 overflow-y-auto p-5">
                    {config && (
                        <div className="max-w-2xl rounded-2xl border border-border bg-card p-5 space-y-4">
                            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                <Settings2 className="h-4 w-4 text-blue-500" />
                                Cấu hình AI Chấm điểm khách nóng & Báo cáo cuối ngày Lark Bot
                            </h3>
                            <div className="space-y-3 text-xs">
                                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 flex flex-wrap items-center justify-between gap-2">
                                    <div className="space-y-0.5 min-w-0">
                                        <p className="font-semibold text-foreground flex items-center gap-1.5">
                                            <UserCheck className="h-3.5 w-3.5 text-amber-500" />
                                            Tài khoản / Nhóm Lark nhận báo cáo (riêng cho máy này):
                                            <span className={config.larkTargetName ? 'text-emerald-500' : 'text-amber-500'}>
                                                {config.larkTargetName || 'Chưa chọn (Đang tắt chống spam)'}
                                            </span>
                                        </p>
                                        <p className="text-[11px] text-muted-foreground">
                                            Mặc định tắt gửi tự động để nhân sự dùng không gửi spam sang Lark quản lý. Chỉ gửi khi đã chọn rõ người/nhóm nhận.
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <button
                                            type="button"
                                            onClick={() => void openLarkRecipientModal('select_default')}
                                            className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold"
                                        >
                                            Chọn người nhận Lark
                                        </button>
                                        {config.larkTargetWebhookUrl && (
                                            <button
                                                type="button"
                                                onClick={() => void handleSaveConfig({ larkTargetWebhookUrl: '', larkTargetName: '', larkHotAlertEnabled: false, eodSummaryEnabled: false })}
                                                className="px-2 py-1.5 rounded-lg border border-border hover:bg-muted text-muted-foreground text-[11px]"
                                            >
                                                Xoá
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <label className="flex items-center justify-between gap-3 py-2 border-b border-border/60 cursor-pointer">
                                    <span><strong>Bật AI tự động chấm điểm khách hàng realtime</strong> (Zalo / Facebook / Telegram)</span>
                                    <input type="checkbox" checked={config.enabled} onChange={(e) => void handleSaveConfig({ enabled: e.target.checked })} className="accent-blue-600 w-4 h-4" />
                                </label>
                                <label className="flex items-center justify-between gap-3 py-2 border-b border-border/60 cursor-pointer">
                                    <span><strong>Tự động bắn thẻ cảnh báo Lark khi có Khách NÓNG</strong> (chỉ gửi đến tài khoản Lark đã chọn ở trên)</span>
                                    <input
                                        type="checkbox"
                                        checked={Boolean(config.larkHotAlertEnabled && config.larkTargetWebhookUrl)}
                                        onChange={(e) => {
                                            if (e.target.checked && !config.larkTargetWebhookUrl) {
                                                void openLarkRecipientModal('select_default');
                                                return;
                                            }
                                            void handleSaveConfig({ larkHotAlertEnabled: e.target.checked });
                                        }}
                                        className="accent-blue-600 w-4 h-4"
                                    />
                                </label>
                                <label className="flex items-center justify-between gap-3 py-2 border-b border-border/60 cursor-pointer">
                                    <span><strong>Dùng AI gợi ý câu chốt sale thông minh</strong> cho từng khách Nóng</span>
                                    <input type="checkbox" checked={config.useAiEnrichment} onChange={(e) => void handleSaveConfig({ useAiEnrichment: e.target.checked })} className="accent-blue-600 w-4 h-4" />
                                </label>
                                <label className="flex items-center justify-between gap-3 py-2 border-b border-border/60 cursor-pointer">
                                    <span><strong>Tự động gửi Báo cáo KPI & Khách bị sót cuối ngày qua Lark</strong> (chỉ gửi đến tài khoản Lark đã chọn)</span>
                                    <input
                                        type="checkbox"
                                        checked={Boolean(config.eodSummaryEnabled && config.larkTargetWebhookUrl)}
                                        onChange={(e) => {
                                            if (e.target.checked && !config.larkTargetWebhookUrl) {
                                                void openLarkRecipientModal('select_default');
                                                return;
                                            }
                                            void handleSaveConfig({ eodSummaryEnabled: e.target.checked });
                                        }}
                                        className="accent-blue-600 w-4 h-4"
                                    />
                                </label>
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Ngưỡng điểm Khách Nóng</label>
                                        <input
                                            type="number"
                                            value={config.hotThreshold}
                                            onChange={(e) => void handleSaveConfig({ hotThreshold: Number(e.target.value) })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Ngưỡng điểm Khách Ấm</label>
                                        <input
                                            type="number"
                                            value={config.warmThreshold ?? 40}
                                            onChange={(e) => void handleSaveConfig({ warmThreshold: Number(e.target.value) })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Cảnh báo chưa trả lời sau (phút)</label>
                                        <input
                                            type="number"
                                            value={config.antiDropSlaMinutes}
                                            onChange={(e) => void handleSaveConfig({ antiDropSlaMinutes: Number(e.target.value) })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Giờ gửi báo cáo cuối ngày</label>
                                        <input
                                            type="number"
                                            min={0}
                                            max={23}
                                            value={config.eodSummaryHour}
                                            onChange={(e) => void handleSaveConfig({ eodSummaryHour: Number(e.target.value) })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ─── Explicit Lark Recipient Picker Modal (Anti-Spam) ─── */}
            {larkModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4">
                    <div className="w-full max-w-lg rounded-2xl border border-border bg-card shadow-2xl overflow-hidden">
                        <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <Bell className="h-4 w-4 text-orange-500 shrink-0" />
                                <h4 className="text-sm font-bold text-foreground truncate">
                                    {larkModalMode === 'send'
                                        ? 'Gửi bảng Kanban về tài khoản / nhóm Lark nào?'
                                        : 'Chọn tài khoản / nhóm Lark nhận cho máy này'}
                                </h4>
                            </div>
                            <button
                                type="button"
                                onClick={() => setLarkModalOpen(false)}
                                className="p-1 rounded-lg hover:bg-muted text-muted-foreground"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto text-xs">
                            <p className="text-[11px] text-muted-foreground bg-muted/50 rounded-lg px-3 py-2 border border-border/60">
                                Chọn chính xác tài khoản hoặc nhóm Lark muốn nhận báo cáo Kanban để tránh gửi nhầm/spam sang Lark của quản lý hoặc đồng nghiệp khác.
                            </p>

                            {larkRecipients.length > 0 ? (
                                <div className="space-y-1.5">
                                    {larkRecipients.map((r) => {
                                        const active = selectedRecipientId === r.id;
                                        return (
                                            <div
                                                key={r.id}
                                                onClick={() => setSelectedRecipientId(r.id)}
                                                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                                    active
                                                        ? 'border-blue-500 bg-blue-500/10'
                                                        : 'border-border bg-background hover:bg-muted/50'
                                                }`}
                                            >
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                    <input
                                                        type="radio"
                                                        name="larkRecipient"
                                                        checked={active}
                                                        onChange={() => setSelectedRecipientId(r.id)}
                                                        className="accent-blue-600"
                                                    />
                                                    <div className="min-w-0">
                                                        <p className="font-semibold text-foreground truncate">
                                                            {r.name}
                                                            {r.role && <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">({r.role})</span>}
                                                        </p>
                                                        <p className="text-[10px] text-muted-foreground font-mono truncate">
                                                            {r.webhookUrl.slice(0, 48)}...
                                                        </p>
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    title="Xoá người nhận"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        void handleDeleteLarkRecipient(r.id);
                                                    }}
                                                    className="p-1.5 rounded-lg hover:bg-red-500/10 text-muted-foreground hover:text-red-500 shrink-0"
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="rounded-xl border border-dashed border-border p-4 text-center text-muted-foreground">
                                    Chưa có tài khoản / nhóm Lark nào được lưu. Bấm <strong>Thêm tài khoản Lark</strong> bên dưới để khai báo.
                                </div>
                            )}

                            {addingRecipient ? (
                                <div className="rounded-xl border border-blue-500/30 bg-blue-500/5 p-3 space-y-2">
                                    <p className="font-semibold text-foreground">Thêm tài khoản / nhóm Lark nhận mới</p>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                        <input
                                            type="text"
                                            placeholder="Tên tài khoản / Nhóm Lark (VD: Sale Team A)"
                                            value={newRecipName}
                                            onChange={(e) => setNewRecipName(e.target.value)}
                                            className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                        <input
                                            type="text"
                                            placeholder="Bộ phận / Ghi chú (tuỳ chọn)"
                                            value={newRecipRole}
                                            onChange={(e) => setNewRecipRole(e.target.value)}
                                            className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <input
                                        type="url"
                                        placeholder="Dán Lark Bot Webhook URL (https://open.larksuite.com/open-apis/bot/v2/hook/...)"
                                        value={newRecipWebhook}
                                        onChange={(e) => setNewRecipWebhook(e.target.value)}
                                        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs font-mono"
                                    />
                                    <div className="flex justify-end gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setAddingRecipient(false)}
                                            className="px-3 py-1.5 rounded-lg border border-border text-muted-foreground hover:bg-muted text-xs"
                                        >
                                            Huỷ
                                        </button>
                                        <button
                                            type="button"
                                            disabled={savingRecipient}
                                            onClick={() => void handleAddLarkRecipient()}
                                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
                                        >
                                            {savingRecipient ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                                            Lưu người nhận
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setAddingRecipient(true)}
                                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-dashed border-blue-500/40 text-blue-500 hover:bg-blue-500/5 text-xs font-semibold"
                                >
                                    <Plus className="h-3.5 w-3.5" /> Thêm tài khoản / nhóm Lark mới
                                </button>
                            )}

                            {larkModalMode === 'send' && larkRecipients.length > 0 && (
                                <label className="flex items-center gap-2 pt-1 cursor-pointer text-[11px] text-muted-foreground">
                                    <input
                                        type="checkbox"
                                        checked={saveAsDefaultRecipient}
                                        onChange={(e) => setSaveAsDefaultRecipient(e.target.checked)}
                                        className="accent-blue-600"
                                    />
                                    Lưu làm người nhận mặc định cho máy này
                                </label>
                            )}
                        </div>

                        <div className="px-4 py-3 border-t border-border bg-muted/30 flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setLarkModalOpen(false)}
                                className="px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-medium"
                            >
                                Đóng
                            </button>
                            <button
                                type="button"
                                disabled={sendingEod || !selectedRecipientId}
                                onClick={() => void handleConfirmLarkModal()}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 text-white text-xs font-semibold disabled:opacity-50"
                            >
                                {sendingEod ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                                {larkModalMode === 'send'
                                    ? `Xác nhận gửi đến ${larkRecipients.find((r) => r.id === selectedRecipientId)?.name || 'Lark'}`
                                    : 'Lưu người nhận mặc định'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
