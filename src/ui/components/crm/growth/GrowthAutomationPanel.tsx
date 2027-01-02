import React, { useCallback, useEffect, useState } from 'react';
import {
    Activity,
    CheckCircle2,
    Clock,
    Copy,
    Globe,
    Loader2,
    RefreshCw,
    Repeat,
    Save,
    Send,
    ShieldCheck,
    Sparkles,
    Users,
    Wand2,
    Zap,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import ExternalCRMSyncPanel from '../sync/ExternalCRMSyncPanel';
import { useAppStore } from '@/store/app/appStore';
import { useAccountStore } from '@/store/accounts/accountStore';

export default function GrowthAutomationPanel() {
    const { showNotification } = useAppStore();
    const accounts = useAccountStore((s) => s.accounts);
    const [tab, setTab] = useState<'warmup' | 'dedup' | 'gotek'>('warmup');

    // Protection states
    const [warmups, setWarmups] = useState<any[]>([]);
    const [dedup, setDedup] = useState<any>(null);
    const [roundRobin, setRoundRobin] = useState<any>(null);
    const [smartSpin, setSmartSpin] = useState<any>(null);
    const [duplicates, setDuplicates] = useState<any[]>([]);
    const [ownerLocks, setOwnerLocks] = useState<any[]>([]);
    const [scanningDup, setScanningDup] = useState(false);

    // GoTek Website Lead states
    const [gotekCfg, setGotekCfg] = useState<any>(null);
    const [gotekStatus, setGotekStatus] = useState<any>(null);
    const [recentLeads, setRecentLeads] = useState<any[]>([]);
    const [pinging, setPinging] = useState(false);
    const [polling, setPolling] = useState(false);
    const [testingLead, setTestingLead] = useState(false);
    const [testName, setTestName] = useState('Nguyễn Văn Test');
    const [testPhone, setTestPhone] = useState('0989378915');
    const [testService, setTestService] = useState('Thiết kế Website & AI CSKH');
    const [testDryRun, setTestDryRun] = useState(true);

    const loadAll = useCallback(async () => {
        if (!ipc.growth) return;
        const [prot, gotek] = await Promise.all([
            ipc.growth.protectionGetAll(),
            ipc.growth.gotekGetConfig(),
        ]);
        if (prot?.success) {
            setWarmups(prot.warmups || []);
            setDedup(prot.dedup || null);
            setRoundRobin(prot.roundRobin || null);
            setSmartSpin(prot.smartSpin || null);
        }
        if (gotek?.success) {
            setGotekCfg(gotek.config || null);
            setGotekStatus(gotek.serverStatus || null);
            setRecentLeads(gotek.recentLeads || []);
        }
    }, []);

    const loadOwnerLocks = useCallback(async () => {
        if (!ipc.growth?.protectionListOwners) return;
        const res = await ipc.growth.protectionListOwners();
        if (res?.success) setOwnerLocks(res.owners || []);
    }, []);

    useEffect(() => {
        void loadAll();
        void loadOwnerLocks();
    }, [loadAll, loadOwnerLocks]);

    useEffect(() => {
        const unsub = (window as any).electronAPI?.on?.('gotek:leadProcessed', () => {
            void loadAll();
        });
        return () => unsub?.();
    }, [loadAll]);

    const handleSaveWarmup = async (w: any, patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.protectionSaveWarmup({ zalo_id: w.zalo_id, ...patch });
        if (res?.success) {
            setWarmups((prev) => prev.map((item) => (item.zalo_id === w.zalo_id ? res.warmup : item)));
            showNotification?.('success', `Đã cập nhật chế độ Nuôi nick cho "${w.display_name || w.zalo_id}"`);
        }
    };

    const handleSaveRoundRobin = async (patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.protectionSaveRoundRobin(patch);
        if (res?.success) {
            setRoundRobin(res.roundRobin);
            showNotification?.('success', 'Đã lưu cấu hình Luân phiên đa tài khoản & Tự chuyển dự phòng!');
        }
    };

    const handleSaveDedup = async (patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.protectionSaveDedup(patch);
        if (res?.success) {
            setDedup(res.dedup);
            showNotification?.('success', 'Đã lưu cấu hình Chống nhắn trùng giữa các nhân sự!');
        }
    };

    const handleSaveSmartSpin = async (patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.protectionSaveSmartSpin(patch);
        if (res?.success) {
            setSmartSpin(res.smartSpin);
            showNotification?.('success', 'Đã cập nhật cấu hình AI Smart Spin chiến dịch!');
        }
    };

    const handleScanDuplicates = async () => {
        if (!ipc.growth) return;
        setScanningDup(true);
        try {
            const res = await ipc.growth.protectionScanDuplicates({ limit: 60 });
            if (res?.success) {
                setDuplicates(res.items || []);
                showNotification?.('info', `Tìm thấy ${(res.items || []).length} khách hàng từng được ≥2 tài khoản nhắn tin.`);
            }
        } finally {
            setScanningDup(false);
        }
    };

    const handleSaveGotek = async (patch: any) => {
        if (!ipc.growth) return;
        const res = await ipc.growth.gotekSaveConfig(patch);
        if (res?.success) {
            setGotekCfg(res.config);
            showNotification?.('success', 'Đã lưu cấu hình đồng bộ Form Website gotek.asia!');
        }
    };

    const handlePingGotek = async () => {
        if (!ipc.growth) return;
        setPinging(true);
        try {
            const res = await ipc.growth.gotekPing();
            setGotekStatus(res);
            showNotification?.(
                res?.success ? 'success' : 'error',
                res?.success
                    ? `Kết nối gotek.asia OK (${res.latencyMs}ms · ${res.message})`
                    : `Chưa kết nối được gotek.asia: ${res?.error || 'offline'}`,
            );
        } finally {
            setPinging(false);
        }
    };

    const handlePollGotek = async () => {
        if (!ipc.growth) return;
        setPolling(true);
        try {
            const res = await ipc.growth.gotekPollNow();
            if (res?.success) {
                setRecentLeads(res.recentLeads || []);
                showNotification?.('info', `Đã kiểm tra gotek.asia: lấy ${res.fetched} lead mới, xử lý ${res.processed}.`);
            }
        } finally {
            setPolling(false);
        }
    };

    const handleTestGotekLead = async () => {
        if (!ipc.growth) return;
        setTestingLead(true);
        try {
            const res = await ipc.growth.gotekTestLead({
                name: testName,
                phone: testPhone,
                service: testService,
                sourceUrl: 'https://gotek.asia/lien-he',
                dryRun: testDryRun,
            });
            showNotification?.(
                res?.success ? 'success' : 'error',
                res?.success
                    ? (testDryRun ? 'Test mô phỏng thành công! Lead đã được đẩy vào Pipeline & Lark.' : 'Đã tìm Zalo và tự động gửi lời chào thật thành công!')
                    : (res?.error || 'Chưa gửi được tin chào'),
            );
            await loadAll();
        } finally {
            setTestingLead(false);
        }
    };

    const zaloAccounts = accounts.filter((a) => !a.channel || a.channel === 'zalo');

    return (
        <div className="h-full flex flex-col overflow-hidden bg-background">
            {/* Header Tabs */}
            <div className="px-5 py-3 border-b border-border bg-card/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5 bg-muted/50 p-1 rounded-xl border border-border">
                    <button
                        type="button"
                        onClick={() => setTab('warmup')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'warmup' ? 'bg-emerald-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Nuôi nick & Đa tài khoản
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('dedup')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'dedup' ? 'bg-purple-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <Wand2 className="h-3.5 w-3.5" />
                        AI Smart Spin & Chống trùng khách
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('gotek')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                            tab === 'gotek' ? 'bg-blue-600 text-white shadow-sm' : 'text-muted-foreground hover:text-foreground'
                        }`}
                    >
                        <Globe className="h-3.5 w-3.5" />
                        Form gotek.asia → Zalo 30s
                    </button>
                </div>

                <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs text-muted-foreground hover:text-foreground"
                >
                    <RefreshCw className="h-3.5 w-3.5" /> Làm mới
                </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {tab === 'warmup' && (
                    <>
                        {/* Feature #5: Multi-Account Round-Robin + Auto-Failover Pool */}
                        <div className="rounded-2xl border border-blue-500/30 bg-blue-500/5 p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                        <Repeat className="h-4 w-4 text-blue-500" />
                                        Luân phiên nhiều tài khoản Zalo & Tự chuyển dự phòng (Round-Robin Failover)
                                    </h3>
                                    <p className="text-xs text-muted-foreground mt-0.5">
                                        Khi 1 tài khoản chạm giới hạn Nuôi nick, bị tạm dừng hoặc mất kết nối giữa chiến dịch, phần khách còn lại sẽ tự động dồn sang các tài khoản dự phòng bên dưới mà không ngắt quãng.
                                    </p>
                                </div>
                                {roundRobin && (
                                    <label className="inline-flex items-center gap-2 text-xs font-bold text-foreground cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={roundRobin.autoFailoverEnabled}
                                            onChange={(e) => void handleSaveRoundRobin({ autoFailoverEnabled: e.target.checked })}
                                            className="accent-blue-600 w-4 h-4"
                                        />
                                        Bật tự chuyển dự phòng
                                    </label>
                                )}
                            </div>

                            {roundRobin && (
                                <div className="flex flex-wrap gap-2">
                                    {zaloAccounts.map((acc) => {
                                        const selected = (roundRobin.defaultPoolAccountIds || []).includes(acc.zalo_id);
                                        return (
                                            <button
                                                key={acc.zalo_id}
                                                type="button"
                                                onClick={() => {
                                                    const cur: string[] = roundRobin.defaultPoolAccountIds || [];
                                                    const next = selected ? cur.filter((id) => id !== acc.zalo_id) : [...cur, acc.zalo_id];
                                                    void handleSaveRoundRobin({ defaultPoolAccountIds: next });
                                                }}
                                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                                                    selected
                                                        ? 'border-blue-500 bg-blue-600 text-white'
                                                        : 'border-border bg-card text-foreground hover:bg-muted'
                                                }`}
                                            >
                                                <CheckCircle2 className={`h-3.5 w-3.5 ${selected ? 'opacity-100' : 'opacity-30'}`} />
                                                {acc.display_name || acc.zalo_id}
                                            </button>
                                        );
                                    })}
                                    {zaloAccounts.length === 0 && (
                                        <span className="text-xs text-muted-foreground">Chưa có tài khoản Zalo nào đang hoạt động.</span>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Feature #4: Account Warm-up Scheduler */}
                        <div className="space-y-3">
                            <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                <ShieldCheck className="h-4 w-4 text-emerald-500" />
                                Chế độ Nuôi nick & Làm ấm tài khoản tự động (Account Warm-up Scheduler)
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                Tự động tăng dần hạn mức gửi tin an toàn theo tuổi nick (Tuần 1: 20 tin/ngày → Tuần 2: 40 → Tuần 3: 70 → Tuần 4+: 120), chỉ gửi trong giờ hành chính và thêm độ trễ ngẫu nhiên tự nhiên.
                            </p>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {warmups.map((w) => {
                                    const pct = Math.min(100, Math.round((w.sent_today / Math.max(1, w.effective_daily_cap)) * 100));
                                    return (
                                        <div key={w.zalo_id} className={`rounded-2xl border p-4 space-y-3 ${w.enabled ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border bg-card'}`}>
                                            <div className="flex items-center justify-between gap-2">
                                                <div>
                                                    <p className="text-sm font-bold text-foreground">{w.display_name}</p>
                                                    <p className="text-[11px] text-muted-foreground">
                                                        Ngày thứ {w.age_days} (Tuần {w.week_number}) · Khuyến nghị {w.recommended_daily_cap} tin/ngày
                                                    </p>
                                                </div>
                                                <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={w.enabled}
                                                        onChange={(e) => void handleSaveWarmup(w, { enabled: e.target.checked })}
                                                        className="accent-emerald-600 w-4 h-4"
                                                    />
                                                    {w.enabled ? 'Đang bảo vệ' : 'Tắt'}
                                                </label>
                                            </div>

                                            <div>
                                                <div className="flex items-center justify-between text-[11px] mb-1">
                                                    <span className="text-muted-foreground">Hôm nay đã gửi</span>
                                                    <span className="font-bold text-foreground">{w.sent_today} / {w.effective_daily_cap} tin ({pct}%)</span>
                                                </div>
                                                <div className="h-2 rounded-full bg-muted overflow-hidden">
                                                    <div className={`h-full rounded-full ${pct >= 90 ? 'bg-red-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-3 gap-2 text-[11px]">
                                                <div>
                                                    <label className="text-muted-foreground block mb-0.5">Hạn mức riêng (0=tự động)</label>
                                                    <input
                                                        type="number"
                                                        defaultValue={w.custom_daily_cap}
                                                        onBlur={(e) => void handleSaveWarmup(w, { custom_daily_cap: Number(e.target.value) })}
                                                        className="w-full rounded-lg border border-input bg-background px-2 py-1 text-xs"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-muted-foreground block mb-0.5">Giờ bắt đầu</label>
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        max={23}
                                                        defaultValue={w.work_hour_start}
                                                        onBlur={(e) => void handleSaveWarmup(w, { work_hour_start: Number(e.target.value) })}
                                                        className="w-full rounded-lg border border-input bg-background px-2 py-1 text-xs"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="text-muted-foreground block mb-0.5">Giờ kết thúc</label>
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        max={24}
                                                        defaultValue={w.work_hour_end}
                                                        onBlur={(e) => void handleSaveWarmup(w, { work_hour_end: Number(e.target.value) })}
                                                        className="w-full rounded-lg border border-input bg-background px-2 py-1 text-xs"
                                                    />
                                                </div>
                                            </div>

                                            <div className="flex items-center justify-between text-[10px] text-muted-foreground pt-1 border-t border-border/50">
                                                <span className="inline-flex items-center gap-1">
                                                    <Clock className="h-3 w-3" /> Trễ ngẫu nhiên: {w.jitter_min_sec}–{w.jitter_max_sec}s
                                                </span>
                                                <span className={w.within_work_hours ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                                                    {w.within_work_hours ? 'Trong giờ cho phép' : 'Ngoài khung giờ gửi'}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </>
                )}

                {tab === 'dedup' && (
                    <div className="space-y-5">
                        {/* Feature #3: AI Smart Spin */}
                        {smartSpin && (
                            <div className="rounded-2xl border border-purple-500/35 bg-purple-500/5 p-5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                            <Sparkles className="h-4 w-4 text-purple-500" />
                                            AI Smart Spin cá nhân hoá tin nhắn Chiến dịch
                                        </h3>
                                        <p className="text-xs text-muted-foreground mt-0.5">
                                            Tự động xoay biến thể văn phong tự nhiên cho từng khách hàng theo xưng hô (Anh/Chị) và lịch sử chat cũ để tránh bị Zalo đánh spam trùng nội dung, giữ nguyên 100% SĐT/link/giá tiền. Hỗ trợ cả cú pháp <code className="px-1 rounded bg-muted">{'{Chào|Xin chào|Em chào}'}</code>.
                                        </p>
                                    </div>
                                    <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={smartSpin.enabled}
                                            onChange={(e) => void handleSaveSmartSpin({ enabled: e.target.checked })}
                                            className="accent-purple-600 w-4 h-4"
                                        />
                                        {smartSpin.enabled ? 'Đang bật' : 'Đang tắt'}
                                    </label>
                                </div>
                                <div className="flex flex-wrap gap-4 text-xs pt-1">
                                    <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={smartSpin.useAiModel}
                                            onChange={(e) => void handleSaveSmartSpin({ useAiModel: e.target.checked })}
                                            className="accent-purple-600"
                                        />
                                        Dùng Model AI viết lại tự nhiên (tự fallback tức thì nếu AI tắt)
                                    </label>
                                    <label className="inline-flex items-center gap-2 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={smartSpin.includeChatHistory}
                                            onChange={(e) => void handleSaveSmartSpin({ includeChatHistory: e.target.checked })}
                                            className="accent-purple-600"
                                        />
                                        Tham khảo lịch sử trò chuyện gần đây của khách
                                    </label>
                                </div>
                            </div>
                        )}

                        {/* Feature #6: Cross-Account Contact Deduplication */}
                        {dedup && (
                            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                            <Users className="h-4 w-4 text-blue-500" />
                                            Chống nhắn trùng khách giữa các nhân sự (Cross-Account Deduplication)
                                        </h3>
                                        <p className="text-xs text-muted-foreground mt-0.5">
                                            Trước khi gửi chiến dịch, tự kiểm tra xem SĐT / UID này đã có tài khoản Zalo khác trong hệ thống chăm sóc gần đây chưa để tránh làm phiền khách.
                                        </p>
                                    </div>
                                    <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={dedup.enabled}
                                            onChange={(e) => void handleSaveDedup({ enabled: e.target.checked })}
                                            className="accent-blue-600 w-4 h-4"
                                        />
                                        {dedup.enabled ? 'Đang bảo vệ' : 'Đang tắt'}
                                    </label>
                                </div>

                                <div className="flex flex-wrap items-end gap-3">
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Cửa sổ kiểm tra trùng (ngày)</label>
                                        <input
                                            type="number"
                                            min={1}
                                            max={90}
                                            value={dedup.windowDays}
                                            onChange={(e) => void handleSaveDedup({ windowDays: Number(e.target.value) })}
                                            className="w-28 rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Hành động khi phát hiện trùng</label>
                                        <select
                                            value={dedup.mode}
                                            onChange={(e) => void handleSaveDedup({ mode: e.target.value })}
                                            className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        >
                                            <option value="skip">Tự động bỏ qua không gửi trùng</option>
                                            <option value="warn">Chỉ ghi nhận cảnh báo</option>
                                        </select>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={scanningDup}
                                        onClick={() => void handleScanDuplicates()}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-50"
                                    >
                                        {scanningDup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
                                        Quét khách đang trùng giữa các tài khoản
                                    </button>
                                </div>

                                {duplicates.length > 0 && (
                                    <div className="rounded-xl border border-border overflow-hidden">
                                        <table className="w-full text-xs">
                                            <thead className="bg-muted/40 text-muted-foreground text-left">
                                                <tr>
                                                    <th className="px-3 py-2">Khách hàng</th>
                                                    <th className="px-3 py-2">SĐT</th>
                                                    <th className="px-3 py-2">Các tài khoản đang nhắn trùng (bấm để khóa phụ trách)</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-border/60">
                                                {duplicates.map((d) => (
                                                    <tr key={`${d.contact_id}_${d.phone || ''}`}>
                                                        <td className="px-3 py-2 font-semibold text-foreground">{d.display_name}</td>
                                                        <td className="px-3 py-2 font-mono text-muted-foreground">{d.phone || '—'}</td>
                                                        <td className="px-3 py-2">
                                                            <div className="flex flex-wrap gap-1.5">
                                                                {d.accounts.map((a: any) => (
                                                                    <button
                                                                        key={a.owner_zalo_id}
                                                                        type="button"
                                                                        title={`Khóa "${a.account_name}" làm tài khoản phụ trách chính`}
                                                                        onClick={async () => {
                                                                            if (!ipc.growth?.protectionAssignOwner) return;
                                                                            const res = await ipc.growth.protectionAssignOwner({
                                                                                phone: d.phone || undefined,
                                                                                contactId: d.contact_id,
                                                                                primaryOwnerZaloId: a.owner_zalo_id,
                                                                                displayName: d.display_name,
                                                                            });
                                                                            if (res?.success) {
                                                                                showNotification?.('success', `Đã khóa "${a.account_name}" phụ trách khách ${d.display_name}`);
                                                                                await loadOwnerLocks();
                                                                            } else {
                                                                                showNotification?.('error', res?.error || 'Không thể khóa phụ trách');
                                                                            }
                                                                        }}
                                                                        className="px-2 py-0.5 rounded-full bg-amber-500/15 hover:bg-emerald-500/20 text-amber-500 hover:text-emerald-500 text-[10px] font-semibold transition-colors"
                                                                    >
                                                                        {a.account_name} ({a.msg_count} tin) · Khóa
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>
                                )}

                                {ownerLocks.length > 0 && (
                                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3 space-y-2">
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-semibold text-emerald-500">
                                                Khách đã khóa tài khoản phụ trách chính ({ownerLocks.length})
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => void loadOwnerLocks()}
                                                className="text-[11px] text-muted-foreground hover:text-foreground"
                                            >
                                                Làm mới
                                            </button>
                                        </div>
                                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                                            {ownerLocks.map((lk: any) => (
                                                <div key={lk.normalized_key} className="flex items-center justify-between gap-2 text-[11px] bg-background/60 rounded-lg px-2.5 py-1.5 border border-border/60">
                                                    <div className="min-w-0 truncate">
                                                        <span className="font-semibold text-foreground">{lk.display_name || lk.normalized_key}</span>
                                                        <span className="text-muted-foreground"> · {lk.primary_owner_zalo_id}</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={async () => {
                                                            if (!ipc.growth?.protectionReleaseOwner) return;
                                                            const res = await ipc.growth.protectionReleaseOwner({ normalizedKey: lk.normalized_key });
                                                            if (res?.success) {
                                                                showNotification?.('success', 'Đã gỡ khóa phụ trách khách hàng');
                                                                await loadOwnerLocks();
                                                            }
                                                        }}
                                                        className="px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-red-400 shrink-0"
                                                    >
                                                        Gỡ khóa
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {tab === 'gotek' && gotekCfg && (
                    <div className="space-y-5">
                        {/* Server Connection & Failover Banner */}
                        <div className="rounded-2xl border border-blue-500/35 bg-blue-500/5 p-4 flex flex-wrap items-center justify-between gap-3">
                            <div className="space-y-1">
                                <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                                    <Globe className="h-4 w-4 text-blue-500" />
                                    Đồng bộ Form Website gotek.asia → Tự nhắn Zalo chào khách trong 30 giây
                                </h3>
                                <p className="text-xs text-muted-foreground">
                                    Cơ chế dự phòng kép: tự ưu tiên <code className="px-1 rounded bg-muted">/api/leads/pending</code> → tự chuyển sang <code className="px-1 rounded bg-muted">/wp-json/zago/v1/leads/pending</code> (WordPress Plugin v1.2.0) → hỗ trợ cả Webhook đẩy trực tiếp.
                                </p>
                                {gotekStatus && (
                                    <p className={`text-[11px] font-semibold ${gotekStatus.ok ? 'text-emerald-500' : 'text-amber-500'}`}>
                                        Trạng thái máy chủ: {gotekStatus.message} {gotekStatus.latencyMs ? `(${gotekStatus.latencyMs}ms)` : ''}
                                    </p>
                                )}
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    disabled={pinging}
                                    onClick={() => void handlePingGotek()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-card hover:bg-muted text-xs font-semibold"
                                >
                                    {pinging ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5 text-emerald-500" />}
                                    Kiểm tra gotek.asia
                                </button>
                                <button
                                    type="button"
                                    disabled={polling}
                                    onClick={() => void handlePollGotek()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                                >
                                    {polling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                                    Kéo lead mới ngay
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                            {/* Left: Configuration */}
                            <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs">
                                <div className="flex items-center justify-between">
                                    <span className="font-bold text-foreground">Cấu hình tự động chào khách Website</span>
                                    <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={gotekCfg.enabled}
                                            onChange={(e) => void handleSaveGotek({ enabled: e.target.checked })}
                                            className="accent-blue-600 w-4 h-4"
                                        />
                                        {gotekCfg.enabled ? 'Đang bật' : 'Tắt'}
                                    </label>
                                </div>

                                <div className="grid grid-cols-3 gap-2">
                                    <div className="col-span-2">
                                        <label className="block text-[11px] text-muted-foreground mb-1">Máy chủ GoTek API</label>
                                        <input
                                            value={gotekCfg.serverBaseUrl}
                                            onChange={(e) => setGotekCfg({ ...gotekCfg, serverBaseUrl: e.target.value })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] text-muted-foreground mb-1">Chu kỳ kéo (giây)</label>
                                        <input
                                            type="number"
                                            min={15}
                                            max={300}
                                            value={gotekCfg.pollIntervalSeconds}
                                            onChange={(e) => setGotekCfg({ ...gotekCfg, pollIntervalSeconds: Number(e.target.value) })}
                                            className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-[11px] text-muted-foreground mb-1">
                                        Mẫu tin nhắn tự động chào khách (<code className="px-1 bg-muted rounded">{'{name}'}</code>, <code className="px-1 bg-muted rounded">{'{service}'}</code>, <code className="px-1 bg-muted rounded">{'{phone}'}</code>)
                                    </label>
                                    <textarea
                                        rows={3}
                                        value={gotekCfg.greetingTemplate}
                                        onChange={(e) => setGotekCfg({ ...gotekCfg, greetingTemplate: e.target.value })}
                                        className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                    />
                                </div>

                                <div className="flex flex-wrap gap-3">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={gotekCfg.autoEnrollFollowup}
                                            onChange={(e) => setGotekCfg({ ...gotekCfg, autoEnrollFollowup: e.target.checked })}
                                            className="accent-blue-600"
                                        />
                                        Tự đưa vào Follow-up 1-3-7-30
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={gotekCfg.larkNotifyEnabled}
                                            onChange={(e) => setGotekCfg({ ...gotekCfg, larkNotifyEnabled: e.target.checked })}
                                            className="accent-blue-600"
                                        />
                                        Báo ngay về Lark Bot
                                    </label>
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={gotekCfg.remoteDedupSyncEnabled}
                                            onChange={(e) => setGotekCfg({ ...gotekCfg, remoteDedupSyncEnabled: e.target.checked })}
                                            className="accent-blue-600"
                                        />
                                        Chống trùng đa máy qua gotek.asia
                                    </label>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            void navigator.clipboard?.writeText('https://gotek.asia/wp-json/zago/v1/leads/submit');
                                            showNotification?.('success', 'Đã copy endpoint nhận Form Website gotek.asia!');
                                        }}
                                        className="inline-flex items-center gap-1 text-[11px] text-blue-500 hover:underline"
                                    >
                                        <Copy className="h-3 w-3" /> Copy Endpoint gắn vào Form Website
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void handleSaveGotek(gotekCfg)}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold"
                                    >
                                        <Save className="h-3.5 w-3.5" /> Lưu cấu hình
                                    </button>
                                </div>
                            </div>

                            {/* Right: Live Test Form Simulator */}
                            <div className="rounded-2xl border border-border bg-card p-4 space-y-3 text-xs">
                                <h4 className="font-bold text-foreground flex items-center gap-1.5">
                                    <Send className="h-3.5 w-3.5 text-emerald-500" />
                                    Kiểm thử luồng khách điền Form gotek.asia ngay
                                </h4>
                                <div className="grid grid-cols-2 gap-2">
                                    <input
                                        value={testName}
                                        onChange={(e) => setTestName(e.target.value)}
                                        placeholder="Họ tên khách"
                                        className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                    />
                                    <input
                                        value={testPhone}
                                        onChange={(e) => setTestPhone(e.target.value)}
                                        placeholder="Số điện thoại Zalo"
                                        className="rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                    />
                                </div>
                                <input
                                    value={testService}
                                    onChange={(e) => setTestService(e.target.value)}
                                    placeholder="Dịch vụ quan tâm"
                                    className="w-full rounded-lg border border-input bg-background px-2.5 py-1.5 text-xs"
                                />
                                <div className="flex items-center justify-between gap-2">
                                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-[11px] text-muted-foreground">
                                        <input
                                            type="checkbox"
                                            checked={testDryRun}
                                            onChange={(e) => setTestDryRun(e.target.checked)}
                                            className="accent-blue-600"
                                        />
                                        Chạy thử mô phỏng (không gửi Zalo thật)
                                    </label>
                                    <button
                                        type="button"
                                        disabled={testingLead}
                                        onClick={() => void handleTestGotekLead()}
                                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold disabled:opacity-50"
                                    >
                                        {testingLead ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                                        Chạy thử luồng
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* Recent Greeted Leads Table */}
                        <div className="rounded-2xl border border-border bg-card overflow-hidden">
                            <div className="px-4 py-2.5 border-b border-border bg-muted/20 font-bold text-xs text-foreground">
                                Lịch sử khách từ Website gotek.asia ({recentLeads.length})
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead className="bg-muted/30 text-muted-foreground text-left">
                                        <tr>
                                            <th className="px-3 py-2">Thời gian</th>
                                            <th className="px-3 py-2">Khách hàng</th>
                                            <th className="px-3 py-2">SĐT</th>
                                            <th className="px-3 py-2">Dịch vụ</th>
                                            <th className="px-3 py-2">Trạng thái Zalo</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border/50">
                                        {recentLeads.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="px-4 py-6 text-center text-muted-foreground">
                                                    Chưa có khách nào từ Form Website. Hãy bấm "Chạy thử luồng" ở trên để kiểm tra ngay.
                                                </td>
                                            </tr>
                                        ) : (
                                            recentLeads.map((l) => (
                                                <tr key={l.id}>
                                                    <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                                                        {new Date(l.created_at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}
                                                    </td>
                                                    <td className="px-3 py-2 font-semibold text-foreground">{l.name}</td>
                                                    <td className="px-3 py-2 font-mono">{l.phone}</td>
                                                    <td className="px-3 py-2 text-muted-foreground">{l.service}</td>
                                                    <td className="px-3 py-2">
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                            l.status === 'greeted'
                                                                ? 'bg-emerald-500/15 text-emerald-500'
                                                                : l.status === 'skipped_dedup'
                                                                    ? 'bg-amber-500/15 text-amber-500'
                                                                    : 'bg-red-500/15 text-red-400'
                                                        }`}>
                                                            {l.status === 'greeted' ? 'Đã tự chào Zalo' : l.error_message || l.status}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* ZAGO15 #7: Bidirectional Customer Sync for BOTH SaleMate CRM & GoTek CRM */}
                        <div className="pt-4 border-t border-border">
                            <ExternalCRMSyncPanel />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
