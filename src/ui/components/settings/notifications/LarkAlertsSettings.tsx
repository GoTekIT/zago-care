import React, { useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { SettingsSection } from '../settingsUi';
import {
    AlertIcon,
    BarChartIcon,
    ClockIcon,
    InboxIcon,
    MegaphoneIcon,
    MessageSquareIcon,
    WifiOffIcon,
} from '@/components/common/icons';

interface LarkConfig {
    enabled: boolean;
    webhookUrl: string;
    slaEnabled: boolean;
    slaMinutes: number;
    disconnectAlertEnabled: boolean;
    rateLimitAlertEnabled: boolean;
    dailyReportEnabled: boolean;
    dailyReportHour: number;
}

export default function LarkAlertsSettings() {
    const [cfg, setCfg] = useState<LarkConfig | null>(null);
    const [autoAssign, setAutoAssign] = useState<{ enabled: boolean; includeBoss: boolean }>({ enabled: false, includeBoss: true });
    const [kpi, setKpi] = useState<any>(null);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [sendingReport, setSendingReport] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);

    const flash = (msg: string) => {
        setNotice(msg);
        setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 4500);
    };

    useEffect(() => {
        let alive = true;
        Promise.all([
            ipc.lark?.getConfig?.(),
            ipc.collab?.getAutoAssignConfig?.(),
            ipc.lark?.getKpiSnapshot?.(),
        ]).then(([lRes, aRes, kRes]) => {
            if (!alive) return;
            if (lRes?.success && lRes.config) setCfg(lRes.config);
            if (aRes?.success && aRes.config) setAutoAssign(aRes.config);
            if (kRes?.success && kRes.snapshot) setKpi(kRes.snapshot);
        }).catch(() => {});
        return () => { alive = false; };
    }, []);

    const handleSaveLark = async (patch: Partial<LarkConfig>) => {
        if (!cfg) return;
        const next = { ...cfg, ...patch };
        setCfg(next);
        setSaving(true);
        try {
            const res = await ipc.lark?.saveConfig?.(next);
            if (res?.success && res.config) setCfg(res.config);
        } finally {
            setSaving(false);
        }
    };

    const handleToggleAutoAssign = async (patch: Partial<{ enabled: boolean; includeBoss: boolean }>) => {
        const next = { ...autoAssign, ...patch };
        setAutoAssign(next);
        const res = await ipc.collab?.setAutoAssignConfig?.(next);
        if (res?.success && res.config) setAutoAssign(res.config);
    };

    const handleTest = async () => {
        if (!cfg) return;
        setTesting(true);
        try {
            const res = await ipc.lark?.testAlert?.({ webhookUrl: cfg.webhookUrl });
            flash(res?.success ? 'Đã gửi tin nhắn thử nghiệm tới Lark Bot thành công!' : `Lỗi gửi Lark: ${res?.error || 'Không xác định'}`);
        } finally {
            setTesting(false);
        }
    };

    const handleSendKpiNow = async () => {
        setSendingReport(true);
        try {
            const res = await ipc.lark?.sendDailyReportNow?.();
            if (res?.snapshot) setKpi(res.snapshot);
            flash(res?.success ? 'Đã gửi báo cáo KPI hôm nay qua Lark Bot!' : `Lỗi gửi báo cáo: ${res?.error || 'Không xác định'}`);
        } finally {
            setSendingReport(false);
        }
    };

    return (
        <>
            {/* Round-Robin Team Assignment */}
            <SettingsSection
                title="Chia hội thoại tự động (Round-Robin — Đội Sale 10 máy)"
                description="Tự động phân bổ khách nhắn mới theo vòng tròn cho các nhân sự / máy đang online, chống trả lời đè."
            >
                <div className="space-y-3 text-xs">
                    <label className="flex items-center justify-between gap-3 cursor-pointer">
                        <div>
                            <p className="font-medium text-foreground">Bật tự động chia hội thoại mới theo vòng tròn</p>
                            <p className="text-[11px] text-muted-foreground">Khi có khách mới chưa ai phụ trách, hệ thống tự gán đều cho các nhân sự online.</p>
                        </div>
                        <input
                            type="checkbox"
                            checked={autoAssign.enabled}
                            onChange={(e) => handleToggleAutoAssign({ enabled: e.target.checked })}
                            className="accent-blue-500 w-4 h-4"
                        />
                    </label>
                    {autoAssign.enabled && (
                        <label className="flex items-center gap-2 text-[11px] text-muted-foreground cursor-pointer">
                            <input
                                type="checkbox"
                                checked={autoAssign.includeBoss}
                                onChange={(e) => handleToggleAutoAssign({ includeBoss: e.target.checked })}
                                className="accent-blue-500 w-3.5 h-3.5"
                            />
                            Bao gồm cả máy chủ (Quản lý) trong vòng chia
                        </label>
                    )}
                </div>
            </SettingsSection>

            {/* Lark Bot SLA & Daily KPI */}
            {cfg && (
                <SettingsSection
                    title="Cảnh báo Lark Bot SLA & Báo cáo KPI tự động"
                    description="Nhận cảnh báo tức thì qua Lark khi khách chờ quá hạn SLA, Zalo mất kết nối, chạm giới hạn nền tảng, và tổng hợp KPI cuối ngày."
                >
                    <div className="space-y-3 text-xs">
                        {notice && (
                            <div className="px-3 py-2 rounded-lg bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs">
                                {notice}
                            </div>
                        )}

                        <label className="flex items-center justify-between gap-3 cursor-pointer">
                            <div>
                                <p className="font-medium text-foreground">Bật hệ thống cảnh báo Lark Bot</p>
                                <p className="text-[11px] text-muted-foreground">Mặc định kết nối sẵn Webhook Lark Bot GoTek của bạn.</p>
                            </div>
                            <input
                                type="checkbox"
                                checked={cfg.enabled}
                                onChange={(e) => handleSaveLark({ enabled: e.target.checked })}
                                className="accent-blue-500 w-4 h-4"
                            />
                        </label>

                        <div>
                            <label className="text-[11px] text-muted-foreground block mb-1">Lark Bot Webhook URL</label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={cfg.webhookUrl}
                                    onChange={(e) => setCfg({ ...cfg, webhookUrl: e.target.value })}
                                    onBlur={() => handleSaveLark({ webhookUrl: cfg.webhookUrl })}
                                    className="flex-1 bg-card border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground font-mono outline-none focus:border-blue-500"
                                />
                                <button
                                    type="button"
                                    disabled={testing || saving}
                                    onClick={handleTest}
                                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
                                >
                                    {testing ? 'Đang gửi...' : 'Thử kết nối'}
                                </button>
                            </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-border/70 bg-muted/20 cursor-pointer">
                                <div className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={cfg.slaEnabled}
                                        onChange={(e) => handleSaveLark({ slaEnabled: e.target.checked })}
                                        className="accent-blue-500"
                                    />
                                    <ClockIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                                    <span>Cảnh báo khách chờ quá</span>
                                </div>
                                <div className="flex items-center gap-1">
                                    <input
                                        type="number"
                                        min={1}
                                        max={240}
                                        value={cfg.slaMinutes}
                                        onChange={(e) => handleSaveLark({ slaMinutes: Math.max(1, Number(e.target.value) || 10) })}
                                        className="w-14 bg-card border border-input rounded px-1.5 py-0.5 text-center text-xs"
                                    />
                                    <span className="text-muted-foreground">phút</span>
                                </div>
                            </label>

                            <label className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-border/70 bg-muted/20 cursor-pointer">
                                <div className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={cfg.dailyReportEnabled}
                                        onChange={(e) => handleSaveLark({ dailyReportEnabled: e.target.checked })}
                                        className="accent-blue-500"
                                    />
                                    <BarChartIcon className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                                    <span>Báo cáo KPI mỗi ngày lúc</span>
                                </div>
                                <div className="flex items-center gap-1">
                                    <input
                                        type="number"
                                        min={0}
                                        max={23}
                                        value={cfg.dailyReportHour}
                                        onChange={(e) => handleSaveLark({ dailyReportHour: Math.max(0, Math.min(23, Number(e.target.value) || 18)) })}
                                        className="w-14 bg-card border border-input rounded px-1.5 py-0.5 text-center text-xs"
                                    />
                                    <span className="text-muted-foreground">:00</span>
                                </div>
                            </label>

                            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-border/70 bg-muted/20 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={cfg.disconnectAlertEnabled}
                                    onChange={(e) => handleSaveLark({ disconnectAlertEnabled: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                <WifiOffIcon className="h-3.5 w-3.5 text-red-400 shrink-0" />
                                <span>Báo ngay khi Zalo mất kết nối / xung đột phiên</span>
                            </label>

                            <label className="flex items-center gap-2 p-2.5 rounded-lg border border-border/70 bg-muted/20 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={cfg.rateLimitAlertEnabled}
                                    onChange={(e) => handleSaveLark({ rateLimitAlertEnabled: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                <AlertIcon className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                                <span>Báo ngay khi chạm giới hạn nền tảng / tự dừng chiến dịch</span>
                            </label>
                        </div>

                        {kpi && (
                            <div className="rounded-xl border border-border/70 bg-muted/30 p-3 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                                    <span>Hôm nay ({kpi.dateLabel}):</span>
                                    <span className="inline-flex items-center gap-1"><InboxIcon className="h-3 w-3 text-blue-400" /> Khách đến <strong className="text-foreground">{kpi.incomingMessages}</strong></span>
                                    <span className="inline-flex items-center gap-1"><MessageSquareIcon className="h-3 w-3 text-emerald-400" /> Đã trả lời <strong className="text-foreground">{kpi.outgoingMessages}</strong></span>
                                    <span className="inline-flex items-center gap-1"><MegaphoneIcon className="h-3 w-3 text-purple-400" /> Chiến dịch <strong className="text-emerald-400">{kpi.campaignSent}</strong>/{kpi.campaignSent + kpi.campaignFailed}</span>
                                    <span className="inline-flex items-center gap-1"><ClockIcon className="h-3 w-3 text-amber-400" /> Quá SLA <strong className={kpi.overdueSlaCount > 0 ? 'text-red-400' : 'text-foreground'}>{kpi.overdueSlaCount}</strong></span>
                                </div>
                                <button
                                    type="button"
                                    disabled={sendingReport}
                                    onClick={handleSendKpiNow}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium disabled:opacity-50"
                                >
                                    <BarChartIcon className="h-3.5 w-3.5" />
                                    {sendingReport ? 'Đang gửi...' : 'Gửi báo cáo KPI ngay'}
                                </button>
                            </div>
                        )}
                    </div>
                </SettingsSection>
            )}
        </>
    );
}
