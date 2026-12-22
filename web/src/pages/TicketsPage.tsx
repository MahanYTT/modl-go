import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { previewStep, useReview } from '../lib/review';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Bot,
  CheckCircle2,
  Gavel,
  HelpCircle,
  Inbox,
  MessageSquare,
  MessageSquareWarning,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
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
  GlassCheckbox,
  GlassSelect,
  SegmentedControl,
} from '../components/ui/Controls';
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
  const { id: routeId } = useParams();
  const [mobileDetail, setMobileDetail] = useState(!!routeId || location.search.includes('id='));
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

  const [quickCats, setQuickCats] = useState<QuickResponseCategory[]>([]);
  const [labels, setLabels] = useState<TicketLabel[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);

  // Bulk triage & shortcuts modal
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [batchAiBusy, setBatchAiBusy] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Composer state
  const [composerMode, setComposerMode] = useState<'reply' | 'note'>('reply');
  const [draft, setDraft] = useState('');
  const [showAttachBox, setShowAttachBox] = useState(false);
  const [replyAttachmentUrl, setReplyAttachmentUrl] = useState('');
  const [replyAttachmentMeta, setReplyAttachmentMeta] =
    useState<UploadedEvidenceFile | null>(null);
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
        .then((r) =>
          setStaffList(Array.isArray(r?.staff) ? r.staff : Array.isArray(r) ? r : []),
        )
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
      const paramId = searchParams.get('id') || routeId;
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
        if (paramId && !prev && list.some(t => t.id === paramId)) return paramId;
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
  }, [bucket, statusFilter, priorityFilter, aiOnly, search, searchParams, routeId, toast]);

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
      const targetUuid = t.reportedPlayerUuid || (['chat','player'].includes(t.type) ? '' : t.creatorUuid);
      if (!targetUuid) {
        toast({
          title: 'No player UUID attached to this ticket',
          tone: 'error',
        });
        return;
      }
      openInspector(targetUuid, 'punish', {
        attachTicketId: t.status === "closed" ? undefined : t.id,
        preselectOrdinal: t.aiAnalysis?.dismissed ? undefined : t.aiAnalysis?.suggestedAction?.punishmentTypeId,
        severity: t.aiAnalysis?.dismissed ? undefined : t.aiAnalysis?.severity,
        evidence: t.aiAnalysis?.dismissed ? '' : t.aiAnalysis?.flaggedMessageIndices?.map(i => t.chatMessages?.[i]?.content).filter(Boolean).join('\n'),
        prefillReason:
          t.aiAnalysis?.recommendedReason || `Report #${t.id}: ${t.subject}`,
      });
    },
    [openInspector, toast],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        (e.target as HTMLElement)?.isContentEditable;
      if (document.querySelector('[role=dialog], [data-overlay]') || e.defaultPrevented || e.repeat && ['c','p','r'].includes(e.key.toLowerCase()) || isEditable || e.metaKey || e.ctrlKey || e.altKey || createOpen || shortcutsOpen)
        return;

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

  const toggleChecked = (id: string) => {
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
        title: `Updated ${res?.updated ?? 0} of ${ids.length} tickets`,
        tone: res.updated === ids.length ? 'success' : 'error',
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
          body: { resolveTicket: true, verdictAt: selectedTicket.aiAnalysis?.analyzedAt },
        },
      );
      toast({
        title: 'Recommended sanction applied',
        description: res?.message || `Ticket #${selectedTicket.id} resolved`,
      });
      await loadTriage();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({
        title: 'Could not apply sanction',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleDismissVerdict = async () => {
    if (!selectedTicket) return;
    setAiBusy(true);
    try {
      await apiFetch(
        `/v1/panel/settings/ai-dismiss-suggestion/${selectedTicket.id}`,
        {
          method: 'POST',
          body: { resolveTicket: false, verdictAt: selectedTicket.aiAnalysis?.analyzedAt },
        },
      );
      toast({ title: `Dismissed verdict on #${selectedTicket.id}` });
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
            content:
              draft.trim() ||
              `Attached proof: ${replyAttachmentMeta?.fileName || replyAttachmentUrl.trim()}`,
            staff: true,
            type: 'staff',
            attachments,
          },
        });
        toast({ title: 'Reply sent' });
      } else {
        const noteBody = replyAttachmentUrl.trim()
          ? `${draft.trim()}\nAttachment: ${replyAttachmentUrl.trim()}`.trim()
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

  const handleQuickAction = async (
    actionId: string,
    msg: string,
    closeAfter?: boolean,
  ) => {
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

  const flaggedIndices = new Set<number>(
    selectedTicket?.aiAnalysis?.flaggedMessageIndices || [],
  );
  const recOrdinal = selectedTicket?.aiAnalysis?.suggestedAction?.punishmentTypeId;
  const review = useReview(selectedTicket?.reportedPlayerUuid, recOrdinal, realtimeTick + (selectedTicket?.aiAnalysis?.analyzedAt ?? 0));
  const links = review?.data?.linkedAccounts ?? [];
  const preview = review?.data?.preview;
  const step = previewStep(preview, selectedTicket?.aiAnalysis?.severity);
  useEffect(() => {
    document.querySelector('[data-current-case="true"]')?.scrollIntoView({block:'nearest'});
  }, [selectedId]);
  const recType =
    recOrdinal !== undefined
      ? punishmentTypes.find((p) => p.ordinal === recOrdinal)
      : undefined;

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>();
    map.set('', 'Unassigned');
    map.set(staffIdentity, `Me (${staffIdentity})`);
    for (const st of staffList) {
      const handle = (
        st.assignedMinecraftUsername ||
        st.username ||
        st.email
      ).toLowerCase();
      if (!map.has(handle)) {
        map.set(handle, st.assignedMinecraftUsername || st.username || st.email);
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [staffIdentity, staffList]);

  return (
    <div className="flex flex-col h-[calc(100dvh-150px)] md:h-[calc(100dvh-94px)] min-h-[510px] gap-3 animate-panel-in">
      {/* SINGLE-ROW STREAMLINED TRIAGE TOOLBAR (Zero 20-pill box clutter) */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        <SegmentedControl
          value={bucket}
          onChange={(next) => {
            setBucket(next);
            setSearchParams(next === 'all' ? {} : { bucket: next });
          }}
          items={[
            { value: 'all', label: 'All', count: counts.openAll ?? 0 },
            { value: 'chat', label: 'Chat', count: counts.chatReports ?? 0 },
            { value: 'player', label: 'Game', count: counts.gameReports ?? 0 },
            { value: 'appeal', label: 'Appeals', count: counts.appeals ?? 0 },
            { value: 'support', label: 'Support', count: counts.support ?? 0 },
            { value: 'bug', label: 'Bugs', count: counts.bugs ?? 0 },
            { value: 'application', label: 'Apps', count: counts.applications ?? 0 },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <GlassSelect
            size="sm"
            value={statusFilter}
            onChange={setStatusFilter}
            menuMinWidth={168}
            options={[
              { value: 'open', label: 'Status: Open' },
              {
                value: 'unclaimed',
                label: 'Unclaimed',
                badge: String(counts.unclaimed ?? 0),
              },
              {
                value: 'claimed',
                label: 'Claimed',
                badge: String(counts.claimed ?? 0),
              },
              {
                value: 'closed',
                label: 'Resolved',
                badge: String(counts.closed ?? 0),
              },
            ]}
          />

          <GlassSelect
            size="sm"
            value={priorityFilter}
            onChange={setPriorityFilter}
            menuMinWidth={154}
            options={[
              { value: '', label: 'All Priorities' },
              { value: 'high', label: 'High Priority', dotColor: 'bg-red-400' },
              { value: 'normal', label: 'Normal Priority', dotColor: 'bg-slate-400' },
              { value: 'low', label: 'Low Priority', dotColor: 'bg-slate-600' },
            ]}
          />

          <button
            type="button"
            onClick={() => setAiOnly((v) => !v)}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
              aiOnly
                ? 'border-indigo-400/50 bg-indigo-500/16 text-indigo-200'
                : 'glass-control text-[#98a0b3] hover:text-white'
            }`}
          >
            <Bot className="h-3.5 w-3.5 text-indigo-400" />
            <span>AI</span>
            <span className="font-mono text-[10.5px] opacity-80">
              {counts.aiFlagged ?? 0}
            </span>
          </button>

          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8993a8]" />
            <input
              ref={searchInputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter queue… (/)"
              className="h-8 w-40 sm:w-48 rounded-lg glass-input pl-8 pr-2.5 text-xs"
            />
          </div>

          <button
            type="button"
            onClick={() => handleBatchAIScan(false)}
            disabled={batchAiBusy}
            title="Run AI Triage across open unanalyzed reports"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg glass-control px-2.5 text-xs text-[#c8ceda] hover:text-white cursor-pointer disabled:opacity-50"
          >
            <Sparkles
              className={`h-3.5 w-3.5 text-indigo-400 ${batchAiBusy ? 'animate-pulse' : ''}`}
            />
            <span className="hidden xl:inline">AI Scan</span>
          </button>

          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg glass-control text-[#98a0b3] hover:text-white cursor-pointer"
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

      {/* UNIFIED SPLIT-PANE STAGE (Single outer glass frame, 1px center divider — zero double borders!) */}
      <GlassPanel className="grid grid-cols-1 lg:grid-cols-[minmax(245px,29%)_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-white/[0.065] flex-1 min-h-0 overflow-hidden">
        {/* LEFT PANE: Triage Queue + Docked Non-Overlapping Bulk Bar */}
        <div className={`${mobileDetail ? 'hidden' : 'flex'} lg:flex flex-col min-h-0 min-w-0 overflow-hidden`}>
          <div className="flex h-10 items-center justify-between border-b border-white/[0.065] px-3.5 text-xs text-[#8993a8] shrink-0">
            <div className="flex items-center gap-2.5">
              <GlassCheckbox
                checked={tickets.length > 0 && checkedIds.size === tickets.length}
                indeterminate={
                  checkedIds.size > 0 && checkedIds.size < tickets.length
                }
                onChange={() => {
                  if (checkedIds.size === tickets.length) {
                    setCheckedIds(new Set());
                  } else {
                    setCheckedIds(new Set(tickets.map((x) => x.id)));
                  }
                }}
                ariaLabel="Select all tickets in queue"
              />
              <span className="font-mono text-[11px] text-[#98a0b3]">
                {checkedIds.size > 0
                  ? `${checkedIds.size} selected`
                  : `${tickets.length} in queue`}
              </span>
            </div>

            <button
              type="button"
              onClick={loadTriage}
              className="rounded-md p-1 text-[#8993a8] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
              title="Refresh queue"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* DOCKED INLINE BULK ACTION STRIP (Lives inside left queue pane — NEVER covers Reply Composer!) */}
          {checkedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-1 border-b border-indigo-400/25 bg-indigo-500/[0.08] px-3 py-2 shrink-0">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('claim')}
                className="rounded-md bg-white/[0.07] hover:bg-white/[0.13] px-2 py-1 text-[11px] font-medium text-white cursor-pointer"
              >
                Claim
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('resolve')}
                className="rounded-md bg-emerald-500/20 hover:bg-emerald-500/30 px-2 py-1 text-[11px] font-medium text-emerald-200 cursor-pointer"
              >
                Resolve
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('dismiss')}
                className="rounded-md bg-white/[0.07] hover:bg-white/[0.13] px-2 py-1 text-[11px] font-medium text-[#c8ceda] cursor-pointer"
              >
                Dismiss
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => handleBulkAction('priority', 'high')}
                className="rounded-md bg-amber-500/20 hover:bg-amber-500/30 px-2 py-1 text-[11px] font-medium text-amber-200 cursor-pointer"
              >
                High
              </button>
              <button
                type="button"
                disabled={batchAiBusy}
                onClick={() => handleBatchAIScan(true)}
                className="rounded-md bg-indigo-500/25 hover:bg-indigo-500/35 px-2 py-1 text-[11px] font-medium text-indigo-200 cursor-pointer"
              >
                AI Scan
              </button>
              <button
                type="button"
                onClick={() => setCheckedIds(new Set())}
                className="ml-auto rounded-md p-1 text-[#98a0b3] hover:text-white cursor-pointer"
                title="Clear selection"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Queue List */}
          <div className="flex-1 overflow-y-auto divide-y divide-white/[0.045]">
            {tickets.length === 0 ? (
              <EmptyState
                icon={<Inbox className="h-5 w-5 text-emerald-400" />}
                title="Queue Clear"
                description="No reports or tickets match the active filter."
              />
            ) : (
              tickets.map((t) => {
                const selected = t.id === selectedTicket?.id;
                const isChecked = checkedIds.has(t.id);
                const isChat = t.type === 'chat';
                const isGame = t.type === 'player';
                const conf = t.aiAnalysis?.confidence;
                const dotColor = isChat
                  ? 'bg-indigo-400'
                  : isGame
                    ? 'bg-amber-400'
                    : t.type === 'appeal'
                      ? 'bg-red-400'
                      : 'bg-slate-400';

                return (
                  <div
                    key={t.id}
                    role="button"
                    tabIndex={0}
                    data-current-case={selected}
                    onClick={() => {setSelectedId(t.id); setMobileDetail(true);}}
                    onKeyDown={(ev) => {
                      if (ev.key === 'Enter' || ev.key === ' ') {ev.preventDefault(); setSelectedId(t.id); setMobileDetail(true);}
                    }}
                    className={`group w-full px-3.5 py-3 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'bg-white/[0.06] shadow-[inset_2px_0_0_#6366f1]'
                        : isChecked
                          ? 'bg-indigo-500/[0.06]'
                          : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <GlassCheckbox
                        checked={isChecked}
                        onChange={() => toggleChecked(t.id)}
                        ariaLabel={`Select ticket #${t.id}`}
                        className={`mt-0.5 ${
                          isChecked
                            ? 'opacity-100'
                            : 'opacity-45 group-hover:opacity-100'
                        }`}
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-[#f4f5f7]">
                            {t.subject}
                          </span>
                          <span className="font-mono text-[10.5px] text-[#8993a8] shrink-0 tabular-nums">
                            {formatRelativeTime(t.created)}
                          </span>
                        </div>

                        <div className="mt-1 flex items-center justify-between gap-2 text-[11.5px] text-[#8e96a8]">
                          <div className="flex items-center gap-1.5 min-w-0 truncate">
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotColor}`} />
                            <span className="font-mono text-[11px] text-[#8993a8]">
                              #{t.id}
                            </span>
                            <span className="text-[#4e5565]">·</span>
                            <span className="truncate">
                              {t.reportedPlayer || t.creatorName || 'Player'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px]">
                            {t.priority === 'high' && (
                              <span className="text-red-400 font-semibold">HIGH</span>
                            )}
                            {typeof conf === 'number' && !t.aiAnalysis?.dismissed && (
                              <span className="inline-flex items-center gap-0.5 text-indigo-300">
                                <Sparkles className="h-2.5 w-2.5" />
                                {Math.round(conf * 100)}%
                              </span>
                            )}
                            {t.assignedTo?.length > 0 && (
                              <span className="text-emerald-300/90">
                                @{t.assignedTo[0]}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: Triage Detail, Flattened AI Verdict Callout, Transcript & Unobstructed Composer */}
        <div className={`${mobileDetail ? 'flex' : 'hidden'} lg:flex flex-col min-h-0 min-w-0 overflow-hidden`}>
          <button type="button" className="lg:hidden py-2 px-4 text-left text-xs text-indigo-300" onClick={() => setMobileDetail(false)}>← Back to queue</button>
          {!selectedTicket ? (
            <EmptyState
              icon={<MessageSquareWarning className="h-5 w-5" />}
              title="Select a report or ticket"
              description="Use J / K to step through the triage queue."
            />
          ) : (
            <>
              {/* Compact 2-Row Detail Header */}
              <div className="border-b border-white/[0.065] px-5 py-3.5 space-y-2.5 shrink-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[#8e96a8]">
                        #{selectedTicket.id}
                      </span>
                      <h2 className="text-[15px] font-semibold text-[#f4f5f7] tracking-tight">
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
                  </div>

                  {/* Primary Action Pills */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <PillButton
                      variant="ghost"
                      size="xs"
                      icon={<UserCheck className="h-3.5 w-3.5" />}
                      onClick={() => handleClaim(selectedTicket)}
                    >
                      {selectedTicket.assignedTo?.some(
                        (a) => a.toLowerCase() === staffIdentity,
                      )
                        ? 'Unclaim'
                        : 'Claim'}
                    </PillButton>

                    {(selectedTicket.reportedPlayerUuid ||
                      (!['chat','player'].includes(selectedTicket.type) && selectedTicket.creatorUuid)) && (
                      <PillButton
                        variant="danger"
                        size="xs"
                        icon={<Gavel className="h-3.5 w-3.5" />}
                        onClick={() => handlePunishReported(selectedTicket)}
                      >
                        Punish
                      </PillButton>
                    )}

                    <PillButton
                      variant={
                        String(selectedTicket.status).toLowerCase() === 'closed'
                          ? 'ghost'
                          : 'success'
                      }
                      size="xs"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      onClick={() => handleResolveOrReopen(selectedTicket)}
                    >
                      {String(selectedTicket.status).toLowerCase() === 'closed'
                        ? 'Reopen'
                        : 'Resolve'}
                    </PillButton>
                  </div>
                </div>

                {/* Single Unified Metadata Bar: Reporter · Suspect · Assignee · Priority · Labels */}
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#98a0b3]">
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
                      size={18}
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
                      className="inline-flex items-center gap-1.5 rounded-md bg-red-500/10 border border-red-500/20 px-2 py-0.5 text-red-200 hover:bg-red-500/18 cursor-pointer"
                    >
                      <McAvatar
                        uuid={selectedTicket.reportedPlayerUuid}
                        username={selectedTicket.reportedPlayer}
                        size={16}
                      />
                      <span>Suspect: {selectedTicket.reportedPlayer}</span>
                    </button>
                  )}

                  <span className="h-3 w-px bg-white/[0.08]" />

                  <GlassSelect
                    size="xs"
                    value={selectedTicket.assignedTo?.[0] || ''}
                    onChange={handleAssigneeChange}
                    options={assigneeOptions}
                    menuMinWidth={168}
                  />

                  <GlassSelect
                    size="xs"
                    value={selectedTicket.priority || 'normal'}
                    onChange={handlePriorityChange}
                    menuMinWidth={148}
                    options={[
                      { value: 'low', label: 'Low Priority', dotColor: 'bg-slate-500' },
                      {
                        value: 'normal',
                        label: 'Normal Priority',
                        dotColor: 'bg-indigo-400',
                      },
                      { value: 'high', label: 'High Priority', dotColor: 'bg-red-400' },
                    ]}
                  />

                  {/* Labels */}
                  <div className="flex flex-wrap items-center gap-1">
                    {(selectedTicket.tags || []).map((tg) => (
                      <button
                        key={tg}
                        type="button"
                        onClick={() => handleToggleTag(tg)}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-[#c8ceda] hover:bg-red-500/15 hover:text-red-200 cursor-pointer"
                        title="Remove label"
                      >
                        <Tag className="h-2.5 w-2.5" />
                        <span>{tg}</span>
                        <X className="h-2.5 w-2.5 opacity-60" />
                      </button>
                    ))}
                    {labels
                      .filter((l) => !selectedTicket.tags?.includes(l.name))
                      .slice(0, 3)
                      .map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          onClick={() => handleToggleTag(l.name)}
                          className="rounded-md px-1.5 py-0.5 text-[10.5px] text-[#8993a8] hover:bg-white/[0.04] hover:text-white cursor-pointer"
                        >
                          +{l.name}
                        </button>
                      ))}
                  </div>
                </div>
              </div>

              {/* Scrollable Triage Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {links.length > 0 && <div className="flex flex-wrap gap-2 text-xs">
                  {links.map(alt => <button key={alt.minecraftUuid} onClick={() => openInspector(alt.minecraftUuid)}
                    className={`cursor-pointer rounded-lg px-3 py-2 text-left ${alt.activeBans ? 'bg-red-400/10 text-red-200' : 'bg-white/5 text-slate-300'}`}>
                    {alt.activeBans ? 'Banned link' : 'Linked'} · {alt.username} · {alt.sharedIps} shared {alt.sharedIps === 1 ? 'IP' : 'IPs'} · {alt.risk} risk
                  </button>)}
                </div>}
                {/* FLATTENED AI MODERATION VERDICT CALLOUT (Left accent rail — zero concentric box-in-box nesting!) */}
                {(selectedTicket.type === 'chat' ||
                  selectedTicket.type === 'player' ||
                  selectedTicket.aiAnalysis) && (
                  <div className="rounded-r-xl border-l-2 border-l-indigo-400 bg-indigo-500/[0.055] px-4 py-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Bot className="h-4 w-4 text-indigo-300" />
                        <span className="text-xs font-semibold text-[#f4f5f7]">
                          AI Verdict
                        </span>
                        {selectedTicket.aiAnalysis && (
                          <span className="font-mono text-[11px] text-[#98a0b3]">
                            {typeof selectedTicket.aiAnalysis.confidence === 'number'
                              ? `${Math.round(selectedTicket.aiAnalysis.confidence * 100)}% confidence`
                              : ''}
                            {selectedTicket.aiAnalysis.severity
                              ? ` · ${selectedTicket.aiAnalysis.severity} severity`
                              : ''}
                            {selectedTicket.aiAnalysis.mode
                              ? ` · ${selectedTicket.aiAnalysis.mode === 'llm' ? 'LLM' : 'Heuristic'}`
                              : ''}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={aiBusy || selectedTicket.status === 'closed'}
                        onClick={handleRunAI}
                        className="inline-flex items-center gap-1 text-[11.5px] text-indigo-300 hover:text-white cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>
                          {selectedTicket.aiAnalysis ? 'Re-run AI Analysis' : 'Run Analysis'}
                        </span>
                      </button>
                    </div>

                    {selectedTicket.aiAnalysis && !selectedTicket.aiAnalysis.dismissed ? (
                      <>
                        <p className="text-[12.5px] text-[#e6e9ef] leading-relaxed">
                          {selectedTicket.aiAnalysis.analysis}
                        </p>

                        {!recType && !selectedTicket.aiAnalysis.recommendedPunishmentName && selectedTicket.status !== 'closed' && (
                          <PillButton variant="ghost" size="xs" loading={aiBusy} onClick={handleDismissVerdict}>
                            Dismiss Verdict
                          </PillButton>
                        )}
                        {(recType || selectedTicket.aiAnalysis.recommendedPunishmentName) && (
                          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.07]">
                            <div className="text-xs">
                              <span className="text-[#98a0b3]">Recommendation: </span>
                              <strong className="text-white">
                                {selectedTicket.aiAnalysis.recommendedPunishmentName ||
                                  recType?.name} · #{recOrdinal}
                              </strong>
                              <p className="mt-1.5 font-mono text-indigo-200">{preview && step ? `${preview.priorOffenses} prior · ${preview.offenseLevel} tier · ${step.durationFormatted} ${step.punishmentType}` : review?.error || 'Review player before applying'}</p>
                              {selectedTicket.aiAnalysis.recommendedReason && (
                                <span className="ml-2 font-mono text-[11px] text-[#8e96a8]">
                                  — {selectedTicket.aiAnalysis.recommendedReason}
                                </span>
                              )}
                            </div>

                            {String(selectedTicket.status).toLowerCase() !==
                              'closed' && (
                              <div className="flex items-center gap-2">
                                <PillButton
                                  variant="danger"
                                  size="xs"
                                  loading={aiBusy}
                                  icon={<Gavel className="h-3 w-3" />}
                                  disabled={!preview || !recType}
                                  onClick={handleApplyAIPunishment}
                                >
                                  Apply & Resolve
                                </PillButton>
                                <PillButton
                                  variant="ghost"
                                  size="xs"
                                  loading={aiBusy}
                                  onClick={handleDismissVerdict}
                                >
                                  Dismiss Verdict
                                </PillButton>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-[#98a0b3]">
                        {selectedTicket.aiAnalysis?.dismissed
                          ? 'AI recommendation dismissed. Click Re-run AI Analysis to evaluate again.'
                          : 'Click Run Analysis to inspect attached evidence and suggest an OrbitalSMP sanction.'}
                      </p>
                    )}
                  </div>
                )}

                {selectedTicket.aiAnalysis?.context?.length ? (
                  <details className="text-xs text-slate-400">
                    <summary className="cursor-pointer">Nearby chat · {selectedTicket.aiAnalysis.context.length} lines</summary>
                    {selectedTicket.aiAnalysis.context.map((line,i) => <p key={i} className="mt-2 break-words font-mono">{formatTerminalClock(line.timestamp)} · {line.sender} · {line.content}</p>)}
                  </details>
                ) : null}
                {/* ATTACHED CHAT TRANSCRIPT (Code-diff style left highlight on flagged lines) */}
                {Array.isArray(selectedTicket.chatMessages) &&
                  selectedTicket.chatMessages.length > 0 && (
                    <div className="rounded-xl border border-white/[0.07] bg-[#080a0e] overflow-hidden">
                      <div className="flex items-center justify-between border-b border-white/[0.06] px-3.5 py-2 text-[11px] text-[#98a0b3]">
                        <span className="font-medium">
                          Chat Transcript ({selectedTicket.chatMessages.length} lines)
                        </span>
                        {flaggedIndices.size > 0 && (
                          <span className="font-mono text-red-300">
                            {flaggedIndices.size} flagged
                          </span>
                        )}
                      </div>
                      <div className="py-1.5 font-mono text-xs max-h-60 overflow-y-auto">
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
                              className={`flex items-start gap-2.5 px-3.5 py-1 ${
                                isFlagged
                                  ? 'border-l-2 border-l-red-400 bg-red-500/[0.09] text-red-100'
                                  : isSuspect
                                    ? 'bg-white/[0.02]'
                                    : ''
                              }`}
                            >
                              <span className="text-[#8993a8] shrink-0">
                                {formatTerminalClock(cm.timestamp)}
                              </span>
                              {cm.sender && (
                                <span
                                  className={`font-medium shrink-0 ${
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
                                <span className="text-[10px] font-semibold uppercase text-red-300 shrink-0">
                                  FLAG
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                {/* CONVERSATION & STAFF NOTES */}
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8993a8]">
                    Activity & Replies
                  </div>

                  {(selectedTicket.replies || []).map((rp) => (
                    <div
                      key={rp.id}
                      className={`rounded-xl px-4 py-3 ${
                        rp.staff
                          ? 'bg-indigo-500/[0.06] ring-1 ring-indigo-400/20'
                          : 'glass-well'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-[#f4f5f7]">
                            {rp.name || (rp.staff ? 'Staff' : 'Player')}
                          </span>
                          {rp.staff && <StatusPill tone="indigo">Staff</StatusPill>}
                          {rp.action && (
                            <StatusPill tone="neutral">{rp.action}</StatusPill>
                          )}
                        </div>
                        <span className="font-mono text-[10.5px] text-[#8993a8]">
                          {formatTimestamp(rp.created)}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-[#e6e9ef] whitespace-pre-wrap leading-relaxed">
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
                      className="rounded-r-xl border-l-2 border-l-amber-400 bg-amber-500/[0.06] px-4 py-3"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                          <StickyNote className="h-3.5 w-3.5" />
                          <span>{nt.issuerName} · Internal Note</span>
                        </div>
                        <span className="font-mono text-[10.5px] text-amber-300/70">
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

              {/* Bottom Unobstructed Composer */}
              <form
                onSubmit={handleSendComposer}
                className="border-t border-white/[0.065] bg-white/[0.012] px-5 py-3 space-y-2 shrink-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setComposerMode('reply')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        composerMode === 'reply'
                          ? 'bg-white/[0.09] text-white'
                          : 'text-[#8993a8] hover:text-white'
                      }`}
                    >
                      <MessageSquare className="h-3 w-3" />
                      <span>Public Reply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode('note')}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        composerMode === 'note'
                          ? 'bg-amber-500/18 text-amber-200'
                          : 'text-[#8993a8] hover:text-white'
                      }`}
                    >
                      <StickyNote className="h-3 w-3" />
                      <span>Internal Note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAttachBox((v) => !v)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium cursor-pointer ${
                        showAttachBox || replyAttachmentUrl
                          ? 'bg-emerald-500/18 text-emerald-200'
                          : 'text-[#8993a8] hover:text-white'
                      }`}
                    >
                      <Paperclip className="h-3 w-3" />
                      <span>{replyAttachmentUrl ? '1 Attached' : 'Attach'}</span>
                    </button>
                  </div>

                  {quickCats.length > 0 && (
                    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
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
                            className="rounded-md bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-[#98a0b3] hover:bg-white/[0.08] hover:text-white whitespace-nowrap cursor-pointer"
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
                          ? 'Ticket is resolved — reopen to reply or leave an Internal Note.'
                          : 'Write a reply to the player…'
                    }
                    className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs"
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
        </div>
      </GlassPanel>

      {/* Keyboard Shortcuts Reference Modal */}
      <Modal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        title="Triage Keyboard Shortcuts"
        subtitle="Navigate and clear reports without leaving the keyboard"
        footer={
          <PillButton
            variant="primary"
            size="sm"
            onClick={() => setShortcutsOpen(false)}
          >
            Done
          </PillButton>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          {[
            { keys: ['J', 'K'], label: 'Next / previous report' },
            { keys: ['X'], label: 'Toggle bulk selection' },
            { keys: ['C'], label: 'Claim / unclaim report' },
            { keys: ['R'], label: 'Resolve or reopen report' },
            { keys: ['P'], label: 'Open Punish drawer' },
            { keys: ['/'], label: 'Focus queue search' },
            { keys: ['⌘', 'K'], label: 'Global Spotlight' },
            { keys: ['?'], label: 'Show shortcuts help' },
          ].map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between gap-2 rounded-xl glass-well px-3 py-2.5"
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
        title="New Report or Ticket"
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
            <label className="block text-xs text-[#98a0b3] mb-1">Category</label>
            <GlassSelect
              value={newType}
              onChange={(v) => setNewType(v as any)}
              className="w-full"
              options={[
                { value: 'chat', label: 'Chat Report', dotColor: 'bg-indigo-400' },
                {
                  value: 'player',
                  label: 'Game / Player Report',
                  dotColor: 'bg-amber-400',
                },
                { value: 'support', label: 'General Support', dotColor: 'bg-blue-400' },
                { value: 'bug', label: 'Bug Report', dotColor: 'bg-emerald-400' },
              ]}
            />
          </div>
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1">Subject</label>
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
                <label className="block text-xs text-[#98a0b3] mb-1">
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
                <label className="block text-xs text-[#98a0b3] mb-1">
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
            <label className="block text-xs text-[#98a0b3] mb-1">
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
