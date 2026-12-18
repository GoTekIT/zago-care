import React, { useCallback, useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { BookOpenIcon, CloseIcon, FolderIcon, SaveIcon } from '@/components/common/icons';

interface KnowledgeDoc {
    id: number;
    title: string;
    category: string;
    channel?: string;
    content: string;
    tags: string;
    enabled: number;
    updated_at: number;
}

const CATEGORIES = ['Bảng giá', 'Sản phẩm / Dịch vụ', 'Chính sách & Bảo hành', 'Kịch bản Sale / FAQ', 'Vận hành CSKH', 'general'];
const CHANNELS = [
    { id: 'all', label: 'Dùng chung (Tất cả)' },
    { id: 'zalo', label: 'Zalo riêng' },
    { id: 'facebook', label: 'Facebook riêng' },
    { id: 'telegram', label: 'Telegram riêng' },
];

export default function KnowledgeBaseModal({ onClose }: { onClose: () => void }) {
    const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
    const [loading, setLoading] = useState(true);
    const [editingId, setEditingId] = useState<number | null>(null);
    const [title, setTitle] = useState('');
    const [category, setCategory] = useState('Bảng giá');
    const [docChannel, setDocChannel] = useState('all');
    const [filterChannel, setFilterChannel] = useState('all');
    const [tags, setTags] = useState('');
    const [content, setContent] = useState('');
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);

    const flash = (msg: string) => {
        setNotice(msg);
        setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3500);
    };

    const loadDocs = useCallback(async () => {
        setLoading(true);
        try {
            const res = await ipc.ai?.listKnowledgeDocs?.();
            if (res?.success) setDocs(res.docs || []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void loadDocs(); }, [loadDocs]);

    const resetForm = () => {
        setEditingId(null);
        setTitle('');
        setCategory('Bảng giá');
        setDocChannel(filterChannel !== 'all' ? filterChannel : 'all');
        setTags('');
        setContent('');
    };

    const handleSelectDoc = (d: KnowledgeDoc) => {
        setEditingId(d.id);
        setTitle(d.title);
        setCategory(d.category || 'general');
        setDocChannel(d.channel || 'all');
        setTags(d.tags || '');
        setContent(d.content || '');
    };

    const handleSave = async () => {
        if (!title.trim() || !content.trim()) {
            flash('Vui lòng nhập đầy đủ tiêu đề và nội dung tài liệu');
            return;
        }
        setSaving(true);
        try {
            const res = await ipc.ai?.saveKnowledgeDoc?.({
                id: editingId || undefined,
                title: title.trim(),
                category,
                channel: docChannel,
                tags: tags.trim(),
                content: content.trim(),
                enabled: 1,
            });
            if (res?.success) {
                flash(editingId ? 'Đã cập nhật tài liệu' : 'Đã thêm tài liệu vào Kho tri thức RAG');
                resetForm();
                await loadDocs();
            } else {
                flash(res?.error || 'Không lưu được tài liệu');
            }
        } finally {
            setSaving(false);
        }
    };

    const handleImportFile = async () => {
        const res = await ipc.ai?.importKnowledgeFile?.({ category, channel: docChannel });
        if (res?.cancelled) return;
        if (res?.success) {
            flash(`Đã nhập tệp "${res.title || 'tài liệu'}" vào Kho tri thức`);
            await loadDocs();
        } else {
            flash(res?.error || 'Không nhập được tệp');
        }
    };

    const handleToggleEnabled = async (d: KnowledgeDoc) => {
        await ipc.ai?.saveKnowledgeDoc?.({
            id: d.id,
            title: d.title,
            category: d.category,
            channel: d.channel || 'all',
            tags: d.tags,
            content: d.content,
            enabled: d.enabled ? 0 : 1,
        });
        await loadDocs();
    };

    const handleDelete = async (id: number) => {
        await ipc.ai?.deleteKnowledgeDoc?.({ id });
        if (editingId === id) resetForm();
        await loadDocs();
    };

    return (
        <div className="fixed inset-0 z-[9990] bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
            <div
                className="bg-card border border-border rounded-2xl w-full max-w-[920px] shadow-2xl flex flex-col overflow-hidden"
                style={{ height: 'min(85vh, 40rem)' }}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-3">
                    <div>
                        <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                            <BookOpenIcon className="h-4 w-4 text-primary" />
                            Kho tri thức nội bộ (AI RAG Copilot)
                        </h3>
                        <p className="text-[11px] text-muted-foreground">
                            Lưu bảng giá, chính sách, FAQ, kịch bản sale — AI tự động tra cứu & bám sát thông tin này khi gợi ý trả lời khách.
                        </p>
                    </div>
                    <div className="flex items-center gap-2">
                        {notice && <span className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2 py-1">{notice}</span>}
                        <button
                            type="button"
                            onClick={handleImportFile}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-input bg-muted/50 text-[11px] font-medium hover:bg-muted"
                        >
                            <FolderIcon className="h-3.5 w-3.5" />
                            Nhập tệp (.txt/.md/.csv)
                        </button>
                        <button type="button" onClick={onClose} className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-muted">
                            <CloseIcon className="h-4 w-4" />
                        </button>
                    </div>
                </div>

                <div className="flex-1 min-h-0 flex overflow-hidden">
                    {/* Left: List */}
                    <div className="w-72 border-r border-border flex flex-col overflow-hidden">
                        <div className="px-3 py-2 border-b border-border/60 space-y-1.5">
                            <div className="flex items-center justify-between">
                                <span className="text-[11px] font-semibold text-muted-foreground">{docs.filter((d) => filterChannel === 'all' || (d.channel || 'all') === filterChannel).length} tài liệu</span>
                                <button type="button" onClick={resetForm} className="text-[11px] text-blue-400 hover:text-blue-300 font-medium">+ Thêm mới</button>
                            </div>
                            <select
                                value={filterChannel}
                                onChange={(e) => setFilterChannel(e.target.value)}
                                className="w-full bg-background border border-input rounded-lg px-2 py-1 text-[10px] text-foreground outline-none"
                            >
                                <option value="all">Lọc kênh: Tất cả</option>
                                <option value="zalo">Zalo riêng</option>
                                <option value="facebook">Facebook riêng</option>
                                <option value="telegram">Telegram riêng</option>
                            </select>
                        </div>
                        <div className="flex-1 overflow-y-auto divide-y divide-border/40">
                            {loading ? (
                                <p className="text-xs text-muted-foreground text-center py-6">Đang tải...</p>
                            ) : docs.filter((d) => filterChannel === 'all' || (d.channel || 'all') === filterChannel).length === 0 ? (
                                <p className="text-xs text-muted-foreground text-center py-8 px-4">Chưa có tài liệu nào cho bộ lọc này. Hãy thêm bảng giá hoặc nhập tệp .txt/.md bên phải.</p>
                            ) : (
                                docs
                                    .filter((d) => filterChannel === 'all' || (d.channel || 'all') === filterChannel)
                                    .map((d) => (
                                    <div
                                        key={d.id}
                                        onClick={() => handleSelectDoc(d)}
                                        className={`p-3 cursor-pointer transition-colors ${editingId === d.id ? 'bg-blue-500/10' : 'hover:bg-muted/40'} ${!d.enabled ? 'opacity-50' : ''}`}
                                    >
                                        <div className="flex items-start justify-between gap-1.5">
                                            <p className="text-xs font-semibold text-foreground truncate">{d.title}</p>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); void handleDelete(d.id); }}
                                                className="text-muted-foreground hover:text-red-400 p-0.5"
                                            >
                                                <CloseIcon className="h-3 w-3" />
                                            </button>
                                        </div>
                                        <div className="mt-1 flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-1 min-w-0">
                                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 uppercase font-semibold">{d.channel || 'all'}</span>
                                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground truncate">{d.category}</span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); void handleToggleEnabled(d); }}
                                                className={`text-[10px] shrink-0 ${d.enabled ? 'text-emerald-400' : 'text-muted-foreground'}`}
                                            >
                                                {d.enabled ? '● Đang bật' : '○ Đã tắt'}
                                            </button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    {/* Right: Editor */}
                    <div className="flex-1 flex flex-col p-4 gap-3 overflow-y-auto">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            <div>
                                <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">Tiêu đề tài liệu *</label>
                                <input
                                    value={title}
                                    onChange={(e) => setTitle(e.target.value)}
                                    placeholder="VD: Bảng giá dịch vụ thiết kế website 2026"
                                    className="w-full bg-background border border-input rounded-lg px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-blue-500"
                                />
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                                <div>
                                    <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">Nền tảng áp dụng</label>
                                    <select
                                        value={docChannel}
                                        onChange={(e) => setDocChannel(e.target.value)}
                                        className="w-full bg-background border border-input rounded-lg px-2 py-1.5 text-xs text-foreground outline-none"
                                    >
                                        {CHANNELS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">Danh mục</label>
                                    <select
                                        value={category}
                                        onChange={(e) => setCategory(e.target.value)}
                                        className="w-full bg-background border border-input rounded-lg px-2 py-1.5 text-xs text-foreground outline-none"
                                    >
                                        {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">Từ khóa (Tags)</label>
                                    <input
                                        value={tags}
                                        onChange={(e) => setTags(e.target.value)}
                                        placeholder="giá, gói, ưu đãi..."
                                        className="w-full bg-background border border-input rounded-lg px-2 py-1.5 text-xs text-foreground outline-none focus:border-blue-500"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="flex-1 flex flex-col min-h-[220px]">
                            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
                                Nội dung chi tiết (Chia đoạn rõ ràng để AI trích xuất chính xác) *
                            </label>
                            <textarea
                                value={content}
                                onChange={(e) => setContent(e.target.value)}
                                placeholder={"Gói Cơ bản: 5.000.000đ — bàn giao trong 7 ngày, bảo hành 12 tháng.\n\nGói Doanh nghiệp: 12.000.000đ — thiết kế riêng theo nhận diện thương hiệu, tích hợp AI CSKH..."}
                                className="flex-1 w-full bg-background border border-input rounded-xl p-3 text-xs text-foreground leading-relaxed resize-none outline-none focus:border-blue-500"
                            />
                        </div>

                        <div className="flex items-center justify-end gap-2">
                            {editingId && (
                                <button type="button" onClick={resetForm} className="px-3 py-1.5 rounded-lg border border-input text-xs text-muted-foreground hover:text-foreground">
                                    Hủy sửa
                                </button>
                            )}
                            <button
                                type="button"
                                disabled={saving || !title.trim() || !content.trim()}
                                onClick={handleSave}
                                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-40"
                            >
                                <SaveIcon className="h-3.5 w-3.5" />
                                {saving ? 'Đang lưu...' : (editingId ? 'Cập nhật tài liệu' : 'Lưu vào Kho tri thức')}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
