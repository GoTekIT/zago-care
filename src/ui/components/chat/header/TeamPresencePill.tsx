import React, { useEffect, useState } from 'react';
import ipc from '@/lib/ipc';
import { EyeIcon, KeyboardIcon, UserIcon } from '@/components/common/icons';

interface AgentEntry {
    agentId: string;
    agentName: string;
    state: 'viewing' | 'typing';
    updatedAt: number;
}

interface Assignment {
    assignee_id: string;
    assignee_name: string;
    auto_assigned?: number;
}

export default function TeamPresencePill({ zaloId, threadId }: { zaloId?: string | null; threadId?: string | null }) {
    const [myActor, setMyActor] = useState<{ agentId: string; agentName: string } | null>(null);
    const [agents, setAgents] = useState<AgentEntry[]>([]);
    const [assignment, setAssignment] = useState<Assignment | null>(null);
    const [assigning, setAssigning] = useState(false);

    useEffect(() => {
        let alive = true;
        ipc.collab?.getLocalActor?.()
            .then((res) => { if (alive && res?.success && res.actor) setMyActor(res.actor); })
            .catch(() => {});
        return () => { alive = false; };
    }, []);

    useEffect(() => {
        if (!zaloId || !threadId || !ipc.collab) {
            setAgents([]);
            setAssignment(null);
            return;
        }
        let alive = true;
        const acct = String(zaloId);
        const th = String(threadId);

        const pingViewing = () => {
            ipc.collab?.setPresence?.({ zaloId: acct, threadId: th, state: 'viewing' })
                .then((res) => { if (alive && res?.success) setAgents(res.agents || []); })
                .catch(() => {});
        };

        pingViewing();
        ipc.collab?.getAssignment?.({ zaloId: acct, threadId: th })
            .then((res) => { if (alive && res?.success) setAssignment(res.assignment || null); })
            .catch(() => {});

        const heartbeat = setInterval(pingViewing, 20_000);

        const offPresence = ipc.on?.('chat:agentPresence', (data: any) => {
            if (!alive || !data) return;
            if (String(data.zaloId) === acct && String(data.threadId) === th) {
                setAgents(Array.isArray(data.agents) ? data.agents : []);
            }
        });
        const offAssigned = ipc.on?.('chat:threadAssigned', (data: any) => {
            if (!alive || !data) return;
            if (String(data.zaloId) === acct && String(data.threadId) === th) {
                setAssignment(data.assignment || null);
            }
        });

        return () => {
            alive = false;
            clearInterval(heartbeat);
            if (typeof offPresence === 'function') offPresence();
            if (typeof offAssigned === 'function') offAssigned();
            ipc.collab?.setPresence?.({ zaloId: acct, threadId: th, state: 'leave' }).catch(() => {});
        };
    }, [zaloId, threadId]);

    if (!zaloId || !threadId) return null;

    const others = agents.filter((a) => !myActor || a.agentId !== myActor.agentId);
    const typingAgent = others.find((a) => a.state === 'typing');
    const viewingAgents = others.filter((a) => a.state !== 'typing');

    const isMine = Boolean(myActor && assignment && assignment.assignee_id === myActor.agentId);

    const handleToggleClaim = async () => {
        if (!myActor || assigning || !ipc.collab?.assignThread) return;
        setAssigning(true);
        try {
            const res = await ipc.collab.assignThread({
                zaloId: String(zaloId),
                threadId: String(threadId),
                assigneeId: isMine ? '' : myActor.agentId,
                assigneeName: isMine ? '' : myActor.agentName,
            });
            if (res?.success) setAssignment(res.assignment || null);
        } finally {
            setAssigning(false);
        }
    };

    return (
        <div className="flex items-center gap-1.5 flex-shrink-0">
            {typingAgent ? (
                <span
                    title={`${typingAgent.agentName} đang soạn tin trong hội thoại này — tránh trả lời đè`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[11px] font-medium animate-pulse max-w-[170px] truncate"
                >
                    <KeyboardIcon className="h-3 w-3 shrink-0" />
                    <span className="truncate">{typingAgent.agentName} đang nhập...</span>
                </span>
            ) : viewingAgents.length > 0 ? (
                <span
                    title={viewingAgents.map((a) => a.agentName).join(', ') + ' đang mở hội thoại này'}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[11px] font-medium max-w-[165px] truncate"
                >
                    <EyeIcon className="h-3 w-3 shrink-0" />
                    <span className="truncate">{viewingAgents[0].agentName}{viewingAgents.length > 1 ? ` +${viewingAgents.length - 1}` : ''} đang xem</span>
                </span>
            ) : null}

            <button
                type="button"
                disabled={assigning}
                onClick={handleToggleClaim}
                title={
                    assignment
                        ? (isMine ? 'Bạn đang phụ trách hội thoại này — bấm để hủy nhận' : `Phụ trách: ${assignment.assignee_name} — bấm để nhận về mình`)
                        : 'Bấm để nhận phụ trách hội thoại này'
                }
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors max-w-[150px] truncate ${
                    assignment
                        ? (isMine
                            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/25'
                            : 'bg-muted/70 border-border text-foreground/80 hover:bg-muted')
                        : 'border-dashed border-input text-muted-foreground hover:text-foreground hover:border-border-strong'
                }`}
            >
                <UserIcon className="h-3 w-3 shrink-0" />
                <span className="truncate">{assignment ? assignment.assignee_name : 'Nhận chăm sóc'}</span>
            </button>
        </div>
    );
}
