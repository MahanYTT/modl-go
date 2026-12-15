import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  CheckSquare,
  Gavel,
  HelpCircle,
  Paperclip,
  Inbox,
  MessageSquare,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  StickyNote,
  Tag,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import {
  formatRelativeTime,
  formatTerminalClock,
  formatTimestamp,
} from '../lib/format';
import type {
  QuickResponseCategory,
  StaffMember,
  TicketLabel,
  TriageTicket,
} from '../lib/types';
import {
  EvidenceGallery,
  EvidenceUploader,
  type UploadedEvidenceFile,
} from '../components/ui/EvidenceUploader';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  Kbd,
  McAvatar,
  Modal,
  StatusPill,
} from '../components/ui/Primitives';

export function TicketsPage() {
  const {
    user,
    punishmentTypes,
    openInspector,
    realtimeTick,
    refreshLiveKpis,
    toast,
  } = useWorkstation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [bucket, setBucket] = useState(searchParams.get('bucket') || 'all');
  const [statusFilter, setStatusFilter] = useState(
    searchParams.get('status') || 'open',
  );
  const [priorityFilter, setPriorityFilter] = useState('');
  const [aiOnly, setAiOnly] = useState(searchParams.get('aiFlagged') === 'true');
  const [search, setSearch] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [tickets, setTickets] = useState<TriageTicket[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState<string | null>(
    searchParams.get('id'),
  );
  const [loading, setLoading] = useState(true);

  // Quick responses, labels & staff roster for triage controls
  const [quickCats, setQuickCats] = useState<QuickResponseCategory[]>([]);
  const [labels, setLabels] = useState<TicketLabel[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);

  // Multi-select bulk triage + shortcuts cheat-sheet state
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [batchAiBusy, setBatchAiBusy] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Composer state + media attachment
  const [composerMode, setComposerMode] = useState<'reply' | 'note'>('reply');
  const [draft, setDraft] = useState('');
  const [showAttachBox, setShowAttachBox] = useState(false);
  const [replyAttachmentUrl, setReplyAttachmentUrl] = useState('');
  const [replyAttachmentMeta, setReplyAttachmentMeta] = useState<UploadedEvidenceFile | null>(null);
  const [sending, setSending] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  // Create Ticket modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newType, setNewType] = useState<'chat' | 'player' | 'support' | 'bug'>('chat');
  const [newSubject, setNewSubject] = useState('');
  const [newReportedName, setNewReportedName] = useState('');
  const [newReportedUuid, setNewReportedUuid] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const loadMeta = useCallback(async () => {
    Promise.all([
      apiFetch<any>('/v1/panel/settings/quick-responses')
        .then((r) => setQuickCats(r?.data?.categories || r?.categories || []))
        .catch(() => {}),
      apiFetch<any>('/v1/panel/settings/ticket-labels')
        .then((r) => setLabels(r?.data?.labels || r?.labels || []))
        .catch(() => {}),
      apiFetch<any>('/v1/panel/staff')
        .then((r) => setStaffList(Array.isArray(r?.staff) ? r.staff : Array.isArray(r) ? r : []))
        .catch(() => {}),
    ]);
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const loadTriage = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (bucket && bucket !== 'all') qs.set('bucket', bucket);
      qs.set('status', statusFilter);
      if (priorityFilter) qs.set('priority', priorityFilter);
      if (aiOnly) qs.set('aiFlagged', 'true');
      if (search.trim()) qs.set('search', search.trim());
      qs.set('limit', '100');

      const res = await apiFetch<{
        tickets: TriageTicket[];
        counts: Record<string, number>;
      }>(`/v1/panel/tickets/triage?${qs.toString()}`);

      let list = Array.isArray(res?.tickets) ? res.tickets : [];
      const paramId = searchParams.get('id');
      if (paramId && !list.some((t) => t.id === paramId)) {
        try {
          const single = await apiFetch<any>(`/v1/panel/tickets/${paramId}`);
          if (single?.id) {
            list = [single as TriageTicket, ...list];
          }
        } catch {
          // ignore
        }
      }

      setTickets(list);
      setCounts(res?.counts || {});
      setCheckedIds((prev) => {
        if (prev.size === 0) return prev;
        const keep = new Set<string>();
        for (const item of list) {
          if (prev.has(item.id)) keep.add(item.id);
        }
        return keep;
      });
      setSelectedId((prev) => {
        if (paramId) return paramId;
        if (prev && list.some((t) => t.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err: any) {
      toast({
        title: 'Failed to load triage queue',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [bucket, statusFilter, priorityFilter, aiOnly, search, searchParams, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadTriage();
    }, 80);
    return () => window.clearTimeout(t);
  }, [loadTriage, realtimeTick]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedId) || null,
    [tickets, selectedId],
  );

  const staffIdentity = useMemo(
    () =>
      (user?.minecraftUsername || user?.username || user?.email || 'staff').toLowerCase(),
    [user],
  );

  const handleClaim = useCallback(
    async (t: TriageTicket) => {
      const alreadyClaimed = t.assignedTo?.some(
        (a) => a.toLowerCase() === staffIdentity,
      );
      const next = alreadyClaimed ? [] : [staffIdentity];
      try {
        await apiFetch(`/v1/panel/tickets/${t.id}/triage`, {
          method: 'PATCH',
          body: { assignedTo: next },
        });
        toast({
          title: alreadyClaimed
            ? `Unclaimed #${t.id}`
            : `Claimed #${t.id} (${staffIdentity})`,
        });
        loadTriage();
      } catch (err: any) {
        toast({ title: 'Claim failed', description: err?.message, tone: 'error' });
      }
    },
    [staffIdentity, loadTriage, toast],
  );

  const handleResolveOrReopen = useCallback(
    async (t: TriageTicket) => {
      const isClosed = String(t.status).toLowerCase() === 'closed';
      try {
        if (!isClosed && (t.type === 'chat' || t.type === 'player')) {
          await apiFetch(`/v1/panel/tickets/${t.id}/resolve-report`, {
            method: 'POST',
            body: {
              resolvedBy: user?.minecraftUsername || user?.username || user?.email,
              resolution: 'Resolved by moderator',
            },
          });
          toast({ title: `Report #${t.id} resolved` });
        } else {
          await apiFetch(`/v1/panel/tickets/${t.id}/triage`, {
            method: 'PATCH',
            body: { status: isClosed ? 'open' : 'closed' },
          });
          toast({
            title: isClosed ? `Reopened #${t.id}` : `Closed #${t.id}`,
          });
        }
        await loadTriage();
        await refreshLiveKpis();
      } catch (err: any) {
        toast({ title: 'Status update failed', description: err?.message, tone: 'error' });
      }
    },
    [user, loadTriage, refreshLiveKpis, toast],
  );

  const handlePunishReported = useCallback(
    (t: TriageTicket) => {
      const targetUuid = t.reportedPlayerUuid || t.creatorUuid;
      if (!targetUuid) {
        toast({
          title: 'No player UUID attached to this ticket',
          tone: 'error',
        });
        return;
      }
      openInspector(targetUuid, 'punish', {
        attachTicketId: t.id,
        preselectOrdinal: t.aiAnalysis?.suggestedAction?.punishmentTypeId,
        prefillReason:
          t.aiAnalysis?.recommendedReason || `Report #${t.id}: ${t.subject}`,
      });
    },
    [openInspector, toast],
  );

  // Linear / Liner Keyboard Shortcuts: J / K navigate, C claim, R resolve, P punish, / search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        (e.target as HTMLElement)?.isContentEditable;
      if (isEditable || e.metaKey || e.ctrlKey || e.altKey || createOpen || shortcutsOpen) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      const key = e.key.toLowerCase();
      if (key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (tickets.length === 0) return;
      const curIdx = tickets.findIndex((t) => t.id === selectedId);

      if (key === 'j') {
        e.preventDefault();
        const nextIdx = Math.min(tickets.length - 1, Math.max(0, curIdx + 1));
        setSelectedId(tickets[nextIdx].id);
      } else if (key === 'k') {
        e.preventDefault();
        const prevIdx = Math.max(0, curIdx - 1);
        setSelectedId(tickets[prevIdx].id);
      } else if (key === 'c' && selectedTicket) {
        e.preventDefault();
        handleClaim(selectedTicket);
      } else if (key === 'r' && selectedTicket) {
        e.preventDefault();
        handleResolveOrReopen(selectedTicket);
      } else if (key === 'p' && selectedTicket) {
        e.preventDefault();
        handlePunishReported(selectedTicket);
      } else if (key === 'x' && selectedTicket) {
        e.preventDefault();
        setCheckedIds((prev) => {
          const next = new Set(prev);
          if (next.has(selectedTicket.id)) next.delete(selectedTicket.id);
          else next.add(selectedTicket.id);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    tickets,
    selectedId,
    selectedTicket,
    createOpen,
    shortcutsOpen,
    handleClaim,
    handleResolveOrReopen,
    handlePunishReported,
  ]);

  const toggleChecked = (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkAction = async (
    action: 'claim' | 'unclaim' | 'resolve' | 'dismiss' | 'priority',
    priority?: string,
  ) => {
    const ids = Array.from(checkedIds);
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await apiFetch<{ updated?: number }>('/v1/panel/tickets/triage/bulk', {
        method: 'POST',
        body: {
          ticketIds: ids,
          action,
          priority,
        },
      });
      toast({
        title: `Updated ${res?.updated ?? ids.length} ticket(s) (${action})`,
        tone: 'success',
      });
      setCheckedIds(new Set());
      await loadTriage();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Bulk triage failed', description: err?.message, tone: 'error' });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBatchAIScan = async (onlySelected = false) => {
    const ids = onlySelected ? Array.from(checkedIds) : [];
    setBatchAiBusy(true);
    try {
      const res = await apiFetch<{ analyzed?: number }>(
        '/v1/panel/tickets/ai-analyze-batch',
        {
          method: 'POST',
          body: {
            ticketIds: ids.length > 0 ? ids : undefined,
            force: ids.length > 0,
          },
        },
      );
      toast({
        title: `AI Triage scanned ${res?.analyzed ?? 0} report(s)`,
        tone: 'success',
      });
      if (onlySelected) setCheckedIds(new Set());
      await loadTriage();
    } catch (err: any) {
      toast({ title: 'Batch AI scan failed', description: err?.message, tone: 'error' });
    } finally {
      setBatchAiBusy(false);
    }
  };

  const handleRunAI = async () => {
    if (!selectedTicket) return;
    setAiBusy(true);
    try {
      await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/ai-analyze`, {
        method: 'POST',
      });
      toast({ title: `AI Verdict generated for #${selectedTicket.id}` });
      await loadTriage();
    } catch (err: any) {
      toast({ title: 'AI analysis failed', description: err?.message, tone: 'error' });
    } finally {
      setAiBusy(false);
    }
  };

  const handleApplyAIPunishment = async () => {
    if (!selectedTicket) return;
    setAiBusy(true);
    try {
      const res = await apiFetch<any>(
        `/v1/panel/settings/ai-apply-punishment/${selectedTicket.id}`,
        {
          method: 'POST',
          body: { resolveTicket: true },
        },
      );
      toast({
        title: 'Recommended punishment applied!',
        description: res?.message || `Ticket #${selectedTicket.id} resolved`,
      });
      await loadTriage();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({
        title: 'Could not apply punishment',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleDismissAndResolve = async () => {
    if (!selectedTicket) return;
    setAiBusy(true);
    try {
      await apiFetch(
        `/v1/panel/settings/ai-dismiss-suggestion/${selectedTicket.id}`,
        {
          method: 'POST',
          body: { resolveTicket: true, reason: 'Insufficient evidence / dismissed' },
        },
      );
      toast({ title: `Dismissed & resolved #${selectedTicket.id}` });
      await loadTriage();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Dismiss failed', description: err?.message, tone: 'error' });
    } finally {
      setAiBusy(false);
    }
  };

  const handleSendComposer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || (!draft.trim() && !replyAttachmentUrl.trim())) return;
    setSending(true);
    try {
      if (composerMode === 'reply') {
        const attachments = replyAttachmentUrl.trim()
          ? [
              {
                url: replyAttachmentUrl.trim(),
                fileName: replyAttachmentMeta?.fileName || 'Attachment',
                contentType: replyAttachmentMeta?.contentType || '',
              },
            ]
          : undefined;
        await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/replies`, {
          method: 'POST',
          body: {
            name: user?.minecraftUsername || user?.username || 'Staff',
            content: draft.trim() || `Attached proof: ${replyAttachmentMeta?.fileName || replyAttachmentUrl.trim()}`,
            staff: true,
            type: 'staff',
            attachments,
          },
        });
        toast({ title: 'Reply sent' });
      } else {
        const noteBody = replyAttachmentUrl.trim()
          ? `${draft.trim()}
Attachment: ${replyAttachmentUrl.trim()}`.trim()
          : draft.trim();
        await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/notes`, {
          method: 'POST',
          body: {
            text: noteBody,
            issuerName: user?.minecraftUsername || user?.username || 'Staff',
          },
        });
        toast({ title: 'Internal staff note saved' });
      }
      setDraft('');
      setReplyAttachmentUrl('');
      setReplyAttachmentMeta(null);
      setShowAttachBox(false);
      await loadTriage();
    } catch (err: any) {
      toast({ title: 'Send failed', description: err?.message, tone: 'error' });
    } finally {
      setSending(false);
    }
  };

  const handleToggleTag = async (tag: string) => {
    if (!selectedTicket) return;
    const has = selectedTicket.tags?.includes(tag);
    const next = has
      ? selectedTicket.tags.filter((x) => x !== tag)
      : [...(selectedTicket.tags || []), tag];
    try {
      await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/triage`, {
        method: 'PATCH',
        body: { tags: next },
      });
      loadTriage();
    } catch (err: any) {
      toast({ title: 'Label update failed', description: err?.message, tone: 'error' });
    }
  };

  const handlePriorityChange = async (prio: string) => {
    if (!selectedTicket) return;
    try {
      await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/triage`, {
        method: 'PATCH',
        body: { priority: prio },
      });
      loadTriage();
    } catch (err: any) {
      toast({ title: 'Priority update failed', description: err?.message, tone: 'error' });
    }
  };

  const handleAssigneeChange = async (assignee: string) => {
    if (!selectedTicket) return;
    try {
      await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/triage`, {
        method: 'PATCH',
        body: { assignedTo: assignee ? [assignee] : [] },
      });
      loadTriage();
    } catch (err: any) {
      toast({ title: 'Assignment failed', description: err?.message, tone: 'error' });
    }
  };

  const handleQuickAction = async (actionId: string, msg: string, closeAfter?: boolean) => {
    if (!selectedTicket) return;
    setSending(true);
    try {
      await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/replies`, {
        method: 'POST',
        body: {
          name: user?.minecraftUsername || user?.username || 'Staff',
          content: msg,
          staff: true,
          type: 'staff',
        },
      });
      if (closeAfter) {
        await apiFetch(`/v1/panel/tickets/${selectedTicket.id}/triage`, {
          method: 'PATCH',
          body: { status: 'closed' },
        });
      }
      toast({ title: 'Quick response applied' });
      await loadTriage();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({
        title: `Quick response (${actionId}) failed`,
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setSending(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await apiFetch<any>('/v1/panel/tickets', {
        method: 'POST',
        body: {
          type: newType,
          subject: newSubject.trim(),
          description: newDesc.trim(),
          creatorName: user?.minecraftUsername || user?.username || 'Staff',
          creatorUuid: user?.minecraftUuid || undefined,
          reportedPlayerName: newReportedName.trim() || undefined,
          reportedPlayerUuid: newReportedUuid.trim() || undefined,
        },
      });
      const createdId = created?.id || created?.ticketId || created?.ticket?.id;
      toast({ title: `Created ticket #${createdId || ''}` });
      setCreateOpen(false);
      setNewSubject('');
      setNewReportedName('');
      setNewReportedUuid('');
      setNewDesc('');
      await loadTriage();
      if (createdId) setSelectedId(createdId);
    } catch (err: any) {
      toast({ title: 'Failed to create ticket', description: err?.message, tone: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const bucketFilters = [
    { id: 'all', label: 'All Open', count: counts.openAll ?? 0 },
    { id: 'chat', label: 'Chat Reports', count: counts.chatReports ?? 0 },
    { id: 'player', label: 'Game Reports', count: counts.gameReports ?? 0 },
    { id: 'appeal', label: 'Ban Appeals', count: counts.appeals ?? 0 },
    { id: 'support', label: 'Support', count: counts.support ?? 0 },
    { id: 'bug', label: 'Bugs', count: counts.bugs ?? 0 },
    { id: 'application', label: 'Staff Apps', count: counts.applications ?? 0 },
  ];

  const flaggedIndices = new Set<number>(
    selectedTicket?.aiAnalysis?.flaggedMessageIndices || [],
  );
  const recOrdinal = selectedTicket?.aiAnalysis?.suggestedAction?.punishmentTypeId;
  const recType =
    recOrdinal !== undefined
      ? punishmentTypes.find((p) => p.ordinal === recOrdinal)
      : undefined;

  return (
    <div className="flex flex-col h-[calc(100vh-88px)] gap-3 animate-panel-in">
      {/* Top Smart Filter Strip + Keyboard Shortcut Legend */}
      <GlassPanel className="px-4 py-3 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Smart Report Buckets (matching modl-plugin-lite 2-part /report GUI) */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {bucketFilters.map((b) => {
              const active = bucket === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setBucket(b.id);
                    setSearchParams(b.id === 'all' ? {} : { bucket: b.id });
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                    active
                      ? 'bg-indigo-500/22 text-white border border-indigo-400/45'
                      : 'bg-white/[0.03] text-[#a1a8b8] border border-white/[0.07] hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <span>{b.label}</span>
                  <span className="rounded-full bg-white/[0.09] px-1.5 font-mono text-[10px]">
                    {b.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {/* Keyboard Hints */}
            <div className="hidden xl:flex items-center gap-2 text-[11px] text-[#6c7486] pr-1">
              <span>
                <Kbd>J</Kbd>/<Kbd>K</Kbd> nav
              </span>
              <span>
                <Kbd>C</Kbd> claim
              </span>
              <span>
                <Kbd>R</Kbd> resolve
              </span>
              <span>
                <Kbd>P</Kbd> punish
              </span>
            </div>

            <PillButton
              variant="ghost"
              size="sm"
              loading={batchAiBusy}
              icon={<Sparkles className="h-3.5 w-3.5 text-indigo-300" />}
              onClick={() => handleBatchAIScan(false)}
              title="Run AI Triage across open unanalyzed reports"
            >
              AI Scan Queue
            </PillButton>

            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="rounded-full border border-white/[0.1] bg-white/[0.03] p-1.5 text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
            >
              <HelpCircle className="h-3.5 w-3.5" />
            </button>

            <PillButton
              variant="primary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => setCreateOpen(true)}
            >
              New Ticket
            </PillButton>
          </div>
        </div>

        {/* Status, Priority, AI-Flagged & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.02] p-0.5">
            {[
              { id: 'open', label: 'Open' },
              { id: 'unclaimed', label: `Unclaimed (${counts.unclaimed ?? 0})` },
              { id: 'claimed', label: `Claimed (${counts.claimed ?? 0})` },
              { id: 'closed', label: `Resolved (${counts.closed ?? 0})` },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-white/[0.11] text-white'
                    : 'text-[#6c7486] hover:text-white'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 flex-1 justify-end min-w-[240px]">
            <button
              type="button"
              onClick={() => setAiOnly((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition-all cursor-pointer ${
                aiOnly
                  ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-200'
                  : 'border-white/[0.08] bg-white/[0.03] text-[#a1a8b8] hover:text-white'
              }`}
            >
              <Bot className="h-3.5 w-3.5 text-indigo-400" />
              <span>AI Flagged ({counts.aiFlagged ?? 0})</span>
            </button>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="rounded-full glass-input px-3 py-1 text-[11px] bg-[#12161f]"
            >
              <option value="">All Priorities</option>
              <option value="high">High Priority</option>
              <option value="normal">Normal Priority</option>
              <option value="low">Low Priority</option>
            </select>

            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter #ID, player, transcript… (/)"
              className="w-44 sm:w-60 rounded-full glass-input px-3.5 py-1 text-xs"
            />
          </div>
        </div>
      </GlassPanel>

      {/* Split-Pane Inbox + Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-3 flex-1 min-h-0">
        {/* LEFT PANE: Triage Queue */}
        <GlassPanel className="flex flex-col overflow-hidden min-h-0">
          <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2.5 text-[11px] text-[#6c7486]">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={tickets.length > 0 && checkedIds.size === tickets.length}
                onChange={() => {
                  if (checkedIds.size === tickets.length) {
                    setCheckedIds(new Set());
                  } else {
                    setCheckedIds(new Set(tickets.map((x) => x.id)));
                  }
                }}
                aria-label="Select all tickets in queue"
                className="rounded accent-indigo-500 cursor-pointer"
              />
              <span className="font-mono">
                {checkedIds.size > 0
                  ? `${checkedIds.size} / ${tickets.length} selected`
                  : `${tickets.length} item(s)`}
              </span>
            </label>
            <button
              type="button"
              onClick={loadTriage}
              className="hover:text-white transition-colors cursor-pointer"
              title="Refresh inbox"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
            {tickets.length === 0 ? (
              <EmptyState
                icon={<Inbox className="h-5 w-5 text-emerald-400" />}
                title="Inbox Zero"
                description="No reports or tickets match the active filter."
              />
            ) : (
              tickets.map((t) => {
                const selected = t.id === selectedTicket?.id;
                const isChat = t.type === 'chat';
                const isGame = t.type === 'player';
                const conf = t.aiAnalysis?.confidence;
                const isChecked = checkedIds.has(t.id);
                return (
                  <div
                    key={t.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedId(t.id)}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') setSelectedId(t.id);
                    }}
                    className={`w-full p-3.5 text-left transition-all cursor-pointer ${
                      selected
                        ? 'bg-indigo-500/14 border-l-2 border-l-indigo-400'
                        : isChecked
                          ? 'bg-indigo-500/[0.07]'
                          : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(ev) => ev.stopPropagation()}
                          onChange={() => toggleChecked(t.id)}
                          aria-label={`Select ticket #${t.id}`}
                          className="rounded accent-indigo-500 cursor-pointer mr-0.5 shrink-0"
                        />
                        <span className="font-mono text-[11px] font-semibold text-indigo-300">
                          #{t.id}
                        </span>
                        <StatusPill
                          tone={
                            isChat
                              ? 'indigo'
                              : isGame
                                ? 'amber'
                                : t.type === 'appeal'
                                  ? 'crimson'
                                  : 'neutral'
                          }
                        >
                          {isChat ? 'Chat' : isGame ? 'Game' : t.type}
                        </StatusPill>
                        {t.priority === 'high' && (
                          <StatusPill tone="crimson">High</StatusPill>
                        )}
                      </div>
                      <span className="font-mono text-[10px] text-[#6c7486] shrink-0">
                        {formatRelativeTime(t.created)}
                      </span>
                    </div>

                    <div className="mt-1 truncate text-xs font-semibold text-white">
                      {t.subject}
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#a1a8b8]">
                      <div className="truncate">
                        {t.reportedPlayer ? (
                          <span>
                            Target:{' '}
                            <strong className="text-white">{t.reportedPlayer}</strong>
                          </span>
                        ) : (
                          <span>By: {t.creatorName || 'Player'}</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {typeof conf === 'number' && !t.aiAnalysis?.dismissed && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200">
                            <Sparkles className="h-2.5 w-2.5" />
                            {Math.round(conf * 100)}%
                          </span>
                        )}
                        {t.assignedTo?.length > 0 && (
                          <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                            @{t.assignedTo[0]}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </GlassPanel>

        {/* RIGHT PANE: Triage Detail, AI Verdict Card, Transcript & Actions */}
        <GlassPanel className="flex flex-col overflow-hidden min-h-0">
          {!selectedTicket ? (
            <EmptyState
              icon={<MessageSquareWarning className="h-5 w-5" />}
              title="Select a report or ticket"
              description="Use J / K to step through the triage queue."
            />
          ) : (
            <>
              {/* Detail Header */}
              <div className="border-b border-white/[0.08] px-5 py-3.5 space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-indigo-300">
                        #{selectedTicket.id}
                      </span>
                      <h2 className="text-base font-bold text-white">
                        {selectedTicket.subject}
                      </h2>
                      <StatusPill
                        tone={
                          String(selectedTicket.status).toLowerCase() === 'closed'
                            ? 'emerald'
                            : 'amber'
                        }
                        dot
                      >
                        {selectedTicket.status}
                      </StatusPill>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-[#a1a8b8]">
                      <button
                        type="button"
                        onClick={() =>
                          selectedTicket.creatorUuid &&
                          openInspector(selectedTicket.creatorUuid, 'overview')
                        }
                        className="inline-flex items-center gap-1.5 hover:text-white cursor-pointer"
                      >
                        <McAvatar
                          uuid={selectedTicket.creatorUuid}
                          username={selectedTicket.creatorName}
                          size={20}
                        />
                        <span>Reporter: {selectedTicket.creatorName || 'Unknown'}</span>
                      </button>

                      {selectedTicket.reportedPlayer && (
                        <button
                          type="button"
                          onClick={() =>
                            selectedTicket.reportedPlayerUuid &&
                            openInspector(selectedTicket.reportedPlayerUuid, 'overview')
                          }
                          className="inline-flex items-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/10 px-2.5 py-0.5 text-red-200 hover:bg-red-500/20 cursor-pointer"
                        >
                          <McAvatar
                            uuid={selectedTicket.reportedPlayerUuid}
                            username={selectedTicket.reportedPlayer}
                            size={18}
                          />
                          <span>Suspect: {selectedTicket.reportedPlayer}</span>
                        </button>
                      )}

                      <span className="font-mono text-[11px] text-[#6c7486]">
                        {formatTimestamp(selectedTicket.created)}
                      </span>
                    </div>
                  </div>

                  {/* Primary Triage Action Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <PillButton
                      variant="ghost"
                      size="sm"
                      icon={<UserCheck className="h-3.5 w-3.5" />}
                      onClick={() => handleClaim(selectedTicket)}
                    >
                      {selectedTicket.assignedTo?.some(
                        (a) => a.toLowerCase() === staffIdentity,
                      )
                        ? 'Unclaim'
                        : 'Claim'}{' '}
                      <Kbd>C</Kbd>
                    </PillButton>

                    {(selectedTicket.reportedPlayerUuid || selectedTicket.creatorUuid) && (
                      <PillButton
                        variant="danger"
                        size="sm"
                        icon={<Gavel className="h-3.5 w-3.5" />}
                        onClick={() => handlePunishReported(selectedTicket)}
                      >
                        Punish <Kbd>P</Kbd>
                      </PillButton>
                    )}

                    <PillButton
                      variant={
                        String(selectedTicket.status).toLowerCase() === 'closed'
                          ? 'ghost'
                          : 'success'
                      }
                      size="sm"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      onClick={() => handleResolveOrReopen(selectedTicket)}
                    >
                      {String(selectedTicket.status).toLowerCase() === 'closed'
                        ? 'Reopen'
                        : 'Resolve'}{' '}
                      <Kbd>R</Kbd>
                    </PillButton>
                  </div>
                </div>

                {/* Metadata Controls: Assignee + Priority + Labels */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs">
                  <select
                    value={selectedTicket.assignedTo?.[0] || ''}
                    onChange={(e) => handleAssigneeChange(e.target.value)}
                    className="rounded-full glass-input px-2.5 py-1 text-[11px] bg-[#12161f]"
                  >
                    <option value="">Unassigned</option>
                    <option value={staffIdentity}>Me ({staffIdentity})</option>
                    {staffList.map((st) => {
                      const handle = (
                        st.assignedMinecraftUsername ||
                        st.username ||
                        st.email
                      ).toLowerCase();
                      return (
                        <option key={st.id || st.email} value={handle}>
                          {st.assignedMinecraftUsername || st.username || st.email}
                        </option>
                      );
                    })}
                  </select>

                  <select
                    value={selectedTicket.priority || 'normal'}
                    onChange={(e) => handlePriorityChange(e.target.value)}
                    className="rounded-full glass-input px-2.5 py-1 text-[11px] bg-[#12161f]"
                  >
                    <option value="low">Priority: Low</option>
                    <option value="normal">Priority: Normal</option>
                    <option value="high">Priority: High</option>
                  </select>

                  {/* Labels Strip */}
                  <div className="flex flex-wrap items-center gap-1">
                    {(selectedTicket.tags || []).map((tg) => (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => handleToggleTag(tg)}
                        className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 text-[11px] text-[#d6dbe6] hover:bg-red-500/15 hover:text-red-200 cursor-pointer"
                        title="Click to remove label"
                      >
                        <Tag className="h-2.5 w-2.5" />
                        <span>{tg}</span>
                        <X className="h-2.5 w-2.5 opacity-70" />
                      </button>
                    ))}
                    {labels
                      .filter((l) => !selectedTicket.tags?.includes(l.name))
                      .slice(0, 4)
                      .map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => handleToggleTag(l.name)}
                          className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/[0.12] px-2 py-0.5 text-[10px] text-[#6c7486] hover:text-white hover:border-white/25 cursor-pointer"
                        >
                          + {l.name}
                        </button>
                      ))}
                  </div>
                </div>
              </div>

              {/* Scrollable Triage Body */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {/* AI MODERATION VERDICT CARD */}
                {(selectedTicket.type === 'chat' ||
                  selectedTicket.type === 'player' ||
                  selectedTicket.aiAnalysis) && (
                  <div className="rounded-2xl border border-indigo-400/30 bg-gradient-to-br from-indigo-500/[0.10] via-blue-600/[0.05] to-transparent p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/20 border border-indigo-400/35 text-indigo-300">
                          <Bot className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-white">
                              AI Moderation Verdict
                            </span>
                            {selectedTicket.aiAnalysis?.mode && (
                              <StatusPill tone="indigo">
                                {selectedTicket.aiAnalysis.mode === 'llm'
                                  ? 'LLM Engine'
                                  : 'Smart Heuristic'}
                              </StatusPill>
                            )}
                            {typeof selectedTicket.aiAnalysis?.confidence === 'number' && (
                              <StatusPill
                                tone={
                                  selectedTicket.aiAnalysis.confidence >= 0.8
                                    ? 'crimson'
                                    : 'amber'
                                }
                              >
                                {Math.round(selectedTicket.aiAnalysis.confidence * 100)}%
                                confidence
                              </StatusPill>
                            )}
                            {selectedTicket.aiAnalysis?.severity && (
                              <StatusPill tone="amber" className="capitalize">
                                {selectedTicket.aiAnalysis.severity} severity
                              </StatusPill>
                            )}
                          </div>
                        </div>
                      </div>

                      <PillButton
                        variant="ghost"
                        size="xs"
                        loading={aiBusy}
                        icon={<Sparkles className="h-3 w-3 text-indigo-300" />}
                        onClick={handleRunAI}
                      >
                        {selectedTicket.aiAnalysis ? 'Re-Analyze' : 'Run AI Analysis'}
                      </PillButton>
                    </div>

                    {selectedTicket.aiAnalysis && !selectedTicket.aiAnalysis.dismissed ? (
                      <>
                        <p className="text-xs text-[#e5e7eb] leading-relaxed">
                          {selectedTicket.aiAnalysis.analysis}
                        </p>

                        {(recType ||
                          selectedTicket.aiAnalysis.recommendedPunishmentName) && (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.09] bg-black/25 px-3.5 py-2.5">
                            <div className="text-xs">
                              <span className="text-[#a1a8b8]">Recommended Sanction: </span>
                              <strong className="text-white">
                                {selectedTicket.aiAnalysis.recommendedPunishmentName ||
                                  recType?.name}
                              </strong>
                              {selectedTicket.aiAnalysis.recommendedReason && (
                                <span className="block font-mono text-[11px] text-[#6c7486] mt-0.5">
                                  &ldquo;{selectedTicket.aiAnalysis.recommendedReason}&rdquo;
                                </span>
                              )}
                            </div>

                            {String(selectedTicket.status).toLowerCase() !== 'closed' && (
                              <div className="flex items-center gap-2">
                                <PillButton
                                  variant="danger"
                                  size="sm"
                                  loading={aiBusy}
                                  icon={<Gavel className="h-3.5 w-3.5" />}
                                  onClick={handleApplyAIPunishment}
                                >
                                  Apply Recommended Punishment
                                </PillButton>
                                <PillButton
                                  variant="ghost"
                                  size="sm"
                                  loading={aiBusy}
                                  onClick={handleDismissAndResolve}
                                >
                                  Dismiss & Resolve
                                </PillButton>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-[#a1a8b8]">
                        {selectedTicket.aiAnalysis?.dismissed
                          ? 'AI recommendation was dismissed by a moderator. Click Re-Analyze to run again.'
                          : 'Click "Run AI Analysis" to evaluate chat evidence, flag offending lines, and recommend an OrbitalSMP sanction.'}
                      </p>
                    )}
                  </div>
                )}

                {/* ATTACHED CHAT TRANSCRIPT (with inline AI flagged highlights!) */}
                {Array.isArray(selectedTicket.chatMessages) &&
                  selectedTicket.chatMessages.length > 0 && (
                    <div className="rounded-2xl border border-white/[0.08] bg-[#090c10] overflow-hidden">
                      <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-2 text-[11px] text-[#a1a8b8]">
                        <span className="font-semibold">
                          Attached Chat Transcript ({selectedTicket.chatMessages.length}{' '}
                          messages)
                        </span>
                        {flaggedIndices.size > 0 && (
                          <StatusPill tone="crimson">
                            {flaggedIndices.size} flagged line(s)
                          </StatusPill>
                        )}
                      </div>
                      <div className="p-3 font-mono text-xs space-y-1 max-h-64 overflow-y-auto">
                        {selectedTicket.chatMessages.map((cm, idx) => {
                          const isFlagged = flaggedIndices.has(idx);
                          const isSuspect =
                            selectedTicket.reportedPlayer &&
                            cm.sender &&
                            cm.sender.toLowerCase() ===
                              selectedTicket.reportedPlayer.toLowerCase();
                          return (
                            <div
                              key={idx}
                              className={`flex items-start gap-2.5 rounded-lg px-2.5 py-1 ${
                                isFlagged
                                  ? 'bg-red-500/18 border border-red-500/35 text-red-100'
                                  : isSuspect
                                    ? 'bg-amber-500/[0.07]'
                                    : ''
                              }`}
                            >
                              <span className="text-[#6c7486] shrink-0">
                                {formatTerminalClock(cm.timestamp)}
                              </span>
                              {cm.sender && (
                                <span
                                  className={`font-semibold shrink-0 ${
                                    isFlagged
                                      ? 'text-red-300'
                                      : isSuspect
                                        ? 'text-amber-300'
                                        : 'text-indigo-300'
                                  }`}
                                >
                                  {cm.sender}:
                                </span>
                              )}
                              <span className="break-all flex-1">{cm.content}</span>
                              {isFlagged && (
                                <span className="rounded bg-red-500/30 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-200 shrink-0">
                                  FLAGGED
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* CONVERSATION & INTERNAL STAFF NOTES */}
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6c7486]">
                    Activity & Replies
                  </div>

                  {(selectedTicket.replies || []).map((rp) => (
                    <div
                      key={rp.id}
                      className={`rounded-2xl border p-3.5 ${
                        rp.staff
                          ? 'border-indigo-500/25 bg-indigo-500/[0.06]'
                          : 'border-white/[0.07] bg-white/[0.025]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-white">
                            {rp.name || (rp.staff ? 'Staff' : 'Player')}
                          </span>
                          {rp.staff && <StatusPill tone="indigo">Staff</StatusPill>}
                          {rp.action && (
                            <StatusPill tone="neutral">{rp.action}</StatusPill>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-[#6c7486]">
                          {formatTimestamp(rp.created)}
                        </span>
                      </div>
                      <p className="text-xs text-[#e5e7eb] whitespace-pre-wrap leading-relaxed">
                        {rp.content}
                      </p>
                      {Array.isArray((rp as any).attachments) &&
                        (rp as any).attachments.length > 0 && (
                          <div className="mt-2.5">
                            <EvidenceGallery items={(rp as any).attachments} />
                          </div>
                        )}
                    </div>
                  ))}

                  {(selectedTicket.notes || []).map((nt) => (
                    <div
                      key={nt.id}
                      className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.07] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                          <StickyNote className="h-3.5 w-3.5" />
                          <span>{nt.issuerName} · Internal Staff Note</span>
                        </div>
                        <span className="font-mono text-[10px] text-amber-300/70">
                          {formatTimestamp(nt.date)}
                        </span>
                      </div>
                      <p className="text-xs text-amber-100/90 whitespace-pre-wrap">
                        {nt.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Bottom Composer + Quick Response Macros */}
              <form
                onSubmit={handleSendComposer}
                className="border-t border-white/[0.08] bg-white/[0.015] px-5 py-3 space-y-2 shrink-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setComposerMode('reply')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                        composerMode === 'reply'
                          ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/35'
                          : 'text-[#6c7486] hover:text-white'
                      }`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      <span>Public Reply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('note')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
                        composerMode === 'note'
                          ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
                          : 'text-[#6c7486] hover:text-white'
                      }`}
                    >
                      <StickyNote className="h-3 w-3" />
                      <span>Internal Note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAttachBox((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        showAttachBox || replyAttachmentUrl
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                          : 'text-[#6c7486] hover:text-white'
                      }`}
                    >
                      <Paperclip className="h-3 w-3" />
                      <span>{replyAttachmentUrl ? '1 File Attached' : 'Attach Media'}</span>
                    </button>
                  </div>

                  {/* Quick Responses Pills */}
                  {quickCats.length > 0 && (
                    <div className="flex items-center gap-1 overflow-x-auto">
                      <Zap className="h-3 w-3 text-amber-400 shrink-0" />
                      {quickCats
                        .flatMap((c) => c.actions || [])
                        .slice(0, 4)
                        .map((act) => (
                          <button
                            key={act.id}
                            type="button"
                            onClick={() =>
                              handleQuickAction(act.id, act.message, act.closeTicket)
                            }
                            className="rounded-full border border-white/[0.09] bg-white/[0.03] px-2.5 py-0.5 text-[10px] text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white whitespace-nowrap cursor-pointer"
                          >
                            {act.name}
                          </button>
                        ))}
                    </div>
                  )}
                </div>

                {showAttachBox && (
                  <EvidenceUploader
                    uploadType="ticket"
                    compact
                    value={replyAttachmentUrl}
                    onChange={setReplyAttachmentUrl}
                    onUploaded={(file) => setReplyAttachmentMeta(file)}
                  />
                )}

                <div className="flex items-end gap-2">
                  <textarea
                    rows={2}
                    value={draft}
                    disabled={selectedTicket.locked && composerMode === 'reply'}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      composerMode === 'note'
                        ? 'Write an internal note visible only to staff…'
                        : selectedTicket.locked
                          ? 'Ticket is resolved/locked — reopen to reply or switch to Internal Note.'
                          : 'Write a reply to the player…'
                    }
                    className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs resize-none"
                  />
                  <PillButton
                    type="submit"
                    variant={composerMode === 'note' ? 'amber' : 'primary'}
                    size="md"
                    loading={sending}
                    disabled={
                      (!draft.trim() && !replyAttachmentUrl.trim()) ||
                      (selectedTicket.locked && composerMode === 'reply')
                    }
                    icon={<Send className="h-3.5 w-3.5" />}
                  >
                    {composerMode === 'note' ? 'Save Note' : 'Send'}
                  </PillButton>
                </div>
              </form>
            </>
          )}
        </GlassPanel>
      </div>

      {/* Floating Liner-style Glass Bulk Triage Bar */}
      {checkedIds.size > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 glass-surface-elevated rounded-full border border-indigo-400/35 px-4 py-2.5 shadow-2xl flex flex-wrap items-center gap-2 animate-panel-in">
          <div className="flex items-center gap-1.5 text-xs font-medium text-white pr-1">
            <CheckSquare className="h-3.5 w-3.5 text-indigo-400" />
            <span className="font-mono font-bold text-indigo-300">
              {checkedIds.size}
            </span>
            <span>selected</span>
          </div>

          <PillButton
            variant="ghost"
            size="xs"
            loading={bulkBusy}
            icon={<UserCheck className="h-3 w-3" />}
            onClick={() => handleBulkAction('claim')}
          >
            Claim
          </PillButton>

          <PillButton
            variant="success"
            size="xs"
            loading={bulkBusy}
            icon={<CheckCircle2 className="h-3 w-3" />}
            onClick={() => handleBulkAction('resolve')}
          >
            Resolve
          </PillButton>

          <PillButton
            variant="ghost"
            size="xs"
            loading={bulkBusy}
            onClick={() => handleBulkAction('dismiss')}
          >
            Dismiss
          </PillButton>

          <PillButton
            variant="amber"
            size="xs"
            loading={bulkBusy}
            icon={<AlertCircle className="h-3 w-3" />}
            onClick={() => handleBulkAction('priority', 'high')}
          >
            High Priority
          </PillButton>

          <PillButton
            variant="indigo"
            size="xs"
            loading={batchAiBusy}
            icon={<Sparkles className="h-3 w-3" />}
            onClick={() => handleBatchAIScan(true)}
          >
            AI Scan
          </PillButton>

          <button
            type="button"
            onClick={() => setCheckedIds(new Set())}
            className="rounded-full p-1 text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
            title="Clear selection"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Keyboard Shortcuts Cheat-Sheet Modal */}
      <Modal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        title="Triage Keyboard Shortcuts"
        subtitle="Navigate and clear the OrbitalSMP report queue without leaving the keyboard"
        footer={
          <PillButton variant="primary" size="sm" onClick={() => setShortcutsOpen(false)}>
            Got it
          </PillButton>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {[
            { keys: ['J', 'K'], label: 'Step next / previous report' },
            { keys: ['X'], label: 'Select / deselect for bulk triage' },
            { keys: ['C'], label: 'Claim / unclaim active report' },
            { keys: ['R'], label: 'Resolve or reopen active report' },
            { keys: ['P'], label: 'Open 1-Click Punish drawer' },
            { keys: ['/'], label: 'Focus queue search filter' },
            { keys: ['⌘', 'K'], label: 'Global Spotlight Command Palette' },
            { keys: ['?'], label: 'Show this shortcuts reference' },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5"
            >
              <span className="text-[#d6dbe6]">{item.label}</span>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <Kbd key={k}>{k}</Kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* Create Ticket / Report Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Report or Ticket"
        subtitle="Open a manual moderation report or support ticket."
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </PillButton>
            <PillButton
              variant="primary"
              size="sm"
              loading={creating}
              disabled={!newSubject.trim()}
              onClick={handleCreateTicket}
            >
              Create Ticket
            </PillButton>
          </>
        }
      >
        <form onSubmit={handleCreateTicket} className="space-y-3.5">
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">Category</label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as any)}
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              <option value="chat">Chat Report</option>
              <option value="player">Game / Player Report</option>
              <option value="support">General Support</option>
              <option value="bug">Bug Report</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">Subject</label>
            <input
              type="text"
              required
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value)}
              placeholder="Concise summary of the report or request…"
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
            />
          </div>
          {(newType === 'chat' || newType === 'player') && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">
                  Reported Username
                </label>
                <input
                  type="text"
                  value={newReportedName}
                  onChange={(e) => setNewReportedName(e.target.value)}
                  placeholder="Suspect username"
                  className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">
                  Reported UUID (optional)
                </label>
                <input
                  type="text"
                  value={newReportedUuid}
                  onChange={(e) => setNewReportedUuid(e.target.value)}
                  placeholder="550e8400-..."
                  className="w-full rounded-xl glass-input px-3.5 py-2 font-mono text-xs"
                />
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">
              Details / Evidence
            </label>
            <textarea
              rows={4}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Provide evidence, timestamps, or context…"
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
