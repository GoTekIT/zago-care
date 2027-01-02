/**
 * Customer360AndSummaryCard.tsx
 * Mounted in ConversationInfo right sidebar:
 *  1) 1-Click AI Long Conversation Summarizer & Order Extractor (+ 1-click ERP Task & Hot Pipeline creation)
 *  2) Customer 360° Cross-Channel Profile (auto-links Zalo <-> Facebook <-> Telegram contacts sharing the same phone)
 */
import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  ExternalLink,
  FileText,
  Layers,
  Loader2,
  MapPin,
  MessageSquare,
  Package,
  Phone,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  User,
} from 'lucide-react';
import ipc from '@/lib/ipc';
import { useAccountStore } from '@/store/accounts/accountStore';
import { useChatStore } from '@/store/chat/chatStore';
import { useAppStore } from '@/store/app/appStore';

interface Props {
  ownerZaloId: string;
  contactId: string;
  channel?: string;
}

const CHANNEL_TAG: Record<string, { label: string; cls: string }> = {
  zalo:          { label: 'Zalo',     cls: 'bg-blue-500/15 text-blue-400 border-blue-500/30' },
  facebook:      { label: 'Facebook', cls: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30' },
  telegram:      { label: 'Telegram', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  telegram_user: { label: 'Telegram', cls: 'bg-sky-500/15 text-sky-400 border-sky-500/30' },
  telegram_bot:  { label: 'TG Bot',   cls: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30' },
};

export default function Customer360AndSummaryCard({ ownerZaloId, contactId, channel }: Props) {
  const showNotification = useAppStore((s) => s.showNotification);
  const setActiveAccount = useAccountStore((s) => s.setActiveAccount);
  const setActiveThread = useChatStore((s) => s.setActiveThread);

  // 1-Click Summarizer & Order Extraction state
  const [summarizing, setSummarizing] = useState(false);
  const [summaryData, setSummaryData] = useState<any>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const [taskCreated, setTaskCreated] = useState(false);

  // Customer 360° Cross-Channel state
  const [loading360, setLoading360] = useState(false);
  const [profile360, setProfile360] = useState<any>(null);

  useEffect(() => {
    setSummaryData(null);
    setTaskCreated(false);
    if (!ownerZaloId || !contactId || !ipc.ops?.customer360) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (cancelled) return;
      setLoading360(true);
      ipc.ops
        .customer360({ ownerZaloId, contactId })
        .then((res) => {
          if (!cancelled && res?.success) setProfile360(res.data);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading360(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ownerZaloId, contactId]);

  const handleSummarize = async () => {
    if (!ipc.ops?.summarizeOrder || summarizing) return;
    setSummarizing(true);
    setTaskCreated(false);
    try {
      const res = await ipc.ops.summarizeOrder({
        zaloId: ownerZaloId,
        threadId: contactId,
        channel,
        limit: 120,
      });
      if (res?.success) {
        setSummaryData(res);
      } else {
        showNotification(res?.error || 'Không thể tóm tắt hội thoại', 'error');
      }
    } catch (err: any) {
      showNotification(err?.message || 'Lỗi tóm tắt AI', 'error');
    } finally {
      setSummarizing(false);
    }
  };

  const handleCreateErpOrder = async () => {
    if (!summaryData?.order || !ipc.ops?.createOrderErpTask || creatingTask) return;
    const o = summaryData.order;
    setCreatingTask(true);
    try {
      const dealNum = Number(String(o.totalAmount || '').replace(/[^\d]/g, '')) || 0;
      const title = `Đơn hàng / Chốt sale: ${o.customerName || contactId}${o.products ? ` - ${o.products}` : ''}`;
      const desc = [
        o.phone ? `SĐT: ${o.phone}` : '',
        o.address ? `Địa chỉ: ${o.address}` : '',
        o.products ? `Sản phẩm: ${o.products}${o.quantity ? ` (SL: ${o.quantity})` : ''}` : '',
        o.totalAmount ? `Giá trị: ${o.totalAmount}` : '',
        o.note ? `Ghi chú: ${o.note}` : '',
        ...(summaryData.summaryBullets || []).map((b: string) => `- ${b}`),
      ]
        .filter(Boolean)
        .join('\n');
      const res = await ipc.ops.createOrderErpTask({
        ownerZaloId,
        contactId,
        title,
        description: desc,
        phone: o.phone || '',
        dealValue: dealNum,
      });
      if (res?.success) {
        setTaskCreated(true);
        showNotification('Đã tạo công việc ERP & đẩy khách vào Pipeline Nóng!', 'success');
      } else {
        showNotification(res?.error || 'Không tạo được công việc ERP', 'error');
      }
    } finally {
      setCreatingTask(false);
    }
  };

  const linkedOthers = (profile360?.linkedChannels || []).filter(
    (c: any) => !(c.ownerZaloId === ownerZaloId && c.contactId === contactId),
  );

  return (
    <div className="px-3 py-2.5 space-y-2.5 border-t border-border">
      {/* 1. AI 1-Click Summary & Order Extraction */}
      <div className="rounded-xl border border-purple-500/25 bg-purple-500/5 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-purple-400 shrink-0" />
            <span className="text-[11px] font-bold text-foreground truncate">AI Tóm tắt & Bóc đơn</span>
          </div>
          <button
            type="button"
            disabled={summarizing}
            onClick={handleSummarize}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-[10px] font-semibold disabled:opacity-50 shrink-0"
          >
            {summarizing ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
            <span>{summarizing ? 'Đang tóm tắt...' : summaryData ? 'Tóm tắt lại' : 'Tóm tắt 1 chạm'}</span>
          </button>
        </div>

        {summaryData && (
          <div className="space-y-2 pt-1 text-[11px]">
            <ul className="space-y-1 text-foreground/90 leading-relaxed">
              {(summaryData.summaryBullets || []).map((b: string, i: number) => (
                <li key={i} className="flex items-start gap-1.5">
                  <span className="text-purple-400 mt-0.5">•</span>
                  <span>{b}</span>
                </li>
              ))}
            </ul>

            {summaryData.order && (
              <div className="rounded-lg border border-border bg-card/80 p-2 space-y-1 text-[10px]">
                <p className="font-bold text-foreground flex items-center gap-1">
                  <ShoppingBag className="w-3 h-3 text-emerald-400" /> Thông tin bóc tách ({summaryData.order.intent || 'CSKH'})
                </p>
                {summaryData.order.customerName && (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <User className="w-3 h-3 shrink-0" /> <span className="text-foreground">{summaryData.order.customerName}</span>
                  </p>
                )}
                {summaryData.order.phone && (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <Phone className="w-3 h-3 shrink-0" /> <span className="text-emerald-400 font-mono">{summaryData.order.phone}</span>
                  </p>
                )}
                {summaryData.order.address && (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <MapPin className="w-3 h-3 shrink-0" /> <span className="text-foreground">{summaryData.order.address}</span>
                  </p>
                )}
                {(summaryData.order.products || summaryData.order.totalAmount) && (
                  <p className="flex items-center gap-1.5 text-muted-foreground">
                    <Package className="w-3 h-3 shrink-0" />
                    <span className="text-foreground">
                      {[summaryData.order.products, summaryData.order.quantity ? `SL: ${summaryData.order.quantity}` : '', summaryData.order.totalAmount]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </p>
                )}
                <button
                  type="button"
                  disabled={creatingTask || taskCreated}
                  onClick={handleCreateErpOrder}
                  className={`mt-1.5 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-semibold transition-colors ${
                    taskCreated
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {taskCreated ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" /> Đã tạo Task ERP & Pipeline Nóng
                    </>
                  ) : creatingTask ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" /> Đang tạo...
                    </>
                  ) : (
                    <>
                      <Briefcase className="w-3 h-3" /> Tạo Task ERP & Đẩy Pipeline Nóng
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Customer 360° Cross-Channel Profile */}
      <div className="rounded-xl border border-blue-500/25 bg-blue-500/5 p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Layers className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="text-[11px] font-bold text-foreground truncate">Khách hàng 360° xuyên kênh</span>
          </div>
          {loading360 && <RefreshCw className="w-3 h-3 text-blue-400 animate-spin" />}
        </div>

        {profile360?.phone ? (
          <p className="text-[10px] text-muted-foreground flex items-center gap-1">
            <Phone className="w-3 h-3 text-blue-400" />
            SĐT liên kết: <span className="font-mono text-foreground font-semibold">{profile360.phone}</span>
          </p>
        ) : (
          <p className="text-[10px] text-muted-foreground">
            Cập nhật SĐT khách (hoặc để khách gửi SĐT) để tự động liên kết Zalo ↔ Facebook ↔ Telegram.
          </p>
        )}

        {linkedOthers.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-[10px] font-semibold text-blue-400">
              Tìm thấy {linkedOthers.length} kênh khác của khách này:
            </p>
            {linkedOthers.map((c: any) => {
              const badge = CHANNEL_TAG[c.channel] || CHANNEL_TAG.zalo;
              return (
                <button
                  key={`${c.ownerZaloId}_${c.contactId}`}
                  type="button"
                  onClick={() => {
                    setActiveAccount(c.ownerZaloId);
                    setActiveThread(c.contactId, 0);
                  }}
                  className="w-full text-left rounded-lg border border-border bg-card/80 hover:bg-muted p-2 flex items-center justify-between gap-2 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold ${badge.cls}`}>{badge.label}</span>
                      <span className="text-[11px] font-semibold text-foreground truncate">{c.displayName}</span>
                    </div>
                    {c.lastMessage && (
                      <p className="text-[10px] text-muted-foreground truncate mt-0.5">{c.lastMessage}</p>
                    )}
                  </div>
                  <ExternalLink className="w-3 h-3 text-muted-foreground shrink-0" />
                </button>
              );
            })}
          </div>
        ) : profile360?.phone ? (
          <p className="text-[10px] text-muted-foreground">Chưa phát hiện kênh khác trùng SĐT này.</p>
        ) : null}

        {(profile360?.leads || []).length > 0 && (
          <div className="pt-1 border-t border-border/60 space-y-1">
            <p className="text-[10px] font-semibold text-muted-foreground">Nhu cầu mua & Phân loại AI</p>
            {(profile360.leads || []).slice(0, 2).map((l: any, idx: number) => (
              <div key={idx} className="rounded-lg border border-border bg-card/70 px-2 py-1.5 flex items-center justify-between gap-2 text-[10px]">
                <span className="truncate text-foreground/90">{l.intent_summary || l.stage || 'Đang theo dõi'}</span>
                <span className={`shrink-0 px-1.5 py-0.5 rounded font-bold ${
                  l.tier === 'hot' ? 'bg-red-500/15 text-red-400'
                    : l.tier === 'warm' ? 'bg-amber-500/15 text-amber-400'
                      : 'bg-sky-500/15 text-sky-400'
                }`}>
                  {l.tier === 'hot' ? 'NÓNG' : l.tier === 'warm' ? 'ẤM' : 'LẠNH'} {l.score ?? 0}
                </span>
              </div>
            ))}
          </div>
        )}

        {(profile360?.recentCrossMessages || []).length > 0 && (
          <div className="pt-1 border-t border-border/60 space-y-1">
            <p className="text-[10px] font-semibold text-muted-foreground flex items-center gap-1">
              <MessageSquare className="w-3 h-3" /> Tin gần nhất ở kênh khác
            </p>
            {(profile360.recentCrossMessages || []).slice(0, 3).map((m: any, idx: number) => (
              <p key={idx} className="text-[10px] text-foreground/85 truncate">
                <span className="text-blue-400 font-semibold">[{String(m.channel).toUpperCase()}]</span>{' '}
                {m.is_sent ? 'Shop: ' : 'Khách: '}
                {m.content}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
